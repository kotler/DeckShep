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
  runDictation,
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
      choice: () => {
        if (f.choice === 'broken') throw Error('Unreadable');
        return f.choice;
      },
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
  /** Another place, seen for long enough to press the key. */
  f.go = (id, place) => {
    f.port.shown(id, place);
    f.now += 351;
  };
  f.port.open(new Set(['a', 'b']));
  f.go('a', 'ready');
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
  assert.equal(f.port.typing, true);
  assert.deepEqual(f.guards[0].ends, []);
  await f.look('transcribing');
  assert.deepEqual(f.guards[0].ends, ['done'], 'the microphone is off');
  await f.look('idle');
  assert.deepEqual(f.face(), ['start', 'Dictate']);
  assert.equal(f.port.active, undefined);
  assert.equal(f.port.typing, false);
  assert.deepEqual(f.sent, ['start', 'stop']);
});

test('the grey key says what is missing, and refuses to start', async () => {
  for (const [options, phase, text] of [
    [{ enabled: false }, 'idle', 'Not turned on'],
    [{ choice: '' }, 'idle', 'Set dictation'],
    [{ choice: 'voxtype' }, 'idle', 'Not supported'],
    [{ choice: 'broken' }, 'idle', 'Unavailable'],
    [{}, '', 'Not running'],
    [{}, 'recording', 'Mic in use'],
    [{}, 'something new', 'Mic in use'],
    [{}, 'warming', 'Warming up'],
  ]) {
    const f = await key(options);
    await f.look(phase);
    assert.deepEqual(f.face(), [undefined, text]);
    assert.throws(() => f.start(), /unavailable|Unreadable/);
    // What somebody started at the keyboard is not DeckShep's to end.
    f.port.stop(true);
    f.port.discard();
    f.port.close();
    await settle();
    assert.deepEqual([f.sent, f.guards], [[], []]);
  }
  const f = await key();
  assert.deepEqual(f.face(false), [undefined, 'Agent not ready']);
  for (const place of ['away', 'asking', 'unknown', 'lost']) {
    f.port.shown('a', place);
    assert.throws(() => f.start(), /unavailable/);
    if (place === 'unknown')
      assert.deepEqual(f.face(), [undefined, 'No status']);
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
  f.go(null, 'away');
  assert.deepEqual(f.face(), ['return', 'Back to agent']);
  assert.equal(f.port.typing, false);
  // The end of a hold, or a press on a face that has just changed.
  f.port.stop();
  f.port.stop(true);
  await settle();
  assert.deepEqual(f.sent, ['start']);
  // Any other agent can have them.
  f.go('b', 'ready');
  assert.deepEqual(f.face(), ['stop', 'Listening']);
  f.port.jumping(true);
  f.port.stop(true);
  f.port.jumping(false);
  f.port.stop(true);
  await settle();
  assert.deepEqual(f.sent, ['start'], 'the deck was opening a window');
  f.go('b', 'unknown');
  assert.deepEqual(f.face(), ['discard', 'Discard no status']);
  f.go('b', 'asking');
  assert.deepEqual(f.face(), ['discard', 'Discard or answer']);
  f.port.stop(true);
  f.go(null, 'lost');
  assert.deepEqual(f.face(), ['discard', 'Discard']);
  // A second agent has started in the window, so there is nothing to return to.
  f.go('a', 'away');
  assert.deepEqual(f.face(), ['discard', 'Discard']);
  f.go(null, 'away');
  f.port.open(new Set(['b']));
  assert.deepEqual(f.face(), ['discard', 'Discard'], 'its window closed');
  f.port.discard();
  await settle();
  assert.deepEqual(f.sent, ['start'], 'the press was meant for Back to agent');
  f.now += 351;
  f.port.discard();
  await settle();
  assert.deepEqual(f.sent, ['start', 'cancel']);
  assert.equal(f.port.typing, false);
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
  f.go('a', 'ready');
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
  await f.start();
  await f.look('idle', 10_001);
  assert.deepEqual(f.face(), ['start', 'Dictate']);
});

test('a start that was refused does not claim what the user starts later', async () => {
  const f = await key();
  f.broken = true;
  await f.start();
  assert.deepEqual(f.face(), ['start', 'Did not start']);
  assert.deepEqual(f.guards[0].ends, ['done']);
  await f.look('recording');
  assert.deepEqual(f.face(), [undefined, 'Mic in use']);
  f.port.stop(true);
  f.port.gone();
  await settle();
  assert.deepEqual(f.sent, ['start']);
  await f.look('idle');
  assert.deepEqual(f.face(), ['start', 'Dictate']);
});

test('a microphone that comes on after its stop is turned off again', async () => {
  const f = await key();
  await f.start();
  f.port.stop(true);
  await settle();
  await f.look('idle', 3500);
  assert.deepEqual(f.face(), ['start', 'Dictate'], 'the key is free again');
  assert.equal(f.port.typing, false);
  assert.deepEqual(f.guards[0].ends, [], 'but its guard stays');
  await f.look('recording', 1000);
  assert.deepEqual(f.sent, ['start', 'stop', 'cancel']);
  await f.look('idle');
  assert.deepEqual(f.guards[0].ends, ['done']);
});

test('the end of a hold counts once the desktop can be read again', async () => {
  for (const [place, id, sent] of [
    ['ready', 'a', ['start', 'stop']],
    ['ready', 'b', ['start']],
    ['away', null, ['start']],
  ]) {
    const f = await key();
    await f.listening();
    f.port.shown('a', 'lost');
    f.port.stop();
    f.port.shown(id, place);
    f.port.shown('a', 'ready');
    await settle();
    assert.deepEqual(f.sent, sent);
  }
});

test('a press that the window change has overtaken neither types nor discards', async () => {
  const f = await key();
  await f.listening();
  f.port.shown('b', 'ready');
  f.port.stop(true);
  f.port.shown('b', 'lost');
  f.port.discard();
  await settle();
  assert.deepEqual(f.sent, ['start']);
  // A second tap right after the first one is not such a press.
  const g = await key();
  await g.start();
  g.port.stop(true);
  await settle();
  assert.deepEqual(g.sent, ['start', 'stop']);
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
  assert.deepEqual(f.guards[1].ends, [], 'it may still listen');
  await f.look('recording', 2000);
  assert.deepEqual(f.sent.slice(3), ['cancel']);
  await f.look('idle');
  assert.deepEqual(f.guards[1].ends, ['done']);
  assert.deepEqual(f.face(), ['start', 'Dictate']);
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
    await says('cancel\ncancel');
    dictationGuard(program, 0.2);
    await says('cancel\ncancel');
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
    // The start may still have been on its way.
    await says('cancel\ncancel');
    dictationGuard(program, 0.3)();
    await new Promise((resolve) => setTimeout(resolve, 600));
    assert.equal(said(), '', 'a released guard does nothing');
  },
);

test(
  'a command that hangs cannot hold up the next one',
  { skip: process.platform !== 'linux' },
  async (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ds-run-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const program = path.join(dir, 'program');
    fs.writeFileSync(
      program,
      '#!/bin/sh\n[ "$1" = stop ] && exit 3\n[ "$1" = cancel ] && exit 0\nsleep 30 &\necho $! > "$0.pid"\nwait\n',
      { mode: 0o700 },
    );
    await runDictation('cancel', program);
    await assert.rejects(runDictation('stop', program), /failed/);
    await assert.rejects(runDictation('stop', program + '-none'), /failed/);
    const began = performance.now();
    await runDictation('start', program, 500);
    assert.ok(performance.now() - began < 5000);
    const pid = Number(fs.readFileSync(program + '.pid', 'utf8'));
    const alive = () => {
      try {
        // A killed process may wait for its parent to notice.
        return !/^State:\s+Z/m.test(
          fs.readFileSync(`/proc/${pid}/status`, 'utf8'),
        );
      } catch {
        return false;
      }
    };
    for (let n = 0; n < 100 && alive(); n++)
      await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(alive(), false, 'its own child is gone too');
  },
);

test(
  'Omarchy’s choice is read through a link, and only the phase from the bus',
  { skip: process.platform !== 'linux' },
  async (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ds-choice-'));
    const before = process.env.XDG_CONFIG_HOME;
    process.env.XDG_CONFIG_HOME = dir;
    t.after(() => {
      if (before === undefined) delete process.env.XDG_CONFIG_HOME;
      else process.env.XDG_CONFIG_HOME = before;
      fs.rmSync(dir, { recursive: true, force: true });
    });
    const shows = async () => {
      const port = new OmarchyDictation();
      await port.look(true);
      return port.face('a', true).lines.join(' ');
    };
    assert.equal(await shows(), 'Set dictation');
    const folder = path.join(dir, 'omarchy/defaults');
    fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
    const real = path.join(dir, 'chosen');
    fs.writeFileSync(real, 'voxtype\n', { mode: 0o600 });
    fs.symlinkSync(real, path.join(folder, 'dictation'));
    assert.equal(await shows(), 'Not supported');
    fs.chmodSync(real, 0o666);
    assert.equal(await shows(), 'Unavailable');
    const { parse } = require('../../src/schemas');
    const phase = (value) => parse('omarchyDictationPhase', value).data;
    assert.equal(phase('{"type":"s","data":"idle"}'), 'idle');
    for (const bad of ['', '{"type":"u","data":1}', '{"type":"s","data":""}'])
      assert.throws(() => phase(bad));
  },
);
