const { test } = require('node:test');
const assert = require('node:assert/strict');
const { WindowController } = require('../../src/app/window-controller');
const { discover } = require('../../src/omarchy/discovery');
const { GuardPipeline } = require('../../src/guards/pipeline');
const { WindowRoster } = require('../../src/domain/window-roster');

const tag = (i) => 'deckshep-' + String(i).padStart(32, '0');
function client(id, pid = 30, xdgTag = '') {
  return {
    stableId: id,
    address: '0x' + id,
    pid,
    xdgTag,
    title: '',
    mapped: true,
    hidden: false,
  };
}
function agent(i, provider = 'codex') {
  return {
    key: provider + '/' + i + '/101',
    pid: i,
    start: '101',
    provider,
    cwd: '/project/API',
    terminal: {
      pid: 30,
      start: '80',
      type: 'foot',
      tag: tag(i),
      masters: 2,
      single: false,
    },
  };
}
function fixture() {
  const processes = [],
    windows = [client('ed', 600)],
    signals = new Map(),
    states = new Map(),
    calls = [],
    frames = new Map();
  const cfg = {
    names: {},
    groupByApp: false,
    codex: { epoch: 'a' },
    claude: { epoch: 'b' },
  };
  let clock = 0;
  const source = {
    scope: 'omarchy',
    revision: 0,
    generation: 1,
    instance: 'test1',
    active: 'ed',
    addresses: new Map([['ed', 'ed']]),
    snapshot: async () => {
      if (source.partial) throw Error('Incomplete');
      return discover(
        {
          windows: [...windows],
          active: source.active,
          instance: source.instance,
          revision: source.revision,
        },
        processes,
        cfg,
        async (a) => ({
          attentionId: signals.get(a.key) ?? null,
          state:
            states.get(a.key) ?? (signals.has(a.key) ? 'question' : 'unknown'),
        }),
      );
    },
    focus: async (target, check) => {
      await source.before?.();
      check();
      calls.push(target.stableId);
      if (source.lost) throw Error('Lost reply');
      if (!source.ignored) source.active = target.stableId;
    },
    toggleGroups(expected, check) {
      check();
      assert.equal(cfg.groupByApp, expected);
      cfg.groupByApp = !expected;
    },
  };
  const app = new WindowController(
    source,
    {
      deliver(frame) {
        if (frame.event === 'setImage')
          frames.set(
            frame.context,
            Buffer.from(frame.payload.image.split(',')[1], 'base64').toString(),
          );
      },
    },
    () => clock,
  );
  for (let k = 0; k < 10; k++) app.appear('k' + k, k);
  function add(i, id, provider) {
    const a = agent(i, provider);
    processes.push(a);
    windows.push(client(id, 30, tag(i)));
    source.addresses.set(id, id);
    return a;
  }
  async function tap(k, age = 351) {
    clock += age;
    app.keyDown('k' + k);
    await app.keyUp('k' + k);
  }
  const advance = (n = 400) => {
    clock += n;
  };
  return {
    app,
    source,
    frames,
    processes,
    windows,
    signals,
    states,
    calls,
    add,
    tap,
    advance,
    cfg,
  };
}

/** A key with nothing to show, like a Rex key without a job. */
const quiet = /^(?!.*(?:<text\b|control-rail))/s;

test('pre-existing and newly started agents sharing one Foot server and project have exact keys', async () => {
  const f = fixture();
  f.add(91, 'a');
  await f.app.refresh();
  assert.match(f.frames.get('k6'), quiet);
  await f.tap(0);
  f.add(92, 'b');
  await f.app.refresh();
  await f.tap(1);
  assert.deepEqual(f.calls, ['a', 'b']);
  assert.equal(f.source.active, 'b');
  assert.match(f.frames.get('k0'), /API 1/);
  assert.match(f.frames.get('k1'), /API 2/);
  f.processes[0].terminal.tag = '';
  await f.app.refresh();
  assert.match(f.frames.get('k6'), />1 unmatched</);
  assert.match(f.frames.get('k0'), />Unmatched</);
  await f.tap(0);
  assert.equal(f.calls.length, 2);
  f.processes[0].terminal.tag = tag(91);
  await f.app.refresh();
  await f.tap(0);
  assert.equal(f.source.active, 'a');
});

