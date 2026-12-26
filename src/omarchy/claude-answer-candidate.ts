import { createHash } from 'node:crypto';
import { readClaudeAsk } from '../agents/claude/permission-request';
import { parse } from '../schemas';
import { matchWindow, type ClientWindow, type ProcessAgent } from './proc';

/** Facts returned only after the native accepted-socket proof succeeds. */
export interface PeerProof {
  uid: number;
  pid: number;
  parentPid: number;
  parentStart: string;
  terminalSession: number;
}
export interface ClaudeWaitRecord {
  provider: 'claude';
  epoch: string;
  session: string;
  pid: number;
  start: string;
  request: string | null;
  requestTool?: string;
  kind: 'permission' | 'question' | null;
}
export interface HookRequest {
  /** Held hook bytes are parsed in memory and never retained by the candidate. */
  raw: Buffer;
}
export interface ForegroundEvidence {
  instance: string;
  revision: number;
  active: string | null;
  windows: ClientWindow[];
  agents: ProcessAgent[];
}
export interface BoundClaudeRequest {
  readonly id: string;
  readonly session: string;
  readonly tool: string;
  readonly pid: number;
  readonly start: string;
  readonly footPid: number;
  readonly footStart: string;
  readonly instance: string;
  readonly revision: number;
  readonly window: string;
}

const toolDigest = (id: string) =>
  createHash('sha256').update(id).digest('hex');

/**
 * Fixture candidate for one terminal PermissionRequest. It carries no request
 * text and has no UI or answer route. Every ambiguity returns no candidate.
 */
export function bindClaudeRequest(
  peer: PeerProof,
  hook: HookRequest,
  record: ClaudeWaitRecord,
  status: { session: string; pid: number; cwd: string; state: string },
  foreground: ForegroundEvidence,
  uid: number,
): BoundClaudeRequest | undefined {
  let event: ReturnType<typeof parse<'omarchyHook'>>;
  let ask: ReturnType<typeof readClaudeAsk>;
  try {
    event = parse('omarchyHook', hook.raw);
    ask = readClaudeAsk(hook.raw);
  } catch {
    return;
  }
  if (
    peer.uid !== uid ||
    peer.pid < 2 ||
    peer.parentPid !== record.pid ||
    peer.parentStart !== record.start ||
    event.hook_event_name !== 'PermissionRequest' ||
    event.session_id !== record.session ||
    status.session !== record.session ||
    status.pid !== record.pid ||
    status.state !== 'waiting' ||
    record.provider !== 'claude' ||
    record.kind !== 'permission' ||
    !record.request ||
    !record.requestTool ||
    !event.tool_use_id ||
    !ask ||
    ask.kind !== 'approval' ||
    toolDigest(event.tool_use_id) !== record.requestTool
  )
    return;
  const matches = foreground.agents.filter(
    (agent) =>
      agent.provider === 'claude' &&
      agent.pid === record.pid &&
      agent.start === record.start &&
      agent.session === peer.terminalSession &&
      agent.cwd === status.cwd,
  );
  if (matches.length !== 1) return;
  const agent = matches[0];
  const terminal = agent.terminal;
  if (
    !terminal ||
    terminal.type !== 'foot' ||
    (!terminal.single && !terminal.tag) ||
    terminal.pid < 2 ||
    !terminal.start ||
    peer.terminalSession < 1
  )
    return;
  const match = matchWindow(agent, foreground.windows);
  if (
    !match ||
    match.window.stableId !== foreground.active ||
    !match.window.mapped ||
    match.window.hidden ||
    foreground.windows.filter(
      (window) => window.stableId === match.window.stableId,
    ).length !== 1
  )
    return;
  return Object.freeze({
    id: record.request,
    session: record.session,
    tool: record.requestTool,
    pid: record.pid,
    start: record.start,
    footPid: terminal.pid,
    footStart: terminal.start,
    instance: foreground.instance,
    revision: foreground.revision,
    window: match.window.stableId,
  });
}

/** A press-time capture remains valid only for the same request and window. */
export function sameBoundRequest(
  captured: BoundClaudeRequest,
  current: BoundClaudeRequest | undefined,
): boolean {
  return (
    !!current &&
    captured.id === current.id &&
    captured.session === current.session &&
    captured.tool === current.tool &&
    captured.pid === current.pid &&
    captured.start === current.start &&
    captured.footPid === current.footPid &&
    captured.footStart === current.footStart &&
    captured.instance === current.instance &&
    captured.revision === current.revision &&
    captured.window === current.window
  );
}

/**
 * Fixture candidate for single-use dispatch. Production has no instance of
 * this class; any eventual port must call it inside the existing deliver().
 */
export class OmarchyClaudeAnswerPermits {
  readonly #unused = new WeakSet<BoundClaudeRequest>();

  capture(
    peer: PeerProof,
    hook: HookRequest,
    record: ClaudeWaitRecord,
    status: { session: string; pid: number; cwd: string; state: string },
    foreground: ForegroundEvidence,
    uid: number,
  ): BoundClaudeRequest | undefined {
    const candidate = bindClaudeRequest(
      peer,
      hook,
      record,
      status,
      foreground,
      uid,
    );
    if (!candidate) return;
    this.#unused.add(candidate);
    return candidate;
  }

  async deliverOnce<T>(
    captured: BoundClaudeRequest,
    current: BoundClaudeRequest | undefined,
    deliver: (target: BoundClaudeRequest) => Promise<T>,
  ): Promise<T> {
    if (!this.#unused.has(captured) || !sameBoundRequest(captured, current))
      throw Error('Request changed');
    // Consume before I/O. A throw or timeout never makes this candidate usable.
    this.#unused.delete(captured);
    return deliver(captured);
  }
}
