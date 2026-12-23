import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { parse } from '../schemas';
import { desktopConversation } from '../schemas/omarchy';
import { exec } from '../platform/exec';
import {
  Procfs,
  firstBytes,
  executableId,
  providerImage,
  type ClientWindow,
  type ProcessAgent,
} from './proc';
import {
  ownedDirectory,
  readConfig,
  readOwned,
  runtimeDir,
  withOwnedLock,
  writeOwned,
} from './files';
import {
  focusOnly,
  type WindowActivity,
  type WindowProvider,
} from '../domain/window-roster';
import { DaemonRpc } from '../agents/codex/daemon';
import { managedCodexImage } from './codex-image';
import { readRuntimeConfig } from './executables';
import {
  desktopPackages,
  writeDesktopReport,
  desktopWorkerOwner,
  nextActivity,
} from './desktop-worker';
const { loadedIds, titlePrefix } = require('../agents/codex/title-identity');
type RecordData = ReturnType<typeof parse<'omarchyRequest'>>;
export const hookEvents = {
  codex: [
    'SessionStart',
    'UserPromptSubmit',
    'PreToolUse',
    'PermissionRequest',
    'PostToolUse',
    'Stop',
    'Interrupt',
    'SessionEnd',
  ],
  claude: [
    'SessionStart',
    'UserPromptSubmit',
    'PreToolUse',
    'PermissionRequest',
    'PostToolUse',
    'PostToolUseFailure',
    'PostToolBatch',
    'PermissionDenied',
    'Stop',
    'StopFailure',
    'Interrupt',
    'SessionEnd',
  ],
};
function recordFile(provider: WindowProvider, session: string): string {
  return path.join(runtimeDir(), provider + '-' + session + '.json');
}
function record(provider: WindowProvider, session: string): RecordData {
  return parse(
    'omarchyRequest',
    readOwned(recordFile(provider, session), true, 4096),
  );
}
const digest = (value: string | undefined) =>
  value ? createHash('sha256').update(value).digest('hex') : undefined;
