// The owner-run live check, against made-up apps and temporary files.
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');
const { WebSocket } = require('ws');
const { IntegrationSetup } = require('../../src/app/setup');
const { CodexDesktopSetup } = require('../../src/app/codex-setup');
const { HOLD_MS } = require('../../src/app/press-gesture');
const { WindowController } = require('../../src/app/window-controller');
const { recordDesktopHook } = require('../../src/mac/status');
const { pluginName } = require('../../src/platform/paths');
const { CompletionDisplay } = require('../../src/render/completion');
const { statusColors } = require('../../src/render/spec');
const { main } = require('../live/mac-desktop.cjs');
const {
  APPS,
  AUTHORIZATION,
  machine,
} = require('../live/mac-desktop/machine.cjs');

const allowed = { ASW_LIVE: '1', ASW_LIVE_AUTHORIZATION: AUTHORIZATION };
const uuid = (n) => `0000000${n}-0000-4000-8000-000000000000`;
const ids = {
  claude: {
    A: 'local_' + uuid(1),
    B: 'local_' + uuid(2),
    other: 'local_' + uuid(3),
  },
  codex: { A: uuid(4), B: uuid(5), other: uuid(6) },
};
const PRIVATE = /private|local_|0000-4000|\/Library|mac-live-/i;
let home;
beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'mac-live-'));
});
afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

function write(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.writeFileSync(
    file,
    typeof value === 'string' ? value : JSON.stringify(value),
    { mode: 0o600 },
  );
}
/** Every file's content, to prove that a run changed nothing. */
const contents = () =>
  Object.fromEntries(
    fs
      .readdirSync(home, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => path.join(entry.parentPath, entry.name))
      .sort()
      .map((file) => [file, fs.readFileSync(file, 'utf8')]),
  );