test('an empty or offline roster keeps row two blank and says so on the agent keys', async () => {
  const f = fixture();
  assert.match(f.frames.get('k0'), />Offline</);
  await f.app.refresh();
  for (let k = 0; k < 5; k++) assert.match(f.frames.get('k' + k), />No agent</);
  for (const k of ['k5', 'k6', 'k8', 'k9'])
    assert.match(f.frames.get(k), quiet, k);
  for (const k of [0, 5, 6, 8, 9]) await f.tap(k);
  assert.deepEqual(f.calls, []);
  f.source.partial = true;
  await f.app.refresh();
  for (let k = 0; k < 5; k++) assert.match(f.frames.get('k' + k), />Offline</);
  for (let k = 5; k < 10; k++) assert.match(f.frames.get('k' + k), quiet);
});

test('new arrivals append, the same window reclaims its gap, and only a full refresh collapses', async () => {
  const f = fixture();
  for (let i = 0; i < 5; i++) f.add(90 + i, 'abcde'[i]);
  await f.app.refresh();
  f.processes.splice(1, 1);
  f.add(99, 'f', 'claude');
  await f.app.refresh();
  const r = f.app.roster;
  assert.deepEqual(
    r.slots.map((s) => s.agent?.id),
    ['a', undefined, 'c', 'd', 'e', 'f'],
  );
  await f.tap(6);
  assert.equal(r.page, 1);
  assert.match(f.frames.get('k6'), />2\/2</);
  assert.match(f.frames.get('k6'), />4 off-page</);
  assert.equal(f.source.active, 'ed');
  f.source.partial = true;
  await f.tap(7);
  assert.equal(r.slots.length, 6);
  f.source.partial = false;
  await f.app.refresh();
  const replacement = agent(109);
  replacement.terminal.tag = tag(91);
  f.processes.push(replacement);
  await f.app.refresh();
  assert.equal(r.slots[1].agent.id, 'b');
  assert.equal(r.caption('c'), 'API 3');
  f.processes.pop();
  await f.app.refresh();
  await f.tap(7);
  assert.deepEqual(
    r.slots.map((s) => s.id),
    ['a', 'c', 'd', 'e', 'f'],
  );
  assert.equal(r.page, 0);
  assert.equal(r.caption('c'), 'API 3');
  f.processes.push(replacement);
  await f.app.refresh();
  assert.equal(r.slots.at(-1).id, 'b');
  f.cfg.names['test1/b'] = 'Docs';
  await f.app.refresh();
  assert.equal(r.caption('b'), 'Docs');
});

test('agents keep their keys until Collapse, and a tile it reassigns cannot focus', async () => {
  const f = fixture();
  const ids = () => f.app.roster.slots.map((slot) => slot.id);
  for (let i = 0; i < 7; i++) f.add(100 + i, 'abcdef0'[i]);
  await f.app.refresh();
  assert.match(f.frames.get('k7'), quiet, 'no gap leaves nothing to collapse');
  await f.tap(7);
  await f.tap(6);
  f.processes.splice(1, 1);
  await f.app.refresh();
  assert.deepEqual(ids(), [...'abcdef0'], 'a closed agent never moves others');
  assert.match(f.frames.get('k7'), />1 gap</);
  f.advance();
  f.app.keyDown('k7');
  // This tile is reassigned while its press waits behind Collapse.
  f.app.keyDown('k0');
  await f.app.keyUp('k7');
  await f.app.keyUp('k0');
  assert.deepEqual(f.calls, []);
  assert.deepEqual(ids(), [...'acdef0']);
  assert.equal(f.app.roster.page, 1);
  assert.match(f.frames.get('k7'), quiet);
  f.processes.shift();
  await f.app.refresh();
  await f.tap(7);
  assert.deepEqual(ids(), [...'cdef0']);
  assert.equal(f.app.roster.page, 0);
});