const questionTools = [
  'AskUserQuestion',
  'request_user_input',
  'RequestUserInput',
];
/** One Codex process shows one conversation, the last one it started. */
function writeStandaloneReport(
  event: RecordData,
  input: ReturnType<typeof parse<'omarchyHook'>>,
  proc: Procfs,
): void {
  const { hook_event_name: name } = input,
    tool = digest(input.tool_use_id);
  withOwnedLock(path.join(runtimeDir(), 'events.lock'), () => {
    if (
      readConfig().codex?.epoch !== event.epoch ||
      proc.stat(event.pid).start !== event.start
    )
      return;
    const file = recordFile('codex', event.session);
    if (name === 'SessionEnd') return fs.rmSync(file, { force: true });
    const own = codexRecords().filter(
      (r) => r.standalone && r.pid === event.pid && r.start === event.start,
    );
    if (name === 'SessionStart' || name === 'UserPromptSubmit')
      for (const old of own)
        if (old.session !== event.session)
          fs.rmSync(recordFile('codex', old.session), { force: true });
    if (event.kind || event.completion)
      return writeOwned(file, { ...event, standalone: { tool } });
    const prior = own.find((r) => r.session === event.session);
    const activity = nextActivity(
      prior && { ...prior.standalone, ...prior },
      name,
      tool,
    );
    if (activity && prior?.standalone?.activity !== activity)
      writeOwned(file, { ...event, standalone: { activity } });
  });
}
function codexRecords(prefix = ''): RecordData[] {
  const files = fs.readdirSync(runtimeDir());
  if (files.length > 4096) return [];
  return files.flatMap((file) => {
    if (
      !file.startsWith('codex-' + prefix) ||
      !/^codex-[0-9a-f-]{36}\.json$/.test(file)
    )
      return [];
    try {
      const event = record('codex', file.slice(6, -5));
      return event.provider === 'codex' && event.session === file.slice(6, -5)
        ? [event]
        : [];
    } catch {
      return [];
    }
  });
}
function standaloneActivity(event: RecordData): WindowActivity {
  if (event.kind && event.request)
    return {
      state: event.kind === 'permission' ? 'approval' : 'question',
      attentionId: event.session + '/' + event.request,
    };
  if (event.completion) return settledActivity(event);
  const state = event.standalone?.activity;
  return state ? { state, attentionId: null } : focusOnly;
}
export function recordHook(
  provider: WindowProvider,
  raw: Buffer,
  parent = process.ppid,
  proc = new Procfs(),
  packages = desktopPackages,
): void {
  const config = readRuntimeConfig()[provider];
  if (!config) return;
  const input = parse('omarchyHook', raw);
  if (!hookEvents[provider].includes(input.hook_event_name)) return;
  const image = providerImage(config.executable);
  for (let i = 0; i < 10 && parent > 1; i++) {
    const fact = proc.stat(parent);
    const exe = proc.file(parent, 'exe');
    const desktop = desktopWorkerOwner(
      provider,
      { pid: parent, start: fact.start },
      config.executable,
      proc,
      packages,
    );
    if (
      desktop &&
      provider === 'claude' &&
      !['claude-desktop', 'claude-desktop-3p'].includes(
        process.env.CLAUDE_CODE_ENTRYPOINT ?? '',
      )
    )
      return;
    const hostChat =
      desktop && provider === 'claude'
        ? desktopConversation.claude.safeParse(
            process.env.CLAUDE_CODE_HOST_SESSION_ID,
          ).data
        : undefined;
    if (
      !desktop &&
      executableId(exe) !== image &&
      !(provider === 'codex' && image && managedCodexImage(exe, config))
    ) {
      parent = fact.parent;
      continue;
    }
    const asyncQuestion =
      !!desktop &&
      provider === 'codex' &&
      input.hook_event_name === 'PreToolUse' &&
      [
        'request_user_input_async',
        'functions.request_user_input_async',
      ].includes(input.tool_name ?? '');
    const permission = input.hook_event_name === 'PermissionRequest';
    // Claude also requests permission to run its question tool.
    const question =
      asyncQuestion ||
      ((input.hook_event_name === 'PreToolUse' ||
        (permission && provider === 'claude')) &&
        questionTools.includes(input.tool_name ?? ''));
    const kind = question ? 'question' : permission ? 'permission' : null;
    const revision = randomUUID();
    const value: RecordData = {
      provider,
      epoch: config.epoch,
      session: input.session_id,
      pid: parent,
      start: fact.start,
      desktop: desktop && {
        ...desktop,
        chat: hostChat,
        asyncQuestion: asyncQuestion || undefined,
        tool: digest(input.tool_use_id),
      },
      kind,
      request: kind ? revision : null,
      revision,
      completion:
        input.hook_event_name === 'Stop'
          ? 'done'
          : input.hook_event_name === 'StopFailure'
            ? 'error'
            : undefined,
    };
    if (desktop)
      return writeDesktopReport(
        value,
        input.hook_event_name,
        proc,
        digest(input.tool_name),
      );
    if (provider === 'codex' && !proc.args(parent).includes('app-server'))
      return writeStandaloneReport(value, input, proc);
    const file = recordFile(provider, input.session_id);
    if (proc.stat(parent).start !== fact.start) return;
    if (input.hook_event_name === 'SessionEnd') {
      fs.rmSync(file, { force: true });
      return;
    }
    writeOwned(file, value);
    return;
  }
}

