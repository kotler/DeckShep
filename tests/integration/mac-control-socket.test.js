const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const {
  controlSocketFile,
  openControlSocket,
} = require('../../src/mac/control-socket');

const session = '00000000-0000-4000-8000-000000000001';
const sender = {
  worker: { pid: 2, start: '1' },
  app: { pid: 3, start: '1' },
};
const payload = (fields = {}) =>
  JSON.stringify({
    session_id: session,
    hook_event_name: 'PermissionRequest',
    ...fields,
  });
const header = (event, fields = {}) =>
  JSON.stringify({
    protocol: 1,
    provider: 'claude',
    bytes: Buffer.byteLength(event),
    entry: 'claude-desktop',
    chat: 'local_a',
    ...fields,
  });
const message = (event = payload(), fields) =>
  header(event, fields) + '\n' + event;

async function fixture(t, ports = {}) {
  const directory = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), 'dsc-')),
  );
  const file = path.join(directory, 'controls', 'hook.sock');
  const requests = [];
  let wake = () => {};
  const options = {
    wants: () => true,
    check: async () => sender,
    request: (request) => {
      requests.push(request);
      wake();
    },
    ...ports,
  };
  let server = await openControlSocket(file, options);
  t.after(async () => {
    await server.close();
    fs.rmSync(directory, { recursive: true, force: true });
  });
  return {
    file,
    options,
    requests,
    close: () => server.close(),
    async reopen() {
      server = await openControlSocket(file, options);
    },
    async request() {
      while (!requests.length) await new Promise((r) => (wake = r));
      return requests.shift();
    },
    /** A stand-in for the hook. */
    async send(...parts) {
      const socket = net.connect(file);
      socket.on('error', () => {});
      let text = '';
      let changed = () => {};
      socket.on('data', (data) => {
        text += data;
        changed();
      });
      const closed = new Promise((resolve) =>
        socket.once('close', () => resolve(text)),
      );
      await new Promise((resolve) => socket.once('connect', resolve));
      for (const part of parts) {
        socket.write(part);
        await new Promise((resolve) => setImmediate(resolve));
      }
      return {
        socket,
        closed,
        async until(wanted) {
          while (!text.includes(wanted))
            await new Promise((r) => (changed = r));
          return text;
        },
      };
    },
  };
}

test('one press answers one held request', async (t) => {
  const f = await fixture(t);
  const event = payload({ tool_input: { command: 'é' } });
  const whole = Buffer.from(message(event));
  // A pipe may split the message anywhere, even inside a character.
  const cut = whole.indexOf(0xc3) + 1;
  const hook = await f.send(
    whole.subarray(0, 9),
    whole.subarray(9, cut),
    whole.subarray(cut),
  );
  const request = await f.request();
  assert.equal(await hook.until('\n'), 'hold\n');
  assert.equal(request.raw.toString(), event);
  assert.deepEqual(
    { ...request, raw: 0, ended: 0, answer: 0 },
    {
      provider: 'claude',
      name: 'PermissionRequest',
      session,
      chat: 'local_a',
      sender,
      raw: 0,
      ended: 0,
      answer: 0,
    },
  );
  const answered = request.answer({ a: 'line\nbreak' });
  assert.equal(request.ended.aborted, true);
  assert.equal(await request.answer({ a: 2 }), 'ended', 'a second press');
  assert.equal(await hook.until('print'), 'hold\nprint {"a":"line\\nbreak"}\n');
  hook.socket.write('printed\n');
  assert.equal(await answered, 'printed');
  assert.equal(await hook.closed, 'hold\nprint {"a":"line\\nbreak"}\n');
});

test('an answer that the hook does not confirm is unknown', async (t) => {
  const f = await fixture(t);
  const hook = await f.send(message());
  const answered = (await f.request()).answer({ a: 1 });
  await hook.until('print');
  hook.socket.destroy();
  assert.equal(await answered, 'unknown');
});

test('answering in the app ends the request on the deck', async (t) => {
  const f = await fixture(t);
  const hook = await f.send(message());
  const request = await f.request();
  const ended = new Promise((resolve) =>
    request.ended.addEventListener('abort', resolve),
  );
  hook.socket.destroy();
  await ended;
  assert.equal(await request.answer({ a: 1 }), 'ended');
});

test('a request nobody answers goes back to the app', async (t) => {
  const f = await fixture(t, { holdMs: 20 });
  const hook = await f.send(message());
  const request = await f.request();
  assert.equal(await hook.closed, 'hold\nnone\n');
  assert.equal(await request.answer({ a: 1 }), 'ended');

  const passed = await f.send(message());
  assert.equal(await (await f.request()).answer(), 'passed');
  assert.equal(await passed.closed, 'hold\nnone\n');
});

test('an unproven sender never becomes a request', async (t) => {
  const f = await fixture(t, {
    check: () => Promise.reject(Error('Hook unverified')),
  });
  assert.equal(await (await f.send(message())).closed, 'hold\nnone\n');
  assert.equal(f.requests.length, 0);
});

test('an event nobody wants is let go without checking its sender', async (t) => {
  let checks = 0;
  const seen = [];
  const f = await fixture(t, {
    wants: ({ provider, name, chat }) => {
      seen.push([provider, name, chat]);
      return false;
    },
    check: async () => (checks++, sender),
  });
  assert.equal(await (await f.send(message())).closed, 'none\n');
  const codex = { provider: 'codex', entry: undefined };
  assert.equal(
    await (
      await f.send(message(payload(), codex))
    ).closed,
    'none\n',
  );
  assert.deepEqual(seen, [
    ['claude', 'PermissionRequest', 'local_a'],
    ['codex', 'PermissionRequest', undefined],
  ]);
  assert.equal(checks, 0);
});

