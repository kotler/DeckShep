const { test } = require('node:test');
const assert = require('node:assert/strict');
const { OmarchyDictation } = require('../../src/omarchy/dictation');

const tick = () => new Promise((resolve) => setImmediate(resolve));

function fixture(destinationBound = true) {
  const f = { sent: [], phase: 'idle', now: 400, timers: [] };
  f.dictation = new OmarchyDictation(
    {
      choice: () => 'superwhisper',
      phase: async () => f.phase,
      run: async (verb) => f.sent.push(verb),
      destinationBound: () => destinationBound,
      guard: () => () => {},
      later: (run) => f.timers.push(run),
    },
    () => f.now,
  );
  f.dictation.open(new Set(['window/a', 'window/b', 'window']));
  f.dictation.shown('window/a', 'ready');
  return f;
}

test('Omarchy does not offer dictation without a bound insertion destination', async () => {
  const f = fixture(false);
  await f.dictation.look(true);
  assert.deepEqual(f.dictation.face('window', true).lines, [
    'No',
    'safe target',
  ]);
  assert.throws(
    () => f.dictation.start('window', 'window/a', { at: f.now }, () => {}),
    /unavailable/,
  );
  assert.deepEqual(f.sent, []);
});

test('Omarchy stop stays bound to the agent selected at dictation start', async () => {
  const f = fixture();
  await f.dictation.look(true);
  f.dictation.start('window', 'window/a', { at: f.now }, () => {});
  await tick();
  f.phase = 'recording';
  await f.dictation.look(true);
  f.dictation.shown('window/b', 'ready');
  assert.deepEqual(f.dictation.face('window', true).lines, [
    'Back to',
    'agent',
  ]);
  f.dictation.stop(true);
  await tick();
  assert.deepEqual(f.sent, ['start']);
});

test('Omarchy requests cancellation when its bound destination changes after stop', async () => {
  const f = fixture();
  await f.dictation.look(true);
  f.dictation.start('window', 'window/a', { at: f.now }, () => {});
  await tick();
  f.phase = 'recording';
  await f.dictation.look(true);
  f.now += 351;
  f.dictation.stop(true);
  await tick();
  f.dictation.shown('window/b', 'ready');
  await tick();
  assert.deepEqual(f.sent, ['start', 'stop', 'cancel']);
});
