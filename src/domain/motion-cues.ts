import type { AttentionKind } from './navigation';
import type { WindowActivity } from './window-roster';

/** What a key may point out once (ADR 0011): news about an agent, or a finished jump. */
export type CueKind = AttentionKind | 'arrived';

interface Seen {
  id: string;
  /** Undefined while the agent cannot be read. */
  agent?: { binding: string } & WindowActivity;
}
export interface News {
  id: string;
  kind: AttentionKind;
}
interface Known {
  binding: string;
  state: WindowActivity['state'];
  /** The last request or reply that had an ID, with its state. */
  request: string | null;
}
const kinds: Partial<Record<WindowActivity['state'], AttentionKind>> = {
  question: 'waiting',
  approval: 'waiting',
  error: 'error',
  done: 'done',
};
const RANK: Record<CueKind, number> = {
  waiting: 0,
  error: 1,
  done: 2,
  arrived: 3,
};
/** Whether a cue may take the place of one that still runs. Otherwise it is dropped. */
export const outranks = (next: CueKind, running: CueKind) =>
  RANK[next] <= RANK[running];
/** Rex has no ID for a request, only the time of the status, which can change alone. */
const isTime = (id: string) => /^\d{4}-\d\d-\d\dT/.test(id);

/** Tells what is new since the last reading. It draws and sends nothing. */
export class MotionCues {
  readonly #known = new Map<string, Known>();

  /** Each new wait, error and finished reply once, most urgent first. */
  observe(agents: readonly Seen[]): News[] {
    const news: News[] = [];
    for (const { id, agent } of agents) {
      // A failed reading is no news, and what follows it is compared with what was
      // known before it.
      if (!agent || agent.state === 'unknown') continue;
      const { binding, state, attentionId } = agent;
      const known = this.#known.get(id);
      const kind = kinds[state];
      const changed = known?.state !== state;
      const request =
        attentionId === null ? null : JSON.stringify([state, attentionId]);
      if (
        kind &&
        known?.binding === binding &&
        (request === null || request !== known.request) &&
        (changed ||
          (request !== null && known.request !== null && !isTime(attentionId!)))
      )
        news.push({ id, kind });
      this.#known.set(id, {
        binding,
        state,
        // Without an ID, a new wait or reply must not be compared with an older one.
        request:
          request ??
          (known?.binding === binding && !(kind && changed)
            ? known.request
            : null),
      });
    }
    const live = new Set(agents.map(({ id }) => id));
    for (const id of this.#known.keys())
      if (!live.has(id)) this.#known.delete(id);
    return news.sort((a, b) => RANK[a.kind] - RANK[b.kind]);
  }
  /** Nobody watched for a while. What each agent shows next is no news. */
  interrupt(): void {
    this.#known.clear();
  }
}
