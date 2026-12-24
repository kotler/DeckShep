import { attentionCandidates } from './navigation';

/** Row 2, in the Rex profile's order. */
export const windowControls = [
  'next',
  'page',
  'collapse',
  'group',
  'attention',
] as const;
export type WindowProvider = 'codex' | 'claude';
/** A terminal app that runs agents of either provider. */
export type TerminalApp = 'rex' | 'herdr';
/** What the row groups by: a terminal app, or a provider's own agents. */
export type WindowApp = WindowProvider | TerminalApp;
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
  | {
      state: 'done' | 'error' | 'question' | 'approval';
      attentionId: string | null;
    };
export const appOf = ({
  terminal,
  provider,
}: Pick<WindowAgent, 'terminal' | 'provider'>): WindowApp =>
  terminal ?? provider;
export const focusOnly = { state: 'unknown', attentionId: null } as const;
export type WindowAgent = WindowActivity & {
  id: string;
  binding: string;
  members: string[];
  provider: WindowProvider;
  /** Set when the agent runs in a terminal app rather than its provider's. */
  terminal?: TerminalApp;
  requestDisabled?: boolean;
  pressStamp?: string;
  /** The pane in view. The agent's own key works from any pane, so it skips it. */
  viewStamp?: string;
  /** Also checked before navigation, but not before a row three key. */
  navigationStamp?: string;
  project: string;
  /** The name of the agent's folder, when it is known apart from the title. */
  folder?: string;
  nickname?: string;
  surface?: 'app' | 'chat';
};
export interface WindowObservation {
  groupByApp: boolean;
  instance: string;
  windows: Set<string>;
  focusable: Set<string>;
  active: string | null;
  /** Agents whose present reply or request the source itself proved seen. */
  seen?: ReadonlySet<string>;
  /** Moves the dot. Never proves that a reply was seen. */
  shown?: string | null;
  displayed?: Map<string, string>;
  uncertain?: Set<string>;
  /** Reused observations do not advance a finished reply's dwell. */
  cached?: Set<string>;
  /** Apps that do not report which of their chats is on screen. */
  unconfirmed?: Set<string>;
  /** The chat last used in such an app, which is probably the one shown. */
  used?: Map<string, string>;
  agents: WindowAgent[];
  appAlerts?: WindowAgent[];
  live: Set<string>;
  unmatched: number;
}
interface Slot {
  id: string;
  app: WindowApp;
  members: string[];
  agent?: WindowAgent;
  gap: boolean;
}
/** One app key: its most urgent agent, how many are live, and the focus dot. */
export interface AppGroup {
  app: WindowApp;
  shown?: WindowAgent;
  count: number;
  selected: boolean;
  gap: boolean;
}
/** Most urgent first, as Rex session keys rank them. Ties keep slot order. */
const URGENCY: Record<WindowActivity['state'], number> = {
  question: 0,
  approval: 0,
  error: 1,
  done: 2,
  working: 3,
  ready: 4,
  unknown: 5,
};
/** An app window's key stands for the window, whichever chat it displays. */
function shows(agent: WindowAgent | undefined, active: string | null) {
  return (
    !!agent &&
    agent.id === (agent.surface === 'app' ? active?.split('/')[0] : active)
  );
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
  /** Grouped row only: the app whose agents show, or null for the app list. */
  open: WindowApp | null = null;
  /** The agent window focused most recently; Next continues from it. */
  lastAgent: string | null = null;
  snapshot?: WindowObservation;
  readonly captions = new Map<string, Caption>();
  readonly #numbers = new Map<string, number>();
  readonly #duplicates = new Set<string>();

  observe(next: WindowObservation): void {
    if (this.snapshot && this.snapshot.instance !== next.instance) {
      this.slots = [];
      this.page = 0;
      this.lastAttention = this.lastAgent = this.open = null;
      this.captions.clear();
      this.#numbers.clear();
      this.#duplicates.clear();
    }
    if (this.snapshot && this.snapshot.groupByApp !== next.groupByApp) {
      this.page = 0;
      this.open = null;
    }
    this.snapshot = next;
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
        app: appOf(agent),
        members: agent.members,
        agent,
        gap: false,
      });
      this.label(agent);
    }
    this.lastAgent = this.focused?.id ?? this.lastAgent;
  }
  private label(agent: WindowAgent): void {
    const base =
      agent.project || (agent.provider === 'codex' ? 'Codex' : 'Claude');
    const group = JSON.stringify([appOf(agent), base]);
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
  get grouped(): boolean {
    return this.snapshot?.groupByApp === true;
  }
  /** Row 1 lists apps instead of agents. */
  get listing(): boolean {
    return this.grouped && this.open === null;
  }
  get apps(): WindowApp[] {
    return [...new Set(this.slots.map((slot) => slot.app))];
  }
  /** The agent slots row 1 pages through: all of them, or the open app's. */
  get row(): Slot[] {
    return this.grouped && this.open
      ? this.slots.filter((slot) => slot.app === this.open)
      : this.slots;
  }
  get pages(): number {
    const { length } = this.listing ? this.apps : this.row;
    return Math.max(1, Math.ceil(length / 5));
  }
  /** Keys with a live agent that the current page leaves out. */
  get offPage(): number {
    const live = this.listing
      ? this.apps.map((app) => this.group(app).count > 0)
      : this.row.map((slot) => !!slot.agent);
    return live.filter(
      (present, index) => present && Math.floor(index / 5) !== this.page,
    ).length;
  }
  group(app: WindowApp): AppGroup {
    const slots = this.slots.filter((slot) => slot.app === app);
    const agents = slots.flatMap((slot) => slot.agent ?? []);
    return {
      app,
      shown: agents.toSorted((a, b) => URGENCY[a.state] - URGENCY[b.state])[0],
      count: agents.length,
      selected: agents.some((agent) =>
        shows(agent, this.snapshot?.active ?? null),
      ),
      gap: slots.every((slot) => slot.gap),
    };
  }
  /** The agent in front, or probably in front. Never proof that it was seen. */
  get focused(): WindowAgent | undefined {
    const { active = null, used } = this.snapshot ?? {};
    return (
      this.at(this.snapshot?.shown ?? active) ??
      this.at(used?.get(active ?? '') ?? null)
    );
  }
  /** The agent whose window or chat has focus. */
  at(active: string | null): WindowAgent | undefined {
    return this.slots.find((slot) => shows(slot.agent, active))?.agent;
  }
  /**
   * Turn to the page holding an agent. The app list stays open unless `open`
   * asks for the agent itself; an open app follows the agent into the other.
   */
  reveal(id: string, open: boolean): void {
    const slot = this.slots.find((slot) => slot.id === id);
    if (!slot) return;
    if (this.grouped && (open || this.open)) this.open = slot.app;
    const index = this.listing
      ? this.apps.indexOf(slot.app)
      : this.row.indexOf(slot);
    this.page = Math.floor(index / 5);
  }
  /** The agent before or after the focused one, across every page and app. */
  step(delta: 1 | -1, active: string | null): WindowAgent | undefined {
    const from = this.at(active)?.id ?? this.lastAgent;
    // A Deck only pane can be the starting position, never the destination.
    const agents = this.slots.flatMap((slot) =>
      slot.agent &&
      (slot.id === from || !slot.agent.requestDisabled) &&
      this.snapshot?.focusable.has(slot.id)
        ? slot.agent
        : [],
    );
    if (agents.length < 2) return;
    const index = agents.findIndex((agent) => agent.id === from);
    if (index < 0) return agents.at(delta > 0 ? 0 : -1);
    return agents[(index + delta + agents.length) % agents.length];
  }
  get gaps(): number {
    return this.slots.filter((slot) => slot.gap).length;
  }
  get hasGaps(): boolean {
    return this.gaps > 0;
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
    if (this.open && !this.row.length) this.open = null;
    this.page = Math.min(this.page, this.pages - 1);
    return true;
  }
  attention(active: string | null) {
    const agents = [
      ...this.slots.map((slot) => slot.agent),
      ...(this.snapshot?.appAlerts ?? []),
    ];
    const entries = agents.map((agent) => {
      if (!agent?.attentionId || agent.requestDisabled) return;
      const waiting = agent.state === 'question' || agent.state === 'approval';
      return {
        agent,
        state: waiting ? 'blocked' : agent.state,
        selected: shows(agent, active),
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
      return current && { ...current, here: true, count: 1 };
    }
    const last = agents.findIndex((agent) => agent?.id === this.lastAttention);
    const destination =
      ranked.find((item) => item.kind === first.kind && item.slot > last) ??
      first;
    return { ...destination, here: false, count: ranked.length };
  }
}
