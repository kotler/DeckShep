import { attentionCandidates } from './navigation';

export const windowControls = [
  'attention',
  'page',
  'collapse',
  'back',
] as const;
export type WindowProvider = 'codex' | 'claude';
export type PositionMode = 'fixed' | 'dynamic';
export interface WindowRef {
  instance: string;
  stableId: string;
  conversation?: string;
}
export function windowRef(instance: string, id: string): WindowRef {
  const [stableId, conversation] = id.split('/');
  return conversation
    ? { instance, stableId, conversation }
    : { instance, stableId };
}
export function selectionId(target: WindowRef): string {
  return target.conversation
    ? target.stableId + '/' + target.conversation
    : target.stableId;
}
export type WindowActivity =
  | { state: 'ready' | 'working' | 'unknown'; attentionId: null }
  | { state: 'done' | 'error'; attentionId: string | null }
  | { state: 'question' | 'approval'; attentionId: string };
export const focusOnly = { state: 'unknown', attentionId: null } as const;
export type WindowAgent = WindowActivity & {
  id: string;
  binding: string;
  members: string[];
  provider: WindowProvider;
  project: string;
  nickname?: string;
  surface?: 'app' | 'chat';
};
export interface WindowObservation {
  positionMode: PositionMode;
  instance: string;
  windows: Set<string>;
  focusable: Set<string>;
  active: string | null;
  displayed?: Map<string, string>;
  uncertain?: Set<string>;
  agents: WindowAgent[];
  appAlerts?: WindowAgent[];
  live: Set<string>;
  unmatched: number;
}
interface Slot {
  id: string;
  members: string[];
  agent?: WindowAgent;
  gap: boolean;
}
interface Caption {
  base: string;
  group: string;
  number: number;
}
export class WindowRoster {
  slots: Slot[] = [];
  page = 0;
  lastAttention: string | null = null;
  origin: string | null = null;
  snapshot?: WindowObservation;
  readonly captions = new Map<string, Caption>();
  readonly #numbers = new Map<string, number>();
  readonly #duplicates = new Set<string>();

  observe(next: WindowObservation): void {
    if (this.snapshot && this.snapshot.instance !== next.instance) {
      this.slots = [];
      this.page = 0;
      this.lastAttention = this.origin = null;
      this.captions.clear();
      this.#numbers.clear();
      this.#duplicates.clear();
    }
    this.snapshot = next;
    if (this.origin && !next.focusable.has(this.origin)) this.origin = null;
    const byId = new Map(next.agents.map((agent) => [agent.id, agent]));
    const occupied = new Set(this.slots.map((s) => s.id));
    for (const slot of this.slots) {
      // A plain app window occupies its first chat's key as evidence becomes available.
      if (slot.agent?.surface && !byId.has(slot.id)) {
        const window = slot.id.split('/')[0];
        const replacement = next.agents.find(
          (a) =>
            a.surface &&
            a.id.split('/')[0] === window &&
            (a.surface === 'app' || slot.agent?.surface === 'app') &&
            !occupied.has(a.id),
        );
        if (replacement) {
          occupied.delete(slot.id);
          slot.id = replacement.id;
          occupied.add(slot.id);
        }
      }
      slot.agent = byId.get(slot.id);
      if (slot.agent) {
        slot.members = slot.agent.members;
        this.label(slot.agent);
      }
      slot.gap =
        !slot.agent &&
        !next.uncertain?.has(slot.id) &&
        (!next.windows.has(slot.id) ||
          !slot.members.some((key) => next.live.has(key)));
      byId.delete(slot.id);
    }
    for (const agent of byId.values()) {
      this.slots.push({
        id: agent.id,
        members: agent.members,
        agent,
        gap: false,
      });
      this.label(agent);
    }
    if (next.positionMode === 'dynamic' && this.hasGaps) this.collapse();
  }
  private label(agent: WindowAgent): void {
    const base =
      agent.project || (agent.provider === 'codex' ? 'Codex' : 'Claude');
    const group = JSON.stringify([agent.provider, base]);
    if (this.captions.get(agent.id)?.group === group) return;
    const number = (this.#numbers.get(group) ?? 0) + 1;
    this.#numbers.set(group, number);
    if (number > 1) this.#duplicates.add(group);
    this.captions.set(agent.id, { group, base, number });
  }
  caption(id: string): string {
    const nickname = this.slots.find((s) => s.id === id)?.agent?.nickname;
    if (nickname) return nickname;
    const label = this.captions.get(id);
    return label
      ? label.base +
          (this.#duplicates.has(label.group) ? ' ' + label.number : '')
      : '';
  }
  get pages(): number {
    return Math.max(1, Math.ceil(this.slots.length / 5));
  }
  get hasGaps(): boolean {
    return this.slots.some((slot) => slot.gap);
  }
  collapse(): boolean {
    if (this.slots.some((slot) => !slot.agent && !slot.gap)) return false;
    const cursor = this.slots.findIndex(
      (slot) => slot.id === this.lastAttention,
    );
    if (cursor >= 0 && this.slots[cursor].gap)
      this.lastAttention =
        this.slots.slice(0, cursor).findLast((slot) => !slot.gap)?.id ?? null;
    this.slots = this.slots.filter((slot) => !slot.gap);
    this.page = Math.min(this.page, this.pages - 1);
    return true;
  }
  attention(active: string | null) {
    const agents = [
      ...this.slots.map((slot) => slot.agent),
      ...(this.snapshot?.appAlerts ?? []),
    ];
    const entries = agents.map((agent) => {
      if (!agent?.attentionId) return;
      const waiting = agent.state === 'question' || agent.state === 'approval';
      return {
        agent,
        state: waiting ? 'blocked' : agent.state,
        selected:
          agent.id ===
          (agent.surface === 'app' ? active?.split('/')[0] : active),
      };
    });
    const ranked = attentionCandidates(entries);
    const first = ranked[0];
    if (!first) {
      const current = attentionCandidates(
        entries.map((entry) =>
          entry?.selected && entry.agent.surface
            ? { ...entry, selected: false }
            : undefined,
        ),
      )[0];
      return current && { ...current, here: true };
    }
    const last = agents.findIndex((agent) => agent?.id === this.lastAttention);
    const destination =
      ranked.find((item) => item.kind === first.kind && item.slot > last) ??
      first;
    return { ...destination, here: false };
  }
}
