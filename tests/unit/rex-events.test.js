const { test } = require('node:test');
const assert = require('node:assert/strict');
const { setImmediate: flush } = require('node:timers/promises');
const { RexEvents } = require('../../src/terminals/rex/events');
const { streamLines } = require('../../src/platform/exec');

const session = (event) => ({
  type: 'session_event',
  payload: { session_id: 'session:fixture', event },
});
const terminal = (name, payload = {}, block = 'block:a') =>
  session({
    type: 'block_event',
    payload: {
      block_id: block,
      creator_name: 'com.superlogical.terminal',
      name,
      payload,
    },
  });
const status = (state, pid = 42, block) =>
  terminal(
    'program_status_changed',
    { id: 'codex', record: { state, owner: { pid, name: 'codex' } } },
    block,
  );

function fixture() {
  const f = {
    now: 100_000,
    looks: 0,
    streams: [],
    timers: [],
    missing: false,
    async follow(path = '') {
      f.events.follow(path);
      await flush();
    },
    emit(event) {
      f.streams
        .at(-1)
        .line(typeof event === 'string' ? event : JSON.stringify(event));
    },
    /** Runs the pending timer and says whether it led to a look. */
    async settle() {
      const before = f.looks;
      const due = f.timers.splice(0).filter(({ cancelled }) => !cancelled);
      assert(due.length <= 1);
      for (const { fire, ms } of due) {
        f.now += ms;
        fire();
      }
      await flush();
      return f.looks > before;
    },
    get live() {
      return f.streams.filter(({ stopped }) => !stopped).length;
    },
  };
  f.events = new RexEvents(() => (f.looks++, f.look), {
    now: () => f.now,
    discover: async (path) => {
      if (f.missing) throw Error('Rex not found; set its binary path');
      return { binary: path || '/fixture/rex', application: '/fixture' };
    },
    stream(file, args, handlers) {
      const stream = { file, args, ...handlers, stopped: false };
      f.streams.push(stream);
      return { stop: () => (stream.stopped = true) };
    },
    setTimeout(fire, ms) {
      const timer = { fire, ms };
      f.timers.push(timer);
      return timer;
    },
    clearTimeout: (timer) => (timer.cancelled = true),
  });
  return f;
}

test('it only reads Rex events and never starts a Rex server', async () => {
  const f = fixture();
  await f.follow('/fixture/custom');
  await f.follow('/fixture/custom');
  assert.equal(f.streams.length, 1);
  assert.equal(f.streams[0].file, '/fixture/custom');
  assert.deepEqual(f.streams[0].args, [
    '--autostart=false',
    '--timeout',
    '2s',
    'events',
    '--all',
    '--json',
  ]);
});

test('a change to a pane, window or session asks for one look', async () => {
  const f = fixture();
  await f.follow();
  for (const event of [
    status('working'),
    status('done'),
    terminal('program_status_removed', { ids: ['codex'] }),
    terminal('process_changed', { generation: 2, foreground: null }),
    terminal('child_exited', { exit_code: 0 }),
    session({ type: 'block_created', payload: { block_id: 'block:b' } }),
    session({ type: 'block_closed', payload: {} }),
    session({ type: 'active_window_changed' }),
    { type: 'session_created', payload: { session: {} } },
    { type: 'session_destroyed', payload: { session_id: 'session:x' } },
  ]) {
    f.emit(event);
    f.emit(event);
    assert.equal(await f.settle(), true, JSON.stringify(event));
    assert.equal(await f.settle(), false);
  }
});

test("its own connections, titles, copied text and other blocks' events ask for nothing", async () => {
  const f = fixture();
  await f.follow();
  const other = terminal('process_changed');
  other.payload.event.payload.creator_name = 'com.example.other';
  for (const event of [
    { type: 'client_joined', payload: { client: { info: { kind: 'cli' } } } },
    { type: 'client_left', payload: { client_id: 'client:x' } },
    session({ type: 'client_connected', payload: {} }),
    session({ type: 'session_view_changed', payload: { revision: 3 } }),
    terminal('title_changed', { title: '⠂ Working' }),
    terminal('selection_copied', { text: 'secret' }),
    other,
    session({ type: 'block_event' }),
    session({ type: 'added_later' }),
    { type: 'block_event', payload: other.payload.event.payload },
    [],
    null,
    '',
    'connected',
    '{"type":"session_created"',
    '{"type":"session_created","__proto__":{}}',
  ])
    f.emit(event);
  assert.equal(await f.settle(), false);
});

test('only a repeated Working report is skipped', async () => {
  const f = fixture();
  await f.follow();
  const asks = async (event) => {
    f.emit(event);
    return f.settle();
  };
  assert.equal(await asks(status('working')), true);
  assert.equal(await asks(status('working')), false);
  assert.equal(await asks(status('working', 43)), true, 'another process');
  assert.equal(
    await asks(status('working', 43, 'block:b')),
    true,
    'another pane',
  );
  for (const state of ['blocked', 'done']) {
    assert.equal(await asks(status(state)), true);
    assert.equal(await asks(status(state)), true, 'a second one is news');
  }
  assert.equal(await asks(status('working')), true);
  assert.equal(await asks(terminal('program_status_removed')), true);
  assert.equal(await asks(status('working')), true);
  // A report this version cannot read may still be a change.
  for (const payload of [undefined, {}, { id: 'codex', record: { state: 1 } }])
    for (let i = 0; i < 2; i++)
      assert.equal(
        await asks(terminal('program_status_changed', payload)),
        true,
      );
});

