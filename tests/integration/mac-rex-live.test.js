const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { setImmediate: flush } = require('node:timers/promises');
const { WebSocket } = require('ws');
const { main } = require('../live/mac-rex.cjs');
const { report } = require('../live/mac-rex/report.cjs');
const { foreground } = require('../live/mac-rex/front.cjs');
const { hookAnswer, transport } = require('../live/mac-rex/transport.cjs');
const { records } = require('../live/mac-rex/records.cjs');
const { row } = require('../live/mac-rex/row.cjs');
const { RexTransport } = require('../../src/terminals/rex/transport');

const {
  fake,
  uuid,
  session,
  block,
  client,
  windowId,
  pid,
} = require('../helpers/mac-rex.cjs');

const env = {
  ASW_LIVE: '1',
  ASW_LIVE_REX: '1',
  ASW_LIVE_AUTHORIZATION: 'rex-trial-agents',
};
const flags = ['--autostart=false', '--timeout', '2s'];
const route = ['-s', session, '-b', block];
const select = [
  '-C',
  client,
  'do',
  'session.select',
  'session_id=' + session,
  'window_id=' + windowId,
];
const focus = ['focus', '-s', session, block];
const send = (...chord) => ['send-key', ...route, ...chord];
const PRIVATE =
  /secret|hidden-|adde000|814973|mac-rex-|\/Library|\/Users|\/private\/|raw error/i;
function contents(home) {
  return fs
    .readdirSync(home, { recursive: true, withFileTypes: true })
    .map((e) => {
      const file = path.join(e.parentPath, e.name);
      return [
        file,
        fs.lstatSync(file).mtimeMs,
        e.isFile() ? fs.readFileSync(file, 'utf8') : null,
      ];
    });
}
async function live(f) {
  const before = contents(f.home);
  const ready = Promise.withResolvers();
  f.ended = main(['browser'], {
    ...f,
    env,
    claude: () => ({
      on: () => !!f.hooked,
      trusted: () => true,
      open: async (ports) => {
        f.ports = ports;
        return { close: async () => (f.closed = true) };
      },
    }),
    signal: f.stop.signal,
    say: (line) => {
      f.output.push(line);
      const url = /http:\S+/.exec(line)?.[0];
      if (url) ready.resolve(url);
    },
  });
  const origin = await Promise.race([ready.promise, f.ended]);
  assert.equal(typeof origin, 'string', f.output.join());
  const ws = new WebSocket(origin.replace('http', 'ws') + '/control', {
    origin,
  });
  const closed = once(ws, 'close');
  const replies = new Map();
  let sequence = 0;
  ws.on('message', (raw) => {
    const message = JSON.parse(raw);
    const { id, state } = message;
    const safe = {
      ...message,
      state: {
        ...state,
        keys: state.keys.map(({ image, lines, ...rest }) => rest),
      },
    };
    assert.doesNotMatch(JSON.stringify(safe), PRIVATE);
    replies.get(id)?.resolve(state);
    replies.delete(id);
  });
  await once(ws, 'open');
  f.send = (method, key) => {
    const id = ++sequence;
    const reply = Promise.withResolvers();
    replies.set(id, reply);
    ws.send(JSON.stringify({ id, method, key }));
    return reply.promise;
  };
  f.until = async (condition) => {
    for (let i = 0; i < 60; i++) {
      const state = await f.send('state');
      if (condition(state)) return state;
      if (i === 59)
        assert.fail(
          JSON.stringify([
            state.trouble,
            state.keys.map((k) => k.lines),
            state.presses,
          ]),
        );
    }
  };
  f.press = async (key) => {
    f.clock += 400;
    return (await f.send('press', key)).presses.at(-1);
  };
  f.finish = async () => {
    f.stop.abort();
    assert.equal(await f.ended, 0);
    await closed;
    const text = f.output.join('\n');
    assert.doesNotMatch(text, PRIVATE);
    assert.deepEqual(f.errors, []);
    assert.deepEqual(contents(f.home), before);
    return text;
  };
  return f;
}
const queue = (s) => s.keys[11].lines[0] === 'Queue';

for (const name of ['codex', 'claude']) {
  test(
    name +
      ' navigation, Queue and Interrupt use the installed records and the native commands',
    async (t) => {
      const f = await live(await fake(t, name));
      const first = await f.until(queue);
      const state = require('../../src/agents/claude/state');
      const readRecord = state.readRecord;
      t.mock.method(state, 'readRecord', (...args) => {
        f.clock += 1;
        return readRecord(...args);
      });
      assert.equal(first.keys.length, 15);
      assert.equal(first.keys[0].dot, true);
      assert.equal(first.keys[0].lines[0], 'Secret');
      assert.equal(first.keys[14].lines[0], 'Interrupt');
      assert.equal(first.trouble, undefined);
      const nav = await f.press(0);
      assert.match(nav.text, /Agent key 1 — sent.*\n.*first write/);
      await f.until(queue);
      f.front = 'com.apple.Safari';
      await f.send('focus');
      const q = await f.press(11);
      assert.match(q.text, /Queue — sent/);
      assert.match(q.text, /does not prove the agent acted/);
      for (const kind of [
        'provider records',
        'process checks',
        'session and pane reads',
        'message box reads',
        'clipboard checks',
        'front check',
        'added by this page',
      ])
        assert.match(q.text, new RegExp(kind + ' [1-9]'));
      await f.until(queue);
      if (name === 'claude') f.typed = ''; // Queue emptied the composer.
      const interrupt = await f.press(14);
      assert.match(interrupt.text, /Interrupt — sent/);
      assert.deepEqual(f.writes, [
        [f.binary, ...flags, ...select],
        [f.binary, ...flags, ...focus],
        ['/usr/bin/open', '-a', f.application],
        [
          f.binary,
          ...flags,
          ...send(...(name === 'claude' ? ['ctrl+x', 'enter'] : ['tab'])),
        ],
        [f.binary, ...flags, ...send('escape')],
      ]);
      const text = await f.finish();
      assert.ok(text.includes(q.text));
      for (const kind of ['Navigation', 'Queue', 'Interrupt'])
        assert.ok(
          text.includes(kind + ' — 1 press, 1 reached a write, median'),
        );
    },
  );
}

test('consent, test home and a real owned trial directory are required before discovery', async (t) => {
  const f = await fake(t);
  const refuse = async (extra, pattern) => {
    const said = [];
    assert.equal(
      await main(['browser'], {
        ...f,
        env,
        ...extra,
        say: (s) => said.push(s),
      }),
      1,
    );
    assert.match(said.join(), pattern);
    assert.doesNotMatch(said.join(), PRIVATE);
  };
  for (const key of Object.keys(env))
    await refuse({ env: { ...env, [key]: undefined } }, /ASW_LIVE_REX/);
  await refuse({ env: { ...env, CI: '' } }, /CI/);
  await refuse({ home: os.userInfo().homedir }, /temporary/);
  const dir = f.pane.cwd;
  fs.rmdirSync(dir);
  await refuse({}, /own/);
  fs.symlinkSync(f.home, dir);
  await refuse({}, /link/);
  assert.deepEqual(f.calls, []);
  await refuse(
    { home: path.join(f.home, 'secret') },
    /^Stopped by an unexpected error\.$/,
  );
});

test('only an exact real cwd gets a key or a title, status or text read', async (t) => {
  const f = await fake(t);
  const dir = f.pane.cwd;
  const other = dir + '-2',
    alias = path.join(f.home, 'alias'),
    away = path.join(f.home, 'away');
  for (const folder of [other, dir + 'more', dir + '/x']) fs.mkdirSync(folder);
  fs.symlinkSync(dir, alias);
  fs.symlinkSync(other, away);
  f.pane.cwd = alias;
  f.pathless = true;
  for (const [i, cwd] of [
    other,
    dir + 'more',
    dir + '/x',
    away,
    undefined,
    dir + '-missing',
  ].entries())
    f.panes.push({
      ...f.pane,
      cwd,
      block: 'block:' + uuid(i + 3),
      title: 'Other',
    });
  await live(f);
  const s = await f.until((s) => s.keys[0].dot);
  assert.deepEqual(
    s.keys.slice(1, 5).map((k) => k.lines),
    Array(4).fill(['No agent']),
  );
  const calls = f.calls.filter((c) => c[4] === 'block');
  assert.equal(new Set(calls.map((c) => c[9])).size, 7);
  assert.ok(calls.every((c) => c[9] === block || c[10] === 'process'));
  assert.ok(f.calls.some((c) => c[0] === '/bin/ps'));
  assert.match((await f.press(1)).text, /Blank key/);
  await f.finish();
});

