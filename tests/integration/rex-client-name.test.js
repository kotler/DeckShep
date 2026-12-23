'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createApplication } = require('../../src/app/controller');
const { Bridge } = require('../../src/app/session');
const defaults = require('../../com.kotl3r.deckshep.sdPlugin/config.json');

const app = (name, overrides = {}) => ({
  client_id: name,
  info: { kind: 'app', platform: 'macos', name },
  connection_state: 'connected',
  session_ids: ['s'],
  ...overrides,
});
const select = (...clients) =>
  new Bridge(defaults, async () => ({ clients })).client();

test('accepts the stable and beta Rex app clients', async () => {
  for (const name of ['Rex', 'Rex Beta'])
    assert.equal((await select(app(name))).client_id, name);
});

test('refuses unknown, disconnected and ambiguous Rex clients', async () => {
  const refused = /Rex app ambiguous or offline/;
  for (const name of ['Rex Nightly', 'rex', '', undefined])
    await assert.rejects(select(app(name)), refused);
  await assert.rejects(
    select(app('Rex', { connection_state: 'disconnected' })),
    refused,
  );
  await assert.rejects(
    select(
      app('Rex', { info: { kind: 'cli', platform: 'macos', name: 'Rex' } }),
    ),
    refused,
  );
  await assert.rejects(select(app('Rex'), app('Rex Beta')), refused);
});

/** What the deck shows: every key's state glyph, captions and selection dot. */
function drawn(images) {
  return Array.from({ length: 15 }, (_, index) => {
    const svg = Buffer.from(
      images.get(String(index)).split(',')[1],
      'base64',
    ).toString();
    return {
      state: /id="state-([a-z]+)"/.exec(svg)?.[1],
      captions: Array.from(
        svg.matchAll(/<text\b[^>]*>([^<]*)<\/text>/g),
        (match) => match[1],
      ).filter(Boolean),
      selected: svg.includes('id="selected-agent"'),
    };
  });
}

// Real client selection, discovery, guards and rendering; only Rex replies and
// the visible-pane query are synthetic.
async function deck(...initial) {
  const state = { clients: initial, visible: 'a', moves: [] },
    images = new Map(),
    alerts = [];
  let clock = 10000;
  const panes = {
    a: { pid: 42, name: 'codex', app: 'codex', title: 'Alpha' },
    b: { pid: 43, name: 'claude', app: 'claude-code', title: 'Beta' },
  };
  const config = {
    ...structuredClone(defaults),
    allowClipboardFocus: true,
    bringToFront: false,
  };
  const reply = async (args) => {
    if (args[0] === 'client') return { clients: state.clients };
    if (args[0] === 'ls') return { sessions: [{ session_id: 's' }] };
    if (args[0] === 'session')
      return {
        active_window_id: 'w',
        windows: [
          {
            window_id: 'w',
            focused_block_id: state.visible,
            layers: [
              {
                blocks: Object.keys(panes).map((block_id) => ({
                  block_id,
                  creator_name: 'com.superlogical.terminal',
                })),
              },
            ],
          },
        ],
      };
    if (args[0] === 'block') {
      const pane = panes[args[5]];
      if (args[6] === 'process')
        return {
          foreground: {
            pid: pane.pid,
            name: pane.name,
            user_id: process.getuid(),
            path: '/fixture/' + pane.name,
            cwd: '/fixture/project',
          },
        };
      if (args[6] === 'title') return { title: pane.title };
      if (args[6] === 'program_status')
        return {
          records: [
            {
              app: pane.app,
              state: 'idle',
              updated_at: new Date().toISOString(),
              owner: { pid: pane.pid, name: pane.name },
            },
          ],
        };
    }
    if (args[0] === '-C' && args[3] === 'session.select') {
      state.moves.push('session.select');
      return null;
    }
    if (args[0] === 'focus') {
      state.moves.push('focus');
      state.visible = args[3];
      return null;
    }
    throw Error('Unexpected fixture operation');
  };
  const application = createApplication({
    socket: Object.assign(new EventEmitter(), {
      readyState: 1,
      deliver({ event, context, payload }) {
        if (event === 'setImage') images.set(context, payload.image);
        if (event === 'showAlert') alerts.push(context);
      },
    }),
    clock: () => clock,
    setInterval() {},
    fs: { readFileSync: () => JSON.stringify(config) },
    metadataFactory: () => ({
      hydrate() {},
      refresh: async (agents) => agents,
    }),
    backendFactory: (current) =>
      new Bridge(
        current,
        reply,
        () => assert.fail('No activation in this fixture'),
        async () => state.visible,
        async () => assert.fail('No chat identity in this fixture'),
      ),
  });
  for (let index = 0; index < 15; index++)
    application.receive({
      event: 'willAppear',
      context: String(index),
      payload: {
        settings: { profileScope: 'rex' },
        coordinates: { row: Math.floor(index / 5), column: index % 5 },
      },
    });
  await application.settled();
  const refresh = async () => {
    await application.getController('rex').refresh(true, true);
    return drawn(images);
  };
  return {
    state,
    alerts,
    refresh,
    async press(index) {
      clock += 500;
      const context = String(index);
      application.receive({ event: 'keyDown', context });
      application.receive({ event: 'keyUp', context });
      await application.settled();
      return refresh();
    },
  };
}

const key = (captions = [], state, selected = false) => ({
  state,
  captions,
  selected,
});
const agents = (selected) => [
  key(['Alpha', 'project', 'Ready'], 'ready', selected === 'a'),
  key(['Beta', 'project', 'Ready'], 'ready', selected === 'b'),
  ...Array(3).fill(key(['No agent'], 'empty')),
];
const group = [key(['Next agent']), ...Array(4).fill(key())];
const codexShown = [
  ...agents('a'),
  ...group,
  key(['Model']),
  key(['Effort']),
  key(['Permissions']),
  key(['Mode']),
  key(['Interrupt', 'not running']),
];
// Claude controls are off by default, so the deck names that one setup step.
const claudeShown = [
  ...agents('b'),
  ...group,
  key(['Check Rex', 'Enable', 'Claude']),
  ...Array(4).fill(key()),
];

for (const name of ['Rex', 'Rex Beta'])
  test(`the deck shows agents and follows a press with the ${name} app`, async () => {
    const f = await deck(app(name));
    assert.deepEqual(await f.refresh(), codexShown);
    assert.deepEqual(await f.press(1), claudeShown);
    assert.deepEqual(f.state.moves, ['session.select', 'focus']);
    assert.deepEqual(f.alerts, []);
  });

test('the deck shows Rex offline for refused clients and recovers', async () => {
  const f = await deck(app('Rex'));
  for (const clients of [
    [],
    [app('Rex Nightly')],
    [app('Rex', { connection_state: 'disconnected' })],
    [app('Rex'), app('Rex Beta')],
  ]) {
    f.state.clients = clients;
    const shown = await f.refresh();
    assert.deepEqual(
      shown.slice(0, 5),
      Array(5).fill(key(['Rex offline'], 'offline')),
    );
    assert(shown.every(({ selected }) => !selected));
    await f.press(1);
    assert.deepEqual(f.state.moves, [], 'An offline key must not move Rex');
    f.state.clients = [app('Rex')];
    assert.deepEqual(await f.refresh(), codexShown);
  }
});
