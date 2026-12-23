import { projectAppControls, type AppControlProjection } from './app-controls';
import { appRoster, paneKey } from './app-navigation';
import type {
  AppPaneRef,
  AppPaneStatus,
  AppSelectionSnapshot,
} from './app-selection';
import type { AttentionKind } from './navigation';
import { BANK_SIZE } from './session-groups';
import { spaceIds, spaceTile, type AppSpaceTile } from './space-groups';

type RosterPane = Readonly<
  Omit<AppPaneStatus, 'target'> & { target: Readonly<AppPaneRef> }
>;

export interface AppRosterView {
  readonly available: boolean;
  readonly slots: readonly Readonly<AppPaneRef>[];
  readonly tiles: readonly Readonly<{
    slot: Readonly<AppPaneRef> | undefined;
    pane: RosterPane | undefined;
    /** Set instead of slot and pane while the row lists spaces. */
    space: AppSpaceTile | undefined;
  }>[];
  readonly agents: readonly RosterPane[];
  readonly destinations: Readonly<Record<string, RosterPane | undefined>>;
  readonly attention:
    Readonly<{ agent: RosterPane; kind: AttentionKind }> | undefined;
  /** Pane keys of finished agents already seen in Herdr; they read as idle. */
  readonly viewed: readonly string[];
  /** Agents Attention would visit, its first one included. */
  readonly attentionCount: number;
  readonly appSelected: Readonly<AppPaneRef> | null;
  readonly deckSelected: Readonly<AppPaneRef> | null;
  readonly selected: Readonly<AppPaneRef> | null;
  readonly bank: number;
  readonly banks: number;
  /** Live agents, or live spaces in the list, that are on another page. */
  readonly offPage: number;
  readonly grouped: boolean;
  readonly openSpace: string | null;
  readonly openLabel: string;
  /** Something to group, or grouping to undo. */
  readonly canGroup: boolean;
  /** Closed slots, which Collapse clears. */
  readonly gaps: number;
  readonly canCollapse: boolean;
  readonly layoutKey: string;
}

function copySnapshot(snapshot: AppSelectionSnapshot): AppSelectionSnapshot {
  const copy = {
    ...snapshot,
    selected: snapshot.selected && Object.freeze({ ...snapshot.selected }),
    panes: snapshot.panes.map((pane) =>
      Object.freeze({
        ...pane,
        target: Object.freeze({ ...pane.target }),
      }),
    ),
  };
  Object.freeze(copy.panes);
  return Object.freeze(copy);
}

/** Everything the view derives from; each change below makes a new one. */
interface RosterState {
  snapshot: AppSelectionSnapshot | null;
  slots: readonly AppPaneRef[];
  deckSelected: AppPaneRef | null;
  bank: number;
  /** Row 1 lists spaces, then one space's agents, instead of every agent. */
  grouped: boolean;
  /** Grouped only: the space whose agents show, or null for the space list. */
  openSpace: string | null;
  viewed: readonly string[];
}
const EMPTY: RosterState = {
  snapshot: null,
  slots: [],
  deckSelected: null,
  bank: 0,
  grouped: false,
  openSpace: null,
  viewed: Object.freeze([]),
};

/**
 * `reveal` shows the bank holding an agent. In the space list that is its
 * space's key, unless `open` asks for the agent itself. An open space follows
 * the agent into another space.
 */
