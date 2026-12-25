const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  ShepVisits,
  VISIT_AFTER_MS,
  VISIT_GAP_MS,
} = require('../../src/domain/shep-visits');

const at = (id, state = 'working', binding = id) => ({
  id,
  agent: state && { state, binding },
});
const SCENES = [
  ['wave', 'peek', 'fetch', 'flyby'],
  ['graze', 'hop', 'look'],
];

test('an agent is ready for a visit after exactly a minute of work', () => {
  const v = new ShepVisits();
  v.observe([at('a')], 10);
  assert.equal(v.pick(['a'], 9 + VISIT_AFTER_MS), undefined);
  assert.equal(v.pick(['a'], 10 + VISIT_AFTER_MS), 'a');
  assert.equal(v.pick(['b'], 10 + VISIT_AFTER_MS), undefined);
});

test('the longest work comes first, then the order of the keys', () => {
  const v = new ShepVisits();
  v.observe([at('a', 'ready'), at('b'), at('c')], 0);
  v.observe([at('a'), at('b'), at('c')], 5);
  assert.equal(v.pick(['a', 'b', 'c'], 1e6), 'b');
  assert.equal(v.pick(['a', 'c', 'b'], 1e6), 'c');
});

test('a pause restarts the minute, and only a finished task may have another visit', () => {
  for (const pause of ['question', 'approval', 'unknown', null]) {
    const v = new ShepVisits();
    v.observe([at('a')], 0);
    v.observe([at('a', pause)], 50_000);
    v.observe([at('a')], 55_000);
    assert.equal(v.pick(['a'], VISIT_AFTER_MS), undefined, String(pause));
    assert.equal(v.pick(['a'], 55_000 + VISIT_AFTER_MS), 'a');
    v.start('a', 200_000, ...SCENES);
    v.observe([at('a', pause)], 210_000);
    v.observe([at('a')], 220_000);
    assert.equal(v.pick(['a'], 1e9), undefined, 'the same task');
  }
  for (const next of [
    at('a', 'ready'),
    at('a', 'done'),
    at('a', 'error'),
    at('a', 'working', 'new agent'),
  ]) {
    const v = new ShepVisits();
    v.observe([at('a')], 0);
    v.start('a', 0, ...SCENES);
    v.observe([next], 1);
    v.observe([at('a', 'working', next.agent.binding)], 2);
    assert.equal(v.pick(['a'], 1e9), 'a', JSON.stringify(next));
  }
});

test('starts keep their distance, and every third is the sheep', () => {
  const v = new ShepVisits();
  const scenes = [];
  for (let i = 0; i < 11; i++) {
    const now = i * VISIT_GAP_MS;
    assert.ok(v.due(now));
    scenes.push(v.start('a', now, ...SCENES));
    assert.ok(!v.due(now + VISIT_GAP_MS - 1));
  }
  assert.deepEqual(scenes, [
    ...['wave', 'peek', 'graze'],
    ...['fetch', 'flyby', 'hop'],
    ...['wave', 'peek', 'look'],
    ...['fetch', 'flyby'],
  ]);
});