test('Collapse waits for complete window evidence', async () => {
  const f = fixture();
  const ids = () => f.app.roster.slots.map((slot) => slot.id);
  for (let i = 0; i < 4; i++) f.add(100 + i, 'abcd'[i]);
  await f.app.refresh();
  f.processes.splice(1, 1);
  f.processes[1].terminal.tag = '';
  await f.app.refresh();
  await f.tap(7);
  assert.deepEqual(ids(), [...'abcd']);
  assert.match(f.frames.get('k7'), />Check<.*>windows</);
  f.processes[1].terminal.tag = tag(102);
  f.advance(1300);
  await f.app.refresh();
  await f.tap(7);
  assert.deepEqual(ids(), [...'acd']);
  assert.equal(f.source.active, 'ed');
});

test('Attention cycles across pages and skips cleared requests', async () => {
  const f = fixture();
  for (let i = 0; i < 6; i++) {
    const a = f.add(100 + i, 'abcdef'[i], i % 2 ? 'claude' : 'codex');
    if ([0, 2, 5].includes(i)) f.signals.set(a.key, 'request' + i);
  }
  await f.app.refresh();
  for (let i = 0; i < 4; i++) await f.tap(9);
  assert.deepEqual(f.calls, ['a', 'c', 'f', 'a']);
  assert.equal(f.app.roster.page, 0);
  assert.match(f.frames.get('k0'), /Asking/);
  f.signals.delete(f.processes[2].key);
  await f.app.refresh();
  await f.tap(9);
  assert.equal(f.source.active, 'f');
  assert.equal(f.app.roster.page, 1);
});

test('dispatch refuses changed requests, arming, expiry, replacement, disappearance and reconnect', async () => {
  const f = fixture();
  const a = f.add(1, 'a');
  f.signals.set(a.key, 'first');
  await f.app.refresh();
  await f.tap(0, 1);
  assert.deepEqual(f.calls, []);
  f.advance();
  f.app.keyDown('k9');
  f.signals.set(a.key, 'second');
  await f.app.keyUp('k9');
  assert.deepEqual(f.calls, []);
  f.advance();
  f.app.keyDown('k0');
  f.advance(2001);
  await f.app.keyUp('k0');
  f.app.keyDown('k0');
  f.processes[0] = { ...a, key: 'replacement' };
  await f.app.keyUp('k0');
  f.advance();
  f.app.keyDown('k0');
  f.app.disappear('k0');
  f.app.appear('k0', 0);
  await f.app.keyUp('k0');
  f.advance();
  f.app.keyDown('k0');
  f.source.generation++;
  f.source.instance = 'test2';
  await f.app.keyUp('k0');
  assert.deepEqual(f.calls, []);
  await f.app.refresh();
  f.source.before = () => {
    f.source.revision++;
  };
  await f.tap(0);
  assert.deepEqual(f.calls, []);
  f.source.before = undefined;
  f.source.lost = true;
  await f.tap(0);
  assert.deepEqual(f.calls, ['a']);
  assert.match(f.frames.get('k0'), />Focus<.*>unknown</);
  f.source.lost = false;
  f.source.ignored = true;
  f.advance(1300);
  await f.app.refresh();
  await f.tap(0);
  assert.deepEqual(f.calls, ['a', 'a']);
  assert.match(f.frames.get('k0'), />Focus<.*>unknown</);
});

test('a window permit binds compositor instance, stable ID, displayed action and one use', () => {
  const guard = new GuardPipeline(() => ({
    visible: true,
    scope: 'omarchy',
    appearance: 1,
    visibility: 1,
    generation: 1,
    backendKey: 'omarchy',
    page: 0,
    stamp: 's',
  }));
  const context = {
    action: 'attention',
    target: { instance: 'one', stableId: '1' },
    scope: 'omarchy',
    appearance: 1,
    visibility: 1,
    generation: 1,
    backendKey: 'omarchy',
  };
  const target = { instance: 'one', stableId: '1' },
    focus = { kind: 'focus', verificationKey: 'attention' };
  assert.throws(() => guard.issue({ ...context, target: null }, target, 1));
  assert.throws(() => guard.issue({ ...context, action: 'back' }, target, 1));
  for (const [t, op] of [
    [{ ...target, instance: 'two' }, focus],
    [{ ...target, stableId: '2' }, focus],
    [target, { ...focus, verificationKey: 'next' }],
    [target, { ...focus, kind: 'keys' }],
  ]) {
    const token = guard.issue(context, target, 1);
    assert.throws(() => guard.consume(token, t, 1, op));
    assert.throws(() => guard.consume(token, target, 1, focus));
  }
  const token = guard.issue(context, target, 1);
  guard.consume(token, target, 1, focus);
  assert.throws(() => guard.consume(token, target, 1, focus));
});

