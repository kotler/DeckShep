// Compiles the dictation helper. Nothing here opens an app or presses a key.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { execFile, spawn, spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { promisify } = require('node:util');
const { root } = require('../helpers/control-hook.cjs');
const {
  nativeHelperCheck,
  openDictation,
} = require('../../src/mac/dictation-helper');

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
      'tests/fixtures/mac-dictation-replay.swift',
    ]),
    compile('arguments', [
      'native/mac-plugin-check.swift',
      'native/mac-control-hook-trust.swift',
      'tests/fixtures/mac-plugin-arguments.swift',
    ]),
    compile('peer', [
      'native/herdr-app-peer.swift',
      'native/herdr-app-session.swift',
      'native/herdr-app-peer-main.swift',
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
      '10.1 on retry',
      '13.2 on',
    ),
    ['none', 'stop', 'none', 'stuck', 'none', 'none', 'stop', 'stuck'],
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
test(
  'a stop during a dropout is sent once the microphone is back',
  only,
  () => {
    assert.deepEqual(
      replay('0 on', '5 off', '5.1 off stop', '5.6 off', '6 on'),
      ['none', 'none', 'none', 'none', 'stop'],
    );
  },
);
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

test(
  'the plugin reads only the program that its build names',
  only,
  async (t) => {
    // macOS's own netcat stands in for the helper.
    const program = '/usr/bin/nc';
    const bin = path.join(shared, 'bin');
    fs.mkdirSync(bin);
    fs.copyFileSync(
      path.join(shared, 'peer'),
      path.join(bin, 'herdr-app-peer'),
    );
    const hashOf = (file) =>
      createHash('sha256').update(fs.readFileSync(file)).digest('hex');
    const right = {
      bin,
      program,
      peerHash: hashOf(path.join(bin, 'herdr-app-peer')),
      hash: hashOf(program),
    };
    const children = [];
    t.after(() => children.forEach((child) => child.kill()));
    let n = 0;
    const attempt = async (facts) => {
      const phases = [];
      const link = await openDictation(
        { phase: (...phase) => phases.push(phase), closed: () => {} },
        {
          file: path.join(shared, `link${n++}`, 'mic.sock'),
          check: nativeHelperCheck(facts),
          waitMs: 3000,
          start: async (file) => {
            const child = spawn(program, ['-U', file], {
              stdio: ['pipe', 'ignore', 'ignore'],
            });
            children.push(child);
            child.stdin.on('error', () => {});
            child.stdin.write('{"app":"claude","phase":"ready"}\n');
          },
        },
      );
      for (let i = 0; i < 100 && !phases.length; i++)
        await new Promise((resolve) => setTimeout(resolve, 10));
      link.close();
      return phases;
    };
    assert.deepEqual(await attempt(right), [['claude', 'ready']]);
    // The rest of the peer is right, but another user runs it.
    const probe = (name, script) => {
      const own = path.join(shared, name);
      fs.mkdirSync(own);
      const file = path.join(own, 'herdr-app-peer');
      const real = path.join(bin, 'herdr-app-peer');
      fs.writeFileSync(file, `#!/bin/sh\n${script.replace('REAL', real)}\n`, {
        mode: 0o700,
      });
      return { ...right, bin: own, peerHash: hashOf(file) };
    };
    assert.deepEqual(await attempt(probe('same', "'REAL'")), [
      ['claude', 'ready'],
    ]);
    const refused = [
      probe('user', `'REAL' | sed 's/"uid":[0-9]*/"uid":0/'`),
      // Changes while it is in use.
      probe('changes', `'REAL'; echo '#' >> "$0"`),
      { ...right, program: '/bin/cat', hash: hashOf('/bin/cat') },
      { ...right, hash: '0'.repeat(64) },
      { ...right, peerHash: '0'.repeat(64) },
    ];
    await Promise.all(
      refused.map((facts) => assert.rejects(attempt(facts), /did not connect/)),
    );
  },
);

test('only Node started with the plugin itself may give commands', only, () => {
  const script = path.join(shared, 'plugin.js');
  fs.writeFileSync(script, '');
  const runs = (...args) =>
    spawnSync(path.join(shared, 'arguments'), [script, ...args], {
      encoding: 'utf8',
    }).stdout.trim() === 'true';
  assert.ok(runs(script, '-port', '1'));
  // What Stream Deck 8 adds.
  assert.ok(runs('--no-global-search-paths', '--enable-source-maps', script));
  for (const args of [
    [],
    ['/tmp/other.js', script],
    ['-r', '/tmp/other.js', script],
    ['--require=/tmp/other.js', script],
    ['--import=/tmp/other.js', script],
    ['--experimental-loader=/tmp/other.js', script],
    ['--inspect=127.0.0.1:1', script],
    ['-e', '1', script],
    ['--title', script, '/tmp/other.js'],
    ['--conditions', script, '/tmp/other.js'],
    ['--experimental_loader=/tmp/other.js', script],
    ['--test-reporter=/tmp/other.mjs', '--test', script],
    ['--experimental-config-file=/tmp/other.json', script],
    ['--no-warnings=/tmp/other.js', script],
    ['--', script],
  ])
    assert.ok(!runs(...args), args.join(' '));
});

test(
  'only the Node that Stream Deck brings counts as Node',
  only,
  async (t) => {
    const versions = path.join(
      os.homedir(),
      'Library/Application Support/com.elgato.StreamDeck/NodeJS',
    );
    const nodes = (fs.existsSync(versions) ? fs.readdirSync(versions) : [])
      .map((version) => path.join(versions, version, 'node'))
      .filter((file) => fs.existsSync(file));
    const accepted = async (program, args) => {
      const child = spawn(program, args, { stdio: 'ignore' });
      t.after(() => child.kill());
      await new Promise((resolve) => child.once('spawn', resolve));
      return (
        spawnSync(
          path.join(shared, 'arguments'),
          ['--signed', String(child.pid)],
          { encoding: 'utf8' },
        ).stdout.trim() === 'true'
      );
    };
    assert.equal(await accepted('/bin/sleep', ['30']), false);
    if (!nodes.length) t.diagnostic('Stream Deck is not installed here');
    for (const node of nodes)
      assert.ok(await accepted(node, ['-e', 'setTimeout(() => {}, 30000)']));
  },
);
