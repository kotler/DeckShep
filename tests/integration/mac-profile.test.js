const { test } = require('node:test');
const assert = require('node:assert/strict');
const { harness } = require('../helpers/plugin-harness');
const { MacControls } = require('../../src/mac/controls');
const { MacSource } = require('../../src/mac/source');

const uuid = (n) => `0000000${n}-0000-4000-8000-000000000000`;
/** The plugin with the Mac profile over made-up apps. Nothing real is read. */
async function deck({ appear = true, herdr } = {}) {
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
    peerInFront: async (pid) => {
      herdr.probes.push(pid);
      return f.front === 'herdr';
    },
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
    appFocusBackend: herdr?.backend,
    mac,
    setInterval: (work, ms) => f.timers.push([work, ms]),
  });
  const { h } = f;
  const context = (k) => `mac:${Math.floor(k / 5)},${k % 5}`;
  f.press = async (k, age = 400) => {
    h.tick(age);
    const c = h.controller('mac');
    c.keyDown(context(k));
    await c.keyUp(context(k));
  };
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

const showHerdr = { macShowHerdrAgents: true, macHerdrAppHome: '/sample/mac' };
const allowHerdr = { ...showHerdr, macHerdrFocusRequestEnabled: true };

function terminalFixture() {
  const { matchesAppTarget } = require('../../src/domain/app-navigation');
  const panes = ['idle', 'blocked'].map((reportedStatus, i) => ({
    target: { space: 's/1', tab: 'a', pane: 'p' + i, terminal: 't' + (i + 1) },
    name: ['Delta', 'Echo'][i],
    reportedApp: i ? 'claude-code' : 'codex',
    reportedStatus,
  }));
  const h = {
    probes: [],
    writes: [],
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
  assert.deepEqual(f.text(3), ['?', 'Focus', 'off', 'Deck only']);
  assert.deepEqual(herdr.writes, []);
  assert.deepEqual(dots(f), [2]);
});

test('Mac requests once through both permits, never treating acknowledgement as selection', async () => {
  const herdr = terminalFixture(),
    f = await deck({ herdr });
  f.front = 'codex';
  await f.save(allowHerdr);
  assert.deepEqual(dots(f), [1]);
  assert.deepEqual(f.text(3), ['?', 'Echo', 'Herdr', 'Asking']);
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
  assert.deepEqual(f.text(5), ['Requested']);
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
  assert.equal(f.text(2).at(-1), 'Ready');
  herdr.view.selected = herdr.view.panes[1].target;
  await f.settle();
  assert.deepEqual(dots(f), [3]);
  assert.equal(f.text(2).at(-1), 'Ready');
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
  assert.equal(f.text(3)[1], 'Echo');
  await f.press(7);
  assert.equal(f.text(2)[1], 'Echo');
  herdr.view.selected = herdr.view.panes[1].target;
  await f.press(2);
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
  assert.equal(f.text(3)[1], 'Echo');
  const desktop = Promise.withResolvers();
  f.source.snapshot = () => desktop.promise;
  const pending = f.h.controller('mac').refresh();
  await f.press(3);
  assert.deepEqual(herdr.writes, [['requestFocus', 'p1']]);
  desktop.reject(Error('Desktop unavailable'));
  await pending;
  assert.deepEqual(f.text(0), ['Unmatched']);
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
  const { peerInFront } = require('../../src/mac/system');
  const run = async (file, args) => {
    assert.equal(file, '/usr/bin/lsappinfo');
    if (args[0] === 'front') return 'ASN:0x0-0x7:';
    assert.deepEqual(args, ['info', '-only', 'pid', 'ASN:0x0-0x7']);
    return 'App ASN:0x0-0x7:\n    pid = 42 !signalled';
  };
  assert.equal(await peerInFront(42, run), true);
  assert.equal(await peerInFront(43, run), false);
  assert.equal(await peerInFront(42, async () => ''), false);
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
  assert.equal(f.text(3).at(-1), 'Ready');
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

test('Deck only panes keep their state but Next, Previous and Attention skip them', async () => {
  const herdr = terminalFixture(),
    f = await deck({ herdr });
  f.front = 'codex';
  await f.save(showHerdr);
  f.reports.claude = [
    { chat: 'local_b', activity: { state: 'approval', attentionId: 'beta' } },
  ];
  await f.save(both);
  assert.deepEqual(f.text(3), ['?', 'Echo', 'Herdr', 'Asking', 'Deck only']);
  assert.ok(f.text(4).includes('Beta'));
  assert.deepEqual(f.text(9), ['Waiting', '1 agent']);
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
  assert.equal(f.text(2).at(-1), 'Ready');
  f.front = 'codex';
  await f.settle();
  f.h.tick(400);
  f.emit('keyDown', 5);
  pane.name = 'Renamed';
  await f.h.controller('mac').keyUp('mac:1,0');
  assert.deepEqual(herdr.writes, []);
  assert.deepEqual(f.text(2), ['Renamed', 'Herdr', 'Ready']);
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

test('a failed observation after acknowledgement keeps Requested, a lost reply stays uncertain', async () => {
  for (const lost of [false, true]) {
    const herdr = terminalFixture(),
      f = await deck({ herdr });
    await f.save(allowHerdr);
    herdr.lost = lost;
    herdr.beforeWrite = () => {
      herdr.offline = true;
    };
    await f.press(5);
    assert.deepEqual(f.text(5), lost ? ['Focus', 'unknown'] : ['Requested']);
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

test('a theme is off until chosen, and only the three known names are saved', async () => {
  const f = await themed(undefined);
  const signal = [0, 1, 2, 9].map(f.svg);
  await f.save({ macTheme: 'signal' });
  assert.deepEqual([0, 1, 2, 9].map(f.svg), signal);
  assert.match(
    f.panel({ kind: 'preferences', preferences: { macTheme: 'neon' } }).message,
    /not saved/,
  );
  await f.save({ macTheme: 'band' });
  assert.match(f.svg(0), /state-band/);
  await f.save({ macTheme: 'quiet' });
  assert.match(f.svg(0), /agent-watermark/);
  await f.save({ macTheme: 'signal' });
  assert.deepEqual([0, 1, 2, 9].map(f.svg), signal);
});

test('Status band names the app and the folder, unless the folder is the title', async () => {
  const f = await themed('band');
  f.reports.claude = [{ chat: 'local_a', activity: { state: 'working' } }];
  await f.settle();
  assert.deepEqual(f.text(0), ['Desktop', 'Alpha', 'engine', 'Working']);
  assert.deepEqual(f.text(1).slice(0, 3), ['Desktop', 'Gamma', 'site']);
  assert.deepEqual(dots(f), [1]);
  assert.deepEqual(f.text(2).slice(0, 2), ['Desktop', 'Beta']);
  assert.ok(!f.text(2).slice(2).includes('Beta'));
  await f.save({ macGroupByApp: true });
  assert.doesNotMatch(f.svg(0), /engine|Desktop/);
});

for (const macTheme of ['band', 'quiet']) {
  test(`${macTheme}: a working chat keeps still, and Signal still pulses`, async () => {
    const f = await themed(macTheme);
    f.reports.claude = [{ chat: 'local_a', activity: { state: 'working' } }];
    await f.settle();
    const frames = async () => {
      const seen = new Set();
      for (let n = 0; n < 6; n++) {
        f.h.tick(250);
        await f.settle();
        seen.add(f.svg(0));
      }
      return seen.size;
    };
    assert.equal(await frames(), 1);
    await f.save({ macTheme: 'signal' });
    assert.ok((await frames()) > 1);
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
