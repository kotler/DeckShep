'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { harness } = require('../helpers/plugin-harness');
const { appControllerBackend } = require('../helpers/app-controller-backend');
const SCOPE = 'herdr-app';
const HOLD_MS = 450;

const pane = (space, number, status = 'idle', over = {}) => ({
  target: {
    space,
    tab: 'tab-' + space,
    pane: 'p' + number,
    terminal: 't' + number,
  },
  name: 'Pane ' + number,
  folderName: 'folder-' + space,
  spaceName: { s1: 'Website', s2: 'Infra' }[space] ?? '',
  reportedApp: 'codex',
  reportedStatus: status,
  ...over,
});
const two = () => [
  pane('s1', 1),
  pane('s2', 2),
  pane('s1', 3, 'working'),
  pane('s2', 4, 'blocked'),
];

/** Holds fire only when a test advances them. */
function holdTimers() {
  const pending = new Set();
  return {
    setTimeout(fn, ms) {
      const timer = { fn, ms };
      pending.add(timer);
      return timer;
    },
    clearTimeout: (timer) => pending.delete(timer),
    fire() {
      for (const timer of [...pending]) {
        assert.equal(timer.ms, HOLD_MS);
        pending.delete(timer);
        timer.fn();
      }
    },
  };
}
function driver(h, timers) {
  const app = h.controller(SCOPE);
  const context = (key) => SCOPE + ':' + key;
  const svg = (key) =>
    Buffer.from(
      app.keys.get(context(key)).lastImage.split(',')[1],
      'base64',
    ).toString();
  const emit = (event, key, payload) =>
    h.socket.emit(
      'message',
      JSON.stringify({ event, context: context(key), payload }),
    );
  const labels = (key) =>
    [...svg(key).matchAll(/<text\b[^>]*>([^<]*)<\/text>/g)].map((m) => m[1]);
  return {
    h,
    app,
    svg,
    emit,
    labels,
    row: () => [0, 1, 2, 3, 4].map((column) => labels('0,' + column)[0]),
    dots: () =>
      [0, 1, 2, 3, 4].filter((column) =>
        svg('0,' + column).includes('id="selected-agent"'),
      ),
    alerts: () => h.socket.frames.filter((f) => f.event === 'showAlert').length,
    presented: (key) => app.keys.get(context(key)).presented,
    async prefer(preferences) {
      emit('sendToPlugin', '0,0', { kind: 'preferences', preferences });
      await h.api.settled();
    },
    stored: () =>
      h.socket.frames.findLast((f) => f.event === 'setGlobalSettings')?.payload,
    /** Past the arming delay, then a full tap. */
    async tap(key, wait = 350) {
      h.tick(wait);
      const [row, column] = key.split(',').map(Number);
      await h.profilePress(SCOPE, row, column);
    },
    async hold(key, wait = 350, between = () => {}) {
      h.tick(wait);
      emit('keyDown', key);
      h.tick(HOLD_MS);
      await between();
      timers.fire();
      await h.api.settled();
      emit('keyUp', key);
      await h.api.settled();
    },
  };
}
/** Local selection over a synthetic App listing: no focus consent. */
async function local(panes = two(), preferences = {}) {
  const view = { panes, selected: panes[0].target, reads: 0 };
  const timers = holdTimers();
  const h = harness({
    experimentalHerdrApp: true,
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout,
    appSelectionReader: () => ({
      async observe() {
        view.reads++;
        if (view.unavailable) throw Error('App view unavailable');
        return {
          provenance: 'app-model',
          endpointGeneration: 1,
          panes: structuredClone(view.panes),
          selected: structuredClone(view.selected),
          verifiedFocus: false,
        };
      },
      dispose() {},
    }),
  });
  await h.appear(SCOPE);
  const d = driver(h, timers);
  await d.prefer({ herdrAppHome: '/fixture/one', ...preferences });
  return {
    ...d,
    view,
    show: async (target) => {
      view.selected = target;
      await d.app.refresh();
    },
  };
}
const grouped = { herdrAppGroupBySpace: true };

