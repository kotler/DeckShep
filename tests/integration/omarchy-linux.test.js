const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const net = require('node:net');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { createInterface } = require('node:readline');
const { createHash, randomUUID } = require('node:crypto');
require('../helpers/omarchy-lock');
const { Hyprland } = require('../../src/omarchy/hyprland');
const { WindowController } = require('../../src/app/window-controller');
const { WindowSource } = require('../../src/omarchy/discovery');
const {
  Procfs,
  matchWindow,
  processStat,
  interactiveArgs,
} = require('../../src/omarchy/proc');
const {
  recordHook,
  claudeActivity,
  activityStillCurrent,
  listenerPeers,
} = require('../../src/omarchy/providers');
const {
  readConfig,
  readOwned,
  writeOwned,
  configFile,
} = require('../../src/omarchy/files');
const {
  configure,
  nativeExecutable,
  openDeckProfile,
  updateHooks,
} = require('../../src/omarchy/setup');
const { currentExecutable } = require('../../src/omarchy/executables');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function temp(t, base = os.tmpdir()) {
  const dir = fs.mkdtempSync(path.join(base, 'ds-o-'));
  const env = {
    XDG_RUNTIME_DIR: dir,
    XDG_CONFIG_HOME: path.join(dir, 'config'),
    CODEX_HOME: path.join(dir, 'codex'),
    CLAUDE_CONFIG_DIR: path.join(dir, 'claude'),
  };
  for (const [k, v] of Object.entries(env)) {
    const old = process.env[k];
    process.env[k] = v;
    t.after(() => {
      if (old === undefined) delete process.env[k];
      else process.env[k] = old;
    });
  }
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
async function compositor(t, dir) {
  const instance = 'test_1',
    root = path.join(dir, 'hypr', instance);
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  let active = 'ed';
  const windows = [
      {
        stableId: 'ed',
        pid: 600,
        mapped: true,
        hidden: false,
        address: '0xed',
      },
    ],
    writes = [],
    peers = [];
  const events = net.createServer((s) => {
    peers.push(s);
    s.on('error', () => {});
  });
  const io = net.createServer((s) =>
    s.once('data', (buf) => {
      const cmd = buf.toString();
      if (cmd === 'j/clients') return s.end(JSON.stringify(windows));
      if (cmd === 'j/activewindow')
        return s.end(JSON.stringify({ stableId: active }));
      const m =
        /^\/dispatch hl\.dsp\.focus\(\{ window = "stableid:([a-f0-9]+)" \}\)$/.exec(
          cmd,
        );
      if (!m || !windows.some((w) => w.stableId === m[1]))
        return s.end('invalid');
      active = m[1];
      writes.push(active);
      for (const peer of peers) peer.write('activewindowv2>>' + active + '\n');
      s.end('ok');
    }),
  );
  await Promise.all(
    [
      [events, '.socket2.sock'],
      [io, '.socket.sock'],
    ].map(([s, n]) => new Promise((res) => s.listen(path.join(root, n), res))),
  );
  t.after(() => {
    for (const p of peers) p.destroy();
    events.close();
    io.close();
  });
  return { windows, writes, peers, instance };
}
function executableFixture(file, content = '\x7fELFfixture') {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content, { mode: 0o755 });
  return file;
}
test('setup looks past Omarchy account dispatchers without running them', async (t) => {
  const dir = await temp(t);
  const accounts = path.join(dir, '.local/state/omarchy/agent-accounts/bin');
  const bin = path.join(dir, 'bin');
  const previous = process.env.PATH;
  t.after(() => {
    process.env.PATH = previous;
  });
  process.env.PATH = [accounts, bin].join(path.delimiter);
  for (const provider of ['codex', 'claude']) {
    const wrapper = executableFixture(
      path.join(accounts, provider),
      '#!/bin/sh\nexit 1\n',
    );
    const native = executableFixture(path.join(bin, provider));
    assert.equal(nativeExecutable(provider), native);
    assert.throws(
      () => nativeExecutable(provider, wrapper),
      /native executable/,
    );
  }
});
for (const [provider, pkg, suffix] of [
  ['codex', 'openai-codex', 'bin/codex'],
  ['claude', 'claude-code', 'claude'],
]) {
  test(
    provider + ' follows package upgrades from old mise and package paths only',
    async (t) => {
      const home = fs.realpathSync(await temp(t));
      const usr = path.join(home, 'usr');
      const launcher = path.join(usr, 'bin', provider);
      const root = path.join(usr, 'lib', pkg);
      const mise = path.join(home, '.local/share/mise/installs', provider);
      const latest = path.join(mise, 'latest', suffix);
      const versioned = path.join(mise, '1.2.3', suffix);
      const resolve = (file) => currentExecutable(provider, file, usr, home);
      const pointTo = (target) =>
        executableFixture(launcher, '#!/bin/sh\nexec ' + target + ' "$@"\n');
      executableFixture(latest);
      assert.equal(resolve(versioned), latest);
      const first = executableFixture(path.join(root, suffix));
      pointTo(first);
      assert.equal(resolve(launcher), first);
      assert.equal(resolve(latest), latest);
      fs.unlinkSync(latest);
      assert.equal(resolve(latest), first);
      const next = executableFixture(path.join(root, 'v2', suffix));
      pointTo('"' + next + '"');
      assert.equal(resolve(first), next);
      assert.equal(resolve(latest), next);
      const custom = path.join(home, 'custom', provider);
      assert.equal(resolve(custom), custom);
      executableFixture(custom);
      pointTo(custom);
      assert.equal(resolve(latest), latest);
      fs.unlinkSync(next);
      fs.symlinkSync(custom, next);
      pointTo(next);
      assert.equal(resolve(latest), latest);
      fs.unlinkSync(next);
      executableFixture(next, '#!/bin/sh\nexit 1\n');
      assert.equal(resolve(latest), latest);
      fs.unlinkSync(launcher);
      executableFixture(launcher);
      assert.equal(resolve(first), launcher);
    },
  );
}
test('a moved CLI is recognized by both discovery and hooks without rewriting consent', async (t) => {
  const home = await temp(t);
  t.mock.method(os, 'homedir', () => home);
  const mise = path.join(home, '.local/share/mise/installs/claude');
  const saved = path.join(mise, '1.2.3/claude');
  const latest = executableFixture(path.join(mise, 'latest/claude'));
  writeOwned(configFile(), {
    claude: {
      executable: saved,
      epoch: randomUUID(),
      hooks: path.join(home, 'settings.json'),
      command: 'fixture',
    },
  });
  const original = fs.readFileSync(configFile());
  const proc = {
    agents: (config) => {
      assert.equal(config.claude.executable, latest);
      assert.equal(config.codex, undefined);
      return [];
    },
    stat: () => ({ start: '41', parent: 1 }),
    file: () => latest,
  };
  const desk = {
    instance: 'fixture',
    revision: 1,
    read: async () => ({
      instance: 'fixture',
      revision: 1,
      active: null,
      windows: [],
    }),
  };
  await new WindowSource(desk, proc).snapshot();
  const session = randomUUID();
  recordHook(
    'claude',
    Buffer.from(
      JSON.stringify({ session_id: session, hook_event_name: 'Stop' }),
    ),
    25,
    proc,
  );
  const report = path.join(
    home,
    'deckshep-omarchy',
    'claude-' + session + '.json',
  );
  assert.equal(JSON.parse(readOwned(report, true)).completion, 'done');
  assert.deepEqual(fs.readFileSync(configFile()), original);
});
test('a missing provider cannot take the other provider or the desktop offline', async (t) => {
  const dir = await temp(t);
  const root = path.join(dir, 'proc');
  fs.mkdirSync(root);
  const proc = new Procfs(root);
  const setup = {
    executable: path.join(dir, 'removed', 'codex'),
    epoch: randomUUID(),
    hooks: path.join(dir, 'hooks.json'),
    command: 'fixture',
  };
  writeOwned(configFile(), {
    codex: setup,
    claude: { ...setup, executable: process.execPath },
  });
  const desk = {
    instance: 'fixture',
    revision: 1,
    read: async () => ({
      instance: 'fixture',
      revision: 1,
      active: null,
      windows: [],
    }),
  };
  const source = new WindowSource(desk, proc);
  assert.deepEqual((await source.snapshot()).agents, []);
  assert.equal(readConfig().codex.epoch, setup.epoch);
});

