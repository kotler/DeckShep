const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFileSync, spawn } = require('node:child_process');
const { once } = require('node:events');
const { randomUUID } = require('node:crypto');
require('../helpers/omarchy-lock');
const { DesktopApps } = require('../../src/omarchy/desktop-apps');
const { WindowSource } = require('../../src/omarchy/discovery');
const { WindowController } = require('../../src/app/window-controller');
const {
  configFile,
  readConfig,
  writeOwned,
} = require('../../src/omarchy/files');
const { recordHook } = require('../../src/omarchy/providers');
const { Procfs } = require('../../src/omarchy/proc');
const { GuardPipeline } = require('../../src/guards/pipeline');
const { parse } = require('../../src/schemas');

const first = 'a0000000-0000-4000-8000-0000000a0001';
const second = 'a0000000-0000-4000-8000-0000000a0002';
const local = 'local_a0000000-0000-4000-8000-0000000a0001';
const other = 'local_a0000000-0000-4000-8000-0000000a0002';

/** A key with nothing to show, like a Rex key without a job. */
const quiet = /^(?!.*(?:<text\b|control-rail))/s;

function fixture(t) {
  const dir = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), 'ds-desktop-')),
  );
  const old = process.env.XDG_CONFIG_HOME;
  const oldRuntime = process.env.XDG_RUNTIME_DIR;
  process.env.XDG_CONFIG_HOME = dir;
  process.env.XDG_RUNTIME_DIR = dir;
  t.after(() => {
    if (oldRuntime === undefined) delete process.env.XDG_RUNTIME_DIR;
    else process.env.XDG_RUNTIME_DIR = oldRuntime;
    if (old === undefined) delete process.env.XDG_CONFIG_HOME;
    else process.env.XDG_CONFIG_HOME = old;
    fs.rmSync(dir, { recursive: true, force: true });
  });
  // Apart from the profiles: macOS does not distinguish Codex from codex.
  const installed = path.join(dir, 'installed');
  fs.mkdirSync(installed);
  const images = {
    codex: path.join(installed, 'codex'),
    claude: path.join(installed, 'claude'),
  };
  for (const [folder, pid] of [
    ['Codex', 11],
    ['Claude', 22],
  ]) {
    const profile = path.join(dir, folder);
    fs.mkdirSync(profile, { mode: 0o700 });
    fs.symlinkSync(
      os.hostname() + '-' + pid,
      path.join(profile, 'SingletonLock'),
    );
  }
  for (const image of Object.values(images)) fs.writeFileSync(image, '');
  const window = (stableId, pid) => ({
    stableId,
    pid,
    mapped: true,
    hidden: false,
    address: '0x' + stableId,
  });
  const windows = [window('ed', 1), window('a', 11), window('b', 22)];
  windows[1].initialClass = 'codex';
  windows[2].initialClass = 'claude';
  const desktop = {
    instance: 'fixture',
    revision: 0,
    generation: 1,
    active: 'ed',
    read: async () => ({
      instance: desktop.instance,
      revision: desktop.revision,
      active: desktop.active,
      windows,
    }),
    focus: async (target, check) => {
      check();
      writes.push(target.stableId);
      desktop.active = target.stableId;
      app.desktopEvent(desktop.active);
    },
  };
  const facts = new Map([
    [11, { image: images.codex, start: '10', args: [] }],
    [22, { image: images.claude, start: '20', args: [] }],
  ]);
  const proc = {
    file: (pid) => facts.get(pid).image,
    stat: (pid) => facts.get(pid),
    args: (pid) => facts.get(pid).args,
    packedArgs: (pid) => facts.get(pid).packed,
    agents: () => [],
  };
  const views = {
    codex: { selected: first, chats: [first, second] },
    claude: { selected: local, chats: [local, other] },
  };
  const writes = [],
    reads = [],
    frames = new Map();
  let time = 0;
  // What each app's own records say, newest chat first.
  const IO = {
    now: 1.8e12,
    read: (provider) => {
      reads.push(provider);
      const view = views[provider];
      if (!view) throw Error('No records');
      const { selected, chats, shownAt, ages = {} } = view;
      return {
        chats: chats.map((id, n) => ({
          id,
          label: 'Chat ' + id.slice(-5),
          folder: 'folder',
          activeAt: IO.now - (ages[id] ?? n + (provider === 'codex' ? 1 : 9)),
        })),
        shown: selected,
        shownAt,
      };
    },
    open: async (image, uri) => {
      writes.push(uri);
      const provider = image === images.codex ? 'codex' : 'claude';
      desktop.active = provider === 'codex' ? 'a' : 'b';
      app.desktopEvent(desktop.active);
      if (!IO.ignore)
        views[provider].selected = uri
          .split(provider === 'codex' ? '/' : '=')
          .at(-1);
    },
  };
  const apps = new DesktopApps(
    proc,
    images,
    {
      codex: { list: async () => IO.read('codex') },
      claude: { list: async () => IO.read('claude') },
    },
    (...args) => IO.open(...args),
    () => IO.now,
  );
  const source = new WindowSource(desktop, proc, apps);
  const app = new WindowController(
    source,
    {
      deliver(frame) {
        if (frame.event === 'setImage')
          frames.set(
            frame.context,
            Buffer.from(frame.payload.image.split(',')[1], 'base64').toString(),
          );
      },
    },
    () => time,
  );
  for (let i = 0; i < 10; i++) app.appear('k' + i, i);
  const enable = (codex = true, claude = true) =>
    writeOwned(configFile(), { desktopChats: { codex, claude } });
  const arm = (i) => {
    time += 400;
    app.keyDown('k' + i);
  };
  const release = (i) => app.keyUp('k' + i);
  const tap = async (i) => {
    arm(i);
    await release(i);
  };
  return {
    app,
    source,
    views,
    enable,
    desktop,
    frames,
    arm,
    release,
    tap,
    reads,
    writes,
    windows,
    advance: (ms) => {
      time += ms;
    },
    facts,
    proc,
    images,
    IO,
    dir,
  };
}

