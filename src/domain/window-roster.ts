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
/** An agent's own key and Attention go to the agent they name, whichever app is
 * in front. Next and Previous start from the agent in front. */
export const namesAgent = (action: string): boolean =>
  action === 'tile' || action === 'attention';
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
  /** The pane or chat in view in the agent's app, even behind another app. The
   * agent's own key works from anywhere, so it skips it. */
  viewStamp?: string;
  /** Also checked before navigation, but not before a row three key. */
  navigationStamp?: string;
  project: string;
  /** The name of the agent's folder, when it is known apart from the title. */
  folder?: string;
  nickname?: string;
  surface?: 'app' | 'chat' | 'work';
  /** The Rex session or Herdr space that holds the agent's pane. */
  place?: { id: string; name?: string };
  /** When its finished reply arrived, in epoch milliseconds, if that is known. */
  doneAt?: number;
};
export interface WindowObservation {
  groupByApp: boolean;
  /** Terminal apps whose own key opens to their sessions or spaces. */
  nestedApps?: ReadonlySet<WindowApp>;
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
  /** The app window in front, for dictation alone. It has no key when the chat on
   * screen has none, or when the app does not say which chat that is. */
  front?: WindowAgent;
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
  /** Its session or space, or empty in an app that has neither. */
  place: string;
  /** Its folder when last read, so an unavailable agent still sorts. */
  project: string;
  /** Which observation first had this agent. */
  since: number;
}
/** What the Sort key can order by, in the order that it offers them (ADR 0011). */
export const sortOrders = [
  'app',
  'project',
  'session',
  'space',
  'status',
  'oldest',
  'youngest',
  'done',
] as const;
export type SortOrder = (typeof sortOrders)[number];
/** What a terminal app calls the places that hold its agents. */
const placeKinds: Partial<Record<WindowApp, 'session' | 'space'>> = {
  rex: 'session',
  herdr: 'space',
};
/** One group key: its most urgent agent, how many are live, and the focus dot. */
export interface RowGroup {
  /** The app, or the session or space inside the open app. */
  id: string;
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
const names = new Intl.Collator('en', { sensitivity: 'base', numeric: true });
/** By name, with unnamed ones last. */
const byName = (a = '', b = '') =>
  a && b ? names.compare(a, b) : Number(!a) - Number(!b);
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
  /** The open app's session or space whose agents show, or null for their list. */
  place: string | null = null;
  /** The open app is grouped by its sessions or spaces. Only a press adds or
   * removes this level, so a new session cannot replace the row. */
  nested = false;
  /** What the row was last sorted by. The Sort key offers the next one. */
  sorted: SortOrder | null = null;
  /** The agent window focused most recently; Next continues from it. */
  lastAgent: string | null = null;
  snapshot?: WindowObservation;
  readonly captions = new Map<string, Caption>();
  readonly #numbers = new Map<string, number>();
  readonly #duplicates = new Set<string>();
  /** The name of each session and space. Without one it keeps its number. */
  readonly #places = new Map<
    string,
    { app: WindowApp; number: number; name?: string }
  >();
  #observations = 0;