test('Claude in a terminal keeps its own route and never has a chat', async (t) => {
  const checks = [];
  const f = await fixture(t, {
    check: async (_, ...route) => (checks.push(route), sender),
  });
  const before = Date.now();
  const hook = await f.send(message(payload(), { entry: 'cli' }));
  const { chat, terminal, answer } = await f.request();
  assert.equal(chat, undefined);
  assert.equal(terminal.helper, false);
  assert.ok(terminal.at >= before && terminal.at <= Date.now());
  assert.equal(await hook.until('\n'), 'wait\n', 'a longer hold');
  assert.equal(await answer(), 'passed');
  // A helper agent's event says so, and the desktop refuses it.
  const event = message(payload({ agent_id: 'a' }), { entry: 'cli' });
  const helper = await f.send(event);
  const asked = await f.request();
  assert.equal(asked.terminal.helper, true);
  assert.deepEqual(checks, Array(2).fill(['claude', true]));
  const desktop = await f.send(message());
  const chatted = await f.request();
  assert.equal(chatted.terminal, undefined);
  assert.deepEqual(checks[2], ['claude', false]);
  await Promise.all([asked.answer(), chatted.answer()]);
  await Promise.all([helper.closed, desktop.closed]);
});

test('Claude in a terminal is held for longer than a desktop chat', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = await fixture(t);
  const desktop = await f.send(message());
  const first = await f.request();
  const hook = await f.send(message(payload(), { entry: 'cli' }));
  const second = await f.request();
  t.mock.timers.tick(30_000);
  assert.equal(await desktop.closed, 'hold\nnone\n');
  assert.equal(first.ended.aborted, true);
  t.mock.timers.tick(569_999);
  assert.equal(second.ended.aborted, false);
  t.mock.timers.tick(1);
  assert.equal(await hook.closed, 'wait\nnone\n');
});

test('another program and a helper agent are left alone', async (t) => {
  const f = await fixture(t);
  for (const entry of ['sdk-cli', undefined])
    assert.equal(
      await (
        await f.send(message(payload(), { entry }))
      ).closed,
      'none\n',
    );
  const helper = payload({ agent_id: 'helper' });
  assert.equal(await (await f.send(message(helper))).closed, '');
  assert.equal(f.requests.length, 0);
});

test('a malformed message ends the connection', async (t) => {
  const f = await fixture(t);
  const event = payload();
  for (const text of [
    'x'.repeat(5000),
    'not json\n',
    header(event, { protocol: 2 }) + '\n' + event,
    header(event, { provider: 'other' }) + '\n' + event,
    header(event, { bytes: 4_000_001 }) + '\n' + event,
    header(event, { extra: true }) + '\n' + event,
    message(event) + 'more',
    message('{"a":'),
    message('{}'),
  ])
    assert.equal(await (await f.send(text)).closed, '', text.slice(0, 40));
  // One that stops halfway is dropped too.
  assert.equal(await (await f.send(message().slice(0, -4))).closed, '');
  assert.equal(f.requests.length, 0);
});

test('unexpected data after the event ends the request', async (t) => {
  const f = await fixture(t);
  const hook = await f.send(message());
  const request = await f.request();
  hook.socket.write('other');
  assert.equal(await hook.closed, 'hold\n');
  assert.equal(request.ended.aborted, true);
});

test('a failing handler gives the request back to the app', async (t) => {
  const f = await fixture(t, {
    request: () => {
      throw Error('Failed');
    },
  });
  assert.equal(await (await f.send(message())).closed, 'hold\nnone\n');
});

test('an answer too long for the hook is refused before it is used', async (t) => {
  const f = await fixture(t);
  const hook = await f.send(message());
  const request = await f.request();
  await assert.rejects(request.answer({ a: 'x'.repeat(70_000) }), /too long/);
  assert.equal(request.ended.aborted, false);
  assert.equal(await request.answer(), 'passed');
  assert.equal(await hook.closed, 'hold\nnone\n');
});

test('closing the plugin ends every request', async (t) => {
  const f = await fixture(t);
  const hook = await f.send(message());
  const request = await f.request();
  await f.close();
  assert.equal(await hook.closed, 'hold\n');
  assert.equal(request.ended.aborted, true);
  assert.equal(fs.existsSync(f.file), false);
});

test('the socket is private, and only a stale one is replaced', async (t) => {
  const f = await fixture(t);
  const directory = path.dirname(f.file);
  assert.equal(fs.statSync(directory).mode & 0o777, 0o700);
  await assert.rejects(openControlSocket(f.file, f.options), /in use/);
  await f.close();
  // A crash leaves the file behind.
  const { status } = require('node:child_process').spawnSync(process.execPath, [
    '-e',
    `require('net').createServer().listen(${JSON.stringify(f.file)}, () => process.kill(process.pid, 'SIGKILL'))`,
  ]);
  assert.equal(status, null);
  assert.equal(fs.lstatSync(f.file).isSocket(), true);
  await f.reopen();
  assert.equal(
    await (
      await f.send(message(payload(), { entry: 'sdk-cli' }))
    ).closed,
    'none\n',
  );
  await f.close();
  fs.writeFileSync(f.file, 'mine');
  await assert.rejects(openControlSocket(f.file, f.options), /unavailable/);
  assert.equal(fs.readFileSync(f.file, 'utf8'), 'mine');
  fs.rmSync(f.file);
  fs.chmodSync(directory, 0o755);
  await assert.rejects(openControlSocket(f.file, f.options), /unavailable/);
  fs.chmodSync(directory, 0o700);
  await assert.rejects(
    openControlSocket('/' + 'x'.repeat(200), f.options),
    /too long/,
  );
  await f.reopen();
  assert(controlSocketFile('/Users/' + 'x'.repeat(38)).length <= 103);
});