function direct(f) {
  const log = report(f.now);
  const wire = transport(
    f,
    () => ({ bringToFront: true }),
    log,
    () => f.stop.signal.aborted,
    f.now,
  );
  const command = (args) => wire.command(args, undefined, () => {});
  return {
    log,
    wire,
    command,
    press(key, fn) {
      const p = log.begin(key, false);
      return log.run(p, async () => {
        if (key === 11 || key === 14) p.target = { ...f.pane };
        else if (p.kind === 'Navigation') wire.navigate(f.pane, client);
        try {
          return await fn(p);
        } finally {
          log.end(p);
        }
      });
    },
  };
}

test('block reads need current trial proof and lose it on a change', async (t) => {
  const f = await fake(t);
  const { command } = direct(f);
  const call = (method) => command(['block', 'call', ...route, method]);
  for (const method of ['title', 'size', 'modes', 'program_status', 'send'])
    await assert.rejects(call(method));
  assert.equal(f.calls.length, 0);
  await call('process');
  await call('title');
  // One proof covers the reads that follow it, without a command of its own.
  assert.equal(f.calls.filter((c) => c.at(-1) === 'process').length, 1);
  f.pane.cwd = f.home;
  f.clock += 1001;
  await assert.rejects(call('title'));
  await assert.rejects(call('title'));
  assert.deepEqual(await call('process'), { foreground: null });
  const before = f.calls.length;
  await assert.rejects(call('program_status'));
  await assert.rejects(command(['block', 'call', ...route, 'format', 'bad']));
  assert.equal(f.calls.length, before);
  assert.equal(f.calls.filter((c) => c.at(-1) === 'title').length, 1);
});

test('the write gate alone checks fresh cwd for select, focus, open and both controls', async (t) => {
  const f = await fake(t);
  const cwd = f.pane.cwd;
  const { command, wire, press } = direct(f);
  const nav = [
    () => command(select),
    () => command(focus),
    () => wire.activate(() => {}),
  ];
  for (const [key, index] of [
    [0, 0],
    [5, 1],
    [9, 2],
    [11, 0],
    [14, 0],
  ]) {
    await press(key, async () => {
      for (const next of nav.slice(0, index)) await next();
      // No reading() or discovery in this test. Every write must stand alone.
      f.pane.cwd = f.home;
      const before = f.writes.length;
      const attempt =
        key === 11
          ? () => command(send('tab'))
          : key === 14
            ? () => command(send('escape'))
            : nav[index];
      await assert.rejects(attempt(), /Trial check/);
      assert.equal(f.writes.length, before);
      assert.equal(f.calls.at(-1).at(-1), 'process');
      f.pane.cwd = cwd;
    });
  }
  f.windowId = 'other';
  await press(0, () => assert.rejects(command(select)));
  assert.equal(f.writes.length, 3);
  await press(14, async () => {
    fs.rmdirSync(cwd);
    fs.symlinkSync(f.home, cwd);
    await assert.rejects(command(send('escape')));
  });
  assert.equal(f.writes.length, 3);
});

test('only one ordered target and the exact chord for the provider can write', async (t) => {
  const f = await fake(t);
  const { wire, command, press } = direct(f);
  const tab = send('tab'),
    escape = send('escape');
  await assert.rejects(command(tab));
  for (const key of [6, 7, 8, 10, 12, 13])
    await press(key, async () => {
      await assert.rejects(command(escape));
      assert.throws(() => wire.navigate(f.pane, client));
    });
  await press(11, async () => {
    for (const args of [
      select,
      focus,
      ['send', ...route],
      ['zoom', '-s', session, block],
      escape,
      send('ctrl+x', 'enter'),
      send('tab', 'enter'),
      send('enter'),
      ['send-key', '-s', session, '-b', 'other', 'tab'],
    ])
      await assert.rejects(command(args));
    await assert.rejects(wire.command(tab, 'secret', () => {}));
    await command(tab);
    await assert.rejects(command(tab));
  });
  f.pane.name = 'claude';
  f.pane.app = 'claude-code';
  await press(11, () => assert.rejects(command(tab)));
  await press(14, () => assert.rejects(command(send('ctrl+x', 'enter'))));
  await press(0, async () => {
    await assert.rejects(wire.activate(() => {}));
    for (const args of [
      focus,
      tab,
      [...select.slice(0, 5), 'window_id=other'],
      ['-C', 'another', ...select.slice(2)],
    ])
      await assert.rejects(command(args));
    await command(select);
    await assert.rejects(command(select));
    await assert.rejects(wire.activate(() => {}));
    await assert.rejects(command([...focus.slice(0, 3), 'other']));
    await command(focus);
    await wire.activate(() => {});
    await assert.rejects(command(select));
    assert.throws(() => wire.navigate(f.pane, client));
  });
  assert.equal(f.writes.length, 4);
});

test('the last synchronous gate consumes one exact grant after beforeIO', async (t) => {
  const f = await fake(t);
  const original = RexTransport.prototype.command;
  let replay,
    checked = false,
    corrupt = false;
  t.mock.method(RexTransport.prototype, 'command', function (args, ...rest) {
    if (args[0] === 'send-key') {
      const execute = this.ports.execute;
      this.ports.execute = (file, argv, opts) => {
        this.ports.execute = execute;
        if (corrupt) argv[0] = '--autostart=true';
        const result = execute(file, argv, opts);
        replay = () => execute(file, argv, opts);
        assert.throws(replay, /Trial check/);
        checked = true;
        return result;
      };
    }
    return original.call(this, args, ...rest);
  });
  const { press, wire, command } = direct(f);
  await press(14, () => command(send('escape')));
  assert.equal(checked, true);
  assert.throws(replay);
  corrupt = true;
  await press(14, () => assert.rejects(command(send('escape'))));
  corrupt = false;
  await press(14, () =>
    assert.rejects(
      wire.command(send('escape'), undefined, () => {
        assert.equal(f.calls.at(-1).at(-1), 'process');
        f.stop.abort();
      }),
    ),
  );
  assert.equal(f.writes.length, 1);
});

test('a pending press cannot lend its authority to passive work or a later press', async (t) => {
  const f = await fake(t);
  const { log, press, command } = direct(f);
  const wait = Promise.withResolvers();
  let later;
  await press(14, async () => {
    later = wait.promise.then(() => command(send('escape')));
    await log.run(undefined, () => assert.rejects(command(send('escape'))));
  });
  await press(14, async () => {
    wait.resolve();
    await assert.rejects(later);
  });
  assert.deepEqual(f.writes, []);
});

test('neither a bridge mutation nor a daemon write reaches the Mac', async (t) => {
  const f = await fake(t);
  const { Bridge } = require('../../src/app/session');
  const original = Bridge.prototype.setTransport;
  let bridge;
  t.mock.method(Bridge.prototype, 'setTransport', function (...args) {
    bridge = this;
    return original.apply(this, args);
  });
  await live(f);
  await f.until(queue);
  let reached = false;
  await assert.rejects(
    bridge.deliverMutation(f.pane, 'turn/interrupt', () => {
      reached = true;
    }),
  );
  assert.equal(reached, false);
  const reader = records(f, report(f.now), f.connector).metadataFactory(bridge);
  const rpc = await reader.connect(await reader.socketFor(pid));
  const n = f.rpc.length;
  for (const method of [
    'turn/interrupt',
    'thread/settings/update',
    'thread/resume',
    'thread/read',
    'unknown',
  ])
    await assert.rejects(rpc.request(method, {}));
  assert.equal(f.rpc.length, n);
  rpc.close();
  await f.finish();
});

test('only the same browser launch after signed Rex counts until the last page blurs', async (t) => {
  const f = await fake(t);
  const log = report(f.now);
  const front = foreground(f.run, log, f.now);
  const check = async (expected) =>
    assert.equal(await front.rexInFront(), expected);
  const rex = f.front,
    browser = 'com.google.Chrome';
  f.front = browser;
  front.page(1, true);
  await check(false);
  front.page(1, false);
  f.front = rex;
  f.unsigned = true;
  await check(false);
  f.unsigned = false;
  await check(true);
  f.clock += 1501;
  f.front = browser;
  front.page(1, true);
  await check(false);
  front.page(1, false);
  f.front = rex;
  await front.sample();
  f.front = browser;
  front.page(1, true);
  front.page(2, true);
  f.clock += 5000;
  await check(true);
  front.page(1, false);
  await check(true);
  f.front = 'another.app';
  await check(false);
  f.front = browser;
  f.serial++;
  await check(false);
  f.serial--;
  f.badInfo = true;
  await check(false);
  f.badInfo = false;
  const p = log.begin(0, false);
  await log.run(p, async () => {
    await check(true);
    log.write();
    await check(false);
    f.front = rex;
    await check(true);
  });
  log.end(p);
  f.front = browser;
  front.page(2, false);
  await check(false);
  front.page(2, true);
  await check(false);
});

