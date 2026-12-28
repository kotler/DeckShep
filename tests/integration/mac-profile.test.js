const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { harness } = require('../helpers/plugin-harness');
const { MacControls } = require('../../src/mac/controls');
const { MacDictation } = require('../../src/mac/dictation');
const { MacSource } = require('../../src/mac/source');
const { TerminalRequests } = require('../../src/mac/terminal-requests');

const uuid = (n) => `0000000${n}-0000-4000-8000-000000000000`;
/** The plugin with the Mac profile over made-up apps. Nothing real is read. */
async function deck({ appear = true, herdr, rex, microphone } = {}) {
  const now = 1.8e12;
  const f = {
    opened: [],
    lists: { claude: 0, codex: 0 },
    setups: [],
    enabled: { claude: false, codex: false },
    front: null,
    shown: { claude: 'local_a', codex: uuid(1) },
    reports: {},
    said: [],
    hooksOn: true,
  };
  f.terminal = new TerminalRequests(() => f.hooksOn);
  f.requests = f.terminal.profile();
  f.commands = [];
  f.looks = [];
  f.quit = () => false;
  const chats = {
    claude: [
      { id: 'local_a', label: 'Alpha', activeAt: now - 1 },
      { id: 'local_b', label: 'Beta', activeAt: now - 2 },
    ],
    codex: [{ id: uuid(1), label: 'Gamma', activeAt: now - 3 }],
  };
  f.chats = chats;
  const setup = (provider) => ({
    enabled: () => f.enabled[provider],
    preview: (enable) => {
      f.setups.push([provider, 'preview', enable]);
      return { before: '{}', after: '{"hooks":1}' };
    },
    apply: () => {
      f.setups.push([provider, 'apply']);
      f.enabled[provider] = !f.enabled[provider];
    },
    undo: () => f.setups.push([provider, 'undo']),
    clear: () => f.setups.push([provider, 'clear']),
  });
  const allowed = { claude: false, codex: false };
  const controls = (provider) => ({
    enabled: () => allowed[provider],
    preview: (enable) => {
      f.setups.push([provider, 'controls', enable]);
      return { before: '{}', after: '{"hooks":2}' };
    },
    apply: () => (allowed[provider] = !allowed[provider]),
  });
  const mac = {
    rexInFront: rex?.front,
    hasQuit: async (app) => {
      f.looks.push(app);
      return f.quit(app);
    },
    bringForward: async (app) => {
      herdr.opened.push([app, herdr.writes.length]);
      await herdr.onOpen?.();
    },
    peerInFront: async (pid) => {
      herdr.probes.push(pid);
      return f.front === 'herdr';
    },
    controls: { claude: controls('claude'), codex: controls('codex') },
    claudeRequests: { mac: f.requests },
    source: (settings) =>
      (f.source = new MacSource(
        settings,
        {
          apps: async () =>
            ['claude', 'codex'].map((provider, n) => ({
              provider,
              launch: provider + '-1',
              pid: n + 1,
              path: `/Applications/${provider}.app`,
              front: f.front === provider,
            })),
          open: async (app, link) => {
            f.opened.push(link ?? app.path);
            if (f.stuck) return;
            f.front = app.provider;
            if (link)
              f.shown[app.provider] = link.split(/session=|threads\//)[1];
          },
        },
        Object.fromEntries(
          ['claude', 'codex'].map((provider) => [
            provider,
            {
              list: async () => {
                f.lists[provider]++;
                return {
                  chats: chats[provider],
                  shown: f.shown[provider],
                };
              },
            },
          ]),
        ),
        {
          reports: async ({ provider }) => f.reports[provider] ?? [],
          heard: () => false,
        },
        () => now,
        new MacControls({
          terminal: f.terminal,
          enabled: (provider) => allowed[provider] && f.enabled[provider],
          since: () => undefined,
          message: () => settings.read().queueMessage,
          open: async (ports) => {
            f.ports = ports;
            return { close: async () => {} };
          },
          settle: () => {},
        }),
        microphone &&
          new MacDictation(
            {
              enabled: () => settings.read().dictation,
              shortcut: () => ({ key: 'D', modifiers: 'command' }),
              open: async (events) => {
                f.helper = events;
                for (const app of ['claude', 'codex'])
                  events.phase(app, 'ready');
                return {
                  send: (command) => f.commands.push(command),
                  close: () => events.closed(),
                };
              },
            },
            () => now,
          ),
      )),
    dictation: {
      openSettings: async () => f.opened.push('settings'),
      showHelper: async () => f.opened.push('helper'),
    },
    setup: { claude: setup('claude'), codex: setup('codex') },
  };
  /** Turns both apps' status and controls on, with the chats shown. */
  f.allow = async () => {
    f.enabled.claude = f.enabled.codex = true;
    allowed.claude = allowed.codex = true;
    await f.save({ ...both, macQueueMessage: 'Next.' });
  };
  f.answers = [];
  f.hook = (name, chat = 'local_a') => {
    const provider = chat.startsWith('local_') ? 'claude' : 'codex';
    const event = {
      provider,
      name,
      session: uuid(1),
      chat: provider === 'claude' ? chat : undefined,
      raw: Buffer.from('{"tool_name":"Bash","tool_input":{}}'),
    };
    if (!f.ports.wants(event)) return undefined;
    const ended = new AbortController();
    f.ports.request({
      ...event,
      sender: { app: { pid: provider === 'claude' ? 1 : 2 } },
      ended: ended.signal,
      answer: async (output) => {
        if (ended.signal.aborted) return 'ended';
        ended.abort();
        if (output) f.answers.push(output);
        return output ? 'printed' : 'passed';
      },
    });
    return ended;
  };
  f.row = () => [10, 11, 12, 13, 14].map((k) => f.text(k).join(' '));
  f.timers = [];
  f.h = harness({
    experimentalHerdrApp: true,
    appFocusBackend: herdr?.backend,
    appCoreStatus: herdr?.core,
    herdrApprovalLabels: true,
    ...(rex && { backendFactory: rex.create }),
    ...(rex?.metadataFactory && { metadataFactory: rex.metadataFactory }),
    mac,
    setInterval: (work, ms) => f.timers.push([work, ms]),
  });
  const { h } = f;
  if (rex) h.api.keys.clear(); // The harness pre-populates an unrelated Rex deck.
  const context = (k) => `mac:${Math.floor(k / 5)},${k % 5}`;
  f.press = async (k, age = 400) => {
    h.tick(age);
    const c = h.controller('mac');
    c.keyDown(context(k));
    await c.keyUp(context(k));
  };
  /** Holds a key down, and returns what lets it go. */
  f.hold = async (k, age = 400) => {
    h.tick(age);
    const c = h.controller('mac');
    c.keyDown(context(k));
    for (let n = 0; n < 20; n++) await new Promise((r) => setImmediate(r));
    return async (ms) => {
      h.tick(ms);
      await c.keyUp(context(k));
    };
  };
  f.leave = (k) => h.controller('mac').detach(context(k));
  f.emit = (event, k = 0, payload) =>
    h.socket.emit(
      'message',
      JSON.stringify({ event, context: context(k), payload }),
    );
  f.settle = async () => {
    for (let n = 0; n < 4; n++) await h.controller('mac').settled();
  };
  f.panel = (payload) => {
    f.emit('sendToPlugin', 0, payload);
    return h.socket.frames
      .filter(({ event }) => event === 'sendToPropertyInspector')
      .at(-1)?.payload;
  };
  f.save = async (preferences) => {
    f.panel({ kind: 'preferences', preferences });
    await f.settle();
  };
  f.svg = (k) =>
    Buffer.from(
      h.socket.frames
        .filter((x) => x.event === 'setImage' && x.context === context(k))
        .at(-1)
        .payload.image.split(',')[1],
      'base64',
    ).toString();
  /** The key's words, title first and status last. The app stands above the title,
   * and is listed before the status. */
  f.text = (k) => {
    const words = (part) =>
      [...part.matchAll(/<text[^>]*>([^<]*)</g)].map((m) => m[1]);
    const [app = ''] = /<g id="agent-app">.*?<\/g>/.exec(f.svg(k)) ?? [];
    return words(f.svg(k).replace(app, '')).toSpliced(-1, 0, ...words(app));
  };
  f.tap = async (k) => {
    h.tick(400);
    f.emit('keyDown', k);
    f.emit('keyUp', k);
    // Presses run in the profile's own queue.
    for (let n = 0; n < 20; n++) await new Promise((r) => setImmediate(r));
    await f.settle();
  };
  f.settings = () =>
    h.socket.frames.filter((x) => x.event === 'setGlobalSettings').at(-1)
      ?.payload;
  if (appear) {
    await h.appear('mac');
    await f.settle();
  }
  return f;
}
const both = { macShowClaudeChats: true, macShowCodexChats: true };

test('the Mac profile is refused unless the build turns it on', async () => {
  const h = harness({ experimentalHerdrApp: true });
  assert.throws(() => h.controller('mac'), /Unknown controller/);
  await h.appear('mac');
  const images = h.socket.frames.filter((x) => x.event === 'setImage');
  assert.equal(images.length, 15);
  assert.match(
    Buffer.from(images[0].payload.image.split(',')[1], 'base64').toString(),
    /setup error/,
  );
});

test('a new Mac profile shows one key per app and reads no chat list', async () => {
  const f = await deck();
  assert.deepEqual(f.lists, { claude: 0, codex: 0 });
  assert.equal(f.text(0)[0], 'Claude app');
  assert.equal(f.text(1)[0], 'Codex app');
  for (let k = 10; k < 15; k++) assert.deepEqual(f.text(k), []);
  await f.tap(1);
  assert.deepEqual(f.opened, ['/Applications/codex.app']);
  assert.equal(f.settings(), undefined, 'nothing was saved');
});

test('Show chats works per app from the panel, and is saved', async () => {
  const f = await deck();
  await f.save({ macShowClaudeChats: true });
  assert.equal(f.lists.codex, 0);
  assert.deepEqual([0, 1, 2].map((k) => f.text(k)[0]).sort(), [
    'Alpha',
    'Beta',
    'Codex app',
  ]);
  assert.deepEqual(f.settings().profiles.mac, { macShowClaudeChats: true });
  // Stream Deck returns the saved settings to a restarted plugin.
  const next = await deck({ appear: false });
  next.h.socket.emit(
    'message',
    JSON.stringify({
      event: 'didReceiveGlobalSettings',
      payload: { settings: f.settings() },
    }),
  );
  await next.h.appear('mac');
  await next.settle();
  assert.ok(next.lists.claude > 0);
  assert.equal(next.lists.codex, 0);
  await f.save({ macShowClaudeChats: false });
  const reads = f.lists.claude;
  await f.settle();
  assert.equal(f.lists.claude, reads);
});

/** What Stream Deck returns when the plugin asks for its saved settings. */
const load = async (f, settings) => {
  f.emit('didReceiveGlobalSettings', 0, { settings });
  await flush();
  await f.settle();
};
const recommended = {
  macShowClaudeChats: true,
  macShowCodexChats: true,
  macShowRexAgents: true,
  macShowHerdrAgents: true,
  macHerdrFocusRequestEnabled: true,
  macDictation: true,
};

test('a new user sees every agent at once, and nothing that needs a click is on', async () => {
  const rex = rexFixture();
  const f = await deck({ rex, microphone: true });
  assert.deepEqual(f.lists, { claude: 0, codex: 0 }, 'nothing before the load');
  assert.equal(f.helper, undefined);
  assert.equal(rex.bridges.length, 1, 'only the separate Rex profile');
  await load(f, {});
  const { macQueueMessage, ...choices } = f.settings().profiles.mac;
  assert.deepEqual(choices, recommended);
  assert.match(macQueueMessage, /^Continue the current agreed task/);
  assert.ok(f.lists.claude > 0 && f.lists.codex > 0);
  assert.ok(f.helper);
  const names = Array.from({ length: 5 }, (_, k) => f.text(k)[0]);
  for (const name of ['Alpha', 'Beta', 'Gamma', 'North', 'South'])
    assert.ok(names.includes(name), name);
  const { config } = rex.bridges.at(-1);
  assert.equal(config.allowClipboardFocus, false);
  assert.equal(config.claude.enabled, false);
  const status = f.panel({});
  assert.deepEqual(status.counts, { claude: 2, codex: 1, rex: 2, herdr: 0 });
  assert.equal(status.openChoices, 0);
  assert.deepEqual(status.showStatus, { claude: false, codex: false });
  assert.deepEqual(status.allowControls, { claude: false, codex: false });
  assert.deepEqual(f.setups, [], 'no hook was touched');
  // The Rex profile's own consent is not part of it.
  assert.deepEqual(f.settings().profiles.rex, {});
});

test('an upgrade or unreadable settings turn nothing on', async () => {
  const { migrateV3 } = require('../../src/app/experimental-preferences');
  for (const settings of [
    { version: 1, preferences: { animationEnabled: false } },
    { preferences: {} },
    migrateV3(undefined),
    { version: -1 },
    { version: 3, revision: 9, profiles: { mac: { macFuture: true } } },
  ]) {
    const next = await deck({ microphone: true });
    await load(next, settings);
    assert.deepEqual(next.lists, { claude: 0, codex: 0 });
    assert.equal(next.helper, undefined);
    assert.equal(next.panel({}).openChoices, 6);
    assert.equal(next.settings()?.profiles.mac, undefined);
  }
});

test('Use recommended settings keeps every choice that was made', async () => {
  const f = await deck();
  await f.save({ macShowCodexChats: false, macQueueMessage: '' });
  assert.equal(f.panel({}).openChoices, 5);
  const status = f.panel({ kind: 'macRecommended' });
  await f.settle();
  assert.equal(status.openChoices, 0);
  assert.deepEqual(f.settings().profiles.mac, {
    ...recommended,
    macShowCodexChats: false,
    macQueueMessage: '',
  });
  assert.equal(f.lists.codex, 0);
  assert.ok(f.lists.claude > 0);
  // Stream Deck returns them to a restarted plugin, which changes nothing.
  const next = await deck();
  await load(next, f.settings());
  assert.equal(next.lists.codex, 0);
  assert.equal(next.panel({}).openChoices, 0);
});

test('a changed choice shows on the keys at once', async () => {
  const f = await deck();
  const choose = async (preferences) => {
    f.panel({ kind: 'preferences', preferences });
    // No timer or later request reads the apps here.
    for (let n = 0; n < 5; n++) await new Promise((r) => setImmediate(r));
    return [0, 1, 2].some((k) => f.text(k)[0] === 'Alpha');
  };
  assert.equal(await choose({ macShowClaudeChats: true }), true);
  assert.equal(await choose({ macShowClaudeChats: false }), false);
});

test('Mac keys open the exact chat and send nothing to Rex', async () => {
  const f = await deck();
  await f.save(both);
  const key = [0, 1, 2, 3].find((k) => f.text(k)[0] === 'Beta');
  await f.tap(key);
  assert.deepEqual(f.opened, ['claude://code/continue?session=local_b']);
  assert.deepEqual(f.h.calls, []);
  // A bottom-row key does nothing, held or tapped.
  await f.tap(12);
  assert.equal(f.opened.length, 1);
});

test('the dot follows whichever app comes forward, and stays when neither is in front', async () => {
  const f = await deck();
  f.front = 'claude';
  await f.save(both);
  const dotted = () =>
    [0, 1, 2].filter((k) => f.svg(k).includes('selected-agent'));
  const alpha = [0, 1, 2].find((k) => f.text(k)[0] === 'Alpha');
  assert.deepEqual(dotted(), [alpha]);
  f.front = null;
  await f.settle();
  assert.deepEqual(dotted(), [alpha]);
  f.front = 'codex';
  await f.settle();
  assert.equal(dotted().length, 1);
  assert.notDeepEqual(dotted(), [alpha]);
});

test('grouping from the deck is saved, and settings of other profiles stay', async () => {
  const f = await deck();
  await f.save(both);
  const group = [5, 6, 7, 8, 9].find((k) =>
    f.text(k).join(' ').includes('by app'),
  );
  await f.tap(group);
  assert.equal(f.settings().profiles.mac.macGroupByApp, true);
  assert.equal(f.panel({ kind: 'status' }).preferences.macGroupByApp, true);
  assert.equal(f.text(0)[0], 'Claude');
});

test('the panel turns status on for one app, only through the Mac setup', async () => {
  const f = await deck();
  const start = f.panel({ kind: 'status' });
  assert.equal(start.backend, 'mac');
  assert.deepEqual(start.running, ['claude', 'codex']);
  assert.deepEqual(start.showStatus, { claude: false, codex: false });
  f.panel({ kind: 'desktopStatusPreview', provider: 'claude' });
  const on = f.panel({ kind: 'desktopStatusApply', provider: 'claude' });
  assert.deepEqual(on.showStatus, { claude: true, codex: false });
  // The Rex panel's requests do nothing here.
  for (const kind of ['claudeApply', 'claudeUndo', 'setupFooter', 'doctor'])
    assert.equal(f.panel({ kind }).kind, 'status');
  assert.deepEqual(f.setups, [
    ['claude', 'preview', true],
    ['claude', 'apply'],
  ]);
});

test('only a working key moves, twice a second, and the shared setting stops it', async () => {
  const f = await deck();
  f.reports.claude = [
    {
      chat: 'local_a',
      activity: { state: 'working', stateKnown: true, statusLabel: 'Working' },
    },
  ];
  await f.save(both);
  const keyOf = (title) => [0, 1, 2].find((k) => f.text(k)[0] === title);
  const alpha = keyOf('Alpha'),
    beta = keyOf('Beta');
  /** How often a key's image changes in three seconds, and into how many. */
  const changes = (key) => {
    const seen = new Set();
    let count = 0,
      last = f.svg(key);
    for (let n = 0; n < 12; n++) {
      f.h.tick(250);
      f.h.controller('mac').render();
      if (f.svg(key) !== last) count++;
      last = f.svg(key);
      seen.add(last);
    }
    return [count, seen.size];
  };
  assert.equal(f.text(alpha).at(-1), 'Working');
  assert.deepEqual(changes(alpha), [6, 3]);
  assert.deepEqual(changes(beta), [0, 1]);
  await f.save({ animationEnabled: false });
  assert.deepEqual(changes(alpha), [0, 1]);
  assert.equal(f.panel({ kind: 'status' }).preferences.animationEnabled, false);
});

test('Mac apps are read on a timer only while a Mac key is visible', async () => {
  const f = await deck();
  await f.save(both);
  const [work] = f.timers.find(([, ms]) => ms === 1500);
  let reads = f.lists.claude;
  work();
  await new Promise((r) => setImmediate(r));
  assert.ok(f.lists.claude > reads);
  reads = f.lists.claude;
  for (const [timer, ms] of f.timers) if (ms !== 1500) timer();
  await new Promise((r) => setImmediate(r));
  assert.equal(f.lists.claude, reads, 'another timer read them too');
  f.h.hide('mac');
  await f.settle();
  reads = f.lists.claude;
  for (const [timer] of f.timers) timer();
  await new Promise((r) => setImmediate(r));
  assert.equal(f.lists.claude, reads);
});

test('a key that moves from Rex to Mac belongs to one profile only', async () => {
  const f = await deck();
  f.emit('didReceiveSettings', 0, {
    settings: { profileScope: 'rex' },
    coordinates: { row: 0, column: 0 },
  });
  await f.settle();
  assert.equal(f.h.controller('mac').keys.size, 14);
  await f.tap(0);
  assert.deepEqual(f.opened, []);
});

test('a long chat title takes two lines, and chats without a status say so', async () => {
  const f = await deck();
  f.chats.claude[0].label = 'DeckShep trial A';
  f.chats.claude[1].label = 'DeckShep trial B';
  await f.save({ macShowClaudeChats: true });
  const keys = [0, 1, 2].map((k) => f.text(k));
  assert.deepEqual(keys.sort(), [
    ['Codex app', 'Desktop', 'Window'],
    ['DeckShep', 'trial A', 'Desktop', 'No status'],
    ['DeckShep', 'trial B', 'Desktop', 'No status'],
  ]);
  const a = [0, 1, 2].find((k) => f.text(k)[1] === 'trial A');
  assert.equal([...f.svg(a).matchAll(/font-weight="bold"/g)].length, 3);
  // A notice replaces the title, in the usual style.
  f.chats.codex[0].label = 'Fix login redirect loop';
  await f.save({ macShowCodexChats: true });
  const codex = [0, 1, 2].find((k) => f.text(k)[0] === 'Fix login');
  f.stuck = true;
  f.source.confirmWithin = 1;
  await f.tap(codex);
  // The press waits for ChatGPT to come forward before it gives up.
  for (let n = 0; n < 50 && f.text(codex)[0] !== 'Focus'; n++)
    await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(f.text(codex).slice(0, 2), ['Focus', 'unknown']);
  assert.match(f.svg(codex), /font-weight="normal"[^>]*>unknown/);
  // A title that fits keeps the app's name in the lighter style.
  f.chats.claude[0].label = 'Alpha';
  await f.settle();
  assert.deepEqual(f.text(a), ['Alpha', 'Desktop', 'No status']);
  assert.equal([...f.svg(a).matchAll(/font-weight="bold"/g)].length, 2);
});

test('Allow controls needs Show status, a preview, and its own choice', async () => {
  const f = await deck();
  const ask = (kind, provider = 'claude') => f.panel({ kind, provider });
  assert.match(
    ask('desktopControlsPreview').message,
    /Turn on status for Claude/,
  );
  assert.deepEqual(f.setups, []);
  f.enabled.claude = true;
  assert.match(
    ask('desktopControlsPreview').message,
    /Apply to turn controls on/,
  );
  assert.deepEqual(f.setups, [['claude', 'controls', true]]);
  const on = ask('desktopControlsApply');
  assert.deepEqual(on.allowControls, { claude: true, codex: false });
  assert.ok(on.message.length <= 160);
  // It can be turned off after Show status, which it is then no use without.
  f.enabled.claude = false;
  assert.match(
    ask('desktopControlsPreview').message,
    /Apply to turn controls off/,
  );
  assert.equal(ask('desktopControlsApply').allowControls.claude, false);
  f.enabled.codex = true;
  assert.match(ask('desktopControlsApply', 'codex').message, /\/hooks/);
});

test('a queue message is one plain line', async () => {
  const f = await deck();
  await f.save({ macQueueMessage: 'Run the tests.' });
  assert.equal(f.settings().profiles.mac.macQueueMessage, 'Run the tests.');
  for (const text of ['/clear', ' !ls', 'one\ntwo', 'x'.repeat(4001)])
    assert.match(
      f.panel({ kind: 'preferences', preferences: { macQueueMessage: text } })
        .message,
      /not saved/,
    );
});

const decided = (behavior) => (output) =>
  output.hookSpecificOutput?.decision?.behavior === behavior;

test('row three answers only a request that is still on its key', async () => {
  const f = await deck();
  await f.allow();
  const shown = ['Approve', 'Deny', '', '', 'Deny and stop'];
  const blank = ['', '', '', '', ''];
  f.front = 'claude';
  f.reports.claude = [
    { chat: 'local_a', activity: { state: 'approval', attentionId: 'one' } },
  ];
  await f.settle();
  assert.deepEqual(f.row(), blank, 'no hook holds it');
  f.hook('PermissionRequest');
  await f.settle();
  assert.deepEqual(f.row(), shown);
  // Pressed as the key appeared.
  f.emit('keyDown', 10);
  f.emit('keyUp', 10);
  await f.settle();
  assert.deepEqual(f.answers, []);
  // The app went to the back, or to another chat, since the last reading.
  for (const change of [
    () => (f.front = null),
    () => {
      f.front = 'claude';
      f.shown.claude = 'local_b';
    },
  ]) {
    f.h.tick(1500);
    change();
    await f.tap(10);
    assert.deepEqual(f.answers, []);
    f.shown.claude = 'local_a';
    f.front = 'claude';
    f.h.tick(1500);
    await f.settle();
    assert.deepEqual(f.row(), shown);
  }
  await f.tap(10);
  assert.equal(f.answers.length, 1);
  assert.ok(f.answers.every(decided('allow')));
  assert.equal(f.text(0).at(-1), 'Working', 'before the hooks say so');
  await f.tap(10);
  assert.equal(f.answers.length, 1);
  assert.deepEqual(f.opened, []);
});

test('a status that arrives after its request does not delay a press', async () => {
  const f = await deck();
  await f.allow();
  f.front = 'claude';
  f.hook('PermissionRequest');
  await f.settle();
  f.h.tick(400);
  f.reports.claude = [
    { chat: 'local_a', activity: { state: 'approval', attentionId: 'one' } },
  ];
  await f.tap(11);
  assert.equal(f.answers.length, 1);
  assert.ok(f.answers.every(decided('deny')));
});

test('a press that waited too long is refused', async () => {
  const f = await deck();
  await f.allow();
  f.front = 'claude';
  f.hook('PermissionRequest');
  await f.settle();
  f.h.tick(400);
  f.emit('keyDown', 10);
  f.h.tick(2001);
  await f.settle();
  assert.deepEqual(f.answers, []);
});

const showHerdr = { macShowHerdrAgents: true, macHerdrAppHome: '/sample/mac' };
const allowHerdr = { ...showHerdr, macHerdrFocusRequestEnabled: true };

function terminalFixture() {
  const { matchesAppTarget } = require('../../src/domain/app-navigation');
  const panes = ['idle', 'blocked'].map((reportedStatus, i) => ({
    // The second is what herdr-core calls its 20th terminal.
    target: {
      space: 's/1',
      tab: 'a',
      pane: 'p' + i,
      terminal: ['t1', 't1b'][i],
    },
    name: ['Delta', 'Echo'][i],
    reportedApp: i ? 'claude-code' : 'codex',
    reportedStatus,
  }));
  const h = {
    probes: [],
    writes: [],
    opened: [],
    configs: [],
    reads: 0,
    checks: 0,
    view: {
      provenance: 'app-model',
      endpointGeneration: 1,
      panes,
      selected: panes[0].target,
      verifiedFocus: false,
    },
    backend: {
      recordCount: 1,
      helperAvailable() {
        h.checks++;
        return !h.missing;
      },
      create(config, authority) {
        h.configs.push(config.herdrApp);
        return (h.port = {
          generation: 1,
          peerPid: 42,
          peerApp: '/sample/Herdr.app',
          peerKey: 'verified',
          recordKey: 'signed',
          dispose() {},
          async observe() {
            h.reads++;
            await h.wait;
            if (h.offline) throw Error('App unavailable');
            return structuredClone(h.view);
          },
          async deliver(input, permit) {
            const lease = authority.begin(permit);
            h.reuse = () => authority.begin(permit);
            const { target, conditions } = lease.context;
            h.beforeWrite?.();
            if (!matchesAppTarget(h.view, target, conditions))
              throw Error('Changed');
            lease.consume(this.peerKey, this.recordKey, this.generation);
            h.writes.push([input.kind, target.pane]);
            if (h.lost) throw Error('Focus uncertain');
            lease.postflight();
            return {
              status: 'requested',
              verifiedFocus: false,
              preflight: h.view,
            };
          },
        });
      },
    },
  };
  return h;
}
const dots = (f) =>
  [0, 1, 2, 3, 4].filter((k) => f.svg(k).includes('selected-agent'));

test('Mac defaults ignore another profile’s home and consent and leave every frame alone', async () => {
  const herdr = terminalFixture(),
    f = await deck({ herdr });
  const before = Array.from({ length: 15 }, (_, k) => f.svg(k));
  await f.save({ macGroupByApp: false });
  const settings = f.settings();
  settings.profiles['herdr-app'] = {
    herdrAppHome: '/sample/app',
    herdrAppFocusRequestEnabled: true,
  };
  f.h.socket.emit(
    'message',
    JSON.stringify({
      event: 'didReceiveGlobalSettings',
      payload: { settings },
    }),
  );
  await f.settle();
  assert.deepEqual(
    before.map((_, k) => f.svg(k)),
    before,
  );
  assert.equal(herdr.checks, 0);
  assert.deepEqual(herdr.probes, []);
  assert.deepEqual(f.h.calls, []);
  assert.match(
    f.panel({
      kind: 'preferences',
      preferences: { macHerdrAppHome: 'relative' },
    }).message,
    /not saved/,
  );
  await f.save(showHerdr);
  assert.deepEqual(herdr.configs, [
    {
      home: '/sample/mac',
      focusRequestEnabled: false,
      readbackEnabled: false,
      inputEnabled: false,
      coreSocketPath: '',
    },
  ]);
  assert.match(f.svg(3), /Deck only/);
  await f.press(3);
  assert.deepEqual(f.text(3), ['Focus', 'off']);
  assert.deepEqual(herdr.writes, []);
  assert.deepEqual(dots(f), [2]);
});

test('an empty App home means the usual Herdr folder, only once agents are shown', async () => {
  const { appSocket } = require('../../src/terminals/herdr-app/endpoint');
  const herdr = terminalFixture(),
    f = await deck({ herdr });
  await f.save({ macHerdrFocusRequestEnabled: true });
  assert.equal(herdr.checks, 0);
  assert.deepEqual(herdr.configs, []);
  await f.save({ macShowHerdrAgents: true });
  assert.deepEqual(
    herdr.configs.map(({ home }) => home),
    [require('node:path').dirname(appSocket())],
  );
  assert.deepEqual(f.text(3), ['Echo', 'Herdr', 'Asking']);
  // A saved folder replaces it, and an unusable one never falls back.
  await f.save({ macHerdrAppHome: '/sample/mac' });
  assert.equal(herdr.configs.at(-1).home, '/sample/mac');
});

test('Mac requests once through both permits, never treating acknowledgement as selection', async () => {
  const herdr = terminalFixture(),
    f = await deck({ herdr });
  f.front = 'codex';
  await f.save(allowHerdr);
  assert.deepEqual(dots(f), [1]);
  assert.deepEqual(f.text(3), ['Echo', 'Herdr', 'Asking']);
  const snapshot = f.source.snapshot;
  let reads = 0;
  f.source.snapshot = function () {
    reads++;
    return snapshot.call(this);
  };
  await f.press(5);
  assert.equal(reads, 0);
  assert.deepEqual(herdr.writes, [['requestFocus', 'p0']]);
  assert.throws(herdr.reuse, /expired/);
  assert.deepEqual(dots(f), [1]);
  assert.deepEqual(f.text(5), ['Next agent']);
  herdr.lost = true;
  await f.press(9);
  assert.deepEqual(herdr.writes, [
    ['requestFocus', 'p0'],
    ['requestFocus', 'p1'],
  ]);
  assert.deepEqual(f.text(9), ['Focus', 'unknown']);
  assert.equal(reads, 0);
  assert.deepEqual(dots(f), [1]);
  assert.deepEqual(f.opened, []);
  assert.deepEqual(
    require('../../src/domain/capabilities').backendCapabilities['herdr-app'],
    [],
  );
});

test('Mac brings the verified Herdr App forward once, only after it accepts the pane', async () => {
  const herdr = terminalFixture(),
    f = await deck({ herdr });
  f.front = 'codex';
  await f.save(showHerdr);
  await f.press(3);
  assert.deepEqual(herdr.opened, [], 'no focus consent');
  await f.save(allowHerdr);
  await f.press(3);
  assert.deepEqual(herdr.writes, [['requestFocus', 'p1']]);
  assert.deepEqual(herdr.opened, [['/sample/Herdr.app', 1]]);
  assert.deepEqual(f.text(3), ['Echo', 'Herdr', 'Asking']);
  // Opening the app is a request too: only the App's own report moves the dot.
  assert.deepEqual(dots(f), [1]);
  herdr.onOpen = () => {
    throw Error('App did not open');
  };
  await f.press(3);
  assert.equal(herdr.opened.length, 2);
  assert.match(f.text(3).join(' '), /Focus unknown/);
  herdr.lost = true;
  await f.press(3);
  assert.equal(herdr.writes.length, 3);
  assert.equal(herdr.opened.length, 2, 'a lost reply opens nothing');
});

test('a Herdr key moves the dot when the App comes forward, without waiting for a tick', async () => {
  const herdr = terminalFixture(),
    f = await deck({ herdr });
  f.front = 'codex';
  await f.save(allowHerdr);
  assert.deepEqual(dots(f), [1]);
  await f.press(3);
  // The App accepted the pane, but it is not in front yet.
  assert.deepEqual(dots(f), [1]);
  assert.deepEqual(f.text(3), ['Echo', 'Herdr', 'Asking']);
  f.front = 'herdr';
  herdr.view.selected = herdr.view.panes[1].target;
  for (let i = 0; i < 40 && dots(f)[0] !== 3; i++)
    await new Promise((done) => setTimeout(done, 25));
  assert.deepEqual(dots(f), [3]);
  assert.equal(herdr.writes.length, 1);
  const { reads } = herdr;
  await new Promise((done) => setTimeout(done, 900));
  assert.equal(herdr.reads, reads, 'it stops reading once the dot is there');
});

test('a Herdr request that never comes forward is read a few times and never sent again', async () => {
  const herdr = terminalFixture(),
    f = await deck({ herdr });
  f.front = 'codex';
  await f.save(allowHerdr);
  await f.press(3);
  const { reads } = herdr;
  await new Promise((done) => setTimeout(done, 1300));
  assert.equal(herdr.reads, reads + 3);
  assert.equal(herdr.writes.length, 1);
  assert.deepEqual(dots(f), [1]);
});

test('A Herdr agent key works on the first press after another app or pane comes forward', async () => {
  const changes = {
    // Clicking a deck on the screen puts its own window in front.
    'another app': (f) => (f.front = null),
    'another pane': (f, herdr) =>
      (herdr.view.selected = herdr.view.panes[1].target),
  };
  for (const [name, change] of Object.entries(changes))
    for (const [position, pane] of [
      [2, 'p0'],
      [3, 'p1'],
      // Next starts from the agent in front, so a change still stops it.
      [5, null],
      // Attention names its agent. Only another pane in view stops it.
      [9, name === 'another app' ? 'p1' : null],
    ]) {
      const herdr = terminalFixture(),
        f = await deck({ herdr });
      f.front = 'herdr';
      await f.save(allowHerdr);
      await f.settle();
      assert.deepEqual(dots(f), [2]);
      change(f, herdr);
      await f.press(position);
      assert.deepEqual(
        herdr.writes,
        pane ? [['requestFocus', pane]] : [],
        `${name} ${position}`,
      );
      if (!pane) assert.deepEqual(f.text(position), ['Press', 'again']);
    }
});

test('hiding the Mac profile right after a Herdr press ends the reads', async () => {
  const herdr = terminalFixture(),
    f = await deck({ herdr });
  f.front = 'codex';
  await f.save(allowHerdr);
  await f.press(3);
  for (let k = 0; k < 15; k++) f.leave(k);
  const { reads } = herdr,
    connections = herdr.configs.length;
  await new Promise((done) => setTimeout(done, 1000));
  assert.equal(herdr.reads, reads);
  assert.equal(herdr.configs.length, connections);
});

test('Mac leaves Herdr App behind when the press goes stale after the pane reply', async () => {
  for (const change of ['consent', 'process', 'late', 'hidden']) {
    const herdr = terminalFixture(),
      f = await deck({ herdr });
    await f.save(allowHerdr);
    const { port } = herdr,
      { deliver } = port;
    port.deliver = async function (...args) {
      const reply = await deliver.apply(this, args);
      if (change === 'consent')
        f.panel({
          kind: 'preferences',
          preferences: { macHerdrFocusRequestEnabled: false },
        });
      if (change === 'process') this.peerKey = 'replaced';
      if (change === 'late') f.h.tick(1000);
      if (change === 'hidden') f.emit('willDisappear', 3);
      return reply;
    };
    await f.press(3);
    assert.deepEqual(herdr.writes, [['requestFocus', 'p1']], change);
    assert.deepEqual(herdr.opened, [], change);
  }
});

test('Mac uses the foreground peer and App selection for dwell and never exposes terminal replies', async () => {
  const herdr = terminalFixture(),
    f = await deck({ herdr });
  herdr.view.panes[0].reportedStatus = 'done';
  f.front = 'claude';
  await f.save(allowHerdr);
  assert.deepEqual(dots(f), [0]);
  f.front = null;
  await f.press(2);
  f.h.tick(3000);
  await f.settle();
  assert.deepEqual(dots(f), [0]);
  assert.equal(f.text(2).at(-1), 'Done');
  f.source.replies.keys = () => [{ key: 'bad', icon: 'blank', lines: ['Bad'] }];
  f.front = 'herdr';
  await f.settle();
  assert.deepEqual(dots(f), [2]);
  assert.deepEqual(f.row(), ['', '', '', '', '']);
  assert.ok(herdr.probes.length && herdr.probes.every((pid) => pid === 42));
  f.h.tick(2000);
  await f.settle();
  assert.equal(f.text(2).at(-1), 'Idle');
  herdr.view.selected = herdr.view.panes[1].target;
  await f.settle();
  assert.deepEqual(dots(f), [3]);
  assert.equal(f.text(2).at(-1), 'Idle');
  herdr.view.panes[0].reportedStatus = 'working';
  await f.settle();
  herdr.view.panes[0].reportedStatus = 'done';
  await f.settle();
  assert.equal(f.text(2).at(-1), 'Done');
});

test('Mac refuses rearming, stale queue, pane, selection, ranking, peer and visibility changes', async () => {
  const herdr = terminalFixture(),
    f = await deck({ herdr });
  await f.save(allowHerdr);
  await f.press(2, 349);
  const stale = f.press(2);
  f.h.tick(2001);
  await stale;
  herdr.view.panes[0].target.terminal = 't9';
  await f.press(2);
  assert.equal(f.text(2)[0], 'Press');
  f.h.tick(1500);
  await f.settle();
  assert.equal(f.text(2)[0], 'Closed');
  assert.equal(f.text(3)[0], 'Echo');
  await f.press(7);
  assert.equal(f.text(2)[0], 'Echo');
  herdr.view.selected = herdr.view.panes[1].target;
  await f.press(9);
  assert.deepEqual(f.text(9), ['Press', 'again']);
  herdr.beforeWrite = () => {
    herdr.view.panes[1].reportedStatus = 'idle';
  };
  await f.press(9);
  assert.equal(herdr.view.panes[1].reportedStatus, 'idle');
  herdr.beforeWrite = () => {
    herdr.port.peerKey = 'other';
  };
  await f.press(3);
  await f.settle();
  herdr.beforeWrite = () => f.h.hide('mac');
  await f.press(3);
  assert.equal(f.h.controller('mac').keys.size, 0);
  assert.deepEqual(herdr.writes, []);
});

test('Mac polls independently and keeps unavailable keys in place until recovery', async () => {
  const herdr = terminalFixture(),
    f = await deck({ herdr });
  await f.save(allowHerdr);
  const gate = Promise.withResolvers();
  herdr.wait = gate.promise;
  await f.settle();
  f.h.tick(1600);
  await f.settle();
  assert.deepEqual(f.text(2), ['Unmatched']);
  const reads = herdr.reads;
  await f.press(0);
  assert.equal(herdr.reads, reads);
  assert.deepEqual(f.opened, ['/Applications/claude.app']);
  gate.resolve();
  await f.settle();
  assert.equal(f.text(2)[0], 'Delta');
  herdr.offline = true;
  await f.settle();
  assert.deepEqual(f.text(3), ['Unmatched']);
  assert.equal(f.text(1)[0], 'Codex app');
  herdr.offline = false;
  await f.settle();
  assert.equal(f.text(3)[0], 'Echo');
  const desktop = Promise.withResolvers();
  f.source.snapshot = () => desktop.promise;
  const pending = f.h.controller('mac').refresh();
  await f.press(3);
  assert.deepEqual(herdr.writes, [['requestFocus', 'p1']]);
  desktop.reject(Error('Desktop unavailable'));
  await pending;
  assert.deepEqual(f.text(0), ['Unmatched']);
});

test('quitting Rex and Herdr frees their keys for Collapse, a failed read does not', async () => {
  const rex = rexFixture(),
    herdr = terminalFixture(),
    f = await deck({ rex, herdr });
  await f.save(allowHerdr);
  await f.save(showRex);
  await flush();
  const row = () => [0, 1, 2, 3, 4].map((k) => f.text(k)[0]);
  assert.deepEqual(row(), [
    'Claude app',
    'Codex app',
    'Delta',
    'Echo',
    'North',
  ]);
  assert.deepEqual(f.looks, []);
  rex.offline = herdr.offline = true;
  // Still running, or macOS gave no answer.
  for (const answer of [
    () => false,
    () => {
      throw Error('No answer');
    },
  ]) {
    f.quit = answer;
    await f.settle();
    await flush();
    assert.deepEqual(row().slice(2), ['Unmatched', 'Unmatched', 'Unmatched']);
    assert.notEqual(f.text(7)[0], 'Collapse');
  }
  // One app quits. The other one's keys still wait for it.
  f.quit = (app) => app === 'herdr';
  await f.settle();
  await flush();
  assert.deepEqual(row().slice(2), ['Closed', 'Closed', 'Unmatched']);
  f.quit = () => true;
  await f.settle();
  await flush();
  assert.deepEqual(row().slice(2), ['Closed', 'Closed', 'Closed']);
  assert.deepEqual(f.text(7), ['Collapse', '4 gaps']);
  // Nothing is left to ask about.
  f.looks.length = 0;
  await f.settle();
  await flush();
  assert.deepEqual(f.looks, []);
  // An app that comes back before Collapse gets its keys back.
  herdr.offline = false;
  await f.settle();
  await flush();
  assert.deepEqual(row().slice(2), ['Delta', 'Echo', 'Closed']);
  await f.press(7);
  assert.deepEqual(row(), [
    'Claude app',
    'Codex app',
    'Delta',
    'Echo',
    'No agent',
  ]);
  rex.offline = false;
  await f.settle();
  await flush();
  assert.deepEqual(row(), [
    'Claude app',
    'Codex app',
    'Delta',
    'Echo',
    'North',
  ]);
});

test('Rex Beta never counts as quit, even after the last key was hidden', async () => {
  const rex = Object.assign(rexFixture(), { app: 'Rex Beta' }),
    f = await deck({ rex });
  f.quit = () => true;
  await f.save(showRex);
  await flush();
  assert.equal(f.text(2)[0], 'North');
  rex.offline = true;
  await f.settle();
  await flush();
  assert.deepEqual(f.text(2), ['Unmatched']);
  f.h.hide('mac');
  await f.h.appear('mac');
  await f.settle();
  await flush();
  assert.deepEqual(f.text(2), ['Unmatched']);
  assert.deepEqual(f.looks, []);
});

test('a late answer about a quit app cannot clear the keys of a newer read', async () => {
  const herdr = terminalFixture(),
    f = await deck({ herdr });
  await f.save(allowHerdr);
  const gate = Promise.withResolvers();
  f.quit = () => gate.promise;
  herdr.offline = true;
  await f.settle();
  assert.deepEqual(f.looks, ['herdr']);
  herdr.offline = false;
  f.h.hide('mac');
  await f.h.appear('mac');
  await f.settle();
  assert.equal(f.text(2)[0], 'Delta');
  gate.resolve(true);
  await flush();
  assert.equal(f.text(2)[0], 'Delta');
});

test('a Herdr press expires at one second and rechecks consent and endpoint at the write', async () => {
  for (const change of [
    'deadline',
    'consent',
    'generation',
    'home',
    'helper',
  ]) {
    const herdr = terminalFixture(),
      f = await deck({ herdr });
    await f.save(allowHerdr);
    let reached = false;
    herdr.beforeWrite = () => {
      reached = true;
      if (change === 'deadline') f.h.tick(1000);
      if (change === 'generation') herdr.port.generation++;
      if (change === 'helper') herdr.missing = true;
      if (change === 'home' || change === 'consent')
        f.panel({
          kind: 'preferences',
          preferences:
            change === 'home'
              ? { macHerdrAppHome: '/sample/replacement' }
              : { macHerdrFocusRequestEnabled: false },
        });
    };
    await f.press(2);
    assert.ok(reached, change);
    assert.deepEqual(herdr.writes, [], change);
    assert.throws(herdr.reuse, /expired/);
  }
});

test('only the verified foreground PID can mark a Herdr pane active', async () => {
  const { bringForward, peerInFront } = require('../../src/mac/system');
  const run = async (file, args) => {
    assert.equal(file, '/usr/bin/lsappinfo');
    if (args[0] === 'front') return 'ASN:0x0-0x7:';
    assert.deepEqual(args, ['info', '-only', 'pid', 'ASN:0x0-0x7']);
    return 'App ASN:0x0-0x7:\n    pid = 42 !signalled';
  };
  assert.equal(await peerInFront(42, run), true);
  assert.equal(await peerInFront(43, run), false);
  assert.equal(await peerInFront(42, async () => ''), false);
  const opens = [];
  await bringForward('/sample/Herdr.app', async (...args) => {
    opens.push(args.slice(0, 2));
  });
  assert.deepEqual(opens, [['/usr/bin/open', ['-a', '/sample/Herdr.app']]]);
});

test('the Mac path verifies the peer and command before a single socket write', async (t) => {
  const { senderFixture } = require('../helpers/herdr-app-focus');
  const {
    GuardedAppFocusSender,
  } = require('../../src/terminals/herdr-app/focus-sender');
  const { AppPeerVerifier } = require('../../src/terminals/herdr-app/peer');
  const fixture = await senderFixture(t);
  const { build, peer, commands, focusCalls } = fixture;
  const herdr = terminalFixture();
  herdr.backend.create = (config, authority) => {
    assert.equal(config.herdrApp.home, peer.directory);
    const verifier = new AppPeerVerifier(
      async () => structuredClone(build.evidence),
      [build.record],
      build.decoder,
    );
    const sender = new GuardedAppFocusSender(verifier, authority, {
      appHome: config.herdrApp.home,
    });
    t.after(() => sender.dispose());
    return sender;
  };
  const f = await deck({ herdr });
  await f.save({ ...allowHerdr, macHerdrAppHome: peer.directory });
  for (let i = 0; i < 100 && !f.text(2).includes('Herdr'); i++)
    await new Promise((resolve) => setTimeout(resolve, 10));
  assert.deepEqual(herdr.probes, [build.evidence.pid]);
  await f.press(2);
  assert.deepEqual(focusCalls(), [{ do: 'pane.focus', args: { pane: 'p1' } }]);
  assert.deepEqual(
    herdr.opened.map(([app]) => app),
    [build.evidence.executable.replace('/Contents/MacOS/Herdr', '')],
  );
  commands[0].args.pop();
  await f.press(2);
  assert.equal(focusCalls().length, 1);
  build.evidence.pidVersion++;
  await f.press(2);
  assert.equal(focusCalls().length, 1);
});

test('Mac timers and disabled settings never poll a hidden or retired peer', async () => {
  const herdr = terminalFixture(),
    f = await deck({ herdr });
  const tick = async (ms) => {
    for (const [run, interval] of f.timers) if (interval === ms) run();
    await new Promise((resolve) => setImmediate(resolve));
  };
  await f.save({ ...allowHerdr, macShowHerdrAgents: false });
  await tick(750);
  assert.equal(herdr.checks, 0);
  await f.save(allowHerdr);
  const reads = herdr.reads;
  await tick(1500);
  assert.equal(herdr.reads, reads);
  await tick(750);
  assert.equal(herdr.reads, reads + 1);
  const gate = Promise.withResolvers();
  herdr.wait = gate.promise;
  await tick(750);
  await f.save({ macShowHerdrAgents: false });
  const stopped = herdr.checks;
  gate.resolve();
  await tick(750);
  assert.equal(herdr.checks, stopped);
  assert.equal(f.text(2)[0], 'Closed');
  await f.save(allowHerdr);
  f.h.hide('mac');
  const last = herdr.reads;
  await tick(750);
  assert.equal(herdr.reads, last);
});

test('a background App report cannot move the initial dot or count as a visit', async () => {
  const herdr = terminalFixture(),
    f = await deck({ herdr });
  herdr.view.panes[1].reportedStatus = 'done';
  await f.save(allowHerdr);
  assert.deepEqual(dots(f), [2]);
  herdr.view.selected = herdr.view.panes[1].target;
  f.h.tick(2500);
  await f.settle();
  assert.deepEqual(dots(f), [2]);
  assert.equal(f.text(3).at(-1), 'Done');
  f.front = 'herdr';
  await f.settle();
  assert.deepEqual(dots(f), [3]);
  f.h.tick(2500);
  await f.h.controller('mac').refresh();
  assert.equal(
    f.text(3).at(-1),
    'Done',
    'a desktop poll cannot confirm the pane',
  );
  await f.settle();
  assert.equal(f.text(3).at(-1), 'Idle');
});

test('Mac Herdr IDs are opaque and attention changes only on a new state', async () => {
  const { MacHerdr } = require('../../src/app/mac-herdr');
  const { macPreferences } = require('../../src/app/experimental-preferences');
  const base = require('../../com.kotl3r.deckshep.sdPlugin/config.json');
  const h = terminalFixture();
  const source = new MacHerdr(
    base,
    h.backend,
    () => ({ ...macPreferences(), ...allowHerdr }),
    () => 0,
  );
  const read = async () => (await source.snapshot()).agents;
  const [first, second] = await read();
  assert.match(first.id, /^herdr\/[A-Za-z0-9_-]+$/);
  assert.equal(first.terminal, 'herdr');
  assert.equal(first.surface, 'chat');
  assert.equal(first.provider, 'codex');
  assert.equal(second.provider, 'claude');
  assert.ok(second.attentionId);
  const pane = h.view.panes[1];
  h.view.selected = pane.target;
  pane.name = 'Other';
  assert.equal((await read())[1].attentionId, second.attentionId);
  pane.reportedStatus = 'error';
  const error = (await read())[1];
  assert.equal(error.state, 'error');
  assert.ok(error.attentionId);
  assert.notEqual(error.attentionId, second.attentionId);
  pane.reportedStatus = 'blocked';
  assert.notEqual((await read())[1].attentionId, second.attentionId);
  pane.reportedStatus = null;
  assert.deepEqual(
    (await read()).map((a) => a.id),
    [first.id],
  );
});

test('a finished Herdr reply keeps its wait while another profile is on the deck', async () => {
  const { MacHerdr } = require('../../src/app/mac-herdr');
  const { macPreferences } = require('../../src/app/experimental-preferences');
  const base = require('../../com.kotl3r.deckshep.sdPlugin/config.json');
  const h = terminalFixture();
  let time = 100;
  const source = new MacHerdr(
    base,
    h.backend,
    () => ({ ...macPreferences(), ...allowHerdr }),
    () => 0,
    undefined,
    undefined,
    () => time,
  );
  const waits = async () =>
    (await source.snapshot()).agents.map(({ doneAt }) => doneAt);
  const [first, second] = h.view.panes;
  first.reportedStatus = 'done';
  assert.deepEqual(await waits(), [100, undefined]);
  time = 200;
  second.reportedStatus = 'done';
  source.retire();
  assert.deepEqual(await waits(), [100, 200]);
  time = 300;
  first.reportedStatus = 'working';
  assert.deepEqual(await waits(), [undefined, 200]);
  first.reportedStatus = 'done';
  assert.deepEqual(await waits(), [300, 200], 'a new reply starts a new wait');
});

test('Deck only panes keep their state but Next, Previous and Attention skip them', async () => {
  const herdr = terminalFixture(),
    f = await deck({ herdr });
  f.front = 'codex';
  await f.save(showHerdr);
  f.reports.claude = [
    { chat: 'local_b', activity: { state: 'approval', attentionId: 'beta' } },
  ];
  await f.save(both);
  assert.deepEqual(f.text(3), ['Echo', 'Deck only', 'Herdr', 'Asking']);
  assert.ok(f.text(4).includes('Beta'));
  assert.deepEqual(f.text(9), ['Go to', 'Beta', 'Waiting', '1 total']);
  await f.press(9);
  assert.deepEqual(dots(f), [4]);
  assert.deepEqual(f.text(9), ['Waiting', 'In focus']);
  f.h.tick(400);
  f.emit('keyDown', 5);
  await new Promise((resolve) => setTimeout(resolve, 475));
  await f.h.controller('mac').keyUp('mac:1,0');
  assert.deepEqual(dots(f), [1]);
  await f.press(5);
  assert.deepEqual(dots(f), [4]);
  assert.deepEqual(f.opened, [
    'claude://code/continue?session=local_b',
    'codex://threads/' + uuid(1),
    'claude://code/continue?session=local_b',
  ]);
  assert.deepEqual(herdr.writes, []);
  f.reports.claude = [];
  await f.settle();
  assert.deepEqual(f.text(9), []);
  f.front = 'herdr';
  await f.settle();
  assert.deepEqual(dots(f), [2]);
  await f.press(5);
  assert.deepEqual(dots(f), [4]);
});

test('renaming a seen pane preserves Ready but invalidates the displayed Next target', async () => {
  const herdr = terminalFixture(),
    f = await deck({ herdr });
  const pane = herdr.view.panes[0];
  pane.reportedStatus = 'done';
  f.front = 'herdr';
  await f.save(allowHerdr);
  f.h.tick(2000);
  await f.settle();
  assert.equal(f.text(2).at(-1), 'Idle');
  f.front = 'codex';
  await f.settle();
  f.h.tick(400);
  f.emit('keyDown', 5);
  pane.name = 'Renamed';
  await f.h.controller('mac').keyUp('mac:1,0');
  assert.deepEqual(herdr.writes, []);
  assert.deepEqual(f.text(2), ['Renamed', 'Herdr', 'Idle']);
  await f.press(5);
  assert.deepEqual(herdr.writes, [['requestFocus', 'p0']]);
});

const flush = () => new Promise((resolve) => setImmediate(resolve));
test('the last hidden key retires Herdr and old reads cannot restore the previous pane', async () => {
  const herdr = terminalFixture(),
    f = await deck({ herdr });
  f.front = 'herdr';
  await f.save(allowHerdr);
  assert.deepEqual(dots(f), [2]);
  let disposed = 0;
  herdr.port.dispose = () => disposed++;
  const old = Promise.withResolvers(),
    fresh = Promise.withResolvers();
  herdr.port.observe = () => old.promise;
  await f.settle();
  f.emit('willDisappear', 0);
  assert.equal(disposed, 0);
  f.h.hide('mac');
  assert.equal(disposed, 1);
  const stale = structuredClone(herdr.view);
  herdr.view.selected = herdr.view.panes[1].target;
  herdr.view.panes[1].reportedStatus = 'working';
  herdr.wait = fresh.promise;
  await f.h.appear('mac');
  await f.settle();
  assert.deepEqual(f.text(2), ['Unmatched']);
  assert.deepEqual(dots(f), []);
  old.resolve(stale);
  await flush();
  assert.deepEqual(f.text(3), ['Unmatched']);
  assert.deepEqual(dots(f), []);
  fresh.resolve();
  await flush();
  assert.deepEqual(f.text(3), ['Echo', 'Herdr', 'Working']);
  assert.deepEqual(dots(f), [3]);
});

test('a failed observation after acknowledgement says nothing, a lost reply stays uncertain', async () => {
  for (const lost of [false, true]) {
    const herdr = terminalFixture(),
      f = await deck({ herdr });
    await f.save(allowHerdr);
    herdr.lost = lost;
    herdr.beforeWrite = () => {
      herdr.offline = true;
    };
    await f.press(5);
    assert.deepEqual(f.text(5), lost ? ['Focus', 'unknown'] : ['Next agent']);
    assert.equal(herdr.writes.length, 1);
    if (!lost) assert.deepEqual(f.text(2), ['Unmatched']);
  }
});

function combinedFixture() {
  const { MacWindowPort } = require('../../src/app/mac-window-port');
  const view = (active) => ({
    instance: 'mac',
    active,
    agents: [],
    windows: new Set(),
    live: new Set(),
    focusable: new Set(['herdr/a']),
    unmatched: 0,
  });
  const terminal = {
    terminal: 'herdr',
    epoch: 1,
    configure: () => true,
    snapshot: async () => view(null),
  };
  const desktop = { snapshot: async () => view('claude') };
  const port = new MacWindowPort(
    desktop,
    [terminal],
    () => false,
    () => 0,
  );
  const events = [];
  port.listen((next) => events.push(next.active));
  return { port, terminal, events, view };
}
test('an older foreground result cannot steal the newer desktop selection', async () => {
  const { port, terminal, events, view } = combinedFixture();
  const gate = Promise.withResolvers();
  terminal.snapshot = () => gate.promise;
  port.pollTerminals();
  assert.equal((await port.snapshot()).active, 'claude');
  gate.resolve(view('herdr/a'));
  await flush();
  assert.equal(events.at(-1), 'claude');
});

test('a retired foreground read cannot invalidate a still current desktop selection', async () => {
  const { port, terminal, events, view } = combinedFixture();
  await port.snapshot();
  const gate = Promise.withResolvers();
  terminal.snapshot = () => gate.promise;
  port.pollTerminals();
  terminal.epoch++;
  port.configure();
  gate.resolve(view('herdr/a'));
  await flush();
  terminal.snapshot = async () => view(null);
  port.pollTerminals();
  await flush();
  assert.equal(events.at(-1), 'claude');
});

test('the combined port waits for a passive observation then reads again for the press', async () => {
  const { port, terminal, view } = combinedFixture();
  const gate = Promise.withResolvers(),
    reads = [];
  terminal.snapshot = async (press) => {
    reads.push(press);
    if (!press) return gate.promise;
    throw Error('Fresh read failed');
  };
  port.pollTerminals();
  const press = { pressedAt: 0 };
  const pending = port.recheck({ stableId: 'herdr', conversation: 'a' }, press);
  assert.deepEqual(reads, [undefined]);
  gate.resolve(view('herdr/a'));
  assert.equal(await pending, false);
  assert.deepEqual(reads, [undefined, press]);
});

test('a Herdr press requires the displayed peer and generation before accepting a fresh observation', async () => {
  const { MacHerdr } = require('../../src/app/mac-herdr');
  const base = require('../../com.kotl3r.deckshep.sdPlugin/config.json');
  const h = terminalFixture();
  const source = new MacHerdr(
    base,
    h.backend,
    () => allowHerdr,
    () => 0,
  );
  await source.snapshot();
  const press = { pressedAt: 0 };
  h.port.peerKey = 'changed';
  await assert.rejects(source.snapshot(press), /App changed/);
  assert.equal(h.reads, 1);
  h.port.peerKey = 'verified';
  h.view.endpointGeneration++;
  await assert.rejects(source.snapshot(press), /App changed/);
  assert.equal(h.reads, 2);
});

/** Two chats from each app, with folders, in one of the themes. */
async function themed(macTheme, herdr) {
  const f = await deck({ herdr });
  f.chats.claude[0].folder = 'engine';
  f.chats.claude[1].folder = 'Beta';
  f.chats.codex[0].folder = 'site';
  f.front = 'codex';
  await f.save({ ...both, macTheme });
  return f;
}

test('Quiet mark is the default, and a saved Signal becomes Quiet mark', async () => {
  const f = await themed(undefined);
  const theme = () => f.panel({ kind: 'status' }).preferences.macTheme;
  const quiet = [0, 1, 2, 9].map(f.svg);
  assert.equal(theme(), 'quiet');
  assert.match(f.svg(0), /agent-mark-claude-code/);
  assert.doesNotMatch(f.svg(0), /state-band|watermark/);
  assert.match(
    f.panel({ kind: 'preferences', preferences: { macTheme: 'neon' } }).message,
    /not saved/,
  );
  await f.save({ macTheme: 'band' });
  assert.match(f.svg(0), /state-band/);
  // A trial build's saved settings keep every other choice.
  const settings = f.settings();
  settings.profiles.mac.macTheme = 'signal';
  f.h.socket.emit(
    'message',
    JSON.stringify({
      event: 'didReceiveGlobalSettings',
      payload: { settings },
    }),
  );
  await f.settle();
  assert.equal(theme(), 'quiet');
  assert.deepEqual([0, 1, 2, 9].map(f.svg), quiet);
});

for (const macTheme of ['band', 'quiet'])
  test(`${macTheme}: names the folder, and the app where the theme has room`, async () => {
    const f = await themed(macTheme);
    f.reports.claude = [{ chat: 'local_a', activity: { state: 'working' } }];
    await f.settle();
    const app = macTheme === 'band' ? ['Desktop'] : [];
    assert.deepEqual(f.text(0), ['Alpha', 'engine', ...app, 'Working']);
    assert.deepEqual(f.text(1).slice(0, -1), ['Gamma', 'site', ...app]);
    assert.deepEqual(dots(f), [1]);
    // The folder is the title, so Quiet mark names the app instead.
    assert.deepEqual(f.text(2).slice(0, -1), ['Beta', 'Desktop']);
    await f.save({ macGroupByApp: true });
    assert.doesNotMatch(f.svg(0), /engine|Desktop/);
  });

for (const macTheme of ['band', 'quiet']) {
  test(`${macTheme}: a press on moving dots is as good as any other`, async () => {
    const f = await themed(macTheme);
    f.reports.claude = [{ chat: 'local_a', activity: { state: 'working' } }];
    await f.settle();
    const alpha = [0, 1, 2].find((k) => f.text(k)[0] === 'Alpha');
    f.h.tick(400);
    const before = f.svg(alpha);
    f.emit('keyDown', alpha);
    f.h.tick(500);
    f.h.controller('mac').render();
    assert.notEqual(f.svg(alpha), before);
    await f.h.controller('mac').keyUp('mac:0,' + alpha);
    assert.deepEqual(f.opened, ['claude://code/continue?session=local_a']);
  });

  test(`${macTheme}: Herdr keys say Deck only, and a refused press says why`, async () => {
    const herdr = terminalFixture(),
      f = await themed(macTheme, herdr);
    await f.save(showHerdr);
    const herdrKey = [0, 1, 2, 3, 4].find((k) => f.text(k).includes('Delta'));
    assert.ok(f.text(herdrKey).includes('Deck only'));
    assert.ok(f.text(herdrKey).includes('Herdr'));
    await f.press(herdrKey);
    assert.deepEqual(f.text(herdrKey), ['Focus', 'off']);
    assert.deepEqual(herdr.writes, []);
    await f.save(allowHerdr);
    assert.ok(!f.text(herdrKey).includes('Deck only'));
  });

  test(`${macTheme}: Attention names its target, or a place when names look alike`, async () => {
    const f = await themed(macTheme);
    f.reports.claude = [
      { chat: 'local_b', activity: { state: 'approval', attentionId: 'b' } },
    ];
    await f.settle();
    assert.deepEqual(f.text(9), ['Go to', 'Beta', 'Waiting', '1 total']);
    const long = 'Rewrite the release notes for ';
    f.chats.claude[0].label = long + 'Monday';
    f.chats.claude[1].label = long + 'Friday';
    await f.settle();
    assert.equal(f.text(9)[1], 'Other agent');
    await f.save({ macGroupByApp: true });
    assert.equal(f.text(9)[1], 'Other group');
    await f.save({ macGroupByApp: false });
    await f.press(9);
    assert.deepEqual(f.opened, ['claude://code/continue?session=local_b']);
    assert.deepEqual(f.text(9), ['Waiting', 'In focus']);
  });

  test(`${macTheme}: the lit key moves with the selection`, async () => {
    const f = await themed(macTheme);
    f.reports.claude = [{ chat: 'local_a', activity: { state: 'working' } }];
    await f.settle();
    const keyOf = (title) => [0, 1, 2].find((k) => f.text(k)[0] === title);
    const alpha = keyOf('Alpha');
    assert.deepEqual(dots(f), [keyOf('Gamma')]);
    await f.press(alpha);
    assert.deepEqual(dots(f), [alpha]);
    assert.match(f.svg(alpha), /="#1a72cc"/);
  });

  test(`${macTheme}: a press refuses when the folder on the key has changed`, async () => {
    const f = await themed(macTheme);
    f.h.tick(400);
    f.emit('keyDown', 0);
    f.chats.claude[0].folder = 'other';
    await f.h.controller('mac').keyUp('mac:0,0');
    assert.deepEqual(f.opened, []);
    await f.press(0);
    assert.deepEqual(f.opened, ['claude://code/continue?session=local_a']);
  });
}

const showRex = { macShowRexAgents: true };

/** Use the production bridge, including process and command guards. */
function rexFixture() {
  const { Bridge } = require('../../src/app/session');
  const r = {
    bridges: [],
    commands: [],
    reads: [],
    writes: [],
    clipboard: 0,
    client: 'local',
    shown: 'a',
    statusAt: new Date().toISOString(),
    panes: [
      { block: 'a', title: 'North', pid: 101, name: 'codex', state: 'done' },
      {
        block: 'b',
        title: 'South',
        pid: 102,
        name: 'claude',
        state: 'blocked',
      },
    ],
    async write(command) {
      r.writes.push(command);
      await r.onWrite?.(command);
    },
    create(config) {
      const bridge = new Bridge(
        config,
        async (args) => {
          const [cmd] = args;
          if (cmd === 'send' || cmd === 'send-key') {
            r.commands.push(args);
            return r.write(cmd === 'send' ? cmd : args.slice(5).join(' '));
          }
          if (cmd === '-C') return r.write(args[3]);
          if (cmd === 'focus') return r.write('focus ' + args[3]);
          r.reads.push(args);
          if (cmd === 'client') {
            await r.wait;
            if (r.offline) throw Error('Offline');
            return {
              clients: [
                {
                  client_id: r.client,
                  session_ids: r.attached?.slice(),
                  connection_state: 'connected',
                  info: {
                    kind: 'app',
                    platform: 'macos',
                    name: r.app ?? 'Rex',
                    label: config.clientLabel,
                  },
                },
              ],
            };
          }
          if (cmd === 'ls')
            return {
              sessions: (r.attached ?? ['s/1']).map((session_id) => ({
                session_id,
                label: r.labels?.[session_id],
              })),
            };
          if (cmd === 'session')
            return {
              active_window_id: r.attached && (r.window ?? 'w'),
              windows: [
                {
                  focused_block_id: r.attached?.[1]
                    ? args[2] === 's/1'
                      ? (r.focus ?? 'a')
                      : 'b'
                    : r.shown,
                  window_id: 'w',
                  layers: [
                    {
                      blocks: r.panes
                        .filter(
                          ({ block }) =>
                            !r.attached?.[1] ||
                            args[2] === (block === 'b' ? 's/2' : 's/1'),
                        )
                        .map(({ block }) => ({
                          creator_name: 'com.superlogical.terminal',
                          block_id: block,
                        })),
                    },
                  ],
                },
              ],
            };
          const pane = r.panes.find((p) => p.block === args[5]);
          const { pid, name, title, state } = pane;
          if (args[6] === 'title') return { title };
          if (args[6] === 'program_status')
            return {
              records: [
                {
                  owner: { pid, name },
                  app: name === 'claude' ? 'claude-code' : 'codex',
                  updated_at: pane.statusAt ?? r.statusAt,
                  state,
                  kind: r.kind ?? 'permission',
                },
              ],
            };
          if (args[6] === 'size' && (r.screen || r.size))
            return r.size ?? { rows: 60 };
          if (r.screen && args[6] === 'format') {
            const { screen } = r;
            await r.onScreen?.();
            return { content: screen };
          }
          if (args[6] === 'process' && r.unreported?.includes(pane.block))
            return {};
          if (args[6] === 'process')
            return {
              foreground: {
                pid,
                name,
                user_id: process.getuid(),
                path: '/bin/' + name,
                cwd: '/sample',
                ...r.process?.(pane),
              },
            };
          throw Error('Unexpected command');
        },
        () => r.write('activate'),
        async () => {
          r.clipboard++;
          return r.shown;
        },
      );
      r.prepare?.(bridge);
      r.bridges.push(bridge);
      return bridge;
    },
  };
  return r;
}

async function rexDeck(options = {}) {
  const rex = rexFixture();
  const f = await deck({ rex });
  await f.save({ ...showRex, ...options });
  await flush();
  assert.deepEqual(f.text(2), ['North', 'sample', 'Done']);
  return { rex, f, bridge: rex.bridges.at(-1) };
}

test('Mac Rex consent is independent in both directions, including clipboard and activation', async () => {
  const rex = rexFixture(),
    f = await deck({ rex });
  const before = Array.from({ length: 15 }, (_, i) => f.svg(i));
  await f.save({ macRexVisiblePane: true });
  const settings = f.settings();
  settings.profiles.rex.allowClipboardFocus = true;
  f.emit('didReceiveGlobalSettings', 0, { settings });
  await f.settle();
  await flush();
  assert.deepEqual(
    before.map((_, i) => f.svg(i)),
    before,
  );
  assert.equal(rex.bridges.length, 1, 'only the separate Rex profile');
  assert.deepEqual(rex.reads, []);
  assert.deepEqual(rex.writes, []);
  assert.equal(rex.clipboard, 0);
  await f.save({ ...showRex, macRexVisiblePane: false });
  await flush();
  assert.equal(rex.bridges[0].config.allowClipboardFocus, true);
  assert.equal(rex.bridges[1].config.allowClipboardFocus, false);
  assert.notEqual(rex.bridges[0].delivery, rex.bridges[1].delivery);
  assert.deepEqual(rex.bridges[0].slots, []);
  assert.equal(rex.bridges[1].slots.length, 2);
  assert.equal(rex.clipboard, 0);
  assert.deepEqual(rex.writes, []);
  await f.press(2);
  assert.deepEqual(rex.writes, ['session.select', 'focus a', 'activate']);
  assert.equal(rex.clipboard, 0);
  await f.save({ macShowRexAgents: false });
  const reads = rex.reads.length;
  await f.settle();
  assert.equal(rex.reads.length, reads);
  const enabled = await rexDeck({ macRexVisiblePane: true });
  assert.equal(enabled.rex.bridges[0].config.allowClipboardFocus, false);
  assert.equal(enabled.rex.clipboard, 1);
  assert.deepEqual(dots(enabled.f), []);
  await enabled.f.press(2);
  assert.deepEqual(enabled.rex.writes, [
    'session.select',
    'focus a',
    'activate',
  ]);
  assert.deepEqual(dots(enabled.f), []);
  enabled.f.h.tick(3000);
  await enabled.f.settle();
  await flush();
  assert.equal(enabled.f.text(2).at(-1), 'Done');
  assert.deepEqual(enabled.f.row(), ['', '', '', '', '']);
});

test('Mac Rex steps and Attention use only Rex and never turn a request into a dot', async () => {
  const { rex, f } = await rexDeck();
  f.front = 'codex';
  await f.settle();
  await flush();
  assert.deepEqual(dots(f), [1]);
  let desktop = 0;
  f.source.snapshot = async () => {
    desktop++;
    throw Error('Unexpected desktop read');
  };
  await f.press(5);
  assert.deepEqual(f.text(5), ['Next agent']);
  await f.press(5);
  await f.press(9);
  assert.deepEqual(
    rex.writes.filter((x) => x.startsWith('focus')),
    ['focus a', 'focus b', 'focus b'],
  );
  assert.equal(desktop, 0);
  assert.deepEqual(dots(f), [1]);
  assert.deepEqual(f.opened, []);
});

test('Mac Rex stops after each uncertain write and never retries or moves the dot', async () => {
  const commands = ['session.select', 'focus a', 'activate'];
  for (const failed of commands) {
    const { rex, f } = await rexDeck();
    f.front = 'claude';
    await f.settle();
    await flush();
    rex.onWrite = (cmd) => {
      if (cmd === failed)
        throw Object.assign(Error('Lost reply'), { code: 'REX_TIMEOUT' });
    };
    await f.press(2);
    await f.settle();
    await flush();
    assert.deepEqual(
      rex.writes,
      commands.slice(0, commands.indexOf(failed) + 1),
    );
    assert.deepEqual(f.text(2), ['Focus', 'unknown']);
    assert.deepEqual(dots(f), [0]);
  }
});

test('Mac Rex consumes the Mac permit once and three distinct kernel permits before I/O', async (t) => {
  const { GuardPipeline } = require('../../src/guards/pipeline');
  const { RexBackend } = require('../../src/terminals/rex/backend');
  const { rex, f, bridge } = await rexDeck();
  assert.ok(bridge.delivery.backend instanceof RexBackend);
  const grants = [];
  const consume = GuardPipeline.prototype.consume;
  t.mock.method(GuardPipeline.prototype, 'consume', function (...args) {
    consume.apply(this, args);
    grants.push({ pipeline: this, args, at: rex.writes.length });
  });
  await f.press(2);
  assert.deepEqual(
    grants.map(({ args: [, target, , input], at }) => [
      target.stableId ?? target.block,
      input.kind,
      at,
    ]),
    [
      ['a', 'selectWindow', 0],
      ['rex', 'focus', 0],
      ['a', 'focus', 1],
      ['a', 'focus', 2],
    ],
  );
  assert.equal(new Set(grants.map(({ args }) => args[0])).size, 4);
  assert.equal(new Set(grants.map(({ pipeline }) => pipeline)).size, 2);
  for (const { pipeline, args } of grants)
    assert.throws(() => consume.apply(pipeline, args), /expired/);
  await assert.rejects(bridge.focus(bridge.agents[0]), /No guarded press/);
  assert.equal(rex.writes.length, 3);
});

test('Mac Rex refuses either denied permit before a command can escape', async (t) => {
  const { GuardPipeline } = require('../../src/guards/pipeline');
  const consume = GuardPipeline.prototype.consume;
  for (const mac of [true, false]) {
    const { rex, f } = await rexDeck();
    const mock = t.mock.method(
      GuardPipeline.prototype,
      'consume',
      function (...args) {
        if (Boolean(args[1].stableId) === mac) throw Error('Denied');
        consume.apply(this, args);
      },
    );
    await f.press(2);
    mock.mock.restore();
    assert.deepEqual(rex.writes, []);
    assert.deepEqual(f.text(2), ['Press', 'again']);
  }
});

test('Mac Rex rechecks pid, app and name after discovery and before selection', async (t) => {
  for (const replacement of [
    { pid: 201 },
    { path: '/bin/claude' },
    { name: 'changed' },
    { user_id: process.getuid() + 1 },
  ]) {
    const { rex, f, bridge } = await rexDeck();
    const delivery = t.mock.method(bridge.delivery.backend, 'deliver');
    let reads = 0;
    rex.process = ({ block }) =>
      block === 'a' && ++reads === 2 ? replacement : {};
    await f.press(2);
    assert.equal(reads, 2);
    assert.equal(delivery.mock.callCount(), 0);
    assert.deepEqual(rex.writes, [], JSON.stringify(replacement));
    assert.deepEqual(f.text(2), ['Press', 'again']);
  }
});

test('Mac Rex title changes cancel a captured press without changing completion identity', async () => {
  const { rex, f } = await rexDeck();
  f.h.tick(400);
  f.emit('keyDown', 2);
  rex.panes[0].title = 'New title';
  await f.h.controller('mac').keyUp('mac:0,2');
  assert.deepEqual(rex.writes, []);
  const { MacRex } = require('../../src/app/mac-rex');
  const base = require('../../com.kotl3r.deckshep.sdPlugin/config.json');
  const source = new MacRex(
    base,
    rex.create,
    () => ({ ...showRex, macRexVisiblePane: false }),
    () => 0,
  );
  const read = async () => (await source.snapshot()).agents[0];
  const a = await read();
  assert.match(a.id, /^rex\/[\w-]{43}$/);
  assert.equal(a.terminal, 'rex');
  assert.equal(a.surface, 'chat');
  assert.equal(a.attentionId, rex.statusAt);
  rex.panes[0].title = 'Renamed';
  const b = await read();
  assert.equal(b.binding, a.binding);
  assert.equal(b.attentionId, a.attentionId);
  assert.equal(b.pressStamp, a.pressStamp);
  assert.notEqual(b.navigationStamp, a.navigationStamp);
  rex.statusAt = new Date(Date.parse(rex.statusAt) + 1000).toISOString();
  assert.notEqual((await read()).attentionId, a.attentionId);
});

test('Mac Rex refuses unarmed and stale key-downs, even after a queued wait', async () => {
  const { rex, f } = await rexDeck();
  await f.press(2, 349);
  assert.deepEqual(rex.writes, []);
  const gate = Promise.withResolvers();
  rex.onWrite = () => gate.promise;
  const first = f.press(2, 1);
  await flush();
  assert.deepEqual(rex.writes, ['session.select']);
  const second = f.press(3, 0);
  f.h.tick(2001);
  gate.resolve();
  await Promise.all([first, second]);
  assert.deepEqual(rex.writes, ['session.select']);
  assert.deepEqual(f.text(2), ['Focus', 'unknown']);
  assert.deepEqual(f.text(3).slice(-2), ['Press', 'again']);
});

test('Mac Rex invalidates generation, key appearance and consent between writes', async () => {
  for (const change of [
    'generation',
    'appearance',
    'consent',
    'visible',
    'backend',
  ]) {
    const { rex, f, bridge } = await rexDeck();
    rex.onWrite = () => {
      if (change === 'generation') bridge.delivery.backend.generation++;
      if (change === 'backend') bridge.generation++;
      if (change === 'appearance') {
        f.emit('willDisappear', 2);
        f.emit('willAppear', 2, {
          settings: { profileScope: 'mac' },
          coordinates: { row: 0, column: 2 },
        });
      }
      if (change === 'consent' || change === 'visible')
        f.panel({
          kind: 'preferences',
          preferences:
            change === 'consent'
              ? { macShowRexAgents: false }
              : { macRexVisiblePane: true },
        });
    };
    await f.press(2);
    assert.deepEqual(rex.writes, ['session.select'], change);
  }
});

test('Mac Rex retires on the last hidden key and discards late reads until fresh discovery', async () => {
  const { rex, f, bridge } = await rexDeck();
  const old = Promise.withResolvers(),
    fresh = Promise.withResolvers();
  rex.wait = old.promise;
  await f.settle();
  f.emit('willDisappear', 0);
  assert.doesNotThrow(() => bridge.checkSource());
  f.h.hide('mac');
  assert.throws(() => bridge.checkSource());
  rex.wait = fresh.promise;
  await f.h.appear('mac');
  await f.settle();
  assert.deepEqual(f.text(2), ['Unmatched']);
  const reads = rex.reads.length;
  old.resolve();
  await flush();
  assert.equal(rex.reads.length, reads);
  assert.deepEqual(f.text(2), ['Unmatched']);
  rex.panes[0].title = 'Fresh';
  fresh.resolve();
  await flush();
  assert.deepEqual(f.text(2), ['Fresh', 'sample', 'Done']);
  assert.notEqual(bridge, rex.bridges.at(-1));
});

test('Mac Rex slow and offline reads keep slots without blocking Herdr or desktop navigation', async () => {
  const rex = rexFixture(),
    herdr = terminalFixture(),
    f = await deck({ rex, herdr });
  await f.save(allowHerdr);
  await f.save(showRex);
  await flush();
  assert.equal(f.text(4)[0], 'North');
  const gate = Promise.withResolvers();
  rex.wait = gate.promise;
  await f.settle();
  f.h.tick(1500);
  await f.settle();
  assert.deepEqual(f.text(4), ['Unmatched']);
  await f.press(2);
  assert.deepEqual(herdr.writes, [['requestFocus', 'p0']]);
  await f.press(0);
  assert.deepEqual(f.opened, ['/Applications/claude.app']);
  rex.offline = true;
  gate.resolve();
  await flush();
  assert.deepEqual(f.text(4), ['Unmatched']);
  rex.offline = false;
  f.h.tick(1200);
  await f.settle();
  await flush();
  assert.deepEqual(f.text(4), ['North', 'sample', 'Done']);
  assert.equal(f.text(2)[0], 'Delta');
});

test('Mac Rex keeps the other panes while one has no process report yet', async () => {
  const { rex, f } = await rexDeck();
  assert.deepEqual(f.text(3), ['South', 'sample', 'Approval']);
  rex.panes.push({
    block: 'c',
    title: 'New',
    pid: 103,
    name: 'codex',
    state: 'idle',
  });
  rex.unreported = ['b', 'c'];
  await f.settle();
  await flush();
  assert.deepEqual(f.text(2), ['North', 'sample', 'Done']);
  // No proof that the pane closed, so its slot is unavailable and not a gap.
  assert.notDeepEqual(f.text(3), ['South', 'sample', 'Approval']);
  assert.notEqual(f.text(6)?.[0], 'Collapse');
  await f.press(3);
  assert.deepEqual(rex.writes, []);
  await f.press(2);
  assert.deepEqual(rex.writes, ['session.select', 'focus a', 'activate']);
  rex.unreported = [];
  await f.settle();
  await flush();
  assert.deepEqual(f.text(3), ['South', 'sample', 'Approval']);
  assert.deepEqual(f.text(4), ['New', 'sample', 'Idle']);
});

test('A Rex agent left open for days shows Idle, and no other old status', async () => {
  for (const [state, shown] of [
    ['idle', 'Idle'],
    ['done', 'Idle'],
    ['working', 'Unknown'],
    ['blocked', 'Unknown'],
    ['error', 'Unknown'],
  ]) {
    const rex = rexFixture();
    rex.panes[0].state = state;
    rex.statusAt = new Date(Date.now() - 3 * 86_400_000).toISOString();
    const f = await deck({ rex });
    await f.save(showRex);
    await flush();
    assert.equal(f.text(2).at(-1), shown, state);
    assert.deepEqual(f.text(9), [], state + ' asks for no attention');
    // A report from an earlier process says nothing about this one.
    rex.process = () => ({ pid: 999 });
    await f.settle();
    await flush();
    assert.equal(f.text(2).at(-1), 'Unknown', state);
  }
});

test('Mac Rex refuses a changed client or title during native focus preflight', async () => {
  for (const change of ['client', 'title']) {
    const { rex, f, bridge } = await rexDeck();
    const focus = bridge.focus.bind(bridge);
    bridge.focus = (...args) => {
      if (change === 'client') rex.client = 'different';
      else rex.panes[0].title = 'Other';
      return focus(...args);
    };
    await f.press(2);
    assert.deepEqual(rex.writes, [], change);
    assert.deepEqual(f.text(2), ['Press', 'again']);
  }
});

test('Mac Rex visible checks invalidate a changed selection without granting foreground proof', async () => {
  const { rex, f, bridge } = await rexDeck({ macRexVisiblePane: true });
  rex.shown = 'b';
  bridge.resetDisplayFocus();
  await f.press(9);
  assert.equal(rex.clipboard, 2);
  assert.deepEqual(rex.writes, []);
  assert.deepEqual(dots(f), []);
});

test('A Rex agent key works on the first press after a switch by hand in Rex', async () => {
  for (const sessions of [['s/1'], twoSessions])
    for (const [position, writes] of [
      [2, ['session.select', 'focus a', 'activate']],
      [3, ['session.select', 'focus b', 'activate']],
      // These start from the pane in view, so a change still stops them.
      [5, []],
      [9, []],
    ]) {
      const { rex, f, poll } = await observedRex(
        rexPublisher(),
        true,
        sessions,
      );
      rex.panes[1].state = 'blocked';
      await poll();
      await poll(400);
      assert.deepEqual(dots(f), [2]);
      rex.shown = 'b';
      rex.bridges.at(-1).resetDisplayFocus();
      rex.writes.length = 0;
      await f.press(position);
      assert.deepEqual(rex.writes, writes, `${sessions} ${position}`);
      if (!writes.length)
        assert.deepEqual(f.text(position), ['Press', 'again']);
    }
});

test('Mac Rex Previous and Next skip Deck only panes and keep the last proven dot', async () => {
  const rex = rexFixture(),
    herdr = terminalFixture(),
    f = await deck({ rex, herdr });
  f.front = 'codex';
  await f.save(showHerdr);
  await f.save(showRex);
  await flush();
  await f.press(5);
  f.h.tick(400);
  f.emit('keyDown', 5);
  await new Promise((resolve) => setTimeout(resolve, 475));
  await f.h.controller('mac').keyUp('mac:1,0');
  assert.deepEqual(rex.writes, ['session.select', 'focus a', 'activate']);
  assert.deepEqual(herdr.writes, []);
  assert.deepEqual(f.opened, ['/Applications/codex.app']);
  assert.deepEqual(dots(f), [1]);
  await f.press(9);
  assert.equal(rex.writes.at(-2), 'focus b');
});

function rexPublisher(signedBy = 'AG92C3PT77') {
  const { LaunchServices } = require('../../src/mac/system');
  const proof = {
    calls: [],
    bundle: 'com.superlogical.rex',
    serial: 1,
    pid: 81,
  };
  const system = new LaunchServices(async (file, args) => {
    proof.calls.push([file, ...args]);
    if (file === '/usr/bin/codesign') {
      if (
        !args.includes(
          `=anchor apple generic and identifier "com.superlogical.rex" and certificate leaf[subject.OU] = "${signedBy}"`,
        ) ||
        !args.includes('--verify') ||
        args.at(-1) !== '/Applications/Rex.app'
      )
        throw Error('Unverified');
      return '';
    }
    const serial = 'ASN:0x0-0x' + proof.serial;
    if (args[0] === 'front') return serial + ':';
    if (args.at(-1) !== serial) throw Error('Wrong launch');
    return (
      '"Rex" ' +
      serial +
      ': \n    bundleID="' +
      proof.bundle +
      '"\n    bundle path="/Applications/Rex.app"\n    pid = ' +
      proof.pid +
      ' !'
    );
  });
  proof.front = () => system.rexInFront();
  return proof;
}

async function observedRex(proof, visible = true, attached = ['s/1']) {
  const rex = rexFixture();
  rex.attached = attached;
  rex.front = proof.front;
  rex.panes[1].state = 'idle';
  const f = await deck({ rex });
  await f.save({ ...showRex, macRexVisiblePane: visible });
  await flush();
  const poll = async (ms = 0) => {
    f.h.tick(ms);
    for (const [work, interval] of f.timers) if (interval === 2000) work();
    await flush();
  };
  return { rex, f, poll };
}

test('Mac Rex signed foreground requires two matching pane samples and fresh dwell', async () => {
  const proof = rexPublisher();
  const { rex, f, poll } = await observedRex(proof);
  assert.deepEqual(dots(f), [2]);
  assert.ok(f.text(9).length);
  f.h.tick(2000);
  await f.h.controller('mac').refresh();
  assert.equal(f.text(2).at(-1), 'Done');
  await poll();
  assert.equal(f.text(2).at(-1), 'Idle');
  assert.deepEqual(f.text(9), []);
  rex.panes[0].title = 'Rename';
  await poll();
  assert.equal(f.text(2).at(-1), 'Idle');
  rex.panes[0].pid++;
  await poll();
  assert.equal(f.text(2).at(-1), 'Done');
  proof.bundle = 'another.app';
  f.front = 'claude';
  await f.h.controller('mac').refresh();
  await poll(2500);
  assert.deepEqual(dots(f), [0]);
  assert.equal(f.text(2).at(-1), 'Done');
  assert.ok(f.text(9).length);
  proof.bundle = 'com.superlogical.rex';
  rex.panes[1].state = 'blocked';
  rex.shown = 'b';
  rex.bridges.at(-1).resetDisplayFocus();
  await poll();
  assert.deepEqual(dots(f), [3]);
  await poll(2000);
  assert.equal(f.text(9)[2], 'Done');
  const signatures = () =>
    proof.calls.filter(([file]) => file.endsWith('codesign')).length;
  assert.equal(signatures(), 1);
  proof.serial++;
  proof.pid++;
  await poll();
  assert.equal(signatures(), 2);
  assert.equal(rex.clipboard, 0);
});

test('Mac Rex never trusts a foreign signature, unknown bundle or disabled checks', async () => {
  for (const scenario of ['wrong', 'bundle', 'off']) {
    const proof = rexPublisher(scenario === 'wrong' ? 'OTHERTEAM1' : undefined);
    if (scenario === 'bundle') proof.bundle = 'unknown';
    const { f, poll } = await observedRex(proof, scenario !== 'off');
    await poll(2500);
    assert.deepEqual(dots(f), [], scenario);
    assert.equal(f.text(2).at(-1), 'Done');
    if (scenario === 'off') assert.deepEqual(proof.calls, []);
    if (scenario === 'wrong')
      assert.ok(proof.calls.some(([file]) => file.endsWith('codesign')));
  }
});

test('Mac Rex and Herdr timers independently discover at 2000 and 750 ms', async () => {
  const rex = rexFixture(),
    herdr = terminalFixture(),
    f = await deck({ rex, herdr });
  await f.save({ ...showRex, ...allowHerdr });
  await flush();
  const tick = async (ms) => {
    for (const [work, interval] of f.timers) if (interval === ms) work();
    await flush();
  };
  const count = () => rex.reads.filter(([cmd]) => cmd === 'ls').length;
  const start = count(),
    reads = herdr.reads;
  await tick(750);
  assert.equal(count(), start);
  assert.equal(herdr.reads, reads + 1);
  await tick(2000);
  assert.equal(count(), start + 1);
  assert.equal(herdr.reads, reads + 1);
});

test('Mac Rex tile reads only its own pane while ranked presses refresh the roster', async () => {
  const { rex, f } = await rexDeck();
  rex.reads.length = 0;
  await f.press(2);
  assert.deepEqual(rex.writes, ['session.select', 'focus a', 'activate']);
  assert.ok(
    rex.reads.every(
      (args) =>
        args[0] === 'client' || (args[0] === 'block' && args[5] === 'a'),
    ),
  );
  for (const key of [5, 9]) {
    rex.reads.length = 0;
    await f.press(key);
    for (const block of ['a', 'b'])
      assert.ok(
        rex.reads.some((args) => args[5] === block && args[6] === 'title'),
      );
  }
});

test('Mac Rex tile refuses fresh client, process and title changes before native focus', async (t) => {
  for (const field of ['client', 'pid', 'title']) {
    const { rex, f, bridge } = await rexDeck();
    const focus = t.mock.method(bridge, 'focus');
    if (field === 'client') rex.client = 'other';
    if (field === 'pid') rex.panes[0].pid++;
    if (field === 'title') rex.panes[0].title = 'Other';
    await f.press(2);
    assert.equal(focus.mock.callCount(), 0, field);
    assert.deepEqual(rex.writes, [], field);
  }
});

test('An agent key opens its agent although the status on the key has just changed', async () => {
  for (const field of ['state', 'statusAt']) {
    const { rex, f } = await rexDeck();
    if (field === 'state') rex.panes[0].state = 'working';
    else rex.statusAt = new Date(Date.now() + 1000).toISOString();
    await f.press(2);
    assert.deepEqual(rex.writes, ['session.select', 'focus a', 'activate']);
    // Attention goes there for a reason, so the reason has to hold.
    const other = await rexDeck();
    assert.equal(other.f.text(9)[2], 'Waiting');
    if (field === 'state') other.rex.panes[1].state = 'working';
    else other.rex.statusAt = new Date(Date.now() + 1000).toISOString();
    await other.f.press(9);
    assert.deepEqual(other.rex.writes, []);
    assert.deepEqual(other.f.text(9), ['Press', 'again']);
  }
});

test('a desktop chat’s key and Attention open it on the first press after another app comes forward', async () => {
  const link = 'codex://threads/' + uuid(1);
  // Clicking a deck on the screen can put its own window in front.
  for (const front of [null, 'codex'])
    for (const [name, position, opened] of [
      ['its own key', null, [link]],
      ['Attention', 9, front ? [] : [link]],
      // Next starts from the chat in front.
      ['Next', 5, []],
    ]) {
      const f = await deck();
      f.enabled.codex = true;
      f.front = 'claude';
      f.reports.codex = [
        { chat: uuid(1), activity: { state: 'done', attentionId: 'one' } },
      ];
      await f.save(both);
      const own = [0, 1, 2].find((k) => f.text(k)[0] === 'Gamma');
      f.front = front;
      await f.press(position ?? own);
      assert.deepEqual(f.opened, opened, `${name} ${front}`);
    }
  // Another chat of its own app came into view, or of the other app.
  for (const [app, opened] of [
    ['codex', []],
    ['claude', [link]],
  ]) {
    const f = await deck();
    f.enabled.codex = true;
    f.front = 'claude';
    f.reports.codex = [
      { chat: uuid(1), activity: { state: 'done', attentionId: 'one' } },
    ];
    await f.save(both);
    f.shown[app] = app === 'claude' ? 'local_b' : null;
    await f.press(9);
    assert.deepEqual(f.opened, opened, app);
  }
});

test('a desktop chat’s key opens it although the deck’s own reading ends during the press', async () => {
  for (const front of ['claude', null]) {
    const f = await deck();
    f.front = 'claude';
    await f.save(both);
    const own = [0, 1, 2].find((k) => f.text(k)[0] === 'Gamma');
    const reader = f.source.readers.codex;
    const { list } = reader;
    let reads = 0;
    reader.list = async () => {
      // The press has taken its own reading, and now checks the chat.
      if (++reads === 2) {
        f.front = front;
        for (const [work, ms] of f.timers) if (ms === 1500) work();
        await flush();
      }
      return list();
    };
    await f.press(own);
    assert.ok(reads > 2);
    assert.deepEqual(f.opened, ['codex://threads/' + uuid(1)], String(front));
    assert.equal(f.text(own)[0], 'Gamma');
  }
});

test('a desktop chat’s key is confirmed while Rex stays in front until the chat’s app is ready', async () => {
  const { f, poll } = await observedRex(rexPublisher());
  await f.save(both);
  await poll();
  const own = [0, 1, 2, 3, 4].find((k) => f.text(k)[0] === 'Beta');
  assert.match(f.text(dots(f)[0])[0], /North/, 'Rex is in front');
  // The link is sent, but Claude takes a moment to come forward.
  f.stuck = true;
  const pressed = f.press(own);
  while (!f.opened.length) await flush();
  await new Promise((r) => setTimeout(r, 150));
  f.shown.claude = 'local_b';
  f.front = 'claude';
  await pressed;
  assert.equal(f.opened.length, 1);
  assert.equal(f.text(own)[0], 'Beta');
});

test('row three of one app does not depend on what the other app shows', async () => {
  const f = await deck();
  await f.allow();
  f.front = 'claude';
  f.reports.claude = [
    { chat: 'local_a', activity: { state: 'approval', attentionId: 'one' } },
  ];
  f.hook('PermissionRequest');
  await f.settle();
  // ChatGPT cannot say for a moment which chat it shows.
  f.shown.codex = undefined;
  await f.tap(10);
  assert.equal(f.answers.length, 1);
  assert.ok(f.answers.every(decided('allow')));
});

test('Mac Rex transport refuses substituted targets, wrong write order and a fourth write', async () => {
  for (const fault of ['target', 'order', 'repeat', 'fourth']) {
    const { rex, f, bridge } = await rexDeck();
    bridge.focus = async (pane) => {
      const select = (target) =>
        bridge.run(['-C', 'local', 'do', 'session.select'], undefined, target);
      const focus = () =>
        bridge.run(['focus', '-s', pane.session, pane.block], undefined, pane);
      if (fault === 'target') return select({ ...pane, pid: pane.pid + 1 });
      if (fault === 'order') return focus();
      await select(pane);
      if (fault === 'repeat') return select(pane);
      await focus();
      await focus();
      await focus();
    };
    await f.press(2);
    assert.deepEqual(
      rex.writes,
      fault === 'fourth'
        ? ['session.select', 'focus a', 'focus a']
        : fault === 'repeat'
          ? ['session.select']
          : [],
      fault,
    );
  }
});

test('Mac Rex rejects a pane that changes during the foreground check', async () => {
  const rex = rexFixture();
  rex.attached = ['s/1'];
  rex.front = async () => {
    rex.shown = 'b';
    return true;
  };
  const f = await deck({ rex });
  f.panel({
    kind: 'preferences',
    preferences: { ...showRex, macRexVisiblePane: true },
  });
  await flush();
  assert.equal(rex.reads.filter(([cmd]) => cmd === 'session').length, 2);
  assert.equal(rex.clipboard, 0);
  assert.deepEqual(dots(f), []);
});

test('Mac Rex refuses a status change during native focus preflight', async () => {
  const { rex, f, bridge } = await rexDeck();
  const focus = bridge.focus.bind(bridge);
  bridge.focus = (...args) => {
    rex.panes[0].state = 'working';
    return focus(...args);
  };
  await f.press(2);
  assert.deepEqual(rex.writes, []);
  assert.deepEqual(f.text(2), ['Press', 'again']);
});

const twoSessions = ['s/1', 's/2'];

test('A finished Rex reply clears once new copies prove its pane was in view, with two sessions', async () => {
  const { rex, f, poll } = await observedRex(rexPublisher(), true, twoSessions);
  assert.deepEqual(dots(f), [2]);
  assert.equal(f.text(2).at(-1), 'Done', 'the first look is not the dwell');
  await poll(2000);
  assert.equal(f.text(2).at(-1), 'Idle');
  assert.deepEqual(f.text(9), []);
  await poll(2000);
  const copies = rex.clipboard;
  assert.equal(copies, 3, 'one for the dot and two for the finish');
  for (let i = 0; i < 20; i++) await poll(2000);
  assert.equal(rex.clipboard, copies, 'a seen reply costs no more copies');
  assert.deepEqual(dots(f), [2]);
  // The next reply in the same pane has not been seen.
  rex.statusAt = new Date(Date.now() + 1000).toISOString();
  await poll();
  assert.equal(f.text(2).at(-1), 'Done');
  await poll(2000);
  assert.equal(f.text(2).at(-1), 'Idle');
});

test('Group by app lists the sessions of Rex and the spaces of Herdr App', async () => {
  const rex = rexFixture(),
    herdr = terminalFixture(),
    f = await deck({ rex, herdr });
  rex.attached = twoSessions;
  rex.labels = { 's/1': 'Web' };
  const [delta, echo] = herdr.view.panes;
  delta.spaceName = 'Shop';
  echo.target.space = 's/2';
  echo.folderName = 'blog';
  await f.save({ ...allowHerdr, ...showRex, macGroupByApp: true });
  await flush();
  await f.settle();
  const row = (n) => Array.from({ length: n }, (_, k) => f.text(k).join('|'));
  assert.deepEqual(row(4), [
    'Claude|1 agent|Unknown',
    'Codex|1 agent|Unknown',
    'Herdr|2 agents|Asking',
    'Rex|2 agents|Approval',
  ]);
  await f.press(3);
  // The choice inside an app is its own, and off at first.
  assert.deepEqual([f.text(0)[0], f.text(1)[0]], ['North', 'South']);
  assert.deepEqual(f.text(5), ['Back', 'Rex']);
  assert.deepEqual(f.text(8), ['Group', 'by session']);
  await f.press(8);
  assert.deepEqual(row(2), ['Web|1 agent|Done', 'Session 2|1 agent|Approval']);
  assert.deepEqual(f.text(8), ['Show all', 'Rex agents']);
  const { mac } = f.settings().profiles;
  assert.equal(mac.macGroupRexSessions, true);
  assert.equal(mac.macGroupHerdrSpaces, undefined);
  await f.press(1);
  assert.equal(f.text(0)[0], 'South');
  assert.deepEqual(f.text(5), ['Back', 'Session 2']);
  await f.press(5);
  await f.press(5);
  assert.deepEqual(f.text(5), ['Next agent']);
  await f.press(3);
  assert.equal(f.text(0)[0], 'Web', 'the choice is remembered');
  await f.press(5);
  await f.press(2);
  assert.equal(f.text(0)[0], 'Delta');
  assert.deepEqual(f.text(8), ['Group', 'by space']);
  await f.press(8);
  assert.deepEqual(row(2), ['Shop|1 agent|Idle', 'blog|1 agent|Asking']);
  // Both choices are made on the deck alone.
  await f.press(7);
  assert.deepEqual(f.text(7), ['Sort by', 'Space']);
  await f.press(7);
  assert.deepEqual(row(2), ['blog|1 agent|Asking', 'Shop|1 agent|Idle']);
  await f.press(0);
  assert.equal(f.text(0)[0], 'Echo');
  assert.deepEqual([rex.writes, herdr.writes, f.opened], [[], [], []]);
  await f.press(0);
  assert.deepEqual(herdr.writes, [['requestFocus', 'p1']]);
  // The Group key works inside a space too.
  await f.press(8);
  assert.deepEqual([0, 1].map((k) => f.text(k)[0]).sort(), ['Delta', 'Echo']);
  assert.equal(f.settings().profiles.mac.macGroupHerdrSpaces, false);
});

test('Time in Done uses the time that Rex reports', async () => {
  const rex = rexFixture(),
    f = await deck({ rex });
  Object.assign(rex.panes[1], { state: 'done' });
  const [a, b] = rex.panes;
  const at = (minutes) => new Date(Date.now() - minutes * 6e4).toISOString();
  a.statusAt = at(1);
  b.statusAt = at(5);
  await f.save({ ...showRex });
  await flush();
  const titles = () => [2, 3].map((k) => f.text(k)[0]);
  assert.deepEqual(titles(), ['North', 'South']);
  const orders = ['App', 'Status', 'Oldest', 'Youngest', 'Time in Done'];
  for (const order of orders) {
    assert.deepEqual(f.text(7), ['Sort by', order]);
    await f.press(7);
  }
  const names = [0, 1, 2, 3].map((k) => f.text(k)[0]);
  assert.deepEqual(names.slice(0, 2), ['South', 'North']);
});

test('A Rex reply stays Done while another session is in view, and copies stay few', async () => {
  const proof = rexPublisher();
  const { rex, f, poll } = await observedRex(proof, true, twoSessions);
  const before = rex.clipboard;
  // Rex does not report this switch, so only a copy can tell.
  rex.shown = 'b';
  for (let i = 0; i < 300; i++) {
    await poll(2000);
    assert.equal(f.text(2).at(-1), 'Done');
  }
  assert.deepEqual(dots(f), [3], 'the copy also corrects the dot');
  assert.equal(f.text(9)[2], 'Done');
  assert.equal(rex.clipboard - before, 7);
  // Coming back to Rex looks again.
  proof.bundle = 'another.app';
  await poll(2000);
  proof.bundle = 'com.superlogical.rex';
  rex.shown = 'a';
  await poll(2000);
  await poll(2000);
  assert.deepEqual(dots(f), [2]);
  assert.equal(f.text(2).at(-1), 'Idle');
});

test('A look at another app between two Rex copies cannot leave Done on for good', async () => {
  const proof = rexPublisher();
  const { f, poll } = await observedRex(proof, true, twoSessions);
  // Seen by the desktop reader alone, or by Rex's own checks as well.
  for (const bundle of ['com.superlogical.rex', 'another.app']) {
    f.h.tick(500);
    f.front = 'claude';
    proof.bundle = bundle;
    await f.h.controller('mac').refresh();
    if (bundle === 'another.app') await poll();
  }
  f.front = null;
  proof.bundle = 'com.superlogical.rex';
  await f.h.controller('mac').refresh();
  assert.equal(f.text(2).at(-1), 'Done');
  await poll(1000);
  await poll(2000);
  assert.equal(f.text(2).at(-1), 'Idle');
});

test('Confirming a finished Rex reply never makes another agent key arm again', async () => {
  for (const shown of ['Done', 'Idle']) {
    const { rex, f, poll } = await observedRex(
      rexPublisher(),
      true,
      twoSessions,
    );
    rex.panes[0].state = 'idle';
    for (let i = 0; i < 2; i++) await poll(2000);
    rex.panes[0].state = 'done';
    await poll(2000);
    if (shown === 'Idle') await poll(2000);
    assert.equal(f.text(2).at(-1), shown);
    await f.press(3, 0);
    assert.deepEqual(rex.writes, ['session.select', 'focus b', 'activate']);
  }
});

test('Rex copies stay limited over time when the status time keeps changing', async () => {
  const { rex, poll } = await observedRex(rexPublisher(), true, twoSessions);
  rex.shown = 'b';
  const before = rex.clipboard;
  for (let i = 0; i < 300; i++) {
    rex.statusAt = new Date(Date.now() + i).toISOString();
    await poll(2000);
  }
  assert.ok(rex.clipboard - before <= 12 + 600 / 20, String(rex.clipboard));
});

test('A press repeats what the last copy showed, which never counts as a new look', async () => {
  const { rex, f } = await observedRex(rexPublisher(), true, twoSessions);
  assert.deepEqual(dots(f), [2]);
  rex.shown = 'b';
  await f.press(5, 2500);
  assert.deepEqual(rex.writes, ['session.select', 'focus b', 'activate']);
  assert.equal(f.text(2).at(-1), 'Done');
});

test('Leaving Rex or its pane restarts the dwell of a finished reply', async () => {
  for (const leave of ['app', 'session']) {
    const proof = rexPublisher();
    const { rex, f, poll } = await observedRex(proof, true, twoSessions);
    if (leave === 'app') proof.bundle = 'another.app';
    else rex.shown = 'b';
    await poll(3000);
    assert.equal(f.text(2).at(-1), 'Done', leave);
    proof.bundle = 'com.superlogical.rex';
    rex.shown = 'a';
    await poll(4000);
    assert.deepEqual(dots(f), [2], leave);
    assert.equal(f.text(2).at(-1), 'Done', leave);
    await poll(2000);
    assert.equal(f.text(2).at(-1), 'Idle', leave);
  }
});

test('A press on a finished Rex agent clears it after the dwell, with two sessions', async () => {
  const { rex, f, poll } = await observedRex(rexPublisher(), true, twoSessions);
  rex.shown = 'b';
  await poll(2000);
  assert.deepEqual(dots(f), [3]);
  rex.onWrite = (command) => {
    if (command === 'focus a') rex.shown = 'a';
  };
  await f.press(2);
  assert.deepEqual(rex.writes, ['session.select', 'focus a', 'activate']);
  assert.equal(f.text(2).at(-1), 'Done');
  await poll(1200);
  assert.equal(f.text(2).at(-1), 'Done');
  await poll(2000);
  assert.deepEqual(dots(f), [2]);
  assert.equal(f.text(2).at(-1), 'Idle');
});

test('Attention opens a finished Rex agent, which then stops showing Done', async () => {
  for (const sessions of [['s/1'], twoSessions])
    for (const from of ['another.app', 'com.superlogical.rex'])
      for (const waited of [1, 300]) {
        const label = `${sessions} ${from} ${waited}`;
        const proof = rexPublisher();
        const { rex, f, poll } = await observedRex(proof, true, sessions);
        rex.panes[0].state = 'idle';
        rex.panes[1].state = 'working';
        await poll(2000);
        await poll(2000);
        proof.bundle = from;
        rex.panes[1].state = 'done';
        rex.statusAt = new Date(Date.now() + 1000).toISOString();
        for (let i = 0; i < waited; i++) await poll(2000);
        assert.equal(f.text(3).at(-1), 'Done', label);
        assert.deepEqual(
          f.text(9),
          ['Go to', 'South', 'Done', '1 total'],
          label,
        );
        rex.onWrite = (command) => {
          if (command === 'focus b') rex.shown = 'b';
          if (command === 'activate') proof.bundle = 'com.superlogical.rex';
        };
        await f.press(9);
        assert.deepEqual(
          rex.writes,
          ['session.select', 'focus b', 'activate'],
          label,
        );
        await poll(1200);
        await poll(2000);
        await poll(2000);
        assert.equal(f.text(3).at(-1), 'Idle', label);
        assert.deepEqual(dots(f), [3], label);
        assert.deepEqual(f.text(9), [], label);
      }
});

test('Done clears within three seconds of a press, whenever the Rex timer runs', async () => {
  for (const offset of [0, 700, 1500, 1900]) {
    const proof = rexPublisher();
    const { rex, f } = await observedRex(proof, true, twoSessions);
    const run = async (ms) => {
      for (const [work, interval] of f.timers) if (interval === ms) work();
      await flush();
    };
    rex.panes[0].state = 'idle';
    rex.panes[1].state = 'done';
    proof.bundle = 'another.app';
    f.h.tick(2000);
    await run(2000);
    assert.equal(f.text(3).at(-1), 'Done');
    rex.onWrite = (command) => {
      if (command === 'focus b') rex.shown = 'b';
    };
    const before = rex.clipboard;
    await f.press(9);
    let clearedAt;
    for (let ms = 50; ms <= 6000; ms += 50) {
      f.h.tick(50);
      if (ms === 300) proof.bundle = 'com.superlogical.rex';
      if (ms % 2000 === offset) await run(2000);
      if (ms % 250 === 0) await run(250);
      if (f.text(3).at(-1) === 'Idle') clearedAt ??= ms;
    }
    assert.ok(clearedAt >= 2300 && clearedAt <= 3000, `${offset} ${clearedAt}`);
    assert.ok(rex.clipboard - before <= 3, `${offset} ${rex.clipboard}`);
    const reads = rex.reads.length;
    for (let i = 0; i < 8; i++) {
      f.h.tick(240);
      await run(250);
    }
    assert.equal(rex.reads.length, reads, 'frames alone read nothing');
  }
});

test('A Rex copy that fails, or a front app that changes with it, proves nothing', async () => {
  for (const fault of ['copy', 'front']) {
    const proof = rexPublisher();
    const { rex, f, poll } = await observedRex(proof, true, twoSessions);
    const bridge = rex.bridges.at(-1);
    const visible = bridge.readVisible;
    bridge.readVisible = async (id) => {
      if (fault === 'copy') throw Error('Clipboard changed');
      proof.bundle = 'another.app';
      return visible(id);
    };
    for (let i = 0; i < 6; i++) {
      proof.bundle = 'com.superlogical.rex';
      await poll(2000);
      assert.equal(f.text(2).at(-1), 'Done', fault);
    }
  }
});

test('Mac Rex reading another tile cannot advance dwell on a cached finish', async () => {
  const { rex, f, poll } = await observedRex(rexPublisher());
  assert.deepEqual(dots(f), [2]);
  rex.reads.length = 0;
  await f.press(3, 2000);
  assert.deepEqual(rex.writes, ['session.select', 'focus b', 'activate']);
  assert.ok(!rex.reads.some((args) => args[5] === 'a'));
  assert.equal(f.text(2).at(-1), 'Done');
  await poll();
  assert.equal(f.text(2).at(-1), 'Idle');
});

for (const macTheme of ['band', 'quiet']) {
  test(`${macTheme}: Rex keys name the folder and Attention names the Rex agent`, async () => {
    const { rex, f } = await rexDeck();
    rex.process = ({ block }) => ({
      cwd: block === 'a' ? '/private/engine' : undefined,
    });
    await f.save({ macTheme });
    await flush();
    await f.settle();
    // Without a folder the key names the app, and never repeats the provider.
    assert.deepEqual(
      [f.text(2), f.text(3)],
      [
        ['North', 'engine', ...(macTheme === 'band' ? ['Rex'] : []), 'Done'],
        ['South', 'Rex', 'Approval'],
      ],
    );
    assert.doesNotMatch(f.svg(2) + f.svg(3), /private/);
    assert.deepEqual(f.text(9), ['Go to', 'South', 'Waiting', '2 total']);
    await f.press(9);
    assert.deepEqual(
      rex.writes.filter((x) => x.startsWith('focus')),
      ['focus b'],
    );
  });

  test(`${macTheme}: a Rex press refuses when the folder on the key has changed`, async () => {
    const { rex, f } = await rexDeck();
    await f.save({ macTheme });
    await flush();
    f.h.tick(400);
    f.emit('keyDown', 2);
    rex.process = () => ({ cwd: '/other' });
    await f.h.controller('mac').keyUp('mac:0,2');
    assert.deepEqual(rex.writes, []);
  });
}
/** The Mac profile with the microphone key allowed and Claude in front. */
async function microphone(options) {
  const f = await deck({ microphone: true, ...options });
  f.front = 'claude';
  await f.save({ ...both, macDictation: true });
  await f.settle();
  return f;
}
const MIC = 12;
const START = 'start claude 1 D command 1800000000000';

test('the microphone key is off until it is turned on in the panel', async () => {
  const f = await deck({ microphone: true });
  f.front = 'claude';
  await f.save(both);
  assert.equal(f.row()[2], 'Allow access');
  await f.press(MIC);
  assert.equal(f.row()[2], 'See key setup');
  assert.equal(f.helper, undefined, 'the helper was not opened');
  let status = f.panel({});
  assert.equal(status.preferences.macDictation, false);
  assert.deepEqual(status.dictation.claude, { shortcut: 'set' });
  await f.save({ macDictation: true });
  f.h.tick(1300);
  await f.settle();
  assert.equal(f.row()[2], 'Dictate');
  f.helper.phase('claude', 'noAccess');
  assert.equal(f.row()[2], 'Allow access');
  status = f.panel({ kind: 'dictationSettings' });
  assert.equal(status.dictation.claude.allowed, false);
  f.panel({ kind: 'dictationHelper' });
  assert.deepEqual(f.opened, ['settings', 'helper']);
});

test('a tap listens until the next tap, and a hold until it is let go', async () => {
  const f = await microphone();
  await f.press(MIC);
  assert.deepEqual(f.commands, [START]);
  assert.equal(f.row()[2], 'Starting');
  f.helper.phase('claude', 'listening');
  assert.equal(f.row()[2], 'Listening');
  await f.press(MIC, 1);
  assert.deepEqual(f.commands.splice(0), [START, 'retry claude']);
  f.helper.phase('claude', 'stopping');
  assert.equal(f.row()[2], 'Finishing');
  f.helper.phase('claude', 'ready');

  const letGo = await f.hold(MIC);
  assert.deepEqual(f.commands, [START]);
  f.helper.phase('claude', 'listening');
  await letGo(450);
  assert.equal(f.commands.at(-1), 'stop claude');
});

test('a press that is stale, too early or let go before it began starts nothing', async () => {
  const f = await microphone();
  f.helper.phase('claude', 'micInUse');
  f.helper.phase('claude', 'ready');
  await f.press(MIC, 100);
  assert.deepEqual(f.commands, [], 'the key had only just changed');
  f.h.tick(1300);
  // The hold ends while the press still waits for its reading.
  f.h.tick(400);
  const c = f.h.controller('mac');
  c.keyDown('mac:2,2');
  f.h.tick(500);
  await c.keyUp('mac:2,2');
  assert.deepEqual(f.commands, []);
  // The user leaves the app after the key was drawn.
  f.h.tick(1300);
  f.front = null;
  await f.press(MIC);
  assert.deepEqual(f.commands, []);
});

test('the microphone key is dim behind another app and blank on a request', async () => {
  const f = await microphone();
  f.front = null;
  await f.settle();
  assert.equal(f.row()[2], 'Chat not ready');
  f.front = 'claude';
  await f.allow();
  await f.save({ macDictation: true });
  await f.settle();
  assert.equal(f.row()[2], 'Dictate');
  f.hook('SessionStart');
  f.hook('PermissionRequest');
  await f.settle();
  assert.deepEqual(f.row().slice(0, 3), ['Approve', 'Deny', '']);
});

test('a key that listens can always be stopped, even during a request', async () => {
  const f = await microphone();
  await f.allow();
  await f.save({ macDictation: true });
  await f.press(MIC);
  f.helper.phase('claude', 'listening');
  f.hook('SessionStart');
  f.hook('PermissionRequest');
  await f.settle();
  assert.equal(f.row()[2], 'Listening');
  // At once: neither the arming delay nor another press holds it up.
  await f.press(MIC, 0);
  assert.equal(f.commands.at(-1), 'retry claude');
});

test('the app list leaves row 3 blank, except to stop a key that listens', async () => {
  const f = await microphone();
  assert.equal(f.row()[2], 'Dictate');
  await f.press(8);
  assert.deepEqual(f.text(8), ['Show all', 'agents']);
  assert.deepEqual(f.row(), ['', '', '', '', '']);
  await f.press(MIC);
  assert.deepEqual(f.commands, []);
  await f.press(0);
  assert.equal(f.row()[2], 'Dictate', 'the row lists chats again');
  await f.press(MIC);
  f.helper.phase('claude', 'listening');
  await f.press(5);
  assert.deepEqual(f.row(), ['', '', 'Listening', '', '']);
  await f.press(MIC, 0);
  assert.equal(f.commands.at(-1), 'retry claude');
});

test('stopping dictation marks the key only while it is down', async () => {
  const f = await microphone();
  await f.press(MIC);
  f.helper.phase('claude', 'listening');
  f.h.tick(400);
  const c = f.h.controller('mac');
  c.keyDown('mac:2,2');
  assert.equal(f.commands.at(-1), 'retry claude');
  assert.match(f.svg(MIC), /press-in/);
  await c.keyUp('mac:2,2');
  assert.doesNotMatch(f.svg(MIC), /press-in/);
});

test('opening another chat, losing the key or leaving the profile stops it', async () => {
  for (const act of [
    (f) => f.press(1),
    async (f) => {
      f.shown.claude = 'local_b';
      await f.settle();
    },
    (f) => f.leave(MIC),
    (f) => {
      for (let k = 0; k < 15; k++) f.leave(k);
    },
    (f) => f.save({ macDictation: false }),
  ]) {
    const f = await microphone();
    let closed = 0;
    const { closed: ended } = f.helper;
    f.helper.closed = () => {
      closed++;
      ended();
    };
    await f.press(MIC);
    f.helper.phase('claude', 'listening');
    await act(f);
    assert.ok(closed || f.commands.includes('stop claude'), String(act));
  }
});

test('the key needs the chat with the dot, unless ChatGPT does not name one', async () => {
  const f = await microphone();
  f.shown.claude = null;
  await f.settle();
  assert.equal(f.row()[2], 'Chat not ready');
  f.front = 'codex';
  await f.settle();
  assert.equal(f.row()[2], 'Dictate');
  f.shown.codex = null;
  await f.settle();
  assert.equal(f.row()[2], 'Chat not ready', 'a chat without a key is open');
  f.shown.codex = undefined;
  await f.settle();
  assert.equal(f.row()[2], 'Dictate');
});

test('a second press or a lost key cancels a start that still waits', async () => {
  for (const cancel of [
    (c) => {
      void c.keyUp('mac:2,2');
      c.keyDown('mac:2,2');
    },
    (c) => c.detach('mac:2,2'),
  ]) {
    const f = await microphone();
    f.h.tick(400);
    const c = f.h.controller('mac');
    c.keyDown('mac:2,2');
    cancel(c);
    await f.settle();
    await c.keyUp('mac:2,2');
    assert.deepEqual(f.commands, [], String(cancel));
  }
});

test('a start uses its permit, and a refused permit starts nothing', async (t) => {
  const { GuardPipeline } = require('../../src/guards/pipeline');
  const { consume } = GuardPipeline.prototype;
  const uses = t.mock.method(GuardPipeline.prototype, 'consume', consume);
  const f = await microphone();
  await f.press(MIC);
  assert.deepEqual(f.commands.splice(0), [START]);
  assert.equal(uses.mock.callCount(), 1);
  assert.equal(uses.mock.calls[0].arguments[3].method, 'dictate');
  f.helper.phase('claude', 'ready');
  uses.mock.mockImplementation(() => {
    throw Error('permit expired');
  });
  await f.press(MIC);
  assert.deepEqual(f.commands, []);
});

test('an agent in a terminal app gets no microphone key', async () => {
  const f = await deck({ herdr: terminalFixture(), microphone: true });
  await f.save({ ...showHerdr, macDictation: true });
  await f.settle();
  assert.deepEqual(dots(f), [2]);
  assert.deepEqual(f.row(), ['', '', '', '', '']);
});

test('the helper closes with the last key, and a chat opens only after the stop', async () => {
  const f = await microphone();
  let closed = 0;
  const { closed: ended } = f.helper;
  f.helper.closed = () => {
    closed++;
    ended();
  };
  await f.press(MIC);
  f.helper.phase('claude', 'listening');
  f.stuck = true; // The app never says that it shows the other chat.
  await f.press(1);
  assert.equal(f.commands.at(-1), 'stop claude');
  for (let k = 0; k < 14; k++) f.leave(k);
  assert.equal(closed, 0);
  f.leave(14);
  assert.equal(closed, 1);
});

test('the last check comes just before the start', async () => {
  const f = await microphone();
  const { start } = MacDictation.prototype;
  f.source.dictation.start = function (provider, chat, talk, beforeWrite) {
    f.h.tick(2001); // The press goes stale on the way.
    return start.call(this, provider, chat, talk, beforeWrite);
  };
  await f.press(MIC);
  assert.deepEqual(f.commands, []);
});

const controlsOn = {
  ...showRex,
  macRexVisiblePane: true,
  macRexControls: true,
  macRexClaudeControls: true,
  macRexAnswers: true,
};
const providers = ['codex', 'claude'];
const blankRow = ['', '', '', '', ''];
const workingRow = ['', 'Queue Typed in Rex', '', '', 'Interrupt'];
const chords = { codex: ['tab', 'escape'], claude: ['ctrl+x enter', 'escape'] };

async function rexRow(
  provider = 'codex',
  {
    state = 'working',
    preferences,
    binding = { chatId: 'one', runId: 'turn' },
    metadataFactory,
    team,
    attached = ['s/1'],
    screen,
  } = {},
) {
  const r = rexFixture();
  r.screen = screen;
  Object.assign(r.panes[0], {
    state: ['permission', 'question'].includes(state) ? 'blocked' : state,
    name: provider,
  });
  r.kind = state === 'question' ? 'question' : 'permission';
  r.attached = attached;
  const proof = rexPublisher(team);
  r.front = async () => !r.away && proof.front();
  r.counts = { metadata: 0, process: 0, hooks: 0 };
  r.processStamp = 'start';
  r.binding = binding;
  if (binding.backgroundOnly) binding.activityStatusAt = r.statusAt;
  r.metadataFactory =
    metadataFactory ??
    (() => ({
      async refresh(agents) {
        r.counts.metadata++;
        await r.delay;
        for (const a of agents)
          if (a.app === 'codex') Object.assign(a, r.binding);
        return agents;
      },
    }));
  r.prepare = (b) => {
    b.inspectKeyboardProcess = async (pid) => {
      r.counts.process++;
      return { pid, codex: true, startedAt: r.processStamp, image: 'fixture' };
    };
    b.inspectClaudeKeyboard = async () => {
      r.counts.process++;
      return r.processStamp;
    };
    b.inspectClaudeWait = async ({ pid }) => {
      r.counts.process++;
      if (!r.since) throw Error('Check Claude CLI');
      const start = r.processStamp;
      return { pid, start, session: uuid(1), since: r.since };
    };
    b.claude.enrich = async (a) => {
      r.counts.hooks++;
      return {
        ...a,
        nativeVerified: !!r.binding.chatId,
        claudeControlsEnabled: true,
        ...(r.binding.chatId && { nativeIdentity: 'native', statusAt: 'hook' }),
        ...r.binding,
      };
    };
    b.codexIdentity = async () => r.binding.chatId;
    b.claude.readComposer = b.readComposer = async () => ({
      chatId: r.binding.chatId,
      hash: 'one',
      cursor: { row: 1, column: 3 },
    });
    b.claude.view = async () => ({
      text: '────────────\n❯\n────────────\nesc to interrupt',
    });
    b.verifyRunning = async () => {};
  };
  const f = await deck({ rex: r });
  await f.save({ ...controlsOn, ...preferences });
  await flush();
  return { r, f, bridge: r.bridges.at(-1) };
}

function trackPermits(t) {
  const { GuardPipeline } = require('../../src/guards/pipeline');
  const consume = GuardPipeline.prototype.consume;
  const grants = [];
  t.mock.method(GuardPipeline.prototype, 'consume', function (...args) {
    consume.apply(this, args);
    grants.push({
      target: args[1],
      input: args[3],
      permit: args[0],
      replay: () => consume.apply(this, args),
    });
  });
  return grants;
}

const request = (name) =>
  fs.readFileSync(
    path.join(__dirname, '../fixtures/requests', name + '.txt'),
    'utf8',
  );
/** Taken once, before any test allows more. */
const shippedAnswers = Object.fromEntries(
  Object.entries(require('../../src/app/mac-rex-answers').provenAnswers).map(
    ([app, answers]) => [app, [...answers]],
  ),
);
const choice = (options, fields) => ({
  tool_name: 'AskUserQuestion',
  tool_input: {
    questions: [
      {
        question: 'Which colour?',
        header: 'Colour',
        multiSelect: false,
        options: options.map((label) => ({ label, description: 'A colour' })),
        ...fields,
      },
    ],
  },
});
const bash = (command) => ({
  tool_name: 'Bash',
  tool_input: { command, description: 'Create a file' },
});
/** What Claude's permission hook says for each request. */
const claudeEvents = {
  command: bash('touch made-1'),
  'command-long': bash('touch made-1\n'.repeat(60)),
  plan: { tool_name: 'ExitPlanMode', tool_input: { plan: 'A plan' } },
  question: choice(['Red', 'Blue', 'Green']),
  'question-multi': choice(['Red', 'Blue'], { multiSelect: true }),
};
const ASKED = 1_000_000;
/** One event of Claude's hook in the Rex pane, as the socket passes it on. */
function claudeHook(f, name, fields = {}, options = {}) {
  const event = {
    provider: 'claude',
    name,
    session: options.session ?? uuid(1),
    terminal: { at: options.at ?? ASKED, helper: !!options.helper },
    raw: Buffer.from(
      JSON.stringify({
        session_id: uuid(1),
        hook_event_name: name,
        ...fields,
      }),
    ),
  };
  if (!f.ports?.wants(event)) return undefined;
  const ended = new AbortController();
  f.ports.request({
    ...event,
    sender: { worker: { pid: options.pid ?? 11, start: 'start' } },
    ended: ended.signal,
    answer: async (output) => {
      if (ended.signal.aborted) return 'ended';
      ended.abort();
      if (!output) return 'passed';
      const { decision } = output.hookSpecificOutput;
      const { behavior, interrupt, updatedInput } = decision;
      f.said.push(
        updatedInput
          ? Object.values(updatedInput.answers).join()
          : behavior + (interrupt ? ' and stop' : ''),
      );
      f.onAnswer?.();
      return f.printed ?? 'printed';
    },
  });
  return ended;
}
/** A waiting Rex agent, with every answer allowed as in the live trial. Codex
 * shows its request on screen, and Claude's hook brings it. */
async function rexRequest(t, name, options) {
  const [provider, kind] = name.split('/');
  const { provenAnswers } = require('../../src/app/mac-rex-answers');
  const { rexAnswers } = require('../../src/domain/chat-replies');
  const claude = provider === 'claude';
  const app = claude ? 'claude-code' : 'codex';
  const only = (answers) => {
    provenAnswers[app].clear();
    for (const answer of answers) provenAnswers[app].add(answer);
  };
  only(options?.proven ?? rexAnswers);
  t.after(() => only(shippedAnswers[app]));
  const { statusAt, ...rest } = options ?? {};
  const made = await rexRow(provider, {
    state: kind.startsWith('question') ? 'question' : 'permission',
    screen: claude ? undefined : request(name),
    ...rest,
  });
  const { r, f } = made;
  if (statusAt) r.statusAt = statusAt;
  if (claude) {
    r.size = { rows: 60, columns: 120 };
    r.since = ASKED - 50;
    made.hook = claudeHook(f, 'PermissionRequest', claudeEvents[kind], {
      pid: r.panes[0].pid,
    });
    await flush();
  }
  // What the agent was told: a key in its terminal, or its hook's answer.
  made.told = () => (claude ? f.said : r.writes);
  return made;
}
const poll = async (f) => {
  for (const [work, interval] of f.timers) if (interval === 2000) work();
  await flush();
};
const approvalRow = ['Approve', '', '', '', 'Deny and stop'];
const rowFor = {
  codex: approvalRow,
  claude: ['Approve', 'Deny', '', '', 'Deny and stop'],
};
const approves = { codex: 'y', claude: 'allow' };
const questionRow = ['Option 1', 'Option 2', 'Option 3', '', ''];

test('Mac Rex shows only the answers that a live trial has proven', async (t) => {
  const { provenAnswers } = require('../../src/app/mac-rex-answers');
  assert.deepEqual(
    [...provenAnswers.codex],
    ['approve', 'denyAndStop'],
    'Add an answer only with its record in docs/validation.',
  );
  assert.deepEqual(
    [...provenAnswers['claude-code']],
    [...require('../../src/domain/chat-replies').rexAnswers],
  );
  for (const name of ['codex/question', 'codex/edits']) {
    const { r, f } = await rexRow('codex', {
      state: name.endsWith('question') ? 'question' : 'permission',
      screen: request(name),
    });
    assert.deepEqual(f.row(), blankRow, name);
    for (let k = 10; k < 15; k++) await f.press(k);
    assert.deepEqual(r.writes, []);
  }
  // Without an answer to offer, Claude's hook is not held for a moment, and
  // nothing listens for it.
  const { r, f, hook } = await rexRequest(t, 'claude/command', { proven: [] });
  assert.equal(hook, undefined);
  assert.equal(f.terminal.enabled, false);
  assert.equal(f.ports, undefined);
  const event = { name: 'PermissionRequest', session: uuid(1) };
  assert.equal(
    f.terminal.wants({ ...event, terminal: { at: 1, helper: false } }),
    false,
  );
  assert.deepEqual(f.row(), blankRow);
  assert.ok(r.reads.every((args) => !['format', 'size'].includes(args[6])));
  for (const [key, chord] of [
    [10, 'y'],
    [14, 'escape'],
  ]) {
    const { r, f } = await rexRow('codex', {
      state: 'permission',
      screen: request('codex/command'),
    });
    assert.deepEqual(f.row(), approvalRow);
    await f.press(key);
    assert.deepEqual(r.writes, [chord]);
  }
});

test('Mac Rex answers the request on screen once', async (t) => {
  const grants = trackPermits(t);
  for (const [name, row, key, answer, method] of [
    ['claude/command', rowFor.claude, 10, 'allow', 'approve'],
    ['claude/command', rowFor.claude, 11, 'deny', 'deny'],
    ['claude/command', rowFor.claude, 14, 'deny and stop', 'denyAndStop'],
    ['claude/question', questionRow, 11, 'Blue', 'option2'],
    ['codex/command', approvalRow, 10, 'y', 'approve'],
    ['codex/command', approvalRow, 14, 'escape', 'denyAndStop'],
    ['codex/question', questionRow, 12, '3', 'option3'],
  ]) {
    const { r, f, told } = await rexRequest(t, name);
    const claude = name.startsWith('claude');
    assert.deepEqual(f.row(), row, name);
    grants.length = 0;
    await f.press(key);
    assert.deepEqual(told(), [answer]);
    // Nothing is typed for Claude, so it needs only the deck's own permit.
    assert.deepEqual(
      r.commands,
      claude ? [] : [['send-key', '-s', 's/1', '-b', 'a', answer]],
    );
    assert.equal(grants.length, claude ? 1 : 2);
    assert.equal(
      grants.find((g) => g.target.stableId === 'rex').input.method,
      method,
    );
    for (const grant of grants) assert.throws(grant.replay, /expired/);
    // The other positions do nothing, and the row stays blank for a moment, so
    // that a second press cannot reach the next request, Queue or Interrupt.
    assert.deepEqual(f.row(), blankRow, name);
    r.panes[0].state = 'working';
    await poll(f);
    assert.deepEqual(f.row(), blankRow, name);
    for (let k = 10; k < 15; k++) await f.press(k, 200);
    f.h.tick(600);
    await poll(f);
    assert.deepEqual(f.row(), workingRow, name);
    assert.equal(told().length, 1);
    assert.equal(r.commands.length, claude ? 0 : 1);
  }
});

test('Mac Rex shows only proven answers that the request itself offers', async (t) => {
  const { f } = await rexRequest(t, 'claude/command', { proven: ['approve'] });
  assert.deepEqual(f.row(), ['Approve', '', '', '', '']);
  await f.press(14);
  assert.deepEqual(f.said, []);
  const codex = await rexRequest(t, 'codex/command', {
    screen: request('codex/command').replace(
      /2\. Yes, and don't.*$/m,
      '2. No, continue without running it (d)',
    ),
  });
  assert.deepEqual(codex.f.row(), ['Approve', 'Deny', '', '', 'Deny and stop']);
  await codex.f.press(11);
  assert.deepEqual(codex.r.writes, ['d']);
  for (const name of [
    'claude/command-long',
    'claude/plan',
    'claude/question-multi',
    'codex/command-long',
    'codex/question-notes',
  ]) {
    const { f, told } = await rexRequest(t, name);
    assert.deepEqual(f.row(), blankRow, name);
    for (let k = 10; k < 15; k++) await f.press(k);
    assert.deepEqual(told(), [], name);
  }
});

test('Mac Rex answers need consent, Rex in front and the exact pane', async (t) => {
  for (const name of ['claude/command', 'codex/command'])
    for (const options of [
      ...[
        'macRexAnswers',
        'macRexControls',
        'macRexVisiblePane',
        'macShowRexAgents',
      ].map((key) => ({ preferences: { [key]: false } })),
      ...(name.startsWith('claude')
        ? [{ preferences: { macRexClaudeControls: false } }]
        : []),
      { team: 'OTHERTEAM1' },
      { attached: [] },
    ]) {
      const { r, f, hook, told } = await rexRequest(t, name, options);
      assert.deepEqual(f.row(), blankRow, name + JSON.stringify(options));
      await f.press(10);
      assert.deepEqual(told(), []);
      if (!options.preferences) continue;
      assert.equal(hook, undefined);
      assert.ok(r.reads.every((args) => args[6] !== 'format'));
    }
});

test('withdrawn consent gives the held Claude request back', async (t) => {
  for (const change of [
    (f) => f.save({ macRexAnswers: false }),
    (f) => f.save({ macRexControls: false }),
    (f) => f.save({ macRexClaudeControls: false }),
    async (f) => {
      f.hooksOn = false;
      await f.settle();
    },
  ]) {
    const { f, hook } = await rexRequest(t, 'claude/command');
    assert.deepEqual(f.row(), rowFor.claude);
    await change(f);
    await poll(f);
    assert.equal(hook.signal.aborted, true);
    assert.deepEqual(f.row(), blankRow);
    assert.deepEqual(f.said, []);
  }
});

test('Mac Rex drops an answer when anything about the request has changed', async (t) => {
  const common = {
    ...rexChanges,
    working: (r) => (r.panes[0].state = 'working'),
    kind: (r) => (r.kind = 'form'),
  };
  // These belong to a chat record, which an answer does not use.
  for (const name of ['turn', 'chat', 'identity', 'approve', 'asking'])
    delete common[name];
  const { status, ...shared } = common;
  const changes = {
    codex: {
      ...shared,
      status,
      screen: (r) => (r.screen = r.screen.replaceAll('made-', 'other-made-')),
      answered: (r) => (r.screen = '❯ \n'),
    },
    // Claude's own record names its request, so Rex may repeat a status.
    claude: {
      ...shared,
      answered: (r) => (r.since = undefined),
      next: (r) => (r.since += 5000),
      ended: (r, f, hook) => hook.abort(),
      another: (r, f) =>
        claudeHook(f, 'PermissionRequest', claudeEvents.command, {
          pid: r.panes[0].pid,
        }),
      stopped: (r, f) => claudeHook(f, 'Stop'),
      helper: (r, f) =>
        claudeHook(f, 'PermissionRequest', claudeEvents.command, {
          helper: true,
        }),
      small: (r) => (r.size = { rows: 20, columns: 120 }),
      unsized: (r) => (r.size = { rows: 60, cols: 120 }),
    },
  };
  // The last look is at the request alone, just before the answer.
  const last = ['screen', 'answered', 'ended', 'another', 'stopped', 'helper'];
  for (const provider of providers)
    for (const [name, change] of Object.entries(changes[provider]))
      for (const when of ['press', 'focus', 'last']) {
        if (when === 'last' && !last.includes(name)) continue;
        // The hook answers its own request only, so nothing is read again.
        if (when === 'last' && provider === 'claude' && name === 'answered')
          continue;
        const { r, f, bridge, hook, told } = await rexRequest(
          t,
          provider + '/command',
          provider === 'codex' && {
            screen: request('codex/command').replaceAll(
              /touch \S+/g,
              'touch made-1',
            ),
          },
        );
        assert.deepEqual(f.row(), rowFor[provider]);
        if (when === 'press') {
          const press = f.press(10);
          change(r, f, hook);
          await press;
        } else {
          const { focused } = bridge;
          bridge.focused = async function (...args) {
            if (when === 'focus') change(r, f, hook);
            const agent = await focused.apply(this, args);
            if (when === 'last') change(r, f, hook);
            return agent;
          };
          await f.press(10);
        }
        assert.deepEqual(told(), [], [provider, name, when].join());
        assert.deepEqual(r.writes, []);
      }
});

test('Mac Rex answers although another Claude asks during the press', async (t) => {
  const { r, f, bridge, told } = await rexRequest(t, 'claude/command');
  const other = { pid: 77, session: uuid(2) };
  const { inspectClaudeWait } = bridge;
  const asked = [];
  // It asks at every look at the request, also the last one before the answer.
  bridge.inspectClaudeWait = async function (...args) {
    f.requests.follow([r.panes[0].pid, other.pid]);
    asked.push(claudeHook(f, 'PermissionRequest', claudeEvents.command, other));
    return inspectClaudeWait.apply(this, args);
  };
  await f.press(10);
  assert.ok(asked.length > 1 && !asked.at(-1).signal.aborted);
  assert.deepEqual(told(), ['allow']);
});

test('Mac Rex refuses an answer that is early, repeated, stale or withdrawn at the write', async (t) => {
  for (const name of ['claude/command', 'codex/command']) {
    const [provider] = name.split('/');
    const answer = approves[provider];
    const early = await rexRequest(t, name);
    await early.f.press(10, 349);
    assert.deepEqual(early.told(), []);
    const twice = await rexRequest(t, name);
    await Promise.all([twice.f.press(10, 350), twice.f.press(10, 0)]);
    await flush();
    assert.deepEqual(twice.told(), [answer]);
    const lost = await rexRequest(t, name);
    lost.f.printed = 'unknown';
    lost.r.onWrite = () => {
      throw Error('Lost reply');
    };
    await lost.f.press(10);
    assert.deepEqual(lost.told(), [answer]);
    assert.deepEqual(lost.f.text(10), ['Check', 'Rex']);
    for (const change of [
      'macRexAnswers',
      'macRexControls',
      'stale',
      'generation',
      'hidden',
      ...(provider === 'codex' ? ['capability'] : []),
    ]) {
      const { f, bridge, told } = await rexRequest(t, name);
      let reached = false;
      const withdraw = () => {
        reached = true;
        if (change.startsWith('mac'))
          f.panel({ kind: 'preferences', preferences: { [change]: false } });
        if (change === 'stale') f.h.tick(2001);
        if (change === 'generation') bridge.delivery.backend.generation++;
        if (change === 'hidden') f.emit('willDisappear', 10);
        if (change === 'capability')
          bridge.delivery.backend.capabilities.delete('sendKeys');
      };
      const { focused, run } = bridge;
      if (provider === 'claude')
        bridge.focused = async function (...args) {
          const agent = await focused.apply(this, args);
          withdraw();
          return agent;
        };
      else
        bridge.run = (args, ...rest) => {
          if (args[0] === 'send-key') withdraw();
          return run(args, ...rest);
        };
      await f.press(10);
      assert.ok(reached, change);
      assert.deepEqual(told(), [], name + change);
    }
  }
});

test('Mac Rex lets an answer send only the key that its request names', async (t) => {
  for (const keys of [
    ...['p', 'a', 'enter', 'escape', '1'].map((key) => [key]),
    ['y', 'y'],
  ]) {
    const { r, f, bridge } = await rexRequest(t, 'codex/command');
    const { run } = bridge;
    bridge.run = (args, ...rest) =>
      run(
        args[0] === 'send-key' ? [...args.slice(0, 5), ...keys] : args,
        ...rest,
      );
    await f.press(10);
    assert.deepEqual(r.writes, [], keys.join());
  }
  // One press never sends its key twice.
  const { r, f, bridge } = await rexRequest(t, 'codex/command');
  const { run } = bridge;
  bridge.run = async (args, ...rest) => {
    const answer = await run(args, ...rest);
    return args[0] === 'send-key' ? run(args, ...rest) : answer;
  };
  await f.press(10);
  assert.deepEqual(r.writes, ['y']);
  // Nothing at all is typed while Claude is answered.
  for (const key of ['1', 'enter', 'escape']) {
    const claude = await rexRequest(t, 'claude/command');
    const { focused } = claude.bridge;
    claude.bridge.focused = async function (...args) {
      const agent = await focused.apply(this, args);
      await assert.rejects(
        claude.bridge.run(
          ['send-key', '-s', agent.session, '-b', agent.block, key],
          undefined,
          agent,
        ),
      );
      return agent;
    };
    await claude.f.press(10);
    assert.deepEqual(claude.r.writes, [], key);
  }
});

test('Mac Rex keeps an answer key while a background read of the request is running', async (t) => {
  for (const provider of providers) {
    const { r, f, bridge, told } = await rexRequest(t, provider + '/command');
    const gate = Promise.withResolvers();
    const started = Promise.withResolvers();
    // Only the first read is held: the one that the timer starts.
    const hold = () => {
      r.onScreen = undefined;
      started.resolve();
      return gate.promise;
    };
    r.onScreen = hold;
    const { inspectClaudeWait } = bridge;
    bridge.inspectClaudeWait = async (agent) => {
      await r.onScreen?.();
      return inspectClaudeWait(agent);
    };
    void poll(f);
    await started.promise;
    // The held read ends while the press is still making its own checks.
    const { displayedAgent } = bridge;
    bridge.displayedAgent = async function (...args) {
      gate.resolve();
      await flush();
      return displayedAgent.apply(this, args);
    };
    await f.press(10);
    assert.deepEqual(told(), [approves[provider]], provider);
  }
});

test('Mac Rex shows no key answer without the capability or the Codex consent', async (t) => {
  for (const change of [
    (b) => b.delivery.backend.capabilities.delete('sendKeys'),
    (b) => (b.config.controlVerified = {}),
  ]) {
    const { r, f, bridge } = await rexRequest(t, 'codex/command');
    assert.deepEqual(f.row(), approvalRow);
    change(bridge);
    await poll(f);
    assert.deepEqual(f.row(), blankRow);
    await f.press(10);
    assert.deepEqual(r.writes, []);
  }
});

test('a Claude request shows its keys however the hook and Rex take turns', async (t) => {
  // The hook comes first, before Claude's record says that it waits.
  const { r, f } = await rexRequest(t, 'claude/plan');
  assert.deepEqual(f.row(), blankRow);
  r.since = undefined;
  const ask = (at) =>
    claudeHook(f, 'PermissionRequest', claudeEvents.command, {
      pid: r.panes[0].pid,
      at,
    });
  ask(ASKED + 9000);
  await poll(f);
  assert.deepEqual(f.row(), blankRow);
  r.since = ASKED + 9010;
  await poll(f);
  assert.deepEqual(f.row(), rowFor.claude);
  // Answered in Rex, which does not end the hook. The next request has its own.
  r.since = ASKED + 15_000;
  await poll(f);
  assert.deepEqual(f.row(), blankRow);
  ask(ASKED + 15_040);
  await flush();
  assert.deepEqual(f.row(), rowFor.claude);
  await f.press(10);
  assert.deepEqual(f.said, ['allow']);
});

test('Mac Rex shows only the two Working keys. Each blank or dimmed key is inert', async (t) => {
  const grants = trackPermits(t);
  for (const provider of providers) {
    for (const state of [
      'idle',
      'done',
      'error',
      'working',
      'permission',
      'question',
      'unknown',
      'background',
      'disabled',
    ]) {
      const background = state === 'background';
      const disabled = state === 'disabled';
      const { r, f } = await rexRow(provider, {
        state: background || disabled ? 'working' : state,
        ...(background && {
          binding: {
            chatId: 'one',
            runId: null,
            backgroundOnly: true,
            backgroundIds: ['t'],
            backgroundTurnId: 'turn',
          },
        }),
        ...(disabled && { preferences: { macRexClaudeControls: false } }),
      });
      const working = state === 'working' || (disabled && provider === 'codex');
      const row = working
        ? workingRow
        : disabled
          ? ['', 'Queue Enable Claude', '', '', 'Interrupt Enable Claude']
          : blankRow;
      assert.deepEqual(f.row(), row, provider + state);
      const asks = ['permission', 'question'].includes(state);
      if (!working && !asks) assert.equal(r.counts.process, 0);
      if (!working && !background)
        assert.deepEqual(
          { ...r.counts, process: 0 },
          { metadata: 0, process: 0, hooks: 0 },
        );
      const before = r.reads.length;
      for (let k = 10; k < 15; k++)
        if (!working || !row[k - 10]) await f.press(k);
      assert.equal(r.reads.length, before);
      assert.deepEqual(r.writes, []);
      assert.deepEqual(grants, []);
    }
  }
});

test('Mac Rex consumes separate single-use permits and bounds runner reads per press', async (t) => {
  const grants = trackPermits(t);
  for (const provider of providers) {
    for (const [index, key] of [11, 14].entries()) {
      const { r, f, bridge } = await rexRow(provider, {
        preferences: { macRexClaudeControls: provider === 'claude' },
      });
      assert.equal(bridge.config.daemonControls.enabled, false);
      assert.deepEqual(f.text(11), ['Queue', 'Typed in Rex']);
      assert.deepEqual(f.text(14), ['Interrupt']);
      grants.length = r.reads.length = 0;
      let before, consumed;
      r.onWrite = () => {
        consumed = grants.length;
        before = r.reads.length;
      };
      await f.press(key);
      await flush();
      const chord = chords[provider][index];
      assert.deepEqual(r.commands, [
        ['send-key', '-s', 's/1', '-b', 'a', ...chord.split(' ')],
      ]);
      assert.deepEqual(r.writes, [chord]);
      assert.equal(consumed, 2);
      assert.equal(grants.length, 2);
      assert.notEqual(grants[0].permit, grants[1].permit);
      assert.equal(
        grants.find((g) => g.target.stableId === 'rex').input.method,
        index ? 'interrupt' : 'queue',
      );
      assert.equal(
        grants.find((g) => g.target.block === 'a').input.kind,
        'keys',
      );
      for (const grant of grants) assert.throws(grant.replay, /expired/);
      // One session with two panes. The fixture supplies provider and composer facts.
      // The source recheck and the final focus each copy the visible pane.
      assert.equal(r.clipboard, 2);
      assert.equal(before, 8 + 9);
      assert.ok(r.reads.length - before <= 11);
      assert.deepEqual(f.row(), workingRow);
    }
  }
});

test('Mac Rex requires its own consent, an attached session and verified foreground', async () => {
  for (const provider of providers) {
    for (const options of [
      ...['macRexControls', 'macRexVisiblePane', 'macShowRexAgents'].map(
        (name) => ({ preferences: { [name]: false } }),
      ),
      { team: 'OTHERTEAM1' },
      { attached: ['s/1', 's/2'], team: 'OTHERTEAM1' },
      { attached: [] },
      { attached: null },
    ]) {
      const { r, f } = await rexRow(provider, options);
      const saved = f.settings();
      Object.assign(saved.profiles.rex, {
        allowClipboardFocus: true,
        claudeEnabled: true,
      });
      f.emit('didReceiveGlobalSettings', 0, { settings: saved });
      await f.settle();
      await flush();
      assert.deepEqual(f.row(), blankRow);
      assert.deepEqual(r.counts, { metadata: 0, process: 0, hooks: 0 });
      if (options.preferences?.macShowRexAgents === false)
        assert.deepEqual(r.reads, []);
      for (const key of [11, 14]) await f.press(key);
      assert.deepEqual(r.writes, []);
    }
  }
});

test('Mac Rex follows reported focus, and a waiting pane leaves Attention once seen', async () => {
  const proof = rexPublisher();
  const { rex, f, poll } = await observedRex(proof, true, twoSessions);
  rex.shown = 'b';
  rex.focus = 'shell';
  rex.panes[1].state = 'blocked';
  await poll();
  assert.deepEqual(dots(f), [3]);
  await poll(3000);
  assert.equal(f.text(3).at(-1), 'Approval', 'the request itself stays');
  proof.bundle = 'another.app';
  await poll(2000);
  assert.equal(f.text(9)[2], 'Done', 'not Waiting');
});

test('Next continues from the dot after it follows a pane switch with two sessions', async () => {
  const { rex, f, poll } = await observedRex(rexPublisher(), true, [
    's/1',
    's/2',
  ]);
  for (const block of ['c', 'd'])
    rex.panes.push({ ...rex.panes[0], block, pid: 200 + block.charCodeAt(0) });
  await poll();
  rex.onWrite = (command) => {
    if (command === 'focus b') rex.shown = 'b';
  };
  await f.press(5);
  assert.deepEqual(rex.writes, ['session.select', 'focus b', 'activate']);
  await poll();
  assert.deepEqual(dots(f), [3]);
  rex.shown = rex.focus = 'c';
  await poll();
  assert.deepEqual(dots(f), [4]);
  rex.writes.length = 0;
  await f.press(5);
  assert.deepEqual(rex.writes, ['session.select', 'focus d', 'activate']);
});

test('An older Rex read cannot move the dot or show controls over a newer desktop read', async () => {
  const { r, f } = await rexRow('codex', { attached: ['s/1', 's/2'] });
  const gate = Promise.withResolvers();
  r.wait = gate.promise;
  for (const [work, interval] of f.timers) if (interval === 2000) work();
  f.front = 'claude';
  await f.h.controller('mac').refresh();
  gate.resolve();
  await flush();
  assert.deepEqual(dots(f), [0]);
  assert.deepEqual(f.row(), blankRow);
});

test('Mac Rex checks both attachments and the visible pane at every focus check', async () => {
  const changes = {
    pane: (r) => (r.shown = 'c'),
    session: (r) => (r.shown = 'b'),
    window: (r) => (r.window = 'other'),
    block: (r) => (r.focus = 'other'),
    client: (r) => (r.client = 'other'),
    attach: (r) => r.attached.push('s/3'),
    detach: (r) => r.attached.pop(),
    replace: (r) => (r.attached[1] = 's/3'),
    missing: (r) => (r.attached = undefined),
    empty: (r) => (r.attached = []),
    foreground: (r) => (r.away = true),
    order: (r) => r.attached.reverse(),
  };
  for (const provider of providers)
    for (const [index, key] of [11, 14].entries()) {
      // Before the press, at the source copy, and at the final copy.
      for (const at of [0, 1, 2])
        for (const [name, change] of Object.entries(changes)) {
          const { r, f, bridge } = await rexRow(provider, {
            attached: ['s/1', 's/2'],
          });
          assert.deepEqual(dots(f), [2]);
          assert.deepEqual(f.row(), workingRow);
          const copies = r.clipboard;
          r.panes.push({ ...r.panes[0], block: 'c' });
          const visible = bridge.readVisible;
          let calls = 0;
          bridge.readVisible = async (id) => {
            if (++calls === at) change(r);
            return visible(id);
          };
          if (!at) change(r);
          const label = [provider, key, at, name].join(' ');
          await f.press(key);
          await flush();
          if (at) assert.ok(calls >= at, label);
          if (name === 'order') {
            assert.deepEqual(r.writes, [chords[provider][index]], label);
            assert.equal(r.clipboard - copies, 2, label);
          } else assert.deepEqual(r.writes, [], label);
        }
    }
});

test('Mac Rex leaves bound Claude controls blank without native or hook proof', async () => {
  for (const field of ['nativeVerified', 'claudeControlsEnabled']) {
    const { r, f, bridge } = await rexRow('claude', {
      binding: { chatId: 'one', runId: 'turn', [field]: false },
    });
    assert.deepEqual(f.row(), blankRow);
    for (const key of [11, 14]) await f.press(key);
    assert.deepEqual(r.writes, []);
    // A keyboard blocker must not bring back dimmed keys for this chat.
    bridge.inspectClaudeKeyboard = async () => {
      throw Error('Custom Claude keys');
    };
    await f.settle();
    await flush();
    assert.deepEqual(f.row(), blankRow);
    for (const key of [11, 14]) await f.press(key);
    assert.deepEqual(r.writes, []);
  }
});

test('Mac Rex needs a bound turn for Queue and accepts an unbound visible Interrupt', async () => {
  for (const provider of providers) {
    const missing = await rexRow(provider, { binding: { chatId: 'one' } });
    assert.deepEqual(missing.f.row(), blankRow);
    for (const key of [11, 14]) await missing.f.press(key);
    assert.deepEqual(missing.r.writes, []);
    const { r, f, bridge } = await rexRow(provider, { binding: {} });
    assert.deepEqual(f.row(), ['', '', '', '', 'Interrupt']);
    await f.press(11);
    assert.deepEqual(r.writes, []);
    const { KeyboardScreen } = require('../helpers/keyboard-screen');
    const screen = new KeyboardScreen();
    screen.surface = 'working';
    bridge.readKeyboardView = async () => screen.view();
    bridge.readKeyboardText = async () =>
      '────────────\n❯\n────────────\nesc to interrupt';
    await f.press(14);
    assert.deepEqual(r.writes, ['escape']);
  }
});

const rexChanges = {
  ready: (r) => (r.panes[0].state = 'idle'),
  approve: (r) => (r.panes[0].state = 'blocked'),
  asking: (r) => {
    r.panes[0].state = 'blocked';
    r.kind = 'question';
  },
  status: (r) =>
    (r.statusAt = new Date(Date.parse(r.statusAt) + 1000).toISOString()),
  turn: (r) => (r.binding.runId = 'later'),
  chat: (r) => (r.binding.chatId = 'another'),
  identity: (r) => {
    const field =
      r.panes[0].name === 'claude' ? 'nativeIdentity' : 'codexHookEpoch';
    r.binding[field] = 'changed';
  },
  pid: (r) => r.panes[0].pid++,
  process: (r) => (r.processStamp = 'later'),
  client: (r) => (r.client = 'other'),
  pane: (r) => (r.shown = 'b'),
  provider: (r) =>
    (r.panes[0].name = r.panes[0].name === 'codex' ? 'claude' : 'codex'),
  foreground: (r) => (r.away = true),
  attachments: (r) => r.attached.push('s/2'),
};

test('Claude keeps its armed keys across Rex refreshes on the same busy registration', async () => {
  for (const bound of [true, false])
    for (const key of [11, 14])
      for (const when of ['poll', 'before', 'during']) {
        const { r, f, bridge } = await rexRow('claude', {
          binding: bound ? undefined : {},
        });
        const row = bound ? workingRow : ['', '', '', '', 'Interrupt'];
        assert.deepEqual(f.row(), row);
        bridge.readKeyboardText = async () =>
          '────────────\n❯\n────────────\nesc to interrupt';
        f.h.tick(350);
        if (when === 'during') {
          const visible = bridge.readVisible;
          bridge.readVisible = async (id) => {
            rexChanges.status(r);
            return visible(id);
          };
        } else rexChanges.status(r);
        if (when === 'poll') {
          for (const [work, interval] of f.timers)
            if (interval === 2000) work();
          await flush();
          assert.deepEqual(f.row(), row);
        }
        await f.press(key, 0);
        assert.deepEqual(
          r.writes,
          key === 14 ? ['escape'] : bound ? ['ctrl+x enter'] : [],
          when,
        );
      }
});

test('A Rex control refused because Rex is not in front says so', async () => {
  for (const provider of providers)
    for (const key of [11, 14])
      // Before the press, or just before the key would be sent.
      for (const during of [false, true]) {
        const { r, f, bridge } = await rexRow(provider);
        const visible = bridge.readVisible;
        let copies = 0;
        bridge.readVisible = async (id) => {
          if (during && ++copies === 2) r.away = true;
          return visible(id);
        };
        if (!during) r.away = true;
        await f.press(key);
        assert.deepEqual(f.text(key), ['Open', 'Rex', 'first']);
        assert.deepEqual(r.writes, []);
        // Another reason keeps the usual words, also after Rex is back.
        bridge.readVisible = visible;
        r.away = false;
        f.h.tick(1300);
        for (const [work, interval] of f.timers) if (interval === 2000) work();
        await flush();
        assert.deepEqual(f.row(), workingRow);
        r.binding.runId = 'later';
        await f.press(key);
        assert.deepEqual(f.text(key), ['Press', 'again']);
        assert.deepEqual(r.writes, []);
      }
});

test('An unbound Interrupt refuses a new working turn, even mid-press', async () => {
  for (const provider of providers)
    for (const during of [false, true]) {
      const { r, f, bridge } = await rexRow(provider, { binding: {} });
      const { KeyboardScreen } = require('../helpers/keyboard-screen');
      const screen = new KeyboardScreen();
      screen.surface = 'working';
      bridge.readKeyboardView = async () => screen.view();
      bridge.readKeyboardText = async () =>
        '────────────\n❯\n────────────\nesc to interrupt';
      const change =
        provider === 'claude' ? rexChanges.process : rexChanges.status;
      const visible = bridge.readVisible;
      let checks = 0;
      bridge.readVisible = async (id) => {
        if (++checks === 2) change(r);
        return visible(id);
      };
      if (!during) change(r);
      await f.press(14);
      if (during) assert.equal(checks, 2);
      assert.deepEqual(r.writes, []);
    }
});

test('A Claude key loses authority without a busy registration', async () => {
  for (const binding of [undefined, {}]) {
    const { r, f } = await rexRow('claude', { binding });
    r.processStamp = undefined;
    await f.press(14);
    f.h.tick(1201);
    await f.h.controller('mac').refresh();
    await flush();
    assert.deepEqual(f.row(), blankRow);
    assert.deepEqual(r.writes, []);
  }
});

test('Mac Rex refuses a late Queue or Interrupt if the displayed agent or turn changed', async () => {
  for (const provider of providers)
    for (const key of [11, 14])
      for (const [name, change] of Object.entries(rexChanges)) {
        if (provider === 'claude' && name === 'status') continue;
        const { r, f } = await rexRow(provider);
        assert.deepEqual(f.row(), workingRow);
        const press = f.press(key);
        change(r);
        await press;
        assert.deepEqual(r.writes, [], provider + key + name);
      }
});

test('Mac Rex checks raw and provider proof inside each focus check before reading the composer', async (t) => {
  const { MacRexControls } = require('../../src/app/mac-rex-controls');
  const verify = MacRexControls.prototype.verify;
  let during;
  t.mock.method(MacRexControls.prototype, 'verify', async function (context) {
    during();
    return verify.call(this, context);
  });
  for (const provider of providers)
    for (const key of [11, 14])
      for (const change of [
        ...(provider === 'codex' ? ['status'] : []),
        'ready',
        'turn',
        'chat',
        'identity',
        'process',
        'client',
        'pane',
        'foreground',
        'attachments',
      ]) {
        const { r, f, bridge } = await rexRow(provider);
        let checks = 0,
          digests = 0;
        const read = bridge.readComposer;
        bridge.claude.readComposer = bridge.readComposer = async () => {
          digests++;
          assert.equal(checks, digests - 1);
          return read();
        };
        // Only the final independent recheck can see this change. The native
        // focus and process sample immediately before it still matched.
        during = () => {
          checks++;
          rexChanges[change](r);
        };
        await f.press(key);
        assert.equal(checks, 1, change);
        assert.equal(digests, key === 11 ? 1 : 0);
        assert.deepEqual(r.writes, [], change);
      }
});

test('Mac Rex checks consent, visibility, generation, capability and age right at the write', async () => {
  for (const provider of providers)
    for (const key of [11, 14])
      for (const change of [
        'macRexControls',
        'macRexVisiblePane',
        'macShowRexAgents',
        ...(provider === 'claude' ? ['macRexClaudeControls'] : []),
        'hidden',
        'generation',
        'capability',
        'stale',
      ]) {
        const { r, f, bridge } = await rexRow(provider);
        const run = bridge.run;
        let reached = false;
        bridge.run = (args, ...rest) => {
          if (args[0] === 'send-key') {
            reached = true;
            if (change.startsWith('mac'))
              f.panel({
                kind: 'preferences',
                preferences: { [change]: false },
              });
            if (change === 'hidden') f.emit('willDisappear', key);
            if (change === 'generation') bridge.delivery.backend.generation++;
            if (change === 'capability')
              bridge.delivery.backend.capabilities.delete(
                key === 11 ? 'composerCursor' : 'sendKeys',
              );
            if (change === 'stale') f.h.tick(2001);
          }
          return run(args, ...rest);
        };
        await f.press(key);
        assert.equal(reached, true, change);
        assert.deepEqual(r.writes, [], change);
      }
});

test('Mac Rex refuses early, repeated and expired presses, including time spent reading', async () => {
  for (const provider of providers)
    for (const key of [11, 14]) {
      const { f, r } = await rexRow(provider);
      await f.press(key, 349);
      assert.deepEqual(r.writes, []);
      const gate = Promise.withResolvers();
      r.delay = gate.promise;
      const first = f.press(key, 1);
      await flush();
      const queued = f.press(key === 11 ? 14 : 11, 0);
      f.h.tick(2001);
      gate.resolve();
      await Promise.all([first, queued]);
      assert.deepEqual(r.writes, []);
      const one = await rexRow(provider);
      await Promise.all([one.f.press(key, 350), one.f.press(key, 0)]);
      await flush();
      await one.f.press(key, 349);
      assert.deepEqual(one.r.writes, [chords[provider][key === 11 ? 0 : 1]]);
    }
});

test('Mac Rex rejects a changed composer digest or cursor', async () => {
  for (const provider of providers)
    for (const field of ['hash', 'cursor']) {
      const { r, f, bridge } = await rexRow(provider);
      let n = 0;
      bridge.claude.readComposer = bridge.readComposer = async () => {
        n++;
        return {
          hash: field === 'hash' ? String(n) : 'one',
          cursor: { row: 1, column: field === 'cursor' ? n : 1 },
        };
      };
      await f.press(11);
      assert.equal(n, 2);
      assert.deepEqual(r.writes, []);
    }
});

test('Mac Rex accepts a successful write even if the reply arrives after expiry', async () => {
  for (const provider of providers)
    for (const [index, key] of [11, 14].entries()) {
      const { f, r } = await rexRow(provider);
      r.onWrite = () => f.h.tick(2001);
      await f.press(key);
      await flush();
      assert.deepEqual(r.writes, [chords[provider][index]]);
      assert.deepEqual(f.row(), workingRow);
    }
});

test('Mac Rex requires a focus proof and never retries or permits a second write even after another proof', async () => {
  for (const provider of providers)
    for (const key of [11, 14])
      for (const scenario of ['no focus', 'second', 'lost']) {
        const { f, r, bridge } = await rexRow(provider);
        const chord = chords[provider][key === 11 ? 0 : 1];
        const send = () =>
          bridge.run(['send-key', '-s', 's/1', '-b', 'a', ...chord.split(' ')]);
        let attempted = false;
        if (scenario === 'lost')
          r.onWrite = () => {
            throw Error('Lost reply');
          };
        else {
          if (scenario === 'no focus') bridge.contextPreflight = async () => {};
          bridge.interrupt = bridge.submitRunning = async () => {
            if (scenario === 'second') {
              await bridge.focused();
              await send();
              await bridge.focused();
            }
            attempted = true;
            await send();
          };
        }
        await f.press(key);
        await flush();
        if (scenario !== 'lost') assert.ok(attempted);
        assert.deepEqual(r.writes, scenario === 'no focus' ? [] : [chord]);
        if (scenario !== 'no focus')
          assert.deepEqual(f.text(key), ['Check', 'Rex']);
      }
});

test('Mac Rex row cannot use navigation writes or change the target', async () => {
  for (const change of [
    'focus',
    'select',
    'activation',
    'chat',
    'pane',
    'key',
    'paste',
  ]) {
    const { r, f, bridge } = await rexRow();
    bridge.submitRunning = async () => {
      const pane = bridge.agents[0];
      await bridge.focused();
      if (change === 'activation') return bridge.activate();
      if (change === 'chat')
        return bridge.run(
          ['send-key', '-s', 's/1', '-b', 'a', 'tab'],
          undefined,
          { ...pane, chatId: 'other' },
        );
      if (change === 'focus')
        return bridge.run(['focus', '-s', 's/1', 'a'], undefined, pane);
      if (change === 'select')
        return bridge.run(
          ['-C', r.client, 'do', 'session.select'],
          undefined,
          pane,
        );
      if (change === 'paste')
        return bridge.run(['send', '-s', 's/1', '-b', 'a'], '/plan');
      return bridge.run([
        'send-key',
        '-s',
        's/1',
        '-b',
        change === 'pane' ? 'b' : 'a',
        change === 'key' ? 'enter' : 'tab',
      ]);
    };
    await f.press(11);
    assert.deepEqual(r.writes, [], change);
  }
});
test('Mac Rex row metadata cannot hold roster changes or read the clipboard on a timer', async () => {
  const { r, f } = await rexRow();
  const slow = Promise.withResolvers();
  r.delay = slow.promise;
  r.panes[1].title = 'Changed';
  await f.settle();
  await flush();
  assert.equal(f.text(3)[0], 'Changed');
  assert.deepEqual(f.row(), workingRow);
  assert.equal(r.clipboard, 0);
  slow.resolve();
  await flush();
});
test('Mac Rex row never grants a fourth navigation write or a navigation key chord', async () => {
  for (const fourth of [true, false]) {
    const { f, r, bridge } = await rexRow();
    const native = bridge.focus.bind(bridge);
    bridge.focus = async (pane, id) => {
      if (fourth) await native(pane, id);
      await bridge.run(
        fourth
          ? ['focus', '-s', pane.session, pane.block]
          : ['send-key', '-s', pane.session, '-b', pane.block, 'tab'],
        undefined,
        pane,
      );
    };
    await f.press(2);
    assert.deepEqual(
      r.writes,
      fourth ? ['session.select', 'focus a', 'activate'] : [],
    );
  }
});

test('Mac Rex restores cached turns on fresh panes and forces only press checks', async () => {
  const { AgentMetadata } = require('../../src/agents/codex/metadata');
  let now = 0,
    reads = 0,
    forced = 0;
  const factory = (b) => {
    const reader = new AgentMetadata(b, { now: () => now });
    reader.read = async (a) => {
      reads++;
      return {
        chatId: 'one',
        runId: 'turn',
        activityStatusAt: a.statusAt,
        metadataAt: now,
      };
    };
    const refresh = reader.refresh.bind(reader);
    reader.refresh = async (agents, force) => {
      if (force) forced++;
      assert.equal(agents[0].chatId, undefined);
      return refresh(agents, force);
    };
    return reader;
  };
  const { r, f } = await rexRow('codex', { metadataFactory: factory });
  for (let i = 1; i <= 4; i++) {
    now += 2000;
    for (const [poll, ms] of f.timers) if (ms === 2000) poll();
    await flush();
    assert.equal(reads, 1 + Math.floor(i / 2));
    assert.equal(forced, 0);
    assert.equal(f.row()[1], 'Queue Typed in Rex');
  }
  await f.press(11);
  await flush();
  assert.deepEqual(r.writes, ['tab']);
  // Both looks force fresh reads, even inside the cache lifetime.
  assert.equal(forced, 2);
  assert.equal(reads, 3 + forced);
});
test('WindowController excludes Herdr even with a permissive reply port', async () => {
  const { WindowController } = require('../../src/app/window-controller');
  const id = 'herdr/a';
  let calls = 0;
  const source = {
    scope: 'mac',
    generation: 1,
    replies: {
      listen() {},
      keys() {
        calls++;
        return [];
      },
    },
    snapshot: async () => ({
      instance: 'mac',
      groupByApp: false,
      active: id,
      agents: [
        {
          id,
          terminal: 'herdr',
          surface: 'chat',
          provider: 'claude',
          binding: 'a',
          project: 'Sample',
          members: [id],
          state: 'working',
          attentionId: null,
        },
      ],
      windows: new Set([id]),
      live: new Set([id]),
      focusable: new Set([id]),
      unmatched: 0,
    }),
  };
  const controller = new WindowController(source, { deliver() {} });
  controller.appear('reply', 11);
  await controller.refresh();
  assert.equal(controller.roster.at(id).terminal, 'herdr');
  assert.equal(calls, 0);
  const { isWindowReply } = require('../../src/domain/chat-replies');
  for (const action of ['queue', 'interrupt', 'approve'])
    assert.equal(isWindowReply('herdr', action), false);
});
test('Mac never falls back to desktop replies for absent terminal sources', async () => {
  const { MacWindowPort } = require('../../src/app/mac-window-port');
  const desktop = {
    replies: { keys: () => ['desktop'], press: async () => 'desktop' },
  };
  const port = new MacWindowPort(
    desktop,
    [],
    () => false,
    () => 0,
  );
  for (const stableId of ['herdr', 'rex']) {
    const target = { stableId, conversation: 'a', instance: 'mac' };
    assert.deepEqual(port.replies.keys(target, 'working', true), []);
    await assert.rejects(
      port.replies.press(target, 'queue', 'key', () => {}),
      /disabled/,
    );
  }
});

for (const macTheme of ['band', 'quiet']) {
  test(`${macTheme}: a working Rex agent keeps Queue and Interrupt, and what turns them off`, async () => {
    const { r, f } = await rexRow('claude', { preferences: { macTheme } });
    assert.deepEqual(f.row(), workingRow);
    await f.press(11);
    await flush();
    assert.deepEqual(r.writes, [chords.claude[0]]);
    const off = await rexRow('claude', {
      preferences: { macTheme, macRexClaudeControls: false },
    });
    assert.deepEqual(off.f.row(), [
      '',
      'Queue Enable Claude',
      '',
      '',
      'Interrupt Enable Claude',
    ]);
    await off.f.press(11);
    assert.deepEqual(off.r.writes, []);
  });
}

test('Mac keeps Approve on an open request after it has been in front for a while', async () => {
  const herdr = terminalFixture();
  herdr.view.selected = herdr.view.panes[1].target;
  herdr.core = () => ({
    connected: true,
    listing: async () => [
      {
        address: 't1b',
        app: 'Claude',
        state: 'blocked',
        kind: 'permission',
      },
    ],
    close() {},
  });
  const f = await deck({ herdr });
  f.front = 'herdr';
  await f.save(showHerdr);
  const settings = f.settings();
  settings.profiles['herdr-app'] = {
    herdrAppHome: '/sample/mac',
    herdrAppCoreSocketPath: '/fixture/core',
    herdrAppReadbackEnabled: true,
  };
  f.emit('didReceiveGlobalSettings', 0, { settings });
  for (let i = 0; i < 6; i++) {
    await f.settle();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(f.text(3).at(-1), 'Approve', `after ${i * 750} ms`);
    f.h.tick(750);
  }
  // It was seen, so Attention no longer points to it.
  assert.deepEqual(f.text(9), []);
});

test('Mac uses only same-home Core readback for the word, never for focus, answers or Attention', async () => {
  const herdr = terminalFixture();
  const match = {
    address: 't1b',
    app: 'Claude',
    state: 'blocked',
    kind: 'permission',
  };
  let reads = 0,
    rows = [match];
  herdr.core = (config) => ({
    connected: true,
    async listing() {
      assert.equal(config.herdrApp.coreSocketPath, '/fixture/core');
      reads++;
      return rows;
    },
    close() {},
  });
  const f = await deck({ herdr });
  f.front = 'herdr';
  await f.save(showHerdr);
  async function configure(home, enabled = true) {
    const settings = f.settings();
    settings.profiles['herdr-app'] = {
      herdrAppHome: home,
      herdrAppCoreSocketPath: '/fixture/core',
      herdrAppReadbackEnabled: enabled,
      herdrAppFocusRequestEnabled: true,
    };
    f.h.socket.emit(
      'message',
      JSON.stringify({
        event: 'didReceiveGlobalSettings',
        payload: { settings },
      }),
    );
    await f.settle();
    await new Promise((resolve) => setImmediate(resolve));
  }
  await configure('/sample/other');
  await configure('/sample/mac', false);
  assert.equal(reads, 0);
  assert.deepEqual(f.text(3), ['Echo', 'Deck only', 'Herdr', 'Asking']);
  const attention = f.text(9);
  await configure('/sample/mac');
  assert.ok(reads);
  assert.deepEqual(f.text(3), ['Echo', 'Deck only', 'Herdr', 'Approve']);
  assert.deepEqual(f.text(9), attention);
  assert.deepEqual(dots(f), [2]);
  assert.deepEqual(f.row(), ['', '', '', '', '']);
  assert.equal(herdr.configs.at(-1).readbackEnabled, false);
  assert.equal(herdr.configs.at(-1).inputEnabled, false);
  await f.press(9);
  assert.deepEqual(herdr.writes, []);
  herdr.view.panes[0].target.terminal = 't1b';
  await f.settle();
  assert.equal(
    f.text(3).at(-1),
    'Asking',
    'two App panes name the same address',
  );
  herdr.view.panes[0].target.terminal = 't1';
  herdr.view.panes[1].target.terminal = 'remote/t1b';
  rows = [{ ...match, address: 'remote/t1b' }];
  await f.settle();
  assert.ok(![0, 1, 2, 3, 4].some((k) => f.text(k).includes('Approve')));
  herdr.view.panes[1].target.terminal = 't1b';
  const gate = Promise.withResolvers();
  rows = gate.promise;
  await f.save(allowHerdr);
  assert.equal(f.text(3).at(-1), 'Asking');
  await f.press(3);
  assert.deepEqual(herdr.writes, [['requestFocus', 'p1']]);
  await configure('/sample/mac', false);
  gate.resolve([match]);
  f.h.tick(7000);
  f.h.controller('mac').render();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(f.text(3).at(-1), 'Asking');
});