test('the row lists spaces, opens one and Back returns, all without a read or request', async () => {
  const d = await local();
  assert.deepEqual(d.labels('1,3'), ['Group', 'by space']);
  assert.deepEqual(d.row().slice(0, 4), [
    'Pane 1',
    'Pane 2',
    'Pane 3',
    'Pane 4',
  ]);
  await d.tap('1,3');
  assert.deepEqual(d.labels('0,0'), ['Website', '2 agents', 'Working']);
  assert.deepEqual(d.labels('0,1'), ['Infra', '2 agents', 'Waiting']);
  assert.match(d.svg('0,1'), /id="state-question"/);
  assert.deepEqual(d.labels('0,2'), ['Herdr App', 'No space']);
  assert.deepEqual(d.labels('1,3'), ['Show all', 'agents']);
  assert.deepEqual(d.dots(), [0]);

  const reads = d.view.reads;
  await d.tap('0,1');
  assert.deepEqual(d.row().slice(0, 3), ['Pane 2', 'Pane 4', 'Herdr App']);
  assert.deepEqual(d.labels('1,3'), ['Back', 'Infra']);
  assert.deepEqual(d.dots(), [], 'the selected agent is in the other space');
  await d.tap('1,3');
  assert.deepEqual(d.row().slice(0, 2), ['Website', 'Infra']);
  await d.tap('1,3');
  assert.equal(d.row()[0], 'Pane 1');
  assert.equal(d.app.selected().pane, 'p1', 'browsing selects nothing');
  assert(d.view.reads - reads <= 1, 'only saving the toggle may poll');
  assert.equal(d.alerts(), 0);
  assert.deepEqual(d.h.calls, []);
});

test('the toggle saves only its own App preference and keeps the App connection', async () => {
  const d = await local(two(), { herdrAppReadbackEnabled: true });
  const before = structuredClone(d.stored());
  const { sourceId, generation } = d.presented('0,0');
  await d.tap('1,3');
  assert.deepEqual(d.stored(), {
    ...before,
    revision: before.revision + 1,
    profiles: {
      ...before.profiles,
      'herdr-app': { ...before.profiles['herdr-app'], ...grouped },
    },
  });
  assert.equal(d.presented('0,0').sourceId, sourceId);
  assert.equal(d.presented('0,0').generation, generation);
  await d.tap('1,3');
  assert.equal(d.stored().profiles[SCOPE].herdrAppGroupBySpace, false);
});

test('a double-tap on Back or the toggle does not switch grouping', async () => {
  const d = await local(two(), grouped);
  await d.tap('0,1');
  const saves = () =>
    d.h.socket.frames.filter((f) => f.event === 'setGlobalSettings').length;
  const start = saves();
  await d.tap('1,3');
  await d.tap('1,3', 349);
  assert.deepEqual(d.row().slice(0, 2), ['Website', 'Infra']);
  assert.equal(saves(), start);
  assert.equal(d.alerts(), 0);
  await d.tap('1,3', 1);
  assert.equal(d.row()[0], 'Pane 1');
  await d.tap('1,3', 349);
  assert.equal(d.row()[0], 'Pane 1', 'the second tap does not undo the first');
});

test('a tap that opens a space cannot also press the agent that replaces it', async () => {
  const d = await local(two(), grouped);
  await d.tap('0,1');
  await d.tap('0,1', 100);
  assert.equal(d.app.selected().pane, 'p1');
});

