const { test } = require('node:test');
const assert = require('node:assert/strict');
const { appTile, appState } = require('../../src/app/herdr-app-view');
const { appProvider } = require('../../src/domain/app-navigation');
const palette =
  require('../../com.kotl3r.deckshep.sdPlugin/config.json').palette;

const target = { space: 's1', tab: 'b1', pane: 'p1', terminal: 't1' };
function tile(pane, extra = {}) {
  return appTile({
    key: { settings: {}, coordinates: { row: 0, column: 0 }, appearance: 0 },
    pane,
    slot: pane?.target,
    selected: null,
    preview: false,
    online: true,
    consent: true,
    bank: 0,
    banks: 1,
    now: 0,
    palette,
    ...extra,
  });
}
test('App pane tiles use the shared status palette, provider icon and agent layout', () => {
  const shown = tile({
    target,
    reportedApp: 'codex',
    reportedStatus: 'working',
    name: 'Fix tests',
    folderName: 'DeckShep',
  });
  assert.equal(shown.agent, true);
  assert.equal(shown.icon, 'codex');
  assert.equal(shown.color, palette.working);
  assert.deepEqual(shown.lines, ['Fix tests', 'DeckShep', 'Working']);
  const unnamed = tile({
    target,
    reportedApp: 'claude',
    reportedStatus: 'blocked',
    name: null,
  });
  assert.equal(unnamed.icon, 'claude-code');
  assert.deepEqual(unnamed.lines, ['Claude …', 'No folder', 'Waiting']);
});
test('unknown App words fall back to neutral visuals and never invent a provider', () => {
  assert.equal(appProvider('my-agent'), null);
  assert.equal(appProvider(null), null);
  assert.deepEqual(appState('sleeping', palette), {
    label: 'Unknown',
    shape: 'unknown',
    color: palette.unknown,
  });
  assert.equal(appState('idle', palette).color, palette.ready);
  const shown = tile({
    target,
    reportedApp: 'my-agent',
    reportedStatus: null,
    name: null,
  });
  assert.equal(shown.icon, 'blank');
  assert.equal(shown.color, palette.unknown);
  assert.equal(shown.lines[0], 'Terminal');
});

test('stable slots retain gaps, ignore a selected shell and rank completed agents after waiting or errored peers', () => {
  const { appRoster } = require('../../src/domain/app-navigation');
  const panes = Array.from({ length: 7 }, (_, i) => ({
    target: { space: 's', tab: 'b', pane: 'p' + i, terminal: 't' + (i + 1) },
    name: 'Job ' + i,
    reportedApp: i ? 'codex' : null,
    reportedStatus: [
      null,
      'done',
      null,
      'blocked',
      'error',
      'ready',
      'blocked',
    ][i],
  }));
  const selected = panes[0].target;
  const project = (previous, listing, start = selected) =>
    appRoster(previous, { panes: listing, selected }, start);
  const first = project([], panes);
  assert.equal(first.slots.length, 5);
  assert(
    !first.slots.includes(panes[2].target),
    'a retained provider with null status is a shell',
  );
  assert.equal(first.next, panes[1]);
  assert.equal(first.attention.agent, panes[3]);
  const reversed = project(first.slots, panes.toReversed(), panes[3].target);
  assert.equal(reversed.attention.agent, panes[6]);
  assert.deepEqual(reversed.slots, first.slots);
  const last = project(first.slots, panes.slice(0, 3));
  assert.equal(last.attention.kind, 'done');
  assert.equal(last.entries[4], undefined);
});
test('reconciliation reads each retained reference a bounded number of times as closed slots accumulate', () => {
  const { appRoster } = require('../../src/domain/app-navigation');
  function work(count) {
    let reads = 0;
    const slots = Array.from({ length: count }, (_, i) => ({
      space: 's',
      tab: 'b',
      get pane() {
        reads++;
        return 'p' + i;
      },
      terminal: 't' + (i + 1),
    }));
    const cohort = slots.slice(-5).map((target) => ({
      target,
      reportedApp: 'codex',
      reportedStatus: 'idle',
      name: null,
    }));
    const result = appRoster(slots, { panes: cohort, selected: null }, null);
    assert.equal(result.slots.length, count);
    assert.equal(result.occupied.length, 5);
    return reads;
  }
  const small = work(64),
    large = work(128);
  assert(small >= 64);
  assert(large <= 2 * small && large < 128 * 4);
});

test('App navigation preserves mode, reason, count and state at legible sizes in both styles', () => {
  const { svg } = require('../../src/render/visuals');
  const pane = {
    target,
    name: 'Job',
    reportedApp: 'codex',
    reportedStatus: 'done',
  };
  for (const style of ['classic', 'signal']) {
    for (const consent of [false, true]) {
      const selected = svg(tile(pane, { style, consent, selected: target }));
      const attention = svg(
        tile(pane, {
          style,
          consent,
          key: { coordinates: { row: 1, column: 4 }, settings: {} },
          mapped: 'attention',
          reason: 'done',
          attentionCount: 2,
        }),
      );
      const waiting = svg(
        tile({ ...pane, reportedStatus: 'blocked' }, { style, consent }),
      );
      assert.match(waiting, /id="state-question"/);
      for (const face of [selected, attention, waiting]) {
        if (face !== attention) assert.match(face, />Job</);
        assert.doesNotMatch(face, />Request(?: only)?</);
        if (!consent) assert.match(face, />Deck only</);
        else assert.doesNotMatch(face, />Deck only</);
        assert(
          [...face.matchAll(/font-size="(\d+)"/g)].every(
            ([, size]) => Number(size) >= 20,
          ),
        );
      }
      assert.doesNotMatch(selected, />On deck</);
      assert.match(selected, /id="state-done"/);
      assert.match(selected, /id="selected-agent"/);
      assert.match(attention, />Done</);
      assert.match(attention, />2 agents</);
      assert.match(attention, /M12 7v6/);
    }
  }
});

