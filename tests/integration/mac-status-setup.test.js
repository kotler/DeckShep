const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { IntegrationSetup } = require('../../src/app/setup');
const { CodexDesktopSetup } = require('../../src/app/codex-setup');
const { ControlSetup } = require('../../src/app/control-setup');
const { statusWithControls } = require('../../src/app/status-with-controls');
const { macInspectorRequest } = require('../../src/app/mac-inspector');
const claude = require('../../src/agents/claude/configure');
const { setupMode } = require('../../src/agents/claude/state');
const { configureHooks } = require('../../src/agents/codex/configure-hooks');
const {
  hookEvents: rexCodex,
} = require('../../src/agents/codex/hook-contract');
const { hookEvents } = require('../../src/agents/shared/desktop-status');
const {
  desktopStatusEnabled,
  clearDesktopStatus,
} = require('../../src/mac/status');
const {
  macPreferences,
  migrateV3,
  preferenceCodec,
  rollbackV2,
} = require('../../src/app/experimental-preferences');

let home, plugin, state, settings, codexHome, hooksFile;
const foreign = { hooks: [{ type: 'command', command: 'mine' }] };
const originalClaude = {
  permissions: { allow: ['Read'] },
  hooks: { Stop: [foreign] },
};
const originalCodex = { hooks: { Stop: [foreign], PreToolUse: [foreign] } };
const json = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'mac-setup-'));
  plugin = path.join(home, 'plugin.sdPlugin');
  state = path.join(plugin, 'state');
  settings = path.join(home, '.claude/settings.json');
  codexHome = path.join(home, '.codex');
  hooksFile = path.join(codexHome, 'hooks.json');
  for (const directory of [plugin, path.dirname(settings), codexHome])
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  for (const name of [
    'deckshep-claude-hook.js',
    'deckshep-codex-hook.js',
    'claude-hook.js',
    'codex-hook.js',
  ])
    fs.writeFileSync(path.join(plugin, name), '// fixture');
  fs.writeFileSync(settings, JSON.stringify(originalClaude), { mode: 0o600 });
  fs.writeFileSync(hooksFile, JSON.stringify(originalCodex), { mode: 0o600 });
});
afterEach(() => fs.rmSync(home, { recursive: true, force: true }));
const setups = {
  claude: () => {
    const setup = new IntegrationSetup({ home, plugin, settings });
    return {
      preview: (enable) => setup.preview(false, false, enable),
      apply: () => setup.apply(),
      undo: () => setup.undo(),
    };
  },
  codex: () => new CodexDesktopSetup({ directory: plugin, home: codexHome }),
};
const change = (provider, enable) => {
  const setup = setups[provider]();
  setup.preview(enable);
  setup.apply();
};
const files = { claude: () => settings, codex: () => hooksFile };
/** The events that run DeckShep's command, and the commands that do. */
function installed(provider) {
  const entries = Object.entries(json(files[provider]()).hooks ?? {}).flatMap(
    ([event, list]) =>
      list.flatMap(({ hooks }) =>
        hooks
          .filter(({ command }) => command.includes(provider + '-hook.js'))
          .map(({ command }) => [event, command]),
      ),
  );
  return {
    events: entries.map(([event]) => event).sort(),
    commands: new Set(entries.map(([, command]) => command)),
  };
}
const sorted = (...lists) => [...new Set(lists.flat())].sort();
const rex = {
  claude: {
    events: claude.EVENTS,
    main: (...args) =>
      claude.main([
        '--settings',
        settings,
        '--plugin-dir',
        plugin,
        '--apply',
        ...args,
      ]),
    active: () => setupMode(plugin) === 'hooks',
  },
  codex: {
    events: rexCodex,
    main: (...args) =>
      configureHooks({
        directory: plugin,
        home: codexHome,
        apply: true,
        remove: args.includes('--remove'),
      }),
    active: () => json(path.join(state, 'codex-setup.json')).active,
  },
};

