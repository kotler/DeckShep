const { test } = require('node:test');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { openDictation } = require('../../src/mac/dictation-helper');

const posix = { skip: process.platform === 'win32' };
function setup(t) {
  // A socket path has to be short.
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const f = { file: path.join(home, 'c/mic.sock'), phases: [], closed: 0 };
  f.events = {
    phase: (app, phase) => f.phases.push([app, phase]),
    closed: () => f.closed++,
  };
  f.start = async (file) => {
    f.helper = net.connect(file);
    f.received = '';
    f.helper.on('data', (data) => (f.received += data));
    f.helper.on('error', () => {});
  };
  // A failed test must not leave a connection that keeps the run waiting.
  t.after(() => f.helper?.destroy());
  return f;
}
const until = async (done) => {
  for (let n = 0; n < 200 && !done(); n++)
    await new Promise((resolve) => setTimeout(resolve, 5));
  assert.ok(done());
};

test('the helper’s phases arrive and commands reach it', posix, async (t) => {
  const f = setup(t);
  const link = await openDictation(f.events, {
    file: f.file,
    start: f.start,
    check: async () => {},
  });
  assert.equal(fs.statSync(path.dirname(f.file)).mode & 0o077, 0);
  f.helper.write('{"app":"claude","phase":"rea');
  f.helper.write('dy"}\n{"app":"codex","phase":"noAccess"}\n');
  await until(() => f.phases.length === 2);
  assert.deepEqual(f.phases, [
    ['claude', 'ready'],
    ['codex', 'noAccess'],
  ]);
  link.send('stop claude');
  await until(() => f.received === 'stop claude\n');
  link.close();
  await until(() => f.closed === 1 && f.helper.destroyed);
});

test('a line that is not a phase ends the connection', posix, async (t) => {
  const f = setup(t);
  await openDictation(f.events, {
    file: f.file,
    start: f.start,
    check: async () => {},
  });
  f.helper.write('{"app":"claude","phase":"anything"}\n');
  await until(() => f.closed === 1);
  assert.deepEqual(f.phases, []);
});

test('a program that is not the helper gets no commands', posix, async (t) => {
  const f = setup(t);
  await assert.rejects(
    openDictation(f.events, {
      file: f.file,
      start: f.start,
      check: async () => {
        throw Error('Helper unverified');
      },
      waitMs: 100,
    }),
    /did not connect/,
  );
  assert.equal(f.received, '');
  // A build without a pinned hash approves nothing.
  await assert.rejects(
    openDictation(f.events, { file: f.file, start: f.start, waitMs: 100 }),
    /did not connect/,
  );
});

test(
  'phases still arrive after the check lent the socket to a child',
  posix,
  async (t) => {
    const f = setup(t);
    const link = await openDictation(f.events, {
      file: f.file,
      start: f.start,
      // As the real check does. Node then stops reading the socket.
      check: async (socket) => {
        const child = spawn(process.execPath, ['-e', ''], {
          stdio: ['ignore', 'ignore', 'ignore', socket],
        });
        await once(child, 'close');
      },
    });
    f.helper.write('{"app":"claude","phase":"ready"}\n');
    await until(() => f.phases.length === 1);
    link.close();
  },
);

test(
  'a second program is turned away, and an endless line ends the link',
  posix,
  async (t) => {
    const f = setup(t);
    await openDictation(f.events, {
      file: f.file,
      start: f.start,
      check: async () => {},
    });
    const second = net.connect(f.file);
    t.after(() => second.destroy());
    second.on('error', () => {});
    second.write('{"app":"claude","phase":"ready"}\n');
    await until(() => second.destroyed);
    assert.deepEqual(f.phases, []);
    assert.equal(f.closed, 0);
    f.helper.write('x'.repeat(2000));
    await until(() => f.closed === 1);
  },
);