function project(
  state: RosterState,
  reveal: { target: AppPaneRef; open: boolean } | null = null,
): AppRosterView {
  const { snapshot, slots, grouped, viewed } = state;
  const reported = snapshot?.selected ?? null;
  let { deckSelected, openSpace } = state;
  let roster = appRoster(slots, snapshot, deckSelected ?? reported, viewed);
  if (deckSelected && !roster.live.has(paneKey(deckSelected))) {
    deckSelected = null;
    roster = appRoster(slots, snapshot, reported, viewed);
  }
  const shown =
    reveal && roster.indices.has(paneKey(reveal.target)) ? reveal : null;
  if (shown && (shown.open || openSpace !== null))
    openSpace = shown.target.space;
  // Collapse can remove the open space's last slot.
  if (!grouped || !roster.slots.some((slot) => slot.space === openSpace))
    openSpace = null;
  const spaces = spaceIds(roster.slots);
  const listing = grouped && openSpace === null;
  const row = listing
    ? []
    : roster.slots.filter((slot) => !grouped || slot.space === openSpace);
  const banks = Math.max(
    1,
    Math.ceil((listing ? spaces : row).length / BANK_SIZE),
  );
  const index = !shown
    ? -1
    : listing
      ? spaces.indexOf(shown.target.space)
      : row.findIndex((slot) => paneKey(slot) === paneKey(shown.target));
  const bank =
    index < 0
      ? Math.max(0, Math.min(Math.floor(state.bank), banks - 1))
      : Math.floor(index / BANK_SIZE);
  const tiles = Array.from({ length: BANK_SIZE }, (_, column) => {
    const position = bank * BANK_SIZE + column;
    const slot = row[position];
    return Object.freeze({
      slot,
      pane: slot && roster.live.get(paneKey(slot)),
      space:
        listing && position < spaces.length
          ? spaceTile(spaces[position], position, roster.occupied, reported)
          : undefined,
    });
  });
  const liveSpaces = new Set(roster.occupied.map((pane) => pane.target.space));
  const liveKeys = listing
    ? liveSpaces.size
    : row.filter((slot) => roster.live.has(paneKey(slot))).length;
  const gaps = roster.slots.length - roster.occupied.length;
  const destinations: Record<string, RosterPane | undefined> = {
    next: roster.next,
    previous: roster.previous,
    attention: roster.attention?.agent,
  };
  Object.setPrototypeOf(destinations, null);
  tiles.forEach((tile, column) => {
    destinations[`agent:${column}`] = tile.pane;
  });
  return Object.freeze({
    available: snapshot !== null,
    slots: Object.freeze(roster.slots),
    tiles: Object.freeze(tiles),
    agents: Object.freeze(roster.occupied),
    destinations: Object.freeze(destinations),
    attention:
      roster.attention &&
      Object.freeze({
        agent: roster.attention.agent,
        kind: roster.attention.kind,
      }),
    viewed,
    attentionCount: roster.attentionCount,
    appSelected: reported,
    deckSelected,
    selected: deckSelected ?? reported,
    bank,
    banks,
    offPage:
      liveKeys - tiles.filter((tile) => tile.pane || tile.space?.count).length,
    grouped,
    openSpace,
    openLabel:
      openSpace === null
        ? ''
        : spaceTile(
            openSpace,
            spaces.indexOf(openSpace),
            roster.occupied,
            reported,
          ).label,
    canGroup: snapshot !== null && (grouped || spaces.length > 1),
    gaps,
    canCollapse: snapshot !== null && gaps > 0,
    layoutKey: JSON.stringify(
      roster.entries.map((pane) => paneKey(pane?.target)),
    ),
  });
}

/** ADR 0008: selection and bank browsing use App facts and stable slots. */
export class AppRoster {
  #snapshot: AppSelectionSnapshot | null = null;
  #controls: AppControlProjection | null = null;
  #view = project(EMPTY);

  get view(): AppRosterView {
    return this.#view;
  }