test('a queued press is refused once the row shows another view', async () => {
  const d = await local(two(), grouped);
  d.h.tick(350);
  const list = d.presented('0,1');
  await d.tap('0,0');
  assert.equal(d.row()[0], 'Pane 1');
  const pressedAt = d.h.tick(0);
  await d.app.press(SCOPE + ':0,1', { ...list, pressedAt });
  assert.deepEqual(d.labels('1,3'), ['Back', 'Website']);
  assert.deepEqual(d.labels('0,1'), ['Unavailable', 'Press again']);

  // Same key, action and bank: only the open space differs.
  const e = await local(two(), grouped);
  await e.tap('0,0');
  e.h.tick(350);
  const back = e.presented('1,3');
  await e.show(e.view.panes[1].target);
  assert.deepEqual(e.labels('1,3'), ['Back', 'Infra']);
  await e.app.press(SCOPE + ':1,3', { ...back, pressedAt: e.h.tick(0) });
  assert.equal(e.row()[0], 'Pane 2', 'the space it was pressed in has gone');
});

test('Next and Attention cover every space and open the one they visit', async () => {
  const d = await local(two(), grouped);
  assert.deepEqual(d.labels('1,4').slice(0, 2), ['Waiting', '1 agent']);
  await d.tap('1,4');
  assert.equal(d.app.selected().pane, 'p4');
  assert.deepEqual(d.labels('1,3'), ['Back', 'Infra']);
  assert.deepEqual(d.row().slice(0, 2), ['Pane 2', 'Pane 4']);
  await d.tap('1,0');
  assert.equal(d.app.selected().pane, 'p1');
  assert.deepEqual(d.labels('1,3'), ['Back', 'Website']);
});

test('choosing a pane in Herdr moves an open space but leaves the list open', async () => {
  const d = await local(two(), grouped);
  await d.show(d.view.panes[1].target);
  assert.deepEqual(d.row().slice(0, 2), ['Website', 'Infra']);
  assert.deepEqual(d.dots(), [1]);
  await d.tap('0,0');
  await d.show(d.view.panes[3].target);
  assert.deepEqual(d.labels('1,3'), ['Back', 'Infra']);
  assert.deepEqual(d.dots(), [1]);
});

test('Page moves through spaces in the list and agents inside a space', async () => {
  const panes = [
    ...Array.from({ length: 6 }, (_, i) => pane('s1', i + 1)),
    ...Array.from({ length: 5 }, (_, i) => pane('x' + i, i + 7)),
  ];
  const d = await local(panes, grouped);
  const page = (...lines) => assert.deepEqual(d.labels('1,1'), lines);
  page('Page', '1/2', '1 off-page');
  await d.tap('1,1');
  assert.deepEqual(d.labels('0,0'), ['folder-x4', '1 agent', 'Ready']);
  page('Page', '2/2', '5 off-page');
  await d.tap('0,0');
  assert.equal(d.row()[0], 'Pane 11');
  page();
  await d.tap('1,3');
  page('Page', '2/2', '5 off-page');
  await d.tap('1,1');
  await d.tap('0,0');
  page('Page', '1/2', '1 off-page');
  await d.tap('1,1');
  assert.equal(d.row()[0], 'Pane 6');
  page('Page', '2/2', '5 off-page');
  // Closed agents are gaps, not agents on another page.
  d.view.panes = d.view.panes.slice(5);
  await d.app.refresh();
  page('Page', '2/2');
  assert.deepEqual(d.labels('1,2'), ['Collapse', '5 gaps']);
});

test('Collapse removes a closed space and leaves its empty view', async () => {
  const d = await local(two(), grouped);
  await d.tap('0,1');
  d.view.panes = d.view.panes.filter((p) => p.target.space === 's1');
  await d.app.refresh();
  assert.deepEqual(d.labels('0,0'), ['Closed pane', 'Collapse']);
  await d.tap('1,3');
  assert.deepEqual(d.labels('0,1'), ['Closed', 'Collapse']);
  await d.tap('0,1');
  assert.equal(d.row()[0], 'Website', 'a closed space does not open');
  await d.tap('1,2');
  assert.deepEqual(d.row().slice(0, 2), ['Website', 'Herdr App']);
  assert.deepEqual(d.labels('1,3'), ['Show all', 'agents']);

  const e = await local(two(), grouped);
  await e.tap('0,1');
  e.view.panes = e.view.panes.filter((p) => p.target.space === 's1');
  await e.app.refresh();
  await e.tap('1,2');
  assert.equal(e.row()[0], 'Website');
});

