import { paneKey } from './app-navigation';
import type { AppPaneRef, AppPaneStatus } from './app-selection';
import { STATE_RANK } from './session-groups';

/** One key of the Herdr App space list. */
export interface AppSpaceTile {
  readonly id: string;
  /** App space name, else its folder, else its place in the list. */
  readonly label: string;
  /** Live agents; zero once every agent in the space has closed. */
  readonly count: number;
  /** The App-reported status of the agent that needs the user most. */
  readonly status: string | null;
  /** The App reports one of these agents as selected. */
  readonly selected: boolean;
}

function statusRank(status: string | null): number {
  const word = status?.toLowerCase() ?? 'unknown';
  if (word === 'ready') return STATE_RANK.idle;
  return Object.hasOwn(STATE_RANK, word)
    ? STATE_RANK[word as keyof typeof STATE_RANK]
    : STATE_RANK.unknown;
}

/** Space ids in the order of their first agent slot, which is sticky. */
export function spaceIds(slots: readonly AppPaneRef[]): string[] {
  return [...new Set(slots.map((slot) => slot.space))];
}

/** `position` is the space's index in the list; ties go to the first agent. */
export function spaceTile(
  id: string,
  position: number,
  agents: readonly AppPaneStatus[],
  selected: AppPaneRef | null,
): AppSpaceTile {
  const live = agents.filter((pane) => pane.target.space === id);
  const named = live.find((pane) => pane.spaceName?.trim() || pane.folderName);
  const current = paneKey(selected);
  return Object.freeze({
    id,
    label:
      named?.spaceName?.trim() || named?.folderName || `Space ${position + 1}`,
    count: live.length,
    status: live.reduce<string | null>(
      (top, pane, index) =>
        index === 0 || statusRank(pane.reportedStatus) < statusRank(top)
          ? pane.reportedStatus
          : top,
      null,
    ),
    selected: live.some((pane) => paneKey(pane.target) === current),
  });
}