test('browser focus and blur on the socket gate the real Queue press', async (t) => {
  const f = await live(await fake(t));
  await f.until(queue);
  f.front = 'com.apple.Safari';
  await f.send('focus');
  await f.send('blur');
  assert.match((await f.press(11)).text, /refused. Not in front/);
  assert.deepEqual(f.writes, []);
  await f.finish();
});

test('press timing freezes at a late acknowledgement and raw failures stay private', async (t) => {
  for (const failure of ['timeout', 'unknown', null]) {
    const f = await live(await fake(t));
    await f.until(queue);
    let at;
    f.onWrite = (options) => {
      at = f.clock - 2;
      f.clock += 2400;
      if (failure) {
        options.onFailure({ kind: failure });
        throw Error('raw error ' + f.home);
      }
    };
    const start = f.clock + 400;
    const result = await f.press(11);
    assert.equal(result.writeMs, at - start);
    assert.match(
      result.text,
      failure === 'timeout'
        ? /uncertain. Rex timed out/
        : failure
          ? /uncertain. Another check refused/
          : /sent/,
    );
    assert.equal(f.writes.length, 1);
    await f.finish();
  }
});

test('the two second guard includes the last trial read and reports the measured delay', async (t) => {
  const f = await live(await fake(t));
  await f.until(queue);
  const native = RexTransport.prototype.command;
  let delayed = false;
  t.mock.method(RexTransport.prototype, 'command', function (args, ...rest) {
    if (args[0] === 'send-key') {
      f.clock += 2001;
      delayed = true;
    }
    return native.call(this, args, ...rest);
  });
  const result = await f.press(11);
  assert.ok(delayed);
  assert.match(result.text, /refused.*2 second limit at 2\d{3} ms/);
  assert.equal(f.writes.length, 0);
  await f.finish();
});

test('early, empty, edited and repeated Queue presses give fixed reasons', async (t) => {
  for (const condition of ['early', 'empty', 'edited', 'repeated']) {
    const f = await live(await fake(t));
    await f.until(queue);
    if (condition === 'early') {
      const result = (await f.send('press', 11)).presses[0];
      assert.match(result.text, /Key too new or changed/);
    } else {
      if (condition === 'empty') f.typed = '';
      if (condition === 'edited') {
        let count = 0;
        f.onCall = (file, args) => {
          if (
            args[9] === 'format' &&
            JSON.parse(args[10]).format === 'vt' &&
            ++count === 2
          )
            f.typed = 'changed';
        };
      }
      if (condition === 'repeated') {
        await f.press(11);
        await f.until(queue);
      }
      assert.match(
        (await f.press(11)).text,
        condition === 'empty'
          ? /Message box empty/
          : condition === 'edited'
            ? /Message box changed/
            : /Already submitted/,
      );
    }
    assert.equal(f.writes.length, condition === 'repeated' ? 1 : 0);
    await f.finish();
  }
});

test('overlapping reads count once, passive work is excluded and summaries use only writes', async () => {
  let clock = 0;
  const log = report(() => clock);
  for (const delay of [5, 9, 0]) {
    const p = log.begin(14, false);
    p.held = 4;
    await log.run(p, async () => {
      clock += 4;
      const gate = Promise.withResolvers();
      const reading = log.step('provider', async () => {
        clock += 2;
        await log.step('process', () => gate.promise, true);
      });
      clock += 2;
      await log.run(undefined, () =>
        log.step(
          'panes',
          () => {
            clock += 1;
          },
          true,
        ),
      );
      gate.resolve();
      await reading;
      if (delay) {
        log.step(
          'added',
          () => {
            clock += delay;
          },
          true,
        );
        log.write();
        p.acknowledged++;
      }
      clock += 100;
    });
    log.end(p);
  }
  const lines = [];
  log.print((s) => lines.push(s));
  assert.match(
    lines[0],
    /To last write 14 ms, held 4 ms, without page additions 9 ms/,
  );
  assert.match(lines[0], /1 Rex command, median 3 ms, slowest 3 ms/);
  assert.match(
    lines[0],
    /pane reads 0 ms, process checks 3 ms, provider records 2 ms/,
  );
  assert.match(lines[0], /added by this page 5 ms, waiting and other 4 ms/);
  assert.match(lines[2], /To end 109 ms/);
  assert.match(
    lines.at(-1),
    /3 presses, 2 reached a write, median 16 ms, slowest 18 ms/,
  );
});

test('time limit, idle Ctrl-C and Ctrl-C with Next down close the page without a tap', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  for (const mode of ['limit', 'idle', 'down']) {
    const f = await live(await fake(t));
    await f.until(queue);
    if (mode === 'limit') {
      f.clock += 20 * 60 * 1000;
      t.mock.timers.tick(250);
      await f.ended;
    }
    if (mode === 'down') {
      f.clock += 400;
      await f.send('down', 5);
      const n = f.calls.length;
      t.mock.timers.tick(2000);
      await flush();
      assert.equal(f.calls.length, n);
    }
    const text = await f.finish();
    assert.match(
      text,
      mode === 'limit'
        ? /time is up/
        : mode === 'down'
          ? /Next — refused. Stopped/
          : /Stopped/,
    );
    assert.deepEqual(f.writes, []);
  }
});

test('the page waits for a trial agent and counts its time from the first one', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const minutes = (n) => n * 60 * 1000;
  for (const arrives of [true, false]) {
    const f = await fake(t);
    f.panes = [];
    await live(f);
    await f.until((s) => /No trial agent yet/.test(s.trouble));
    f.clock += minutes(30);
    t.mock.timers.tick(250);
    assert.match((await f.send('state')).trouble, /No trial agent yet/);
    if (arrives) {
      f.panes = [f.pane];
      t.mock.timers.tick(2000);
      await f.until(queue);
      f.clock += minutes(19);
      t.mock.timers.tick(250);
      assert.ok(queue(await f.send('state')));
      f.clock += minutes(1);
    } else f.clock += minutes(30);
    t.mock.timers.tick(250);
    await f.ended;
    assert.match(await f.finish(), /time is up/);
    assert.deepEqual(f.writes, []);
  }
});

test('Ctrl-C waits for a pending selection and refuses its later focus and activation', async (t) => {
  for (const method of ['down', 'press']) {
    const f = await live(await fake(t));
    await f.until(queue);
    const started = Promise.withResolvers(),
      reply = Promise.withResolvers();
    f.onWrite = () => {
      started.resolve();
      return reply.promise;
    };
    f.clock += 400;
    void f.send(method, 0);
    await started.promise;
    f.stop.abort();
    let ended = false;
    void f.ended.then(() => {
      ended = true;
    });
    await flush();
    assert.equal(ended, false);
    reply.resolve();
    assert.match(await f.finish(), /Agent key 1 — uncertain. Stopped/);
    assert.deepEqual(f.writes, [[f.binary, ...flags, ...select]]);
  }
});

test('missing installation, helpers or trial agents are explained on both outputs', async (t) => {
  for (const issue of ['plugin', 'helper', 'agent']) {
    const f = await fake(t);
    if (issue === 'plugin') fs.rmSync(f.plugin, { recursive: true });
    if (issue === 'helper')
      fs.unlinkSync(path.join(f.plugin, 'bin/visible-pane'));
    if (issue === 'agent') f.panes = [];
    const message =
      issue === 'plugin'
        ? /DeckShep is not installed/
        : issue === 'helper'
          ? /Missing helper.*visible-pane/
          : /Start Codex or Claude inside Rex/;
    await live(f);
    assert.match((await f.send('state')).trouble, message);
    assert.match(await f.finish(), message);
  }
});

test('missing Claude record leaves Queue blank, while Codex may use its footer', async (t) => {
  for (const [name, binding] of [
    ['claude', 'none'],
    ['codex', 'footer'],
    ['codex', 'none'],
  ]) {
    const f = await fake(t, name, binding);
    if (name === 'codex' && binding === 'none') {
      // End the real footer reader's retry budget on its first stable frame.
      const wall = Date.now();
      let elapsed = 0;
      t.mock.method(Date, 'now', () => wall + elapsed);
      f.onCall = (_, args) => {
        if (args[9] === 'format') elapsed += 4100;
      };
    }
    await live(f);
    const bound = binding === 'footer';
    const s = await f.until((s) => s.keys[14].lines[0] === 'Interrupt');
    assert.equal(queue(s), bound);
    assert.match(
      s.trouble,
      new RegExp((name === 'claude' ? 'Claude' : 'Codex') + ' on key 1'),
    );
    assert.match(
      s.trouble,
      bound ? /uses the footer session ID/ : /Queue stays blank/,
    );
    if (name === 'codex' && !bound)
      assert.match(
        s.trouble,
        /no session ID in its status line and no verified hook record/,
      );
    if (bound) assert.match((await f.press(11)).text, /Queue — sent/);
    const text = await f.finish();
    assert.ok(text.includes(s.trouble));
  }
});