test('the toggle needs a second space, works on any key, and derived actions are not assignable', async () => {
  const one = await local([pane('s1', 1), pane('s1', 2)]);
  assert.deepEqual(one.labels('1,3'), []);
  const d = await local();
  const assign = (key, action) =>
    d.emit('didReceiveSettings', key, {
      settings: { profileScope: SCOPE, action },
    });
  for (const action of ['space:0', 'session:0', 'previous', 'bankprev']) {
    assign('2,4', action);
    assert.equal(d.presented('2,4').action, 'none', action);
  }
  assign('2,4', 'groupSessions');
  await d.tap('2,4');
  assert.equal(d.row()[0], 'Website');
  await d.tap('0,0');
  assert.deepEqual(d.labels('2,4'), ['Show all', 'agents']);
  await d.tap('2,4');
  assert.equal(d.row()[0], 'Pane 1');
});

test('an unavailable App view disarms the row; recovery shows the space in use', async () => {
  for (const open of [false, true]) {
    const d = await local(two(), grouped);
    if (open) await d.tap('0,1');
    d.view.unavailable = true;
    await d.app.refresh();
    for (const key of ['0,0', '1,1', '1,3'])
      assert.equal(d.presented(key).action, 'none');
    assert.deepEqual(d.labels('0,0'), ['Herdr App', 'View changed']);
    d.view.unavailable = false;
    await d.app.refresh();
    assert.equal(d.row()[0], open ? 'Pane 1' : 'Website');
  }
});

test('a different App home starts at the space list', async () => {
  const d = await local(two(), grouped);
  await d.tap('0,1');
  await d.prefer({ herdrAppHome: '/fixture/two' });
  assert.deepEqual(d.row().slice(0, 2), ['Website', 'Infra']);
});

test('hold Next visits the previous agent and hold Page the previous page', async () => {
  const d = await local(
    Array.from({ length: 11 }, (_, i) => pane('s1', i + 1)),
  );
  for (const key of ['1,0', '1,1']) assert.match(d.svg(key), /id="hold-hint"/);
  await d.hold('1,0');
  assert.equal(d.app.selected().pane, 'p11');
  assert.equal(d.app.getBank(), 2);
  await d.hold('1,1');
  assert.equal(d.app.getBank(), 1, 'one step, and key up adds no tap');
  await d.tap('1,1');
  assert.equal(d.app.getBank(), 2);
  assert.equal(d.alerts(), 0);
});

test('a hold before the arming delay does nothing', async () => {
  const d = await local(Array.from({ length: 6 }, (_, i) => pane('s1', i + 1)));
  await d.tap('1,1');
  const bank = d.app.getBank();
  await d.hold('1,1', 100);
  assert.equal(d.app.getBank(), bank);
  assert.equal(d.alerts(), 0);
});

test('a hold is refused when its unseen destination changes after key down', async () => {
  const d = await local([pane('s1', 1), pane('s1', 2), pane('s1', 3)]);
  assert.equal(d.presented('1,0').hold.target.pane, 'p3');
  const { stamp } = d.presented('1,0');
  await d.hold('1,0', 350, async () => {
    d.view.panes.push(pane('s1', 4));
    await d.app.refresh();
    assert.equal(d.presented('1,0').stamp, stamp, 'the tap stays armed');
  });
  assert.equal(d.app.selected().pane, 'p1');
  assert.deepEqual(d.labels('1,0'), ['Unavailable', 'Press again']);
});

