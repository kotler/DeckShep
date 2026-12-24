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
    revision: 0,
    generation: 1,
    addresses: new Map(),
    active: null,
    snapshot: async () => ({
      groupByApp: source.grouped,
      instance: 'desktop',
      windows: ids,
      focusable: ids,
      active: source.active,
      agents: agents.map((agent) => ({ ...agent })),
      live: new Set(agents.flatMap((agent) => agent.members)),
      unmatched: 0,
    }),
    grouped: false,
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
  return { app, agents, calls, frames, source, tap };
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
  shows(f, 8, 'Back', 'Rex');
  await f.tap(1);
  assert.deepEqual(f.calls, ['rex/five']);
  // Attention follows an agent into its own app's group.
  f.agents[5].state = 'question';
  f.agents[5].attentionId = 'request';
  await f.app.refresh();
  await f.tap(9);
  assert.equal(f.calls.at(-1), 'herdr/six');
  shows(f, 8, 'Back', 'Herdr');
  shows(f, 0, 'six');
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