test('a verified outer window with unproven tab visibility stays out of Attention', async () => {
  const f = fixture(),
    a = f.add(90, 'a');
  a.terminal = {
    ...a.terminal,
    type: 'kitty',
    masters: 1,
    tag: '',
    single: false,
  };
  f.signals.set(a.key, 'question');
  await f.app.refresh();
  assert.equal(f.app.roster.slots[0].agent.attentionId, null);
  await f.tap(9);
  assert.deepEqual(f.calls, []);
  await f.tap(0);
  assert.deepEqual(f.calls, ['a']);
});

test('a Ghostty window with one session shows status and Attention, and a second session removes both', async () => {
  const f = fixture(),
    a = f.add(90, 'a');
  a.terminal = { ...a.terminal, type: 'ghostty', masters: 1, tag: '' };
  f.states.set(a.key, 'approval');
  f.signals.set(a.key, 'request');
  await f.app.refresh();
  assert.match(f.frames.get('k0'), />Approve</);
  assert.match(f.frames.get('k9'), />1 agent</);
  f.advance();
  f.app.keyDown('k9');
  // A new tab or split could now be covering the agent.
  a.terminal = { ...a.terminal, masters: 2 };
  await f.app.keyUp('k9');
  assert.deepEqual(f.calls, []);
  f.advance(1300);
  await f.app.refresh();
  assert.match(f.frames.get('k0'), />Unmatched</);
  assert.match(f.frames.get('k9'), quiet);
  a.terminal = { ...a.terminal, masters: 1 };
  await f.app.refresh();
  await f.tap(9);
  assert.deepEqual(f.calls, ['a']);
});

test('a focus-only tile shows its status and idle Attention stays blank', async () => {
  const f = fixture();
  f.add(90, 'a');
  await f.app.refresh();
  const face = f.frames.get('k0');
  assert.ok(face.includes('>Unknown</text>'), 'show the window-only status');
  assert.ok(face.includes('id="state-unknown"'));
  assert.ok(face.includes('stop-color="#42475a"'));
  assert.match(f.frames.get('k9'), quiet);
  await f.tap(9);
  assert.deepEqual(f.calls, []);
});

test('window activity uses the Rex colors and shape cues, and an unverified outcome cannot arm Attention', async () => {
  const f = fixture();
  const agent = f.add(90, 'a');
  for (const [state, label, color] of [
    ['ready', 'Ready', '#167348'],
    ['working', 'Working', '#145ba0'],
    ['done', 'Done', '#1c8b5c'],
    ['error', 'Error', '#a32f46'],
    ['question', 'Asking', '#a7660c'],
    ['approval', 'Approve', '#a7660c'],
  ]) {
    f.states.set(agent.key, state);
    const waits = color === '#a7660c';
    if (waits) f.signals.set(agent.key, state);
    await f.app.refresh();
    const face = f.frames.get('k0');
    assert.ok(face.includes('>' + label + '</text>'), label);
    assert.ok(face.includes('id="state-' + state + '"'), state);
    assert.ok(face.includes('stop-color="' + color + '"'), color);
    assert.equal(quiet.test(f.frames.get('k9')), !waits);
    if (!waits) await f.tap(9);
  }
  assert.deepEqual(f.calls, []);
  await f.tap(9);
  assert.deepEqual(f.calls, ['a']);
});