function settledActivity(
  event: RecordData,
  completion = event.completion,
): WindowActivity {
  if (!completion) return { state: 'ready', attentionId: null };
  return {
    state: completion,
    attentionId: event.revision ? event.session + '/' + event.revision : null,
  };
}
export function claudeActivity(
  agent: ProcessAgent,
  cfg: ReturnType<typeof readConfig>,
  proc = new Procfs(),
): WindowActivity {
  if (!cfg.claude) return focusOnly;
  const file = path.join(
    path.dirname(cfg.claude.hooks),
    'sessions',
    agent.pid + '.json',
  );
  const live = parse('omarchyClaude', readOwned(file));
  if (live.pid !== agent.pid || live.cwd !== agent.cwd) return focusOnly;
  const event = record('claude', live.sessionId);
  if (
    event.epoch !== cfg.claude.epoch ||
    event.session !== live.sessionId ||
    event.provider !== 'claude' ||
    event.pid !== agent.pid ||
    event.start !== agent.start ||
    proc.stat(agent.pid).start !== agent.start
  )
    return focusOnly;
  if (live.status === 'idle') return settledActivity(event);
  if (live.status === 'busy') return { state: 'working', attentionId: null };
  if (live.status !== 'waiting' || !event.request || !event.kind)
    return focusOnly;
  return {
    state: event.kind === 'permission' ? 'approval' : 'question',
    attentionId: [event.session, event.request, live.statusUpdatedAt].join('/'),
  };
}
function socketIds(proc: Procfs, pid: number): Set<string> {
  const ids = new Set<string>();
  for (const fd of proc.fds(pid)) {
    try {
      const match = /^socket:\[(\d+)\]$/.exec(
        fs.readlinkSync(proc.file(pid, 'fd/' + fd)),
      );
      if (match) ids.add(match[1]);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
    }
  }
  return ids;
}
// ss -xHn reports both ends of established Unix streams. Match the actual
// listener path as a daemon may also serve unrelated sockets.
export function listenerPeers(
  listing: string,
  listener: string,
  server: Set<string>,
): Set<string> {
  const peers = new Set<string>();
  for (const line of listing.split('\n')) {
    const row =
      /^\s*u_str\s+ESTAB\s+\d+\s+\d+\s+(.+?)\s+(\d+)\s+(.+?)\s+(\d+)\s*$/.exec(
        line,
      );
    if (!row) continue;
    const [, local, localId, remote, remoteId] = row;
    if (local !== listener && remote !== listener) continue;
    const localServer = local === listener;
    if (!server.has(localServer ? localId : remoteId))
      throw Error('Provider changed');
    peers.add(localServer ? remoteId : localId);
  }
  return peers;
}
async function codexEndpoint(
  agent: ProcessAgent,
  event: RecordData,
  proc: Procfs,
  setup: NonNullable<ReturnType<typeof readConfig>['codex']>,
  peers: () => Promise<string>,
  untitled: boolean,
) {
  if (
    proc.stat(event.pid).start !== event.start ||
    (executableId(proc.file(event.pid, 'exe')) !==
      executableId(setup.executable) &&
      !managedCodexImage(proc.file(event.pid, 'exe'), setup))
  )
    throw Error('Provider changed');
  const listingPeers = await peers();
  const server = socketIds(proc, event.pid),
    client = socketIds(proc, agent.pid);
  const listing = firstBytes(
    proc.file(event.pid, 'net/unix'),
    2_000_000,
  ).toString();
  const paths = listing.split('\n').flatMap((line) => {
    const m = /^\S+\s+\S+\s+\S+\s+00010000\s+0001\s+01\s+(\d+)\s+(\/.*)$/.exec(
      line.trim(),
    );
    return m && server.has(m[1]) ? [m[2]] : [];
  });
  // A managed daemon can own additional services. Choose only its declared
  // app-server listener or the provider's standard control socket.
  const args = proc.args(event.pid);
  if (!args.includes('app-server') || !args.includes('--listen'))
    throw Error('Provider unavailable');
  const listen = args[args.indexOf('--listen') + 1];
  const standard = path.join(
    path.dirname(setup.hooks),
    'app-server-control',
    'app-server-control.sock',
  );
  const expected = listen?.startsWith('unix:///') ? listen.slice(7) : standard;
  let socket = expected;
  if (!paths.includes(socket)) {
    // Codex 0.171 publishes a symlink to a short Unix socket in a private directory.
    const dir = path.dirname(expected);
    ownedDirectory(dir, true);
    const link = fs.lstatSync(expected);
    if (!link.isSymbolicLink() || link.uid !== process.getuid?.())
      throw Error('Provider unavailable');
    socket = path.resolve(dir, fs.readlinkSync(expected));
    if (!paths.includes(socket) || fs.realpathSync(socket) !== socket)
      throw Error('Provider unavailable');
    ownedDirectory(path.dirname(socket), true);
  }
  const { safeSocket } = require('../agents/codex/daemon');
  safeSocket(socket);
  const stat = fs.lstatSync(socket, { bigint: true });
  const connected = [...listenerPeers(listingPeers, socket, server)];
  if (!connected.some((id) => client.has(id)))
    throw Error('Provider unavailable');
  const reader = untitled ? socketIds(proc, process.pid) : undefined;
  return {
    path: socket,
    identity: stat.dev + '/' + stat.ino,
    eligible:
      !reader || connected.every((id) => client.has(id) || reader.has(id)),
  };
}
function codexThreadActivity(
  status: { type?: string; activeFlags?: unknown } | undefined,
  event: RecordData,
): WindowActivity {
  if (status?.type === 'idle') return settledActivity(event);
  if (status?.type === 'systemError') return settledActivity(event, 'error');
  if (status?.type !== 'active' || !Array.isArray(status.activeFlags))
    return focusOnly;
  if (!status.activeFlags.length)
    return { state: 'working', attentionId: null };
  if (status.activeFlags.length !== 1 || !event.kind || !event.request)
    return focusOnly;
  const approval = event.kind === 'permission';
  if (
    status.activeFlags[0] !==
    (approval ? 'waitingOnApproval' : 'waitingOnUserInput')
  )
    return focusOnly;
  return {
    state: approval ? 'approval' : 'question',
    attentionId: event.session + '/' + event.request,
  };
}
function liveReporter(proc: Procfs, event: RecordData): boolean {
  try {
    return proc.stat(event.pid).start === event.start;
  } catch {
    // A stale report may outlive its process or its PID may have another owner.
    return false;
  }
}
export async function codexActivity(
  agent: ProcessAgent,
  window: ClientWindow,
  config: ReturnType<typeof readConfig>,
  proc = new Procfs(),
  peers = () =>
    exec('/usr/bin/ss', ['-xHn'], { timeout: 700, maxBuffer: 2_000_000 }),
): Promise<WindowActivity> {
  const setup = config.codex;
  if (!setup) return focusOnly;
  const prefix: string = window.title ? titlePrefix(window.title) : '';
  const own = codexRecords(prefix).filter(
    (event) =>
      event.standalone &&
      event.epoch === setup.epoch &&
      event.pid === agent.pid &&
      event.start === agent.start,
  );
  if (own.length)
    return own.length === 1 && proc.stat(agent.pid).start === agent.start
      ? standaloneActivity(own[0])
      : focusOnly;
  const files = fs.readdirSync(runtimeDir());
  if (files.length > 4096) return focusOnly;
  const candidates = files.filter(
    (f) =>
      f.startsWith('codex-' + prefix) && /^codex-[0-9a-f-]{36}\.json$/.test(f),
  );
  if (prefix && candidates.length !== 1) return focusOnly;
  const records = new Map<string, RecordData>();
  let owner: RecordData | undefined;
  for (const candidate of candidates) {
    const session = candidate.slice(6, -5);
    try {
      const event = record('codex', session);
      if (
        event.provider !== 'codex' ||
        event.session !== session ||
        event.epoch !== setup.epoch ||
        // Another terminal's own Codex says nothing about the daemon.
        event.standalone ||
        !liveReporter(proc, event)
      )
        continue;
      if (owner && (event.pid !== owner.pid || event.start !== owner.start))
        return focusOnly;
      owner = event;
      records.set(session, event);
    } catch (error) {
      if (
        !['ENOENT', 'ESRCH'].includes(
          (error as NodeJS.ErrnoException).code ?? '',
        )
      )
        throw error;
    }
  }
  if (!owner) return focusOnly;
  const readEndpoint = () =>
    codexEndpoint(agent, owner, proc, setup, peers, !prefix);
  const endpoint = await readEndpoint();
  if (!endpoint.eligible) return focusOnly;
  const rpc = new DaemonRpc(endpoint.path);
  const deadline = setTimeout(() => rpc.close(), 900);
  try {
    await rpc.connect();
    const loaded: string[] = await loadedIds(rpc);
    const matches = loaded.filter((id) =>
      prefix ? id.startsWith(prefix) : records.has(id),
    );
    if (matches.length !== 1) return focusOnly;
    const [session] = matches;
    const event = records.get(session);
    if (!event) return focusOnly;
    const readThread = async (threadId: string) =>
      (await rpc.request('thread/read', { threadId, includeTurns: false }))
        ?.thread;
    if (!prefix && loaded.length > 1) {
      // Codex 0.172 starts one internal title-generation thread alongside a
      // new conversation. Every other extra thread remains ambiguous.
      if (loaded.length !== 2) return focusOnly;
      const other = loaded.find((id) => id !== session)!;
      const title = await readThread(other);
      if (
        title?.id !== other ||
        title.threadSource !== 'thread_title' ||
        title.source !== 'vscode' ||
        title.originator !== 'codex-tui' ||
        title.cwd !== agent.cwd ||
        title.parentThreadId !== null ||
        title.attachedToThreadId !== null
      )
        return focusOnly;
    }
    const t = await readThread(session);
    // The 0.171 app-server also reports vscode for terminal threads. Require
    // native TUI provenance and an unattached user thread for that source.
    const appServerTui =
      t?.source === 'vscode' &&
      t.originator === 'codex-tui' &&
      t.threadSource === 'user' &&
      t.attachedToThreadId === null;
    if (
      t?.id !== session ||
      t.cwd !== agent.cwd ||
      !(
        (t.source === 'cli' &&
          (t.threadSource === undefined || t.threadSource === 'user') &&
          t.attachedToThreadId == null) ||
        appServerTui
      ) ||
      t.parentThreadId !== null
    )
      return focusOnly;
    const activity = codexThreadActivity(t.status, event);
    if (activity.state === 'unknown') return focusOnly;
    if (!prefix) {
      const latest = await loadedIds(rpc);
      if (
        latest.length !== loaded.length ||
        !loaded.every((id) => latest.includes(id))
      )
        return focusOnly;
    }
    const finalEndpoint = await readEndpoint();
    const again = record('codex', session);
    if (
      JSON.stringify(again) !== JSON.stringify(event) ||
      proc.stat(agent.pid).start !== agent.start ||
      !finalEndpoint.eligible ||
      finalEndpoint.identity !== endpoint.identity
    )
      return focusOnly;
    return activity;
  } finally {
    clearTimeout(deadline);
    rpc.close();
  }
}
export function activityStillCurrent(
  agent: ProcessAgent,
  cfg: ReturnType<typeof readConfig>,
  expected: WindowActivity,
  proc: Procfs,
): boolean {
  if (!expected.attentionId) return false;
  if (agent.provider === 'claude') {
    const actual = claudeActivity(agent, cfg, proc);
    return (
      actual.state === expected.state &&
      actual.attentionId === expected.attentionId
    );
  }
  const [session, token] = expected.attentionId.split('/');
  const current = record('codex', session);
  const waiting =
    expected.state === 'question' || expected.state === 'approval';
  return (
    current.provider === 'codex' &&
    current.session === session &&
    (waiting ? current.request : current.revision) === token &&
    (!waiting ||
      current.kind ===
        (expected.state === 'approval' ? 'permission' : 'question')) &&
    (expected.state !== 'done' || current.completion === 'done') &&
    current.epoch === cfg.codex?.epoch &&
    proc.stat(current.pid).start === current.start
  );
}
export const providerHome = (provider: WindowProvider) =>
  provider === 'codex'
    ? process.env.CODEX_HOME || path.join(os.homedir(), '.codex')
    : process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
