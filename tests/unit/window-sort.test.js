const { test } = require('node:test');
const assert = require('node:assert/strict');
const { WindowRoster } = require('../../src/domain/window-roster');

const names = { codex: 'Codex', claude: 'Claude', rex: 'Rex', herdr: 'Herdr' };
/** `app/name`, with what the agent reports about itself. */
const agent = (id, more = {}) => {
  const [app] = id.split('/');
  const terminal = app === 'rex' || app === 'herdr' ? app : undefined;
  return {
    id,
    binding: id,
    members: [id],
    provider: app === 'claude' ? 'claude' : 'codex',
    terminal,
    project: id,
    surface: 'chat',
    state: 'ready',
    attentionId: null,
    ...more,
  };
};
const place = (id, name) => ({ place: { id, name } });
function roster(agents, { grouped = false, ...more } = {}) {
  const r = new WindowRoster();
  const view = { agents, grouped, ...more };
  const look = (change = {}) => {
    Object.assign(view, change);
    const ids = new Set(view.agents.map(({ id }) => id));
    r.observe({
      groupByApp: view.grouped,
      nestedApps: new Set(view.nested ?? ['rex', 'herdr']),
      instance: 'mac',
      windows: ids,
      focusable: ids,
      live: ids,
      active: null,
      uncertain: view.uncertain,
      agents: view.agents,
      unmatched: 0,
    });
  };
  look();
  return {
    r,
    look,
    sort: (order) => r.sort(order, (app) => names[app]),
    ids: () => r.slots.map(({ id }) => id),
    /** The orders that repeated presses apply. */
    cycle: (presses) =>
      Array.from({ length: presses }, () => {
        const order = r.nextSort;
        r.sort(order, (app) => names[app]);
        return order;
      }),
  };
}

test('the key goes round App, Status, Oldest, Youngest and Time in Done', () => {
  const f = roster([agent('rex/a'), agent('claude/b')]);
  const orders = ['app', 'status', 'oldest', 'youngest', 'done', 'app'];
  assert.deepEqual(f.cycle(6), orders);
});

test('inside groups App makes way for Project, and Session or Space if there are several', () => {
  const agents = [
    agent('rex/a', place('one')),
    agent('rex/b', place('two')),
    agent('herdr/c', place('x')),
    agent('herdr/d', place('y')),
    agent('claude/e'),
    agent('claude/f'),
  ];
  const f = roster(agents, { grouped: true });
  const rest = ['status', 'oldest', 'youngest', 'done'];
  assert.deepEqual(f.cycle(7), ['project', 'session', 'space', ...rest]);
  f.r.enter('rex');
  assert.deepEqual(f.cycle(6), ['project', 'session', ...rest]);
  f.r.enter('herdr');
  assert.deepEqual(f.cycle(6), ['project', 'space', ...rest]);
  f.r.enter('claude');
  assert.deepEqual(f.cycle(5), ['project', ...rest]);
});

test('switching to groups skips App, and back restores it', () => {
  const f = roster([
    agent('rex/a'),
    agent('claude/b'),
    agent('claude/c'),
    agent('rex/d'),
  ]);
  assert.equal(f.r.nextSort, 'app');
  f.look({ grouped: true });
  assert.equal(f.r.nextSort, 'project');
  f.look({ grouped: false });
  assert.equal(f.r.nextSort, 'app');
});

test('there is nothing to sort with one agent, or one in every app', () => {
  assert.equal(roster([agent('rex/a')]).r.nextSort, undefined);
  const two = [agent('rex/a'), agent('claude/b')];
  assert.equal(roster(two, { grouped: true }).r.nextSort, undefined);
});

test('App sorts by the name on the key and keeps the order inside an app', () => {
  const f = roster(
    ['rex/2', 'codex/1', 'herdr/1', 'rex/1', 'claude/1'].map((id) => agent(id)),
  );
  f.sort('app');
  assert.deepEqual(f.ids(), [
    'claude/1',
    'codex/1',
    'herdr/1',
    'rex/2',
    'rex/1',
  ]);
});

