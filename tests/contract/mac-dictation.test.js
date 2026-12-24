// Compiles the dictation helper. Nothing here opens an app or presses a key.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { execFile, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { promisify } = require('node:util');
const { root } = require('../helpers/control-hook.cjs');

const only = { skip: process.platform !== 'darwin' };
let shared;
before(async () => {
  if (process.platform !== 'darwin') return;
  shared = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'dsd-')));
  const compile = (name, sources) =>
    promisify(execFile)(
      'swiftc',
      [
        '-target',
        (process.arch === 'arm64' ? 'arm64' : 'x86_64') + '-apple-macosx14.4',
        '-module-cache-path',
        path.join(shared, 'cache-' + name),
        ...sources,
        '-lbsm',
        '-o',
        path.join(shared, name),
      ],
      { cwd: root, timeout: 90_000 },
    );
  await Promise.all([
    compile('keeper', [
      'native/mac-dictation-keeper.swift',
      'tests/fixtures/mac-dictation-keeper.swift',
    ]),
    compile('helper', [
      'native/mac-dictation.swift',
      'native/mac-dictation-keeper.swift',
      'native/mac-plugin-check.swift',
      'native/mac-control-hook-trust.swift',
    ]),
  ]);
});
after(() => shared && fs.rmSync(shared, { recursive: true, force: true }));

/** What the keeper decides for a list of "<seconds> <on|off> [stop]". */
const replay = (...lines) =>
  spawnSync(path.join(shared, 'keeper'), {
    input: lines.join('\n') + '\n',
    encoding: 'utf8',
  })
    .stdout.trim()
    .split('\n');

test(
  'a wanted stop is sent once, and ends when the microphone is off',
  only,
  () => {
    assert.deepEqual(
      replay(
        '0 off',
        '0.2 on',
        '5 on stop',
        '5.1 on stop',
        '5.2 off',
        '5.6 off',
      ),
      ['none', 'none', 'stop', 'none', 'none', 'ended'],
    );
  },
);
test('a stop before the microphone is on waits for it', only, () => {
  assert.deepEqual(replay('0.1 off stop', '1 off', '2 on', '2.1 on'), [
    'none',
    'none',
    'stop',
    'none',
  ]);
});
test('listening ends after two minutes', only, () => {
  assert.deepEqual(replay('1 on', '120.9 on', '121 on', '121.1 on'), [
    'none',
    'none',
    'stop',
    'none',
  ]);
});
test('a failed stop is left to the user, who can ask once more', only, () => {
  assert.deepEqual(
    replay(
      '0 on',
      '1 on stop',
      '3.9 on',
      '4 on',
      '9 on',
      '10 on stop',
      '13 on',
    ),
    ['none', 'stop', 'none', 'stuck', 'none', 'stop', 'stuck'],
  );
});
test('a short dropout does not end it or lift the limit', only, () => {
  assert.deepEqual(
    replay('0 on', '10 off', '12 on', '119 off', '119.5 on', '120 on'),
    ['none', 'none', 'none', 'none', 'none', 'stop'],
  );
  assert.deepEqual(replay('0 on', '10 off', '13 off'), [
    'none',
    'none',
    'ended',
  ]);
});
test('a start that never listens is given up after a minute', only, () => {
  assert.deepEqual(replay('1 off', '60 off', '60.1 off'), [
    'none',
    'none',
    'ended',
  ]);
});

test('the helper obeys nothing but its own plugin', only, async (t) => {
  const directory = path.join(shared, 'private');
  fs.mkdirSync(directory, { mode: 0o700 });
  const file = path.join(directory, 'mic.sock');
  const server = net.createServer((socket) => socket.on('error', () => {}));
  await new Promise((resolve) => server.listen(file, resolve));
  t.after(() => server.close());
  const run = (...args) =>
    promisify(execFile)(path.join(shared, 'helper'), args, { timeout: 10_000 })
      .then(() => 0)
      .catch(({ code }) => code);
  assert.equal(await run(file), 2, 'this test is not the plugin');
  assert.equal(await run(), 2);
  assert.equal(await run(path.join(directory, 'none.sock')), 2);
});