/** A Mac with both apps open, trial chats in each, and status hooks set up. */
function mac({ hooks = true } = {}) {
  let clock = 0,
    saves = 0;
  const plugin = path.join(
    home,
    'Library/Application Support/com.elgato.StreamDeck/Plugins',
    pluginName,
  );
  const sessions = path.join(
    home,
    'Library/Application Support/Claude/claude-code-sessions/account/org',
  );
  const settings = path.join(home, '.claude/settings.json');
  const codexHome = path.join(home, '.codex');
  const f = {
    opened: [],
    said: [],
    front: null,
    running: ['claude', 'codex'],
    copies: 1,
    /** How long one reading of the apps takes. */
    slow: 0,
    unsigned: [],
    threads: Object.entries(ids.codex).map(([label, id], n) => ({
      id,
      name: label === 'other' ? 'Private work' : 'DeckShep trial ' + label,
      cwd: '/private/folder',
      active: Date.now() - (n + 1) * 1000,
    })),
    sessions,
    settings,
    codexHome,
    plugin,
    session(label, fields = {}) {
      const file = path.join(sessions, ids.claude[label] + '.json');
      const before = fs.existsSync(file)
        ? JSON.parse(fs.readFileSync(file, 'utf8'))
        : {
            sessionId: ids.claude[label],
            title:
              label === 'other' ? 'Private work' : 'DeckShep trial ' + label,
            cwd: '/private/folder',
            isArchived: false,
            lastActivityAt: Date.now() - 1000,
            lastFocusedAt: 1000,
          };
      write(file, { ...before, ...fields });
      return file;
    },
    route(value) {
      f.saved = value;
      write(
        path.join(codexHome, '.codex-global-state.sqlite'),
        String(++saves),
      );
    },
    /** What an app does when it shows a chat. */
    show(provider, id) {
      f.front = provider;
      if (provider === 'codex') f.route('/local/' + id);
      else
        for (const label of Object.keys(ids.claude))
          f.session(label, {
            lastFocusedAt: ids.claude[label] === id ? Date.now() : 1000,
          });
    },
    onOpen(provider, id) {
      clock += 700;
      f.show(provider, id);
    },
    onWait() {},
    /** One hook event from the agent of a chat. */
    async hook(provider, label, event, fields = {}) {
      const recorded = await recordDesktopHook(
        provider,
        Buffer.from(
          JSON.stringify({
            session_id:
              provider === 'codex'
                ? ids.codex[label]
                : uuid(label === 'A' ? 7 : 8),
            hook_event_name: event,
            prompt: 'private prompt',
            ...fields,
          }),
        ),
        {
          state: path.join(plugin, 'state'),
          parent: provider === 'claude' ? 13 : 22,
          environment: {
            CLAUDE_CODE_ENTRYPOINT: 'claude-desktop',
            CLAUDE_CODE_HOST_SESSION_ID: ids.claude[label],
          },
          processes: f.machine.processes,
        },
      );
      assert.equal(recorded, true);
    },
  };
  const serial = { claude: '0x0-0x1', codex: '0x0-0x2', copy: '0x0-0x3' };
  const entry = (provider, asn = serial[provider]) =>
    `"App" ASN:${asn}: \n    bundleID="${APPS[provider].bundle}"\n    bundle path="/Applications/${APPS[provider].name}.app"\n    pid = ${provider === 'claude' ? 10 : 20} !\n\n`;
  const table = [
    [10, 1, '/Applications/Claude.app/Contents/MacOS/Claude'],
    [11, 10, '/Applications/Claude.app/Contents/Helpers/disclaimer'],
    [12, 11, '/data/claude.app/Contents/MacOS/claude'],
    [13, 12, '/bin/sh'],
    [20, 1, '/Applications/ChatGPT.app/Contents/MacOS/ChatGPT'],
    [21, 20, '/Applications/ChatGPT.app/Contents/Resources/codex'],
    [22, 21, '/bin/zsh'],
  ];
  const run = async (file, args) => {
    const name = path.basename(file);
    const entries = () => [
      ...f.running.map((provider) => f.entry?.(provider) ?? entry(provider)),
      ...(f.copies > 1 ? [entry('claude', serial.copy)] : []),
    ];
    if (name === 'lsappinfo' && args[0] === 'front') {
      clock += f.slow;
      return [
        `ASN:${serial[f.front] ?? '0x0-0x9'}:`,
        ...entries().map((text) => /ASN:[^:]+/.exec(text)[0] + '-"App":'),
        '',
      ].join('\n');
    }
    if (name === 'lsappinfo') return entries().join('');
    if (name === 'codesign') {
      if (
        f.unsigned.some((provider) => args.at(-1).includes(APPS[provider].name))
      )
        throw Error('App unverified');
      return '';
    }
    if (name === 'ps') {
      f.onProcesses?.();
      return table
        .map(
          ([pid, parent, command]) =>
            `${pid} ${parent} Thu Dec 17 09:00:00 2026 ${command}\n`,
        )
        .join('');
    }
    if (name === 'sqlite3') {
      if (f.closed && !args.at(-2).endsWith('?immutable=1'))
        throw Error('Codex chats unavailable');
      if (/state_\d/.test(args.at(-2))) return JSON.stringify(f.threads);
      return JSON.stringify(f.saved === undefined ? [] : [{ route: f.saved }]);
    }
    assert.equal(name, 'open');
    const [, app, link] = args;
    const provider = Object.keys(APPS).find((p) => app.includes(APPS[p].name));
    assert.ok(f.running.includes(provider), 'would have launched the app');
    f.opened.push(link);
    f.onOpen(provider, link.split(/session=|threads\//)[1]);
    return '';
  };
  for (const label of Object.keys(ids.claude)) f.session(label);
  write(path.join(codexHome, 'state_5.sqlite'), '');
  for (const name of [
    'manifest.json',
    'claude-hook.js',
    'codex-hook.js',
    'deckshep-claude-hook.js',
    'deckshep-codex-hook.js',
  ])
    write(path.join(plugin, name), '{}');
  write(settings, { theme: 'dark' });
  f.show('codex', ids.codex.A);
  f.show('claude', ids.claude.A);
  f.machine = machine({ home, run });
  if (hooks) {
    // The setup that the panel runs, so its own output is what gets checked.
    const directory = f.machine.plugin;
    const claude = new IntegrationSetup({ home, plugin: directory, settings });
    claude.preview(false, false, true);
    claude.apply();
    const codex = new CodexDesktopSetup({ directory, home: codexHome });
    codex.preview(true);
    codex.apply();
  }
  f.ports = {
    now: () => clock,
    wait: async (ms) => {
      clock += ms;
      await f.onWait();
    },
    confirmWithin: 200,
  };
  f.run = async (...args) => {
    f.said = [];
    f.code = await main(args, {
      env: allowed,
      say: (line) => f.said.push(line),
      on: () => f.machine,
      ports: f.ports,
      signal: f.signal,
    });
    const text = f.said.join('\n');
    assert.doesNotMatch(text, PRIVATE);
    return text;
  };
  return f;
}
async function reported() {
  const f = mac();
  await f.hook('claude', 'B', 'SessionStart');
  await f.hook('codex', 'B', 'SessionStart');
  return f;
}

test('nothing is read without current authorization, or in CI', async () => {
  for (const env of [
    {},
    { ASW_LIVE: '1' },
    { ASW_LIVE: '1', ASW_LIVE_AUTHORIZATION: 'test-owned-only' },
    { ...allowed, CI: 'true' },
  ])
    for (const command of [
      'check',
      'jump',
      'watch',
      'browser',
      'controls-on',
      'controls-off',
    ]) {
      const said = [];
      const code = await main([command], {
        env,
        say: (line) => said.push(line),
        on: () => assert.fail('looked at the Mac'),
      });
      assert.equal(code, 1);
      assert.match(said.join(), /ASW_LIVE=1|never run in CI/);
    }
  for (const args of [[], ['hooks'], ['check', 'rex'], ['jump', 'claude', 'x']])
    assert.equal(
      await main(args, {
        env: allowed,
        say: () => {},
        on: () => assert.fail('looked at the Mac'),
      }),
      1,
    );
  assert.throws(() => machine({ home: os.userInfo().homedir }), /temporary/);
});

test('the command itself refuses, and default tests do not find it', () => {
  const env = { ...process.env, HOME: home };
  for (const name of ['CI', 'ASW_LIVE', 'ASW_LIVE_AUTHORIZATION'])
    delete env[name];
  const run = spawnSync(
    process.execPath,
    ['--import', 'tsx', 'tests/live/mac-desktop.cjs', 'jump'],
    { env, encoding: 'utf8' },
  );
  assert.equal(run.status, 1);
  assert.match(run.stdout, /ASW_LIVE=1/);
  assert.ok(!/\.test\./.test('tests/live/mac-desktop.cjs'));
});

test('check passes on a Mac that is set up, and changes and opens nothing', async () => {
  const f = await reported();
  const before = contents();
  const text = await f.run('check');
  assert.equal(f.code, 0, text);
  assert.match(text, /10 passed, 0 failed, 0 not confirmed/);
  assert.match(text, /3 listed, 3 records read, 0 unreadable/);
  assert.match(text, /12 of 12 events/);
  assert.match(text, /8 of 8 events/);
  assert.deepEqual(contents(), before);
  assert.deepEqual(f.opened, []);
  await f.run('check', 'codex');
  assert.match(f.said.join('\n'), /5 passed/);
});

test('check says what an app update or an unfinished setup broke', async () => {
  const cases = [
    [
      (f) => (f.running = ['codex']),
      'FAIL  App running and signed: not running',
    ],
    [
      (f) =>
        (f.entry = (p) =>
          `"App" ASN:0x0-0x${p === 'claude' ? 1 : 2}: \n    id=1\n`),
      'FAIL  App running and signed: not running, or macOS describes it in a new way',
    ],
    [
      (f) => (f.unsigned = ['claude']),
      'FAIL  App running and signed: the signature',
    ],
    [(f) => (f.copies = 2), 'FAIL  App running and signed: two copies'],
    [
      // The reader alone would hide this: the older records still parse.
      (f) => f.session('B', { isArchived: 'no' }),
      'FAIL  Chat records: 2 listed, 2 records read, 1 unreadable (1 from the last day)',
    ],
    [
      (f) => {
        const file = f.session('B', { isArchived: 'no' });
        fs.utimesSync(file, 2, 2);
      },
      'pass  Chat records: 2 listed, 2 records read, 1 unreadable (0 from the last day)',
    ],
    [
      (f) => fs.rmSync(f.sessions, { recursive: true }),
      '?     Chat records: 0 listed',
    ],
    [
      (f) =>
        fs.rmSync(path.dirname(path.dirname(f.sessions)), { recursive: true }),
      'FAIL  Chat records: could not be read',
    ],
    [
      (f) =>
        ['A', 'B', 'other'].forEach((label) =>
          f.session(label, { lastFocusedAt: undefined, focusedTime: 5 }),
        ),
      'FAIL  Chat on screen can be read: no record says when it was shown',
    ],
    [
      (f) => f.session('A', { isArchived: true }),
      '?     Chat on screen can be read: none is shown',
    ],
    [(f) => (f.threads = []), '?     Chat records: 0 listed'],
    [(f) => (f.threads = [{ id: 5 }]), 'FAIL  Chat records: could not be read'],
    [(f) => f.route(undefined), 'FAIL  Chat on screen can be read: no'],
    [
      (f) => f.route('/settings'),
      '?     Chat on screen can be read: none is shown',
    ],
    [
      (f) => f.route('/local/' + uuid(9)),
      '?     Chat on screen can be read: yes, but it is not a listed chat',
    ],
    [
      (f) => fs.rmSync(path.join(f.plugin, 'claude-hook.js')),
      'FAIL  Hooks installed: DeckShep is not installed',
    ],
    [
      (f) => fs.rmSync(path.join(f.plugin, 'state/codex-setup.json')),
      'FAIL  Hooks installed: Show status is off',
    ],
    [
      (f) => {
        const hooks = JSON.parse(fs.readFileSync(f.settings, 'utf8'));
        delete hooks.hooks.Stop;
        write(f.settings, hooks);
      },
      'FAIL  Hooks installed: 11 of 12 events',
    ],
    [
      (f) => write(path.join(f.codexHome, 'hooks.json'), '{'),
      'FAIL  Hooks installed: the setup could not be read',
    ],
    [
      (f) =>
        fs.rmSync(path.join(f.plugin, 'state/desktop'), { recursive: true }),
      '?     Hooks have reported: not since Show status was turned on. Trust them',
    ],
  ];
  for (const [change, line] of cases) {
    fs.rmSync(home, { recursive: true });
    fs.mkdirSync(home, { mode: 0o700 });
    const f = await reported();
    change(f);
    const text = await f.run('check');
    assert.ok(text.includes(line), `${line}\n---\n${text}`);
    assert.equal(f.code, line.startsWith('pass') ? 0 : 1, text);
  }
});

test('jump opens only the trial chats, and times each one', async () => {
  const f = await reported();
  const before = contents();
  const text = await f.run('jump');
  assert.equal(f.code, 0, text);
  // Claude shows A already, so its first press has to be B.
  const claude = (label) => APPS.claude.link(ids.claude[label]);
  const codex = (label) => APPS.codex.link(ids.codex[label]);
  assert.deepEqual(f.opened, [
    claude('B'),
    claude('A'),
    codex('B'),
    codex('A'),
    claude('B'),
    codex('B'),
  ]);
  assert.equal(
    text.match(/link \d+ ms, on screen 700 ms, dot 700 ms$/gm)?.length,
    6,
    text,
  );
  // Only the made-up apps wrote: no setting, hook or status changed.
  const ours = (files) =>
    Object.entries(files).filter(
      ([file]) => !/claude-code-sessions|global-state/.test(file),
    );
  assert.deepEqual(ours(contents()), ours(before));
});

test('jump finds the trial chats after Codex has closed its records', async () => {
  const f = mac({ hooks: false });
  f.closed = true;
  const text = await f.run('jump', 'codex');
  assert.equal(f.code, 0, text);
  assert.equal(f.opened.length, 3);
});

test('jump keeps a key for trial chats that were last used long ago', async () => {
  const f = mac({ hooks: false });
  for (const label of ['A', 'B']) f.session(label, { lastActivityAt: 1000 });
  const text = await f.run('jump', 'claude');
  assert.equal(f.code, 0, text);
  assert.equal(f.opened.length, 3);
});

test('jump reports a chat that did not open, stay or come to the front', async () => {
  const cases = [
    [() => {}, /the key said Focus unknown; another chat or view is on screen/],
    [
      (f) => f.show('claude', ids.claude.other),
      /another chat or view is on screen/,
    ],
    [
      (f, provider, id) => {
        f.show(provider, id);
        f.front = null;
      },
      /the key said Focus unknown; its app is not in front/,
    ],
    [
      // The user clicks another chat a moment later.
      (f, provider, id) => {
        f.show(provider, id);
        f.onWait = () => f.show(provider, ids.claude.other);
      },
      /it did not stay on screen/,
    ],
  ];
  for (const [onOpen, message] of cases) {
    const f = mac();
    f.onOpen = (...args) => {
      f.onWait = () => {};
      onOpen(f, ...args);
    };
    const text = await f.run('jump', 'claude');
    assert.equal(f.code, 1);
    assert.match(text, message);
    assert.match(text, /FAIL {2}Claude B: link \d+ ms/);
  }
});

test('jump does not accept a Codex chat that ChatGPT cannot name', async () => {
  const f = mac();
  f.route(undefined);
  f.onOpen = () => (f.front = 'codex');
  const text = await f.run('jump', 'codex');
  // The key itself falls back to the app in front, so only this run notices.
  assert.doesNotMatch(text, /Focus unknown/);
  assert.match(text, /FAIL.*the chat on screen could not be read/);
});

test('jump refuses before it opens anything unless each name matches one chat', async () => {
  const cases = [
    [(f) => f.session('B', { title: 'DeckShep trial b' }), /0 unarchived/],
    [(f) => f.session('B', { isArchived: true }), /0 unarchived/],
    [(f) => f.session('other', { title: 'DeckShep trial B' }), /2 unarchived/],
    [
      // A key would show this folder's name, but the chat has no name.
      (f) => f.session('B', { title: null, cwd: '/private/DeckShep trial B' }),
      /0 unarchived/,
    ],
    [(f) => (f.threads[1].name = null), /ChatGPT: 0 unarchived/],
    [(f) => (f.threads = [{ id: 5 }]), /could not be read/],
    [(f) => (f.running = ['claude']), /ChatGPT is not running.*Nothing was/],
    [(f) => (f.unsigned = ['claude']), /Claude is not running, or could not/],
  ];
  for (const [change, message] of cases) {
    const f = mac({ hooks: false });
    change(f);
    assert.match(await f.run('jump'), message);
    assert.equal(f.code, 1);
    assert.deepEqual(f.opened, []);
    fs.rmSync(path.join(home, 'Library'), { recursive: true });
    fs.rmSync(path.join(home, '.codex'), { recursive: true });
  }
});

test('jump stops when an app quits, and cannot open another link', async (t) => {
  const f = mac({ hooks: false });
  const { onOpen } = f;
  f.onOpen = (...args) => {
    onOpen(...args);
    f.running = ['codex'];
  };
  const text = await f.run('jump');
  assert.match(text, /stopped here\. Claude is not running/);
  assert.equal(f.opened.length, 1);
  const g = mac({ hooks: false });
  t.mock.method(APPS.claude, 'link', () => 'claude://another');
  assert.match(await g.run('jump', 'claude'), /FAIL.*link never/);
  assert.deepEqual(g.opened, []);
});

test('jump checks the state that every key draws', async (t) => {
  const f = await reported();
  await f.hook('claude', 'A', 'UserPromptSubmit');
  await f.hook('claude', 'B', 'StopFailure');
  await f.hook('codex', 'A', 'PermissionRequest', { tool_name: 'shell' });
  const text = await f.run('jump');
  assert.equal(f.code, 0, text);
  const { working } = statusColors;
  try {
    statusColors.working = '#000000';
    assert.match(
      await f.run('jump', 'claude'),
      /FAIL.*Claude A has the wrong colour/,
    );
  } finally {
    statusColors.working = working;
  }
  t.mock.getter(WindowController.prototype, 'dot', () => undefined);
  assert.match(await f.run('jump', 'codex'), /FAIL.*has no dot/);
  assert.equal(f.code, 1);
});

test('jump knows that Done was read while the next key was being pressed', async () => {
  // On the owner's Mac a reading takes long enough for the two seconds to pass
  // inside the next press, between two of the check's own readings.
  for (const slow of [0, 50, 100, 150, 200, 300]) {
    const f = await reported();
    f.slow = slow;
    await f.hook('codex', 'B', 'UserPromptSubmit');
    await f.hook('codex', 'B', 'Stop');
    const text = await f.run('jump');
    assert.equal(f.code, 0, `${slow} ms\n${text}`);
  }
});

test('jump notices a Done that never clears, or clears too early', async (t) => {
  for (const [acknowledged, message] of [
    [false, /ChatGPT B does not say Ready, but Done/],
    [true, /ChatGPT B does not say Done, but Ready/],
  ]) {
    const f = await reported();
    f.slow = 200;
    await f.hook('codex', 'B', 'UserPromptSubmit');
    await f.hook('codex', 'B', 'Stop');
    t.mock.method(
      CompletionDisplay.prototype,
      'acknowledged',
      () => acknowledged,
    );
    assert.match(await f.run('jump'), message);
    assert.equal(f.code, 1);
    t.mock.restoreAll();
  }
});

/** The prompts from the guide, as each app's hooks would report them. */
async function prompts(f, provider) {
  const ask = provider === 'claude' ? 'AskUserQuestion' : 'request_user_input';
  const other = provider === 'claude' ? 'codex' : 'claude';
  const steps = [
    () => f.show(other, ids[other].A),
    () => f.hook(provider, 'B', 'UserPromptSubmit'),
    () => f.hook(provider, 'B', 'Stop'),
    () => f.show(provider, ids[provider].B),
    ...Array(8).fill(() => {}),
    () => f.show(provider, ids[provider].A),
    () => f.hook(provider, 'B', 'UserPromptSubmit'),
    () => f.hook(provider, 'B', 'PermissionRequest', { tool_name: 'shell' }),
    () => f.hook(provider, 'B', 'UserPromptSubmit'),
    () =>
      f.hook(provider, 'B', 'PreToolUse', { tool_name: ask, tool_use_id: 'q' }),
  ];
  return steps;
}

test('watch times each status, checks its key, and never opens a chat', async () => {
  const f = await reported();
  const steps = [
    ...(await prompts(f, 'claude')),
    ...(await prompts(f, 'codex')),
  ];
  f.onWait = async () => steps.shift()?.();
  f.ports.limit = 60_000;
  const text = await f.run('watch');
  assert.equal(f.code, 0, text);
  assert.match(text, /11 passed, 0 failed, 0 not confirmed/);
  for (const line of [
    /^Watching for up to 1 minutes.*send the prompts/,
    /Claude still to see: Done; Done, then Ready; Approve; Asking/,
    /ChatGPT still to see: nothing/,
    /Claude B: Ready → Working, after \d/,
    /Claude B: Working → Done, after 0\.5 s/,
    /Claude B: Done → Ready, after 2\.5 s/,
    /ChatGPT B: Working → Approve, after 0\.5 s/,
    /ChatGPT B: Working → Asking, after 0\.5 s/,
  ])
    assert.match(text, line);
  assert.deepEqual(f.opened, []);
});

test('watch reports a wrong key, a failed reading, and what it did not see', async () => {
  const f = await reported();
  const stop = new AbortController();
  f.signal = stop.signal;
  const { working } = statusColors;
  const steps = [
    () => f.hook('claude', 'B', 'UserPromptSubmit'),
    () => (f.running = ['codex']),
    () => (f.running = ['claude', 'codex']),
    () => stop.abort(),
  ];
  f.onWait = async () => steps.shift()();
  try {
    statusColors.working = '#000000';
    const text = await f.run('watch', 'claude');
    assert.equal(f.code, 1);
    assert.match(text, /wrong .*Claude B has the wrong colour/);
    assert.match(text, /FAIL {2}Wrong key: Claude B has the wrong colour/);
    assert.match(text, /Claude is not running/);
    assert.match(text, /\? {5}Readings: 1 of \d failed/);
    assert.match(text, /\? {5}Approve: not seen/);
  } finally {
    statusColors.working = working;
  }
});

test('a waiting chat keeps its status when one process reading fails', async () => {
  const f = await reported();
  await f.hook('codex', 'A', 'PermissionRequest', { tool_name: 'shell' });
  const stop = new AbortController();
  f.signal = stop.signal;
  const steps = [
    () => (f.onProcesses = () => assert.fail('one slow ps')),
    () => {},
    () => (f.onProcesses = undefined),
    () => {},
    () => stop.abort(),
  ];
  f.onWait = () => steps.shift()();
  const text = await f.run('watch', 'codex');
  assert.match(text, /start {2}ChatGPT A: Approve/);
  assert.doesNotMatch(text, /FAIL|wrong |→/);
});

test('Ctrl-C does not turn the reading it interrupts into a failure', async () => {
  const f = await reported();
  await f.hook('codex', 'A', 'PermissionRequest', { tool_name: 'shell' });
  const stop = new AbortController();
  f.signal = stop.signal;
  // The terminal sends Ctrl-C to the command that is reading, too.
  f.onWait = () => {
    f.onProcesses = () => {
      stop.abort();
      throw Error('interrupted');
    };
  };
  const text = await f.run('watch', 'codex');
  assert.doesNotMatch(text, /FAIL|wrong |→/);
  assert.match(text, /not seen/);
});

test('a run ends when a trial chat is replaced, and credits it with nothing more', async () => {
  // As on the owner's Mac: the key then stands for the app, whose status may
  // come from any chat.
  const f = await reported();
  f.ports.limit = 60_000;
  const steps = [
    () => f.hook('codex', 'B', 'UserPromptSubmit'),
    () => {
      f.threads = f.threads.map((chat) =>
        chat.id === ids.codex.other
          ? { ...chat, name: 'DeckShep trial B' }
          : { ...chat, name: 'Archived ' + chat.name },
      );
      return f.hook('codex', 'other', 'PermissionRequest', {
        tool_name: 'shell',
      });
    },
  ];
  f.onWait = async () => steps.shift()?.();
  const text = await f.run('watch', 'codex');
  assert.equal(f.code, 1);
  assert.match(text, /pass {2}Working: seen/);
  assert.match(text, /\? {5}Approve: not seen/);
  assert.match(text, /\? {5}Stopped early: ChatGPT A was archived/);
  assert.doesNotMatch(text, /FAIL|wrong /);
  const g = await reported();
  g.onWait = () => g.session('A', { isArchived: true });
  assert.match(
    await g.run('jump', 'claude'),
    /stopped here\. Claude A was archived/,
  );
});

/** Runs the browser deck, with a page connected to it. */
async function live(t, f, ...args) {
  const stop = new AbortController();
  // A deck left open would keep a failed test's process alive.
  t.after(() => stop.abort());
  f.signal = stop.signal;
  const wait = f.ports.wait;
  // Let the page's messages in between two turns of the made-up clock.
  f.ports.wait = async (ms) => {
    if (!f.paused) await wait(ms);
    await delay(2);
  };
  f.ports.limit = Infinity;
  const ended = f.run('browser', ...args);
  let origin;
  while (!(origin = /http:\S+/.exec(f.said.join('\n'))?.[0])) {
    assert.equal(f.code, undefined, f.said.join('\n'));
    await delay(5);
  }
  const connect = async (from = origin) => {
    const socket = new WebSocket(origin.replace('http', 'ws') + '/control', {
      origin: from,
    });
    const page = { socket, state: undefined };
    page.closed = new Promise((resolve) => socket.once('close', resolve));
    const replies = new Map();
    let sequence = 0;
    socket.on('message', (raw) => {
      const message = JSON.parse(raw);
      page.state = message.state;
      replies.get(message.id)?.(message);
    });
    page.send = (method, key) =>
      new Promise((resolve) => {
        replies.set(++sequence, resolve);
        socket.send(JSON.stringify({ id: sequence, method, key }));
      });
    page.until = async (check) => {
      const end = Date.now() + 5000;
      while (!page.state || !check(page.state)) {
        assert.ok(Date.now() < end, JSON.stringify(page.state?.trouble));
        await delay(5);
      }
      return page.state;
    };
    await new Promise((resolve, reject) => {
      socket.once('open', resolve);
      socket.once('error', reject);
    });
    // A key accepts a press 350 ms after it was drawn.
    await delay(30);
    return page;
  };
  return {
    origin,
    connect,
    ended,
    stop: () => {
      stop.abort();
      return ended;
    },
  };
}
const lines = (state) => state.keys.map((key) => key.lines.join(' '));

test('the browser deck shows only the trial chats and opens the one pressed', async (t) => {
  const f = await reported();
  const deck = await live(t, f);
  const page = await deck.connect();
  const first = await page.until(() => true);
  assert.deepEqual(
    lines(first)
      .slice(0, 5)
      .map((text) => text.slice(0, 16))
      .sort(),
    [
      'DeckShep trial A',
      'DeckShep trial A',
      'DeckShep trial B',
      'DeckShep trial B',
      'No agent',
    ],
  );
  assert.doesNotMatch(
    JSON.stringify({ ...first, keys: first.keys.map(({ lines }) => lines) }) +
      first.keys
        .map(({ image }) => Buffer.from(image.split(',')[1], 'base64'))
        .join(),
    PRIVATE,
  );
  const key = first.keys.findIndex(
    ({ lines, dot }) => lines.join(' ').includes('trial') && !dot,
  );
  const { error, state } = await page.send('press', key);
  assert.equal(error, undefined);
  assert.equal(f.opened.length, 1);
  assert.match(state.presses[0].opened, /^(Claude|ChatGPT) [AB]$/);
  assert.equal(typeof state.presses[0].shownMs, 'number');
  assert.ok(state.keys[key].dot);
  // Row three does nothing.
  await page.send('press', 12);
  assert.equal(f.opened.length, 1);
  const text = await deck.stop();
  assert.match(text, /opened (Claude|ChatGPT) [AB], link \d+ ms/);
  assert.equal(f.code, 0, text);
});

test('the browser deck does not count an ignored second click as a pass', async (t) => {
  const f = await reported();
  const deck = await live(t, f);
  const page = await deck.connect();
  const { keys } = await page.until(() => true);
  // Next has another target after the first click. A chat's own key would open it twice.
  const key = keys.findIndex(({ lines }) => lines[0] === 'Next agent');
  // The second click comes before the key accepts another press. The made-up
  // clock would otherwise pass those 350 ms on a slow machine.
  f.paused = true;
  await page.send('press', key);
  await page.send('press', key);
  f.paused = false;
  const text = await deck.stop();
  assert.equal(f.opened.length, 1, text);
  assert.match(text, /pass {2}.*: \+\d+\.\d s, opened (Claude|ChatGPT) [AB]/);
  assert.match(
    text,
    /\? {5}.*: \+\d+\.\d s, opened nothing, then showed Press again/,
  );
  assert.equal(f.code, 1);
});

test('holding Next in the browser deck goes back instead of forward', async (t) => {
  const f = await reported();
  const deck = await live(t, f);
  const page = await deck.connect();
  await page.until(() => true);
  const dot = (state) => state.keys.findIndex((key) => key.dot);
  const from = dot(page.state);
  // A hold takes real time, and a press older than two seconds is refused.
  f.paused = true;
  assert.equal((await page.send('down', 5)).error, undefined);
  await delay(HOLD_MS + 100);
  const { state } = await page.send('up', 5);
  f.paused = false;
  assert.equal(f.opened.length, 1);
  assert.equal(dot(state), (from + 3) % 4);
  await delay(30);
  // A short press then returns to the chat it came from.
  assert.equal(dot((await page.send('press', 5)).state), from);
  assert.equal(f.opened.length, 2);
});

test('the browser deck groups in memory, and saves nothing', async (t) => {
  const f = await reported();
  const before = contents();
  const deck = await live(t, f);
  const page = await deck.connect();
  await page.send('press', 8);
  const grouped = await page.until((s) => /^Claude 2 agents/.test(lines(s)[0]));
  assert.match(lines(grouped)[1], /^Codex 2 agents/);
  assert.deepEqual(f.opened, []);
  await deck.stop();
  assert.deepEqual(contents(), before);
});

test('another website cannot reach the browser deck, and one key is down at a time', async (t) => {
  const f = await reported();
  const deck = await live(t, f);
  await assert.rejects(deck.connect('https://example.com'));
  const page = await deck.connect();
  const other = await deck.connect();
  assert.equal((await fetch(deck.origin + '/../machine.cjs')).status, 404);
  assert.match((await page.send('press', 15)).error, /no such key/);
  assert.match((await page.send('open', 1)).error, /no such command/);
  assert.match((await page.send('up', 1)).error, /not down/);
  // Next acts on release, so a page that closes must not press it.
  assert.equal((await page.send('down', 5)).error, undefined);
  assert.match((await other.send('press', 1)).error, /Another key/);
  assert.match((await other.send('up', 5)).error, /not down/);
  page.socket.terminate();
  await delay(50);
  assert.deepEqual(f.opened, []);
  assert.equal((await other.send('press', 12)).error, undefined);
  await deck.stop();
});

test('the browser deck says when an app quits, and ends when a trial chat goes', async (t) => {
  const f = await reported();
  const deck = await live(t, f);
  const page = await deck.connect();
  f.running = ['codex'];
  const { trouble } = await page.until((s) => s.trouble);
  assert.match(trouble, /Claude is not running/);
  await page.send('press', 1);
  assert.deepEqual(f.opened, []);
  f.running = ['claude', 'codex'];
  await page.until((s) => !s.trouble);
  f.session('B', { isArchived: true });
  assert.match(await deck.ended, /Claude B was archived/);
  await page.closed;
});

test('the browser deck ends by itself', async () => {
  const f = await reported();
  f.ports.limit = 3000;
  assert.match(await f.run('browser'), /The time is up/);
});

test('an unexpected error prints none of its details', async () => {
  const said = [];
  const code = await main(['check'], {
    env: allowed,
    say: (line) => said.push(line),
    on: () => {
      throw Error('/private/path');
    },
  });
  assert.equal(code, 1);
  assert.deepEqual(said, ['Stopped by an unexpected error.']);
});

test('live deck controls change only their own hooks, and all of them go again', async () => {
  const f = mac();
  const built = [];
  f.ports.build = async ({ controls }) => {
    built.push(controls);
    write(path.join(controls, 'bin/mac-control-hook'), '');
  };
  const files = [f.settings, path.join(f.codexHome, 'hooks.json')];
  const read = () =>
    files.map((file) => JSON.parse(fs.readFileSync(file, 'utf8')));
  const before = read();
  const text = await f.run('controls-on');
  assert.equal(f.code, 0, text);
  assert.match(text, /Claude: live deck controls are on/);
  assert.match(text, /\/hooks/);
  assert.equal(built.length, 1);
  const count = (settings) => Object.values(settings.hooks).flat().length;
  assert.deepEqual(
    read().map((settings, n) => count(settings) - count(before[n])),
    [7, 5],
  );
  assert.match(await f.run('controls-off'), /ChatGPT: .* are off/);
  assert.deepEqual(read(), before);
  assert.deepEqual(fs.readdirSync(built[0]), ['control-backups']);
  assert.equal(await f.run('controls-off'), '', 'nothing to do');
  fs.rmSync(path.join(f.plugin, 'state/claude-setup.json'));
  assert.match(await f.run('controls-on', 'claude'), /Show status first/);
  assert.equal(f.code, 1);
  assert.deepEqual(read(), before);
});

test('row three of the browser deck answers only a trial chat', async (t) => {
  const f = await reported();
  let given;
  f.ports.answers = {
    enabled: () => true,
    message: () => 'Next.',
    open: async (ports) => {
      given = ports;
      return { close: async () => {} };
    },
    settle: () => {},
  };
  const answers = [];
  const ask = (label) => {
    const event = {
      provider: 'claude',
      name: 'PermissionRequest',
      session: uuid(7),
      chat: ids.claude[label],
      raw: Buffer.from('{"tool_name":"Bash","tool_input":{}}'),
    };
    if (!given.wants(event)) return false;
    const ended = new AbortController();
    given.request({
      ...event,
      sender: { app: { pid: 10 } },
      ended: ended.signal,
      answer: async (output) => {
        ended.abort();
        answers.push(output);
        return 'printed';
      },
    });
    return true;
  };
  await f.hook('claude', 'A', 'UserPromptSubmit');
  const deck = await live(t, f);
  const page = await deck.connect();
  const row = (state) =>
    state.keys.slice(10).map(({ lines }) => lines.join(' ').trim());
  assert.equal(ask('other'), false);
  assert.equal(ask('A'), true);
  await page.until((s) => row(s)[0] === 'Approve');
  // Another app in front hides the keys, but a click on this page does not.
  f.front = null;
  await page.until((s) => row(s)[0] === '');
  const gone = f.ports.now();
  while (f.ports.now() - gone < 3000) await delay(5);
  await page.send('focus');
  await delay(30);
  assert.equal(row((await page.send('state')).state)[0], '');
  f.front = 'claude';
  await page.until((s) => row(s)[0] === 'Approve');
  f.front = null;
  // Every key is armed 350 ms after it was drawn.
  await delay(30);
  await page.send('press', 11);
  await page.until(() => answers.length === 1);
  assert.equal(answers[0].hookSpecificOutput.decision.behavior, 'deny');
  assert.deepEqual(f.opened, []);
  assert.match(await deck.stop(), /Row three can answer the trial chats/);
});