test(
  'owned Linux PTYs and private compositor sockets drive a running and newly launched agent through the same emulator PID',
  { skip: process.platform !== 'linux', timeout: 12000 },
  async (t) => {
    const dir = await temp(t),
      wm = await compositor(t, dir),
      bin = path.join(dir, 'bin'),
      procRoot = path.join(dir, 'proc');
    fs.mkdirSync(bin);
    fs.mkdirSync(procRoot);
    const exe = path.join(bin, 'agent');
    fs.copyFileSync('/usr/bin/sleep', exe);
    fs.symlinkSync(fs.realpathSync('/usr/bin/python3'), path.join(bin, 'foot'));
    const setup = {
      executable: exe,
      epoch: randomUUID(),
      hooks: path.join(dir, 'codex', 'hooks.json'),
      command: 'fixture',
    };
    writeOwned(configFile(), {
      codex: setup,
      claude: { ...setup, executable: path.join(bin, 'missing-claude') },
      names: {},
    });
    const helper = spawn(
      '/usr/bin/python3',
      [
        '-u',
        '-c',
        `
import os, pty, sys, signal
children=[]
try:
 for line in sys.stdin:
  if line.strip() == 'end': break
  pid,fd=pty.fork()
  if pid==0:
   os.environ['DECKSHEP_FOOT_TAG']=line.strip()
   os.execv(sys.argv[1],[sys.argv[1],'30'])
  children.append((pid,fd))
  print(pid,flush=True)
finally:
 for pid,fd in children:
  try: os.kill(pid,signal.SIGTERM)
  except ProcessLookupError: pass
  os.waitpid(pid,0)
  os.close(fd)
`,
        exe,
        '--server',
      ],
      { stdio: ['pipe', 'pipe', 'pipe'] },
    );
    const ended = once(helper, 'exit');
    t.after(async () => {
      helper.stdin.end('end\n');
      await ended;
    });
    const lines = createInterface({ input: helper.stdout })[
      Symbol.asyncIterator
    ]();
    const includePid = (pid) =>
      fs.symlinkSync('/proc/' + pid, path.join(procRoot, String(pid)));
    includePid(helper.pid);
    async function add(id) {
      const tag = 'deckshep-' + id.repeat(32);
      helper.stdin.write(tag + '\n');
      const pid = Number((await lines.next()).value);
      includePid(pid);
      for (let n = 0; n < 60; n++) {
        if (fs.readlinkSync('/proc/' + pid + '/exe') === exe) break;
        await sleep(5);
      }
      wm.windows.push({
        stableId: id,
        pid: helper.pid,
        mapped: true,
        hidden: false,
        address: '0x' + id,
        xdgTag: tag,
        title: 'same project',
      });
      return pid;
    }
    await add('a');
    let app;
    const env = {
      XDG_RUNTIME_DIR: dir,
      HYPRLAND_INSTANCE_SIGNATURE: wm.instance,
    };
    const desk = new Hyprland((addr) => app.desktopEvent(addr), env);
    t.after(() => desk.close());
    const source = new WindowSource(desk, new Procfs(procRoot, bin));
    let clock = 0;
    const rendered = new Map();
    app = new WindowController(
      source,
      {
        deliver(frame) {
          if (frame.event === 'setImage')
            rendered.set(
              frame.context,
              Buffer.from(
                frame.payload.image.split(',')[1],
                'base64',
              ).toString(),
            );
        },
      },
      () => clock,
      () => false,
      () => source.theme,
    );
    app.appear('a', 0);
    app.appear('b', 1);
    assert.ok(await app.refresh());
    assert.equal(app.roster.slots.length, 1);
    assert.equal(source.theme, 'quiet');
    assert.match(rendered.get('a'), /id="agent-mark-codex"/);
    assert.doesNotMatch(rendered.get('a'), /id="state-band"/);
    assert.match(rendered.get('a'), />CLI<\/text>/);
    assert.doesNotMatch(rendered.get('a'), />Desktop<\/text>/);
    writeOwned(configFile(), { ...readConfig(), theme: 'band' });
    assert.ok(await app.refresh());
    assert.equal(source.theme, 'band');
    assert.match(rendered.get('a'), /id="state-band"/);
    assert.match(rendered.get('a'), />CLI<\/text>/);
    await add('b');
    assert.ok(await app.refresh());
    assert.equal(app.roster.slots.length, 2);
    for (const id of ['a', 'b']) {
      clock += 400;
      app.keyDown(id);
      await app.keyUp(id);
      assert.equal((await desk.read()).active, id);
    }
    assert.deepEqual(wm.writes, ['a', 'b']);
    const original = readConfig();
    const restarted = new WindowSource(desk, new Procfs(procRoot, bin));
    assert.equal(original.groupByApp, false);
    assert.equal(original.theme, 'band');
    // A validated choice is read on restart, and changing theme cannot change
    // provider consent. Invalid settings never become a new appearance or permit.
    await restarted.snapshot();
    assert.equal(restarted.theme, 'band');
    const saved = readConfig();
    writeOwned(configFile(), { ...saved, theme: 'invalid' });
    await assert.rejects(() => restarted.snapshot());
    assert.equal(restarted.theme, 'band');
    writeOwned(configFile(), saved);
    assert.deepEqual(readConfig(), original);
    // Earlier previews saved a position mode. It is ignored, not an error.
    writeOwned(configFile(), { ...original, positionMode: 'dynamic' });
    assert.deepEqual(readConfig(), original);
    source.toggleGroups(false, () => {});
    assert.equal((await restarted.snapshot()).groupByApp, true);
    assert.throws(() => source.toggleGroups(false, () => {}), /changed/);
    assert.throws(
      () =>
        source.toggleGroups(true, () => {
          throw Error('stale press');
        }),
      /stale press/,
    );
    assert.deepEqual(readConfig(), {
      ...original,
      groupByApp: true,
    });
    const snapshot = await desk.read();
    assert.ok(snapshot.windows.every((w) => !w.title));
    await assert.rejects(
      desk.focus({ instance: wm.instance, stableId: 'bad selector' }, () => {}),
    );
    await assert.rejects(
      desk.focus({ instance: 'another', stableId: 'a' }, () => {}),
    );
  },
);
test(
  'Claude waits require a correlated live hook, foreground CLI registration and live waiting status',
  { skip: process.platform !== 'linux' },
  async (t) => {
    const dir = await temp(t);
    const executable = fs.realpathSync('/usr/bin/true'),
      file = path.join(dir, 'claude', 'settings.json');
    writeOwned(
      file,
      {
        other: true,
        hooks: {
          Stop: [{ hooks: [{ type: 'command', command: 'existing-hook' }] }],
        },
      },
      false,
    );
    configure('claude', true, '/bin/fixture.cjs', executable);
    const cfg = readConfig();
    const session = randomUUID(),
      proc = {
        stat: () => ({ start: '41', parent: 1 }),
        file: () => executable,
      };
    const agent = { pid: 25, start: '41', provider: 'claude', cwd: '/example' };
    const registration = path.join(dir, 'claude', 'sessions', '25.json');
    const state = {
      pid: 25,
      kind: 'interactive',
      entrypoint: 'cli',
      sessionId: session,
      statusUpdatedAt: 1234,
      cwd: agent.cwd,
    };
    const hook = (e, tool) =>
      recordHook(
        'claude',
        Buffer.from(
          JSON.stringify({
            session_id: session,
            hook_event_name: e,
            tool_name: tool,
            tool_use_id:
              e === 'PermissionRequest' ? 'opaque-permission-id' : undefined,
            tool_input: { text: 'private fixture' },
          }),
        ),
        25,
        proc,
      );
    hook('PreToolUse', 'AskUserQuestion');
    writeOwned(registration, { ...state, status: 'waiting' });
    const activity = () => claudeActivity(agent, cfg, proc);
    const first = activity().attentionId;
    assert.ok(first);
    const privateFile = path.join(
      dir,
      'deckshep-omarchy',
      'claude-' + session + '.json',
    );
    const legacy = JSON.parse(readOwned(privateFile, true));
    delete legacy.revision;
    writeOwned(privateFile, legacy);
    assert.deepEqual(activity(), { state: 'question', attentionId: first });
    assert.deepEqual(claudeActivity({ ...agent, start: '42' }, cfg, proc), {
      state: 'unknown',
      attentionId: null,
    });
    writeOwned(registration, { ...state, status: 'busy' });
    assert.deepEqual(activity(), { state: 'working', attentionId: null });
    hook('PermissionRequest', 'Bash');
    writeOwned(registration, { ...state, status: 'waiting' });
    assert.equal(activity().state, 'approval');
    assert.equal(
      JSON.parse(readOwned(privateFile, true)).requestTool,
      createHash('sha256').update('opaque-permission-id').digest('hex'),
    );
    assert.notEqual(activity().attentionId, first);
    hook('PermissionRequest', 'AskUserQuestion');
    assert.equal(activity().state, 'question');
    assert.ok(activity().attentionId);
    hook('PostToolUse', 'Bash');
    assert.deepEqual(activity(), { state: 'unknown', attentionId: null });
    for (const e of ['SessionStart', 'UserPromptSubmit', 'Stop']) {
      hook(e);
      assert.equal(activity().attentionId, null);
    }
    writeOwned(registration, { ...state, status: 'idle' });
    const finished = activity();
    assert.equal(finished.state, 'done');
    assert.ok(finished.attentionId);
    assert.ok(activityStillCurrent(agent, cfg, finished, proc));
    hook('StopFailure');
    const failed = activity();
    assert.equal(failed.state, 'error');
    assert.ok(failed.attentionId);
    assert.notEqual(failed.attentionId, finished.attentionId);
    assert.equal(activityStillCurrent(agent, cfg, finished, proc), false);
    hook('SessionStart');
    assert.deepEqual(activity(), { state: 'ready', attentionId: null });
    assert.doesNotMatch(
      readOwned(privateFile, true).toString(),
      /private fixture|tool_input|example/,
    );
    hook('PermissionRequest', 'Bash');
    hook('Interrupt');
    assert.equal(JSON.parse(readOwned(privateFile, true)).request, null);
    assert.deepEqual(activity(), { state: 'ready', attentionId: null });
    // An earlier setup gains the events when Claude is enabled again.
    const earlier = JSON.parse(readOwned(file));
    delete earlier.hooks.Interrupt;
    delete earlier.hooks.PostToolBatch;
    writeOwned(file, earlier, false);
    configure('claude', true, '/bin/fixture.cjs', executable);
    const { hooks } = JSON.parse(readOwned(file));
    assert.equal(hooks.Interrupt.length, 1);
    assert.equal(hooks.PostToolBatch.length, 1);
    hook('SessionEnd');
    assert.equal(fs.existsSync(privateFile), false);
    configure('claude', true, '/bin/fixture.cjs', executable);
    assert.equal(readConfig().claude.epoch, cfg.claude.epoch);
    configure('claude', false, '/bin/fixture.cjs');
    assert.equal(readConfig().claude, undefined);
    const settings = JSON.parse(readOwned(file));
    assert.deepEqual(settings, {
      other: true,
      hooks: {
        Stop: [{ hooks: [{ type: 'command', command: 'existing-hook' }] }],
      },
    });
  },
);
test('metadata and profile boundaries reject ambiguous, private or malformed data', async (t) => {
  assert.throws(() => processStat('broken'));
  assert.equal(interactiveArgs(['app-server', '--listen', 'unix://']), false);
  assert.equal(
    matchWindow({ terminal: { pid: 3, masters: 2, single: false, tag: '' } }, [
      { pid: 3, mapped: true },
    ]),
    undefined,
  );
  const listener = '/tmp/test listener.sock',
    edges = [
      'u_str ESTAB 0 0 * 123 ' + listener + ' 456',
      'u_str ESTAB 0 0 ' + listener + ' 456 * 123',
      'u_str ESTAB 0 0 * 789 /tmp/other 111',
    ].join('\n');
  assert.deepEqual(
    listenerPeers(edges, listener, new Set(['456'])),
    new Set(['123']),
  );
  assert.throws(() => listenerPeers(edges, listener, new Set()), /changed/);
  const profile = openDeckProfile('elgato_1');
  assert.equal(profile.keys.length, 15);
  assert.equal(profile.keys[8].context, 'elgato_1.Omarchy.Keypad.8.0');
  assert.equal(profile.keys[9].context, 'elgato_1.Omarchy.Keypad.9.0');
  assert.deepEqual(profile.keys.slice(10), Array(5).fill(null));
  assert.throws(() => openDeckProfile('../bad'));
  assert.throws(() =>
    updateHooks({ hooks: { Stop: 'bad' } }, 'codex', [], null),
  );
});

