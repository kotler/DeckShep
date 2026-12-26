const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');

const source = path.join(__dirname, '../../native/omarchy-peer.c');

function waitForSocket(file, child) {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const poll = () => {
      if (child.exitCode !== null)
        return reject(new Error(`peer helper exited ${child.exitCode}`));
      if (fs.existsSync(file)) return resolve();
      if (Date.now() - started > 2000)
        return reject(new Error('peer helper did not listen'));
      setTimeout(poll, 10);
    };
    poll();
  });
}

async function fixture(t) {
  if (process.platform !== 'linux') return t.skip('Linux SO_PEERCRED fixture');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'deckshep-peer-fixture-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const binary = path.join(root, 'peer');
  const compiled = spawnSync(
    'cc',
    ['-std=c11', '-Wall', '-Wextra', '-Werror', source, '-o', binary],
    {
      encoding: 'utf8',
    },
  );
  assert.equal(compiled.status, 0, compiled.stderr || compiled.error?.message);
  const socket = path.join(root, 'peer.sock');
  const child = spawn(binary, [socket], { stdio: 'ignore' });
  const exited = new Promise((resolve) => child.once('exit', resolve));
  t.after(() => {
    if (child.exitCode === null) child.kill('SIGKILL');
  });
  await waitForSocket(socket, child);
  return {
    child,
    exited,
    socket,
    socketMode: fs.statSync(socket).mode & 0o777,
  };
}

function exchange(socket, request) {
  return new Promise((resolve, reject) => {
    const client = net.connect(socket);
    let output = '';
    client.setEncoding('utf8');
    client.on('data', (text) => (output += text));
    client.once('error', reject);
    client.once('connect', () => {
      client.end(request);
    });
    client.once('close', () => resolve(output));
  });
}

test('native Omarchy boundary proves the accepted socket peer from kernel credentials and procfs', async (t) => {
  const { child, exited, socket, socketMode } = await fixture(t);
  assert.equal(socketMode, 0o600);
  const output = await exchange(socket, 'prove\n');
  const status = await exited;
  assert.equal(status, 0);
  const match = /^peer (\d+) (\d+) (\d+) (\d+) (.+)\n$/.exec(output);
  assert(match);
  assert.equal(Number(match[1]), process.pid);
  assert.equal(Number(match[2]), process.getuid());
  assert.equal(Number(match[3]), process.ppid);
  assert(Number(match[4]) > 0);
  assert.equal(match[5], fs.realpathSync(`/proc/${process.pid}/exe`));
  assert.equal(fs.existsSync(socket), false);
});

test('native Omarchy boundary refuses a malformed request and removes only its own socket', async (t) => {
  const { child, exited, socket } = await fixture(t);
  assert.equal(await exchange(socket, 'pid 999\n'), '');
  const status = await exited;
  assert.equal(status, 4);
  assert.equal(fs.existsSync(socket), false);
});

test('native Omarchy boundary refuses to replace a pre-existing socket path', async (t) => {
  if (process.platform !== 'linux') return t.skip('Linux SO_PEERCRED fixture');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'deckshep-peer-fixture-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const binary = path.join(root, 'peer');
  const compiled = spawnSync(
    'cc',
    ['-std=c11', '-Wall', '-Wextra', '-Werror', source, '-o', binary],
    {
      encoding: 'utf8',
    },
  );
  assert.equal(compiled.status, 0, compiled.stderr || compiled.error?.message);
  const socket = path.join(root, 'occupied.sock');
  const owner = net.createServer();
  await new Promise((resolve, reject) => {
    owner.once('error', reject);
    owner.listen(socket, resolve);
  });
  t.after(() => owner.close());
  const before = fs.lstatSync(socket);
  const result = spawnSync(binary, [socket]);
  assert.equal(result.status, 2);
  const after = fs.lstatSync(socket);
  assert.equal(after.ino, before.ino);
});
