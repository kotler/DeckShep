import type { AppPaneRef, AppPaneStatus } from '../domain/app-selection';
import {
  appProvider,
  destinationName,
  paneKey,
  type AppTargetConditions,
} from '../domain/app-navigation';
import type { AppRosterView } from '../domain/app-roster';
import type { AppSpaceTile } from '../domain/space-groups';
import { agentTileLines, ellipsize } from '../domain/labels';
import { navigationRow } from '../domain/layout';
import {
  attentionFaces,
  statusColors,
  type KeySpec,
  type AgentFaceState,
} from '../render/spec';
import type { AttentionKind } from '../domain/navigation';
export interface AppKey {
  settings: Record<string, unknown>;
  coordinates: { row: number; column: number };
  appearance: number;
  presented?: AppPresentation;
  lastImage?: string;
  specKey?: string;
  revision?: number;
  signature?: string;
  notice?: {
    until: number;
    message: string;
    generation: number;
  };
}
/** What the key does when held, captured with the face it was pressed on. */
export interface AppHold {
  action: 'previous' | 'bankprev';
  target: AppPaneRef | null;
  conditions: AppTargetConditions | null;
}
export interface AppPresentation {
  sourceId: number;
  action: string;
  hold?: AppHold;
  /** The space a space key showed. */
  space?: string;
  appearance: number;
  visibility: number;
  generation: number;
  backendKey: string;
  stamp: string;
  armedAt: number;
  endpointGeneration: number;
  peerKey: string;
  recordKey: string;
  target: AppPaneRef | null;
  conditions: AppTargetConditions | null;
  slotOrder?: readonly AppPaneRef[];
  viewed?: readonly string[];
  focus: boolean;
  pressedAt?: number;
  setupBusy?: boolean;
}
function flatAppAction({ coordinates, settings }: AppKey): string {
  const { row, column } = coordinates;
  if (settings.action) return String(settings.action);
  if (row === 0) return `agent:${column}`;
  return row === 1 ? (navigationRow[column] ?? 'none') : 'none';
}
/**
 * Back and the grouping toggle keep Rex's saved action names, `sessions` and
 * `groupSessions`, so one assigned key means the same in both profiles.
 */
export function appAction(
  key: AppKey,
  view: Pick<AppRosterView, 'grouped' | 'openSpace'>,
): string {
  const { row, column } = key.coordinates;
  const action = flatAppAction(key);
  // Space keys exist only as the grouped form of the agent keys. Holds are
  // reached only through the key they belong to.
  if (/^space:|^(?:previous|bankprev)$/.test(action)) return 'none';
  if (!key.settings.action && row === 1 && column === 3)
    return view.openSpace === null ? 'groupSessions' : 'sessions';
  return view.grouped && view.openSpace === null
    ? action.replace(/^agent:/, 'space:')
    : action;
}
/** App-reported words only pick a colour/label; they never arm a control. */
const APP_STATES: Record<
  string,
  { palette: string; label: string; shape: AgentFaceState }