test('navigation release keeps default bottom-row keys and saved provider overrides blank', () => {
  for (const style of ['classic', 'signal']) {
    for (const action of [
      undefined,
      'model',
      'effort',
      'permissions',
      'interrupt',
      'steer',
      'queue',
    ]) {
      for (let column = 0; column < 5; column++) {
        const shown = tile(undefined, {
          key: {
            settings: action ? { action } : {},
            coordinates: { row: 2, column },
          },
          mapped: 'none',
          style,
        });
        assert.deepEqual(shown.lines, []);
        assert.equal(shown.icon, 'blank');
      }
    }
  }
});

test('space, Back and grouping faces pair each state with a shape and mark holds', () => {
  const { svg } = require('../../src/render/visuals');
  const space = {
    id: 's1',
    label: 'Website',
    count: 1,
    status: 'blocked',
    selected: true,
  };
  const live = tile(undefined, { action: 'space:0', space, consent: false });
  assert.deepEqual(live.lines, ['Website', '1 agent', 'Waiting']);
  assert.equal(live.state, 'question');
  assert.equal(live.badge, 'selected');
  assert.equal(live.modeCaption, undefined, 'opening a space is always local');
  assert.equal(
    tile(undefined, { action: 'space:0', space: { ...space, count: 0 } }).state,
    'closed',
  );
  assert.deepEqual(
    tile(undefined, { action: 'space:0', space, online: false }).lines,
    ['Herdr App', 'Unavailable'],
  );
  const toggle = (grouped) =>
    tile(undefined, { action: 'groupSessions', grouped });
  assert.deepEqual(toggle(false).lines, ['Group', 'by space']);
  assert.deepEqual(toggle(true).lines, ['Show all', 'agents']);
  assert.notEqual(toggle(false).icon, toggle(true).icon, 'a shape cue too');
  const back = tile(undefined, { action: 'sessions', openLabel: 'Website' });
  assert.deepEqual(back.lines, ['Back', 'Website']);
  const pane = {
    target,
    name: 'Job',
    reportedApp: 'codex',
    reportedStatus: 'idle',
  };
  for (const style of ['classic', 'signal']) {
    for (const face of [live, toggle(true), toggle(false), back])
      assert(
        [...svg({ ...face, style }).matchAll(/font-size="(\d+)"/g)].every(
          ([, size]) => Number(size) >= 20,
        ),
      );
    for (const [action, held] of [
      ['next', true],
      ['banknext', true],
      ['attention', false],
      ['collapse', false],
    ])
      assert.equal(
        svg(tile(pane, { action, style })).includes('id="hold-hint"'),
        held,
        action,
      );
  }
});

test('App control keys show the same captions and colours as Rex', () => {
  const { keyFace } = require('../../src/app/key-face');
  const config = require('../../com.kotl3r.deckshep.sdPlugin/config.json');
  const pane = {
    target,
    name: 'Job',
    reportedApp: 'codex',
    reportedStatus: 'idle',
  };
  const slot = (block) => ({ session: 's', block });
  const slots = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map(slot);
  const rex = (action, over = {}) =>
    keyFace({
      action,
      scope: 'rex',
      backendName: 'Rex',
      offline: false,
      now: 0,
      contextStamp: '',
      mode: 'unknown',
      target: undefined,
      bridge: { slots, agents: slots },
      bank: 0,
      gaps: 0,
      config,
      feedback: null,
      notice: null,
      pulse: () => 0,
      ...over,
    });
  const same = (app, expected) => {
    for (const field of ['lines', 'color', 'accent', 'icon'])
      assert.deepEqual(app[field], expected[field], field);
  };
  for (const kind of ['waiting', 'error', 'done'])
    for (const count of [1, 3])
      same(
        tile(pane, {
          action: 'attention',
          reason: kind,
          attentionCount: count,
        }),
        rex('attention', { attention: { kind, count } }),
      );
  same(
    tile(undefined, { action: 'banknext', banks: 2, offPage: 2 }),
    rex('banknext'),
  );
  for (const gaps of [1, 2])
    same(
      tile(undefined, { action: 'collapse', gaps }),
      rex('collapse', { gaps }),
    );
  same(
    tile(undefined, { action: 'sessions', openLabel: 'Site' }),
    rex('sessions', { openLabel: 'Site' }),
  );
  for (const grouped of [false, true]) {
    const { color, accent, icon } = rex('groupSessions', { grouped });
    const app = tile(undefined, { action: 'groupSessions', grouped });
    assert.deepEqual([app.color, app.accent, app.icon], [color, accent, icon]);
  }
  const next = tile(pane, { action: 'next' });
  assert.equal(next.accent, rex('next').accent);
  assert.deepEqual(next.lines, ['Next agent', 'Job'], 'App names its target');
});