test('Multiple attachments explain a missed switch and still allow Queue', async (t) => {
  for (const name of ['codex', 'claude']) {
    const f = await fake(t, name);
    f.attached.push('session:' + uuid(8));
    await live(f);
    const s = await f.until(queue);
    assert.match(
      s.trouble,
      /Rex has 2 sessions attached.*press the agent's key first/,
    );
    assert.doesNotMatch(s.trouble, /blank/);
    assert.equal(s.keys[0].dot, true);
    assert.match((await f.press(11)).text, /Queue — sent/);
    assert.equal(f.writes.length, 1);
    assert.ok((await f.finish()).includes(s.trouble));
  }
});

test('Codex distinguishes a missing daemon connection from a later failure', async (t) => {
  for (const disconnected of [true, false]) {
    const f = await fake(t);
    f.disconnected = disconnected;
    f.connector = () => {
      throw Error('raw error');
    };
    await live(f);
    const s = await f.until((s) => s.keys[14].lines[0] === 'Interrupt');
    assert.match(
      s.trouble,
      disconnected
        ? /shared daemon.*plain codex.*-c and --no-daemon/
        : /has no verified chat/,
    );
    assert.match(s.trouble, /Queue stays blank/);
    assert.ok((await f.finish()).includes(s.trouble));
  }
});

test('a blank row three names the condition that failed, on both outputs', async (t) => {
  const cases = {
    sessions: /Rex has no attached session/,
    missing: /Rex did not list its attached sessions/,
    pane: /Rex is not clearly showing a trial agent/,
    front: /Rex did not count as in front/,
    multiFront: /Rex did not count as in front/,
    process: /The process check failed/,
    slow: /Still reading the agent, at its chat record/,
  };
  for (const name of ['codex', 'claude'])
    for (const [condition, message] of Object.entries(cases)) {
      // A failed Claude process check has its own caption, so it is not blank.
      if (name === 'claude' && ['process', 'slow'].includes(condition))
        continue;
      const f = await fake(
        t,
        name,
        condition === 'process' ? 'footer' : 'hook',
      );
      const held = Promise.withResolvers();
      if (condition === 'sessions') f.attached = [];
      if (condition === 'missing') f.attached = undefined;
      if (condition === 'multiFront') f.attached.push('session:' + uuid(8));
      if (condition === 'pane') f.shown = 'block:' + uuid(9);
      if (condition === 'front' || condition === 'multiFront')
        f.front = 'com.apple.finder';
      const request = f.connector;
      if (condition === 'slow')
        f.connector = (file) => ({
          ...request(file),
          connect: () => held.promise,
        });
      if (condition === 'process')
        f.onCall = (file) => {
          if (file.endsWith('deckshep-codex-hook-process'))
            throw Error('raw error');
        };
      await live(f);
      const s = await f.until((s) => message.test(s.trouble));
      assert.deepEqual([s.keys[11].lines, s.keys[14].lines], [[], []]);
      const press = await f.press(14);
      assert.match(press.text, message);
      assert.deepEqual(f.writes, []);
      held.resolve();
      assert.match(await f.finish(), message);
    }
});

test('an unblocked row three gives no blank reason and records its reads', async (t) => {
  for (const name of ['codex', 'claude']) {
    const f = await live(await fake(t, name));
    const s = await f.until(queue);
    assert.doesNotMatch(s.trouble ?? '', /blank|attached/);
    const text = await f.finish();
    assert.match(text, /Row three — \d+ checks while an agent worked/);
    assert.match(text, /[1-9]\d* agent reads, median \d+ ms/);
    assert.doesNotMatch(text, /Row three was blank/);
  }
});

test('the summary counts blank checks, and an unfinished read names a refreshed status', async () => {
  const agents = [
    { session: 's', block: 'b', pid: 5, app: 'codex', state: 'working' },
  ];
  const said = [];
  const bridge = {
    agents,
    lastClient: { session_ids: [] },
    config: { controlVerified: { codex: true } },
    claude: { prune() {} },
    displayedAgent: async () => agents[0],
    discover: async () => agents,
    inspectKeyboardProcess: async () => ({}),
    inspectClaudeKeyboard: async () => ({}),
    readKeyboardText: async () => '',
    inspectClaudeWait: async () => undefined,
  };
  const three = row(() => 0);
  three.connect(bridge);
  for (const at of ['1', '1', '2', '3']) {
    agents[0].statusAt = at;
    await bridge.discover();
    three.tally(true);
  }
  bridge.lastClient.session_ids.push('s');
  await bridge.displayedAgent();
  three.front(true);
  await bridge.displayedAgent('confirm');
  bridge.claude.prune([{ ...agents[0] }]);
  assert.equal(three.why(), 'Still reading the agent, at its Claude record');
  agents[0].statusAt = '4';
  assert.equal(
    three.why(),
    'Rex changed the status time before the read finished',
  );
  three.print(
    (line) => said.push(line),
    () => 'no samples',
  );
  assert.deepEqual(said, [
    'Row three — 4 checks while an agent worked or waited. The status time changed in 2 of 3 comparisons. 0 agent reads, no samples.',
    'Row three was blank in 4 checks: Rex has no attached session, so row three stays blank.',
  ]);
});

test('a title that changes under a navigation press is named, and a new status refuses nothing', async (t) => {
  for (const change of ['title', 'status']) {
    const f = await live(await fake(t));
    await f.until(queue);
    if (change === 'title') f.pane.title = 'Secret two';
    else f.pane.state = 'done';
    const { text } = await f.press(0);
    if (change === 'title')
      assert.match(
        text,
        /refused. Key changed during the check: the chat title changed/,
      );
    else assert.doesNotMatch(text, /refused/);
    assert.equal(f.writes.length, change === 'title' ? 0 : 3);
    await f.finish();
  }
});

test('Next, its hold and Attention each target one trial pane through the page', async (t) => {
  const f = await fake(t);
  const second = 'block:' + uuid(7),
    last = 'block:' + uuid(8);
  f.panes.push(
    { ...f.pane, block: second, state: 'error' },
    { ...f.pane, block: last, state: 'idle' },
  );
  const { HOLD_MS } = require('../../src/app/press-gesture');
  const { AsyncLocalStorage } = require('node:async_hooks');
  const schedule = global.setTimeout;
  let fire;
  t.mock.method(global, 'setTimeout', (fn, ms, ...args) => {
    if (ms !== HOLD_MS) return schedule(fn, ms, ...args);
    // Fake timers have to preserve the scheduling press, as Node does.
    fire = AsyncLocalStorage.bind(fn);
    return {};
  });
  f.onWrite = () => {
    const argv = f.writes.at(-1);
    if (argv[4] === 'focus') f.shown = argv.at(-1);
  };
  await live(f);
  await f.until(queue);
  assert.match((await f.press(5)).text, /Next — sent/);
  assert.equal(f.shown, second);
  f.clock += 400;
  const down = f.clock;
  await f.send('down', 5);
  f.clock += HOLD_MS;
  fire();
  const result = await f.send('up', 5);
  assert.ok(
    result.presses.at(-1).text.includes('held ' + (f.clock - down) + ' ms'),
  );
  assert.equal(f.shown, block);
  await f.until(queue);
  assert.match((await f.press(9)).text, /Attention — sent/);
  assert.equal(f.shown, second);
  assert.equal(f.writes.length, 9);
  await f.finish();
});

test('Rex profile keeps its serial focus, footer, turn and composer reads', async (t) => {
  const { Bridge } = require('../../src/app/session');
  const f = await fake(t, 'codex', 'footer');
  const provider = records(f, report(f.now), f.connector);
  const calls = [];
  f.onStart = (name) => {
    assert.equal(f.running, 1);
    calls.push(
      name === 'format' ? JSON.parse(f.calls.at(-1).at(-1)).format : name,
    );
  };
  const bridge = new Bridge(
    { allowClipboardFocus: true, controlVerified: { codex: true } },
    async (args) =>
      JSON.parse((await f.run(f.binary, [...flags, ...args])) || 'null'),
    undefined,
    async () => {
      calls.push('clipboard');
      return block;
    },
    provider.footer,
  );
  provider.install(bridge);
  const target = { ...f.pane };
  await provider.metadataFactory(bridge).refresh([target], true);
  const id = ['vt', 'size', 'text', 'vt'];
  const daemon = ['lsof', 'connect'];
  const turn = ['thread/read', 'thread/turns/list'];
  assert.deepEqual(calls, [
    ...daemon,
    ...id,
    'thread/loaded/list',
    'thread/read',
    ...id,
    'thread/turns/list',
  ]);
  const focus = [
    'client',
    'clipboard',
    'ls',
    'session',
    'process',
    'program_status',
    ...id,
  ];
  const box = [...id, ...daemon, ...turn, 'vt', 'size', 'text'];
  const context = { target, verifyChat: true };
  calls.length = 0;
  await bridge.withContext(context, () => bridge.submitRunning('queue'));
  assert.deepEqual(calls, [
    ...focus,
    ...focus,
    ...box,
    ...focus,
    ...box,
    'send-key',
  ]);
  calls.length = 0;
  await bridge.withContext(context, () => bridge.interrupt());
  const running = [...daemon, ...id, ...turn, ...id];
  assert.deepEqual(calls, [
    ...focus,
    ...focus,
    ...running,
    ...focus,
    'send-key',
  ]);
});

