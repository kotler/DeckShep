const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { spawn } = require('node:child_process');
const {
  LIMIT_MS,
  OmarchyDictation,
  dictationGuard,
} = require('../../src/omarchy/dictation');

const settle = () => new Promise((resolve) => setImmediate(resolve));

/** The key over a made-up Superwhisper. */
async function key({ choice = 'superwhisper', enabled = true } = {}) {
  const f = {
    choice,
    enabled,
    phase: 'idle',
    now: 0,
    sent: [],
    guards: [],
    timers: [],
  };
  f.port = new OmarchyDictation(
    {
      choice: () => f.choice,
      phase: async () => {
        if (!f.phase) throw Error('No service');
        return f.phase;
      },
      run: async (verb) => {
        f.sent.push(verb);
        if (f.broken) throw Error('Failed');
      },
      guard: () => {
        const guard = { ends: [] };
        f.guards.push(guard);
        return (last = 'done') => guard.ends.push(last);
      },
      later: (run, ms) => ms === 200 && f.timers.push(run),
    },
    () => f.now,
  );
  f.look = async (phase = f.phase, ms = 200) => {
    f.phase = phase;
    f.now += ms;
    await f.port.look(f.enabled);
    await settle();
  };
  f.face = (front = true) => {
    const { does, lines } = f.port.face('a', front);
    return [does, lines.join(' ')];
  };
  f.start = (talk = { at: f.now }, check = () => {}) => {
    f.port.start('a', 'a', talk, check);
    return settle();
  };
  f.listening = async () => {
    await f.start();
    await f.look('recording');
    assert.deepEqual(f.face(), ['stop', 'Listening']);
  };
  f.port.open(new Set(['a', 'b']));
  f.port.shown('a', 'ready');
  await f.look();
  return f;
}

test('one start and one stop are sent, and the key follows the microphone', async () => {
  const f = await key();
  assert.deepEqual(f.face(), ['start', 'Dictate']);
  const talk = { at: 0 };
  await f.start(talk);
  assert.equal(talk.began, true);
  assert.equal(f.port.active, 'a');
  assert.deepEqual(f.face(), ['stop', 'Starting']);
  await f.look('warming');
  assert.deepEqual(f.face(), ['stop', 'Starting']);
  await f.look('recording');
  assert.deepEqual(f.face(), ['stop', 'Listening']);
  f.port.stop(true);
  f.port.stop(true);
  await settle();
  assert.deepEqual(f.face(), [undefined, 'Finishing']);
  assert.equal(f.port.jumping(), false, 'the words are being typed');
  assert.deepEqual(f.guards[0].ends, []);
  await f.look('transcribing');
  assert.deepEqual(f.guards[0].ends, ['done'], 'the microphone is off');
  await f.look('idle');
  assert.deepEqual(f.face(), ['start', 'Dictate']);
  assert.equal(f.port.active, undefined);
  assert.equal(f.port.jumping(), true);
  assert.deepEqual(f.sent, ['start', 'stop']);
});

test('the grey key says what is missing, and refuses to start', async () => {
  for (const [options, phase, text] of [
    [{ enabled: false }, 'idle', 'Not turned on'],
    [{ choice: '' }, 'idle', 'Set dictation'],
    [{ choice: 'voxtype' }, 'idle', 'Not supported'],
    [{}, '', 'Not running'],
    [{}, 'recording', 'Mic in use'],
    [{}, 'something new', 'Mic in use'],
    [{}, 'warming', 'Warming up'],
  ]) {
    const f = await key(options);
    await f.look(phase);
    assert.deepEqual(f.face(), [undefined, text]);
    assert.throws(() => f.start(), /unavailable/);
    // What somebody started at the keyboard is not DeckShep's to end.
    f.port.stop(true);
    f.port.discard();
    f.port.close();
    await settle();
    assert.deepEqual([f.sent, f.guards], [[], []]);
  }
  const f = await key();
  assert.deepEqual(f.face(false), [undefined, 'Agent not ready']);
  for (const place of ['away', 'asking', 'lost']) {
    f.port.shown('a', place);
    assert.throws(() => f.start(), /unavailable/);
  }
  f.port.shown('a', 'ready');
  f.choice = 'hex';
  assert.throws(
    () => f.start(),
    /unavailable/,
    'chosen since the last reading',
  );
  f.choice = 'superwhisper';
  f.now += 2001;
  assert.throws(() => f.start(), /unavailable/, 'an old reading');
  assert.deepEqual(f.sent, []);
});