test('Status puts waiting agents first, and moves nothing afterwards', () => {
  const states = [
    'unknown',
    'ready',
    'working',
    'done',
    'error',
    'question',
    'approval',
  ];
  const agents = states.map((state) => agent('rex/' + state, { state }));
  const f = roster(agents);
  f.sort('status');
  const sorted = [
    'question',
    'approval',
    'error',
    'done',
    'working',
    'ready',
    'unknown',
  ].map((state) => 'rex/' + state);
  assert.deepEqual(f.ids(), sorted);
  f.look({ agents: agents.map((a) => ({ ...a, state: 'working' })) });
  assert.deepEqual(f.ids(), sorted);
});

test('an agent that cannot be read keeps its folder and sorts last by status', () => {
  const agents = [
    agent('rex/a', { folder: 'zoo', state: 'question' }),
    agent('rex/b', { folder: 'app' }),
  ];
  const f = roster(agents, { grouped: true });
  f.look({ agents: [agents[1]], uncertain: new Set(['rex/a']) });
  f.sort('status');
  assert.deepEqual(f.ids(), ['rex/b', 'rex/a']);
  f.look({ agents: [agents[0]], uncertain: new Set(['rex/b']) });
  f.sort('status');
  f.sort('project');
  assert.deepEqual(f.ids(), ['rex/b', 'rex/a']);
});

test('age is how long the deck has known the agent, whatever its status did', () => {
  const [a, b, c] = ['a', 'b', 'c'].map((n) => agent('rex/' + n));
  const f = roster([a]);
  f.look({ agents: [a, b] });
  f.look({ agents: [a, b, { ...c, state: 'question' }] });
  f.sort('status');
  assert.deepEqual(f.ids(), ['rex/c', 'rex/a', 'rex/b']);
  f.look({ agents: [{ ...a, state: 'error' }, b, c] });
  f.sort('oldest');
  assert.deepEqual(f.ids(), ['rex/a', 'rex/b', 'rex/c']);
  f.sort('youngest');
  assert.deepEqual(f.ids(), ['rex/c', 'rex/b', 'rex/a']);
});

test('agents of the same age keep their order, oldest or youngest first', () => {
  const [a, b, c] = ['a', 'b', 'c'].map((n) => agent('rex/' + n));
  const f = roster([b, a]);
  f.look({ agents: [b, a, c] });
  f.sort('youngest');
  assert.deepEqual(f.ids(), ['rex/c', 'rex/b', 'rex/a']);
  f.sort('oldest');
  assert.deepEqual(f.ids(), ['rex/b', 'rex/a', 'rex/c']);
});

test('Time in Done puts the longest wait first, an unknown time after it', () => {
  const done = (id, doneAt) => agent(id, { state: 'done', doneAt });
  const f = roster([
    agent('rex/idle', { doneAt: 1 }),
    done('rex/unknown'),
    done('rex/new', 30),
    agent('rex/asks', { state: 'question' }),
    done('rex/old', 10),
  ]);
  f.sort('done');
  assert.deepEqual(f.ids(), [
    'rex/old',
    'rex/new',
    'rex/unknown',
    'rex/idle',
    'rex/asks',
  ]);
});

test('sorting in the app list keeps the app keys and sorts inside each app', () => {
  const f = roster(
    [
      agent('rex/z', { folder: 'z' }),
      agent('claude/none'),
      agent('claude/b', { folder: 'B10' }),
      agent('rex/a', { folder: 'a' }),
      agent('claude/a', { folder: 'b9' }),
    ],
    { grouped: true },
  );
  f.sort('project');
  assert.deepEqual(f.r.apps, ['rex', 'claude']);
  assert.deepEqual(f.ids(), [
    'rex/a',
    'claude/a',
    'claude/b',
    'rex/z',
    'claude/none',
  ]);
});

/** Three Rex sessions, one without a name, beside a desktop chat. */
const sessions = () => [
  agent('rex/a', place('s1', 'Web')),
  agent('claude/x'),
  agent('rex/b', place('s2')),
  agent('rex/c', { ...place('s3', 'Api'), state: 'question' }),
  agent('rex/d', place('s1', 'Web')),
];

test('an app with several sessions lists them first, and Back goes one level up', () => {
  const { r } = roster(sessions(), { grouped: true });
  assert.deepEqual(r.groups, ['rex', 'claude']);
  r.enter('rex');
  assert.ok(r.listing);
  assert.deepEqual(r.groups, ['s1', 's2', 's3']);
  assert.deepEqual(
    r.groups.map((id) => r.placeName(id)),
    ['Web', 'Session 2', 'Api'],
  );
  assert.equal(r.group('s1').count, 2);
  r.place = 's1';
  assert.deepEqual(
    r.row.map(({ id }) => id),
    ['rex/a', 'rex/d'],
  );
  r.back();
  assert.deepEqual(r.groups, ['s1', 's2', 's3']);
  r.back();
  assert.deepEqual(r.groups, ['rex', 'claude']);
  r.enter('claude');
  assert.ok(!r.listing, 'an app without sessions shows its agents');
});