test('a change during a look leads to one more, a second after it ended', async () => {
  const f = fixture();
  await f.follow();
  const gate = Promise.withResolvers();
  f.look = gate.promise;
  f.emit(status('done'));
  assert.equal(await f.settle(), true);
  for (let i = 0; i < 3; i++) f.emit(status('done'));
  assert.equal(f.timers.length, 0, 'nothing is due while a look runs');
  f.now += 5000;
  gate.reject(Error('Rex unavailable'));
  await flush();
  assert.equal(f.timers.length, 1);
  assert.equal(f.timers[0].ms, 1000);
  f.look = undefined;
  assert.equal(await f.settle(), true);
  assert.equal(await f.settle(), false);
});

test('a burst leads to at most one look a second', async () => {
  const f = fixture();
  await f.follow();
  f.emit(status('done'));
  assert(f.timers[0].ms < 100, 'the first change is seen at once');
  assert.equal(await f.settle(), true);
  for (let i = 0; i < 50; i++) f.emit(status('done'));
  assert.equal(f.timers.length, 1);
  assert.equal(f.timers[0].ms, 1000);
  assert.equal(await f.settle(), true);
});

test('an ended stream starts again, later after each failure', async () => {
  const f = fixture();
  await f.follow();
  const waits = [];
  for (let i = 0; i < 7; i++) {
    f.streams.at(-1).ended();
    const from = f.now;
    while (f.streams.length === i + 1) {
      f.now += 1000;
      await f.follow();
    }
    waits.push((f.now - from) / 1000);
  }
  assert.deepEqual(waits, [2, 4, 8, 16, 32, 60, 60]);
  // A stream that worked for a while comes back quickly.
  f.now += 30_000;
  f.streams.at(-1).ended();
  f.now += 2000;
  await f.follow();
  assert.equal(f.streams.length, 9);
});

test('a missing Rex is only looked for again after a wait', async () => {
  const f = fixture();
  f.missing = true;
  await f.follow();
  f.missing = false;
  await f.follow();
  assert.equal(f.streams.length, 0);
  f.now += 2000;
  await f.follow();
  assert.equal(f.streams.length, 1);
});

test('nothing arrives after a stop or from a replaced stream', async () => {
  const f = fixture();
  await f.follow();
  f.emit(status('done'));
  f.events.stop();
  assert.equal(await f.settle(), false);
  assert.equal(f.live, 0);
  f.emit(status('done'));
  f.streams[0].ended();
  assert.equal(await f.settle(), false);

  await f.follow('/fixture/a');
  await f.follow('/fixture/b');
  assert.equal(f.live, 1);
  f.streams[1].line(JSON.stringify(status('done')));
  f.streams[1].ended();
  assert.equal(await f.settle(), false);
  assert.equal(f.live, 1);

  // Stopped before Rex was found: no stream may start for nobody.
  f.events.stop();
  f.events.follow('/fixture/c');
  f.events.stop();
  await flush();
  assert.equal(f.streams.length, 3);
});

function lines(script, maxLine = 100) {
  const seen = [];
  const done = Promise.withResolvers();
  const stream = streamLines(process.execPath, ['-e', script], {
    line: (text) => seen.push(text),
    ended: done.resolve,
    maxLine,
  });
  return { seen, stream, ended: done.promise };
}

test('a line stream joins split lines, drops long ones and reports its end', async () => {
  const { seen, ended } = lines(
    `const w = (s) => new Promise((r) => process.stdout.write(s, () => setTimeout(r, 20)));
     (async () => {
       await w('one\\ntw'); await w('o\\n' + 'x'.repeat(150)); await w('x\\nthree\\n');
       await w('y'.repeat(101) + '\\nfour ' + [process.env.REX_SESSION, process.env.REX_BLOCK, process.env.REX_CLIENT].join('') + '\\nunfinished');
     })()`,
  );
  await ended;
  assert.deepEqual(seen, ['one', 'two', 'three', 'four ']);
});

test('stopping a line stream ends its process and reports nothing more', async () => {
  const listeners = process.listenerCount('exit');
  const f = lines(
    `console.log(process.pid); setInterval(() => console.log('more'), 5)`,
  );
  while (!f.seen.length) await flush();
  f.stream.stop();
  const count = f.seen.length,
    pid = Number(f.seen[0]);
  let ended = false;
  void f.ended.then(() => (ended = true));
  const deadline = Date.now() + 5000;
  for (;;) {
    try {
      process.kill(pid, 0);
    } catch {
      break;
    }
    assert(Date.now() < deadline, 'the process must end');
    await flush();
  }
  assert.equal(f.seen.length, count);
  assert.equal(ended, false);
  assert.equal(process.listenerCount('exit'), listeners);
});

test('a program that starts without a pipe ends the line stream', async () => {
  // Node does this when no file descriptor is free.
  const { ChildProcess } = require('node:child_process');
  const { spawn, kill } = ChildProcess.prototype;
  let signals = 0;
  ChildProcess.prototype.kill = () => signals++;
  ChildProcess.prototype.spawn = function () {
    process.nextTick(() => this.emit('error', Error('spawn EMFILE')));
    return -24;
  };
  try {
    await lines('').ended;
  } finally {
    Object.assign(ChildProcess.prototype, { spawn, kill });
  }
  assert.equal(signals, 0, 'no signal goes to a process that never started');
});

test('a missing program ends the line stream once', async () => {
  let ends = 0;
  const done = Promise.withResolvers();
  streamLines('/fixture/missing', [], {
    line: () => assert.fail(),
    ended: () => {
      ends++;
      done.resolve();
    },
    maxLine: 100,
  });
  await done.promise;
  await flush();
  assert.equal(ends, 1);
});
