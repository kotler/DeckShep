import type {
  AppPaneRef,
  AppPaneStatus,
  AppSelectionSnapshot,
} from './app-selection';
import { attentionCandidates, type AttentionKind } from './navigation';

export function paneKey(target: AppPaneRef | null | undefined): string {
  return target
    ? JSON.stringify([target.space, target.tab, target.pane, target.terminal])
    : '';
}
export function appProvider(raw: string | null | undefined) {
  const value = raw?.toLowerCase();
  if (value === 'codex') return 'codex';
  return value === 'claude' || value === 'claude-code' ? 'claude-code' : null;
}
export function destinationName(pane: AppPaneStatus): string {
  const provider = appProvider(pane.reportedApp);
  return (
    pane.name ||
    (provider === 'claude-code'
      ? 'Claude Code'
      : provider === 'codex'
        ? 'Codex'
        : 'Terminal')
  );
}
function isAgent(pane: AppPaneStatus): boolean {
  // Herdr retains the previous app name after a terminal stops reporting an
  // agent. Its null status distinguishes that shell from a live, idle agent.
  return !!pane.reportedStatus && !!appProvider(pane.reportedApp);
}

export function isFinished(pane: AppPaneStatus): boolean {
  return isAgent(pane) && pane.reportedStatus?.toLowerCase() === 'done';
}

/**
 * Reconcile the complete validated App observation in stable physical slot
 * order. `viewed` holds the pane keys of finished agents the user has already
 * seen; those read as idle, as in Rex.
 */
export function appRoster(
  previous: readonly AppPaneRef[],
  snapshot: AppSelectionSnapshot | null,
  selected: AppPaneRef | null,
  viewed: readonly string[] = [],
) {
  const slots = [...previous];
  const indices = new Map(slots.map((slot, i) => [paneKey(slot), i]));
  const live = new Map<string, AppPaneStatus>();
  for (const pane of snapshot?.panes ?? []) {
    if (!isAgent(pane)) continue;
    const key = paneKey(pane.target);
    live.set(
      key,
      isFinished(pane) && viewed.includes(key)
        ? Object.freeze({ ...pane, reportedStatus: 'idle' })
        : pane,
    );
    if (!indices.has(key)) {
      indices.set(key, slots.length);
      slots.push(pane.target);
    }
  }
  const entries = slots.map((slot) => live.get(paneKey(slot)));
  const occupied = entries.filter((p): p is AppPaneStatus => !!p);
  const count = occupied.length;
  const current = paneKey(selected);
  const index = occupied.findIndex((p) => paneKey(p.target) === current);
  const candidates = attentionCandidates(
    entries.map(
      (p) =>
        p && {
          agent: p,
          selected: paneKey(p.target) === current,
          state: p.reportedStatus?.toLowerCase() || 'unknown',
        },
    ),
  );
  return {
    slots,
    indices,
    entries,
    occupied,
    live,
    attention: candidates[0],
    attentionCount: candidates.length,
    next: count >= 2 ? occupied[(index + 1) % count] : undefined,
    // A selected shell has no slot: Next starts at the first, this at the last.
    previous:
      count >= 2
        ? occupied[index < 0 ? count - 1 : (index + count - 1) % count]
        : undefined,
  };
}

/** Mac ranks across apps. Bind the App portion of that ranking to the
 * sender's final observation, including shells and the reported selection. */
export function appViewKey(snapshot: AppSelectionSnapshot): string {
  return JSON.stringify([
    snapshot.endpointGeneration,
    paneKey(snapshot.selected),
    snapshot.panes.map((p) => [
      paneKey(p.target),
      p.reportedApp,
      p.reportedStatus,
      p.name,
    ]),
  ]);
}
export interface AppTargetConditions {
  macView?: string;
  action: 'tile' | 'next' | 'previous' | 'attention' | 'calibration';
  provider: string | null;
  name: string;
  reason: AttentionKind | null;
  appSelection: string;
  effectiveSelection: string;
}
/** ADR 0007: only App facts identify a navigation destination. Calibration
 * retains raw nullable provider evidence from a test-owned plain pane. */
export function matchesAppTarget(
  snapshot: AppSelectionSnapshot,
  target: AppPaneRef,
  c: AppTargetConditions,
  slotOrder?: readonly AppPaneRef[],
  viewed?: readonly string[],
): boolean {
  if (c.macView !== undefined && c.macView !== appViewKey(snapshot))
    return false;
  const targetKey = paneKey(target);
  const matches = snapshot.panes.filter((p) => paneKey(p.target) === targetKey);
  if (matches.length !== 1) return false;
  const [p] = matches;
  if (c.action === 'calibration') return p.reportedApp === c.provider;
  if (
    !isAgent(p) ||
    appProvider(p.reportedApp) !== c.provider ||
    destinationName(p) !== c.name
  )
    return false;
  if (c.action === 'tile') return true;
  if (!slotOrder || paneKey(snapshot.selected) !== c.appSelection) return false;
  // Restore the start and stable order that produced the displayed action.
  // A shell may be the App selection even though it has no agent tile.
  const start =
    c.effectiveSelection === c.appSelection
      ? snapshot.selected
      : snapshot.panes.find(
          (p) => isAgent(p) && paneKey(p.target) === c.effectiveSelection,
        )?.target;
  if (start === undefined) return false;
  const fresh = appRoster(slotOrder, snapshot, start, viewed);
  if (c.action === 'next' || c.action === 'previous')
    return paneKey(fresh[c.action]?.target) === targetKey;
  return (
    fresh.attention?.kind === c.reason &&
    paneKey(fresh.attention?.agent.target) === targetKey
  );
}
