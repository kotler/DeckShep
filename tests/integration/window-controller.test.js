const { test } = require('node:test');
const assert = require('node:assert/strict');
const { WindowController } = require('../../src/app/window-controller');
const { GuardPipeline } = require('../../src/guards/pipeline');

/** A platform with named apps and chats, and no window addresses to report. */
function deck(scope, terminals = []) {
  const calls = [],
    frames = new Map();
  let clock = 0;
  const chat = (provider, name, terminal) => ({
    id: (terminal ?? provider + '-app') + '/' + name,
    ...(terminal ? { terminal } : {}),
    binding: name,
    members: [name],
    provider,
    project: name,
    surface: 'chat',
    state: 'ready',
    attentionId: null,
  });
  const agents = [
    chat('claude', 'one'),
    chat('claude', 'two'),
    chat('codex', 'three'),
    ...terminals.map(([app, provider, name]) => chat(provider, name, app)),
  ];
  const ids = new Set(agents.map((agent) => agent.id));
  const source = {
    scope,
    sorts: scope === 'mac',
    revision: 0,
    generation: 1,
    addresses: new Map(),
    active: null,
    snapshot: async () => ({
      groupByApp: source.grouped,
      nestedApps: new Set(source.nested),
      instance: 'desktop',
      windows: new Set(agents.map((agent) => agent.id)),
      focusable: ids,
      active: source.active,
      agents: agents.map((agent) => ({ ...agent })),
      live: new Set(agents.flatMap((agent) => agent.members)),
      unmatched: 0,
    }),
    grouped: false,
    nested: ['rex'],
    ...(scope === 'mac' && {
      groupInside(app, on, check) {
        check();
        source.nested = on ? [app] : [];
      },
    }),
    focus: async (target, check) => {
      check();
      calls.push(target.stableId + '/' + target.conversation);
      source.active = calls.at(-1);
    },
    toggleGroups(expected, check) {
      check();
      source.grouped = !expected;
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
  const tap = async (k) => {
    clock += 351;
    app.keyDown('k' + k);
    await app.keyUp('k' + k);
  };
  const wait = (ms = 351) => (clock += ms);
  return { app, agents, calls, frames, source, tap, wait };
}

test('chats from two apps share one row on a desktop without window addresses', async () => {
  const f = deck('omarchy');
  await f.app.refresh();
  for (const [key, name] of ['one', 'two', 'three'].entries())
    assert.match(f.frames.get('k' + key), new RegExp('>' + name + '</text>'));
  await f.tap(1);
  assert.deepEqual(f.calls, ['claude-app/two']);
  // Next continues into the other app.
  await f.tap(5);
  assert.deepEqual(f.calls, ['claude-app/two', 'codex-app/three']);
  f.agents[0].state = 'approval';
  f.agents[0].attentionId = 'request';
  await f.app.refresh();
  await f.tap(9);
  assert.equal(f.calls.at(-1), 'claude-app/one');
  assert.equal(f.calls.length, 3);
});

const inTerminals = [
  ['rex', 'claude', 'four'],
  ['rex', 'codex', 'five'],
  ['herdr', 'claude', 'six'],
];
const shows = (f, key, ...lines) => {
  for (const line of lines)
    assert.match(f.frames.get('k' + key), new RegExp('>' + line + '</text>'));
};

test('an agent in a terminal app is named after that app, not its provider', async () => {
  const f = deck('mac', inTerminals);
  await f.app.refresh();
  shows(f, 0, 'one', 'Claude app');
  shows(f, 3, 'four', 'Rex');
  shows(f, 4, 'five', 'Rex');
  await f.tap(6);
  shows(f, 0, 'six', 'Herdr');
  await f.tap(0);
  assert.deepEqual(f.calls, ['herdr/six']);
});

test('grouping by app keeps a terminal app apart from the desktop apps', async () => {
  const f = deck('mac', inTerminals);
  await f.app.refresh();
  await f.tap(8);
  shows(f, 0, 'Claude', '2 agents');
  shows(f, 1, 'Codex', '1 agent');
  shows(f, 2, 'Rex', '2 agents');
  shows(f, 3, 'Herdr', '1 agent');
  await f.tap(2);
  shows(f, 0, 'four');
  shows(f, 1, 'five');
  shows(f, 2, 'No agent');
  shows(f, 5, 'Back', 'Rex');
  await f.tap(1);
  assert.deepEqual(f.calls, ['rex/five']);
  // Attention follows an agent into its own app's group.
  f.agents[5].state = 'question';
  f.agents[5].attentionId = 'request';
  await f.app.refresh();
  await f.tap(9);
  assert.equal(f.calls.at(-1), 'herdr/six');
  shows(f, 5, 'Back', 'Herdr');
  shows(f, 0, 'six');
});

const shown = (f, count = 5) =>
  Array.from(
    { length: count },
    (_, k) => />([^<]*)<\/text>/.exec(f.frames.get('k' + k))[1],
  );

test('the Collapse key sorts while there are no gaps, one order per press', async () => {
  const f = deck('mac', inTerminals.slice(0, 2));
  f.agents.reverse();
  f.agents[3].state = 'error';
  await f.app.refresh();
  assert.deepEqual(shown(f), ['five', 'four', 'three', 'two', 'one']);
  shows(f, 7, 'Sort by', 'App');
  await f.tap(7);
  assert.deepEqual(shown(f), ['two', 'one', 'three', 'five', 'four']);
  shows(f, 7, 'Sort by', 'Status');
  // Later changes move nothing, and the next press sorts by what is true then.
  f.agents[0].state = 'error';
  f.agents[3].state = 'ready';
  await f.app.refresh();
  assert.deepEqual(shown(f), ['two', 'one', 'three', 'five', 'four']);
  await f.tap(7);
  assert.deepEqual(shown(f), ['five', 'two', 'one', 'three', 'four']);
  shows(f, 7, 'Sort by', 'Age');
  assert.deepEqual(f.calls, []);
});

test('Omarchy keeps a blank key where the Mac profile sorts', async () => {
  const f = deck('omarchy');
  await f.app.refresh();
  assert.doesNotMatch(f.frames.get('k7'), /<text/);
});

test('a press meant to sort never collapses, and the other way round', async () => {
  const f = deck('mac', inTerminals.slice(0, 2));
  await f.app.refresh();
  const press = async (change) => {
    f.wait();
    f.app.keyDown('k7');
    change();
    await f.app.refresh();
    await f.app.keyUp('k7');
    f.wait(2000);
    await f.app.refresh();
  };
  let gone;
  const before = shown(f);
  await press(() => ([gone] = f.agents.splice(1, 1)));
  assert.deepEqual(shown(f), before.with(1, 'Closed'));
  shows(f, 7, 'Collapse', '1 gap');
  await press(() => f.agents.splice(1, 0, gone));
  assert.deepEqual(shown(f), before);
  shows(f, 7, 'Sort by', 'App');
});

test('a press for one order never applies another, nor an old row', async () => {
  const f = deck('mac', inTerminals.slice(0, 2));
  f.agents.reverse();
  await f.app.refresh();
  const before = shown(f);
  f.wait();
  // The order on the key is captured when the key goes down.
  f.app.keyDown('k7');
  f.app.roster.sorted = 'app';
  await f.app.refresh();
  await f.app.keyUp('k7');
  assert.deepEqual(shown(f), before);
  f.app.roster.sorted = null;
  await f.app.refresh();
  f.wait(2000);
  // An agent key pressed together with Sort must not open what replaced it.
  f.app.keyDown('k7');
  f.app.keyDown('k0');
  await f.app.keyUp('k7');
  await f.app.keyUp('k0');
  assert.notEqual(shown(f)[0], before[0]);
  assert.deepEqual(f.calls, []);
  // The second half of a double tap is too early.
  const sorted = f.app.roster.sorted;
  f.wait(100);
  f.app.keyDown('k7');
  await f.app.keyUp('k7');
  assert.equal(f.app.roster.sorted, sorted);
});

const inPlaces = async () => {
  const f = deck('mac', [
    ['rex', 'claude', 'four'],
    ['rex', 'codex', 'five'],
    ['rex', 'claude', 'six'],
  ]);
  for (const [n, id, name] of [
    [3, 'rex/web', 'Web'],
    [4, 'rex/api', 'Api'],
    [5, 'rex/web', 'Web'],
  ])
    f.agents[n].place = { id, name };
  await f.app.refresh();
  await f.tap(8);
  await f.tap(2);
  return f;
};

test('Rex opens to its sessions, a session to its agents, and Back returns', async () => {
  const f = await inPlaces();
  shows(f, 0, 'Web', '2 agents');
  shows(f, 1, 'Api', '1 agent');
  shows(f, 2, 'No agent');
  shows(f, 5, 'Back', 'Rex');
  await f.tap(0);
  assert.deepEqual(shown(f, 3), ['four', 'six', 'No agent']);
  shows(f, 5, 'Back', 'Web');
  assert.deepEqual(f.calls, [], 'opening a group moves no focus');
  await f.tap(1);
  assert.deepEqual(f.calls, ['rex/six']);
  await f.tap(5);
  assert.match(f.frames.get('k0'), /selected/, 'the dot is on its session');
  assert.doesNotMatch(f.frames.get('k1'), /selected/);
  // Attention opens the session of the agent it visits.
  Object.assign(f.agents[4], { state: 'question', attentionId: 'request' });
  await f.app.refresh();
  await f.tap(9);
  shows(f, 5, 'Back', 'Api');
  shows(f, 0, 'five');
  await f.tap(5);
  await f.tap(5);
  shows(f, 2, 'Rex', '3 agents');
});

test('Rex keeps its Group key, and a press does only what the key showed', async () => {
  const f = await inPlaces();
  shows(f, 8, 'Show all', 'Rex agents');
  await f.tap(8);
  assert.deepEqual(shown(f, 3), ['four', 'five', 'six']);
  assert.deepEqual(f.source.nested, []);
  shows(f, 5, 'Back', 'Rex');
  shows(f, 8, 'Group', 'by session');
  // The other session closes, so there is nothing left to group.
  f.wait();
  f.app.keyDown('k8');
  f.agents[4].place = f.agents[3].place;
  await f.app.refresh();
  await f.app.keyUp('k8');
  assert.deepEqual(f.source.nested, []);
  assert.deepEqual(shown(f, 3), ['four', 'five', 'six']);
  f.wait(2000);
  await f.app.refresh();
  assert.doesNotMatch(f.frames.get('k8'), /<text/);
  assert.deepEqual(f.calls, []);
});

test('a grouped app with one session left can still show all its agents', async () => {
  const f = await inPlaces();
  f.agents[4].place = f.agents[3].place;
  await f.app.refresh();
  shows(f, 0, 'Web', '3 agents');
  shows(f, 8, 'Show all', 'Rex agents');
  await f.tap(8);
  assert.deepEqual(shown(f, 3), ['four', 'five', 'six']);
  assert.deepEqual(f.source.nested, []);
});

test('Next on the app list shows all agents again and keeps stepping', async () => {
  const f = deck('mac', inTerminals);
  await f.app.refresh();
  await f.tap(8);
  shows(f, 0, 'Claude', '2 agents');
  const { focus } = f.source;
  f.source.focus = async () => {
    throw Error('Focus refused');
  };
  await f.tap(5);
  assert.equal(f.source.grouped, true, 'a refused jump keeps the groups');
  shows(f, 0, 'Claude', '2 agents');
  f.source.focus = focus;
  f.wait(2000);
  await f.app.refresh();
  await f.tap(5);
  assert.equal(f.source.grouped, false);
  assert.equal(f.calls.length, 1);
  shows(f, 5, 'Next agent');
  shows(f, 8, 'Group', 'by app');
  const name = f.calls[0].split('/')[1];
  const dot = [0, 1, 2, 3, 4].filter((key) =>
    /selected/.test(f.frames.get('k' + key)),
  );
  assert.equal(dot.length, 1);
  shows(f, dot[0], name);
  await f.tap(5);
  await f.tap(5);
  assert.equal(new Set(f.calls).size, 3, f.calls.join());
});

test('Next still reports its jump when the groups cannot be saved or read', async () => {
  const f = deck('mac', inTerminals);
  await f.app.refresh();
  await f.tap(8);
  const { toggleGroups, focus, snapshot } = f.source;
  f.source.toggleGroups = () => {
    throw Error('Settings locked');
  };
  await f.tap(5);
  assert.equal(f.calls.length, 1);
  assert.doesNotMatch(f.frames.get('k5'), />unknown</);
  await f.tap(5); // Back, because the agent's app is open.
  f.source.toggleGroups = toggleGroups;
  // An accepted request ungroups even if the next reading fails.
  f.source.focus = async (...args) => {
    await focus(...args);
    f.source.snapshot = async () => {
      f.source.snapshot = snapshot;
      throw Error('Unavailable');
    };
    return 'requested';
  };
  await f.tap(5);
  assert.equal(f.calls.length, 2);
  assert.equal(f.source.grouped, false);
  await f.app.refresh();
  shows(f, 8, 'Group', 'by app');
});

test('a second tap on Back never jumps to the next agent', async () => {
  const f = await inPlaces();
  await f.tap(5);
  shows(f, 5, 'Next agent');
  f.wait(200);
  f.app.keyDown('k5');
  await f.app.keyUp('k5');
  assert.deepEqual(f.calls, []);
});

test('a list of sessions shows no control of the agent with the dot', async () => {
  const f = await inPlaces();
  f.source.active = 'rex/four';
  f.source.replies = {
    keys: () => [
      { action: 'queue', key: 'a', icon: 'queue', lines: ['Queue'] },
    ],
  };
  f.app.appear('k10', 10);
  await f.app.refresh();
  assert.match(f.frames.get('k0'), /selected/, 'the dot is on its session');
  assert.doesNotMatch(f.frames.get('k10'), /<text/);
  await f.tap(0);
  shows(f, 10, 'Queue');
  await f.tap(5);
  assert.doesNotMatch(f.frames.get('k10'), /<text/);
});

test('Omarchy keeps Back on the Group key', async () => {
  const f = deck('omarchy');
  await f.app.refresh();
  await f.tap(8);
  await f.tap(0);
  shows(f, 5, 'Next agent');
  shows(f, 8, 'Back', 'Claude');
});

test('the Sort key orders the sessions of the open app', async () => {
  const f = await inPlaces();
  shows(f, 7, 'Sort by', 'Project');
  await f.tap(7);
  shows(f, 7, 'Sort by', 'Session');
  await f.tap(7);
  assert.deepEqual(shown(f, 2), ['Api', 'Web']);
  await f.tap(1);
  assert.deepEqual(shown(f, 2), ['four', 'six']);
});

test('sessions can be grouped even when Rex is the only app', async () => {
  const f = deck('mac', inTerminals.slice(0, 2));
  f.agents.splice(0, 3);
  await f.app.refresh();
  assert.doesNotMatch(f.frames.get('k8'), /<text/);
  for (const [n, agent] of f.agents.entries()) agent.place = { id: 'rex/' + n };
  await f.app.refresh();
  shows(f, 8, 'Group', 'by app');
  await f.tap(8);
  await f.tap(0);
  shows(f, 0, 'Session 1', '1 agent');
  shows(f, 1, 'Session 2', '1 agent');
});

test('a press on a session is refused once the row shows something else', async () => {
  const f = await inPlaces();
  f.wait();
  f.app.keyDown('k0');
  f.app.keyDown('k1');
  await f.app.keyUp('k0');
  await f.app.keyUp('k1');
  assert.equal(f.app.roster.place, 'rex/web');
  assert.deepEqual(f.calls, []);
});

test('a controller cannot focus anything until the guards allow its scope', async () => {
  for (const scope of ['rex', 'herdr-app', 'unlisted', undefined]) {
    const f = deck(scope);
    await f.app.refresh();
    await f.tap(1);
    assert.deepEqual(f.calls, [], String(scope));
    assert.match(f.frames.get('k1'), />Press<\/text>/);
  }
});

test('a window press belongs to the scope that showed it', () => {
  const current = {
    visible: true,
    scope: 'omarchy',
    visibility: 0,
    generation: 1,
    backendKey: 'omarchy',
    page: 0,
    stamp: '1',
  };
  const target = { instance: 'desktop', stableId: 'app', conversation: 'one' };
  const context = { ...current, target, action: 'tile', armedAt: 0 };
  const guards = new GuardPipeline(() => current);
  assert.ok(guards.issue(context, target, 1));
  assert.throws(
    () => guards.issue({ ...context, scope: 'rex' }, target, 1),
    /Profile changed/,
  );
  assert.throws(
    () => guards.issue({ ...context, backendKey: 'rex' }, target, 1),
    /Controller changed/,
  );
});
