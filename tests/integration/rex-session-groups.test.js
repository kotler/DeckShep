'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { Bridge } = require('../../src/app/session');
const { createApplication } = require('../../src/app/controller');
const defaults = require('../../com.kotl3r.deckshep.sdPlugin/config.json');

/** The real Rex bridge and controller over a synthetic multi-session Rex. */
async function fixture(
  sessions,
  { groupBySession = true, consent = true, saved = undefined } = {},
) {
  const calls = [];
  let visible = Object.values(sessions)[0].panes[0].block,
    pid = 100,
    now = 10000;
  for (const { panes } of Object.values(sessions))
    for (const pane of panes) pane.pid = ++pid;
  // Rex reports each session's own focus; only one of them is on screen.
  const focused = {};
  const look = (block) => {
    visible = block;
    for (const [id, session] of Object.entries(sessions))
      if (session.panes.some((item) => item.block === block))
        focused[id] = block;
  };
  const pane = (block) =>
    Object.values(sessions)
      .flatMap((session) => session.panes)
      .find((item) => item.block === block);
  const config = {
    ...structuredClone(defaults),
    allowClipboardFocus: consent,
    bringToFront: false,
    groupBySession,
  };
  const bridge = new Bridge(
    config,
    async (args) => {
      calls.push(args);
      if (args[0] === 'client')
        return {
          clients: [
            {
              client_id: 'client',
              connection_state: 'connected',
              info: { kind: 'app', platform: 'macos', name: 'Rex' },
            },
          ],
        };
      if (args[0] === 'ls')
        return {
          sessions: Object.entries(sessions).map(([session_id, value]) => ({
            session_id,
            label: value.label,
          })),
        };
      if (args[0] === 'session')
        return {
          active_window_id: 'w-' + args[2],
          windows: [
            {
              window_id: 'w-' + args[2],
              focused_block_id: focused[args[2]] ?? null,
              layers: [
                {
                  blocks: sessions[args[2]].panes.map(({ block }) => ({
                    block_id: block,
                    creator_name: 'com.superlogical.terminal',
                  })),
                },
              ],
            },
          ],
        };
      if (args[0] === 'block') {
        const found = pane(args[5]);
        if (!found) throw Error('Panel closed');
        if (args[6] === 'process')
          return {
            foreground: {
              pid: found.pid,
              name: 'codex',
              user_id: process.getuid(),
              path: '/fixture/codex',
              cwd: '/fixture/project',
            },
          };
        if (args[6] === 'title') return { title: 'Tab ' + args[5] };
        if (args[6] === 'program_status')
          return {
            records: [
              {
                app: 'codex',
                state: found.state,
                ...(found.state === 'blocked' ? { kind: 'permission' } : {}),
                updated_at: new Date().toISOString(),
                owner: { pid: found.pid, name: 'codex' },
              },
            ],
          };
      }
      if (args[0] === 'focus') {
        look(args[3]);
        return null;
      }
      if (args[0] === '-C' && args[3] === 'session.select') return null;
      throw Error('Unexpected fixture transport');
    },
    async () => assert.fail('No activation in this fixture'),
    async () => visible,
    async () => {
      throw Error('Codex identity unavailable');
    },
  );
  class Socket extends EventEmitter {
    readyState = 1;
    frames = [];
    send(raw) {
      this.frames.push(JSON.parse(raw));
    }
  }
  const socket = new Socket();
  const app = createApplication({
    socket,
    clock: () => now,
    setInterval: () => {},
    fs: { readFileSync: () => JSON.stringify(config) },
    // As in production, each profile's controller owns its own bridge.
    backendFactory: (settings) =>
      settings.backend === 'rex'
        ? bridge
        : new Bridge(settings, async () => {
            throw Error('Only Rex is expected to be read');
          }),
    metadataFactory: () => ({
      hydrate() {},
      async refresh(agents) {
        return agents;
      },
    }),
  });
  const api = app.getController('rex');
  for (let row = 0; row < 3; row++)
    for (let column = 0; column < 5; column++)
      api.keys.set(`${row},${column}`, {
        settings: {},
        coordinates: { row, column },
      });
  const receive = (settings) =>
    socket.emit(
      'message',
      JSON.stringify({
        event: 'didReceiveGlobalSettings',
        payload: { settings },
      }),
    );
  if (saved) receive(saved);
  await api.initialize();
  const svg = (key) =>
    Buffer.from(api.keys.get(key).lastImage.split(',')[1], 'base64').toString();
  const labels = (key) =>
    [...svg(key).matchAll(/<text\b[^>]*>([^<]*)<\/text>/g)].map((m) => m[1]);
  return {
    api,
    bridge,
    config,
    sessions,
    calls,
    socket,
    receive,
    controller: app.getController,
    tick: (ms) => {
      now += ms;
    },
    /** What the plugin last asked Stream Deck to store. */
    stored: () =>
      socket.frames.findLast((frame) => frame.event === 'setGlobalSettings')
        ?.payload,
    labels,
    /** First caption of each row 1 key. */
    row: () => [0, 1, 2, 3, 4].map((column) => labels('0,' + column)[0]),
    dots: () =>
      [0, 1, 2, 3, 4].filter((column) =>
        svg('0,' + column).includes('id="selected-agent"'),
      ),
    focuses: () =>
      calls.filter((args) => args[0] === 'focus').map((args) => args[3]),
    alerts: () => socket.frames.filter((f) => f.event === 'showAlert').length,
    show: async (block) => {
      look(block);
      now += 2000;
      await api.refresh();
    },
    presented: (key) => ({ ...api.keys.get(key).presented, pressedAt: now }),
  };
}
const panes = (prefix, states) =>
  states.map((state, index) => ({ block: prefix + index, state }));