for (const provider of ['claude', 'codex']) {
  const original = { claude: originalClaude, codex: originalCodex }[provider];

  test(`${provider} status is previewed, applied and undone, and gives Rex nothing`, () => {
    const setup = setups[provider]();
    assert.throws(() => setup.apply(), /Preview/);
    const { before, after } = setup.preview(true);
    assert.deepEqual(JSON.parse(before), original);
    assert.match(after, new RegExp(provider + '-hook\\.js'));
    assert.deepEqual(json(files[provider]()), original, 'preview wrote');
    assert.equal(desktopStatusEnabled(provider, state), false);
    setup.apply();
    assert.deepEqual(json(files[provider]()), JSON.parse(after));
    assert.deepEqual(installed(provider).events, sorted(hookEvents[provider]));
    assert.equal(desktopStatusEnabled(provider, state), true);
    assert.equal(rex[provider].active(), false);
    // Undo still works after the plugin restarts.
    setups[provider]().undo();
    assert.deepEqual(json(files[provider]()), original);
    assert.equal(desktopStatusEnabled(provider, state), false);
    assert.throws(() => setups[provider]().undo(), /No integration/);
  });

  test(`${provider} status and Rex hooks turn on and off apart`, () => {
    const { events, main, active } = rex[provider];
    main();
    assert.deepEqual(installed(provider).events, sorted(events));
    assert.equal(desktopStatusEnabled(provider, state), false);
    change(provider, true);
    const both = sorted(events, hookEvents[provider]);
    assert.deepEqual(installed(provider).events, both);
    assert.equal(active(), true);
    main('--remove');
    assert.deepEqual(installed(provider).events, sorted(hookEvents[provider]));
    assert.equal(active(), false);
    assert.equal(desktopStatusEnabled(provider, state), true);
    main();
    assert.deepEqual(installed(provider).events, both);
    change(provider, false);
    assert.deepEqual(installed(provider).events, sorted(events));
    assert.equal(active(), true);
    main('--remove');
    assert.deepEqual(json(files[provider]()), original);
  });

  test(`${provider} hooks set up with another copy of Node stay one command`, () => {
    const { main, events } = rex[provider];
    main();
    // As if the command line had used a different Node than Stream Deck does.
    const swap = (from, to) => {
      for (const file of [
        files[provider](),
        path.join(state, provider + '-setup.json'),
      ])
        fs.writeFileSync(
          file,
          fs.readFileSync(file, 'utf8').replaceAll(from, to),
          { mode: 0o600 },
        );
    };
    swap(process.execPath, '/other/bin/node');
    change(provider, true);
    assert.equal(installed(provider).commands.size, 1);
    assert.match([...installed(provider).commands][0], /other\/bin\/node/);
    change(provider, false);
    assert.deepEqual(installed(provider).events, sorted(events));
    // Removal has always needed the Node that did the setup.
    swap('/other/bin/node', process.execPath);
    main('--remove');
    assert.deepEqual(json(files[provider]()), original);
  });

  test(`${provider} hooks of another DeckShep folder are left alone`, () => {
    rex[provider].main();
    const record = path.join(state, provider + '-setup.json');
    for (const file of [files[provider](), record])
      fs.writeFileSync(
        file,
        fs.readFileSync(file, 'utf8').replaceAll(plugin, '/elsewhere'),
        { mode: 0o600 },
      );
    const before = json(files[provider]());
    assert.throws(() => setups[provider]().preview(true));
    assert.deepEqual(json(files[provider]()), before);
  });

  test(`${provider} setup refuses files that changed since the preview`, () => {
    const setup = setups[provider]();
    setup.preview(true);
    const edited = { ...original, note: 'mine' };
    fs.writeFileSync(files[provider](), JSON.stringify(edited));
    assert.throws(() => setup.apply(), /changed/);
    assert.deepEqual(json(files[provider]()), edited);
    setup.preview(true);
    setup.apply();
    fs.writeFileSync(files[provider](), JSON.stringify(edited));
    assert.throws(() => setup.undo(), /changed/);
    assert.deepEqual(json(files[provider]()), edited);
  });

  test(`turning ${provider} status on again starts a new consent`, () => {
    const epoch = () =>
      json(path.join(state, provider + '-setup.json')).desktop.epoch;
    change(provider, true);
    const first = epoch();
    rex[provider].main();
    assert.equal(epoch(), first);
    change(provider, false);
    change(provider, true);
    assert.notEqual(epoch(), first);
  });
}

test('the command line changes one purpose at a time', () => {
  const run = (...args) => rex.claude.main(...args);
  assert.throws(() => run('--desktop', '--remove'), /on its own/);
  assert.throws(() => run('--desktop', '--remove-desktop'), /on its own/);
  run('--desktop');
  assert.equal(desktopStatusEnabled('claude', state), true);
  run('--remove-desktop');
  assert.deepEqual(json(settings), originalClaude);
});

