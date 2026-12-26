const { test } = require('node:test');
const assert = require('node:assert/strict');
const { MotionCues, outranks } = require('../../src/domain/motion-cues');

const at = (id, state, attentionId = null, binding = id) => ({
  id,
  agent: state && { binding, state, attentionId },
});
/** What each reading of one agent brought, after the first. */
function readings(...states) {
  const cues = new MotionCues();
  return states
    .map((state) => cues.observe([at('a', ...[state].flat())]))
    .map((news) => news.map(({ kind }) => kind).join())
    .slice(1);
}

test('a new wait, error or reply is news once, and nothing else is', () => {
  assert.deepEqual(
    readings(
      'working',
      ['question', 'q1'],
      ['question', 'q1'],
      'working',
      ['approval', 'p1'],
      'working',
      ['error', 'e1'],
      ['error', 'e1'],
      'working',
      ['done', 'd1'],
      'ready',
    ),
    ['waiting', '', '', 'waiting', '', 'error', '', '', 'done', ''],
  );
});

test('the first reading of an agent is silent, also after nobody watched', () => {
  const cues = new MotionCues();
  assert.deepEqual(cues.observe([at('a', 'question', 'q1')]), []);
  assert.deepEqual(
    cues.observe([at('a', 'question', 'q1'), at('b', 'error', 'e')]),
    [],
  );
  cues.interrupt();
  assert.deepEqual(cues.observe([at('a', 'done', 'd'), at('b', null)]), []);
  assert.deepEqual(cues.observe([at('a', 'done', 'd'), at('b', 'done')]), []);
});

test('a second request in the same state is news, but a seen one is not', () => {
  assert.deepEqual(
    readings(
      'working',
      ['question', 'q1'],
      ['question', 'q2'],
      ['question', null], // Seen.
      ['question', 'q2'],
      ['question', 'q3'],
    ),
    ['waiting', 'waiting', '', '', 'waiting'],
  );
  assert.deepEqual(readings('working', ['done', 'd'], 'ready', ['done', 'd']), [
    'done',
    '',
    '',
  ]);
});

test('an ID that arrives after its state is not a second request', () => {
  assert.deepEqual(
    readings(
      ['question', 'q1'],
      'working',
      ['question', null],
      ['question', 'q2'],
    ),
    ['', 'waiting', ''],
  );
});

test('a new time alone is no news, a new state with a new time is', () => {
  const time = (s) => `2026-12-25T10:00:0${s}.000Z`;
  assert.deepEqual(
    readings(
      'working',
      ['done', time(1)],
      ['done', time(2)],
      'working',
      ['done', time(3)],
      ['approval', time(3)],
    ),
    ['done', '', '', 'done', 'waiting'],
  );
});

test('a failed or unknown reading neither replays news nor hides it', () => {
  for (const gap of [null, 'unknown']) {
    assert.deepEqual(
      readings(['question', 'q1'], gap, ['question', 'q1'], gap, [
        'question',
        'q2',
      ]),
      ['', '', '', 'waiting'],
      String(gap),
    );
    assert.deepEqual(readings('working', gap, ['error', null]), ['', 'error']);
  }
  assert.deepEqual(readings('unknown', ['question', 'q']), ['']);
});

test('a new agent in a slot, or one that came back, inherits nothing', () => {
  const cues = new MotionCues();
  cues.observe([at('a', 'working')]);
  assert.deepEqual(cues.observe([at('a', 'question', 'q', 'other')]), []);
  cues.observe([]);
  assert.deepEqual(cues.observe([at('a', 'done', 'd', 'other')]), []);
});

test('the most urgent news comes first, and equals keep their order', () => {
  const cues = new MotionCues();
  const ids = ['a', 'b', 'c', 'd'];
  cues.observe(ids.map((id) => at(id, 'working')));
  assert.deepEqual(
    cues
      .observe([
        at('a', 'done', '1'),
        at('b', 'error', '2'),
        at('c', 'question', '3'),
        at('d', 'approval', '4'),
      ])
      .map(({ id }) => id),
    ['c', 'd', 'b', 'a'],
  );
  assert.equal(outranks('waiting', 'waiting'), true);
  assert.equal(outranks('error', 'waiting'), false);
  assert.equal(outranks('error', 'arrived'), true);
  assert.equal(outranks('arrived', 'done'), false);
});

test('Herdr counts its states, so a new number alone is no news', () => {
  assert.deepEqual(
    readings('working', ['question', '1'], 'unknown', ['question', '2']),
    ['waiting', '', ''],
  );
  assert.deepEqual(readings(['question', '1'], 'working', ['question', '2']), [
    '',
    'waiting',
  ]);
});

test('an app with several waiting chats has news only when one joins', () => {
  const list = (...ids) => ['question', JSON.stringify(ids)];
  assert.deepEqual(
    readings(list('a/1', 'b/1'), ['question', 'a/1'], list('a/1', 'c/1')),
    ['', 'waiting'],
  );
  assert.deepEqual(readings(['question', 'a/1'], ['question', '[broken']), [
    'waiting',
  ]);
});

test('a reading from before nobody watched cannot make the next one news', () => {
  const cues = new MotionCues();
  const old = new Set(['a']);
  assert.deepEqual(cues.observe([at('a', 'working')], old), []);
  assert.deepEqual(cues.observe([at('a', 'question', 'q')]), []);
  assert.deepEqual(cues.observe([at('a', 'question', 'r')], old), [
    { id: 'a', kind: 'waiting' },
  ]);
});

test('an app that returns to an older reply or request has no news', () => {
  assert.deepEqual(
    readings('working', ['done', 'b/1'], ['question', 'a/1'], ['done', 'b/1']),
    ['done', 'waiting', ''],
  );
  assert.deepEqual(
    readings(
      ['approval', JSON.stringify(['a/1', 'b/1'])],
      ['question', 'b/1'],
      ['question', 'b/2'],
    ),
    ['', 'waiting'],
  );
});
