const { test } = require('node:test');
const assert = require('node:assert/strict');
const { harness } = require('../helpers/plugin-harness');
const { MacControls } = require('../../src/mac/controls');
const { MacSource } = require('../../src/mac/source');

const uuid = (n) => `0000000${n}-0000-4000-8000-000000000000`;
/** The plugin with the Mac profile over made-up apps. Nothing real is read. */
async function deck({ appear = true } = {}) {
  const now = 1.8e12;
  const f = {
    opened: [],
    lists: { claude: 0, codex: 0 },
    setups: [],
    enabled: { claude: false, codex: false },
    front: null,
    shown: { claude: 'local_a', codex: uuid(1) },
    reports: {},
  };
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
    controls: { claude: controls('claude'), codex: controls('codex') },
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
          enabled: (provider) => allowed[provider] && f.enabled[provider],
          message: () => settings.read().queueMessage,
          open: async (ports) => {
            f.ports = ports;
            return { close: async () => {} };
          },
          settle: () => {},
        }),
      )),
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
    mac,
    setInterval: (work, ms) => f.timers.push([work, ms]),
  });
  const { h } = f;
  const context = (k) => `mac:${Math.floor(k / 5)},${k % 5}`;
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
  f.text = (k) =>
    [...f.svg(k).matchAll(/<text[^>]*>([^<]*)</g)].map((m) => m[1]);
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

test('the shared animation setting applies to Mac keys', async () => {
  const f = await deck();
  f.reports.claude = [
    {
      chat: 'local_a',
      activity: { state: 'working', stateKnown: true, statusLabel: 'Working' },
    },
  ];
  await f.save(both);
  const alpha = [0, 1, 2].find((k) => f.text(k)[0] === 'Alpha');
  const frames = () => {
    const seen = new Set();
    for (let n = 0; n < 8; n++) {
      f.h.tick(250);
      f.h.controller('mac').render();
      seen.add(f.svg(alpha));
    }
    return seen.size;
  };
  assert.ok(frames() > 1);
  await f.save({ animationEnabled: false });
  assert.equal(frames(), 1);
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
    ['DeckShep', 'trial A', 'No status'],
    ['DeckShep', 'trial B', 'No status'],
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
  assert.deepEqual(f.text(a), ['Alpha', 'Claude app', 'No status']);
  assert.equal([...f.svg(a).matchAll(/font-weight="bold"/g)].length, 2);
});

test('Allow controls needs Show status, a preview, and its own choice', async () => {
  const f = await deck();
  const ask = (kind, provider = 'claude') => f.panel({ kind, provider });
  assert.match(ask('desktopControlsPreview').message, /Show status for Claude/);
  assert.deepEqual(f.setups, []);
  f.enabled.claude = true;
  assert.match(ask('desktopControlsPreview').message, /Turn controls on/);
  assert.deepEqual(f.setups, [['claude', 'controls', true]]);
  const on = ask('desktopControlsApply');
  assert.deepEqual(on.allowControls, { claude: true, codex: false });
  assert.ok(on.message.length <= 160);
  // It can be turned off after Show status, which it is then no use without.
  f.enabled.claude = false;
  assert.match(ask('desktopControlsPreview').message, /Turn controls off/);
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