/** The panel's request handler over the real setup, with temporary files. */
function panel() {
  const sent = [];
  let saved;
  const codec = preferenceCodec(true);
  saved = codec.store(undefined);
  const setup = Object.fromEntries(
    ['claude', 'codex'].map((provider) => [
      provider,
      {
        ...bind(setups[provider]()),
        enabled: () => desktopStatusEnabled(provider, state),
        clear: () => clearDesktopStatus(provider, state),
      },
    ]),
  );
  return {
    saved: () => saved,
    request(payload) {
      sent.length = 0;
      macInspectorRequest(
        { context: 'key', payload },
        {
          preferences: () => macPreferences(saved),
          running: ['claude'],
          counts: { claude: 0, codex: 0, rex: 0, herdr: 0 },
          codexReports: false,
          choices: { open: () => 6, accept() {} },
          setup,
          controls: { claude: controls, codex: controls },
          save: (patch) => (saved = codec.update(saved, 'mac', patch)),
          emit: (event, context, body) => {
            assert.equal(event, 'sendToPropertyInspector');
            assert.equal(context, 'key');
            sent.push(body);
          },
        },
      );
      for (const { message } of sent)
        assert.ok(!message || message.length <= 160, message);
      return sent.at(-1);
    },
    sent,
  };
}
const controls = { enabled: () => false };
const bind = (setup) => ({
  preview: (enable) => setup.preview(enable),
  apply: () => setup.apply(),
  undo: () => setup.undo(),
});

test('the panel starts with everything off, and changes hooks only after a preview', () => {
  const f = panel();
  const start = f.request({ kind: 'status' });
  assert.deepEqual(start.preferences, {
    macShowClaudeChats: false,
    macShowCodexChats: false,
    macShowWorkChats: false,
    macGroupByApp: false,
    macGroupRexSessions: false,
    macGroupHerdrSpaces: false,
    macTheme: 'quiet',
    macQueueMessage: '',
    macHerdrAppHome: '',
    macShowRexAgents: false,
    macRexVisiblePane: false,
    macRexControls: false,
    macRexClaudeControls: false,
    macRexAnswers: false,
    macShowHerdrAgents: false,
    macHerdrFocusRequestEnabled: false,
    macDictation: false,
    macShep: false,
  });
  assert.deepEqual(start.allowControls, { claude: false, codex: false });
  assert.deepEqual(start.showStatus, { claude: false, codex: false });
  const apply = { kind: 'desktopStatusApply', provider: 'codex' };
  assert.match(f.request(apply).message, /preview again/);
  assert.deepEqual(json(hooksFile), originalCodex);
  const preview = f.request({
    kind: 'desktopStatusPreview',
    provider: 'codex',
  });
  assert.match(preview.message, /Apply to turn status and controls on$/);
  assert.equal(f.sent[0].kind, 'desktopStatusPreview');
  assert.match(f.sent[0].after, /codex-hook/);
  const on = f.request(apply);
  assert.deepEqual(on.showStatus, { claude: false, codex: true });
  assert.match(on.message, /\/hooks in the Codex CLI.*restart ChatGPT/);
  fs.mkdirSync(path.join(state, 'desktop'));
  const record = path.join(state, 'desktop/codex-a.json');
  fs.writeFileSync(record, '{}');
  f.request({ kind: 'desktopStatusPreview', provider: 'codex' });
  assert.doesNotMatch(f.sent[0].after, /codex-hook/);
  const off = f.request(apply);
  assert.equal(off.showStatus.codex, false);
  assert.match(off.message, /status and controls are off/);
  assert.equal(fs.existsSync(record), false);
  assert.deepEqual(json(hooksFile), originalCodex);
  f.request({ kind: 'desktopStatusUndo', provider: 'codex' });
  assert.equal(desktopStatusEnabled('codex', state), true);
  for (const payload of [
    { kind: 'desktopStatusApply', provider: 'other' },
    { kind: 'claudeApply', provider: 'claude' },
    undefined,
  ])
    assert.equal(f.request(payload).message, '');
});