const two = () => ({
  s1: { label: 'SLACK', panes: panes('a', ['idle', 'working']) },
  s2: {
    label: 'topics',
    panes: panes('b', ['idle', 'done', 'idle', 'idle', 'idle', 'blocked']),
  },
});

test('the agent row lists sessions, opens one, pages inside it and goes back', async () => {
  const f = await fixture(two());
  assert.deepEqual(f.labels('0,0'), ['SLACK', '2 agents', 'Working']);
  assert.deepEqual(f.labels('0,1'), ['topics', '6 agents', 'Approve']);
  assert.deepEqual(f.labels('0,2'), ['No session']);
  assert.deepEqual(f.dots(), [0], 'the dot marks the session in use');
  assert.deepEqual(f.labels('1,1'), [], 'two sessions need no Page key');
  assert.deepEqual(f.labels('1,3'), ['Show all', 'agents'], 'no Back here');

  const before = f.calls.length;
  await f.api.press('0,1');
  assert.equal(
    f.calls.length,
    before,
    'opening a session asks Rex for nothing',
  );
  assert.deepEqual(f.row(), ['Tab b0', 'Tab b1', 'Tab b2', 'Tab b3', 'Tab b4']);
  assert.deepEqual(f.dots(), []);
  assert.deepEqual(f.labels('1,3'), ['Back', 'topics']);
  assert.deepEqual(f.labels('1,1'), ['Page', '1/2', '1 off-page']);
  await f.api.press('1,1');
  assert.equal(f.row()[0], 'Tab b5');
  assert.equal(f.row()[1], 'No agent');
  await f.api.press('1,1');
  assert.equal(f.row()[0], 'Tab b0', 'Page wraps inside the session');

  await f.api.refresh();
  assert.equal(
    f.row()[0],
    'Tab b0',
    'an identical poll keeps the open session',
  );
  await f.api.press('1,3');
  assert.deepEqual(f.row().slice(0, 2), ['SLACK', 'topics']);
  assert.deepEqual(f.focuses(), []);
  assert.equal(f.alerts(), 0);
});

test('an agent key inside a session focuses the agent shown on it', async () => {
  const f = await fixture(two());
  await f.api.press('0,1');
  await f.api.press('0,2');
  assert.deepEqual(f.focuses(), ['b2']);
  assert.deepEqual(f.dots(), [2]);
  await f.api.press('1,3');
  assert.deepEqual(f.dots(), [1]);
});

test('Attention and Next work across sessions and open the right one', async () => {
  const f = await fixture(two());
  assert.deepEqual(f.labels('1,4'), ['Waiting', '2 agents']);
  await f.api.press('1,4');
  assert.deepEqual(f.focuses(), ['b5']);
  assert.deepEqual(f.labels('1,3'), ['Back', 'topics']);
  assert.equal(f.row()[0], 'Tab b5', 'on the page holding the agent');
  await f.api.press('1,3');
  await f.api.press('1,0');
  assert.deepEqual(
    f.focuses(),
    ['b5', 'a0'],
    'Next wraps to the first session',
  );
  assert.deepEqual(f.labels('1,3'), ['Back', 'SLACK']);
  assert.deepEqual(f.row().slice(0, 2), ['Tab a0', 'Tab a1']);
});