> = {
  idle: { palette: 'ready', label: 'Ready', shape: 'ready' },
  ready: { palette: 'ready', label: 'Ready', shape: 'ready' },
  working: { palette: 'working', label: 'Working', shape: 'working' },
  done: { palette: 'done', label: 'Done', shape: 'done' },
  blocked: { palette: 'blocked', label: 'Waiting', shape: 'question' },
  error: { palette: 'error', label: 'Error', shape: 'error' },
};
export function appState(
  reported: string | null | undefined,
  palette: Record<string, string> = {},
) {
  const state = APP_STATES[String(reported || '').toLowerCase()];
  const key = state?.palette || 'unknown';
  return {
    label: state?.label || 'Unknown',
    shape: state?.shape ?? 'unknown',
    color: palette[key] || statusColors[key],
  };
}
/** The live control keys' surface and rail, as the Rex profile draws them. */
const CONTROL = { color: '#233a50', accent: '#389ed7' };
/** Rex's name for the state a tile shows, which picks its animation. */
export function pulseState(status: string | null | undefined): string {
  const { shape } = appState(status);
  return shape === 'question' ? 'blocked' : shape;
}
export function appTile(input: {
  key: AppKey;
  /** The key's action in the current view; defaults to its ungrouped one. */
  action?: string;
  pane?: AppPaneStatus;
  space?: AppSpaceTile;
  approve?: boolean;
  grouped?: boolean;
  openLabel?: string;
  slot?: AppPaneRef;
  selected: AppPaneRef | null;
  online: boolean;
  viewChanging?: boolean;
  consent: boolean;
  mapped?: string;
  reason?: AttentionKind;
  attentionCount?: number;
  bank: number;
  banks: number;
  offPage?: number;
  gaps?: number;
  /** 0..0.22 highlight for an agent or space key's state. */
  pulse?: number;
  now: number;
  palette?: Record<string, string>;
  style?: string;
}): KeySpec {
  const { key, pane, slot } = input;
  const base: KeySpec = {
    appNavigation: true,
    icon: 'blank',
    lines: [],
    color: '#38414b',
    pulse: 0,
    accent: '#485066',
    badge: '',
    agent: false,
    textOnly: false,
    style: input.style || 'signal',
  };
  if (key.notice && key.notice.until > input.now)
    return {
      ...base,
      lines: ['Unavailable', key.notice.message],
      color: '#893748',
    };
  const action = input.action ?? flatAppAction(key);
  const absent = input.online
    ? null
    : input.viewChanging
      ? 'View changed'
      : 'Unavailable';
  if (/^space:[0-4]$/.test(action)) {
    const space = absent ? undefined : input.space;
    const state = appState(space?.status, input.palette);
    if (space?.count)
      return {
        ...base,
        agent: true,
        lines: agentTileLines(
          space.label,
          `${space.count} agent${space.count === 1 ? '' : 's'}`,
          state.label,
        ),
        color: state.color,
        pulse: input.pulse ?? 0,
        state: state.shape,
        badge: space.selected ? 'selected' : '',
      };
    return {
      ...base,
      agent: true,
      icon: 'empty',
      lines: space
        ? ['Closed', 'Collapse']
        : ['Herdr App', absent ?? 'No space'],
      state: space ? 'closed' : 'empty',
    };
  }
  if (/^agent:[0-4]$/.test(action)) {
    const provider = appProvider(pane?.reportedApp);
    const state = appState(pane?.reportedStatus, input.palette);
    return {
      ...base,
      agent: true,
      modeCaption: pane && !input.consent ? 'Deck only' : undefined,
      icon: pane ? provider || 'blank' : 'empty',
      lines: pane
        ? agentTileLines(
            destinationName(pane),
            pane.folderName,
            input.approve ? 'Approve' : state.label,
          )
        : slot
          ? ['Closed pane', 'Collapse']
          : ['Herdr App', absent ?? 'No agent'],
      color: pane ? state.color : base.color,
      pulse: pane ? (input.pulse ?? 0) : 0,
      state: pane ? state.shape : slot ? 'closed' : 'empty',
      badge:
        pane && paneKey(pane.target) === paneKey(input.selected)
          ? 'selected'
          : '',
    };
  }
  // Navigation release (ADR 0008). Saved provider overrides cannot reveal a
  // setting or input route; the third row stays blank at its default positions.
  if (input.mapped === 'none') return base;
  if (action === 'collapse')
    return {
      ...base,
      ...CONTROL,
      icon: 'collapse',
      lines: [
        'Collapse',
        ...(input.gaps
          ? [`${input.gaps} gap${input.gaps === 1 ? '' : 's'}`]
          : []),
      ],
    };
  if (action === 'banknext')
    return {
      ...base,
      ...CONTROL,
      icon: 'banknext',
      hold: true,
      lines: [
        'Page',
        `${input.bank + 1}/${input.banks}`,
        ...(input.offPage ? [`${input.offPage} off-page`] : []),
      ],
    };
  if (action === 'sessions')
    return {
      ...base,
      ...CONTROL,
      icon: 'left',
      lines: ['Back', input.openLabel || 'Spaces'],
    };
  if (action === 'groupSessions')
    return {
      ...base,
      ...CONTROL,
      icon: input.grouped ? 'flatAgents' : 'groupSessions',
      lines: input.grouped ? ['Show all', 'agents'] : ['Group', 'by space'],
    };
  if (action === 'attention' && pane && input.reason) {
    const face = attentionFaces[input.reason];
    const count = input.attentionCount ?? 1;
    return {
      ...base,
      icon: 'attention',
      color:
        input.palette?.[face.palette] ||
        statusColors[face.palette] ||
        CONTROL.color,
      accent: face.accent,
      lines: [
        face.heading,
        `${count} agent${count === 1 ? '' : 's'}`,
        ...(input.consent ? [] : ['Deck only']),
      ],
    };
  }
  if (action === 'next' && pane)
    return {
      ...base,
      ...CONTROL,
      icon: 'next',
      hold: true,
      lines: [
        'Next agent',
        ellipsize(destinationName(pane), 120, 26),
        ...(input.consent ? [] : ['Deck only']),
      ],
    };
  return base;
}