test('Mac choices are saved apart from the other profiles, and only once changed', () => {
  const f = panel();
  const codec = preferenceCodec(true);
  assert.equal(
    JSON.stringify(codec.serialize(f.saved())).includes('mac'),
    false,
  );
  const on = f.request({
    kind: 'preferences',
    preferences: { macShowCodexChats: true },
  });
  assert.equal(on.preferences.macShowCodexChats, true);
  assert.equal(on.preferences.macShowClaudeChats, false);
  const bad = f.request({
    kind: 'preferences',
    preferences: { macShowCodexChats: 'yes', other: 1 },
  });
  assert.match(bad.message, /not saved/);
  const reloaded = migrateV3(JSON.parse(JSON.stringify(f.saved())));
  assert.deepEqual(reloaded.profiles.mac, { macShowCodexChats: true });
  // Another profile's change keeps the Mac choices.
  const rexChange = codec.update(f.saved(), 'rex', {
    allowClipboardFocus: true,
  });
  assert.deepEqual(rexChange.profiles.mac, { macShowCodexChats: true });
  assert.equal('mac' in rollbackV2(rexChange).profiles, false);
});

test('Codex is asked for no more time than it allows each event', () => {
  configureHooks({
    directory: plugin,
    home: codexHome,
    desktop: true,
    apply: true,
  });
  const own = Object.entries(json(hooksFile).hooks).flatMap(([event, groups]) =>
    groups
      .flatMap(({ hooks }) => hooks)
      .filter(({ command }) => command !== 'mine')
      .map(({ timeout }) => [event, timeout]),
  );
  assert.deepEqual(own.filter(([, timeout]) => timeout !== 5).sort(), [
    ['Interrupt', 3],
    ['SessionEnd', 3],
  ]);
  assert.equal(own.length, hookEvents.codex.length);
});

for (const provider of ['claude', 'codex'])
  test(`${provider} hooks from before the rename keep their command until set up again`, () => {
    const now = `/deckshep-${provider}-hook.js'`;
    const old = `/${provider}-hook.js'`;
    const only = (name) => {
      const { commands } = installed(provider);
      assert.equal(commands.size, 1);
      assert([...commands][0].endsWith(name), [...commands][0]);
    };
    change(provider, true);
    only(now);
    for (const file of [
      files[provider](),
      path.join(state, provider + '-setup.json'),
    ])
      fs.writeFileSync(
        file,
        fs.readFileSync(file, 'utf8').replaceAll(now, old),
      );
    // Another purpose joins the command that the user already trusts.
    rex[provider].main();
    only(old);
    rex[provider].main('--remove');
    only(old);
    change(provider, false);
    assert.equal(installed(provider).commands.size, 0);
    change(provider, true);
    only(now);
  });

test('a Rex setup from before the rename can be repeated and removed', () => {
  for (const provider of ['claude', 'codex']) {
    const file = files[provider]();
    const before = fs.readFileSync(file, 'utf8');
    rex[provider].main();
    for (const name of [file, path.join(state, provider + '-setup.json')])
      fs.writeFileSync(
        name,
        fs
          .readFileSync(name, 'utf8')
          .replaceAll(`/deckshep-${provider}-hook.js`, `/${provider}-hook.js`),
      );
    const old = json(file);
    rex[provider].main();
    assert.deepEqual(json(file), old);
    rex[provider].main('--remove');
    assert.deepEqual(json(file), JSON.parse(before));
  }
});