test('Attention visits waiting windows before errors and finished replies, including another page', async () => {
  const f = fixture();
  const agents = [...'abcdef'].map((id, index) => f.add(90 + index, id));
  for (const [index, state] of [
    [0, 'done'],
    [1, 'error'],
    [2, 'question'],
    [5, 'approval'],
  ]) {
    f.states.set(agents[index].key, state);
    f.signals.set(agents[index].key, state + index);
  }
  await f.app.refresh();
  await f.tap(9);
  assert.equal(
    f.source.active,
    'c',
    'the blocking question outranks the finished reply',
  );
  await f.tap(9);
  assert.equal(f.source.active, 'f');
  assert.equal(f.app.roster.page, 1);
  f.signals.delete(agents[2].key);
  f.signals.delete(agents[5].key);
  f.states.delete(agents[2].key);
  f.states.delete(agents[5].key);
  await f.app.refresh();
  await f.tap(9);
  assert.equal(f.source.active, 'b');
  await f.tap(9);
  assert.equal(f.source.active, 'a');
});

test('a completed turn is acknowledged only after two seconds of focus, and a stale completion press is refused', async () => {
  const f = fixture();
  const agent = f.add(90, 'a');
  f.states.set(agent.key, 'done');
  f.signals.set(agent.key, 'turn-1');
  await f.app.refresh();
  assert.ok(f.frames.get('k9').includes('>Done</text>'));
  await f.tap(9);
  f.advance(1500);
  f.app.desktopEvent('ed');
  f.app.desktopEvent('a');
  await f.app.refresh();
  f.advance(1000);
  await f.app.refresh();
  assert.ok(f.frames.get('k0').includes('>Done</text>'));
  f.advance(1000);
  await f.app.refresh();
  assert.ok(f.frames.get('k0').includes('>Ready</text>'));
  f.source.active = 'ed';
  f.app.desktopEvent('ed');
  await f.app.refresh();
  assert.match(f.frames.get('k9'), quiet);
  f.signals.delete(agent.key);
  f.states.set(agent.key, 'unknown');
  await f.app.refresh();
  f.signals.set(agent.key, 'turn-1');
  f.states.set(agent.key, 'done');
  await f.app.refresh();
  assert.match(
    f.frames.get('k9'),
    quiet,
    'recovering the same seen completion keeps it acknowledged',
  );
  f.signals.set(agent.key, 'turn-2');
  await f.app.refresh();
  assert.ok(f.frames.get('k9').includes('>Done</text>'));
  f.advance();
  f.app.keyDown('k9');
  f.signals.set(agent.key, 'turn-3');
  await f.app.keyUp('k9');
  assert.deepEqual(f.calls, ['a']);
  f.advance();
  f.app.keyDown('k9');
  f.signals.delete(agent.key);
  f.states.set(agent.key, 'working');
  await f.app.keyUp('k9');
  assert.deepEqual(f.calls, ['a']);
});

/** What the deck shows: every key's state glyph, captions, focus dot and hold mark. */
function drawn(f) {
  return Array.from({ length: 10 }, (_, index) => {
    const svg = f.frames.get('k' + index);
    return [
      ...Array.from(
        svg.matchAll(/<text\b[^>]*>([^<]*)<\/text>/g),
        (match) => match[1],
      ).filter((text) => text && text !== '?'),
      ...(/id="state-([a-z]+)"/.exec(svg)?.slice(1) ?? []),
      ...(svg.includes('id="selected-agent"') ? ['*'] : []),
      ...(svg.includes('id="hold-hint"') ? ['hold'] : []),
    ].join('|');
  });
}
const none = 'No agent|empty';
const focus = (keys, index) =>
  keys.map((key, at) => (at === index ? key + '|*' : key));
const nextKey = 'Next agent|hold';
const pageKey = (page, outside) => `Page|${page}/2|${outside} off-page|hold`;
const pageOne = [
  'API 1|Codex|Asking|question',
  'API 1|Claude|Working|working',
  'API 2|Codex|Approve|approval',
  'API 2|Claude|Ready|ready',
  'API 3|Codex|Done|done',
];
const pageTwo = ['API 3|Claude|Asking|question', none, none, none, none];

