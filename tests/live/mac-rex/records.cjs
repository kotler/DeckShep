const path = require('node:path');
const { AgentMetadata } = require('../../../src/agents/codex/metadata');
const { BackgroundControls } = require('../../../src/agents/codex/background');
const { readComposer } = require('../../../src/agents/codex/native-input');
const {
  hookIdentity,
  readIdentity,
} = require('../../../src/agents/codex/hook-identity');
const { inspectProcess } = require('../../../src/agents/codex/hook-process');
const { readHookPeer } = require('../../../src/agents/codex/hook-peer');
const {
  DaemonRpc,
  readFooter,
  socketFromListing,
  safeSocket,
} = require('../../../src/agents/codex/daemon');
const { ClaudeControls } = require('../../../src/agents/claude/controls');
const {
  claudeKeyboardIdentity,
  claudeWait,
  registeredProcess,
} = require('../../../src/agents/claude/keyboard-identity');
const state = require('../../../src/agents/claude/state');
const { executable } = require('../../../src/platform/rex-process');

const reads = new Set([
  'thread/loaded/list',
  'thread/read',
  'thread/turns/list',
  'thread/backgroundTerminals/list',
]);

function records(mac, log, connector = (socket) => new DaemonRpc(socket)) {
  const record = (work) => log.step('provider', work);
  const run = (...args) => log.step('process', () => mac.run(...args));
  const inspect = (file, args) => run(file, args, { env: { LC_ALL: 'C' } });
  const inspectCodex = (pid) =>
    inspectProcess(pid, (_, args, options) =>
      run(
        path.join(mac.plugin, 'bin/deckshep-codex-hook-process'),
        args,
        options,
      ),
    );
  // socketFor uses execFile directly. Keep both of its checks and route
  // only the listing through the same executor as the hook peer check.
  const disconnected = new Set();
  async function endpoint(pid) {
    disconnected.delete(pid);
    const listing = await record(() =>
      mac.run(
        '/usr/sbin/lsof',
        ['-n', '-a', '-U', '-u', String(process.getuid())],
        {
          timeout: 4000,
          maxBuffer: 4e6,
          message: 'Cannot inspect CLI daemon connection',
        },
      ),
    );
    let peer;
    try {
      peer = socketFromListing(listing, pid);
    } catch (error) {
      disconnected.add(pid);
      throw error;
    }
    safeSocket(peer.socket);
    return peer;
  }
  function open(socket) {
    const rpc = connector(socket);
    return {
      get serverVersion() {
        return rpc.serverVersion;
      },
      connect: () => record(() => rpc.connect()),
      close: () => rpc.close(),
      async request(method, params) {
        if (
          !reads.has(method) ||
          (method === 'thread/read' && params?.includeTurns !== false)
        )
          throw Error('Unsupported daemon method');
        return record(() => rpc.request(method, params));
      },
    };
  }
  async function connect(socket) {
    const rpc = open(socket);
    try {
      await rpc.connect();
      return rpc;
    } catch (error) {
      rpc.close();
      throw error;
    }
  }
  const hook = (agent) =>
    record(() =>
      hookIdentity(agent, {
        directory: path.join(mac.state, 'codex'),
        setup: path.join(mac.state, 'codex-setup.json'),
        inspect: inspectCodex,
        peer: (pid) =>
          readHookPeer(pid, (...args) => record(() => mac.run(...args))),
        connect,
        now: Date.now,
      }),
    );
  const footer = (bridge, agent) =>
    log.identity(() =>
      readIdentity(bridge, agent, { hook, footer: readFooter }),
    );
  const deps = {
    footer,
    socketFor: endpoint,
    connect: ({ socket }) => connect(socket),
  };
  let observed;
  return {
    footer,
    install(bridge) {
      const directory = path.join(mac.home, '.claude');
      bridge.claude = new ClaudeControls(bridge, {
        read: (pid) =>
          record(() => state.readRecord(pid, path.join(mac.state, 'claude'))),
        setupMode: () => record(() => state.setupMode(mac.plugin)),
        inspect: (pid) => state.processInfo(pid, inspect),
        bindingsDefault: (dir) => record(() => state.defaultBindings(dir)),
      });
      bridge.inspectKeyboardProcess = inspectCodex;
      const registered = (pid) => registeredProcess(pid, run);
      bridge.inspectClaudeKeyboard = (agent) =>
        record(() => claudeKeyboardIdentity(agent, registered, directory));
      bridge.inspectClaudeWait = (agent) =>
        record(() => claudeWait(agent, registered, directory));
      bridge.resolveExecutable = (pid) => executable(pid, inspect);
      bridge.readComposer = (b, a) =>
        readComposer(b, a, { footer, endpoint, open });
      const background = new BackgroundControls(bridge, deps);
      bridge.verifyRunning = (agent) => background.running(agent);
    },
    metadataFactory(bridge) {
      const reader = new AgentMetadata(bridge, deps);
      const refresh = reader.refresh.bind(reader);
      reader.refresh = async (agents, force) => {
        const result = await (force
          ? refresh(agents, true)
          : log.run(undefined, () => refresh(agents, false)));
        const [agent] = result;
        observed = agent;
        if (force && !agent.chatId && log.current()?.key === 11)
          log.note('Provider record missing');
        return result;
      };
      return reader;
    },
    codexHint(agent) {
      if (disconnected.has(agent.pid))
        return ' has no verified connection to the shared daemon. Start it with plain codex. Leave out -c and --no-daemon.';
      if (agent.footerMissing)
        return ' has no session ID in its status line and no verified hook record.';
      return ' has no verified chat. Check the daemon and hook record or show the session ID in the footer.';
    },
    get observed() {
      return observed;
    },
  };
}
module.exports = { records };
