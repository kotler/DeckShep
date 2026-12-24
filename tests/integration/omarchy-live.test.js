// The Omarchy live deck, with a made-up plugin and desktop.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const WebSocket = require('ws');
const { AUTHORIZATION, main } = require('../live/omarchy-desktop.cjs');
const { boundary } = require('../live/omarchy-desktop/sandbox.cjs');

const allowed = { ASW_LIVE: '1', ASW_LIVE_AUTHORIZATION: AUTHORIZATION };
/** Draws what it was told to on each key, and logs the events it gets. */
const PLUGIN = `
const { WebSocket } = require(${JSON.stringify(require.resolve('ws'))});
const fs = require('node:fs');
const arg = (name) => process.argv[process.argv.indexOf(name) + 1];
const socket = new WebSocket('ws://127.0.0.1:' + arg('-port'));
const faces = JSON.parse(fs.readFileSync('faces.json', 'utf8'));
const send = (message) => socket.send(JSON.stringify(message));
socket.on('open', () => send({ event: arg('-registerEvent'), uuid: arg('-pluginUUID') }));
socket.on('message', (raw) => {
  const { event, action, context } = JSON.parse(raw);
  fs.appendFileSync('events.log', event + ' ' + context + '\\n');
  if (event !== 'willAppear' || !action.endsWith('.omarchy.key')) return;
  const svg = '<svg>' + (faces[context] ?? '') + '</svg>';
  send({ event: 'setImage', context, payload: { image: 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64') } });
});
socket.on('close', () => process.exit(0));
`;
function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ds-omarchy-live-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const plugin = path.join(dir, 'com.kotl3r.deckshep.omarchy.sdPlugin');
  fs.mkdirSync(path.join(plugin, 'bin'), { recursive: true });
  fs.writeFileSync(path.join(plugin, 'bin/plugin.cjs'), PLUGIN);
  const face = (...lines) => lines.map((l) => `<text>${l}</text>`).join('');
  fs.writeFileSync(
    path.join(plugin, 'faces.json'),
    JSON.stringify({
      0:
        face('Secret &amp; plan', 'Claude', 'Ready') +
        '<g id="selected-agent"/>',
      1: face('Focus unknown'),
      2: face('api', 'Codex', 'Ready'),
      8: face('Group', 'by app'),
    }),
  );
  const said = [];
  const front = { id: 'a', name: 'Foot' };
  const stop = new AbortController();
  const options = {
    env: allowed,
    say: (line) => said.push(line),
    signal: stop.signal,
    ports: {
      plugin,
      env: { PATH: process.env.PATH },
      front: async () => ({ ...front }),
    },
  };
  const events = () => {
    try {
      return fs
        .readFileSync(path.join(plugin, 'events.log'), 'utf8')
        .trim()
        .split('\n');
    } catch {
      return [];
    }
  };
  return { plugin, said, front, stop, options, events };
}
async function until(check) {
  const end = Date.now() + 5000;
  for (;;) {
    const found = check();
    if (found) return found;
    assert.ok(Date.now() < end, 'timed out');
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}
async function start(t) {
  const f = fixture(t);
  const ended = main(['browser'], f.options);
  t.after(async () => {
    f.stop.abort();
    await ended;
  });
  const origin = await until(
    () => /http:\/\/127\.0\.0\.1:\d+/.exec(f.said.join('\n'))?.[0],
  );
  const connect = async (from = origin) => {
    const socket = new WebSocket(origin.replace('http', 'ws') + '/control', {
      origin: from,
    });
    const replies = new Map();
    let sequence = 0;
    const page = { socket };
    socket.on('message', (raw) => {
      const message = JSON.parse(raw);
      page.state = message.state;
      replies.get(message.id)?.(message);
    });
    page.send = (method, key) =>
      new Promise((resolve) => {
        replies.set(++sequence, resolve);
        socket.send(JSON.stringify({ id: sequence, method, key }));
      });
    await new Promise((resolve, reject) => {
      socket.once('open', resolve);
      socket.once('error', reject);
    });
    await until(() => page.state?.keys[8].lines.length);
    return page;
  };
  return { ...f, ended, origin, connect };
}

test('the live deck needs current authorization, never runs in CI, and is not a default test', async () => {
  const run = async (args, env) => {
    const said = [];
    const plugin = '/nowhere';
    const code = await main(args, {
      env,
      say: (line) => said.push(line),
      ports: { plugin },
    });
    return [code, said.join('\n')];
  };
  const [code, said] = await run(['browser'], {});
  assert.equal(code, 1);
  assert.match(said, /ASW_LIVE=1/);
  assert.match(
    (await run(['browser'], { ...allowed, CI: '1' }))[1],
    /never run in CI/,
  );
  assert.match(
    (
      await run(['browser'], {
        ...allowed,
        ASW_LIVE_AUTHORIZATION: 'test-owned-only',
      })
    )[1],
    /ASW_LIVE=1/,
  );
  for (const args of [
    [],
    ['other'],
    ['browser', 'apps'],
    ['sandbox', 'other'],
    ['sandbox', 'apps', 'x'],
  ])
    assert.match((await run(args, allowed))[1], /^Use sandbox/);
  const file = 'tests/live/omarchy-desktop.cjs';
  const child = spawnSync(
    process.execPath,
    ['--import', 'tsx', file, 'browser'],
    {
      encoding: 'utf8',
      env: { PATH: process.env.PATH },
    },
  );
  assert.equal(child.status, 1);
  assert.doesNotMatch(file, /\.test\./);
});
test('a page press reaches the plugin, and is checked against the window in front', async (t) => {
  const deck = await start(t);
  const page = await deck.connect();
  const [first] = page.state.keys;
  assert.deepEqual(first.lines, ['Secret & plan', 'Claude', 'Ready']);
  assert.equal(first.dot, true);
  assert.deepEqual(page.state.keys[12], {
    image: '',
    lines: [],
    dot: false,
    busy: false,
  });

  assert.equal((await page.send('down', 0)).error, undefined);
  await until(() => deck.events().includes('keyDown 0'));
  assert.ok(!deck.events().includes('keyUp 0'));
  const up = page.send('up', 0);
  await until(() => deck.events().includes('keyUp 0'));
  Object.assign(deck.front, { id: 'b', name: 'Claude app' });
  const { state } = await up;
  assert.equal(state.presses[0].opened, 'Claude app');
  const missed = await page.send('press', 1);
  assert.equal(missed.state.presses[1].opened, null);
  await page.send('press', 2);
  await page.send('press', 0);

  deck.stop.abort();
  assert.equal(await deck.ended, 1);
  const said = deck.said.join('\n');
  assert.match(said, /pass +Row 1, key 1: .*Claude app in front/);
  assert.match(said, /\? +Row 1, key 2: .*same window/);
  assert.match(said, /\? +Row 1, key 3: .*same window/);
  // Its window was in front already.
  assert.match(said, /pass +Row 1, key 1: .*same window/);
  assert.doesNotMatch(said, /Secret|plan/);
});
test('the page cannot save a setting, and another website cannot reach it', async (t) => {
  const deck = await start(t);
  const page = await deck.connect();
  assert.match((await page.send('press', 8)).error, /saved setting/);
  assert.match((await page.send('press', 15)).error, /no such key/);
  assert.match((await page.send('up', 1)).error, /not down/);
  assert.match((await page.send('open', 1)).error, /no such command/);
  await assert.rejects(deck.connect('http://example.com'));
  assert.ok(!deck.events().some((event) => /^key/.test(event)));
});
test('a page that closes with a key down does not press it', async (t) => {
  const deck = await start(t);
  const page = await deck.connect();
  await page.send('down', 0);
  await until(() => deck.events().includes('keyDown 0'));
  const other = await deck.connect();
  assert.match((await other.send('press', 1)).error, /Another key is down/);
  page.socket.terminate();
  await until(() => deck.events().includes('willDisappear 0'));
  assert.ok(!deck.events().includes('keyUp 0'));
  assert.equal((await other.send('press', 1)).error, undefined);
});
test('the live deck ends when the plugin stops, and says so when it cannot start', async (t) => {
  const f = fixture(t);
  const file = path.join(f.plugin, 'bin/plugin.cjs');
  fs.appendFileSync(file, '\nsetTimeout(() => process.exit(0), 300);\n');
  await main(['browser'], f.options);
  assert.match(f.said.join('\n'), /The plugin stopped/);
  f.said.length = 0;
  fs.writeFileSync(file, 'process.exit(1);\n');
  assert.equal(await main(['browser'], f.options), 1);
  assert.deepEqual(f.said, ['Stopped by an unexpected error.']);
});
test('the sandbox shares nothing of the session it runs in', () => {
  const args = boundary({
    render: '/dev/dri/renderD128',
    plugin: '/a/plugin',
    tools: '/a/tools',
    out: '/a/out',
    part: 'apps',
  });
  for (const flag of [
    '--unshare-pid',
    '--unshare-net',
    '--unshare-ipc',
    '--clearenv',
    '--new-session',
    '--die-with-parent',
  ])
    assert.ok(args.includes(flag), flag);
  const mounts = (kind) =>
    args.flatMap((arg, i) => (arg === kind ? [args[i + 1]] : []));
  assert.deepEqual(mounts('--bind'), ['/a/out']);
  assert.deepEqual(mounts('--dev-bind'), ['/dev/dri/renderD128']);
  for (const dir of ['/home', '/run', '/tmp'])
    assert.ok(mounts('--tmpfs').includes(dir), dir);
  const home = os.userInfo().homedir;
  for (const source of mounts('--ro-bind')) {
    assert.notEqual(source, home);
    assert.ok(!source.startsWith('/run'), source);
    assert.ok(!home.startsWith(source + '/'), source);
  }
  const names = args.flatMap((arg, i) =>
    arg === '--setenv' ? [args[i + 1]] : [],
  );
  assert.deepEqual(names.sort(), [
    'HOME',
    'LANG',
    'PATH',
    'SANDBOX_PART',
    'XDG_CONFIG_HOME',
    'XDG_RUNTIME_DIR',
  ]);
});