  /** The state behind the current view, with some of it replaced. */
  #state(change: Partial<RosterState> = {}): RosterState {
    const { slots, deckSelected, bank, grouped, openSpace, viewed } =
      this.#view;
    return {
      snapshot: this.#snapshot,
      slots,
      deckSelected,
      bank,
      grouped,
      openSpace,
      viewed,
      ...change,
    };
  }

  observe(snapshot: AppSelectionSnapshot): AppRosterView {
    return this.#accept(snapshot);
  }

  acknowledgeFocus(
    snapshot: AppSelectionSnapshot,
    target: AppPaneRef,
  ): AppRosterView {
    return this.#accept(snapshot, target);
  }

  #accept(input: AppSelectionSnapshot, target?: AppPaneRef): AppRosterView {
    const snapshot = copySnapshot(input);
    // The controller retires source identity explicitly with reset(). Suspension
    // also retires the selection reveal history, while preserving the slots.
    const { controls, reveal } = projectAppControls(
      this.#controls,
      snapshot,
      '',
    );
    const deckSelected =
      paneKey(this.#view.appSelected) === paneKey(snapshot.selected)
        ? this.#view.deckSelected
        : null;
    let view = project(
      this.#state({ snapshot, deckSelected }),
      reveal && { target: reveal, open: false },
    );
    if (target) view = this.#choose(view, target, snapshot);
    this.#snapshot = snapshot;
    this.#controls = controls;
    this.#view = view;
    return view;
  }

  /** A chosen agent is always shown, so the space list opens its space. */
  #choose(
    view: AppRosterView,
    target: AppPaneRef,
    snapshot: AppSelectionSnapshot | null,
  ): AppRosterView {
    const pane = view.agents.find(
      (agent) => paneKey(agent.target) === paneKey(target),
    );
    if (!pane) throw Error('Request stale');
    const { slots, bank, grouped, openSpace, viewed } = view;
    return project(
      {
        snapshot,
        slots,
        deckSelected: pane.target,
        bank,
        grouped,
        openSpace,
        viewed,
      },
      { target: pane.target, open: true },
    );
  }

  select(target: AppPaneRef): AppRosterView {
    this.#view = this.#choose(this.#view, target, this.#snapshot);
    return this.#view;
  }

  setViewed(viewed: readonly string[]): AppRosterView {
    if (viewed.join() !== this.#view.viewed.join())
      this.#view = project(this.#state({ viewed: Object.freeze([...viewed]) }));
    return this.#view;
  }

  setBank(value: number): AppRosterView {
    this.#view = project(this.#state({ bank: value }));
    return this.#view;
  }

  page(step: 1 | -1 = 1): AppRosterView {
    const { available, bank, banks } = this.#view;
    if (!available) return this.#view;
    return this.setBank((bank + step + banks) % banks);
  }

  /** Switching keeps the selected agent, or its space, on screen. */
  setGrouped(grouped: boolean): AppRosterView {
    const { selected } = this.#view;
    if (grouped !== this.#view.grouped)
      this.#view = project(
        this.#state({ grouped, openSpace: null }),
        selected && { target: selected, open: false },
      );
    return this.#view;
  }

  openSpace(id: string): AppRosterView {
    const { available, grouped, agents } = this.#view;
    if (
      !available ||
      !grouped ||
      !agents.some((pane) => pane.target.space === id)
    )
      throw Error('Request stale');
    this.#view = project(this.#state({ openSpace: id, bank: 0 }));
    return this.#view;
  }

  /** Back to the list, on the bank holding the space that was open. */
  closeSpace(): AppRosterView {
    const { slots, openSpace } = this.#view;
    if (openSpace !== null)
      this.#view = project(
        this.#state({
          openSpace: null,
          bank: Math.floor(spaceIds(slots).indexOf(openSpace) / BANK_SIZE),
        }),
      );
    return this.#view;
  }

  collapse(): AppRosterView {
    if (!this.#view.available) return this.#view;
    this.#view = project(
      this.#state({ slots: this.#view.agents.map((pane) => pane.target) }),
    );
    return this.#view;
  }

  suspend(): AppRosterView {
    this.#snapshot = null;
    this.#controls = null;
    this.#view = project(this.#state({ deckSelected: null }));
    return this.#view;
  }

  reset(): AppRosterView {
    this.#snapshot = null;
    this.#controls = null;
    this.#view = project({ ...EMPTY, grouped: this.#view.grouped });
    return this.#view;
  }
}
