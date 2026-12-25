/** Shep comes only to an agent that has worked this long without a pause. */
export const VISIT_AFTER_MS = 60_000;
/** Between the starts of two visits, on whatever key. */
export const VISIT_GAP_MS = 300_000;
/** Every third visit is the sheep's, on its own. */
const SHEEP_EVERY = 3;

interface Run {
  binding: string;
  /** When the present stretch of work was first seen. */
  since: number | null;
  /** Shep comes once per task, whatever becomes of the visit. */
  visited: boolean;
}
interface Seen {
  id: string;
  /** Undefined while the agent cannot be read. */
  agent?: { binding: string; state: string };
}
/** Decides when Shep may visit, and whom (ADR 0011). It draws and sends nothing. */
export class ShepVisits {
  readonly #runs = new Map<string, Run>();
  #last = -Infinity;
  #count = 0;

  /** Follows how long each agent has worked, whether or not visits are on. */
  observe(slots: readonly Seen[], now: number): void {
    for (const { id, agent } of slots) {
      const run = this.#runs.get(id);
      if (agent?.state === 'working') {
        if (run?.binding === agent.binding) run.since ??= now;
        else
          this.#runs.set(id, {
            binding: agent.binding,
            since: now,
            visited: false,
          });
      } else if (!run) continue;
      // A question or a failed reading interrupts a task without ending it.
      else if (
        !agent ||
        ['question', 'approval', 'unknown'].includes(agent.state)
      )
        run.since = null;
      else this.#runs.delete(id);
    }
    const live = new Set(slots.map(({ id }) => id));
    for (const id of this.#runs.keys())
      if (!live.has(id)) this.#runs.delete(id);
  }
  /** Nobody watched for a while, so no agent is known to have worked all along. */
  interrupt(): void {
    for (const run of this.#runs.values()) run.since = null;
  }
  /** Cheap, so that the caller can skip the rest on most ticks. */
  due(now: number): boolean {
    return now - this.#last >= VISIT_GAP_MS;
  }
  /** The agent that has worked longest, or the first of several in `ids`. */
  pick(ids: readonly string[], now: number): string | undefined {
    if (!this.due(now)) return;
    let best: string | undefined,
      since = now - VISIT_AFTER_MS + 1;
    for (const id of ids) {
      const run = this.#runs.get(id);
      if (run && !run.visited && run.since !== null && run.since < since)
        [best, since] = [id, run.since];
    }
    return best;
  }
  /** Counts a visit as it starts. A visit cut short still counts. Shep's scenes and
   * the sheep's each take turns. */
  start<Scene>(
    id: string,
    now: number,
    shep: readonly Scene[],
    sheep: readonly Scene[],
  ): Scene {
    const run = this.#runs.get(id);
    if (run) run.visited = true;
    this.#last = now;
    const before = Math.floor(this.#count++ / SHEEP_EVERY);
    return this.#count % SHEEP_EVERY === 0
      ? sheep[before % sheep.length]
      : shep[(this.#count - 1 - before) % shep.length];
  }
}