function worker(f, provider) {
  const codex = provider === 'codex',
    pid = codex ? 77 : 88;
  const executable = path.join(f.dir, provider + '-cli');
  fs.writeFileSync(executable, '');
  const image = codex
    ? path.join(path.dirname(f.images.codex), 'resources', 'codex')
    : path.join(
        f.dir,
        'Claude',
        'claude-code',
        '2.1.1',
        'a123456789ab',
        'claude',
      );
  fs.mkdirSync(path.dirname(image), { recursive: true });
  fs.writeFileSync(image, '');
  writeOwned(configFile(), {
    ...readConfig(),
    [provider]: {
      executable,
      hooks: path.join(f.dir, 'hooks.json'),
      command: 'fixture',
      epoch: randomUUID(),
    },
  });
  const fact = {
    image,
    start: '30',
    parent: codex ? 11 : 22,
    args: codex
      ? ['-c', 'fixture=true', 'app-server', '--analytics-default-enabled']
      : [
          '--input-format',
          'stream-json',
          '--output-format',
          'stream-json',
          '--print',
        ],
  };
  f.facts.set(pid, fact);
  const send = (
    event,
    session = first,
    tool,
    hostChat = local,
    toolId,
    fields = {},
  ) => {
    const entry = process.env.CLAUDE_CODE_ENTRYPOINT,
      chat = process.env.CLAUDE_CODE_HOST_SESSION_ID;
    try {
      if (!codex) {
        process.env.CLAUDE_CODE_ENTRYPOINT = 'claude-desktop';
        process.env.CLAUDE_CODE_HOST_SESSION_ID = hostChat;
      }
      recordHook(
        provider,
        Buffer.from(
          JSON.stringify({
            session_id: session,
            hook_event_name: event,
            tool_name: tool,
            tool_use_id: toolId,
            ...fields,
          }),
        ),
        pid,
        f.proc,
        f.images,
      );
    } finally {
      if (entry === undefined) delete process.env.CLAUDE_CODE_ENTRYPOINT;
      else process.env.CLAUDE_CODE_ENTRYPOINT = entry;
      if (chat === undefined) delete process.env.CLAUDE_CODE_HOST_SESSION_ID;
      else process.env.CLAUDE_CODE_HOST_SESSION_ID = chat;
    }
  };
  return { send, fact, pid, executable };
}

