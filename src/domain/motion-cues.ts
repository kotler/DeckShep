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
  /** The last requests or replies that had an ID, and the state they stood for. */
  asked: { state: WindowActivity['state']; ids: string[] } | null;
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
/** Rex may know only the time of a status, and Herdr's numbers are DeckShep's own count.
 * Either can change while the request is still the same. */
const names = (id: string) => !/^(\d+$|\d{4}-\d\d-\d\dT)/.test(id);
/** An app's key can stand for several chats, whose IDs then come as one list. */
function members(id: string): string[] {
  if (!id.startsWith('[')) return [id];
  try {
    const list: unknown = JSON.parse(id);
    return Array.isArray(list) ? list.map(String) : [id];
  } catch {
    return [id];
  }
}

/** Tells what is new since the last reading. It draws and sends nothing. */
export class MotionCues {
  readonly #known = new Map<string, Known>();

  /** Each new wait, error and finished reply once, most urgent first. An agent in
   * `cached` was not read again, so it may be older than the time nobody watched. */
  observe(agents: readonly Seen[], cached?: ReadonlySet<string>): News[] {
    const news: News[] = [];
    for (const { id, agent } of agents) {
      // A failed reading is no news, and what follows it is compared with what was
      // known before it.
      if (!agent || agent.state === 'unknown') continue;
      const { binding, state, attentionId } = agent;
      const before = this.#known.get(id);
      if (!before && cached?.has(id)) continue;
      const known = before?.binding === binding ? before : undefined;
      const kind = kinds[state];
      const changed = known?.state !== state;
      const ids = attentionId ? members(attentionId) : [];
      const added =
        known?.asked?.state === state
          ? ids.filter((one) => !known.asked!.ids.includes(one))
          : ids;
      if (
        kind &&
        known &&
        (changed
          ? !ids.length || added.length
          : known.asked && added.some(names))
      )
        news.push({ id, kind });
      this.#known.set(id, {
        binding,
        state,
        // Without an ID, a new wait or reply must not be compared with an older one.
        asked: ids.length
          ? { state, ids }
          : kind && changed
            ? null
            : (known?.asked ?? null),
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