/** The real focus guards over a private fake App socket, with consent. */
async function verified(t) {
  const peer = await appControllerBackend(t);
  const timers = holdTimers();
  const h = harness({
    experimentalHerdrApp: true,
    appFocusBackend: peer.backend,
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout,
  });
  const terminals = peer.world.spaces[0].tabs[0].terminals;
  peer.world.spaces.push({
    ...structuredClone(peer.world.spaces[0]),
    id: 's2',
    name: 'Second',
    active: false,
    tabs: [
      {
        ...structuredClone(peer.world.spaces[0].tabs[0]),
        id: 'c2',
        terminals: terminals.splice(4),
      },
    ],
  });
  await h.appear(SCOPE);
  const d = driver(h, timers);
  await d.prefer({
    herdrAppHome: peer.home,
    herdrAppFocusRequestEnabled: true,
  });
  return { ...d, peer, focused: () => peer.inputs().map((i) => i.args.pane) };
}

test('with focus consent, grouping sends nothing and an agent key sends one request', async (t) => {
  const d = await verified(t);
  await d.tap('1,3');
  assert.deepEqual(d.labels('0,0'), ['Sample', '4 agents', 'Ready']);
  await d.tap('0,1');
  await d.tap('1,3');
  await d.tap('0,1');
  assert.deepEqual(d.focused(), []);
  await d.tap('0,1');
  assert.deepEqual(d.focused(), ['p6']);
});

test('with focus consent, hold Next sends one guarded request to the previous agent', async (t) => {
  const d = await verified(t);
  await d.hold('1,0');
  assert.deepEqual(d.focused(), ['p7']);
  assert.equal(d.app.selected().pane, 'p7');

  // The hold's destination closed after key down and before any poll.
  const e = await verified(t);
  await e.hold('1,0', 350, () => {
    e.peer.world.spaces[1].tabs[0].terminals.pop();
  });
  assert.deepEqual(e.focused(), []);
  assert.equal(e.app.selected().pane, 'p1');
});

test('a hold keeps the one-second request deadline from key down', async (t) => {
  const d = await verified(t);
  await d.hold('1,0', 350, () => d.h.tick(550));
  assert.deepEqual(d.focused(), []);
  assert.deepEqual(d.labels('1,0'), ['Unavailable', 'Press again']);
});

test('working and waiting keys pulse, a finished one for 15 seconds, and only while animation is on', async () => {
  const d = await local([
    pane('s1', 1),
    pane('s1', 2, 'working'),
    pane('s2', 3, 'done'),
    pane('s2', 4, 'done'),
  ]);
  const at = (ms) => {
    d.h.tick(ms);
    d.app.render();
    return [0, 1, 2].map((column) => d.svg('0,' + column));
  };
  const moved = (ms) => {
    const before = at(0);
    return at(ms).map((face, column) => face !== before[column]);
  };
  assert.deepEqual(moved(550), [false, true, true]);
  const { stamp, armedAt } = d.presented('0,1');
  at(16000);
  assert.deepEqual(moved(550), [false, true, false]);
  assert.equal(d.presented('0,1').stamp, stamp, 'animation never rearms a key');
  assert.equal(d.presented('0,1').armedAt, armedAt);

  await d.tap('1,3');
  assert.deepEqual(d.labels('0,1'), ['Infra', '2 agents', 'Done']);
  assert.deepEqual(moved(550), [true, true, false]);

  await d.prefer({ animationEnabled: false });
  assert.deepEqual(moved(550), [false, false, false]);
});

const finished = () => [
  pane('s1', 1, 'done'),
  pane('s1', 2, 'done'),
  pane('s2', 3),
];
/** Look at an agent in Herdr for a while, with the deck redrawing. */
function look(d, ms) {
  d.h.tick(ms);
  d.app.render();
}

