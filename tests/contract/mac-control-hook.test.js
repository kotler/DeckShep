const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, execFile } = require('node:child_process');
const { createHash } = require('node:crypto');
const { promisify } = require('node:util');

const run = promisify(execFile);
const root = path.resolve(__dirname, '../..');
const session = '00000000-0000-4000-8000-000000000001';
const event = JSON.stringify({
  session_id: session,
  hook_event_name: 'PermissionRequest',
  tool_input: { command: 'fixture é' },
});
const allow = { hookSpecificOutput: { decision: { behavior: 'allow' } } };
const only = { skip: process.platform !== 'darwin' };
let shared;

/** Compiles both hooks once: the shipped one, and one that trusts a shell. */
before(async () => {
  if (process.platform !== 'darwin') return;
  shared = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'dsc-')));
  const compile = async (name, sources, flags) => {
    const file = path.join(shared, name);
    await run(
      'swiftc',
      [
        '-target',
        (process.arch === 'arm64' ? 'arm64' : 'x86_64') + '-apple-macosx13.0',
        '-module-cache-path',
        path.join(shared, 'cache'),
        ...sources,
        ...flags,
        '-o',
        file,
      ],
      { cwd: root, timeout: 90_000 },
    );
    await run('codesign', ['--force', '--sign', '-', file]);
  };
  const hook = 'native/mac-control-hook.swift';
  await Promise.all([
    compile(
      'shipped',
      [hook, 'native/mac-control-hook-trust.swift'],
      ['-lbsm'],
    ),
    compile(
      'trusting',
      [hook, 'tests/fixtures/mac-control-hook-trust.swift'],
      ['-lbsm'],
    ),
    compile(
      'peer',
      [
        'native/herdr-app-peer.swift',
        'native/herdr-app-session.swift',
        'native/herdr-app-peer-main.swift',
      ],
      ['-lbsm'],
    ),
  ]);
});
after(() => shared && fs.rmSync(shared, { recursive: true, force: true }));

/** A plugin folder with one of the hooks, and its private socket. */
function folder(t, hook = 'trusting') {
  const directory = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), 'dsc-')),
  );
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const bin = path.join(directory, 'bin');
  fs.mkdirSync(bin);
  fs.mkdirSync(path.join(directory, 'controls'), { mode: 0o700 });
  fs.copyFileSync(
    path.join(root, 'tests/fixtures/mac-control-plugin.cjs'),
    path.join(bin, 'plugin.js'),
  );
  fs.copyFileSync(path.join(shared, hook), path.join(bin, 'mac-control-hook'));
  fs.copyFileSync(path.join(shared, 'peer'), path.join(bin, 'herdr-app-peer'));
  return {
    bin,
    plugin: path.join(bin, 'plugin.js'),
    hook: path.join(bin, 'mac-control-hook'),
    socket: path.join(directory, 'controls', 'hook.sock'),
  };
}
/** Starts a stand-in plugin from the shell that the test hook trusts. */
async function plugin(t, at, mode, detail, { shell = true, script } = {}) {
  const args = [
    '--require',
    path.join(root, 'node_modules/tsx/dist/preflight.cjs'),
    '--import',
    require('node:url').pathToFileURL(
      path.join(root, 'node_modules/tsx/dist/loader.mjs'),
    ).href,
    script ?? at.plugin,
    at.socket,
    mode,
    JSON.stringify(detail ?? null),
  ];
  const child = shell
    ? // The last command keeps the shell as the parent.
      spawn(
        '/bin/bash',
        ['-c', '"$@"; true', 'deck', process.execPath, ...args],
        {
          cwd: root,
        },
      )
    : spawn(process.execPath, args, { cwd: root });
  t.after(async () => {
    if (child.exitCode !== null) return;
    const closed = new Promise((resolve) => child.once('close', resolve));
    child.stdin.end();
    await closed;
  });
  let text = '';
  let errors = '';
  let wake = () => {};
  child.stdout.on('data', (data) => {
    text += data;
    wake();
  });
  child.stderr.on('data', (data) => (errors += data));
  child.on('close', () => wake());
  const next = async () => {
    while (!text.includes('\n')) {
      if (child.exitCode !== null) throw Error('Fixture ended: ' + errors);
      await new Promise((resolve) => (wake = resolve));
    }
    const end = text.indexOf('\n');
    const line = JSON.parse(text.slice(0, end));
    text = text.slice(end + 1);
    return line;
  };
  assert.equal(await next(), 'ready');
  return next;
}
async function hook(at, { input = event, args = ['claude', at.socket] } = {}) {
  const child = spawn(at.hook, args, {
    env: {
      PATH: '/usr/bin:/bin',
      CLAUDE_CODE_ENTRYPOINT: 'claude-desktop',
      CLAUDE_CODE_HOST_SESSION_ID: 'local_fixture',
    },
  });
  const started = performance.now();
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (data) => (stdout += data));
  child.stderr.on('data', (data) => (stderr += data));
  child.stdin.on('error', () => {});
  child.stdin.end(input);
  const code = await new Promise((resolve) => child.once('close', resolve));
  return { code, stdout, stderr, ms: performance.now() - started };
}
/** The app decides as usual: nothing printed and no error. */
const silent = ({ code, stdout, stderr }) =>
  assert.deepEqual(
    { code, stdout, stderr },
    { code: 0, stdout: '', stderr: '' },
  );