  observe(next: WindowObservation): void {
    if (this.snapshot && this.snapshot.instance !== next.instance) {
      this.slots = [];
      this.page = 0;
      this.lastAttention = this.lastAgent = this.sorted = null;
      this.close();
      this.#places.clear();
      this.captions.clear();
      this.#numbers.clear();
      this.#duplicates.clear();
    }
    if (this.snapshot && this.snapshot.groupByApp !== next.groupByApp) {
      this.page = 0;
      this.close();
    }
    this.snapshot = next;
    this.#observations++;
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
        slot.place = this.locate(slot.agent);
        slot.project = slot.agent.folder ?? '';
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
        place: this.locate(agent),
        project: agent.folder ?? '',
        since: this.#observations,
      });
      this.label(agent);
    }
    this.lastAgent = this.focused?.id ?? this.lastAgent;
  }
  private locate(agent: WindowAgent): string {
    const { id = '', name } = agent.place ?? {};
    if (!id) return '';
    const known = this.#places.get(id);
    if (known) known.name = name || known.name;
    else {
      const app = appOf(agent);
      const others = [...this.#places.values()].filter((p) => p.app === app);
      this.#places.set(id, { app, number: others.length + 1, name });
    }
    return id;
  }
  /** A session or space by its own name, or by the order in which it appeared. */
  placeName(id: string): string {
    const place = this.#places.get(id);
    if (!place) return '';
    const { app, name, number } = place;
    return (
      name || (placeKinds[app] === 'space' ? 'Space ' : 'Session ') + number
    );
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
  /** Row 1 lists apps, or an app's sessions or spaces, instead of agents. */
  get listing(): boolean {
    return (
      this.grouped &&
      (this.open === null || (this.nested && this.place === null))
    );
  }
  get apps(): WindowApp[] {
    return [...new Set(this.slots.map((slot) => slot.app))];
  }
  private places(app: WindowApp): string[] {
    return [
      ...new Set(
        this.slots.flatMap((slot) => (slot.app === app ? slot.place : [])),
      ),
    ];
  }
  /** Grouping has something to show: several apps, sessions or spaces. */
  get canGroup(): boolean {
    const { apps } = this;
    return apps.length > 1 || apps.some((app) => this.places(app).length > 1);
  }
  /** The groups that the row lists, if it does. */
  get groups(): string[] {
    if (!this.listing) return [];
    return this.open === null ? this.apps : this.places(this.open);
  }
  /** The agent slots row 1 pages through: all of them, or the open group's. */
  get row(): Slot[] {
    return this.grouped && this.open
      ? this.slots.filter(
          (slot) =>
            slot.app === this.open &&
            (this.place === null || slot.place === this.place),
        )
      : this.slots;
  }
  /** Back to the app list. */
  close(): void {
    this.open = this.place = null;
    this.nested = false;
  }
  /** The open app has several sessions or spaces to group by. */
  get nestable(): boolean {
    return this.open !== null && this.places(this.open).length > 1;
  }
  /** What the open app calls them. */
  get placeKind(): 'session' | 'space' | undefined {
    return this.open === null ? undefined : placeKinds[this.open];
  }
  /** Shows an app's agents, or its sessions or spaces if it is grouped by them. */
  enter(app: WindowApp): void {
    this.open = app;
    this.nest(this.snapshot?.nestedApps?.has(app) === true);
  }
  /** Groups the open app by session or space, or shows all its agents. */
  nest(on: boolean): void {
    this.nested = on && this.nestable;
    this.place = null;
    this.page = 0;
  }
  /** One level up, on the page with the group that was open. */
  back(): void {
    const { place, open } = this;
    if (place !== null) this.place = null;
    else this.close();
    const left = this.groups.indexOf(place ?? open ?? '');
    this.page = Math.floor(Math.max(0, left) / 5);
  }
  get pages(): number {
    const { length } = this.listing ? this.groups : this.row;
    return Math.max(1, Math.ceil(length / 5));
  }
  /** Keys with a live agent that the current page leaves out. */
  get offPage(): number {
    const live = this.listing
      ? this.groups.map((id) => this.group(id).count > 0)
      : this.row.map((slot) => !!slot.agent);
    return live.filter(
      (present, index) => present && Math.floor(index / 5) !== this.page,
    ).length;
  }
  /** One of `groups`. */
  group(id: string): RowGroup {
    const slots = this.row.filter(
      (slot) => (this.open === null ? slot.app : slot.place) === id,
    );
    const agents = slots.flatMap((slot) => slot.agent ?? []);
    return {
      id,
      app: this.open ?? (id as WindowApp),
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
   * Turn to the page holding an agent. A list stays open unless `open` asks
   * for the agent itself; an open app, session or space follows the agent.
   */
  reveal(id: string, open: boolean): void {
    const slot = this.slots.find((slot) => slot.id === id);
    if (!slot) return;
    if (this.grouped && (open || this.open)) {
      const list = !open && this.listing;
      if (this.open !== slot.app) this.enter(slot.app);
      if (this.nested) this.place = list ? null : slot.place;
    }
    const index = this.listing
      ? this.groups.indexOf(this.open === null ? slot.app : slot.place)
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
    if (this.place !== null && !this.row.length) this.place = null;
    if (this.open && !this.row.length) this.close();
    this.page = Math.min(this.page, this.pages - 1);
    return true;
  }
  /** The slots that a sort may exchange: the view's own, or each app's in the
   * app list, whose keys stay in place. */
  private get sortable(): Slot[][] {
    return this.grouped && this.open === null
      ? this.apps.map((app) => this.slots.filter((slot) => slot.app === app))
      : [this.row];
  }
  /** What the Sort key would sort by now, or nothing with nothing to sort. */
  get nextSort(): SortOrder | undefined {
    const parts = this.sortable.filter((slots) => slots.length > 1);
    if (!parts.length) return undefined;
    const spread = (kind: 'session' | 'space') =>
      parts.some(
        ([first, ...rest]) =>
          placeKinds[first.app] === kind &&
          rest.some((slot) => slot.place !== first.place),
      );
    const useful = (order: SortOrder) => {
      switch (order) {
        case 'app':
          return !this.grouped && this.apps.length > 1;
        case 'project':
          return this.grouped;
        case 'session':
        case 'space':
          return this.grouped && spread(order);
        case 'status':
        case 'oldest':
        case 'youngest':
        case 'done':
          return true;
      }
    };
    const from = this.sorted ? sortOrders.indexOf(this.sorted) + 1 : 0;
    return [...sortOrders.slice(from), ...sortOrders.slice(0, from)].find(
      useful,
    );
  }
  /** Sorts once. Later changes move no key, and equal agents keep their order. */
  sort(order: SortOrder, appName: (app: WindowApp) => string): void {
    const urgency = ({ agent }: Slot) =>
      agent ? URGENCY[agent.state] : URGENCY.unknown + 1;
    const wait = ({ agent }: Slot) =>
      agent?.state === 'done' ? (agent.doneAt ?? Number.MAX_VALUE) : Infinity;
    const place = (slot: Slot) => slot.place && this.placeName(slot.place);
    const compare = (a: Slot, b: Slot): number => {
      switch (order) {
        case 'app':
          return byName(appName(a.app), appName(b.app));
        case 'project':
          return byName(a.project, b.project);
        case 'session':
        case 'space':
          return placeKinds[a.app] === order ? byName(place(a), place(b)) : 0;
        case 'status':
          return urgency(a) - urgency(b);
        case 'oldest':
          return a.since - b.since;
        case 'youngest':
          return b.since - a.since;
        case 'done':
          // Infinity minus itself is no number.
          return wait(a) === wait(b) ? 0 : wait(a) - wait(b);
      }
    };
    const slots = [...this.slots];
    for (const part of this.sortable) {
      const places = part.map((slot) => this.slots.indexOf(slot));
      for (const [n, slot] of part.toSorted(compare).entries())
        slots[places[n]] = slot;
    }
    this.slots = slots;
    this.sorted = order;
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
