import { streamLines } from '../../platform/exec.ts';
import { discoverRex } from '../../platform/paths.ts';
import { parse } from '../../schemas';

export interface EventPorts {
  discover: typeof discoverRex;
  stream: typeof streamLines;
  now: () => number;
  setTimeout: (fire: () => void, ms: number) => unknown;
  clearTimeout: (timer: unknown) => void;
}
const defaultPorts: EventPorts = {
  discover: discoverRex,
  stream: streamLines,
  now: Date.now,
  setTimeout: (fire, ms) => setTimeout(fire, ms),
  clearTimeout: (timer) => clearTimeout(timer as NodeJS.Timeout),
};

/** Session events after which a key can show something else. Events about
 * clients are left out, because DeckShep's own reads connect clients. So is
 * `session_view_changed`, which follows almost every other event. */
const SESSION_EVENTS = new Set([
  'active_window_changed',
  'block_closed',
  'block_created',
  'session_created',
  'session_destroyed',
  'session_label_changed',
  'window_closed',
  'window_created',
]);
/** `title_changed` is left out: agents animate their titles, and the regular
 * check picks the new name up. */
const TERMINAL_EVENTS = new Set([
  'child_exited',
  'process_changed',
  'program_status_changed',
  'program_status_removed',
]);
/** Several events belong to one change, so wait a moment for the rest. */
const SETTLE_MS = 40;
/** Busy agents report often. The pause after each look bounds the Rex commands
 * and leaves room for a press. */
const GAP_MS = 1000;
const MAX_LINE = 1e6;
const MAX_REPORTS = 1000;
const RETRY_MS = 2000;
const MAX_RETRY_MS = 60_000;
/** A stream that lasted this long worked, so its end is not a refusal. */
const STEADY_MS = 30_000;

interface Following {
  rexPath: string;
  stop?: () => void;
  startedAt?: number;
}

/** Listens to Rex and says when to look again (docs/agents/architecture.md).
 * An event is only a reason to read. It is never evidence about a pane, moves no
 * dot and permits no input. The regular check stays authoritative, so a lost
 * event or stream only makes an update slower. */
export class RexEvents {
  #following?: Following;
  #failures = 0;
  #retryAt = -Infinity;
  #timer?: unknown;
  #lookedAt = -Infinity;
  /** The look under way, and whether something changed since it began. */
  #look?: { again: boolean };
  /** Programs whose last report was **Working**. They repeat it as they work. */
  readonly #working = new Map<string, string>();
  constructor(
    /** Settles when the look is over. */
    private readonly changed: () => unknown,
    private readonly ports: EventPorts = defaultPorts,
  ) {}

  /** Call with every regular check: it also restarts an ended stream. */
  follow(rexPath: string): void {
    if (this.#following?.rexPath === rexPath) return;
    if (this.#following) this.stop();
    if (this.ports.now() < this.#retryAt) return;
    const following: Following = { rexPath };
    this.#following = following;
    void this.#start(following).catch(() => this.#ended(following));
  }

  stop(): void {
    this.#following?.stop?.();
    this.#following = undefined;
    this.#failures = 0;
    this.#retryAt = -Infinity;
    this.#working.clear();
    if (this.#timer) this.ports.clearTimeout(this.#timer);
    this.#timer = undefined;
    this.#look = undefined;
  }

  async #start(following: Following) {
    const { binary } = await this.ports.discover(following.rexPath);
    if (this.#following !== following) return;
    following.startedAt = this.ports.now();
    following.stop = this.ports.stream(
      binary,
      ['--autostart=false', '--timeout', '2s', 'events', '--all', '--json'],
      {
        line: (text) => {
          if (this.#following === following && this.#matters(text))
            this.#tell();
        },
        ended: () => this.#ended(following),
        maxLine: MAX_LINE,
      },
    ).stop;
  }

  #ended(following: Following) {
    if (this.#following !== following) return;
    this.#following = undefined;
    // Without the stream a report can be missed, so none counts as a repeat.
    this.#working.clear();
    const now = this.ports.now();
    if (now - (following.startedAt ?? now) >= STEADY_MS) this.#failures = 0;
    this.#retryAt =
      now + Math.min(MAX_RETRY_MS, RETRY_MS * 2 ** this.#failures++);
  }

  #matters(text: string): boolean {
    let event;
    try {
      event = parse('rexEvent', text);
    } catch {
      return false;
    }
    if (event.type !== 'session_event') return SESSION_EVENTS.has(event.type);
    const inner = event.payload?.event;
    if (!inner) return false;
    if (!('payload' in inner)) return SESSION_EVENTS.has(inner.type);
    const { block_id: block, creator_name: creator, name } = inner.payload;
    if (creator !== 'com.superlogical.terminal' || !TERMINAL_EVENTS.has(name))
      return false;
    const { id, record } = inner.payload.payload ?? {};
    if (name !== 'program_status_changed') {
      // The same report means something new after its program went away.
      for (const key of this.#working.keys())
        if (key.startsWith(block + '\n')) this.#working.delete(key);
      return true;
    }
    if (id === undefined || !record) return true;
    const key = block + '\n' + id;
    const owner = String(record.owner?.pid);
    // Only this repeat changes no key. A second question or reply is news.
    if (record.state === 'working' && this.#working.get(key) === owner)
      return false;
    if (this.#working.size >= MAX_REPORTS) this.#working.clear();
    if (record.state === 'working') this.#working.set(key, owner);
    else this.#working.delete(key);
    return true;
  }

  #tell() {
    if (this.#look) this.#look.again = true;
    if (this.#look || this.#timer) return;
    const wait = Math.max(
      SETTLE_MS,
      this.#lookedAt + GAP_MS - this.ports.now(),
    );
    this.#timer = this.ports.setTimeout(() => {
      this.#timer = undefined;
      void this.#run();
    }, wait);
  }

  async #run() {
    const look = { again: false };
    this.#look = look;
    try {
      await this.changed();
    } catch {
      // The regular check reports what is wrong with Rex.
    }
    this.#lookedAt = this.ports.now();
    if (this.#look !== look) return;
    this.#look = undefined;
    if (look.again) this.#tell();
  }
}