// Everything an agent repaints while it works. In the second trial the Codex
// title changed on each 140 ms sample, one status time lasted a whole turn, and
// a Rex command took up to 31 ms.
const measured = { rex: 30, clipboard: 105, other: 15 };
const slow = { ...measured, rex: 50 };
function moving(f, name, cost) {
  f.cost = (file) =>
    file === f.binary
      ? cost.rex
      : file.endsWith('visible-pane')
        ? cost.clipboard
        : cost.other;
  const outputMs = 400;
  let paint = 0;
  const reported = Date.now();
  // Rex can refresh the report of a working Claude. Codex kept one time.
  if (name === 'claude')
    f.statusAt = () =>
      new Date(reported + Math.floor(f.now() / 300)).toISOString();
  const border = '─'.repeat(60);
  f.draft = name === 'codex' ? 'secret text' : '';
  f.name = 'Secret';
  f.frames = new Set();
  f.title = () => {
    if (name === 'claude') return f.name;
    const frame = '⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏'[Math.floor(f.now() / 100) % 10];
    f.frames.add(frame);
    return frame + ' ' + f.name;
  };
  f.screen = () => {
    paint++;
    const at = f.now(),
      seconds = Math.floor(at / 1000),
      frame = f.repaint ? paint : Math.floor(at / outputMs);
    const output = Array.from(
      { length: 12 },
      (_, i) => 'secret line ' + (frame + i),
    );
    const rows =
      name === 'codex'
        ? [
            ...output,
            ...(f.footer
              ? []
              : ['• Working (' + seconds + 's • esc to interrupt)']),
            '',
            '› ' + f.draft,
            '',
            ...(f.footer ?? [
              '  ' + (f.chat ?? uuid(3)) + ' · gpt-6.3-astra high · ' + frame,
            ]),
          ]
        : [
            ...output,
            '✢✳✶✻✽·'[Math.floor(at / 120) % 6] +
              ' Whatchamacalliting… (' +
              seconds +
              's · ↓ ' +
              (1 + Math.floor(at / 100) / 10).toFixed(1) +
              'k tokens · thinking with high effort)',
            '  ⎿  Tip: Run /install-github-app to tag @claude',
            '',
            border,
            '❯ ' + f.draft,
            border,
            '  Haiku 5.5 | project ' + frame,
            '  ⏵⏵ auto mode on (shift+tab to cycle) · esc to interrupt',
          ];
    const row = rows.findIndex((line) => /^[›❯]/.test(line)) + 1;
    return {
      text: rows.join('\n'),
      row,
      column: f.column ?? 3 + f.draft.length,
    };
  };
  return f;
}
const working = [
  ['codex', 11, 'Queue', 'footer', ['tab']],
  ['codex', 14, 'Interrupt', 'footer', ['escape']],
  ['claude', 14, 'Interrupt', 'none', ['escape']],
];
async function movingDeck(t, name, key, label, binding, cost = measured) {
  const f = moving(await fake(t, name, binding), name, cost);
  f.attached.push('session:' + uuid(8));
  await live(f);
  await f.until((s) => s.keys[key].lines[0] === label);
  return f;
}
/** Change something once the press has passed its first pane check. */
function during(f, change) {
  let seen = 0;
  f.onCall = (file) => {
    if (file.endsWith('visible-pane') && ++seen === 2) change();
  };
}
async function sentWhileMoving(
  t,
  [name, key, label, binding, chord],
  cost,
  repaint = false,
) {
  const f = await movingDeck(t, name, key, label, binding, cost);
  // Codex names a new chat soon after its first turn starts.
  f.name = 'Secret two';
  f.repaint = repaint;
  f.peak = 0;
  const trace = [];
  f.onStart = (event) => trace.push(event);
  during(f, () => (f.name = 'Secret three'));
  const { text } = await f.press(key);
  t.diagnostic(text.split('\n').slice(1, 3).join(' '));
  assert.ok(f.peak <= 3);
  const press = trace.slice(0, trace.indexOf('send-key'));
  assert.equal(press.filter((x) => x === 'visible-pane').length, 2);
  const commands = press.filter((x) =>
    [
      'client',
      'ls',
      'session',
      'process',
      'program_status',
      'title',
      'format',
      'size',
    ].includes(x),
  );
  assert.equal(commands.length, key === 11 ? 34 : name === 'codex' ? 26 : 20);
  if (name === 'codex') {
    const pair = [
      'format',
      'thread/loaded/list',
      'thread/read',
      'thread/turns/list',
      'format',
    ];
    for (const look of [
      press.slice(0, press.indexOf('ls')),
      press.slice(press.indexOf('ls')),
    ]) {
      assert.deepEqual(look.filter((x) => pair.includes(x)).slice(0, 5), pair);
    }
  }
  assert.deepEqual(f.atWrite, [0]);
  assert.match(text, new RegExp(label + ' — sent'), text);
  assert.deepEqual(f.writes, [[f.binary, ...flags, ...send(...chord)]]);
  assert.ok(
    Number(/To last write (\d+) ms/.exec(text)[1]) <
      (cost.rex === 30 ? 1100 : 2000),
    text,
  );
  assert.match(text, name === 'codex' ? /Codex, \d+ chat id/ : /\nClaude\.$/);
  if (name === 'codex') assert.ok(f.frames.size > 1);
  await f.finish();
}
for (const row of working) {
  const [name, key, label, binding] = row;
  test(
    name + ' ' + label + ' is sent on the first press while everything moves',
    (t) => sentWhileMoving(t, row, measured),
  );
  test(
    name + ' ' + label + ' fits the 2 second limit at 50 ms per command',
    (t) => sentWhileMoving(t, row, slow),
  );
  if (name === 'codex')
    test('Codex ' + label + ' while every frame changes', (t) =>
      sentWhileMoving(t, row, measured, true),
    );

  test(
    name +
      ' ' +
      label +
      ' refuses changes between looks and during repeated final reads',
    async (t) => {
      const changes = [
        [
          'pane',
          (f) => {
            f.focus = block;
            f.shown = 'block:' + uuid(9);
          },
        ],
        ['focus', (f) => (f.focus = 'block:' + uuid(9)), 'session'],
        ['process', (f) => f.pane.pid++, 'process'],
        ['status', (f) => (f.pane.state = 'done'), 'program_status'],
        ['attachments', (f) => f.attached.pop(), 'client'],
        ['front', (f) => (f.front = 'other.app'), 'lsappinfo'],
        ...(name === 'codex'
          ? [
              ['chat', (f) => (f.chat = uuid(6)), 'format'],
              [
                'turn',
                (f) => (f.turn = 'hidden-next-turn'),
                key === 11 && 'thread/turns/list',
              ],
              [
                'missing flags',
                (f) => (f.status = { type: 'active' }),
                key === 11 && 'thread/read',
              ],
              [
                'invalid flags',
                (f) =>
                  (f.status = { type: 'active', activeFlags: { length: 0 } }),
              ],
              [
                'waiting',
                (f) =>
                  (f.status = {
                    type: 'active',
                    activeFlags: ['waitingOnApproval'],
                  }),
              ],
            ]
          : [
              ['turn', (f) => f.register({ statusUpdatedAt: 1 }), 'ps', 4],
              ['chat', (f) => f.register({ sessionId: uuid(6) }), 'ps', 4],
              ['draft', (f) => (f.draft = 'changed')],
            ]),
        ...(key === 11
          ? [
              ['text', (f) => (f.draft = 'changed'), 'format'],
              ['cursor', (f) => (f.column = 4), 'format'],
            ]
          : []),
      ];
      for (const [what, change, again, n = 1] of changes) {
        const moments = ['between looks'];
        if (['chat', 'process', 'turn'].includes(what)) moments.push('at copy');
        if (again) moments.push('after read');
        for (const moment of moments) {
          const f = await movingDeck(t, name, key, label, binding);
          const scenario = what + ' ' + moment;
          let clients = 0,
            seen = 0,
            changed = false;
          const apply = () => {
            changed = true;
            change(f);
          };
          // The first two client reads belong to the controller's source recheck.
          f.onStart = (event) => {
            if (event === 'client' && ++clients === 3) {
              assert.equal(f.running, 1, scenario);
              if (moment === 'between looks') apply();
            }
          };
          if (moment === 'at copy') during(f, apply);
          f.onEnd = (event) => {
            if (
              moment === 'after read' &&
              clients >= 3 &&
              event === again &&
              ++seen === n
            )
              apply();
          };
          const { text } = await f.press(key);
          assert.ok(changed, scenario);
          assert.match(text, new RegExp(label + ' — refused'), scenario);
          assert.doesNotMatch(text, /2 second limit/, scenario);
          assert.deepEqual(f.writes, [], scenario);
          f.stop.abort();
          await f.ended;
        }
      }
    },
  );
}