test('a refused permit starts nothing and leaves no guard behind', async () => {
  const f = await key();
  assert.throws(
    () =>
      f.start({ at: 0 }, () => {
        throw Error('Press changed');
      }),
    /Press changed/,
  );
  await settle();
  assert.deepEqual(f.sent, []);
  assert.deepEqual(f.guards[0].ends, ['done']);
  await f.start({ at: 0, over: true });
  assert.deepEqual(f.sent, [], 'let go before it began');
});

test('away from its agent it keeps the words until the user chooses', async () => {
  const f = await key();
  await f.listening();
  f.port.shown(null, 'away');
  assert.deepEqual(f.face(), ['return', 'Back to agent']);
  assert.equal(f.port.jumping(), true);
  // The end of a hold, or a press on a face that has just changed.
  f.port.stop();
  f.port.stop(true);
  await settle();
  assert.deepEqual(f.sent, ['start']);
  // Any other agent can have them.
  f.port.shown('b', 'ready');
  assert.deepEqual(f.face(), ['stop', 'Listening']);
  f.port.shown('b', 'asking');
  assert.deepEqual(f.face(), ['discard', 'Discard or answer']);
  f.port.stop(true);
  f.port.shown(null, 'lost');
  assert.deepEqual(f.face(), ['discard', 'Discard']);
  f.port.shown(null, 'away');
  f.port.open(new Set(['b']));
  assert.deepEqual(f.face(), ['discard', 'Discard'], 'its window closed');
  f.port.discard();
  await settle();
  assert.deepEqual(f.sent, ['start', 'cancel']);
  assert.equal(f.port.jumping(), true, 'nothing is typed');
});

test('a stop that comes before the microphone is repeated, but only while it is on', async () => {
  const f = await key();
  await f.start();
  f.port.stop();
  await settle();
  await f.look('idle', 2000);
  assert.deepEqual(f.face(), [undefined, 'Finishing']);
  await f.look('recording', 500);
  assert.deepEqual(f.sent, ['start', 'stop', 'stop']);
  await f.look('recording', 500);
  assert.equal(f.sent.length, 3, 'not before a second has passed');
  // The user has gone elsewhere, where the words must not be typed.
  f.port.shown(null, 'away');
  await f.look('recording', 1001);
  assert.deepEqual(f.sent.slice(3), ['cancel']);
  await f.look('recording', 1001);
  await f.look('recording', 1001);
  assert.equal(f.sent.length, 4, 'it does not go on forever');
  f.port.shown('a', 'ready');
  assert.deepEqual(f.face(), ['stop', 'Did not stop']);
  f.port.stop(true);
  await settle();
  assert.equal(f.sent.at(-1), 'stop');
  await f.look('idle');
  assert.equal(f.port.active, undefined);
});

test('a start that nothing answers says so, and can be tried again', async () => {
  const f = await key();
  await f.start();
  await f.look('idle', 4001);
  assert.deepEqual(f.face(), ['start', 'Did not start']);
  assert.equal(f.port.active, undefined);
  await f.start();
  assert.deepEqual(f.sent, ['start', 'start']);
  assert.deepEqual(f.guards[0].ends, ['done']);
  // One that was only late is still the key's own.
  await f.look('idle', 4001);
  await f.look('recording');
  assert.deepEqual(f.face(), ['stop', 'Listening']);
  await f.look('idle');
  f.broken = true;
  await f.start();
  assert.deepEqual(f.face(), ['start', 'Did not start']);
  await f.look('idle', 30_001);
  assert.deepEqual(f.face(), ['start', 'Dictate']);
});

