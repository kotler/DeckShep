'use strict';
const test = require('node:test'),
  assert = require('node:assert/strict');
const {
  rowSlots,
  sessionSlots,
  summarizeSession,
} = require('../../src/domain/session-groups');
const { keyFace } = require('../../src/app/key-face');
const { needsContext } = require('../../src/domain/layout');
const P = require('../../src/app/preferences');
const S = require('../../src/schemas');
const defaults = require('../../com.kotl3r.deckshep.sdPlugin/config.json');

const slots = [
  { session: 's2', block: 'a' },
  { session: 's1', block: 'b' },
  { session: 's2', block: 'c' },
];
const agent = (state, over = {}) => ({
  session: 's',
  block: state,
  pid: 1,
  app: 'codex',
  name: 'codex',
  state,
  ...over,
});
const entry = (state, selected = false) => ({ shown: agent(state), selected });

test('session keys keep the order of their first agent slot', () => {
  assert.deepEqual(sessionSlots(slots), [
    { session: 's2', block: '' },
    { session: 's1', block: '' },
  ]);
  assert.equal(
    rowSlots(slots, false, 's1'),
    slots,
    'the flat row is as before',
  );
  assert.deepEqual(rowSlots(slots, true, null), sessionSlots(slots));
  assert.deepEqual(rowSlots(slots, true, 's2'), [slots[0], slots[2]]);
  assert.deepEqual(rowSlots(slots, true, 'gone'), []);
});

test('a session shows its most urgent state: input, error, done, working, idle', () => {
  const order = ['blocked', 'error', 'done', 'working', 'idle', 'unknown'];
  for (let i = 0; i < order.length; i++) {
    const entries = order
      .slice(i)
      .reverse()
      .map((state) => entry(state));
    const summary = summarizeSession(entries);
    assert.equal(summary.shown.state, order[i]);
    assert.equal(summary.count, order.length - i);
    assert.equal(summary.selected, false);
  }
  const first = { shown: agent('error', { block: 'first' }), selected: false };
  assert.equal(
    summarizeSession([first, entry('error', true)]).shown.block,
    'first',
    'ties keep slot order',
  );
  assert.equal(summarizeSession([first, entry('idle', true)]).selected, true);
  assert.equal(summarizeSession([]), null);
});

test('session, Back and Page faces', () => {
  const base = {
    scope: 'rex',
    backendName: 'Rex',
    offline: false,
    now: 1000,
    contextStamp: 'stamp',
    mode: 'unknown',
    target: undefined,
    bridge: { slots, agents: slots },
    bank: 0,
    gaps: 0,
    config: defaults,
    feedback: null,
    notice: null,
    pulse: () => 0,
  };
  const shown = agent('blocked', { kind: 'permission' });
  const face = (count) =>
    keyFace({
      ...base,
      action: 'session:0',
      agentView: {
        slotPresent: true,
        agent: shown,
        shown,
        elapsedMs: 0,
        selected: true,
      },
      sessionView: { label: 'SLACK', count },
    });
  const spec = face(12);
  assert.deepEqual(spec.lines, ['SLACK', '12 agents', 'Approve']);
  assert.equal(spec.state, 'approval', 'state has a shape cue');
  assert.equal(spec.color, defaults.palette.blocked);
  assert.equal(spec.badge, 'selected');
  assert.equal(spec.icon, 'blank', 'no provider mark: sessions can be mixed');
  assert.equal(face(1).lines[1], '1 agent');
  const empty = (over) =>
    keyFace({
      ...base,
      action: 'session:0',
      agentView: { slotPresent: false, elapsedMs: 0, selected: false },
      ...over,
    }).lines;
  assert.deepEqual(empty({}), ['No session']);
  assert.deepEqual(empty({ offline: true }), ['Rex offline']);
  assert.deepEqual(
    keyFace({ ...base, action: 'sessions', openLabel: 'SLACK' }).lines,
    ['Back', 'SLACK'],
  );
  const toggle = (grouped) =>
    keyFace({ ...base, action: 'groupSessions', grouped });
  assert.deepEqual(toggle(false).lines, ['Group', 'by session']);
  assert.deepEqual(toggle(true).lines, ['Show all', 'agents']);
  assert.notEqual(toggle(false).icon, toggle(true).icon, 'a shape cue too');
  assert.deepEqual(
    keyFace({
      ...base,
      action: 'banknext',
      paged: {
        slots: Array.from({ length: 6 }, (_, i) => ({
          session: 's' + i,
          block: '',
        })),
        agents: [{ session: 's5', block: '' }],
      },
    }).lines,
    ['Page', '1/2', '1 off-page'],
  );
});

test('session keys and Back are local: they never need an input context', () => {
  assert.equal(needsContext('session:0'), false);
  assert.equal(needsContext('sessions'), false);
  assert.equal(needsContext('groupSessions'), false);
});

test('grouping is an opt-in Rex preference that survives a save', () => {
  assert.equal(P.view(defaults).groupBySession, false);
  assert.equal(
    P.profileConfig(defaults, P.store(), 'rex').groupBySession === true,
    false,
  );
  const saved = P.store(
    P.serialize(P.update(P.store(), 'rex', { groupBySession: true })),
  );
  assert.equal(S.globalSettings.safeParse(P.serialize(saved)).success, true);
  assert.equal(
    P.view(P.profileConfig(defaults, saved, 'rex')).groupBySession,
    true,
  );
  assert.equal(
    P.view(P.profileConfig(defaults, saved, 'herdr')).groupBySession,
    false,
  );
  assert.throws(() => P.update(P.store(), 'herdr', { groupBySession: true }));
  assert.throws(() => P.normalize({ groupBySession: 'yes' }));
  assert.throws(() => S.validate('config', { groupBySession: 'yes' }));
});
