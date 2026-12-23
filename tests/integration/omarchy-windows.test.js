const { test } = require('node:test');
const assert = require('node:assert/strict');
const { WindowController } = require('../../src/omarchy/controller');
const { discover } = require('../../src/omarchy/discovery');
const { GuardPipeline } = require('../../src/guards/pipeline');
const { WindowRoster } = require('../../src/domain/omarchy');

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
    positionMode: 'fixed',
    codex: { epoch: 'a' },
    claude: { epoch: 'b' },
  };
  let clock = 0;
  const source = {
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
    togglePositions(expected, check) {
      check();
      assert.equal(cfg.positionMode, expected);
      cfg.positionMode = expected === 'fixed' ? 'dynamic' : 'fixed';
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
  for (let k = 0; k < 9; k++) app.appear('k' + k, k);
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

test('pre-existing and newly started agents sharing one Foot server and project have exact keys', async () => {
  const f = fixture();
  f.add(91, 'a');
  await f.app.refresh();
  assert.match(f.frames.get('k6'), />1 agent</);
  await f.tap(0);
  f.add(92, 'b');
  await f.app.refresh();
  await f.tap(1);
  assert.deepEqual(f.calls, ['a', 'b']);
  assert.equal(f.source.active, 'b');
  assert.match(f.frames.get('k0'), /API 1/);
  assert.match(f.frames.get('k1'), /API 2/);
  await f.tap(8);
  assert.equal(f.source.active, 'ed');
  assert.equal(f.app.roster.origin, null);
  f.processes[0].terminal.tag = '';
  await f.app.refresh();
  assert.match(f.frames.get('k6'), />2 agents</);
  assert.match(f.frames.get('k6'), />1 unmatched</);
  await f.tap(0);
  assert.equal(f.calls.length, 3);
  f.processes[0].terminal.tag = tag(91);
  await f.app.refresh();
  await f.tap(0);
  assert.equal(f.source.active, 'a');
});

test('Page reports an empty or offline roster while an older Status assignment stays blank', async () => {
  const f = fixture();
  f.app.appear('oldStatus', 9);
  assert.match(f.frames.get('k6'), />Offline</);
  await f.app.refresh();
  assert.match(f.frames.get('k6'), />Page 1\/1</);
  assert.match(f.frames.get('k6'), />0 agents</);
  assert.doesNotMatch(f.frames.get('oldStatus'), /<text\b|id="control-rail"/);
  f.advance();
  f.app.keyDown('oldStatus');
  await f.app.keyUp('oldStatus');
  assert.deepEqual(f.calls, []);
  f.source.partial = true;
  await f.app.refresh();
  assert.match(f.frames.get('k6'), />Offline</);
  assert.doesNotMatch(f.frames.get('k6'), /0 agents/);
  assert.doesNotMatch(f.frames.get('oldStatus'), /<text\b|id="control-rail"/);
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
  assert.match(f.frames.get('k6'), />Page 2\/2</);
  assert.match(f.frames.get('k6'), />5 agents</);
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

test('holding the Collapse key toggles positions across pages and a reassigned tile cannot focus', async (t) => {
  const { HOLD_MS } = require('../../src/app/press-gesture');
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = fixture();
  for (let i = 0; i < 7; i++) f.add(100 + i, 'abcdef0'[i]);
  await f.app.refresh();
  assert.match(f.frames.get('k7'), />Fixed</);
  assert.match(f.frames.get('k7'), />Hold to unpin</);
  await f.tap(6);
  assert.equal(f.app.roster.page, 1);
  f.processes.splice(1, 1);
  await f.app.refresh();
  assert.match(f.frames.get('k7'), />Collapse</);
  f.advance();
  f.app.keyDown('k0');
  const hold = async () => {
    f.app.keyDown('k7');
    f.advance(HOLD_MS);
    t.mock.timers.tick(HOLD_MS);
    await f.app.keyUp('k7');
  };
  await hold();
  assert.equal(f.cfg.positionMode, 'dynamic');
  assert.equal(f.app.roster.page, 1);
  assert.equal(f.app.roster.slots[5].id, '0');
  assert.match(f.frames.get('k7'), />Dynamic</);
  assert.match(f.frames.get('k7'), />Hold to pin</);
  await f.app.keyUp('k0');
  assert.deepEqual(f.calls, []);
  f.processes.shift();
  await f.app.refresh();
  assert.equal(f.app.roster.page, 0);
  assert.deepEqual(
    f.app.roster.slots.map((s) => s.id),
    ['c', 'd', 'e', 'f', '0'],
  );
  f.advance();
  await hold();
  assert.equal(f.cfg.positionMode, 'fixed');
  f.processes.shift();
  await f.app.refresh();
  assert.equal(f.app.roster.slots[0].gap, true);
  await f.tap(7);
  assert.equal(f.app.roster.slots[0].id, 'd');
  assert.equal(f.cfg.positionMode, 'fixed');
});

test('automatic compaction waits for complete window evidence and cancels a hold when the key disappears', async (t) => {
  const { HOLD_MS } = require('../../src/app/press-gesture');
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = fixture();
  for (let i = 0; i < 4; i++) f.add(100 + i, 'abcd'[i]);
  f.cfg.positionMode = 'dynamic';
  await f.app.refresh();
  f.processes.splice(1, 1);
  f.processes[1].terminal.tag = '';
  await f.app.refresh();
  assert.deepEqual(
    f.app.roster.slots.map((s) => s.id),
    ['a', 'b', 'c', 'd'],
  );
  f.processes[1].terminal.tag = tag(102);
  await f.app.refresh();
  assert.deepEqual(
    f.app.roster.slots.map((s) => s.id),
    ['a', 'c', 'd'],
  );
  f.advance();
  f.app.keyDown('k7');
  f.app.disappear('k7');
  f.app.appear('k7', 7);
  f.advance(HOLD_MS);
  t.mock.timers.tick(HOLD_MS);
  await f.app.keyUp('k7');
  assert.equal(f.cfg.positionMode, 'dynamic');
  assert.equal(f.source.active, 'ed');
});

test('Attention cycles across pages, skips cleared requests and Back returns to the pre-trip editor', async () => {
  const f = fixture();
  for (let i = 0; i < 6; i++) {
    const a = f.add(100 + i, 'abcdef'[i], i % 2 ? 'claude' : 'codex');
    if ([0, 2, 5].includes(i)) f.signals.set(a.key, 'request' + i);
  }
  await f.app.refresh();
  for (let i = 0; i < 4; i++) await f.tap(5);
  assert.deepEqual(f.calls, ['a', 'c', 'f', 'a']);
  assert.equal(f.app.roster.page, 0);
  assert.match(f.frames.get('k0'), /Waiting/);
  f.signals.delete(f.processes[2].key);
  await f.app.refresh();
  await f.tap(5);
  assert.equal(f.source.active, 'f');
  assert.equal(f.app.roster.page, 1);
  await f.tap(8);
  assert.equal(f.source.active, 'ed');
  await f.tap(8);
  assert.equal(f.calls.length, 6);
  await f.tap(5);
  f.source.active = 'd';
  f.app.desktopEvent('d');
  await f.app.refresh();
  assert.equal(f.app.roster.origin, null);
  await f.tap(5);
  f.windows.splice(
    f.windows.findIndex((w) => w.stableId === 'd'),
    1,
  );
  await f.app.refresh();
  assert.equal(f.app.roster.origin, null);
});

test('dispatch refuses changed requests, arming, expiry, replacement, disappearance and reconnect', async () => {
  const f = fixture();
  const a = f.add(1, 'a');
  f.signals.set(a.key, 'first');
  await f.app.refresh();
  await f.tap(0, 1);
  assert.deepEqual(f.calls, []);
  f.advance();
  f.app.keyDown('k5');
  f.signals.set(a.key, 'second');
  await f.app.keyUp('k5');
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
  assert.equal(f.app.roster.origin, null);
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
  assert.equal(f.app.roster.origin, null);
  f.source.lost = false;
  f.source.ignored = true;
  await f.tap(0);
  assert.equal(f.app.roster.origin, null);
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
  for (const [t, op] of [
    [{ ...target, instance: 'two' }, focus],
    [{ ...target, stableId: '2' }, focus],
    [target, { ...focus, verificationKey: 'back' }],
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
    type: 'ghostty',
    masters: 1,
    tag: '',
    single: false,
  };
  f.signals.set(a.key, 'question');
  await f.app.refresh();
  assert.equal(f.app.roster.slots[0].agent.attentionId, null);
  await f.tap(5);
  assert.deepEqual(f.calls, []);
  await f.tap(0);
  assert.deepEqual(f.calls, ['a']);
});

test('a focus-only tile shows its status and idle Attention explains why it has no target', async () => {
  const f = fixture();
  f.add(90, 'a');
  await f.app.refresh();
  const face = f.frames.get('k0');
  assert.ok(face.includes('>Unknown</text>'), 'show the window-only status');
  assert.ok(face.includes('id="state-unknown"'));
  assert.ok(face.includes('stop-color="#42475a"'));
  assert.ok(f.frames.get('k5').includes('>No target</text>'));
  await f.tap(5);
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
    ['question', 'Waiting', '#a7660c'],
    ['approval', 'Waiting', '#a7660c'],
  ]) {
    f.states.set(agent.key, state);
    if (label === 'Waiting') f.signals.set(agent.key, state);
    await f.app.refresh();
    const face = f.frames.get('k0');
    assert.ok(face.includes('>' + label + '</text>'), label);
    assert.ok(face.includes('id="state-' + state + '"'), state);
    assert.ok(face.includes('stop-color="' + color + '"'), color);
    assert.equal(f.frames.get('k5').includes('No target'), label !== 'Waiting');
    if (label !== 'Waiting') await f.tap(5);
  }
  assert.deepEqual(f.calls, []);
  await f.tap(5);
  assert.deepEqual(f.calls, ['a']);
});

test('a manual focus change during a deck jump cannot create a Back trip', async () => {
  const f = fixture();
  f.add(90, 'a');
  f.add(91, 'b');
  await f.app.refresh();
  f.source.focus = async (target, check) => {
    check();
    f.app.desktopEvent('a');
    f.app.desktopEvent('b');
    f.app.desktopEvent('a');
    f.source.active = target.stableId;
  };
  await f.tap(0);
  assert.equal(f.app.roster.origin, null);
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
  await f.tap(5);
  assert.equal(
    f.source.active,
    'c',
    'the blocking question outranks the finished reply',
  );
  await f.tap(5);
  assert.equal(f.source.active, 'f');
  assert.equal(f.app.roster.page, 1);
  f.signals.delete(agents[2].key);
  f.signals.delete(agents[5].key);
  f.states.delete(agents[2].key);
  f.states.delete(agents[5].key);
  await f.app.refresh();
  await f.tap(5);
  assert.equal(f.source.active, 'b');
  await f.tap(5);
  assert.equal(f.source.active, 'a');
  await f.tap(8);
  assert.equal(f.source.active, 'ed');
});

test('a completed turn is acknowledged only after two seconds of focus, and a stale completion press is refused', async () => {
  const f = fixture();
  const agent = f.add(90, 'a');
  f.states.set(agent.key, 'done');
  f.signals.set(agent.key, 'turn-1');
  await f.app.refresh();
  assert.ok(f.frames.get('k5').includes('>Done</text>'));
  await f.tap(5);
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
  assert.ok(f.frames.get('k5').includes('>No target</text>'));
  f.signals.delete(agent.key);
  f.states.set(agent.key, 'unknown');
  await f.app.refresh();
  f.signals.set(agent.key, 'turn-1');
  f.states.set(agent.key, 'done');
  await f.app.refresh();
  assert.ok(
    f.frames.get('k5').includes('>No target</text>'),
    'recovering the same seen completion keeps it acknowledged',
  );
  f.signals.set(agent.key, 'turn-2');
  await f.app.refresh();
  assert.ok(f.frames.get('k5').includes('>Done</text>'));
  f.advance();
  f.app.keyDown('k5');
  f.signals.set(agent.key, 'turn-3');
  await f.app.keyUp('k5');
  assert.deepEqual(f.calls, ['a']);
  f.advance();
  f.app.keyDown('k5');
  f.signals.delete(agent.key);
  f.states.set(agent.key, 'working');
  await f.app.keyUp('k5');
  assert.deepEqual(f.calls, ['a']);
});

/** What the deck shows: every key's state glyph, captions and focus dot. */
function drawn(f) {
  return Array.from({ length: 9 }, (_, index) => {
    const svg = f.frames.get('k' + index);
    return {
      state: /id="state-([a-z]+)"/.exec(svg)?.[1],
      captions: Array.from(
        svg.matchAll(/<text\b[^>]*>([^<]*)<\/text>/g),
        (match) => match[1],
      ).filter(Boolean),
      focused: svg.includes('id="selected-agent"'),
    };
  });
}

const shown = (captions = [], state, focused = false) => ({
  state,
  captions,
  focused,
});
const row = (keys, focus) =>
  keys.map((key, index) => ({ ...key, focused: index === focus }));
// A question draws a "?" character; an approval draws its mark as a shape.
const waiting = (provider, name, state) =>
  shown(
    [...(state === 'question' ? ['?'] : []), provider, name, 'Waiting'],
    state,
  );
const controls = (attention, page, pin) => [
  shown(['Attention', ...attention]),
  shown(page),
  shown(pin),
  shown(['Back']),
];
const fixedPin = ['Fixed', 'Hold to unpin'];
const blank = shown();
const pageOne = [
  waiting('Codex', 'API 1', 'question'),
  shown(['Claude', 'API 1', 'Working'], 'working'),
  waiting('Codex', 'API 2', 'approval'),
  shown(['Claude', 'API 2', 'Ready'], 'ready'),
  shown(['Codex', 'API 3', 'Done'], 'done'),
];
const pageTwo = [
  waiting('Claude', 'API 3', 'question'),
  ...Array(4).fill(blank),
];

/** Six agents across two pages. A, C and F are waiting for the user. */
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
    if (state === 'question' || state === 'approval')
      f.signals.set(a.key, 'request' + index);
  }
  await f.app.refresh();
  return f;
}

test('the whole deck follows three waiting agents across two pages and one Back press', async () => {
  const f = await busyDeck();
  const at = (keys, focus, next, page) => [
    ...row(keys, focus),
    ...controls(['Waiting', next], [`Page ${page}/2`, '6 agents'], fixedPin),
  ];
  assert.deepEqual(drawn(f), at(pageOne, -1, 'API 1', 1));
  const idleBack = f.frames.get('k8');
  await f.tap(5);
  assert.deepEqual(drawn(f), at(pageOne, 0, 'API 2', 1));
  assert.notEqual(f.frames.get('k8'), idleBack, 'Back lights during a trip');
  await f.tap(5);
  assert.deepEqual(drawn(f), at(pageOne, 2, 'API 3', 1));
  await f.tap(5);
  assert.deepEqual(drawn(f), at(pageTwo, 0, 'API 1', 2));
  await f.tap(8);
  assert.equal(f.source.active, 'ed');
  assert.deepEqual(f.calls, ['a', 'c', 'f', 'ed']);
  assert.deepEqual(drawn(f), at(pageTwo, -1, 'API 1', 2));
  assert.equal(f.frames.get('k8'), idleBack, 'Back dims after returning');
});

test('the whole deck shows a gap, Collapse, both position modes, and offline recovery', async (t) => {
  const { HOLD_MS } = require('../../src/app/press-gesture');
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = await busyDeck();
  const page = (n, total = 2) => [`Page ${n}/${total}`, '5 agents'];
  const attention = ['Waiting', 'API 1'];
  f.processes.splice(1, 1);
  await f.app.refresh();
  const gap = [
    ...pageOne.with(1, shown(['Closed'], 'closed')),
    ...controls(attention, page(1), ['Collapse', ...fixedPin]),
  ];
  assert.deepEqual(drawn(f), gap);

  f.source.partial = true;
  await f.app.refresh();
  const offline = drawn(f);
  for (const key of offline.slice(0, 5))
    assert.deepEqual(key.captions, ['Offline']);
  assert.deepEqual(offline.slice(5), [
    blank,
    shown(['Page', 'Offline']),
    blank,
    blank,
  ]);
  await f.tap(0);
  assert.deepEqual(f.calls, [], 'an offline key must not move focus');
  f.source.partial = false;
  await f.app.refresh();
  assert.deepEqual(drawn(f), gap);

  await f.tap(7);
  const compact = [pageOne[0], ...pageOne.slice(2), pageTwo[0]];
  assert.deepEqual(drawn(f), [
    ...compact,
    ...controls(attention, page(1, 1), fixedPin),
  ]);

  f.advance();
  f.app.keyDown('k7');
  f.advance(HOLD_MS);
  t.mock.timers.tick(HOLD_MS);
  await f.app.keyUp('k7');
  await f.app.refresh();
  assert.equal(f.cfg.positionMode, 'dynamic');
  f.processes.splice(1, 1);
  f.advance(5000);
  await f.app.refresh();
  assert.deepEqual(drawn(f), [
    compact[0],
    ...compact.slice(2),
    blank,
    ...controls(
      attention,
      ['Page 1/1', '4 agents'],
      ['Dynamic', 'Hold to pin'],
    ),
  ]);
  assert.deepEqual(f.calls, []);
});

// Hyprland focuses the workspace's last-used window before the requested one.
for (const [name, events, active, arrives] of [
  ['passes through that window', ['b', 'a'], 'a', true],
  ['stops at another window', ['b'], 'b', false],
  ['passes through two other windows', ['b', 'c', 'a'], 'a', false],
  ['is followed by a manual switch', ['b', 'a', 'c', 'a'], 'a', false],
])
  test(`a jump to another workspace that ${name} ${arrives ? 'keeps' : 'does not start'} the Back trip`, async () => {
    const f = fixture();
    for (const [index, id] of ['a', 'b', 'c'].entries()) f.add(90 + index, id);
    await f.app.refresh();
    const focus = f.source.focus;
    f.source.focus = async (target, check) => {
      check();
      f.calls.push(target.stableId);
      for (const id of events) f.app.desktopEvent(id);
      f.source.active = active;
    };
    await f.tap(0);
    assert.equal(f.app.roster.origin, arrives ? 'ed' : null);
    const face = drawn(f)[0];
    assert.equal(face.focused, active === 'a');
    assert.deepEqual(
      face.captions,
      arrives ? ['Codex', 'API 1', 'Unknown'] : ['Focus', 'unknown'],
    );
    f.source.focus = focus;
    await f.tap(8);
    assert.deepEqual(f.calls, arrives ? ['a', 'ed'] : ['a']);
  });