test(
  'the control hook prints an answer from its own plugin',
  only,
  async (t) => {
    const at = folder(t);
    const next = await plugin(t, at, 'answer', [
      'hold\n',
      `print ${JSON.stringify(allow)}\n`,
    ]);
    const result = await hook(at);
    assert.deepEqual(JSON.parse(result.stdout), allow);
    assert.equal(result.code, 0);
    const { received } = await next();
    const [header, ...rest] = received.split('\n');
    assert.deepEqual(JSON.parse(header), {
      protocol: 1,
      provider: 'claude',
      bytes: Buffer.byteLength(event),
      entry: 'claude-desktop',
      chat: 'local_fixture',
    });
    assert.equal(rest.join('\n'), event + 'printed\n');
  },
);

test('the control hook refuses an answer from anyone else', only, async (t) => {
  const yes = [`print ${JSON.stringify(allow)}\n`];
  const cases = {
    'the shipped hook, answered by a shell': async () => {
      const at = folder(t, 'shipped');
      return [at, await plugin(t, at, 'answer', yes)];
    },
    'the right script, not started by Stream Deck': async () => {
      const at = folder(t);
      return [at, await plugin(t, at, 'answer', yes, { shell: false })];
    },
    'another script, started by Stream Deck': async () => {
      const at = folder(t);
      const script = folder(t).plugin;
      return [at, await plugin(t, at, 'answer', yes, { script })];
    },
  };
  await Promise.all(
    Object.entries(cases).map(async ([name, start]) => {
      const [at, next] = await start();
      const result = await hook(at);
      silent(result);
      const { received } = await next();
      assert(received.endsWith(event), name + ' was told of a printed answer');
    }),
  );
});

test(
  'the control hook lets the app decide whatever goes wrong',
  only,
  async (t) => {
    const answers = {
      none: ['none\n'],
      'held, then none': ['hold\n', 'none\n'],
      unknown: ['allow\n'],
      'not an object': ['print []\n'],
      'broken JSON': ['print {"a":\n'],
      'too long': ['print {"a":"' + 'x'.repeat(70_000) + '"}\n'],
    };
    await Promise.all([
      ...Object.values(answers).map(async (lines) => {
        const at = folder(t);
        await plugin(t, at, 'answer', lines);
        silent(await hook(at));
      }),
      ...['silent', 'drop'].map(async (mode) => {
        const at = folder(t);
        await plugin(t, at, mode);
        const result = await hook(at);
        silent(result);
        assert(result.ms < 3000, `${mode} took ${Math.round(result.ms)} ms`);
      }),
    ]);
    const at = folder(t);
    silent(await hook(at));
    fs.writeFileSync(at.socket, '');
    silent(await hook(at));
    silent(await hook(at, { input: '' }));
    silent(await hook(at, { input: 'x'.repeat(4_000_001) }));
    silent(await hook(at, { args: [] }));
    silent(await hook(at, { args: ['other', at.socket] }));
    silent(await hook(at, { args: ['claude', '/' + 'x'.repeat(200)] }));
  },
);