test('Codex accepts only its selected managed copy with the opted-in CLI bytes', async (t) => {
  const { managedCodexImage } = require('../../src/omarchy/codex-image');
  const dir = await temp(t);
  const executable = path.join(dir, 'original'),
    hooks = path.join(dir, 'hooks.json');
  const base = path.join(dir, 'packages/app-server-daemon/current/bin');
  fs.mkdirSync(base, { recursive: true });
  const managed = path.join(base, 'codex'),
    unrelated = path.join(dir, 'other');
  for (const file of [executable, managed, unrelated])
    fs.writeFileSync(file, 'fixture v1');
  const setup = { executable, hooks, epoch: randomUUID() };
  assert.equal(managedCodexImage(managed, setup), true);
  assert.equal(managedCodexImage(managed, setup), true);
  assert.equal(managedCodexImage(unrelated, setup), false);
  fs.writeFileSync(managed, 'fixture v2');
  assert.equal(managedCodexImage(managed, setup), false);
  fs.writeFileSync(executable, 'fixture v2');
  assert.equal(managedCodexImage(managed, setup), true);
});

test('a Codex terminal without the shared daemon reports status from its own hooks', async (t) => {
  const {
    codexActivity,
    activityStillCurrent,
  } = require('../../src/omarchy/providers');
  const dir = await temp(t),
    exe = process.execPath,
    epoch = randomUUID();
  const cfg = {
    codex: {
      epoch,
      executable: exe,
      hooks: path.join(dir, 'codex', 'hooks.json'),
      command: 'fixture',
    },
    names: {},
  };
  writeOwned(configFile(), cfg);
  const procRoot = path.join(dir, 'proc'),
    proc = new Procfs(procRoot);
  for (const pid of [21, 22]) {
    fs.mkdirSync(path.join(procRoot, String(pid)), { recursive: true });
    fs.symlinkSync(exe, path.join(procRoot, String(pid), 'exe'));
  }
  const starts = { 21: '42', 22: '43' };
  proc.stat = (pid) => ({ start: starts[pid], parent: 1 });
  proc.args = () => ['-c', 'check_for_update_on_startup=false'];
  const session = randomUUID();
  const hook = (name, extra = {}, pid = 21, id = session) =>
    recordHook(
      'codex',
      Buffer.from(
        JSON.stringify({ session_id: id, hook_event_name: name, ...extra }),
      ),
      pid,
      proc,
    );
  const agent = (pid) => ({
    provider: 'codex',
    pid,
    start: starts[pid],
    cwd: '/example',
  });
  const activity = (pid = 21, title = '') =>
    codexActivity(agent(pid), { title }, cfg, proc, async () => '');
  const state = async (pid, title) => (await activity(pid, title)).state;
  const bash = (id) => ({ tool_name: 'Bash', tool_use_id: id });

  hook('SessionStart');
  assert.equal(await state(), 'ready');
  hook('UserPromptSubmit');
  assert.equal(await state(), 'working');
  hook('PreToolUse', bash('one'));
  hook('PermissionRequest', bash('one'));
  const waiting = await activity();
  assert.equal(waiting.state, 'approval');
  assert.equal(activityStillCurrent(agent(21), cfg, waiting, proc), true);
  // Another tool finishing in parallel does not answer this request.
  hook('PostToolUse', bash('two'));
  assert.equal(await state(), 'approval');
  hook('PostToolUse', bash('one'));
  assert.equal(await state(), 'working');
  assert.equal(activityStillCurrent(agent(21), cfg, waiting, proc), false);
  hook('PreToolUse', { tool_name: 'request_user_input', tool_use_id: 'ask' });
  assert.equal(await state(), 'question');
  hook('PostToolUse', { tool_name: 'request_user_input', tool_use_id: 'ask' });
  hook('Stop');
  const done = await activity();
  assert.equal(done.state, 'done');
  assert.equal(activityStillCurrent(agent(21), cfg, done, proc), true);
  hook('PostToolUse', bash('late'));
  assert.equal(await state(), 'done');
  hook('UserPromptSubmit');
  hook('Interrupt');
  assert.equal(await state(), 'ready');

  // A second terminal is independent, and a thread title must agree.
  const other = randomUUID();
  assert.equal(await state(22), 'unknown');
  hook('UserPromptSubmit', {}, 22, other);
  assert.equal(await state(22), 'working');
  assert.equal(await state(21), 'ready');
  assert.equal(await state(22, other.slice(0, 29) + '...'), 'working');
  assert.equal(await state(22, session.slice(0, 29) + '...'), 'unknown');

  // A new conversation in the same terminal replaces the old one.
  const next = randomUUID();
  hook('SessionStart', {}, 21, next);
  hook('Stop', {}, 21, next);
  assert.equal(await state(21), 'done');
  assert.equal(await state(22), 'working');
  hook('SessionEnd', {}, 21, next);
  assert.equal(await state(21), 'unknown');

  // A reused process ID or a new hook installation inherits nothing.
  starts[22] = '99';
  assert.equal(await state(22), 'unknown');
  starts[22] = '43';
  cfg.codex.epoch = randomUUID();
  assert.equal(await state(22), 'unknown');
});

