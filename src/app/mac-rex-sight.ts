import type { AgentSnapshot } from '../domain/types';

const DWELL = 2000;
const MISSES = 7;
/** Time for macOS to bring Rex forward after a press. */
const ARRIVAL = 400;
/** Copies in hand, and how long until another one is allowed. */
const COPIES = 12;
const REFILL = 20_000;

/**
 * Decides when the visible pane is worth another clipboard copy, and which
 * agents were seen. With several attached sessions, Rex does not report which
 * one its window shows, so only new copies prove that a pane was in view for
 * the dwell. Copies stop there, back off while another pane is in view, and
 * are limited over time whatever Rex reports.
 */
export class MacRexSight {
  #seen = new Set<string>();
  #waiting = new Set<string>();
  #misses = 0;
  #next = 0;
  #copies = COPIES;
  #refilled = 0;
  #view?: { key: string; since: number };
  #due = Infinity;

  #key(a: AgentSnapshot) {
    return JSON.stringify([a.session, a.block, a.pid, a.state, a.statusAt]);
  }

  /** Rex left the front, so the next arrival starts again. */
  away() {
    this.#waiting.clear();
    this.#view = undefined;
    this.#due = Infinity;
  }

  /** A press asks for a new look now, whatever came before. */
  again(now: number) {
    this.#due = now + ARRIVAL;
    this.#waiting.clear();
    this.#copies = Math.min(COPIES, this.#copies + 3);
  }

  /** Whether to read before the next timer. Each due time counts once. */
  due(now: number) {
    if (now < this.#due) return false;
    this.#due = Infinity;
    return true;
  }

  /** Whether this state of the agent was in view for the whole dwell. */
  seen(agent: AgentSnapshot) {
    return this.#seen.has(this.#key(agent));
  }

  /** `agents` holds every pane, and `inView` those that Rex could be showing. */
  wants(agents: AgentSnapshot[], inView: AgentSnapshot[], now: number) {
    const waits = (a: AgentSnapshot) =>
      !!a.statusAt && (a.state === 'done' || a.state === 'blocked');
    const live = new Set(agents.filter(waits).map((a) => this.#key(a)));
    for (const key of this.#seen) if (!live.has(key)) this.#seen.delete(key);
    const waiting = new Set(
      inView
        .filter((a) => waits(a) && !this.seen(a))
        .map((a) => this.#key(a))
        .sort(),
    );
    if ([...waiting].join() !== [...this.#waiting].join())
      this.#misses = this.#next = 0;
    this.#waiting = waiting;
    if (!waiting.size) this.#view = undefined;
    const held = this.#view && waiting.has(this.#view.key) && this.#view;
    const earned = Math.floor((now - this.#refilled) / REFILL);
    if (earned > 0) {
      this.#copies = Math.min(COPIES, this.#copies + earned);
      this.#refilled += earned * REFILL;
    }
    if (
      !waiting.size ||
      !this.#copies ||
      this.#misses >= MISSES ||
      now < (held ? held.since + DWELL : this.#next)
    )
      return false;
    this.#copies--;
    this.#due = Infinity;
    return true;
  }

  /** Records the agent in a new copy, or none if it proved nothing. */
  saw(agent: AgentSnapshot | undefined, now: number) {
    const key = agent && this.#key(agent);
    if (!key || !this.#waiting.has(key)) {
      this.#view = undefined;
      this.#next = now + DWELL * 2 ** ++this.#misses;
      return;
    }
    this.#misses = 0;
    if (this.#view?.key !== key) this.#view = { key, since: now };
    if (now - this.#view.since >= DWELL) this.#seen.add(key);
    else this.#due = this.#view.since + DWELL;
  }
}