test('the plugin and the control hook accept each other', only, async (t) => {
  const at = folder(t);
  const hash = (name) =>
    createHash('sha256')
      .update(fs.readFileSync(path.join(at.bin, name)))
      .digest('hex');
  const hashes = {
    peerHash: hash('herdr-app-peer'),
    hookHash: hash('mac-control-hook'),
  };
  const next = await plugin(t, at, 'real', { root, hashes, output: allow });
  const result = await hook(at);
  assert.deepEqual(JSON.parse(result.stdout || 'null'), allow);
  assert.deepEqual(await next(), {
    provider: 'claude',
    name: 'PermissionRequest',
    session,
    chat: 'local_fixture',
    raw: event,
    sender: {
      worker: { pid: 9000001, start: '1' },
      app: { pid: 9000002, start: '1' },
    },
    result: 'printed',
  });
  // An event nobody wants is let go without proving its sender.
  silent(await hook(at, { input: event.replace('PermissionRequest', 'Stop') }));
});

test(
  'the plugin refuses events from anything but its own hook',
  only,
  async (t) => {
    const { nativeSenderCheck } = require('../../src/mac/control-sender');
    const { openControlSocket } = require('../../src/mac/control-socket');
    const { processes } = require('../../src/mac/workers');
    const at = folder(t);
    const hash = (file) =>
      createHash('sha256').update(fs.readFileSync(file)).digest('hex');
    const peerHash = hash(path.join(at.bin, 'herdr-app-peer'));
    const hookHash = hash(at.hook);
    // These tests may themselves run inside a desktop chat, so nothing here
    // depends on the real ancestry.
    const outside = async () => {
      const facts = await processes();
      for (const fact of facts.values())
        if (fact.parent === process.pid) fact.parent = 1;
      return facts;
    };
    const inClaude = async () => {
      const facts = await processes();
      const app = '/Applications/Claude.app/Contents/';
      for (const fact of facts.values())
        if (fact.parent === process.pid) fact.parent = 9000001;
      const add = (pid, parent, command) =>
        facts.set(pid, { pid, parent, start: '1', command });
      add(9000001, 9000002, app + 'Resources/claude');
      add(9000002, 1, app + 'MacOS/Claude');
      return facts;
    };
    async function outcome(options, program = at.hook) {
      const socket = at.socket + Math.random().toString(36).slice(2, 6);
      const requests = [];
      const server = await openControlSocket(socket, {
        wants: () => true,
        check: nativeSenderCheck({
          bin: at.bin,
          peerHash,
          hookHash,
          ...options,
        }),
        request: (request) => {
          requests.push(request);
          void request.answer();
        },
      });
      silent(await hook({ hook: program, socket }));
      await server.close();
      return requests.length;
    }
    const copy = path.join(at.bin, 'copy');
    fs.copyFileSync(at.hook, copy);
    assert.equal(
      await outcome({ list: inClaude }),
      1,
      'the hook, run by the app or its agent',
    );
    assert.equal(await outcome({ list: inClaude }, copy), 0, 'a copy');
    assert.equal(await outcome({ list: outside }), 0, 'not started by Claude');
    assert.equal(
      await outcome({ list: inClaude, hookHash: '0'.repeat(64) }),
      0,
      'other bytes',
    );
    assert.equal(
      await outcome({ list: inClaude, hookHash: undefined }),
      0,
      'no approved build',
    );
  },
);