test('Codex waiting binds a window thread reference to the connected daemon, current request and live blocking flag', async (t) => {
  const { WebSocketServer } = require('ws'),
    http = require('node:http');
  const { codexActivity } = require('../../src/omarchy/providers');
  // Keep the canonical listener path below the Unix socket limit on macOS.
  const dir = fs.realpathSync(
      await temp(t, process.platform === 'darwin' ? '/tmp' : os.tmpdir()),
    ),
    exe = process.execPath,
    home = path.join(dir, 'codex'),
    parent = path.join(home, 'app-server-control');
  fs.mkdirSync(parent, { mode: 0o700, recursive: true });
  const session = randomUUID(),
    prefix = session.slice(0, 29),
    epoch = randomUUID();
  const cfg = {
    codex: {
      epoch,
      executable: exe,
      hooks: path.join(home, 'hooks.json'),
      command: 'fixture',
    },
    names: {},
  };
  writeOwned(configFile(), cfg);
  const socket = path.join(parent, 'app-server-control.sock');
  const server = http.createServer(),
    ws = new WebSocketServer({ server });
  await new Promise((res) => server.listen(socket, res));
  fs.chmodSync(socket, 0o600);
  t.after(() => {
    ws.close();
    server.close();
  });
  const methods = [];
  const worker = randomUUID();
  let flags = ['waitingOnApproval'],
    threadStatus = 'active',
    ids = [session],
    swap = false,
    loadAnother = false,
    workerSource = 'thread_title',
    origin = { source: 'cli', parentThreadId: null };
  const procRoot = path.join(dir, 'proc'),
    proc = new Procfs(procRoot);
  for (const pid of [21, 31]) {
    const base = path.join(procRoot, String(pid));
    fs.mkdirSync(path.join(base, 'fd'), { recursive: true });
    fs.symlinkSync(exe, path.join(base, 'exe'));
    fs.symlinkSync(
      'socket:[' + (pid === 21 ? '100' : '101') + ']',
      path.join(base, 'fd', '4'),
    );
  }
  fs.symlinkSync('socket:[102]', path.join(procRoot, '31', 'fd', '5'));
  fs.symlinkSync('socket:[103]', path.join(procRoot, '31', 'fd', '6'));
  const readerFds = path.join(procRoot, String(process.pid), 'fd');
  fs.mkdirSync(readerFds, { recursive: true });
  fs.symlinkSync('socket:[104]', path.join(readerFds, '4'));
  fs.mkdirSync(path.join(procRoot, '31', 'net'));
  fs.writeFileSync(
    path.join(procRoot, '31', 'net', 'unix'),
    '0000: 00000002 00000000 00010000 0001 01 102 ' + socket + '\n',
  );
  proc.stat = () => ({ start: '42', parent: 1 });
  proc.args = () => ['app-server', '--listen', 'unix://'];
  const peers = async () => 'u_str ESTAB 0 0 * 100 ' + socket + ' 101';
  const a = { provider: 'codex', pid: 21, start: '42', cwd: '/example' };
  const w = { title: prefix + '...' };
  const hook = (name, tool) =>
    recordHook(
      'codex',
      Buffer.from(
        JSON.stringify({
          session_id: session,
          hook_event_name: name,
          tool_name: tool,
        }),
      ),
      31,
      proc,
    );
  ws.on('connection', (s) =>
    s.on('message', (raw) => {
      const msg = JSON.parse(raw);
      methods.push(msg.method);
      let result;
      if (msg.method === 'initialize') result = { userAgent: 'codex/0.167.0' };
      else if (msg.method === 'initialized') return;
      else if (msg.method === 'thread/loaded/list')
        result = { data: ids, nextCursor: null };
      else if (msg.method === 'thread/read') {
        assert.equal(msg.params.includeTurns, false);
        if (msg.params.threadId === worker) {
          s.send(
            JSON.stringify({
              id: msg.id,
              result: {
                thread: {
                  id: worker,
                  cwd: a.cwd,
                  source: 'vscode',
                  originator: 'codex-tui',
                  threadSource: workerSource,
                  parentThreadId: null,
                  attachedToThreadId: null,
                  status: { type: 'active', activeFlags: [] },
                },
              },
            }),
          );
          return;
        }
        result = {
          thread: {
            id: session,
            cwd: a.cwd,
            ...origin,
            status: { type: threadStatus, activeFlags: flags },
          },
        };
        if (swap) hook('PostToolUse', 'Bash');
        if (loadAnother) ids.push(randomUUID());
      } else assert.fail('unexpected provider call');
      s.send(JSON.stringify({ id: msg.id, result }));
    }),
  );
  hook('PermissionRequest', 'Bash');
  const activity = () => codexActivity(a, w, cfg, proc, peers);
  const waiting = async () => (await activity()).attentionId;
  const approval = await waiting();
  assert.ok(approval);
  assert.deepEqual(await activity(), {
    state: 'approval',
    attentionId: approval,
  });
  const untitled = (readPeers = peers) =>
    codexActivity(a, { title: '' }, cfg, proc, readPeers);
  const staleSession = randomUUID(),
    old = JSON.parse(
      readOwned(
        path.join(dir, 'deckshep-omarchy', 'codex-' + session + '.json'),
        true,
      ),
    );
  writeOwned(
    path.join(dir, 'deckshep-omarchy', 'codex-' + staleSession + '.json'),
    { ...old, session: staleSession, pid: 32 },
  );
  proc.stat = (pid) => {
    if (pid === 32) throw Error('Process unavailable');
    return { start: '42', parent: 1 };
  };
  assert.deepEqual(await untitled(), await activity());
  const secondPeer = (inode) => async () =>
    (await peers()) + '\n' + 'u_str ESTAB 0 0 ' + socket + ' 103 * ' + inode;
  assert.deepEqual(await untitled(secondPeer('104')), await activity());
  assert.deepEqual(await untitled(secondPeer('105')), {
    state: 'unknown',
    attentionId: null,
  });
  assert.deepEqual(
    await codexActivity(a, w, cfg, proc, secondPeer('105')),
    await activity(),
  );
  let reads = 0;
  assert.deepEqual(
    await untitled(() => (++reads === 1 ? peers() : secondPeer('105')())),
    {
      state: 'unknown',
      attentionId: null,
    },
  );
  ids = [session, randomUUID()];
  assert.deepEqual(await untitled(), { state: 'unknown', attentionId: null });
  ids = [session, worker];
  assert.deepEqual(await untitled(), await activity());
  workerSource = 'user';
  assert.deepEqual(await untitled(), { state: 'unknown', attentionId: null });
  ids = [randomUUID()];
  assert.deepEqual(await untitled(), { state: 'unknown', attentionId: null });
  ids = [session];
  loadAnother = true;
  assert.deepEqual(await untitled(), { state: 'unknown', attentionId: null });
  loadAnother = false;
  ids = [session];
  assert.equal(
    activityStillCurrent(
      a,
      cfg,
      { state: 'question', attentionId: approval },
      proc,
    ),
    false,
  );
  flags = [];
  assert.deepEqual(await activity(), { state: 'working', attentionId: null });
  hook('PreToolUse', 'request_user_input');
  flags = ['waitingOnUserInput'];
  assert.notEqual(await waiting(), approval);
  assert.ok(await waiting());
  ids.push(prefix + '1234567');
  assert.equal(await waiting(), null);
  ids = [session];
  swap = true;
  assert.equal(await waiting(), null);
  swap = false;
  assert.equal(await waiting(), null);
  assert.deepEqual(await codexActivity(a, { title: '' }, cfg, proc, peers), {
    state: 'unknown',
    attentionId: null,
  });
  threadStatus = 'idle';
  assert.deepEqual(await activity(), { state: 'ready', attentionId: null });
  hook('Stop');
  const finished = await activity();
  assert.deepEqual(await untitled(), finished);
  assert.equal(finished.state, 'done');
  assert.ok(finished.attentionId);
  assert.ok(activityStillCurrent(a, cfg, finished, proc));
  threadStatus = 'systemError';
  const failed = await activity();
  assert.equal(failed.state, 'error');
  assert.ok(failed.attentionId);
  const record = path.join(
    dir,
    'deckshep-omarchy',
    'codex-' + session + '.json',
  );
  const legacy = JSON.parse(readOwned(record, true));
  delete legacy.revision;
  delete legacy.completion;
  writeOwned(record, legacy);
  assert.deepEqual(await activity(), { state: 'error', attentionId: null });
  hook('UserPromptSubmit');
  assert.equal(activityStillCurrent(a, cfg, finished, proc), false);
  assert.equal(activityStillCurrent(a, cfg, failed, proc), false);
  threadStatus = 'active';
  hook('PermissionRequest', 'Bash');
  await assert.rejects(
    codexActivity(a, w, cfg, proc, async () => ''),
    /unavailable/,
  );
  assert.deepEqual([...new Set(methods)].sort(), [
    'initialize',
    'initialized',
    'thread/loaded/list',
    'thread/read',
  ]);
  flags = ['waitingOnApproval'];
  const appServerTui = {
    source: 'vscode',
    originator: 'codex-tui',
    threadSource: 'user',
    parentThreadId: null,
    attachedToThreadId: null,
  };
  origin = appServerTui;
  assert.ok(
    await waiting(),
    'the app-server reports a user-owned terminal thread',
  );
  for (const wrong of [
    { originator: 'codex_vscode' },
    { originator: undefined },
    { threadSource: 'subAgent' },
    { parentThreadId: randomUUID() },
    { attachedToThreadId: randomUUID() },
  ]) {
    origin = { ...appServerTui, ...wrong };
    assert.equal(await waiting(), null);
  }
  origin = appServerTui;
  const aliasDir = path.join(dir, 'listener');
  fs.mkdirSync(aliasDir, { mode: 0o700 });
  const alias = path.join(aliasDir, 'control.sock');
  fs.symlinkSync(socket, alias);
  proc.args = () => ['app-server', '--listen', 'unix://' + alias];
  assert.ok(
    await waiting(),
    'the advertised alias points to the daemon-owned listener',
  );
  fs.chmodSync(aliasDir, 0o777);
  await assert.rejects(waiting());
  fs.chmodSync(aliasDir, 0o700);
  fs.chmodSync(parent, 0o755);
  await assert.rejects(waiting());
  fs.chmodSync(parent, 0o700);

  const unrelated = path.join(dir, 'unrelated.sock');
  const other = net.createServer();
  await new Promise((resolve) => other.listen(unrelated, resolve));
  t.after(() => other.close());
  fs.chmodSync(unrelated, 0o600);
  let checks = 0;
  await assert.rejects(
    codexActivity(a, w, cfg, proc, async () => {
      if (++checks === 2) {
        fs.unlinkSync(alias);
        fs.symlinkSync(unrelated, alias);
      }
      return peers();
    }),
    /Provider unavailable/,
  );
  assert.equal(
    checks,
    2,
    'recheck the alias after reading native thread state',
  );
});

