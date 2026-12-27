import { randomUUID } from 'node:crypto';
import {
  readClaudeAsk,
  type ClaudeAsk,
} from '../agents/claude/permission-request';
import type { ClaudeWait } from '../agents/claude/keyboard-identity';
import type { ClaudeRequest, ClaudeRequests } from '../app/claude-requests';
import type { ControlEvent, ControlRequest } from './control-socket';

/** Claude in a terminal shares the control socket with the desktop apps. */
export interface TerminalRoute {
  readonly enabled: boolean;
  /** Runs before the sender is checked, so it may only withdraw things. */
  wants(event: ControlEvent): boolean;
  request(request: ControlRequest): void;
}
/** Claude starts the hook as it shows the request. Much later means that
 * something else was on screen first. */
const HOOK_START_MS = 3000;
/** The hook can be faster than Claude's own note that it waits. */
const NOTE_MS = 1000;
/** An earlier request can still be the one on screen for this long: Claude's note
 * can be late for it too. */
const EARLIER_MS = NOTE_MS + 250;
const MAX_SESSIONS = 200;
const MAX_ARRIVALS = 8;

type Arrival = NonNullable<ControlEvent['terminal']>;
interface Held extends ClaudeRequest {
  ask: ClaudeAsk;
  request: ControlRequest;
  arrival: Arrival;
}
interface Session {
  /** When its last requests came, also those of helper agents and those that only
   * Claude can answer. Claude notes one time for as long as any of them waits.
   * Two can come in the same millisecond, so each keeps its own object. */
  arrivals: Arrival[];
  /** A helper agent asked something, and nothing says when that is over. The next
   * prompt lifts this. Claude also sends one when a helper reports back, while
   * another helper can still wait, so `arrivals` has them too. */
  helper: boolean;
  held?: Held;
}

/** A deck profile that answers Claude in a terminal, with its own consent. */
interface Profile {
  allowed: boolean;
  agents: ReadonlySet<number>;
  changed: Parameters<ClaudeRequests['listen']>[0];
}

/** The one request that each Claude in a terminal waits with. */
export class TerminalRequests implements TerminalRoute {
  readonly #sessions = new Map<string, Session>();
  readonly #profiles: Profile[] = [];
  constructor(
    /** Whether DeckShep's Claude control hooks are on. */
    private readonly hooks: () => boolean,
    /** Runs after each look at a profile's consent. The socket follows it. */
    private readonly consented: () => void = () => {},
  ) {}

  /** The requests for one more profile. Withdrawing its consent leaves the
   * others alone. */
  profile(): ClaudeRequests {
    const own: Profile = {
      allowed: false,
      agents: new Set(),
      changed: () => {},
    };
    this.#profiles.push(own);
    const enabled = () => own.allowed && this.enabled;
    return {
      get enabled() {
        return enabled();
      },
      allow: (on) => {
        own.allowed = on;
        if (!on) this.withdraw();
        this.consented();
      },
      follow: (pids) => {
        own.agents = new Set(pids);
      },
      find: (waiting) => (enabled() ? this.find(waiting) : undefined),
      listen: (changed) => {
        own.changed = changed;
      },
    };
  }
  private follows(pid: number): boolean {
    return this.#profiles.some((p) => p.allowed && p.agents.has(pid));
  }
  private changed(...event: Parameters<Profile['changed']>): void {
    for (const profile of this.#profiles)
      if (profile.allowed) profile.changed(...event);
  }
  /** Lets go of what no profile may answer any more. */
  private withdraw(): void {
    if (!this.#profiles.some((p) => p.allowed)) return this.clear();
    for (const session of this.#sessions.values())
      if (session.held && !this.follows(session.held.request.sender.worker.pid))
        this.release(session);
  }
  get enabled(): boolean {
    if (!this.#profiles.some((p) => p.allowed)) return false;
    try {
      if (this.hooks()) return true;
    } catch {
      // Unreadable consent is no consent.
    }
    this.clear();
    return false;
  }
  private clear(): void {
    for (const session of this.#sessions.values()) this.release(session);
    this.#sessions.clear();
  }
  /** Lets Claude go on without an answer from here. */
  private release(session: Session): void {
    const { held } = session;
    session.held = undefined;
    void held?.request.answer();
  }
  private session(id: string): Session {
    const known = this.#sessions.get(id);
    if (known) return known;
    if (this.#sessions.size >= MAX_SESSIONS)
      for (const [old, session] of this.#sessions)
        if (!session.held) {
          this.#sessions.delete(old);
          break;
        }
    const made: Session = { arrivals: [], helper: false };
    this.#sessions.set(id, made);
    return made;
  }

  wants({ name, session: id, terminal, raw }: ControlEvent): boolean {
    if (!terminal || !this.enabled) return false;
    const session = this.session(id);
    if (name === 'PermissionRequest')
      session.arrivals = [...session.arrivals, terminal].slice(-MAX_ARRIVALS);
    if (terminal.helper) {
      if (name === 'PermissionRequest') {
        session.helper = true;
        this.release(session);
      }
      return false;
    }
    switch (name) {
      case 'PermissionRequest':
        // Answering in the terminal does not end the earlier hook.
        this.release(session);
        return !session.helper && !!readClaudeAsk(raw);
      case 'PreToolUse':
        // Another tool can start while this request waits.
        return false;
      case 'UserPromptSubmit':
        session.helper = false;
    }
    this.release(session);
    if (name === 'SessionEnd') this.#sessions.delete(id);
    return false;
  }
  request(request: ControlRequest): void {
    const { terminal, sender, ended } = request;
    const session = this.#sessions.get(request.session);
    const ask = readClaudeAsk(request.raw);
    if (
      !this.enabled ||
      !terminal ||
      !session ||
      !ask ||
      session.helper ||
      // A newer request came while this sender was checked.
      session.arrivals.at(-1) !== terminal ||
      !this.follows(sender.worker.pid)
    )
      return void request.answer();
    const held: Held = {
      id: randomUUID(),
      ask,
      request,
      arrival: terminal,
      ended,
      answer: (output) => request.answer(output),
    };
    session.held = held;
    ended.addEventListener('abort', () => {
      if (session.held === held) session.held = undefined;
      this.changed('ended', sender.worker.pid);
    });
    this.changed('came', sender.worker.pid);
  }

  private find(waiting: ClaudeWait): ClaudeRequest | undefined {
    const session = this.#sessions.get(waiting.session);
    const held = session?.held;
    if (!session || !held || session.helper || held.ended.aborted) return;
    const { worker } = held.request.sender;
    const { arrival } = held;
    const { since } = waiting;
    return worker.pid === waiting.pid &&
      worker.start === waiting.start &&
      since >= arrival.at - HOOK_START_MS &&
      since <= arrival.at + NOTE_MS &&
      !session.arrivals.some(
        (other) => other !== arrival && other.at >= since - EARLIER_MS,
      )
      ? held
      : undefined;
  }
}