for (const [provider, key] of [
  ['codex', 'k0'],
  ['claude', 'k1'],
]) {
  test(`the ${provider} first-row desktop key follows the lifecycle of a local turn`, async (t) => {
    const f = fixture(t);
    const { send, fact } = worker(f, provider);
    const expectFace = async (label, notification) => {
      await f.app.refresh();
      assert.match(f.frames.get(key), new RegExp('>' + label + '</text>'));
      assert.match(
        f.frames.get('k9'),
        notification ? new RegExp('>' + notification + '</text>') : quiet,
      );
    };
    await expectFace('Window', null);
    send('SessionStart');
    await expectFace('Ready', null);
    send('UserPromptSubmit');
    await expectFace('Working', null);
    assert.match(f.frames.get(key), /#145ba0/);
    send('PreToolUse', first, 'Bash');
    send('SessionStart');
    await expectFace('Working', null);
    send('PermissionRequest', first, 'Bash', local, 'call');
    await expectFace('Approve', 'Waiting');
    f.desktop.active = provider === 'codex' ? 'a' : 'b';
    await f.app.refresh();
    f.advance(2100);
    await expectFace('Approve', null);
    send('PostToolUse', first, 'Bash', local, 'call');
    await expectFace('Working', null);
    send('Stop');
    send('PostToolUse', first, 'Bash');
    await expectFace('Done', 'Done');
    f.advance(2100);
    await expectFace('Ready', null);
    send('PreToolUse', first, 'Bash');
    await expectFace('Working', null);
    if (provider === 'codex') {
      send('Interrupt');
      send('PostToolUse', first, 'Bash');
      await expectFace('Ready', null);
    } else {
      send('StopFailure');
      send('PostToolUseFailure', first, 'Bash');
      await expectFace('Error', 'Error');
    }
    send('SessionEnd');
    send('PostToolUse', first, 'Bash');
    // Its hooks work, so without a chat to report the app does nothing.
    await expectFace('Ready', null);
    send('UserPromptSubmit');
    fact.start = '31';
    await expectFace('Ready', null);
    assert.deepEqual(f.reads, []);
  });

  test(`the packaged ${provider} desktop worker survives a missing terminal installation`, async (t) => {
    const f = fixture(t);
    const { send, executable } = worker(f, provider);
    fs.unlinkSync(executable);
    send('UserPromptSubmit');
    await f.app.refresh();
    assert.match(f.frames.get(key), />Working<\/text>/);
    send('Stop');
    await f.app.refresh();
    assert.match(f.frames.get('k9'), />Done<\/text>/);
  });

  test(`another ${provider} chat can be working while Attention holds a finished reply`, async (t) => {
    const f = fixture(t);
    const { send } = worker(f, provider);
    send('Stop');
    send('UserPromptSubmit', second, undefined, other);
    await f.app.refresh();
    assert.match(f.frames.get(key), />Working<\/text>/);
    assert.match(f.frames.get('k9'), />Done<\/text>/);
    await f.tap(9);
    assert.deepEqual(f.writes, [provider === 'codex' ? 'a' : 'b']);
    f.advance(2100);
    await f.app.refresh();
    assert.match(f.frames.get(key), />Working<\/text>/);
    assert.match(f.frames.get('k9'), quiet);
  });

  test(`individual ${provider} chat keys show their own lifecycle independently`, async (t) => {
    const f = fixture(t);
    f.enable();
    const { send } = worker(f, provider);
    send('SessionStart');
    send('UserPromptSubmit', second, undefined, other);
    await f.app.refresh();
    const offset = provider === 'codex' ? 0 : 2;
    assert.match(f.frames.get('k' + offset), />Ready<\/text>/);
    assert.match(f.frames.get('k' + (offset + 1)), />Working<\/text>/);
    assert.match(f.frames.get('k9'), quiet);
    send('Stop', second, undefined, other);
    await f.app.refresh();
    assert.match(f.frames.get('k' + offset), />Ready<\/text>/);
    assert.match(f.frames.get('k' + (offset + 1)), />Done<\/text>/);
    assert.match(f.frames.get('k9'), />Done<\/text>/);
  });

  test(`a ${provider} worker under a Linux Electron utility belongs to the visible main window`, async (t) => {
    const f = fixture(t);
    const { send, fact } = worker(f, provider);
    const main = fact.parent;
    const image = f.images[provider];
    const proc = new Procfs(f.dir);
    const writeTitle = (pid, title) => {
      fs.mkdirSync(path.join(f.dir, String(pid)), { recursive: true });
      fs.writeFileSync(proc.file(pid, 'cmdline'), title);
    };
    const args = f.proc.args;
    f.proc.args = (pid, executable) =>
      pid === main || pid === 33 ? proc.args(pid, executable) : args(pid);
    f.facts.set(33, { image, parent: main, start: '33' });
    fact.parent = 33;
    writeTitle(main, image + ' --ozone-platform=wayland');
    writeTitle(
      33,
      image + ' --type=utility --utility-sub-type=node.mojom.NodeService',
    );
    send('UserPromptSubmit');
    await f.app.refresh();
    assert.match(f.frames.get(key), />Working<\/text>/);
    send('Stop');
    await f.app.refresh();
    assert.match(f.frames.get('k9'), />Done<\/text>/);
    writeTitle(33, image + ' --type=renderer');
    await f.app.refresh();
    assert.match(f.frames.get(key), />Window<\/text>/);
    assert.match(f.frames.get('k9'), quiet);
    writeTitle(33, image + ' --name=contains --type=utility');
    await f.app.refresh();
    assert.match(f.frames.get(key), />Window<\/text>/);
    f.enable();
    writeTitle(main, image + ' --user-data-dir=/tmp/fixture-profile');
    await f.app.refresh();
    assert.ok(!f.reads.includes(provider));
  });
}

test('the Claude app worker reports through its packaged helper with its arguments in the environment', async (t) => {
  const f = fixture(t);
  const { send, fact } = worker(f, 'claude');
  const helper = path.join(
    path.dirname(f.images.claude),
    'resources',
    'disclaimer',
  );
  fs.mkdirSync(path.dirname(helper), { recursive: true });
  fs.writeFileSync(helper, '');
  const wrap = { image: helper, start: '25', parent: 22, args: ['--pgroup'] };
  f.facts.set(44, wrap);
  fact.packed = fact.args;
  fact.args = ['--args-from-env'];
  fact.parent = 44;
  const status = async (event, label) => {
    send(event);
    await f.app.refresh();
    assert.match(f.frames.get('k1'), new RegExp('>' + label + '</text>'));
  };
  await status('UserPromptSubmit', 'Working');
  await status('PermissionRequest', 'Approve');
  await status('Stop', 'Done');
  assert.match(f.frames.get('k9'), />1 agent</);
  const { packed } = fact;
  for (const [change, undo] of [
    [() => (fact.packed = ['--print']), () => (fact.packed = packed)],
    [
      () => (fact.packed = [...packed, '--sdk-url=wss://fixture']),
      () => (fact.packed = packed),
    ],
    [() => (fact.packed = undefined), () => (fact.packed = packed)],
    [() => (wrap.image = f.images.codex), () => (wrap.image = helper)],
    [
      () => {
        f.facts.set(45, { ...wrap, parent: 22 });
        wrap.parent = 45;
      },
      () => (wrap.parent = 22),
    ],
  ]) {
    change();
    await f.app.refresh();
    assert.match(f.frames.get('k1'), />Window</);
    assert.match(f.frames.get('k9'), quiet);
    undo();
    await f.app.refresh();
    assert.match(f.frames.get('k1'), />Done</);
  }
});

/** Claude's own event shape: its permission request names the tool, not the call. */
function claudeTurn(t) {
  const f = fixture(t);
  const { send } = worker(f, 'claude');
  const hook = (event, tool, id) => send(event, first, tool, local, id);
  const face = async (label, notification) => {
    await f.app.refresh();
    assert.match(f.frames.get('k1'), new RegExp('>' + label + '</text>'));
    assert.match(
      f.frames.get('k9'),
      notification ? new RegExp('>' + notification + '</text>') : quiet,
    );
  };
  hook('UserPromptSubmit');
  return { ...f, hook, face };
}

test('a Claude app question stays a question through its permission request until it is answered', async (t) => {
  const { hook, face } = claudeTurn(t);
  hook('PreToolUse', 'AskUserQuestion', 'ask');
  await face('Asking', 'Waiting');
  hook('PermissionRequest', 'AskUserQuestion');
  await face('Asking', 'Waiting');
  hook('PostToolUse', 'AskUserQuestion', 'ask');
  await face('Working', null);
  // A plan is approved, not answered.
  hook('PreToolUse', 'ExitPlanMode', 'plan');
  hook('PermissionRequest', 'ExitPlanMode');
  await face('Approve', 'Waiting');
});

test('an approved Claude app request returns to Working when its own tool finishes', async (t) => {
  const { hook, face } = claudeTurn(t);
  for (const [id, result] of [
    ['one', 'PostToolUse'],
    ['two', 'PostToolUseFailure'],
  ]) {
    hook('PreToolUse', 'Bash', id);
    hook('PermissionRequest', 'Bash');
    await face('Approve', 'Waiting');
    hook(result, 'Bash', id);
    await face('Working', null);
  }
});

test('a parallel Claude app tool cannot clear a request that belongs to another call', async (t) => {
  const { hook, face } = claudeTurn(t);
  hook('PreToolUse', 'Read', 'read');
  hook('PreToolUse', 'Bash', 'bash');
  hook('PermissionRequest', 'Bash');
  hook('PostToolUse', 'Read', 'read');
  await face('Approve', 'Waiting');
  hook('PreToolUse', 'Grep', 'grep');
  hook('PostToolUse', 'Grep', 'grep');
  hook('PostToolUse', 'Bash', 'unknown');
  hook('PostToolUse', 'Bash');
  await face('Approve', 'Waiting');
  hook('PostToolUse', 'Bash', 'bash');
  await face('Working', null);

  // Either call could own the request, so both have to finish.
  hook('PreToolUse', 'Bash', 'left');
  hook('PreToolUse', 'Bash', 'right');
  hook('PermissionRequest', 'Bash');
  hook('PostToolUse', 'Bash', 'right');
  await face('Approve', 'Waiting');
  hook('PostToolUse', 'Bash', 'left');
  await face('Working', null);

  // Two tools waiting for approval at once.
  hook('PreToolUse', 'Edit', 'edit');
  hook('PreToolUse', 'Bash', 'bash');
  hook('PermissionRequest', 'Edit');
  hook('PermissionRequest', 'Bash');
  hook('PostToolUse', 'Bash', 'bash');
  await face('Approve', 'Waiting');
  hook('PostToolUse', 'Edit', 'edit');
  await face('Working', null);
});

test('a Claude app request without a known call keeps showing until the turn ends', async (t) => {
  const { hook, face } = claudeTurn(t);
  hook('PreToolUse', 'Read', 'read');
  hook('PermissionRequest', 'Bash');
  hook('PostToolUse', 'Read', 'read');
  hook('PostToolUse', 'Bash', 'bash');
  await face('Approve', 'Waiting');
  hook('Stop');
  await face('Done', 'Done');

  // More calls than a record can hold must not lose the request or the file.
  hook('UserPromptSubmit');
  for (let i = 0; i < 40; i++) hook('PreToolUse', 'Read', 'read' + i);
  hook('PreToolUse', 'Bash', 'late');
  hook('PermissionRequest', 'Bash');
  for (let i = 0; i < 40; i++) hook('PostToolUse', 'Read', 'read' + i);
  await face('Approve', 'Waiting');
  hook('Stop');
  await face('Done', 'Done');
});

test('a denied Claude app request stops showing when the interrupt ends its turn', async (t) => {
  const { hook, face } = claudeTurn(t);
  hook('PreToolUse', 'Bash', 'denied');
  hook('PermissionRequest', 'Bash');
  await face('Approve', 'Waiting');
  hook('Interrupt');
  await face('Ready', null);
  hook('PostToolUse', 'Bash', 'denied');
  await face('Ready', null);
  // The denied call never finishes and must not hold the next turn's request.
  hook('UserPromptSubmit');
  hook('PreToolUse', 'Bash', 'next');
  hook('PermissionRequest', 'Bash');
  await face('Approve', 'Waiting');
  hook('PostToolUse', 'Bash', 'next');
  await face('Working', null);
});

test('a finished Claude app tool batch clears a request held by a call that never reported', async (t) => {
  const { hook, face } = claudeTurn(t);
  // A blocked or refused call sends no result of its own.
  hook('PreToolUse', 'Bash', 'blocked');
  hook('PreToolUse', 'Bash', 'next');
  hook('PermissionRequest', 'Bash');
  hook('PostToolUse', 'Bash', 'next');
  await face('Approve', 'Waiting');
  hook('PostToolBatch');
  await face('Working', null);

  // The user refuses, and Claude continues the same turn.
  hook('PreToolUse', 'Bash', 'refused');
  hook('PermissionRequest', 'Bash');
  await face('Approve', 'Waiting');
  hook('PostToolBatch');
  await face('Working', null);
  hook('PreToolUse', 'Bash', 'later');
  hook('PermissionRequest', 'Bash');
  await face('Approve', 'Waiting');
  hook('PostToolUse', 'Bash', 'later');
  await face('Working', null);

  // A late batch cannot reopen a finished or interrupted turn.
  hook('Stop');
  hook('PostToolBatch');
  await face('Done', 'Done');
  hook('UserPromptSubmit');
  hook('Interrupt');
  hook('PostToolBatch');
  await face('Ready', null);
});

test('answering one Claude app request shows the other kind that is still waiting', async (t) => {
  const f = claudeTurn(t);
  const { hook, face } = f;
  hook('PreToolUse', 'Bash', 'bash');
  hook('PermissionRequest', 'Bash');
  hook('PreToolUse', 'AskUserQuestion', 'ask');
  hook('PermissionRequest', 'AskUserQuestion');
  // Looking at the question does not acknowledge the approval behind it.
  f.desktop.active = 'b';
  await face('Asking', 'Waiting');
  f.advance(2100);
  await face('Asking', null);
  f.desktop.active = 'ed';
  hook('PostToolUse', 'AskUserQuestion', 'ask');
  await face('Approve', 'Waiting');
  hook('PostToolUse', 'Bash', 'bash');
  await face('Working', null);

  hook('PreToolUse', 'AskUserQuestion', 'ask');
  hook('PreToolUse', 'Bash', 'bash');
  hook('PermissionRequest', 'Bash');
  await face('Approve', 'Waiting');
  hook('PostToolUse', 'Bash', 'bash');
  await face('Asking', 'Waiting');
  hook('PostToolUse', 'AskUserQuestion', 'ask');
  await face('Working', null);
});

test('an unreadable Claude app record is replaced by the next prompt', async (t) => {
  const f = claudeTurn(t);
  const root = path.join(f.dir, 'deckshep-omarchy');
  const folder = fs
    .readdirSync(root)
    .find((name) => name.startsWith('desktop-claude-'));
  const file = fs
    .readdirSync(path.join(root, folder))
    .find((name) => name.endsWith('.json'));
  fs.writeFileSync(path.join(root, folder, file), '{', { mode: 0o600 });
  await f.face('Window', null);
  f.hook('UserPromptSubmit');
  await f.face('Working', null);
});

test('a waiting Claude app request keeps one identity and stores no tool names', async (t) => {
  const f = claudeTurn(t);
  const stored = () => {
    const root = path.join(f.dir, 'deckshep-omarchy');
    const folder = fs
      .readdirSync(root)
      .find((name) => name.startsWith('desktop-claude-'));
    const file = fs
      .readdirSync(path.join(root, folder))
      .find((name) => name.endsWith('.json'));
    return fs.readFileSync(path.join(root, folder, file), 'utf8');
  };
  f.hook('PreToolUse', 'mcp__private__lookup', 'call-one');
  f.hook('PermissionRequest', 'mcp__private__lookup');
  const { request } = JSON.parse(stored());
  assert.ok(request);
  f.hook('PreToolUse', 'Read', 'call-two');
  f.hook('PostToolUse', 'Read', 'call-two');
  assert.equal(JSON.parse(stored()).request, request);
  assert.equal(JSON.parse(stored()).revision, request);
  assert.doesNotMatch(stored(), /private|lookup|Read|call-/);
});

test('packed worker arguments come from one variable and must be a list of strings', (t) => {
  const f = fixture(t),
    proc = new Procfs(f.dir);
  const file = proc.file(55, 'environ');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const write = (value) =>
    fs.writeFileSync(
      file,
      ['PRIVATE=secret', 'CLAUDE_CODE_ARGS_FROM_ENV=' + value, ''].join('\0'),
    );
  write('["--output-format","stream-json"]');
  assert.deepEqual(proc.packedArgs(55), ['--output-format', 'stream-json']);
  for (const bad of ['', '{}', '[1]', '["--output']) {
    write(bad);
    assert.throws(() => proc.packedArgs(55));
  }
});

test('a finished Codex desktop reply lights the Stream Deck Attention key', async (t) => {
  const f = fixture(t),
    codex = worker(f, 'codex');
  codex.send('Stop');
  await f.app.refresh();
  assert.match(f.frames.get('k9'), />Done<\/text>/);
  assert.match(f.frames.get('k9'), />1 agent</);
  assert.match(f.frames.get('k0'), /Codex app/);
  assert.match(f.frames.get('k0'), />Done<\/text>/);
  await f.tap(9);
  assert.deepEqual(f.writes, ['a']);
  f.advance(2001);
  await f.app.refresh();
  f.desktop.active = 'ed';
  await f.app.refresh();
  assert.match(f.frames.get('k9'), quiet);
  codex.send('Stop', second);
  await f.app.refresh();
  assert.match(f.frames.get('k9'), />Done<\/text>/);
  assert.deepEqual(f.reads, []);
});

test(
  'a test-owned Linux stdio worker and its parent window bind through real procfs',
  {
    skip: process.platform !== 'linux' || !fs.existsSync('/usr/bin/python3'),
    timeout: 5000,
  },
  async (t) => {
    const f = fixture(t);
    fs.writeFileSync(
      path.join(f.dir, 'app-server'),
      'import os,sys\nprint(os.getpid(),flush=True)\nsys.stdin.buffer.read()\n',
    );
    const parent = spawn(
      process.execPath,
      [
        '-e',
        "const c = require('node:child_process').spawn('/usr/bin/python3',['app-server'],{stdio:'inherit'}); c.on('exit',code=>process.exitCode=code);",
      ],
      { cwd: f.dir, stdio: ['pipe', 'pipe', 'ignore'] },
    );
    const ended = once(parent, 'exit');
    t.after(async () => {
      parent.stdin.end();
      await ended;
    });
    const [data] = await Promise.race([
      once(parent.stdout, 'data'),
      ended.then(() => {
        throw Error('Fixture worker exited before reporting its PID');
      }),
    ]);
    const pid = Number(data.toString().trim());
    const proc = new Procfs(),
      images = { ...f.images, codex: process.execPath };
    assert.equal(proc.stat(pid).parent, parent.pid);
    writeOwned(configFile(), {
      codex: {
        executable: '/usr/bin/python3',
        hooks: path.join(f.dir, 'hooks.json'),
        command: 'fixture',
        epoch: randomUUID(),
      },
    });
    f.windows[1].pid = parent.pid;
    const source = new WindowSource(
      f.desktop,
      { agents: () => [] },
      new DesktopApps(proc, images),
    );
    recordHook(
      'codex',
      Buffer.from(
        JSON.stringify({ session_id: first, hook_event_name: 'Stop' }),
      ),
      pid,
      proc,
      images,
    );
    const snapshot = await source.snapshot();
    assert.equal(snapshot.agents.find((a) => a.id === 'a').state, 'done');
    parent.stdin.end();
    await ended;
    const after = await source.snapshot();
    assert.equal(
      after.agents.some((a) => a.attentionId),
      false,
    );
  },
);

test('desktop requests outrank failures and background completions, and a resolved request cannot spend a held press', async (t) => {
  const f = fixture(t),
    codex = worker(f, 'codex'),
    claude = worker(f, 'claude');
  codex.send('Stop');
  claude.send('StopFailure');
  await f.app.refresh();
  assert.match(f.frames.get('k9'), />Error<\/text>/);
  codex.send('PreToolUse', first, 'Bash', undefined, 'call');
  codex.send('PermissionRequest', first, 'Bash');
  await f.app.refresh();
  assert.match(f.frames.get('k9'), />Waiting<\/text>/);
  f.arm(9);
  codex.send('PostToolUse', first, 'Bash', undefined, 'call');
  await f.release(9);
  assert.deepEqual(f.writes, []);
  await f.app.refresh();
  await f.tap(9);
  assert.deepEqual(f.writes, ['b']);
  claude.send('SessionEnd');
  codex.send('PreToolUse', second, 'request_user_input');
  await f.app.refresh();
  await f.tap(9);
  assert.deepEqual(f.writes, ['b', 'a']);
});

test('a desktop request that Codex reviews itself lights nothing', async (t) => {
  const f = fixture(t),
    { send } = worker(f, 'codex');
  const transcript_path = path.join(f.dir, 'rollout.jsonl');
  const ask = async (approvals_reviewer) => {
    const payload = { turn_id: 'turn', approvals_reviewer };
    fs.writeFileSync(
      transcript_path,
      JSON.stringify({ type: 'turn_context', payload }) + '\n',
    );
    send('UserPromptSubmit');
    send('PermissionRequest', first, 'Bash', undefined, undefined, {
      turn_id: 'turn',
      transcript_path,
    });
    await f.app.refresh();
    return f.frames.get('k9');
  };
  assert.match(await ask('auto_review'), quiet);
  assert.match(await ask('user'), />Waiting<\/text>/);
});

test('posting an asynchronous desktop question and continuing other work keeps its notification on the deck', async (t) => {
  const f = fixture(t),
    { send } = worker(f, 'codex');
  send(
    'PreToolUse',
    first,
    'request_user_input_async',
    undefined,
    'question-call',
  );
  send(
    'PostToolUse',
    first,
    'request_user_input_async',
    undefined,
    'question-call',
  );
  send('PreToolUse', first, 'Bash');
  send('PostToolUse', first, 'Bash');
  await f.app.refresh();
  assert.match(f.frames.get('k9'), />Waiting<\/text>/);
  send('UserPromptSubmit');
  await f.app.refresh();
  assert.match(f.frames.get('k9'), quiet);
  send('PermissionRequest', first, 'Bash', undefined, 'permission-one');
  send('PostToolUse', first, 'Bash', undefined, 'permission-two');
  await f.app.refresh();
  assert.match(f.frames.get('k9'), />Waiting<\/text>/);
  send('PostToolUse', first, 'Bash', undefined, 'permission-one');
  await f.app.refresh();
  assert.match(f.frames.get('k9'), quiet);
});

for (const provider of ['codex', 'claude']) {
  test(
    provider +
      ' routes an alert to the exact background chat, including when its app is already in front',
    async (t) => {
      const f = fixture(t);
      f.enable();
      const { send } = worker(f, provider);
      f.desktop.active = provider === 'codex' ? 'a' : 'b';
      send('PermissionRequest', second, undefined, other);
      await f.app.refresh();
      assert.match(f.frames.get('k9'), />Waiting<\/text>/);
      await f.tap(9);
      assert.deepEqual(f.writes, [
        provider === 'codex'
          ? 'codex://threads/' + second
          : 'claude://code/continue?session=' + other,
      ]);
      assert.match(f.frames.get('k9'), />Waiting<\/text>/);
      assert.match(f.frames.get('k9'), />In focus<\/text>/);
      await f.tap(9);
      assert.equal(f.writes.length, 1);
      f.advance(2100);
      await f.app.refresh();
      assert.match(f.frames.get('k9'), quiet);
    },
  );
}

test('a pending app press rechecks the exact hook at the compositor write, and ambiguous windows or a new owner refuse activity', async (t) => {
  const f = fixture(t),
    { send, fact } = worker(f, 'codex');
  send('PermissionRequest');
  await f.app.refresh();
  const focus = f.desktop.focus;
  f.desktop.focus = (target, check) => {
    send('Interrupt');
    return focus(target, check);
  };
  await f.tap(9);
  assert.deepEqual(f.writes, []);
  f.advance(1300);
  send('Stop');
  f.windows.push({
    ...f.windows[1],
    stableId: 'e',
    address: '0xe',
    hidden: true,
  });
  await f.app.refresh();
  assert.match(f.frames.get('k9'), quiet);
  f.windows.pop();
  send('PermissionRequest');
  fact.start = '31';
  await f.app.refresh();
  assert.match(f.frames.get('k9'), quiet);
  send('Stop');
  fact.args.push('--listen=unix:///fixture');
  await f.app.refresh();
  assert.match(f.frames.get('k9'), quiet);
  fact.args.pop();
  f.facts.get(11).start = '99';
  await f.app.refresh();
  assert.match(f.frames.get('k9'), quiet);
});

test('unrelated terminal events cannot create or erase a desktop alert for the same UUID', async (t) => {
  const f = fixture(t),
    { send, fact, executable } = worker(f, 'codex');
  const image = fact.image;
  fact.image = executable;
  fact.parent = 1;
  send('Stop');
  await f.app.refresh();
  assert.match(f.frames.get('k9'), quiet);
  fact.image = image;
  fact.parent = 11;
  send('PermissionRequest');
  f.facts.set(99, { image: executable, start: '44', parent: 1, args: [] });
  recordHook(
    'codex',
    Buffer.from(
      JSON.stringify({ session_id: first, hook_event_name: 'SessionEnd' }),
    ),
    99,
    f.proc,
    f.images,
  );
  await f.app.refresh();
  assert.match(f.frames.get('k9'), />Waiting<\/text>/);
  writeOwned(configFile(), {
    ...readConfig(),
    codex: { ...readConfig().codex, epoch: randomUUID() },
  });
  await f.app.refresh();
  assert.match(f.frames.get('k9'), quiet);
});

test('a desktop request outside the visible chat list raises the application without assigning the request to a different chat', async (t) => {
  const f = fixture(t);
  f.enable();
  const { send } = worker(f, 'claude');
  send('PermissionRequest', second, undefined, 'local_outside');
  await f.app.refresh();
  assert.equal(f.app.roster.slots.length, 4);
  assert.match(f.frames.get('k9'), />Waiting<\/text>/);
  assert.match(f.frames.get('k6'), quiet);
  assert.ok(f.app.roster.slots.every((s) => !s.agent.attentionId));
  await f.tap(9);
  assert.deepEqual(f.writes, ['b']);
  f.advance(2100);
  await f.app.refresh();
  f.desktop.active = 'ed';
  await f.app.refresh();
  assert.match(f.frames.get('k9'), quiet);
});

test('desktop windows work with no provider setup, and chat consent is independent for each app', async (t) => {
  const f = fixture(t);
  await f.app.refresh();
  assert.deepEqual(f.reads, []);
  assert.deepEqual(
    f.app.roster.slots.map((s) => s.id),
    ['a', 'b'],
  );
  assert.match(f.frames.get('k0'), /Codex app/);
  assert.match(f.frames.get('k1'), /Claude app/);
  await f.tap(0);
  await f.tap(1);
  assert.deepEqual(f.writes, ['a', 'b']);
  f.enable(true, false);
  await f.app.refresh();
  assert.deepEqual(f.reads, ['codex']);
  assert.deepEqual(
    f.app.roster.slots.map((s) => s.id),
    ['a/' + first, 'b', 'a/' + second],
  );
  assert.equal(f.app.roster.hasGaps, false);
  assert.match(f.frames.get('k9'), quiet);
  f.facts.get(22).args = ['--type=renderer'];
  await f.app.refresh();
  assert.ok(f.app.roster.slots[1].gap);
});

for (const provider of ['codex', 'claude']) {
  test(
    provider +
      ' conversations share one window, verify exact selection, and Next moves between them',
    async (t) => {
      const f = fixture(t);
      const codex = provider === 'codex';
      const w = codex ? 'a' : 'b';
      const x = codex ? first : local,
        y = codex ? second : other;
      const route = (id) =>
        codex
          ? 'codex://threads/' + id
          : 'claude://code/continue?session=' + id;
      f.enable();
      await f.app.refresh();
      const at = codex ? 0 : 2;
      await f.tap(at + 1);
      assert.deepEqual(f.writes, [route(y)]);
      assert.equal(f.app.roster.snapshot.active, w + '/' + y);
      assert.match(f.frames.get('k' + (at + 1)), /id="selected-agent"/);
      f.views[provider].selected = x;
      await f.app.refresh();
      assert.match(f.frames.get('k' + at), /id="selected-agent"/);
      await f.tap(5);
      assert.deepEqual(f.writes, [route(y), route(y)]);
      assert.equal(f.app.roster.snapshot.active, w + '/' + y);
    },
  );
}

test('a compositor focus event alone cannot confirm a chat and an uncertain route is sent once', async (t) => {
  const f = fixture(t);
  f.enable();
  await f.app.refresh();
  f.IO.ignore = true;
  await f.tap(1);
  assert.deepEqual(f.writes, ['codex://threads/' + second]);
  assert.match(f.frames.get('k1'), />unknown</);
});

test('missing, ambiguous, disabled and stale chat bindings cannot dispatch links', async (t) => {
  const f = fixture(t);
  f.enable(true, true);
  await f.app.refresh();
  f.arm(1);
  f.views.codex.chats.pop();
  await f.release(1);
  assert.deepEqual(f.writes, []);
  assert.ok(f.app.roster.slots.find((s) => s.id === 'a/' + second).gap);
  f.views.codex = null;
  await f.app.refresh();
  const slot = f.app.roster.slots.find((s) => s.id === 'a/' + first);
  assert.ok(slot && !slot.agent && !slot.gap);
  assert.ok(f.app.roster.slots.some((s) => s.agent?.id === 'b/' + local));
  f.views.codex = { selected: first, chats: [first, second] };
  await f.app.refresh();
  assert.equal(slot.agent.id, 'a/' + first);
  f.desktop.active = 'a';
  await f.app.refresh();
  f.arm(1);
  f.enable(false, true);
  await f.release(1);
  assert.deepEqual(f.writes, []);
  f.enable();
  f.windows.push({
    ...f.windows[1],
    stableId: 'ac',
    address: '0xac',
    hidden: true,
  });
  await f.app.refresh();
  assert.ok(f.app.roster.slots.some((s) => s.agent?.id === 'a'));
  assert.ok(!f.app.roster.slots.some((s) => s.agent?.id.startsWith('a/')));
  f.windows.pop();
  f.facts.get(11).args = ['--user-data-dir=/tmp/fixture-profile'];
  await f.app.refresh();
  assert.ok(f.app.roster.slots.some((s) => s.agent?.id === 'a'));
});

test('process replacement, link removal and visibility changes before delivery refuse a desktop press', async (t) => {
  const f = fixture(t);
  f.enable();
  await f.app.refresh();
  const initialRead = f.IO.read;
  let reads = 0;
  f.IO.read = (p) => {
    if (p === 'codex' && ++reads === 2) f.facts.get(11).start = '45';
    return initialRead(p);
  };
  await f.tap(1);
  assert.deepEqual(f.writes, []);
  await f.app.refresh();
  reads = 0;
  f.IO.read = (p) => {
    if (p === 'codex' && ++reads === 2) f.views.codex.chats = [first];
    return initialRead(p);
  };
  await f.tap(1);
  assert.deepEqual(f.writes, []);
  f.views.codex.chats = [first, second];
  await f.app.refresh();
  f.arm(1);
  f.app.disappear('k1');
  await f.release(1);
  assert.deepEqual(f.writes, []);
});

test('a matching window class needs the package image, and a chat route needs the target profile owner at dispatch', async (t) => {
  const f = fixture(t);
  const fake = { ...f.windows[1], pid: 22, stableId: 'c', address: '0xc' };
  f.windows.push(fake);
  f.enable();
  await f.app.refresh();
  assert.ok(
    !f.app.roster.slots.some((s) => s.id === 'c' || s.id.startsWith('c/')),
  );
  const read = f.IO.read;
  let reads = 0;
  f.IO.read = (provider) => {
    if (provider === 'codex' && ++reads === 2) {
      const lock = path.join(f.dir, 'Codex', 'SingletonLock');
      fs.unlinkSync(lock);
      fs.symlinkSync(os.hostname() + '-22', lock);
    }
    return read(provider);
  };
  await f.tap(1);
  assert.deepEqual(f.writes, []);
  const [window] = parse(
    'omarchyClients',
    JSON.stringify([
      {
        ...f.windows[1],
        initialClass: 'ChatGPT',
        class: 'ChatGPT',
        title: 'fixture conversation',
      },
    ]),
  );
  assert.equal(window.initialClass, 'codex');
  assert.equal(window.class, 'codex');
  assert.equal(window.title, '');
});

test('chat identity is part of the single-use window permit', () => {
  const target = { instance: 'test', stableId: 'a', conversation: first };
  const current = {
    visible: true,
    scope: 'omarchy',
    visibility: 1,
    generation: 1,
    backendKey: 'omarchy',
    page: 0,
    stamp: '1',
  };
  const context = { ...current, target, action: 'tile', armedAt: 0 };
  const guards = new GuardPipeline(() => current);
  assert.throws(() =>
    guards.issue(context, { ...target, conversation: second }, 1),
  );
  const permit = guards.issue(context, target, 1);
  assert.throws(() =>
    guards.consume(permit, { ...target, conversation: second }, 1, {
      kind: 'focus',
      verificationKey: 'tile',
    }),
  );
  assert.throws(() =>
    guards.consume(permit, target, 1, {
      kind: 'focus',
      verificationKey: 'tile',
    }),
  );
});

const text = (f, key) =>
  [...f.frames.get(key).matchAll(/>([^<>]+)<\/text>/g)].map((m) => m[1]);
const chatKeys = (f) =>
  f.app.roster.slots.filter((s) => s.agent).map((s) => s.agent.id);

test('a chat key shows the chat’s title, and only recent or busy chats have one', async (t) => {
  const f = fixture(t);
  f.enable(false, true);
  const { send } = worker(f, 'claude');
  const day = 24 * 3600e3;
  f.views.claude.ages = { [other]: day + 1 };
  await f.app.refresh();
  assert.deepEqual(chatKeys(f), ['b/' + local, 'a']);
  assert.deepEqual(text(f, 'k0'), ['Chat a0001', 'Claude app', 'No status']);
  send('PermissionRequest', second, 'Bash', other);
  await f.app.refresh();
  assert.deepEqual(chatKeys(f), ['b/' + local, 'a', 'b/' + other]);
  assert.deepEqual(text(f, 'k2'), ['Chat a0002', 'Claude app', 'Approve']);
  // Its app has reported, so a chat that says nothing is doing nothing.
  assert.equal(text(f, 'k0').at(-1), 'Ready');
  assert.deepEqual(text(f, 'k9'), ['Waiting', '1 agent']);
  f.views.claude.ages = { [local]: day, [other]: day };
  send('Interrupt', second, undefined, other);
  await f.app.refresh();
  assert.deepEqual(chatKeys(f), ['b', 'a']);
  assert.match(f.frames.get('k0'), />Claude app<\/text>/);
});

test('silence is not Ready while a record cannot be confirmed or read', async (t) => {
  const f = fixture(t);
  f.enable(false, true);
  const { send, fact } = worker(f, 'claude');
  send('UserPromptSubmit');
  await f.app.refresh();
  const states = () => [0, 1].map((i) => text(f, 'k' + i).at(-1));
  assert.deepEqual(states(), ['Working', 'Ready']);
  fact.parent = 1;
  await f.app.refresh();
  assert.deepEqual(states(), ['No status', 'Ready']);
  fact.parent = 22;
  const folder = path.join(f.dir, 'deckshep-omarchy/desktop-claude-22-20');
  const unreadable = path.join(folder, '88-30-' + second + '.json');
  fs.writeFileSync(unreadable, '{', { mode: 0o600 });
  await f.app.refresh();
  assert.deepEqual(states(), ['Working', 'No status']);
  fs.rmSync(unreadable);
  writeOwned(configFile(), {
    ...readConfig(),
    claude: { ...readConfig().claude, epoch: randomUUID() },
  });
  await f.app.refresh();
  assert.deepEqual(states(), ['No status', 'No status']);
});

test('hooks that reported once are remembered until they are set up again', async (t) => {
  const f = fixture(t);
  const { send } = worker(f, 'codex');
  const state = async () => {
    // A new plugin process remembers nothing itself.
    const apps = new DesktopApps(f.proc, f.images);
    const source = new WindowSource(f.desktop, f.proc, apps);
    return (await source.snapshot()).agents.find((a) => a.id === 'a').state;
  };
  assert.equal(await state(), 'unknown');
  send('Stop');
  send('SessionEnd');
  assert.equal(await state(), 'ready');
  const { epoch } = readConfig().codex;
  const file = path.join(f.dir, 'deckshep-omarchy/heard-codex.json');
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')), epoch);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  worker(f, 'codex');
  assert.equal(await state(), 'unknown');
});

test('the app in front stands for a chat without a key, and is no agent of its own', async (t) => {
  const f = fixture(t);
  f.enable(false, true);
  const { send } = worker(f, 'claude');
  const day = 24 * 3600e3;
  f.views.claude = { selected: other, chats: [local, other] };
  f.views.claude.ages = { [other]: day + 1 };
  f.desktop.active = 'b';
  const front = async () => {
    await f.app.refresh();
    return f.app.roster.snapshot.front?.state;
  };
  assert.equal(await front(), 'unknown');
  // Another chat's request does not concern the chat on screen.
  send('PermissionRequest', first, 'Bash');
  assert.equal(await front(), 'ready');
  assert.deepEqual(chatKeys(f), ['b/' + local, 'a']);
  assert.equal(f.app.roster.snapshot.front.id, 'b');
  // Without knowing the chat, it might.
  f.views.claude.selected = undefined;
  assert.equal(await front(), 'approval');
  send('Interrupt', first);
  assert.equal(await front(), 'ready');
  // A report that names no chat may be about the one on screen.
  f.views.claude.selected = other;
  send('PermissionRequest', second, 'Bash', 'unnamed');
  assert.equal(await front(), 'unknown');
  send('SessionEnd', second, undefined, 'unnamed');
  const folder = path.join(f.dir, 'deckshep-omarchy/desktop-claude-22-20');
  fs.writeFileSync(path.join(folder, '88-30-' + second + '.json'), '{', {
    mode: 0o600,
  });
  assert.equal(await front(), 'unknown');
  // A chat with a key speaks for itself.
  f.views.claude.selected = local;
  assert.equal(await front(), undefined);
});

test('a finished reply outlasts its worker, but not a request or an archived chat', async (t) => {
  const f = fixture(t);
  f.enable(false, true);
  const { send, fact } = worker(f, 'claude');
  send('Stop');
  send('PermissionRequest', second, 'Bash', other);
  fact.start = '31';
  await f.app.refresh();
  assert.equal(text(f, 'k0').at(-1), 'Done');
  assert.equal(text(f, 'k1').at(-1), 'Ready');
  assert.deepEqual(text(f, 'k9'), ['Done', '1 agent']);
  // The same chat in a new worker counts once.
  send('UserPromptSubmit');
  const folder = path.join(f.dir, 'deckshep-omarchy/desktop-claude-22-20');
  fs.utimesSync(path.join(folder, '88-30-' + first + '.json'), 1, 1);
  await f.app.refresh();
  assert.equal(text(f, 'k0').at(-1), 'Working');
  send('Stop');
  f.views.claude = { selected: other, chats: [other] };
  await f.app.refresh();
  assert.match(f.frames.get('k9'), quiet);
});

test('an earlier worker’s reply does not return once a later one has ended', async (t) => {
  const f = fixture(t);
  f.enable(false, true);
  const { send, fact } = worker(f, 'claude');
  send('StopFailure');
  const folder = path.join(f.dir, 'deckshep-omarchy/desktop-claude-22-20');
  fs.utimesSync(path.join(folder, '88-30-' + first + '.json'), 1, 1);
  fact.start = '31';
  await f.app.refresh();
  assert.equal(text(f, 'k0').at(-1), 'Error');
  send('UserPromptSubmit');
  send('Interrupt');
  await f.app.refresh();
  assert.equal(text(f, 'k0').at(-1), 'Ready');
  fact.start = '32';
  await f.app.refresh();
  assert.notEqual(text(f, 'k0').at(-1), 'Error');
  assert.match(f.frames.get('k9'), quiet);
});

test('a Claude report without a chat ID stays with the window and makes no chat Ready', async (t) => {
  const f = fixture(t);
  f.enable(false, true);
  const { send } = worker(f, 'claude');
  send('UserPromptSubmit', first, undefined, 'unnamed');
  await f.app.refresh();
  assert.equal(text(f, 'k0').at(-1), 'No status');
  send('Stop', first, undefined, 'unnamed');
  await f.app.refresh();
  assert.deepEqual(text(f, 'k9'), ['Done', '1 agent']);
  await f.tap(9);
  assert.deepEqual(f.writes, ['b']);
});

test('the Codex chat on screen only needs its window', async (t) => {
  const f = fixture(t);
  f.enable(true, false);
  await f.app.refresh();
  await f.tap(0);
  assert.deepEqual(f.writes, ['a']);
  assert.match(f.frames.get('k0'), /id="selected-agent"/);
});

test('a Claude chat already on screen is opened again, and the jump is confirmed by what Claude records', async (t) => {
  const f = fixture(t);
  f.enable(false, true);
  f.views.claude.shownAt = f.IO.now - 1;
  const { open } = f.IO;
  f.IO.open = async (...args) => {
    await open(...args);
    f.views.claude.shownAt = f.IO.now + 1;
  };
  await f.app.refresh();
  await f.tap(1);
  assert.match(f.frames.get('k1'), /id="selected-agent"/);
  assert.equal(f.writes.length, 1);
  await f.tap(1);
  const link = 'claude://code/continue?session=' + other;
  assert.deepEqual(f.writes, [link, link]);
  // A window key in front stays as it is.
  await f.tap(2);
  await f.tap(2);
  assert.deepEqual(f.writes, [link, link, 'a']);
});

test('without the Codex view on screen, a jump needs its window and the dot marks the chat used last', async (t) => {
  const f = fixture(t);
  f.enable(true, false);
  f.views.codex.selected = undefined;
  f.IO.ignore = true;
  await f.app.refresh();
  await f.tap(1);
  assert.deepEqual(f.writes, ['codex://threads/' + second]);
  assert.equal(f.app.roster.snapshot.active, 'a');
  assert.match(f.frames.get('k1'), /id="selected-agent"/);
  assert.doesNotMatch(f.frames.get('k1'), />unknown</);
  // Not knowing the chat, DeckShep cannot say that its reply was seen.
  f.desktop.active = 'ed';
  await f.app.refresh();
  assert.doesNotMatch(f.frames.get('k1'), /id="selected-agent"/);
});

test(
  'both apps’ own records on Linux give each chat a key',
  { skip: !fs.existsSync('/usr/bin/sqlite3') && 'needs sqlite3' },
  async (t) => {
    const f = fixture(t);
    const home = process.env.CODEX_HOME;
    process.env.CODEX_HOME = path.join(f.dir, 'codex-home');
    t.after(() => {
      if (home === undefined) delete process.env.CODEX_HOME;
      else process.env.CODEX_HOME = home;
    });
    fs.mkdirSync(process.env.CODEX_HOME, { mode: 0o700 });
    const now = Date.now();
    execFileSync('/usr/bin/sqlite3', [
      path.join(process.env.CODEX_HOME, 'state_5.sqlite'),
      `create table threads (id, name, title, cwd, archived, source, originator,
         thread_source, attached_thread_parent_id, recency_at_ms);
       insert into threads values ('${first}', 'Codex title', 'private prompt',
         '/work/one', 0, 'vscode', 'Codex Desktop', 'user', null, ${now});`,
    ]);
    const sessions = path.join(f.dir, 'Claude/claude-code-sessions/a/b');
    fs.mkdirSync(sessions, { recursive: true, mode: 0o700 });
    fs.writeFileSync(
      path.join(sessions, local + '.json'),
      JSON.stringify({
        sessionId: local,
        title: 'Claude title',
        cwd: '/work/two',
        isArchived: false,
        lastActivityAt: now - 1,
        lastFocusedAt: now - 1,
      }),
      { mode: 0o600 },
    );
    const apps = new DesktopApps(f.proc, f.images);
    const source = new WindowSource(f.desktop, f.proc, apps);
    const seen = async () =>
      (await source.snapshot()).agents.map((a) => [a.id, a.project, a.folder]);
    // Without consent the records stay unread.
    assert.deepEqual(await seen(), [
      ['a', 'Desktop', undefined],
      ['b', 'Desktop', undefined],
    ]);
    f.enable();
    assert.deepEqual(await seen(), [
      ['a/' + first, 'Codex title', 'one'],
      ['b/' + local, 'Claude title', 'two'],
    ]);
  },
);