/** Start background checks by hand, and press at an exact moment in one. */
function background(t, f) {
  const { setInterval } = globalThis;
  t.mock.method(globalThis, 'setInterval', (work, ms, ...rest) => {
    if (ms !== 2000) return setInterval(work, ms, ...rest);
    f.poll = work;
    return setInterval(() => {}, 1e6);
  });
  // A chat record is reused for four seconds of the ordinary clock.
  const { now } = Date;
  let aged = 0;
  t.mock.method(Date, 'now', () => now() + aged);
  f.age = () => {
    f.clock += 400;
    aged += 5000;
  };
  /** How long one whole background check takes, with its chat read. */
  f.settle = async () => {
    f.age();
    const began = f.clock;
    f.poll();
    for (let quiet = 0; quiet < 20; quiet++) {
      await flush();
      if (f.running) quiet = 0;
    }
    return f.clock - began;
  };
  f.pressDuring = async (key, offset) => {
    f.age();
    const began = f.clock,
      reached = Promise.withResolvers();
    const { onStart } = f;
    f.onStart = (event) => {
      onStart?.(event);
      if (f.clock - began < offset) return;
      f.onStart = onStart;
      f.pause();
      reached.resolve();
    };
    f.poll();
    await reached.promise;
    const pressed = f.send('press', key);
    // Its reply shows that the page has handled the key-down before it.
    await f.send('state');
    f.resume();
    return (await pressed).presses.at(-1);
  };
}

test('Mac bounds parallel session inspections and drains failures before dispatch returns', async (t) => {
  const { MacRexControls } = require('../../src/app/mac-rex-controls');
  const dispatch = MacRexControls.prototype.dispatch;
  const remaining = [];
  let f;
  t.mock.method(MacRexControls.prototype, 'dispatch', async function (...args) {
    try {
      return await dispatch.apply(this, args);
    } finally {
      remaining.push(f.running);
    }
  });
  for (const fail of [false, true]) {
    f = moving(await fake(t, 'codex', 'footer'), 'codex', measured);
    for (let i = 4; i <= 9; i++) f.attached.push('session:' + uuid(i));
    await live(f);
    await f.until(queue);
    f.peak = 0;
    let inspections = 0;
    f.onCall = (_, args) => {
      if (args[3] === 'session' && ++inspections === 1 && fail)
        throw Error('raw error');
    };
    const result = await f.press(11);
    assert.match(result.text, fail ? /refused/ : /sent/);
    assert.equal(f.peak, 3);
    assert.deepEqual(f.atWrite, fail ? [] : [0]);
    assert.equal(f.writes.length, fail ? 0 : 1);
    await f.finish();
  }
  assert.deepEqual(remaining, [0, 0]);
});

test('A hook-bound Claude Interrupt also refuses a draft', async (t) => {
  const f = await live(await fake(t, 'claude'));
  await f.until(queue);
  assert.match((await f.press(14)).text, /refused/);
  assert.deepEqual(f.writes, []);
  await f.finish();
});

test('Claude refuses another Interrupt on the same busy registration', async (t) => {
  const f = await movingDeck(t, 'claude', 14, 'Interrupt', 'none');
  assert.match((await f.press(14)).text, /sent/);
  await f.until((s) => s.keys[14].lines[0] === 'Interrupt');
  assert.match((await f.press(14)).text, /refused/);
  assert.equal(f.writes.length, 1);
  await f.finish();
});

test('an animated Codex title keeps its key, and a rename still refuses it', async (t) => {
  for (const rename of [false, true]) {
    const f = moving(await fake(t), 'codex', measured);
    await live(f);
    const { keys } = await f.until(queue);
    assert.equal(keys[0].lines[0], 'Secret');
    if (rename) f.name = 'Secret two';
    const { text } = await f.press(0);
    assert.match(
      text,
      rename ? /refused.*the chat title changed/ : /Agent key 1 — sent/,
    );
    assert.equal(f.writes.length, rename ? 0 : 3);
    await f.finish();
  }
});

// Codex 0.180 without a session ID, as captured in the third live trial.
const streaming = [
  '  GPT-6.3 Astra medium · ~/deckshep-rex-trial · Secret title',
  '  ← for agents · esc to interrupt' +
    ' '.repeat(40) +
    '⚠ 1 warning · f2 to view',
];
async function unbound(t, cost, other) {
  const f = moving(await fake(t, 'codex', 'none'), 'codex', cost);
  Object.assign(f, { draft: '', footer: streaming });
  if (other) f.panes.push({ ...f.pane, block: other, pid: pid + 9 });
  f.attached.push('session:' + uuid(8));
  await live(f);
  await f.until((s) => s.keys[14].lines[0] === 'Interrupt');
  return f;
}

test('Codex Interrupt is sent without a session ID while a reply streams', async (t) => {
  for (const cost of [measured, slow]) {
    const f = await unbound(t, cost);
    f.name = 'Secret two';
    const { text } = await f.press(14);
    t.diagnostic(text.split('\n').slice(1, 3).join(' '));
    assert.match(text, /Interrupt — sent/, text);
    assert.deepEqual(f.writes, [[f.binary, ...flags, ...send('escape')]]);
    assert.ok(Number(/To last write (\d+) ms/.exec(text)[1]) < 2000, text);
    await f.finish();
  }
});

test('an unbound Codex Interrupt names the check that refused it', async (t) => {
  const cases = [
    [
      (f) => (f.draft = 'secret draft'),
      /the message box is not empty/,
      'Check input box',
    ],
    [
      (f) => (f.footer = [streaming[0], '  esc to stop the secret']),
      /an unknown row under the message box/,
      'Check Codex',
    ],
    [
      (f) => {
        f.footer = [streaming[0], '  ← for agents · ? for shortcuts'];
        f.repaint = true;
        const { screen } = f;
        f.screen = () => {
          const view = screen();
          return {
            ...view,
            text: view.text.replaceAll('line', 'line ' + f.calls.length),
          };
        };
      },
      /the reply was redrawn during the check/,
      'Check Codex',
    ],
    [(f) => (f.pane.pid += 1), /Agent changed/, 'Press again'],
    [(f) => (f.pane.state = 'done'), /Agent no longer working/, 'Press again'],
    [
      (f) => {
        const other = { ...f.pane, block: 'block:' + uuid(7), pid: pid + 9 };
        f.panes.push(other);
        f.shown = other.block;
      },
      /The Rex pane now showing is not a known agent/,
      'Press again',
    ],
  ];
  const other = 'block:' + uuid(7);
  cases.push([
    (f) => (f.shown = other),
    /Another Rex pane is showing/,
    'Press again',
    other,
  ]);
  for (const [change, reason, label, known] of cases) {
    const f = await unbound(t, measured, known);
    f.name = 'Secret two';
    change(f);
    const { text } = await f.press(14);
    assert.match(text, /Interrupt — refused/, text);
    assert.match(text, reason, text);
    assert.doesNotMatch(text, /title/, text);
    assert.deepEqual(f.writes, []);
    assert.equal((await f.send('state')).keys[14].lines.join(' '), label, text);
    f.stop.abort();
    await f.ended;
  }
});

test('an Interrupt refused by the Claude screen names the failed check', async (t) => {
  for (const [change, reason] of [
    [(rows) => rows.with(-4, '❯ secret draft'), 'the message box is not empty'],
    [(rows) => rows.slice(0, 12), 'no message box found'],
    [
      (rows) => [...rows, '  Enter to confirm · Esc to cancel'],
      'an unknown row under the message box',
    ],
    [
      (rows) => [...rows.slice(0, 12), ...rows.slice(15, 19)],
      'no spinner or interrupt hint',
    ],
  ]) {
    const f = await movingDeck(t, 'claude', 14, 'Interrupt', 'none', measured);
    const { screen } = f;
    f.screen = () => {
      const view = screen();
      return { ...view, text: change(view.text.split('\n')).join('\n') };
    };
    const { text } = await f.press(14);
    assert.ok(text.includes('Claude screen not recognised: ' + reason), text);
    assert.deepEqual(f.writes, []);
    assert.equal(
      (await f.send('state')).keys[14].lines.join(' '),
      /box/.test(reason) && !/row/.test(reason)
        ? 'Check input box'
        : 'Check Claude',
    );
    await f.finish();
  }
});

