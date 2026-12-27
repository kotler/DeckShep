const { test } = require('node:test');
const assert = require('node:assert/strict');
const { WindowController } = require('../../src/app/window-controller');
const { GuardPipeline } = require('../../src/guards/pipeline');

/** A platform with named apps and chats, and no window addresses to report. */
function deck(scope, terminals = [], style = 'signal', shows = {}) {
  const calls = [],
    images = [],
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
        if (frame.event !== 'setImage') return;
        const [, data] = frame.payload.image.split(',');
        const image = Buffer.from(data, 'base64').toString();
        frames.set(frame.context, image);
        images.push([frame.context, image]);
      },
    },
    () => clock,
    () => shows.animated !== false,
    () => (typeof style === 'function' ? style() : style),
    () => shows.shep === true,
  );
  for (let k = 0; k < 10; k++) app.appear('k' + k, k);
  const tap = async (k) => {
    clock += 351;
    app.keyDown('k' + k);
    await app.keyUp('k' + k);
  };
  const wait = (ms = 351) => (clock += ms);
  return { app, agents, calls, frames, images, source, tap, wait };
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

test('an Omarchy theme change redraws the key and retires a captured press', async () => {
  let style = 'quiet';
  const f = deck('omarchy', [], () => style, { animated: false });
  await f.app.refresh();
  assert.doesNotMatch(f.frames.get('k0'), /id="state-band"/);
  f.wait();
  f.app.keyDown('k5');
  style = 'band';
  await f.app.refresh();
  assert.match(f.frames.get('k0'), /id="state-band"/);
  await f.app.keyUp('k5');
  assert.deepEqual(f.calls, []);
  await f.tap(5);
  assert.equal(f.calls.length, 1);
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
  shows(f, 7, 'Sort by', 'Oldest');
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

const flush = () => new Promise((resolve) => setImmediate(resolve));
/** What a themed key says about its press. */
const mark = (image) =>
  /press-in/.test(image)
    ? 'in'
    : /press-arc/.test(image)
      ? 'arc'
      : (/>(Checking|Pending)</.exec(image)?.[1] ?? '');
/** A themed deck whose timers run on the same clock as its presses. */
async function timed(t, terminals = [], shows = {}) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = deck('mac', terminals, 'quiet', shows);
  await f.app.refresh();
  f.wait();
  f.images.length = 0;
  /** Waits for a promise that the test settles. */
  const hold = (name) => {
    const original = f.source[name];
    let release;
    const gate = new Promise((resolve) => (release = resolve));
    f.source[name] = async (...args) => {
      await gate;
      return original(...args);
    };
    return () => {
      f.source[name] = original;
      release();
    };
  };
  const pass = (ms) => {
    f.wait(ms);
    t.mock.timers.tick(ms);
  };
  const sent = (key) =>
    f.images.filter(([id]) => id === 'k' + key).map(([, image]) => mark(image));
  return { ...f, hold, pass, sent, mark: (k) => mark(f.frames.get('k' + k)) };
}

test('a press is marked at once, then waits with an arc and with words', async (t) => {
  const f = await timed(t);
  const plain = f.frames.get('k1');
  const read = f.hold('snapshot');
  f.app.keyDown('k1');
  // Synchronously, so no reading or animation can hold it up.
  assert.deepEqual(f.sent(1), ['in']);
  assert.equal(
    f.frames.get('k1').replace(/<g id="press-in"[^>]*>(.*)<\/g>/s, '$1'),
    plain,
    'the title, state and dot stay',
  );
  const done = f.app.keyUp('k1');
  await flush();
  f.pass(199);
  f.app.animate();
  assert.equal(f.mark(1), 'in');
  f.pass(2);
  assert.equal(f.mark(1), 'arc');
  // A second press of the same key does nothing and does not start the wait again.
  f.app.keyDown('k1');
  void f.app.keyUp('k1');
  f.pass(798);
  f.app.animate();
  assert.equal(f.mark(1), 'arc');
  f.pass(2);
  assert.equal(f.mark(1), 'Checking', 'nothing was sent yet');
  const { focus } = f.source;
  let arrive;
  f.source.focus = async (target, check) => {
    check();
    await new Promise((resolve) => (arrive = resolve));
    return focus(target, () => {});
  };
  read();
  while (!arrive) await flush();
  assert.equal(f.mark(1), 'Pending', 'the app was asked');
  assert.deepEqual(f.calls, []);
  arrive();
  await done;
  assert.deepEqual(f.calls, ['claude-app/two']);
  // Each mark is one image, and the image with the dot has no mark.
  assert.deepEqual(f.sent(1), ['in', 'arc', 'Checking', 'Pending', '']);
  assert.match(f.frames.get('k1'), /selected-agent/);
  const { length } = f.images;
  f.pass(5000);
  assert.equal(f.images.length, length, 'no timer is left');
});

test('an app that comes forward before its chat keeps the mark until the dot', async (t) => {
  const f = await timed(t);
  f.source.confirmWithin = 60_000;
  f.source.focus = async (target, check) => {
    check();
    f.source.active = target.stableId; // Its window, before the chat.
  };
  f.app.keyDown('k1');
  const done = f.app.keyUp('k1');
  for (let n = 0; n < 5; n++) await flush();
  f.pass(300);
  await f.app.refresh(true);
  assert.equal(f.mark(1), 'arc');
  f.pass(800);
  await f.app.refresh(true);
  assert.equal(f.mark(1), 'Pending');
  f.source.active = 'claude-app/two';
  await f.app.refresh(true);
  assert.match(f.frames.get('k1'), /selected-agent/);
  assert.equal(f.mark(1), '');
  let finished = false;
  void done.then(() => (finished = true));
  while (!finished) {
    f.pass(60);
    await flush();
  }
  assert.deepEqual(f.sent(1), ['in', 'arc', 'Pending', '']);
});

test('the dot of a Rex agent arrives in one image, without the mark', async (t) => {
  const f = await timed(t, inTerminals);
  // Like Rex, whose agents can be pressed from any view.
  for (const agent of f.agents) if (agent.terminal) agent.viewStamp = 'view';
  await f.app.refresh();
  f.wait();
  f.images.length = 0;
  f.app.keyDown('k3');
  await f.app.keyUp('k3');
  assert.deepEqual(f.calls, ['rex/four']);
  assert.deepEqual(f.sent(3), ['in', '']);
  assert.match(f.frames.get('k3'), /selected-agent/);
});

test('a quick press sends its mark and its result, and nothing between', async (t) => {
  const f = await timed(t);
  await f.tap(8);
  assert.deepEqual(f.sent(8), ['in', '']);
  shows(f, 8, 'Show all', 'agents');
  f.images.length = 0;
  await f.tap(0);
  shows(f, 5, 'Back', 'Claude');
  assert.deepEqual(f.sent(0), ['in', '']);
});

test('a key with a hold is marked while it is held, and waits from its release', async (t) => {
  const f = await timed(t);
  const read = f.hold('snapshot');
  f.app.keyDown('k5');
  f.pass(449);
  assert.equal(f.mark(5), 'in');
  const done = f.app.keyUp('k5');
  f.pass(199);
  assert.equal(f.mark(5), 'in');
  f.pass(2);
  assert.equal(f.mark(5), 'arc');
  read();
  await done;
  assert.equal(f.calls.length, 1);
  assert.deepEqual(f.sent(5), ['in', 'arc', '']);
});

test('a refusal replaces the mark', async (t) => {
  const f = await timed(t);
  const read = f.hold('snapshot');
  f.app.keyDown('k1');
  const done = f.app.keyUp('k1');
  await flush();
  f.pass(2001);
  assert.equal(f.mark(1), 'Checking');
  read();
  await done;
  shows(f, 1, 'Press', 'again');
  assert.equal(f.mark(1), '');
  assert.deepEqual(f.calls, []);
});

test('a newer state or another agent drops the mark for good', async (t) => {
  for (const change of [
    (f) => Object.assign(f.agents[1], { state: 'question', attentionId: 'q' }),
    (f) => f.agents.splice(1, 1),
  ]) {
    const f = await timed(t);
    f.source.focus = async () => {
      change(f);
      await f.app.refresh(true);
      assert.equal(f.mark(1), '');
      f.images.length = 0;
      f.pass(1500);
      assert.deepEqual(f.sent(1), [], 'an old timer cannot mark the new face');
      throw Error('Focus refused');
    };
    f.app.keyDown('k1');
    assert.equal(f.mark(1), 'in');
    await f.app.keyUp('k1');
    shows(f, 1, 'Press', 'again');
    t.mock.timers.reset();
  }
});

test('a press that waits for another one is marked, and says Pending', async (t) => {
  const f = await timed(t);
  const read = f.hold('snapshot');
  f.app.keyDown('k0');
  void f.app.keyUp('k0');
  await flush();
  f.app.keyDown('k8');
  const done = f.app.keyUp('k8');
  assert.deepEqual([f.mark(0), f.mark(8)], ['in', 'in']);
  f.pass(1001);
  assert.deepEqual([f.mark(0), f.mark(8)], ['Checking', 'Pending']);
  read();
  await done;
  assert.deepEqual([f.mark(0), f.mark(8)], ['', '']);
});

test('a key that leaves the deck takes its mark along', async (t) => {
  const f = await timed(t);
  const read = f.hold('snapshot');
  f.app.keyDown('k1');
  const done = f.app.keyUp('k1');
  f.app.disappear('k1');
  f.app.appear('k1', 1);
  f.images.length = 0;
  f.pass(1500);
  assert.deepEqual(f.sent(1), []);
  read();
  await done;
  assert.equal(f.mark(1), '');
  assert.deepEqual(f.calls, []);
});

test('Omarchy keeps its own ring', async () => {
  const f = deck('omarchy');
  await f.app.refresh();
  f.wait();
  f.app.keyDown('k1');
  assert.equal(mark(f.frames.get('k1')), '');
  await f.app.keyUp('k1');
});

const MINUTE = 60_000;
const drawn = (image) => /<g id="shep"/.test(image);
/** Two of three agents work, the first since before the second. Shep may come. */
async function working(t, terminals = []) {
  const shows = { shep: true };
  const f = await timed(t, terminals, shows);
  const [one, two] = f.agents;
  one.state = 'working';
  await f.app.refresh();
  f.wait(1000);
  two.state = 'working';
  await f.app.refresh();
  const visible = () =>
    [...f.frames].flatMap(([id, image]) => (drawn(image) ? [id] : []));
  const tick = (ms) => {
    f.pass(ms);
    f.app.animate();
  };
  /** The whole visit, in the steps of its own timer. */
  const watch = () => {
    f.images.length = 0;
    for (let i = 0; i < 14; i++) f.pass(125);
    return f.images.filter(([, image]) => drawn(image));
  };
  return { ...f, shows, one, two, visible, tick, watch };
}
/** Keeps one new task old enough for a visit, as soon as the gap allows it. */
async function another(f, agent) {
  agent.state = 'ready';
  await f.app.refresh();
  agent.state = 'working';
  await f.app.refresh();
  f.tick(5 * MINUTE);
}

test('Shep visits the agent that has worked longest, after a minute, for 14 poses', async (t) => {
  const f = await working(t);
  f.tick(MINUTE - 1001);
  assert.deepEqual(f.visible(), []);
  const plain = f.frames.get('k0');
  f.tick(1);
  assert.deepEqual(f.visible(), ['k0']);
  const poses = f.watch();
  assert.ok(poses.length > 8, 'he moves');
  assert.ok(poses.every(([id]) => id === 'k0'));
  // Nothing else moved, so the visit stays within ten images a second.
  assert.ok(f.images.length <= 14);
  assert.ok(f.images.every(([id]) => id === 'k0'));
  assert.deepEqual(f.visible(), []);
  const dots = (image) =>
    image.replace(/<circle cx="[^"]*" cy="[^"]*" r="3.6"/g, '');
  assert.equal(dots(f.frames.get('k0')), dots(plain));
});

test('Shep keeps five minutes between visits and comes once per task', async (t) => {
  const f = await working(t);
  f.tick(MINUTE);
  f.watch();
  f.tick(5 * MINUTE - 1751);
  assert.deepEqual(f.visible(), []);
  f.tick(1);
  assert.deepEqual(f.visible(), ['k1'], 'the first task had its visit');
  f.watch();
  f.tick(20 * MINUTE);
  assert.deepEqual(f.visible(), []);
  // A question interrupts a task, but the same task goes on after it.
  f.one.state = 'question';
  await f.app.refresh();
  f.one.state = 'working';
  await f.app.refresh();
  f.tick(20 * MINUTE);
  assert.deepEqual(f.visible(), []);
  await another(f, f.one);
  assert.deepEqual(f.visible(), ['k0']);
});

test('the third visit is the sheep alone, and an approval replaces it at once', async (t) => {
  const f = await working(t);
  // Wool and coat are colours that only one of the two has.
  const [WOOL, COAT] = [/#ffefcd/, /#7a91ba/];
  f.tick(MINUTE);
  const scenes = [f.watch()];
  for (let visit = 2; visit <= 6; visit++) {
    f.two.state = 'ready';
    await another(f, f.one);
    assert.deepEqual(f.visible(), ['k0']);
    if (visit < 6) scenes.push(f.watch());
  }
  assert.deepEqual(
    scenes.map((poses) =>
      [WOOL, COAT].map((color) => poses.some(([, image]) => color.test(image))),
    ),
    [1, 2, 3, 4, 5].map((visit) => [visit === 3, visit !== 3]),
  );
  for (let i = 0; i < 6; i++) f.pass(125);
  f.images.length = 0;
  f.two.state = 'approval';
  f.two.attentionId = 'request';
  await f.app.refresh();
  assert.ok(f.images.length);
  assert.ok(f.images.every(([, image]) => !drawn(image)));
  assert.match(f.frames.get('k1'), />Approval</);
  f.two.state = 'ready';
  f.two.attentionId = null;
  await f.app.refresh();
  f.tick(4 * MINUTE);
  assert.deepEqual(f.visible(), [], 'no replay');
});

for (const [what, end] of [
  ['a press on another key', (f) => f.app.keyDown('k2')],
  ['a press on its own key', (f) => f.app.keyDown('k0')],
  ['a press on a blank key', (f) => f.app.keyDown('k7')],
  ['its setting', (f) => ((f.shows.shep = false), f.app.animate())],
  [
    'the animation switch',
    (f) => ((f.shows.animated = false), f.app.animate()),
  ],
  ['a key that leaves', (f) => f.app.disappear('k4')],
  ['a key that arrives', (f) => f.app.appear('k4', 4)],
  ['the end of its task', (f) => ((f.one.state = 'ready'), f.app.refresh())],
  [
    'an error elsewhere',
    (f) => ((f.agents[2].state = 'error'), f.app.refresh()),
  ],
  [
    'a finished reply elsewhere',
    (f) => (
      Object.assign(f.agents[2], { state: 'done', attentionId: 'reply' }),
      f.app.refresh()
    ),
  ],
  [
    'a new agent in its place',
    (f) => ((f.one.binding = 'other'), f.app.refresh()),
  ],
  ['the dot', (f) => ((f.source.active = 'claude-app/two'), f.app.refresh())],
  [
    'a lost connection',
    (f) => (
      (f.source.snapshot = async () => {
        throw Error('gone');
      }),
      f.app.refresh()
    ),
  ],
])
  test(`${what} ends Shep's visit at once, and it does not start again`, async (t) => {
    const f = await working(t);
    f.tick(MINUTE);
    f.pass(500);
    assert.deepEqual(f.visible(), ['k0']);
    f.images.length = 0;
    await end(f);
    assert.deepEqual(f.visible(), []);
    assert.ok(f.images.every(([, image]) => !drawn(image)));
    f.tick(2 * MINUTE);
    assert.deepEqual(f.visible(), []);
  });

for (const [what, set] of [
  ['its setting is off', (f) => (f.shows.shep = false)],
  ['animations are off', (f) => (f.shows.animated = false)],
  ['an agent has an error', (f) => (f.agents[2].state = 'error')],
  ['an agent waits for an answer', (f) => (f.agents[2].state = 'question')],
  ['the row lists apps', (f) => (f.source.grouped = true)],
])
  test(`Shep stays away while ${what}`, async (t) => {
    const f = await working(t);
    set(f);
    await f.app.refresh();
    f.tick(10 * MINUTE);
    assert.deepEqual(f.visible(), []);
  });

test('a request of the agent that Shep visits arrives in one image', async (t) => {
  const f = await working(t);
  f.tick(MINUTE);
  f.pass(500);
  f.images.length = 0;
  Object.assign(f.one, { state: 'approval', attentionId: 'request' });
  await f.app.refresh();
  const sent = f.images.filter(([id]) => id === 'k0');
  assert.equal(sent.length, 1, 'no plain Working key in between');
  assert.match(sent[0][1], />Approval</);
  assert.ok(!drawn(sent[0][1]));
});

for (const [what, away] of [
  [
    'the deck was hidden',
    async (f) => {
      for (let k = 0; k < 10; k++) f.app.disappear('k' + k);
      f.wait(2 * MINUTE);
      for (let k = 0; k < 10; k++) f.app.appear('k' + k, k);
    },
  ],
  [
    'a reading failed',
    async (f) => {
      const { snapshot } = f.source;
      f.source.snapshot = async () => {
        throw Error('gone');
      };
      await f.app.refresh();
      f.source.snapshot = snapshot;
      f.wait(2 * MINUTE);
    },
  ],
])
  test(`Shep's minute starts again after ${what}`, async (t) => {
    const f = await working(t);
    await away(f);
    await f.app.refresh();
    f.tick(MINUTE - 1);
    assert.deepEqual(f.visible(), []);
    f.tick(1);
    assert.deepEqual(f.visible(), ['k0']);
  });

test("a press during Shep's visit opens the agent that the key names", async (t) => {
  const f = await working(t);
  f.tick(MINUTE);
  assert.deepEqual(f.visible(), ['k0']);
  f.app.keyDown('k0');
  assert.deepEqual(f.visible(), []);
  assert.equal(f.mark(0), 'in');
  await f.app.keyUp('k0');
  assert.deepEqual(f.calls, ['claude-app/one']);
});

/** Why a key moves, if it does. */
const cueOf = (image) => /<g id="cue-(\w+)"/.exec(image)?.[1] ?? '';
/** A themed deck of three working agents, and the keys that move. */
async function cued(t, terminals = [], shows = {}) {
  const f = await timed(t, terminals, shows);
  for (const agent of f.agents) agent.state = 'working';
  await f.app.refresh();
  f.images.length = 0;
  const set = async (n, state, attentionId = `${state}-${n}`) => {
    Object.assign(f.agents[n], {
      state,
      attentionId: ['working', 'ready'].includes(state) ? null : attentionId,
    });
    await f.app.refresh();
  };
  const cues = () =>
    [...f.frames].flatMap(([id, image]) =>
      cueOf(image) ? [`${id} ${cueOf(image)}`] : [],
    );
  const step = (n = 1) => {
    for (let i = 0; i < n; i++) f.pass(100);
  };
  return { ...f, shows, set, cues, step };
}

for (const [state, kind, frames] of [
  ['question', 'waiting', 8],
  ['approval', 'waiting', 8],
  ['error', 'error', 5],
  ['done', 'done', 5],
])
  test(`a new ${state} moves once on its key, from its first image`, async (t) => {
    const f = await cued(t);
    await f.set(1, state);
    // The state and the first frame arrive together.
    assert.deepEqual(
      f.images.filter(([id]) => id === 'k1').map(([, image]) => cueOf(image)),
      [kind],
    );
    assert.deepEqual(f.cues(), ['k1 ' + kind]);
    f.images.length = 0;
    f.step(frames - 1);
    f.app.animate();
    assert.deepEqual(f.cues(), ['k1 ' + kind]);
    f.step();
    assert.deepEqual(f.cues(), []);
    // Only this key moved, with at most ten images a second.
    assert.ok(f.images.every(([id]) => id === 'k1'));
    assert.ok(f.images.length <= frames);
    f.images.length = 0;
    f.step(40);
    await f.app.refresh();
    assert.deepEqual(f.sent(1), [], 'no timer is left, and no replay');
  });

test('one key moves at a time, and the more urgent news wins', async (t) => {
  const f = await cued(t);
  f.agents[0].state = 'done';
  f.agents[0].attentionId = 'reply';
  await f.set(2, 'error');
  assert.deepEqual(f.cues(), ['k2 error']);
  await f.set(1, 'approval');
  assert.deepEqual(f.cues(), ['k1 waiting']);
  await f.set(2, 'working');
  await f.set(2, 'error', 'second');
  assert.deepEqual(f.cues(), ['k1 waiting'], 'less urgent news is dropped');
  f.step(8);
  assert.deepEqual(f.cues(), [], 'and has no turn afterwards');
});

test('news of a hidden agent moves on Attention, or on nothing', async (t) => {
  const more = ['a', 'b', 'c', 'd'].map((name) => ['rex', 'claude', name]);
  const f = await cued(t, more);
  await f.set(6, 'approval');
  assert.deepEqual(f.cues(), ['k9 waiting']);
  f.step(8);
  await f.set(5, 'done');
  assert.deepEqual(f.cues(), [], 'Attention goes to the approval');
  await f.set(6, 'working');
  assert.deepEqual(f.cues(), [], 'the older reply is not new any more');
  await f.tap(6);
  assert.deepEqual(f.cues(), [], 'paging replays nothing');
});

test('in the app list, the group key moves if it shows the agent', async (t) => {
  const f = await cued(t);
  f.source.grouped = true;
  await f.app.refresh();
  await f.set(1, 'question');
  assert.deepEqual(f.cues(), ['k0 waiting']);
  f.step(8);
  await f.set(0, 'done');
  assert.deepEqual(f.cues(), [], 'its key and Attention show the question');
});

test('a group key stops moving when the request is answered', async (t) => {
  const f = await cued(t);
  f.source.grouped = true;
  await f.app.refresh();
  await f.set(1, 'question');
  f.step();
  assert.deepEqual(f.cues(), ['k0 waiting']);
  await f.set(1, 'working');
  assert.deepEqual(f.cues(), []);
});

test('less urgent news does not stop Attention, count or not', async (t) => {
  const more = ['a', 'b', 'c', 'd'].map((name) => ['rex', 'claude', name]);
  const f = await cued(t, more);
  await f.set(6, 'approval');
  f.step(2);
  await f.set(0, 'done');
  assert.match(f.frames.get('k9'), />2 total</);
  assert.deepEqual(f.cues(), ['k9 waiting']);
  f.step(6);
  assert.deepEqual(f.cues(), []);
});

test('the pop ends when the dot goes', async (t) => {
  const f = await cued(t);
  await f.set(1, 'error');
  f.step(5);
  await f.tap(9);
  assert.deepEqual(f.cues(), ['k1 arrived']);
  f.source.active = 'claude-app/one';
  await f.app.refresh();
  assert.deepEqual(f.cues(), []);
});

test('with two Rex sessions, a newly shown pane pops, an old one does not', async (t) => {
  for (const before of [undefined, 'rex/four']) {
    const f = await cued(t, [['rex', 'claude', 'four']]);
    const { snapshot } = f.source;
    let shown = before;
    f.source.snapshot = async () => ({ ...(await snapshot()), shown });
    f.source.keepsDot = true;
    await f.set(3, 'error');
    f.step(5);
    f.source.focus = async (_target, check) => {
      check();
      return 'requested';
    };
    await f.tap(9);
    assert.deepEqual(f.cues(), []);
    shown = 'rex/four';
    await f.app.refresh();
    assert.deepEqual(f.cues(), before ? [] : ['k3 arrived']);
    t.mock.timers.reset();
  }
});

for (const [what, end] of [
  ['its answer', (f) => f.set(1, 'working')],
  ['a press on its key', (f) => f.app.keyDown('k1')],
  ['a new agent', (f) => ((f.agents[1].binding = 'x'), f.app.refresh())],
  [
    'the animation switch',
    (f) => ((f.shows.animated = false), f.app.animate()),
  ],
  ['grouping', (f) => ((f.source.grouped = true), f.app.refresh())],
  ['its key leaving', (f) => (f.app.disappear('k1'), f.app.appear('k1', 1))],
  [
    'a lost connection',
    (f) => {
      const { snapshot } = f.source;
      f.source.snapshot = async () => {
        f.source.snapshot = snapshot;
        throw Error('gone');
      };
      return f.app.refresh();
    },
  ],
])
  test(`${what} drops the rest of the move, which does not start again`, async (t) => {
    const f = await cued(t);
    await f.set(1, 'question');
    f.step(2);
    assert.deepEqual(f.cues(), ['k1 waiting']);
    await end(f);
    assert.deepEqual(f.cues(), []);
    f.images.length = 0;
    f.shows.animated = true;
    f.source.grouped = false;
    f.step(8);
    await f.app.refresh();
    f.app.animate();
    assert.deepEqual(f.cues(), []);
    assert.ok(f.images.every(([, image]) => !cueOf(image)));
  });

test('what happened while the deck was hidden is no news', async (t) => {
  const f = await cued(t);
  for (let k = 0; k < 10; k++) f.app.disappear('k' + k);
  Object.assign(f.agents[1], { state: 'question', attentionId: 'q' });
  for (let k = 0; k < 10; k++) f.app.appear('k' + k, k);
  await f.app.refresh();
  assert.match(f.frames.get('k1'), />Asking</);
  assert.deepEqual(f.cues(), []);
});

test('with animation off, and on Omarchy, nothing moves', async (t) => {
  const f = await cued(t, [], { animated: false });
  await f.set(1, 'question');
  assert.deepEqual(f.cues(), []);
  const o = deck('omarchy');
  await o.app.refresh();
  Object.assign(o.agents[1], { state: 'question', attentionId: 'q' });
  await o.app.refresh();
  assert.equal(cueOf(o.frames.get('k1')), '');
});

test('a move changes no press: the key keeps its target and arming time', async (t) => {
  const f = await cued(t);
  await f.set(1, 'approval');
  f.step(4); // 400 ms after the state appeared.
  f.app.keyDown('k1');
  assert.equal(f.mark(1), 'in');
  await f.app.keyUp('k1');
  assert.deepEqual(f.calls, ['claude-app/two']);
});

test('the key pops once when Attention has arrived, and only then', async (t) => {
  const f = await cued(t);
  await f.set(1, 'approval');
  f.step(8);
  await f.tap(9);
  assert.deepEqual(f.calls, ['claude-app/two']);
  assert.match(f.frames.get('k1'), /selected-agent/);
  assert.deepEqual(f.cues(), ['k1 arrived']);
  f.step(5);
  assert.deepEqual(f.cues(), []);
  await f.tap(0);
  assert.deepEqual(f.cues(), [], 'other jumps move nothing');
});

test('a request that Attention only passed on pops when the dot follows', async (t) => {
  const f = await cued(t);
  await f.set(1, 'error');
  f.step(5);
  f.source.focus = async (_target, check) => {
    check();
    return 'requested';
  };
  await f.tap(9);
  assert.deepEqual(f.cues(), []);
  f.source.active = 'claude-app/two';
  await f.app.refresh();
  assert.deepEqual(f.cues(), ['k1 arrived']);
  f.step(5);
  // Much later, the same dot says nothing about the press.
  f.source.active = null;
  await f.set(1, 'error', 'again');
  f.step(5);
  await f.tap(9);
  f.wait(6001);
  f.source.active = 'claude-app/two';
  await f.app.refresh();
  assert.deepEqual(f.cues(), []);
});

test('a new request takes the place of the pop', async (t) => {
  const f = await cued(t);
  await f.set(1, 'error');
  f.step(5);
  await f.tap(9);
  assert.deepEqual(f.cues(), ['k1 arrived']);
  await f.set(2, 'question');
  assert.deepEqual(f.cues(), ['k2 waiting']);
});

test('a finished reply ends a visit of Shep and moves alone', async (t) => {
  const f = await working(t);
  f.tick(MINUTE);
  assert.deepEqual(f.visible(), ['k0']);
  Object.assign(f.agents[2], { state: 'done', attentionId: 'reply' });
  await f.app.refresh();
  assert.deepEqual(f.visible(), []);
  assert.equal(cueOf(f.frames.get('k2')), 'done');
});

test('Page turns at once on Mac, while a reading is under way', async (t) => {
  const more = ['a', 'b', 'c', 'd'].map((name) => ['rex', 'claude', name]);
  const f = await timed(t, more);
  f.source.localLayout = true;
  const read = f.hold('snapshot');
  const pending = f.app.refresh();
  await f.tap(6);
  shows(f, 6, 'Page', '2/2');
  // The keys and their presses changed together, so an unarmed press refuses.
  f.app.keyDown('k0');
  await f.app.keyUp('k0');
  shows(f, 0, 'Press', 'again');
  assert.deepEqual(f.calls, []);
  read();
  await pending;
});