/** Six agents across two pages. A, C and F are waiting, E has finished. */
async function busyDeck() {
  const f = fixture();
  const states = ['question', 'working', 'approval', 'ready', 'done'];
  for (const [index, state] of [...states, 'question'].entries()) {
    const a = f.add(
      100 + index,
      'abcdef'[index],
      index % 2 ? 'claude' : 'codex',
    );
    f.states.set(a.key, state);
    if (['question', 'approval', 'done'].includes(state))
      f.signals.set(a.key, 'request' + index);
  }
  await f.app.refresh();
  return f;
}
function holding(t, f) {
  const { HOLD_MS } = require('../../src/app/press-gesture');
  t.mock.timers.enable({ apis: ['setTimeout'] });
  return async (k) => {
    f.advance();
    f.app.keyDown('k' + k);
    f.advance(HOLD_MS);
    t.mock.timers.tick(HOLD_MS);
    await f.app.keyUp('k' + k);
  };
}

test('the whole deck follows Attention across two pages in the Rex row-two order', async () => {
  const f = await busyDeck();
  const group = 'Group|by app';
  const at = (keys, dot, page, attention) => [
    ...focus(keys, dot),
    nextKey,
    page,
    '',
    group,
    attention,
  ];
  const one = pageKey(1, 1),
    two = pageKey(2, 5);
  assert.deepEqual(drawn(f), at(pageOne, -1, one, 'Waiting|4 agents'));
  await f.tap(9);
  assert.deepEqual(drawn(f), at(pageOne, 0, one, 'Waiting|3 agents'));
  await f.tap(9);
  assert.deepEqual(drawn(f), at(pageOne, 2, one, 'Waiting|3 agents'));
  await f.tap(9);
  assert.deepEqual(drawn(f), at(pageTwo, 0, two, 'Waiting|3 agents'));
  assert.deepEqual(f.calls, ['a', 'c', 'f']);
});

test('the whole deck shows a gap, Collapse and offline recovery', async () => {
  const f = await busyDeck();
  const rest = ['Group|by app', 'Waiting|4 agents'];
  f.processes.splice(1, 1);
  await f.app.refresh();
  const gap = [
    ...pageOne.with(1, 'Closed|closed'),
    nextKey,
    pageKey(1, 1),
    'Collapse|1 gap',
    ...rest,
  ];
  assert.deepEqual(drawn(f), gap);

  f.source.partial = true;
  await f.app.refresh();
  assert.deepEqual(drawn(f), [
    ...Array(5).fill('Offline|offline'),
    '',
    'Page|1/2|Offline',
    '',
    '',
    '',
  ]);
  for (const k of [0, 5, 6, 7, 8, 9]) await f.tap(k);
  assert.deepEqual(f.calls, [], 'an offline key must not move focus');
  f.source.partial = false;
  await f.app.refresh();
  assert.deepEqual(drawn(f), gap);

  await f.tap(7);
  const compact = [pageOne[0], ...pageOne.slice(2), pageTwo[0]];
  assert.deepEqual(drawn(f), [...compact, nextKey, '', '', ...rest]);
  assert.deepEqual(f.calls, []);
});

test('grouping by app lists Codex and Claude, opens one, and saves only that choice', async () => {
  const f = await busyDeck();
  const f0 = structuredClone(f.cfg);
  const listing = [
    'Codex|3 agents|Asking|question',
    'Claude|3 agents|Asking|question',
    none,
    none,
    none,
    nextKey,
    '',
    '',
  ];
  await f.tap(8);
  assert.deepEqual(f.cfg, { ...f0, groupByApp: true });
  const list = [...listing, 'Show all|agents', 'Waiting|4 agents'];
  assert.deepEqual(drawn(f), list);
  await f.tap(1);
  assert.deepEqual(drawn(f), [
    pageOne[1],
    pageOne[3],
    pageTwo[0],
    none,
    none,
    ...listing.slice(5),
    'Back|Claude',
    'Waiting|4 agents',
  ]);
  assert.deepEqual(f.calls, [], 'opening an app never moves focus');
  await f.tap(1);
  assert.deepEqual(f.calls, ['d'], 'an agent key acts on the agent it shows');
  await f.tap(8);
  assert.deepEqual(drawn(f), [
    ...list.with(1, 'Claude|3 agents|Asking|question|*'),
  ]);
  // The second half of a double tap on Back must not ungroup.
  await f.tap(0);
  await f.tap(8);
  await f.tap(8, 100);
  assert.equal(f.cfg.groupByApp, true);
  f.advance(1300);
  await f.app.refresh();
  await f.tap(8);
  assert.deepEqual(f.cfg, f0);
  assert.equal(drawn(f)[1], pageOne[1]);
});

