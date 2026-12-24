import type { AgentSnapshot } from '../domain/types';

const INTERVAL = 2000;
const MISSES = 7;

/**
 * Decides when a pane is worth another clipboard copy. With several attached
 * sessions, Rex does not report which one its window shows, and only a new copy
 * proves that a reply was seen. Copies stop once a pane was in view for the
 * dwell, and back off while another pane is in view.
 */
export class MacRexSight {
  #seen = new Set<string>();
  #waiting = '';
  #misses = 0;
  #next = 0;
  #view?: { key: string; since: number; copies: number };

  #key(a: AgentSnapshot) {
    return JSON.stringify([a.session, a.block, a.pid, a.state, a.statusAt]);
  }

  /** Rex left the front, so the next arrival starts again. */
  away() {
    this.#waiting = '';
    this.#view = undefined;
  }

  /** A press asks for a new look now, whatever came before. */
  again(agents: AgentSnapshot[]) {
    this.#waiting = '';
    for (const agent of agents) this.#seen.delete(this.#key(agent));
  }

  /** Whether the last copy showed this agent in its present state. */
  views(agent: AgentSnapshot) {
    return this.#view?.key === this.#key(agent);
  }

  /** `agents` holds every pane, and `inView` those that Rex could be showing. */
  wants(agents: AgentSnapshot[], inView: AgentSnapshot[], now: number) {
    const waits = (a: AgentSnapshot) =>
      !!a.statusAt && (a.state === 'done' || a.state === 'blocked');
    if (this.#view && this.#seen.has(this.#view.key)) this.#view = undefined;
    const live = new Set(agents.filter(waits).map((a) => this.#key(a)));
    for (const key of this.#seen) if (!live.has(key)) this.#seen.delete(key);
    const waiting = inView
      .filter(waits)
      .map((a) => this.#key(a))
      .filter((key) => !this.#seen.has(key))
      .sort();
    if (!waiting.length) {
      this.away();
      return false;
    }
    const signature = JSON.stringify(waiting);
    if (signature !== this.#waiting) {
      this.#waiting = signature;
      this.#misses = this.#next = 0;
    }
    return this.#misses < MISSES && now >= this.#next;
  }

  /** Records a copy, and says whether it shows an agent that waits. */
  saw(agent: AgentSnapshot | undefined, now: number) {
    const key = agent && this.#key(agent);
    if (!key || !(JSON.parse(this.#waiting) as string[]).includes(key)) {
      this.#view = undefined;
      this.#next = now + INTERVAL * 2 ** ++this.#misses;
      return false;
    }
    if (this.#view?.key !== key) this.#view = { key, since: now, copies: 0 };
    this.#view.copies++;
    this.#misses = 0;
    // One copy more than the dwell needs, as its clock starts a little later.
    if (this.#view.copies > 2 && now - this.#view.since >= INTERVAL)
      this.#seen.add(key);
    return true;
  }
}
