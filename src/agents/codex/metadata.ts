type DaemonRpc = import('./daemon').DaemonRpc;
type AgentSnapshot = import('../../domain/types').AgentSnapshot;
type Config = import('../../domain/types').Config;
type PressContext = import('../../domain/types').PressContext;
('use strict');
const path = require('node:path');
const { DaemonRpc, socketFor, readPermissionSettings } = require('./daemon');
const { readIdentity } = require('./hook-identity');
const { latestTurn, backgroundState } = require('./background');
const key: (agent: AgentSnapshot) => string = (
  agent: import('../../domain/types').AgentSnapshot,
) =>
  [
    agent.session,
    agent.block,
    agent.app,
    agent.pid,
    agent.cwd,
    agent.terminalId || '',
    agent.herdrChatId || '',
    agent.nativeIdentity || '',
  ].join('|');
const activityFields: string[] = [
  'backgroundOnly',
  'backgroundIds',
  'backgroundTurnId',
  'activityStatusAt',
  'codexDisplayState',
];
function restore(
  agent: import('../../domain/types').AgentSnapshot,
  value: any,
) {
  const native: boolean = agent.backend === 'herdr',
    authoritative: string[] = [...activityFields, 'runId'];
  for (const [field, item] of Object.entries(value))
    if (
      !(native && authoritative.includes(field)) &&
      (!activityFields.includes(field) ||
        value.activityStatusAt === agent.statusAt)
    )
      (agent as Record<string, any>)[field] = item;
  if (!native && value.activityStatusAt !== agent.statusAt) {
    agent.codexDisplayState = null;
    agent.backgroundOnly = false;
    agent.backgroundIds = [];
    agent.backgroundTurnId = null;
  }
}
class AgentMetadata {
  private bindingSequence = 0;
  declare b: Record<string, any>;
  declare cache: Map<any, any>;
  declare now: any;
  declare socketFor: any;
  declare footer: any;
  declare settings: any;
  declare connect: any;
  /** Agents whose last read found no session ID in their own footer. */
  declare missing: Set<string>;
  declare notices: Map<string, string>;
  constructor(bridge: Record<string, any>, dependencies: any = {}) {
    this.b = bridge;
    this.cache = new Map();
    this.missing = new Set();
    this.notices = new Map();
    this.now = dependencies.now || Date.now;
    this.socketFor = dependencies.socketFor || socketFor;
    this.footer = dependencies.footer || readIdentity;
    this.settings = dependencies.settings || readPermissionSettings;
    this.connect =
      dependencies.connect ||
      ((async (endpoint: { socket: string }) => {
        const rpc: DaemonRpc = new DaemonRpc(endpoint.socket);
        try {
          await rpc.connect();
          return rpc;
        } catch (error: unknown) {
          rpc.close();
          throw error;
        }
      }) as (endpoint: { socket: string }) => Promise<DaemonRpc>);
  }
  hydrate(agents: import('../../domain/types').AgentSnapshot[]) {
    for (const agent of agents) {
      if (agent.app !== 'codex') continue;
      const cached: any = this.cache.get(key(agent));
      if (cached) restore(agent, cached.value);
      // Discovery replaces snapshots between metadata reads. Preserve the hint
      // under the same process identity without granting a chat binding.
      agent.footerMissing = this.missing.has(key(agent));
      agent.codexHookNotice = this.notices.get(key(agent));
    }
  }
  async read(agent: import('../../domain/types').AgentSnapshot) {
    const started: any = this.now(),
      endpoint: any = await this.socketFor(agent.pid),
      rpc: any = await this.connect(endpoint);
    try {
      const id: any = await this.footer(this.b, agent);
      const epoch = agent.codexHookEpoch;
      const working = this.b.workingReads && agent.state === 'working';
      let cursor: any = null,
        found: boolean = false;
      for (let page: number = 0; page < 20; page++) {
        const list: any = await rpc.request('thread/loaded/list', {
          limit: 100,
          ...(cursor ? { cursor } : {}),
        });
        if (!Array.isArray(list?.data))
          throw Error('Loaded metadata unavailable');
        if (list.data.includes(id)) {
          found = true;
          break;
        }
        cursor = list.nextCursor;
        if (!cursor) break;
      }
      if (!found) throw Error('Chat not loaded');
      const result: any = await rpc.request('thread/read', {
          threadId: id,
          includeTurns: false,
        }),
        thread: any = result?.thread;
      if (
        (this.b.backend !== 'herdr' && thread?.status?.type === 'notLoaded') ||
        thread?.id !== id ||
        typeof thread.cwd !== 'string' ||
        thread.cwd !== agent.cwd ||
        (!working && (await this.footer(this.b, agent)) !== id)
      )
        throw Error('Chat identity changed');
      let runId: any = null,
        activity: {
          backgroundOnly: boolean;
          backgroundIds: never[];
          backgroundTurnId: null;
          activityStatusAt: string | undefined;
        } = {
          backgroundOnly: false,
          backgroundIds: [],
          backgroundTurnId: null,
          activityStatusAt: agent.statusAt,
        };
      let codexDisplayState: AgentSnapshot['codexDisplayState'] = null;
      const flags = thread.status?.activeFlags;
      if (this.b.backend !== 'herdr' && agent.state !== 'blocked') {
        if (thread.status?.type === 'systemError') codexDisplayState = 'error';
        else if (
          thread.status?.type === 'active' &&
          Array.isArray(flags) &&
          flags.includes('waitingOnUserInput')
        )
          codexDisplayState = 'waiting';
      }
      if (
        this.b.backend !== 'herdr' &&
        (thread.status?.type === 'active' || agent.state === 'working')
      )
        try {
          const turn: {
            id: any;
            status: any;
          } = await latestTurn(rpc, id);
          if (turn.status === 'inProgress' && thread.status?.type === 'active')
            runId =
              flags?.length || (working && !Array.isArray(flags))
                ? null
                : turn.id;
          else {
            if (
              agent.state === 'working' &&
              !codexDisplayState &&
              ['failed', 'interrupted'].includes(turn.status)
            )
              codexDisplayState =
                turn.status === 'failed' ? 'error' : 'interrupted';
            const background: {
              backgroundOnly: boolean;
              backgroundIds: string[];
              backgroundTurnId: any;
            } | null = await backgroundState(rpc, id, thread, turn);
            if (background && (await this.footer(this.b, agent)) === id) {
              Object.assign(activity, background);
              codexDisplayState = null;
            }
          }
        } catch {}
      // On Mac the same proof also authorizes Interrupt. Bracket the turn
      // as well as the thread and reject a switch of identity source.
      if (
        working &&
        ((await this.footer(this.b, agent)) !== id ||
          agent.codexHookEpoch !== epoch)
      )
        throw Error('Chat identity changed');
      let collaborationMode: any = null,
        reviewer: any = null;
      if (thread.status?.type === 'idle')
        try {
          const settings: any = await this.settings(rpc, id);
          if (
            settings.cwd === agent.cwd &&
            (await this.footer(this.b, agent)) === id
          ) {
            if (['plan', 'default'].includes(settings.collaborationMode?.mode))
              collaborationMode = settings.collaborationMode.mode;
            if (['user', 'auto_review'].includes(settings.reviewer))
              reviewer = settings.reviewer;
          }
        } catch {}
      return {
        chatId: id,
        codexHookEpoch: agent.codexHookEpoch,
        chatName:
          typeof thread.name === 'string' && thread.name.trim()
            ? thread.name.trim()
            : this.b.backend === 'herdr' && agent.chatName
              ? agent.chatName
              : 'Untitled chat',
        project:
          this.b.config.projectAliases?.[thread.cwd] ||
          path.basename(thread.cwd) ||
          agent.project,
        model: typeof thread.model === 'string' ? thread.model : null,
        effort:
          typeof thread.reasoningEffort === 'string'
            ? thread.reasoningEffort
            : null,
        collaborationMode,
        reviewer,
        runId,
        ...activity,
        codexDisplayState,
        metadataAt: started,
      };
    } finally {
      rpc.close();
    }
  }
  async refresh(
    agents: import('../../domain/types').AgentSnapshot[],
    force: any = false,
  ) {
    const live: Set<string> = new Set(agents.map(key));
    for (const id of this.cache.keys())
      if (!live.has(id)) this.cache.delete(id);
    for (const id of this.missing) if (!live.has(id)) this.missing.delete(id);
    for (const id of this.notices.keys())
      if (!live.has(id)) this.notices.delete(id);
    this.hydrate(agents);
    for (const agent of agents) {
      if (
        agent.app !== 'codex' ||
        (agent.backend === 'herdr' && agent.nativeVerified !== true)
      )
        continue;
      const id: string = key(agent),
        cached: any = this.cache.get(id),
        now: any = this.now(),
        ttl: any = this.b.config.metadataRefreshMs ?? 4000;
      if (
        !force &&
        cached &&
        now - cached.at < ttl &&
        cached.statusAt === agent.statusAt
      ) {
        restore(agent, cached.value);
        agent.footerMissing = this.missing.has(id);
        continue;
      }
      // Rendering hydrates discovery snapshots while these reads await I/O.
      // Keep identity evidence private until the complete read is published.
      const candidate = { ...agent, codexHookNotice: undefined };
      try {
        const value: {
          metadataAt: any;
          codexBindingEpoch?: number;
          backgroundOnly: boolean;
          backgroundIds: never[];
          backgroundTurnId: null;
          activityStatusAt: string | undefined;
          chatId: any;
          chatName: any;
          project: any;
          model: any;
          effort: any;
          collaborationMode: any;
          reviewer: any;
          runId: any;
        } = await this.read(candidate);
        // A newer Mac press owns the cache once it has replaced this read.
        this.b.checkSource?.();
        if (this.b.backend !== 'herdr' && value.chatId) {
          value.codexBindingEpoch =
            cached?.value.chatId === value.chatId
              ? cached.value.codexBindingEpoch
              : ++this.bindingSequence;
        }
        this.cache.set(id, { at: now, statusAt: agent.statusAt, value });
        if (candidate.codexHookNotice)
          this.notices.set(id, candidate.codexHookNotice);
        else this.notices.delete(id);
        restore(agent, value);
        agent.codexHookNotice = this.notices.get(id);
        this.missing.delete(id);
        agent.footerMissing = false;
      } catch (error: unknown) {
        this.b.checkSource?.();
        if (candidate.codexHookNotice)
          this.notices.set(id, candidate.codexHookNotice);
        else this.notices.delete(id);
        // Only a footer without an ID earns the key hint; other failures
        // (daemon, Rex reads) keep the generic fail-closed behaviour.
        if (
          this.b.backend !== 'herdr' &&
          (error as Error & { code?: string }).code === 'FOOTER_MISSING'
        )
          this.missing.add(id);
        else this.missing.delete(id);
        agent.footerMissing = this.missing.has(id);
        if (cached) {
          cached.value = {
            ...cached.value,
            ...(this.b.backend !== 'herdr' && {
              chatId: null,
              runId: null,
              codexDisplayState: null,
              codexHookEpoch: undefined,
              codexBindingEpoch: undefined,
            }),
            backgroundOnly: false,
            backgroundIds: [],
            backgroundTurnId: null,
          };
          restore(agent, cached.value);
        } else if (this.b.backend !== 'herdr' || !agent.chatName)
          agent.chatName = 'Name unavailable';
        agent.codexHookNotice = this.notices.get(id);
      }
    }
    return agents;
  }
}
module.exports = { AgentMetadata };

export { AgentMetadata };