test('a finished agent seen in Herdr for two seconds shows Ready and leaves Attention', async () => {
  const d = await local(finished());
  const states = () => [0, 1].map((column) => d.labels('0,' + column)[2]);
  look(d, 1999);
  assert.deepEqual(states(), ['Done', 'Done']);
  await d.show(d.view.panes[2].target);
  assert.deepEqual(d.labels('1,4').slice(0, 2), ['Done', '2 agents']);
  await d.show(d.view.panes[0].target);
  look(d, 1999);
  assert.deepEqual(states(), ['Done', 'Done'], 'looking away starts over');
  look(d, 1);
  assert.deepEqual(states(), ['Ready', 'Done']);

  await d.show(d.view.panes[2].target);
  assert.deepEqual(states(), ['Ready', 'Done']);
  assert.deepEqual(d.labels('1,4').slice(0, 2), ['Done', '1 agent']);
  await d.tap('1,4');
  assert.equal(d.app.selected().pane, 'p2', 'the seen agent is skipped');

  await d.tap('1,3');
  assert.deepEqual(d.labels('0,0'), ['Website', '2 agents', 'Done']);
  await d.show(d.view.panes[1].target);
  look(d, 2000);
  assert.deepEqual(d.labels('0,0'), ['Website', '2 agents', 'Ready']);
});

test('an agent that finishes again shows Done again', async () => {
  const d = await local(finished());
  const state = () => d.labels('0,0')[2];
  look(d, 2000);
  await d.show(d.view.panes[2].target);
  assert.equal(state(), 'Ready');
  for (const [status, label] of [
    ['working', 'Working'],
    ['done', 'Done'],
  ]) {
    d.view.panes[0].reportedStatus = status;
    await d.app.refresh();
    assert.equal(state(), label);
  }
});

test('a deck-only choice does not count as seeing a finished agent', async () => {
  const d = await local(finished());
  await d.show(d.view.panes[2].target);
  await d.tap('0,0');
  assert.equal(d.app.selected().pane, 'p1');
  look(d, 5000);
  assert.equal(d.labels('0,0')[2], 'Done');
});

test('a brief gap in the App view restarts the two seconds but keeps what was seen', async () => {
  const d = await local(finished());
  const gap = async () => {
    d.view.unavailable = true;
    await d.app.refresh();
    d.view.unavailable = false;
    await d.app.refresh();
  };
  look(d, 1500);
  await gap();
  look(d, 1999);
  assert.equal(d.labels('0,0')[2], 'Done');
  look(d, 1);
  assert.equal(d.labels('0,0')[2], 'Ready');
  await gap();
  assert.equal(d.labels('0,0')[2], 'Ready');
  // Another App home is another set of agents, even with the same pane ids.
  await d.prefer({ herdrAppHome: '/fixture/two' });
  assert.equal(d.labels('0,0')[2], 'Done');
});

test('with focus consent, Attention skips a seen agent on the fresh read too', async (t) => {
  const d = await verified(t);
  const [first, second] = d.peer.world.spaces[0].tabs[0].terminals;
  first.status = second.status = 'done';
  await d.app.refresh();
  look(d, 2000);
  assert.equal(d.labels('0,0')[2], 'Ready');
  Object.assign(d.peer.status, { focused_pane: 'p3', agent: 't3' });
  await d.app.refresh();
  assert.deepEqual(d.labels('1,4'), ['Done', '1 agent']);
  await d.tap('1,4');
  assert.deepEqual(d.focused(), ['p2']);

  // It started waiting after the last observation, so it outranks the target.
  const e = await verified(t);
  const agents = e.peer.world.spaces[0].tabs[0].terminals;
  agents[0].status = agents[1].status = 'done';
  await e.app.refresh();
  look(e, 2000);
  Object.assign(e.peer.status, { focused_pane: 'p3', agent: 't3' });
  await e.app.refresh();
  agents[0].status = 'blocked';
  await e.tap('1,4');
  assert.deepEqual(e.focused(), []);
});
