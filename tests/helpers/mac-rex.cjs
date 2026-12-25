// Every native call, including Rex discovery, goes to this made-up Mac.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { machine } = require('../live/mac-desktop/machine.cjs');
const { digest } = require('../../src/agents/codex/hook-contract');
const { reduce } = require('../../src/agents/claude/state');

const uuid = (n) => 'adde000' + n + '-1234-4000-9000-000000000000';
const session = 'session:' + uuid(1),
  block = 'block:' + uuid(2),
  chat = uuid(3);
const client = 'hidden-client',
  windowId = 'hidden-window';
const pid = 814973;
const start = 'Thu Dec 17 09:00:00 2026';
function write(file, data = '', mode = 0o600) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.writeFileSync(
    file,
    typeof data === 'string' ? data : JSON.stringify(data),
    { mode },
  );
}
async function fake(t, name = 'codex', binding = 'hook') {
  const home = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), 'mac-rex-')),
  );
  const cwd = path.join(home, 'deckshep-rex-trial');
  fs.mkdirSync(cwd);
  const application = path.join(home, 'Rex.app');
  const binary = path.join(
    application,
    'Contents/Helpers/Rex Server.rex/Contents/MacOS/rex',
  );
  write(binary);
  const pane = {
    block,
    session,
    window: windowId,
    cwd,
    pid,
    name,
    app: name === 'claude' ? 'claude-code' : 'codex',
    title: 'Secret',
    state: 'working',
  };
  const f = {
    home,
    application,
    binary,
    pane,
    panes: [pane],
    clock: 0,
    now: () => f.clock,
    output: [],
    calls: [],
    writes: [],
    front: 'com.superlogical.rex',
    serial: 1,
    shown: block,
    attached: [session],
    typed: 'secret text',
    errors: [],
    rpc: [],
    stop: new AbortController(),
  };
  const socket = path.join(home, 's');
  // A private, unused socket lets safeSocket check real type, owner and mode.
  const server = net.createServer(() => assert.fail('Unexpected connection'));
  server.listen(socket);
  await once(server, 'listening');
  fs.chmodSync(socket, 0o600);
  t.after(async () => {
    f.stop.abort();
    await f.ended;
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(home, { recursive: true, force: true });
  });
  const statusAt = new Date().toISOString();
  const claude = path.join(home, 'claude/versions/2.1.1');
  const codex = path.join(home, 'bin/codex');
  const fact = (pid) => ({
    pid,
    parent: 1,
    startedAt: '123.000001',
    image: 'a'.repeat(64),
    codex: true,
  });
  function rex(args) {
    if (args[0] === 'client')
      return {
        clients: [
          {
            client_id: client,
            session_ids: f.attached?.slice(),
            connection_state: 'connected',
            info: { kind: 'app', platform: 'macos', name: 'Rex' },
          },
        ],
      };
    if (args[0] === 'ls')
      return {
        sessions: (f.attached?.length ? f.attached : [session]).map((id) => ({
          session_id: id,
        })),
      };
    if (args[0] === 'session' && args[2] !== session)
      return f.other ?? { active_window_id: null, windows: [] };
    if (args[0] === 'session')
      return {
        active_window_id: windowId,
        windows: [
          {
            window_id: f.windowId ?? windowId,
            focused_block_id: f.focus ?? f.shown,
            layers: [
              {
                blocks: f.panes.map((p) => ({
                  creator_name: 'com.superlogical.terminal',
                  block_id: p.block,
                })),
              },
            ],
          },
        ],
      };
    const p = f.panes.find((p) => p.block === args[5]);
    switch (args[6]) {
      case 'process':
        return {
          foreground: {
            pid: p.pid,
            user_id: process.getuid(),
            cwd: p.cwd,
            name: p.name,
            path: f.pathless ? undefined : p.name === 'claude' ? claude : codex,
          },
        };
      case 'title':
        return { title: f.title?.() ?? p.title };
      case 'program_status':
        return {
          records: [
            {
              owner: { pid: p.pid, name: p.name },
              app: p.app,
              state: p.state,
              kind: p.kind,
              updated_at: f.statusAt?.() ?? statusAt,
            },
          ],
        };
      case 'size':
        return { rows: f.request ? 60 : 24 };
      case 'format': {
        if (f.request) return { content: f.request };
        const moving = f.screen?.();
        if (moving)
          return {
            content:
              moving.text +
              (JSON.parse(args[7]).format === 'vt'
                ? '\x1b[' + moving.row + ';' + moving.column + 'H'
                : ''),
          };
        const text =
          name === 'claude'
            ? '────────────\n❯ ' + f.typed + '\n────────────\nesc to interrupt'
            : 'working\n› ' +
              f.typed +
              '\n\n' +
              (binding === 'none' ? '' : chat) +
              ' · GPT-5';
        return {
          content:
            text +
            (JSON.parse(args[7]).format === 'vt'
              ? '\x1b[2;' + (3 + f.typed.length) + 'H'
              : ''),
        };
      }
    }
    throw Error('raw error');
  }
  // Let all runnable promise continuations start work before advancing time.
  const pending = [];
  let resume;
  /** Hold the clock while a real message reaches the page. */
  f.pause = () => (resume ??= () => {});
  f.resume = () => {
    const go = resume;
    resume = undefined;
    go?.();
  };
  function advance() {
    if (resume) return void (resume = advance);
    pending.sort((a, b) => a.end - b.end);
    f.clock = Math.max(f.clock, pending[0].end);
    while (pending[0]?.end <= f.clock) pending.shift().resolve();
    if (pending.length) queueMicrotask(() => process.nextTick(advance));
  }
  function delay(cost) {
    return new Promise((resolve) => {
      if (!pending.length) queueMicrotask(() => process.nextTick(advance));
      pending.push({ end: f.clock + cost, resolve });
    });
  }
  f.running = f.rexRunning = f.peak = 0;
  f.atWrite = [];
  async function timed(label, cost, work, isRex = false) {
    f.running++;
    if (isRex) f.peak = Math.max(f.peak, ++f.rexRunning);
    try {
      f.onStart?.(label);
      await delay(cost);
      let result = await work();
      if (f.hold) result = await f.hold(label, result);
      f.onEnd?.(label);
      return result;
    } finally {
      if (isRex) f.rexRunning--;
      f.running--;
    }
  }
  const run = async (file, args, options) => {
    f.calls.push([file, ...args]);
    const label =
      file === binary
        ? args[9] && args[3] === 'block'
          ? args[9]
          : args[3]
        : path.basename(file);
    if (label === 'send-key') f.atWrite.push(f.running);
    // Like the real helper's lock.
    if (label === 'visible-pane' && f.copying)
      f.errors.push('Two clipboard copies at once');
    if (label === 'visible-pane') f.copying = true;
    return timed(
      label,
      f.cost?.(file, args) ?? 2,
      () => answer(file, args, options),
      file === binary,
    ).finally(() => {
      if (label === 'visible-pane') f.copying = false;
    });
  };
  const answer = async (file, args, options) => {
    await f.onCall?.(file, args);
    if (file === '/usr/bin/mdfind') return application;
    if (file === '/usr/bin/lsappinfo') {
      if (f.badInfo) throw Error('raw error');
      const serial = 'ASN:0x0-0x' + f.serial;
      if (args[0] === 'front') return serial + ':';
      return (
        '"App" ' +
        serial +
        ': \n    bundleID="' +
        f.front +
        '"\n    bundle path="/Applications/App.app"\n    pid = 90210 !'
      );
    }
    if (file === '/usr/bin/codesign') {
      if (f.unsigned) throw Error('raw error');
      return '';
    }
    if (file === '/bin/ps')
      return (
        process.getuid() +
        ' ' +
        (args.at(-1).includes('ppid') ? '1 ' : '') +
        start +
        ' ' +
        (name === 'claude' ? claude : codex)
      );
    if (file === '/usr/sbin/lsof') {
      if (args.includes('-U') && f.disconnected) return '';
      if (args.includes('-U'))
        return (
          'codex ' +
          pid +
          ' user 1 unix 0x1 0 ->0x2\ncodex 91534 user 2 unix 0x2 0 ' +
          socket
        );
      return 'p' + pid + '\nftxt\nn' + (name === 'claude' ? claude : codex);
    }
    if (file === path.join(f.plugin, 'bin/deckshep-codex-hook-process'))
      return JSON.stringify(fact(Number(args[0])));
    if (file === path.join(f.plugin, 'bin/visible-pane'))
      return JSON.stringify({ block_id: f.shown, clipboard_restored: true });
    if (
      file === binary &&
      ['session', 'block', 'client', 'ls'].includes(args[3])
    )
      return JSON.stringify(rex(args.slice(3)));
    if (file !== binary && file !== '/usr/bin/open')
      f.errors.push('Unexpected executable');
    f.writes.push([file, ...args]);
    await f.onWrite?.(options);
    return '';
  };
  Object.assign(f, machine({ home, run }));
  f.connector = (file) => {
    if (file !== socket) f.errors.push('Unexpected socket');
    return {
      async connect() {
        await timed('connect', 1, () => {});
      },
      close() {},
      async request(method) {
        f.rpc.push(method);
        return timed(method, 3, () => {
          if (method === 'thread/loaded/list') return { data: [chat] };
          if (method === 'thread/read')
            return {
              thread: {
                id: chat,
                cwd,
                status: f.status ?? { type: 'active', activeFlags: [] },
              },
            };
          if (method === 'thread/turns/list')
            return {
              data: [
                {
                  id: f.turn ?? 'hidden-turn',
                  items: [],
                  itemsView: 'notLoaded',
                  status: 'inProgress',
                },
              ],
            };
          f.errors.push('Unexpected request');
          throw Error('raw error');
        });
      },
    };
  };
  write(path.join(f.plugin, 'manifest.json'), {});
  for (const helper of ['visible-pane', 'deckshep-codex-hook-process'])
    write(path.join(f.plugin, 'bin', helper), '', 0o700);
  if (name === 'claude') {
    write(claude);
    const directory = path.join(home, '.claude');
    const registration = {
      pid,
      pidDomain: 'darwin',
      kind: 'interactive',
      entrypoint: 'cli',
      version: '2.1.1',
      cwd,
      sessionId: chat,
      procStart: start,
      status: 'busy',
      statusUpdatedAt: Date.now(),
    };
    f.register = (change) =>
      write(path.join(directory, 'sessions', pid + '.json'), {
        ...registration,
        ...change,
      });
    f.register();
    if (binding === 'hook') {
      write(path.join(f.state, 'claude-setup.json'), {
        schema: 1,
        active: true,
        commands: { hook: 'hook', status: 'status' },
      });
      write(path.join(f.state, 'claude', pid + '.json'), {
        ...reduce(
          null,
          { session_id: chat, cwd, hook_event_name: 'UserPromptSubmit' },
          { pid, startedAt: start, version: '2.1.1' },
        ),
        configDirectory: directory,
      });
    }
  } else if (binding === 'hook') {
    write(path.join(f.state, 'codex-setup.json'), {
      schema: 1,
      active: true,
      epoch: uuid(4),
      command: 'hook',
      hooksFile: 'hooks',
    });
    write(path.join(f.state, 'codex', pid + '-' + chat + '.json'), {
      schema: 1,
      setupEpoch: uuid(4),
      epoch: uuid(5),
      threadId: chat,
      owner: fact(pid),
      session,
      block,
      cwdHash: digest(cwd),
      ended: false,
      at: Date.now(),
    });
  }
  return f;
}

module.exports = { fake, uuid, session, block, client, windowId, pid };