/** Show status as the plugin sets it up, with row three's hooks. */
function together(provider) {
  const hook = path.join(plugin, 'deckshep-mac-control-hook');
  fs.writeFileSync(hook, '');
  const controls = new ControlSetup(provider, {
    settings: files[provider](),
    state,
    hook,
    socket: path.join(home, 'hook.sock'),
  });
  const setup = setups[provider]();
  const status = statusWithControls(
    {
      preview: (enable) => setup.preview(enable),
      apply: () => setup.apply(),
      undo: () => setup.undo(),
      enabled: () => desktopStatusEnabled(provider, state),
      clear: () => {},
    },
    controls,
  );
  return {
    controls,
    status,
    on: () => [status.enabled(), controls.enabled()],
    change(target, enable) {
      const { after } = target.preview(enable);
      target.apply();
      assert.deepEqual(json(files[provider]()), JSON.parse(after));
    },
  };
}
for (const provider of ['claude', 'codex']) {
  const original = { claude: originalClaude, codex: originalCodex }[provider];
  const now = () => json(files[provider]());
  const controlEntries = () =>
    JSON.stringify(now()).split('mac-control-hook').length - 1;

  test(`${provider} status turns controls on and off with it, in one preview`, () => {
    const f = together(provider);
    assert.throws(() => f.status.apply(), /Preview/);
    const { before, after } = f.status.preview(true);
    assert.deepEqual(JSON.parse(before), original);
    assert.match(after, /mac-control-hook/);
    assert.deepEqual(now(), original, 'preview wrote');
    assert.deepEqual(f.on(), [false, false]);
    f.change(f.status, true);
    assert.deepEqual(f.on(), [true, true]);
    f.change(f.status, false);
    assert.deepEqual(f.on(), [false, false]);
    assert.deepEqual(now(), original);
  });

  test(`${provider} controls can be off while status is on`, () => {
    const f = together(provider);
    f.change(f.status, true);
    f.change(f.controls, false);
    assert.deepEqual(f.on(), [true, false]);
    assert.equal(controlEntries(), 0);
    f.change(f.status, false);
    assert.deepEqual(now(), original);
  });

  test(`${provider} undo leaves no controls without status`, () => {
    const f = together(provider);
    f.change(f.status, true);
    f.status.undo();
    assert.deepEqual(f.on(), [false, false]);
    assert.deepEqual(now(), original);
    f.change(f.status, true);
    f.change(f.status, false);
    // The controls come back only when the user turns them on.
    f.status.undo();
    assert.deepEqual(f.on(), [true, false]);
    assert.equal(controlEntries(), 0);
  });

  test(`${provider} settings that changed since the preview keep both as they were`, () => {
    const f = together(provider);
    const edit = () => {
      const edited = { ...now(), note: 'mine' };
      fs.writeFileSync(files[provider](), JSON.stringify(edited));
      return edited;
    };
    f.status.preview(true);
    const first = edit();
    assert.throws(() => f.status.apply(), /changed/);
    assert.deepEqual(now(), first);
    assert.deepEqual(f.on(), [false, false]);
    f.change(f.status, true);
    f.status.preview(false);
    const second = edit();
    second.other = 1;
    fs.writeFileSync(files[provider](), JSON.stringify(second));
    assert.throws(() => f.status.apply(), /changed/);
    assert.deepEqual(now(), second);
    assert.deepEqual(f.on(), [true, true]);
    // An undo that cannot work keeps the controls too.
    assert.throws(() => f.status.undo(), /changed/);
    assert.deepEqual(now(), second);
    assert.deepEqual(f.on(), [true, true]);
  });
}

test('an undo of the Rex hooks keeps the controls', () => {
  const f = together('claude');
  f.change(f.status, true);
  const before = json(settings);
  const setup = new IntegrationSetup({ home, plugin, settings });
  setup.preview();
  setup.apply();
  f.status.undo();
  assert.deepEqual(json(settings), before);
  assert.deepEqual(f.on(), [true, true]);
});

test('Claude answers that the Rex profile turned on alone survive a status undo', () => {
  const f = together('claude');
  f.change(f.controls, true);
  const alone = json(settings);
  // There is no status change to undo.
  assert.throws(() => f.status.undo(), /No integration/);
  assert.deepEqual([json(settings), f.on()], [alone, [false, true]]);
  f.change(f.status, true);
  assert.deepEqual(f.on(), [true, true]);
  f.status.undo();
  assert.deepEqual([json(settings), f.on()], [alone, [false, true]]);
  f.change(f.controls, false);
  assert.deepEqual(json(settings), originalClaude);
  // Rex's metadata hooks came first. The undo is not about either of them.
  rex.claude.main();
  const setup = new IntegrationSetup({ home, plugin, settings });
  setup.preview();
  setup.apply();
  f.change(f.controls, true);
  const both = json(settings);
  assert.throws(() => f.status.undo(), /changed/);
  assert.deepEqual([json(settings), f.on()], [both, [false, true]]);
  assert.equal(rex.claude.active(), true);
});

test('controls are added only as previewed', () => {
  const on = { status: false, controls: false };
  let settings = 'start';
  const setup = statusWithControls(
    {
      enabled: () => on.status,
      clear: () => {},
      preview: () => ({ before: settings, after: 'with status' }),
      apply: () => {
        on.status = true;
        // Someone else writes the file right after.
        settings = 'changed';
      },
      undo: () => (on.status = false),
    },
    {
      enabled: () => on.controls,
      over: (text) => text + ' and controls',
      preview: (enable) => ({
        before: settings,
        after: settings + (enable ? ' and controls' : ''),
      }),
      apply: () => (on.controls = !on.controls),
    },
  );
  assert.equal(setup.preview(true).after, 'with status and controls');
  assert.throws(() => setup.apply(), /preview again/);
  assert.deepEqual(on, { status: true, controls: false });
  // One preview is good for one change.
  assert.throws(() => setup.apply(), /Preview/);
});