// Six panes that are not trial agents and three that are, as in the fourth
// live trial. A background check reads them one after another.
async function crowded(t, [name, key, , binding], rex = 30) {
  const unbound = binding === 'unbound';
  const f = moving(await fake(t, name, unbound ? 'none' : binding), name, {
    ...measured,
    rex,
  });
  if (unbound) Object.assign(f, { draft: '', footer: streaming });
  f.attached.push('session:' + uuid(8));
  for (let n = 1; n < 9; n++)
    f.panes.push({
      ...f.pane,
      block: 'block:' + uuid(n).replace(/^adde/, 'adfe'),
      pid: pid + n,
      ...(n < 7 && { cwd: os.tmpdir() }),
    });
  background(t, f);
  await live(f);
  await f.until((s) =>
    key ? s.keys[14].lines[0] === 'Interrupt' : s.keys[0].dot,
  );
  f.whole = await f.settle();
  return f;
}
const presses = [
  ...working,
  ['codex', 14, 'Interrupt', 'unbound', ['escape']],
  ['codex', 0, 'Agent key 1', 'footer'],
];
const lastWrite = (text) => Number(/To last write (\d+) ms/.exec(text)?.[1]);

for (const row of presses) {
  const [name, key, label, binding] = row;
  test(`${name} ${label} (${binding}) never waits for a background check`, async (t) => {
    const times = [];
    for (const part of [undefined, 0, 0.25, 0.5, 0.7, 0.8, 0.9, 0.97]) {
      const f = await crowded(t, row);
      assert.ok(f.whole > 600, String(f.whole));
      const { text } =
        part === undefined
          ? await f.press(key)
          : await f.pressDuring(key, f.whole * part);
      assert.match(text, new RegExp('^' + label + ' — sent'), text);
      assert.equal(f.writes.length, key ? 1 : 3);
      times.push(lastWrite(text));
      await f.finish();
    }
    t.diagnostic(times.join(' '));
    const [alone, ...during] = times;
    assert.ok(alone <= 1250, String(alone));
    for (const time of during) assert.ok(time - alone <= 20, times.join(' '));
  });
}

test('a background result that arrives late never changes a key or a press', async (t) => {
  for (const step of [
    'client',
    'session',
    'process',
    'title',
    'lsappinfo',
    'format',
    'thread/read',
    'thread/turns/list',
  ])
    for (const when of ['during', 'after']) {
      const f = await crowded(t, working[1]);
      const caught = Promise.withResolvers(),
        late = Promise.withResolvers();
      f.hold = async (label, answer) => {
        if (
          label !== step ||
          (step === 'lsappinfo' && !/bundleID/.test(answer))
        )
          return answer;
        f.hold = undefined;
        caught.resolve();
        await late.promise;
        return JSON.parse(
          JSON.stringify(answer)
            .replaceAll(uuid(2), uuid(9))
            .replaceAll(client, 'hidden-old')
            .replaceAll('Secret', 'Secret old')
            .replaceAll('com.superlogical.rex', 'other.app')
            .replaceAll('inProgress', 'completed'),
        );
      };
      f.age();
      f.poll();
      await caught.promise;
      let started = 0;
      if (when === 'during')
        f.onStart = () => {
          if (++started === 4) late.resolve();
        };
      const pressed = f.send('press', 14);
      const { text } = (await pressed).presses.at(-1);
      assert.match(text, /Interrupt — sent/, step + ' ' + when + ' ' + text);
      const faces = async () =>
        (await f.send('state')).keys.map((k) => [k.lines, k.dot]);
      const before = await faces();
      late.resolve();
      for (let i = 0; i < 20; i++) await flush();
      assert.deepEqual(await faces(), before, step + ' ' + when);
      // The next ordinary check still brings the row back.
      f.age();
      f.poll();
      await f.until((s) => s.keys[14].lines[0] === 'Interrupt');
      await f.finish();
    }
});

test('a press waits its turn for the clipboard while a background check copies', async (t) => {
  const f = await crowded(t, working[1]);
  // Another session changed, so the next check must copy again.
  f.other = {
    active_window_id: 'hidden-other',
    windows: [
      { window_id: 'hidden-other', focused_block_id: null, layers: [] },
    ],
  };
  // A slow copy, so that the press reaches its own while this one runs.
  const { cost } = f;
  f.cost = (file) => (file.endsWith('visible-pane') ? 300 : cost(file));
  f.age();
  const copying = Promise.withResolvers();
  let copies = 0;
  f.onStart = (event) => {
    if (event === 'visible-pane' && ++copies === 1) copying.resolve(f.pause());
  };
  f.poll();
  await copying.promise;
  const pressed = f.send('press', 14);
  await f.send('state');
  f.resume();
  const { text } = (await pressed).presses.at(-1);
  assert.match(text, /Interrupt — sent/, text);
  assert.ok(copies > 1);
  await f.finish();
});

const choices = {
  questions: [
    {
      question: 'Secret?',
      header: 'Secret',
      multiSelect: false,
      options: ['Secret 1', 'Secret 2', 'Secret 3'].map((label) => ({
        label,
        description: 'Secret',
      })),
    },
  ],
};
/** Another request of the same Claude, which ends the one that waits. */
const next = (f, at = Date.now()) => ({
  provider: 'claude',
  name: 'PermissionRequest',
  session: uuid(3),
  terminal: { at, helper: false },
  raw: Buffer.from('{"tool_name":"ExitPlanMode","tool_input":{}}'),
});
/** What Claude's permission hook brings, as the socket passes it on. */
const claudeAsks = {
  command: ['Bash', { command: 'touch secret-1' }],
  'command-long': ['Bash', { command: 'touch secret-1\n'.repeat(60) }],
  question: ['AskUserQuestion', choices],
};
function hookEvent(f, [tool_name, tool_input], at = f.askedAt) {
  const event = {
    ...next(f, at),
    raw: Buffer.from(JSON.stringify({ tool_name, tool_input })),
  };
  if (!f.ports?.wants(event)) return;
  const ended = new AbortController();
  f.ports.request({
    ...event,
    sender: {
      worker: { pid, start: String(Date.UTC(2026, 11, 17, 9) / 1000) },
    },
    ended: ended.signal,
    answer: async (output) => {
      if (ended.signal.aborted) return 'ended';
      ended.abort();
      if (!output) return 'passed';
      f.told.push(output.hookSpecificOutput.decision);
      return f.printed ?? 'printed';
    },
  });
}
/** The page with a trial agent that waits for an answer. */
async function asking(t, name, change = () => {}) {
  const [provider, kind] = name.split('/');
  const f = await fake(t, provider);
  const claude = provider === 'claude';
  f.told = [];
  f.hooked = claude;
  f.size = { rows: 60, columns: 120 };
  if (!claude)
    f.request = fs.readFileSync(
      path.join(__dirname, '../fixtures/requests', name + '.txt'),
      'utf8',
    );
  f.pane.state = 'blocked';
  f.pane.kind = kind.startsWith('question') ? 'question' : 'permission';
  f.askedAt = Date.now();
  f.register?.({ status: 'waiting', statusUpdatedAt: f.askedAt });
  change(f);
  await live(f);
  if (!claude) return f;
  // The hook is let go until the page has found the agent.
  for (let n = 0; n < 200 && !f.ports; n++) await flush();
  await f.send('state');
  if (claudeAsks[kind] && f.asks !== false) hookEvent(f, claudeAsks[kind]);
  return f;
}
const option = (n) => ({
  behavior: 'allow',
  updatedInput: { ...choices, answers: { 'Secret?': 'Secret ' + n } },
});
const answerRows = {
  'claude/command': {
    10: ['Approve', { behavior: 'allow' }],
    11: ['Deny', { behavior: 'deny' }],
    14: ['Deny and stop', { behavior: 'deny', interrupt: true }],
  },
  'codex/command': { 10: ['Approve', 'y'], 14: ['Deny and stop', 'escape'] },
  'claude/question': {
    10: ['Option 1', option(1)],
    11: ['Option 2', option(2)],
    12: ['Option 3', option(3)],
  },
  'codex/question': {
    10: ['Option 1', '1'],
    11: ['Option 2', '2'],
    12: ['Option 3', '3'],
  },
};
const rowOf = (s) => s.keys.slice(10).map((k) => k.lines.join(' '));