test('a pane chosen in Rex moves an open session but never closes the list', async () => {
  const f = await fixture(two());
  await f.show('b1');
  assert.deepEqual(f.row().slice(0, 2), ['SLACK', 'topics']);
  assert.deepEqual(f.dots(), [1]);
  await f.api.press('0,1');
  await f.show('a1');
  assert.deepEqual(f.labels('1,3'), ['Back', 'SLACK']);
  assert.deepEqual(f.dots(), [1]);
});

test('sessions beyond five page, and Back returns to the page it left', async () => {
  const sessions = {};
  for (let i = 0; i < 7; i++)
    sessions['s' + i] = {
      label: i === 6 ? undefined : 'Area ' + i,
      panes: panes('p' + i, ['idle']),
    };
  const f = await fixture(sessions);
  assert.deepEqual(f.labels('1,1'), ['Page', '1/2', '2 off-page']);
  await f.api.press('1,1');
  assert.deepEqual(f.row().slice(0, 3), ['Area 5', 'Session 7', 'No session']);
  await f.api.press('0,1');
  assert.deepEqual(f.labels('1,3'), ['Back', 'Session 7']);
  await f.api.press('1,3');
  assert.equal(f.row()[1], 'Session 7');
});

test('queued presses from another view are refused, and a closed session cannot open', async () => {
  const f = await fixture(two());
  const openTopics = f.presented('0,1');
  await f.api.press('0,0');
  await f.api.press('0,1', openTopics);
  assert.deepEqual(f.labels('1,3'), ['Back', 'SLACK'], 'the view did not move');
  assert.equal(f.alerts(), 1);
  const back = f.presented('1,3');
  await f.api.press('1,3');
  await f.api.press('1,3', back);
  assert.equal(f.alerts(), 2);

  await f.api.press('0,1');
  const page = f.presented('1,1');
  await f.api.press('1,3');
  await f.api.press('1,1', page);
  assert.deepEqual(f.row().slice(0, 2), ['SLACK', 'topics']);
  assert.equal(f.alerts(), 3);

  // The press names the session it showed, not whatever holds the key now.
  const stale = f.presented('0,1');
  f.sessions.s2.panes = [];
  await f.api.refresh();
  assert.deepEqual(f.labels('0,1'), ['Closed']);
  await f.api.press('0,1', stale);
  assert.equal(f.alerts(), 4);
  assert.deepEqual(f.row().slice(0, 2), ['SLACK', 'Closed']);
  assert.deepEqual(f.focuses(), []);
});

test('Collapse removes an ended session and leaves its empty view', async () => {
  const f = await fixture(two());
  await f.api.press('0,1');
  f.sessions.s2.panes = [];
  await f.api.refresh();
  assert.deepEqual(f.row().slice(0, 2), ['Closed', 'Closed']);
  assert.deepEqual(f.labels('1,3'), ['Back', 'Session 2']);
  await f.api.press('1,2');
  assert.deepEqual(f.row().slice(0, 2), ['SLACK', 'No session']);
  assert.deepEqual(
    f.labels('1,3'),
    ['Show all', 'agents'],
    'one session left can still be ungrouped',
  );
});

test('the setting switches views live; off keeps the flat row', async () => {
  const f = await fixture(two(), { groupBySession: false });
  assert.deepEqual(f.row(), ['Tab a0', 'Tab a1', 'Tab b0', 'Tab b1', 'Tab b2']);
  assert.deepEqual(f.labels('1,3'), ['Group', 'by session']);
  assert(!('openSession' in f.presented('0,0')));
  f.config.groupBySession = true;
  await f.api.refresh();
  assert.deepEqual(f.row().slice(0, 2), ['SLACK', 'topics']);
  await f.api.press('0,1');
  const back = f.presented('1,3');
  f.config.groupBySession = false;
  await f.api.refresh();
  assert.equal(f.row()[0], 'Tab a0');
  await f.api.press('1,3', back);
  assert.equal(f.alerts(), 1, 'a queued Back cannot act on the flat row');
  assert.equal(f.row()[0], 'Tab a0');
});

test('key overrides: Back can move, and is blank outside a session', async () => {
  const f = await fixture(two());
  f.api.keys.get('2,4').settings.action = 'sessions';
  f.api.keys.get('1,3').settings.action = 'none';
  f.api.keys.get('2,3').settings.action = 'session:0';
  f.api.render();
  assert.deepEqual(f.labels('2,4'), []);
  assert.deepEqual(f.labels('2,3'), [], 'session keys are not assignable');
  await f.api.press('0,0');
  assert.deepEqual(f.labels('2,4'), ['Back', 'SLACK']);
  assert.deepEqual(f.labels('1,3'), []);
  await f.api.press('2,4');
  assert.equal(f.row()[0], 'SLACK');
});