test('an app key shows its most urgent agent, and Attention opens the right app', async () => {
  const f = await busyDeck();
  f.cfg.groupByApp = true;
  await f.app.refresh();
  for (const [ids, codex] of [
    [['a', 'c'], 'Done|done'],
    [['e'], 'Working|working'],
  ]) {
    for (const id of ids) {
      const { key } = f.processes['abcdef'.indexOf(id)];
      f.states.set(key, 'working');
      f.signals.delete(key);
    }
    await f.app.refresh();
    assert.equal(drawn(f)[0], 'Codex|3 agents|' + codex);
  }
  await f.tap(9);
  assert.deepEqual(f.calls, ['f']);
  assert.equal(f.app.roster.open, 'claude');
  assert.equal(drawn(f)[2], pageTwo[0] + '|*');
  // Focusing the other app's window yourself moves the open row along.
  f.source.active = 'c';
  f.app.desktopEvent('c');
  await f.app.refresh();
  assert.equal(f.app.roster.open, 'codex');
  assert.equal(drawn(f)[1], 'API 2|Codex|Working|working|*');
});

test('pages stay inside an open app, and an ended app closes on Collapse', async () => {
  const f = fixture();
  for (let i = 0; i < 6; i++) f.add(100 + i, 'abcdef'[i]);
  f.add(110, 'aa', 'claude');
  f.cfg.groupByApp = true;
  await f.app.refresh();
  assert.equal(drawn(f)[6], '', 'two app keys need one page');
  await f.tap(0);
  assert.equal(drawn(f)[6], pageKey(1, 1));
  await f.tap(6);
  assert.deepEqual(drawn(f).slice(0, 2), ['API 6|Codex|Unknown|unknown', none]);
  await f.tap(8);
  await f.tap(1);
  f.processes.pop();
  await f.app.refresh();
  assert.equal(drawn(f)[0], 'Closed|closed');
  await f.tap(8);
  assert.equal(drawn(f)[1], 'Closed|closed');
  await f.tap(1);
  assert.equal(f.app.roster.open, null, 'an ended app cannot open');
  f.app.roster.open = 'claude';
  await f.app.refresh();
  await f.tap(7);
  assert.equal(f.app.roster.open, null);
  assert.deepEqual(drawn(f).slice(0, 2), [
    'Codex|6 agents|Unknown|unknown',
    none,
  ]);
});

test('a press made in another view of the row is refused', async () => {
  const f = await busyDeck();
  f.cfg.groupByApp = true;
  await f.app.refresh();
  f.advance();
  f.app.keyDown('k0');
  f.app.keyDown('k1');
  await f.app.keyUp('k0');
  await f.app.keyUp('k1');
  assert.equal(f.app.roster.open, 'codex');
  assert.deepEqual(f.calls, []);
  assert.match(f.frames.get('k1'), />Press<.*>again</);
});