test(
  'packaged Linux SDK entry registers, renders and disconnects with a private OpenDeck protocol peer',
  { timeout: 120000 },
  async (t) => {
    const { fork } = require('node:child_process'),
      { WebSocketServer } = require('ws');
    const { buildOmarchy } = await import('../../scripts/build-omarchy.mjs');
    const dir = await temp(t),
      wm = await compositor(t, dir),
      bundle = await buildOmarchy(path.join(dir, 'plugins'));
    // Past the time limit this body still runs, but its cleanup already has.
    t.signal.throwIfAborted();
    const manifest = JSON.parse(
      fs.readFileSync(path.join(bundle, 'manifest.json')),
    );
    const uuid = path.basename(bundle),
      device = 'elgato_1';
    const info = {
      application: {
        version: '7.1.0',
        language: 'en',
        platform: 'windows',
        platformVersion: '10.0',
      },
      plugin: { uuid, version: '0.1.0.0' },
      devices: [
        { id: device, name: 'MK.2', size: { rows: 3, columns: 5 }, type: 0 },
      ],
      devicePixelRatio: 1,
    };
    if (process.platform === 'linux') {
      const cli = path.join(bundle, 'bin/deckshep.cjs');
      const run = (...args) =>
        require('node:child_process').execFileSync(
          process.execPath,
          [cli, ...args],
          {
            env: {
              HOME: dir,
              PATH: process.env.PATH,
              XDG_CONFIG_HOME: path.join(dir, 'config'),
              CODEX_HOME: path.join(dir, 'codex'),
            },
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'pipe'],
          },
        );
      const codexDir = path.join(dir, 'codex');
      fs.mkdirSync(codexDir, { recursive: true, mode: 0o700 });
      const preferences = '[tui]\nterminal_title = ["thread-id"]\n';
      const config = path.join(codexDir, 'config.toml');
      fs.writeFileSync(config, preferences);
      assert.equal(run('theme'), 'Quiet mark\n');
      assert.equal(fs.existsSync(configFile()), false);
      for (const args of [
        ['theme', 'signal'],
        ['theme', 'band', 'extra'],
      ])
        assert.throws(() => run(...args));
      assert.equal(fs.existsSync(configFile()), false);
      run('theme', 'band');
      assert.equal(run('theme'), 'Status band\n');
      const themeOnly = readConfig();
      assert.deepEqual(themeOnly, {
        groupByApp: false,
        names: {},
        theme: 'band',
      });
      run('desktop', 'enable', 'codex');
      run('desktop', 'enable', 'claude');
      run('desktop', 'disable', 'codex');
      assert.deepEqual(readConfig().desktopChats, {
        codex: false,
        claude: true,
      });
      assert.throws(() => run('desktop', 'enable', 'other'));
      assert.equal(readConfig().theme, 'band');
      const beforeTheme = readConfig();
      run('theme', 'quiet');
      assert.equal(run('theme'), 'Quiet mark\n');
      assert.deepEqual(readConfig(), { ...beforeTheme, theme: 'quiet' });
      const beforeInvalid = fs.readFileSync(configFile());
      assert.throws(() => run('theme', 'wrong'));
      assert.deepEqual(fs.readFileSync(configFile()), beforeInvalid);
      assert.deepEqual(fs.readdirSync(codexDir), ['config.toml']);
      for (const shell of ['bash', 'zsh', 'fish'])
        assert.equal(run('init', 'codex', shell, process.execPath), '');
      assert.ok(fs.existsSync(path.join(codexDir, 'hooks.json')));
      assert.equal(fs.readFileSync(config, 'utf8'), preferences);
      run('disable', 'codex');
      const profiles = path.join(dir, 'config', 'opendeck', 'profiles', device);
      fs.mkdirSync(profiles, { recursive: true, mode: 0o700 });
      run('profile');
      assert.deepEqual(
        JSON.parse(fs.readFileSync(path.join(profiles, 'Omarchy.json'))),
        openDeckProfile(device),
      );
      const saved = path.join(profiles, 'Omarchy.json');
      const backups = path.join(
        dir,
        'config',
        'deckshep-omarchy',
        'profile-backups',
      );
      // An earlier profile as OpenDeck saves it, with the user's own actions.
      const fresh = openDeckProfile(device);
      const other = { action: { uuid: 'other.action' }, context: 'x' };
      const earlier = structuredClone(fresh);
      earlier.keys[0].context = 'Keypad.0.0';
      earlier.keys[6] = other;
      earlier.keys[9] = null;
      earlier.keys[12] = other;
      earlier.keys[14] = fresh.keys[0];
      earlier.sliders = ['kept'];
      fs.writeFileSync(saved, JSON.stringify(earlier));
      run('profile');
      assert.deepEqual(JSON.parse(fs.readFileSync(saved)), {
        ...fresh,
        keys: fresh.keys.with(12, other),
        sliders: ['kept'],
      });
      const [backup, ...more] = fs.readdirSync(backups);
      assert.deepEqual(more, []);
      assert.deepEqual(
        JSON.parse(fs.readFileSync(path.join(backups, backup))),
        earlier,
      );
      fs.writeFileSync(saved, '{');
      assert.throws(() => run('profile'));
      assert.equal(fs.readFileSync(saved, 'utf8'), '{');
      assert.equal(fs.readdirSync(backups).length, 1);
    }
    const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 });
    t.after(() => wss.close());
    await once(wss, 'listening');
    const connected = once(wss, 'connection');
    const child = fork(
      path.join(bundle, manifest.CodePathLin),
      [
        '-port',
        String(wss.address().port),
        '-pluginUUID',
        uuid,
        '-registerEvent',
        'registerPlugin',
        '-info',
        JSON.stringify(info),
      ],
      {
        cwd: bundle,
        execArgv: [],
        env: {
          PATH: process.env.PATH,
          HOME: dir,
          XDG_RUNTIME_DIR: dir,
          XDG_CONFIG_HOME: path.join(dir, 'config'),
          HYPRLAND_INSTANCE_SIGNATURE: wm.instance,
        },
        stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
      },
    );
    const done = once(child, 'exit');
    t.after(() => child.kill());
    const [socket] = await Promise.race([
      connected,
      done.then(() => {
        throw Error('Linux bundle exited before registration');
      }),
    ]);
    const frames = [];
    socket.on('message', (data) => frames.push(JSON.parse(data)));
    async function until(predicate) {
      for (let i = 0; i < 500; i++) {
        if (predicate()) return;
        await sleep(10);
      }
      throw Error('OpenDeck frame timeout');
    }
    await until(() =>
      frames.some((f) => f.event === 'registerPlugin' && f.uuid === uuid),
    );
    const profile = openDeckProfile(device);
    for (const [index, k] of profile.keys.entries()) {
      if (!k) continue;
      socket.send(
        JSON.stringify({
          event: 'willAppear',
          action: k.action.uuid,
          context: k.context,
          device,
          payload: {
            controller: 'Keypad',
            coordinates: { column: index % 5, row: Math.floor(index / 5) },
            settings: k.settings,
            state: 0,
            isInMultiAction: false,
          },
        }),
      );
    }
    await until(
      () =>
        new Set(
          frames.filter((f) => f.event === 'setImage').map((f) => f.context),
        ).size === 10,
    );
    await until(() =>
      frames.some(
        (f) =>
          f.event === 'setImage' &&
          f.context === profile.keys[0].context &&
          Buffer.from(f.payload.image.split(',')[1], 'base64').includes(
            Buffer.from('No agent'),
          ),
      ),
    );
    socket.close();
    assert.deepEqual(await done, [0, null]);
    assert.deepEqual(wm.writes, []);
  },
);