test('two minutes end it, with the words only where they belong', async () => {
  for (const [place, verb] of [
    ['ready', 'stop'],
    ['away', 'cancel'],
    ['asking', 'cancel'],
  ]) {
    const f = await key();
    await f.listening();
    f.port.shown('a', place);
    await f.look('recording', LIMIT_MS - 1000);
    assert.deepEqual(f.sent, ['start']);
    await f.look('recording', 1000);
    assert.deepEqual(f.sent, ['start', verb]);
  }
});

test('a lost key or withdrawn consent leaves the last word to the guard', async () => {
  for (const [place, verb] of [
    ['ready', 'stop'],
    ['away', 'cancel'],
  ]) {
    const f = await key();
    await f.listening();
    f.port.shown('a', place);
    f.port.gone();
    f.port.close();
    await settle();
    assert.equal(f.guards[0].ends[0], verb);
    assert.deepEqual(f.sent, ['start']);
  }
  const f = await key();
  await f.listening();
  f.enabled = false;
  await f.look();
  assert.equal(f.guards[0].ends[0], 'stop');
});

test('dictation that ends without the key is followed, and so is a lost service', async () => {
  const f = await key();
  await f.listening();
  await f.look('transcribing');
  assert.deepEqual(f.face(), [undefined, 'Finishing']);
  assert.deepEqual(f.guards[0].ends, ['done']);
  await f.look('idle');
  assert.deepEqual(f.face(), ['start', 'Dictate']);
  await f.listening();
  await f.look('', 4000);
  assert.deepEqual(f.face(), ['stop', 'Listening'], 'one missed answer');
  await f.look('', 1001);
  assert.deepEqual(f.face(), [undefined, 'Not running']);
  assert.deepEqual(f.sent, ['start', 'start', 'cancel']);
});

test('it reads the phase often while it listens, and stops doing so', async () => {
  const f = await key();
  assert.equal(f.timers.length, 0);
  await f.start();
  assert.equal(f.timers.length, 1);
  f.phase = 'recording';
  f.timers.shift()();
  await settle();
  assert.deepEqual(f.face(), ['stop', 'Listening']);
  assert.equal(f.timers.length, 1);
  f.phase = 'idle';
  f.timers.shift()();
  await settle();
  assert.equal(f.timers.length, 0);
});

test('an agent that shares its window cannot be dictated to', async () => {
  const f = await key();
  assert.equal(f.port.takes({ members: ['one'] }), true);
  assert.equal(f.port.takes({ members: ['one', 'two'] }), false);
});

test(
  'the guard discards dictation when the plugin is gone or hangs',
  { skip: !fs.existsSync('/usr/bin/bash') },
  async (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ds-guard-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const program = path.join(dir, 'program');
    fs.writeFileSync(program, '#!/bin/sh\necho "$1" >> "$0.log"\n', {
      mode: 0o700,
    });
    const said = () => {
      try {
        return fs.readFileSync(program + '.log', 'utf8').trim();
      } catch {
        return '';
      }
    };
    const says = async (wanted) => {
      for (let n = 0; n < 200 && said() !== wanted; n++)
        await new Promise((resolve) => setTimeout(resolve, 20));
      assert.equal(said(), wanted);
      fs.rmSync(program + '.log', { force: true });
    };
    dictationGuard(program, 20)('stop');
    await says('stop');
    dictationGuard(program, 20)('cancel');
    await says('cancel');
    dictationGuard(program, 0.2);
    await says('cancel');
    // The plugin is killed, so it can say nothing.
    const plugin = spawn(
      process.execPath,
      [
        ...['--import', 'tsx', '-e'],
        `require('./src/omarchy/dictation').dictationGuard(process.env.PROGRAM, 20); console.log('up'); setInterval(() => {}, 1000)`,
      ],
      {
        cwd: path.join(__dirname, '../..'),
        env: { ...process.env, PROGRAM: program },
      },
    );
    await once(plugin.stdout, 'data');
    assert.equal(said(), '');
    plugin.kill('SIGKILL');
    await says('cancel');
    dictationGuard(program, 0.3)();
    await new Promise((resolve) => setTimeout(resolve, 600));
    assert.equal(said(), '', 'a released guard does nothing');
  },
);