test('Next visits every agent in order, turns the page, and goes backward on a hold', async (t) => {
  const f = await busyDeck();
  const hold = holding(t, f);
  await f.tap(5);
  assert.deepEqual(f.calls, ['a'], 'without a visit yet, start at the first');
  await hold(5);
  assert.deepEqual(f.calls, ['a', 'f'], 'a hold wraps backward');
  assert.equal(f.app.roster.page, 1);
  assert.equal(drawn(f)[0], pageTwo[0] + '|*');
  await f.tap(5);
  assert.equal(f.source.active, 'a');
  assert.equal(f.app.roster.page, 0);
  f.source.active = 'ed';
  f.app.desktopEvent('ed');
  await f.app.refresh();
  await f.tap(5);
  assert.equal(f.source.active, 'b', 'Next continues after the last agent');
  f.processes.splice(1, 5);
  await f.app.refresh();
  assert.match(
    f.frames.get('k5'),
    quiet,
    'one agent leaves nothing to step to',
  );
});

test('Page turns forward on a tap and backward on a hold, and follows focus once', async (t) => {
  const f = fixture();
  const hold = holding(t, f);
  for (let i = 0; i < 11; i++) f.add(100 + i, i.toString(16) + 'a');
  await f.app.refresh();
  await hold(6);
  assert.equal(f.app.roster.page, 2);
  await f.tap(6);
  assert.equal(f.app.roster.page, 0);
  f.source.active = '7a';
  f.app.desktopEvent('7a');
  await f.app.refresh();
  assert.equal(f.app.roster.page, 1, 'the row turns to the focused agent');
  await f.tap(6);
  await f.app.refresh();
  assert.equal(f.app.roster.page, 2, 'browsing afterwards is kept');
  assert.deepEqual(f.calls, []);
});

test('nicknames lead the key, and active states pulse like Rex', async () => {
  const f = fixture();
  const a = f.add(90, 'a');
  f.cfg.names['test1/a'] = 'Review';
  f.states.set(a.key, 'working');
  await f.app.refresh();
  assert.equal(drawn(f)[0], 'Review|API|Working|working');
  const still = f.frames.get('k0');
  f.advance(550);
  f.app.animate();
  assert.notEqual(f.frames.get('k0'), still);
  assert.equal(drawn(f)[0], 'Review|API|Working|working');
  f.states.set(a.key, 'ready');
  await f.app.refresh();
  const ready = f.frames.get('k0');
  f.advance(550);
  f.app.animate();
  assert.equal(f.frames.get('k0'), ready);
});

test('a slow jump shows the busy ring, ignores a repeat press, and then clears', async () => {
  const f = fixture();
  f.add(90, 'a');
  await f.app.refresh();
  let release;
  f.source.before = () => new Promise((resolve) => (release = resolve));
  f.advance();
  f.app.keyDown('k0');
  while (!release) await new Promise((resolve) => setImmediate(resolve));
  const done = f.app.keyUp('k0');
  f.app.animate();
  assert.doesNotMatch(f.frames.get('k0'), /busy-ring/);
  f.advance(250);
  f.app.animate();
  assert.match(f.frames.get('k0'), /busy-ring/);
  f.app.keyDown('k0');
  void f.app.keyUp('k0');
  release();
  await done;
  assert.deepEqual(f.calls, ['a']);
  assert.doesNotMatch(f.frames.get('k0'), /busy-ring/);
});

// Hyprland focuses the workspace's last-used window before the requested one.
for (const [name, events, active, arrives] of [
  ['passes through that window', ['b', 'a'], 'a', true],
  ['stops at another window', ['b'], 'b', false],
  ['passes through two other windows', ['b', 'c', 'a'], 'a', false],
  ['is followed by a manual switch', ['b', 'a', 'c', 'a'], 'a', false],
])
  test(`a jump to another workspace that ${name} ${arrives ? 'arrives' : 'is reported as unknown'}`, async () => {
    const f = fixture();
    for (const [index, id] of ['a', 'b', 'c'].entries()) f.add(90 + index, id);
    await f.app.refresh();
    f.source.focus = async (target, check) => {
      check();
      f.calls.push(target.stableId);
      for (const id of events) f.app.desktopEvent(id);
      f.source.active = active;
    };
    await f.tap(0);
    assert.deepEqual(f.calls, ['a']);
    assert.equal(
      drawn(f)[0],
      (arrives ? 'API 1|Codex|Unknown' : 'Focus|unknown') +
        '|unknown' +
        (active === 'a' ? '|*' : ''),
    );
  });
