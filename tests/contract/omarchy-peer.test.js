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

function startTime(pid) {
  const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
  return stat
    .slice(stat.lastIndexOf(') ') + 2)
    .trim()
    .split(/\s+/)[19];
}

function session(pid) {
  const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
  return Number(
    stat
      .slice(stat.lastIndexOf(') ') + 2)
      .trim()
      .split(/\s+/)[3],
  );
}

async function fixture(t, overrides = {}) {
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
  const args = [
    socket,
    overrides.peerImage ?? fs.realpathSync(`/proc/${process.pid}/exe`),
    String(overrides.parentPid ?? process.ppid),
    overrides.parentStart ?? startTime(process.ppid),
    overrides.parentImage ?? fs.realpathSync(`/proc/${process.ppid}/exe`),
  ];
  const child = spawn(binary, args, { stdio: 'ignore' });
  const exited = new Promise((resolve) => child.once('exit', resolve));
  t.after(() => {
    if (child.exitCode === null) child.kill('SIGKILL');
  });
  await waitForSocket(socket, child);
  return {
    binary,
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

test('native Omarchy boundary proves socket identity and refuses a cross-session peer', async (t) => {
  const { child, exited, socket, socketMode } = await fixture(t);
  assert.equal(socketMode, 0o600);
  const output = await exchange(socket, 'prove\n');
  const status = await exited;
  assert.equal(status, session(process.pid) === session(process.ppid) ? 0 : 11);
  if (status === 0) {
    const match = /^ready\npeer (\d+) (\d+) (\d+) (\d+) (\d+)\n$/.exec(output);
    assert(match);
    assert.equal(Number(match[1]), process.pid);
    assert.equal(Number(match[2]), process.getuid());
    assert.equal(Number(match[3]), process.ppid);
    assert.equal(match[4], startTime(process.pid));
    assert.equal(Number(match[5]), session(process.pid));
  } else {
    assert.equal(output, 'ready\n');
  }
  assert.equal(fs.existsSync(socket), false);
});

test('native Omarchy boundary refuses a malformed request and removes only its own socket', async (t) => {
  const { child, exited, socket } = await fixture(t);
  assert.equal(await exchange(socket, 'pid 999\n'), 'ready\n');
  const status = await exited;
  assert.equal(status, 4);
  assert.equal(fs.existsSync(socket), false);
});

test('native Omarchy boundary rejects changed parent lifetime and wrong parent image', async (t) => {
  if (process.platform !== 'linux') return t.skip('Linux SO_PEERCRED fixture');
  for (const override of [
    { parentStart: String(BigInt(startTime(process.ppid)) + 1n) },
    { parentImage: '/bin/sh' },
  ]) {
    const { child, exited, socket } = await fixture(t, override);
    assert.equal(await exchange(socket, 'prove\n'), 'ready\n');
    const status = await exited;
    assert.notEqual(status, 0);
    assert.equal(child.exitCode, status);
  }
});

test('native Omarchy boundary rejects an inherited socket and a peer that execs after connect', async (t) => {
  if (process.platform !== 'linux') return t.skip('Linux SO_PEERCRED fixture');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'deckshep-peer-client-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const client = path.join(root, 'client');
  const compiled = spawnSync(
    'cc',
    [
      '-std=c11',
      '-Wall',
      '-Wextra',
      '-Werror',
      path.join(__dirname, '../fixtures/native/omarchy-peer-client.c'),
      '-o',
      client,
    ],
    { encoding: 'utf8' },
  );
  assert.equal(compiled.status, 0, compiled.stderr || compiled.error?.message);
  for (const [mode, expected] of [
    ['valid', [0]],
    ['fork', [4, 5]],
    ['exec', [4, 6, 7, 8]],
    ['exit', [3, 4]],
    ['timeout', [4]],
  ]) {
    const {
      binary: serverImage,
      child,
      exited,
      socket,
    } = await fixture(t, {
      peerImage: client,
      parentPid: process.pid,
      parentStart: startTime(process.pid),
      parentImage: fs.realpathSync(`/proc/${process.pid}/exe`),
    });
    const sent = spawnSync(client, [
      mode,
      socket,
      String(child.pid),
      startTime(child.pid),
      serverImage,
    ]);
    const result = await exited;
    assert.equal(
      sent.status,
      0,
      `${mode} client failed; broker=${result}; ${sent.stderr.toString()}`,
    );
    assert(expected.includes(result), `${mode} returned ${result}`);
    assert.equal(child.exitCode, result);
  }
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
  const result = spawnSync(binary, [
    socket,
    process.execPath,
    String(process.ppid),
    startTime(process.ppid),
    fs.realpathSync(`/proc/${process.ppid}/exe`),
  ]);
  assert.equal(result.status, 2);
  const after = fs.lstatSync(socket);
  assert.equal(after.ino, before.ino);
});