for (const [name, row] of Object.entries(answerRows))
  test('the page answers a waiting trial agent once: ' + name, async (t) => {
    for (const [key, [caption, answer]] of Object.entries(row)) {
      const f = await asking(t, name);
      const s = await f.until((s) => s.keys[key].lines.join(' ') === caption);
      assert.deepEqual(
        rowOf(s),
        [10, 11, 12, 13, 14].map((k) => row[k]?.[0] ?? ''),
      );
      const { text } = await f.press(Number(key));
      assert.match(text, new RegExp('^' + caption + ' — sent'));
      if (name.startsWith('claude')) {
        assert.deepEqual(f.writes, [], 'nothing is typed');
        const { message, ...decision } = f.told[0];
        assert.equal(!!message, decision.behavior === 'deny');
        assert.deepEqual(decision, answer);
      } else
        assert.deepEqual(f.writes, [[f.binary, ...flags, ...send(answer)]]);
      // Whatever Rex shows next, the row is blank for a moment.
      assert.deepEqual(rowOf(await f.send('state')), ['', '', '', '', '']);
      assert.match((await f.press(Number(key))).text, /refused/);
      assert.equal(f.writes.length + f.told.length, 1);
      const report = await f.finish();
      assert.equal(!!f.closed, name.startsWith('claude'));
      assert.ok(report.includes(caption + ' — 1 press, 1 reached a write'));
    }
  });

test('the page refuses an answer when the request changed, and names why a row is blank', async (t) => {
  // Each read of the request during a press, up to the last one.
  const last = { 'codex/command': 3, 'claude/command': 2 };
  for (const [name, reads] of Object.entries(last))
    for (const read of [1, 2, 3, 4]) {
      const claude = name.startsWith('claude');
      const f = await asking(t, name);
      await f.until((s) => s.keys[10].lines[0] === 'Approve');
      let seen = 0;
      f.onCall = (_, args) => {
        if (args[9] !== (claude ? 'size' : 'format') || ++seen !== read) return;
        // Claude's own record is read together with the size of the pane.
        if (claude) f.ports.wants(next(f));
        else f.request = f.request.replaceAll('touch ', 'touch other-');
      };
      const { text } = await f.press(10);
      assert.equal(seen >= read, read <= reads, name + read);
      if (seen < read) assert.match(text, /Approve — sent/);
      else {
        assert.match(
          text,
          read === 1
            ? /Approve — refused. Key too new or changed/
            : /Approve — refused. The request changed or is gone/,
        );
        assert.deepEqual([...f.writes, ...f.told], []);
      }
      await f.finish();
    }
  for (const [name, change, reason] of [
    ['codex/command-long', undefined, /does not know this request layout/],
    [
      'codex/command',
      (f) => {
        f.onCall = (_, args) => {
          if (args[9] === 'format') throw Error('raw error');
        };
      },
      /Reading the request failed/,
    ],
    ['claude/command-long', undefined, /Rex may cut this request off/],
    [
      'claude/command',
      (f) => (f.asks = false),
      /The Claude hook brought no request/,
    ],
    ['claude/command', (f) => (f.hooked = false), /The Claude hook is off/],
    [
      'claude/command',
      (f) => f.register({ status: 'busy' }),
      /Reading the request failed/,
    ],
  ]) {
    const f = await asking(t, name, change);
    const s = await f.until((s) => reason.test(s.trouble));
    assert.deepEqual(rowOf(s), ['', '', '', '', '']);
    assert.match((await f.press(10)).text, reason);
    assert.deepEqual([...f.writes, ...f.told], []);
    assert.match(await f.finish(), reason);
  }
});

test('an answer that the hook does not confirm is uncertain', async (t) => {
  const f = await asking(t, 'claude/command', (f) => (f.printed = 'unknown'));
  await f.until((s) => s.keys[10].lines[0] === 'Approve');
  assert.match((await f.press(10)).text, /Approve — uncertain/);
  assert.equal(f.told.length, 1);
  await f.finish();
});

test('the page accepts only the hook answer that belongs to the key', () => {
  const {
    claudeAnswer,
    readClaudeAsk,
  } = require('../../src/agents/claude/permission-request');
  const { rexAnswers } = require('../../src/domain/chat-replies');
  const ask = (kind) => {
    const [tool_name, tool_input] = claudeAsks[kind];
    return readClaudeAsk(
      Buffer.from(JSON.stringify({ tool_name, tool_input })),
    );
  };
  for (const kind of ['command', 'question'])
    for (const action of rexAnswers) {
      const output = claudeAnswer(ask(kind), action);
      if (!output) continue;
      for (const other of rexAnswers)
        assert.equal(
          hookAnswer(output, other, ask(kind)),
          other === action,
          [kind, action, other].join(),
        );
      const { decision } = output.hookSpecificOutput;
      for (const more of [
        { updatedPermissions: [] },
        { updatedInput: { command: 'other' } },
        { behavior: 'ask' },
      ])
        assert.equal(
          hookAnswer(
            {
              hookSpecificOutput: {
                ...output.hookSpecificOutput,
                decision: { ...decision, ...more },
              },
            },
            action,
            ask(kind),
          ),
          false,
        );
      assert.equal(
        hookAnswer({ ...output, continue: true }, action, ask(kind)),
        false,
      );
    }
});

test('the hook goes only into the trial folder, and comes out again', async (t) => {
  const f = await fake(t, 'claude');
  const said = [];
  const run = (command) =>
    main([command], {
      ...f,
      env,
      say: (line) => said.push(line),
      build: async (machine) => {
        const bin = path.join(machine.controls, 'bin');
        fs.mkdirSync(bin, { recursive: true, mode: 0o700 });
        fs.writeFileSync(path.join(bin, 'mac-control-hook'), '');
      },
    });
  const settings = path.join(f.pane.cwd, '.claude/settings.local.json');
  const mine = { permissions: { allow: ['Bash(ls:*)'] } };
  fs.mkdirSync(path.dirname(settings));
  fs.writeFileSync(settings, JSON.stringify(mine));
  assert.equal(await run('hooks-on'), 0, said.join());
  const { hooks, permissions } = JSON.parse(fs.readFileSync(settings, 'utf8'));
  assert.deepEqual(permissions, mine.permissions);
  const [{ command }] = hooks.PermissionRequest[0].hooks;
  assert.match(
    command,
    /live-rex\/bin\/mac-control-hook' claude '.*hook\.sock'/,
  );
  assert.ok(!fs.existsSync(path.join(f.home, '.claude/settings.json')));
  assert.equal(await run('hooks-off'), 0, said.join());
  assert.deepEqual(JSON.parse(fs.readFileSync(settings, 'utf8')), mine);
  assert.equal(await run('hooks-off'), 0, 'nothing left to change');
  assert.doesNotMatch(said.join(), PRIVATE);
  // The trial folder is checked first.
  fs.rmSync(f.pane.cwd, { recursive: true });
  assert.equal(await run('hooks-on'), 1);
  assert.match(said.at(-1), /Create deckshep-rex-trial/);
});

test('a waiting Codex title that blinks keeps its key', async (t) => {
  const f = await asking(t, 'codex/command', (f) => {
    let shown = 0;
    f.title = () =>
      (shown++ % 2 ? '[ . ]' : '[ ! ]') + ' Action Required | Secret';
  });
  const { keys } = await f.until((s) => s.keys[10].lines[0] === 'Approve');
  assert.equal(keys[0].lines[0], 'Secret');
  assert.match((await f.press(0)).text, /Agent key 1 — sent/);
  assert.equal(f.writes.length, 3);
  await f.finish();
});

test('the write gate allows only the key that belongs to the answer shown', async (t) => {
  const f = await fake(t);
  const { log, wire } = direct(f);
  const attempt = async (key, caption, ...chord) => {
    const p = log.begin(key, false, caption);
    const before = f.writes.length;
    await log.run(p, async () => {
      p.target = { ...f.pane };
      await wire.command(send(...chord), undefined, () => {}).catch(() => {});
    });
    log.end(p);
    return f.writes.length - before;
  };
  const chords = ['y', 'd', 'p', 'a', 'enter', 'tab', 'escape', '1', '2', '3'];
  const table = {
    codex: {
      Approve: [10, 'y'],
      Deny: [11, 'd'],
      'Deny and stop': [14, 'escape'],
      'Option 3': [12, '3'],
    },
    // Claude is never answered with a key.
    claude: {
      Approve: [10],
      Deny: [11],
      'Deny and stop': [14],
      'Option 2': [11],
    },
  };
  for (const [name, captions] of Object.entries(table)) {
    f.pane.name = name;
    f.pane.app = name === 'claude' ? 'claude-code' : 'codex';
    for (const [caption, [key, wanted]] of Object.entries(captions)) {
      for (const chord of chords)
        assert.equal(
          await attempt(key, caption, chord),
          chord === wanted ? 1 : 0,
          [name, caption, chord].join(),
        );
      assert.equal(await attempt(key, caption, wanted ?? 'y', 'enter'), 0);
      // A caption at another position gives no authority.
      if (wanted) assert.equal(await attempt(13, caption, wanted), 0);
    }
  }
});