test('an app shows all its agents until it is grouped by session', () => {
  const f = roster(sessions(), { grouped: true, nested: [] });
  f.r.enter('rex');
  assert.ok(!f.r.listing);
  assert.equal(f.r.row.length, 4);
  assert.ok(f.r.nestable);
  f.r.nest(true);
  assert.deepEqual(f.r.groups, ['s1', 's2', 's3']);
  f.r.place = 's1';
  f.r.nest(false);
  assert.deepEqual([f.r.place, f.r.row.length], [null, 4]);
  f.r.enter('claude');
  assert.ok(!f.r.nestable, 'a desktop app has nothing to group');
  f.r.nest(true);
  assert.ok(!f.r.listing);
});

test('sorting the session list moves its keys, and only this app', () => {
  const f = roster(sessions(), { grouped: true });
  f.r.enter('rex');
  f.sort('session');
  assert.deepEqual(f.r.groups, ['s3', 's2', 's1']);
  // A session keeps its number when it moves.
  assert.equal(f.r.placeName('s2'), 'Session 2');
  assert.equal(f.ids()[1], 'claude/x');
  f.r.place = 's1';
  f.sort('oldest');
  assert.deepEqual(
    f.r.row.map(({ id }) => id),
    ['rex/a', 'rex/d'],
  );
  f.r.back();
  assert.deepEqual(f.r.groups, ['s3', 's2', 's1']);
});

test('a session that appears or empties never replaces the open row', () => {
  const [a, , , c] = sessions();
  const f = roster([a], { grouped: true });
  f.r.enter('rex');
  assert.ok(!f.r.listing);
  f.look({ agents: [a, c] });
  assert.ok(!f.r.listing, 'still its agents');
  assert.equal(f.r.row.length, 2);
  f.r.enter('rex');
  assert.ok(f.r.listing);
  f.r.place = 's3';
  f.look({ agents: [a] });
  assert.equal(f.r.row.length, 1, 'the closed agent keeps its key');
  f.r.collapse();
  assert.deepEqual(f.r.groups, ['s1']);
  f.look({ agents: [] });
  f.r.collapse();
  assert.equal(f.r.open, null);
});

test('the row follows an agent into its session, and a list stays a list', () => {
  const { r } = roster(sessions(), { grouped: true });
  r.reveal('rex/c', false);
  assert.equal(r.open, null, 'the app list stays');
  r.reveal('rex/c', true);
  assert.deepEqual([r.open, r.place], ['rex', 's3']);
  r.reveal('rex/d', false);
  assert.equal(r.place, 's1');
  r.back();
  r.reveal('rex/c', false);
  assert.ok(r.listing, 'the session list stays');
  r.reveal('claude/x', false);
  assert.deepEqual([r.open, r.place], ['claude', null]);
  r.reveal('rex/b', false);
  assert.deepEqual([r.open, r.place], ['rex', 's2']);
});

test('a number is never given to a second session', () => {
  const unnamed = (n) => agent('rex/' + n, place('s' + n));
  const f = roster([unnamed(1), unnamed(2)], { grouped: true });
  f.look({ agents: [unnamed(2)] });
  f.r.collapse();
  f.look({ agents: [unnamed(2), unnamed(3)] });
  assert.equal(f.r.placeName('s2'), 'Session 2');
  assert.equal(f.r.placeName('s3'), 'Session 3');
});

test('sorting keeps the page, and Attention goes on from the last visit', () => {
  const asks = (n) =>
    agent('rex/' + n, { state: 'question', attentionId: 'q' + n });
  const f = roster([...'gfedcba'].map(asks));
  f.r.page = 1;
  f.r.lastAttention = 'rex/f';
  f.r.sort('oldest', () => '');
  assert.equal(f.r.page, 1);
  assert.equal(f.r.lastAttention, 'rex/f');
  assert.equal(f.r.attention(null).agent.id, 'rex/e');
});