test('browsing works without visible-pane consent and reads no pane', async () => {
  const f = await fixture(two(), { consent: false });
  assert.deepEqual(f.dots(), []);
  await f.api.press('0,1');
  assert.equal(f.row()[0], 'Tab b0');
  await f.api.press('1,3');
  assert.equal(f.row()[1], 'topics');
  assert.equal(f.alerts(), 0);
});

const savedSettings = () => ({
  version: 2,
  revision: 7,
  shared: { animationEnabled: false },
  profiles: {
    rex: { allowClipboardFocus: true, bringToFront: false },
    herdr: { claudeEnabled: true },
  },
});

test('the toggle key groups and ungroups, and saves only that choice', async () => {
  const f = await fixture(two(), {
    groupBySession: false,
    saved: savedSettings(),
  });
  assert.deepEqual(f.labels('1,3'), ['Group', 'by session']);
  await f.show('b5');
  assert.equal(f.row()[0], 'Tab b3');
  const reads = f.calls.length;
  await f.api.press('1,3');
  assert.equal(f.calls.length, reads, 'the toggle asks Rex for nothing');
  assert.deepEqual(f.row().slice(0, 2), ['SLACK', 'topics']);
  assert.deepEqual(f.dots(), [1]);
  assert.deepEqual(f.labels('1,3'), ['Show all', 'agents']);
  const before = savedSettings();
  const { preferences: _projection, ...stored } = f.stored();
  assert.deepEqual(stored, {
    ...before,
    revision: 8,
    profiles: {
      ...before.profiles,
      rex: { ...before.profiles.rex, groupBySession: true },
    },
  });

  f.tick(400);
  await f.api.press('1,3');
  assert.equal(f.row()[0], 'Tab b3', 'back on the page with the dot');
  assert.deepEqual(f.dots(), [2]);
  assert.equal(f.stored().profiles.rex.groupBySession, false);
  assert.deepEqual(f.focuses(), []);
  assert.equal(f.alerts(), 0);
});

test('a double-tap on Back or the toggle does not switch grouping', async () => {
  const f = await fixture(two(), { saved: savedSettings() });
  await f.api.press('0,1');
  f.tick(1000);
  await f.api.press('1,3', f.presented('1,3'));
  f.tick(349);
  await f.api.press('1,3', f.presented('1,3'));
  assert.deepEqual(f.row().slice(0, 2), ['SLACK', 'topics'], 'still grouped');
  assert.equal(f.stored(), undefined, 'nothing was saved');
  assert.equal(f.alerts(), 0);
  f.tick(1);
  await f.api.press('1,3', f.presented('1,3'));
  assert.equal(f.row()[0], 'Tab a0');
  f.tick(100);
  await f.api.press('1,3', f.presented('1,3'));
  assert.equal(f.row()[0], 'Tab a0', 'the second tap does not undo the first');
});

test('the toggle never saves before the stored settings have loaded', async () => {
  const f = await fixture(two(), { groupBySession: false });
  await f.api.press('1,3');
  assert.equal(f.row()[0], 'Tab a0');
  assert.deepEqual(f.labels('1,3'), ['Unavailable', 'Not ready']);
  assert.equal(f.stored(), undefined);
  f.receive(savedSettings());
  f.tick(400);
  await f.api.press('1,3');
  assert.equal(f.row()[0], 'SLACK');
  assert.equal(f.stored().profiles.rex.allowClipboardFocus, true);
});

test('the toggle appears only in Rex with more than one session, and can move', async () => {
  const one = await fixture(
    { s1: { label: 'SLACK', panes: panes('a', ['idle', 'idle']) } },
    { groupBySession: false, saved: savedSettings() },
  );
  assert.deepEqual(one.labels('1,3'), []);
  const f = await fixture(two(), {
    groupBySession: false,
    saved: savedSettings(),
  });
  const herdr = f.controller('herdr');
  for (const action of [undefined, 'groupSessions'])
    assert.equal(
      herdr.mapping({
        settings: action ? { action } : {},
        coordinates: { row: 1, column: 3 },
      }),
      'none',
    );
  // Saving re-applies settings to every live controller, this one included.
  f.api.keys.get('2,4').settings.action = 'groupSessions';
  f.api.keys.get('1,3').settings.action = 'none';
  f.api.render();
  await f.api.press('2,4');
  assert.equal(f.row()[0], 'SLACK');
  await f.api.press('0,1');
  assert.deepEqual(f.labels('2,4'), ['Show all', 'agents']);
  f.tick(400);
  await f.api.press('2,4');
  assert.equal(f.row()[0], 'Tab a0', 'it also ungroups from inside a session');
});
