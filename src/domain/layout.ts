import type { AgentSnapshot, BackendCapability, ControlId } from './types';
import { verifiedAction } from './capabilities';

export function isBackground(agent: AgentSnapshot | null | undefined) {
  return (
    agent?.app === 'codex' &&
    agent.state === 'working' &&
    agent.backgroundOnly === true &&
    typeof agent.statusAt === 'string' &&
    agent.activityStatusAt === agent.statusAt &&
    Array.isArray(agent.backgroundIds) &&
    agent.backgroundIds.length > 0 &&
    !!agent.backgroundTurnId
  );
}
export function modeOf(agent: AgentSnapshot | null | undefined) {
  if (
    !agent ||
    !['codex', 'claude-code'].includes(agent.app) ||
    (agent.backend === 'herdr' && agent.nativeVerified === false) ||
    (agent.app === 'claude-code' &&
      !(
        agent.backend !== 'herdr' &&
        agent.rexSettings?.process &&
        (['idle', 'done', 'error'].includes(agent.state) ||
          (agent.state === 'working' && !!agent.statusAt && !agent.chatId))
      ) &&
      (!agent.nativeVerified || !agent.claudeControlsEnabled))
  )
    return 'unknown';
  if (isBackground(agent)) return 'background';
  if (['idle', 'done', 'error'].includes(agent.state)) return 'ready';
  if (agent.state === 'working') return 'working';
  if (agent.state === 'blocked' && agent.kind === 'question') return 'question';
  if (agent.state === 'blocked' && agent.kind === 'permission')
    return 'approval';
  return 'unknown';
}
export function homeRow(
  agent: AgentSnapshot | null | undefined,
  capabilities?: ReadonlySet<BackendCapability> | undefined,
) {
  const settingsAction =
    agent?.app === 'claude-code' ? 'claudeInfo' : 'permissions';
  if (agent?.state === 'blocked' && ['auth', 'form'].includes(agent.kind ?? ''))
    return ['status', 'none', 'none', 'none', 'none'];
  switch (modeOf(agent)) {
    case 'ready':
      return [
        'model',
        'effort',
        agent?.rexSettings ? 'none' : settingsAction,
        agent?.app === 'claude-code' ? 'none' : 'plan',
        'interrupt',
      ];
    case 'working':
      if (agent?.app === 'claude-code' && agent.rexSettings && !agent.chatId)
        return ['none', 'none', 'none', 'none', 'interrupt'];
      return (
        capabilities
          ? !capabilities.has('composerCursor')
          : agent?.composerSupported === false
      )
        ? ['none', 'none', settingsAction, 'none', 'interrupt']
        : ['steer', 'queue', settingsAction, 'none', 'interrupt'];
    case 'background':
      return ['none', 'none', settingsAction, 'none', 'stopTerminals'];
    case 'question':
      return [
        'up',
        'down',
        'answer',
        'escape',
        agent?.app === 'claude-code' && agent.claudeMultiSelect
          ? 'claudeToggle'
          : 'interrupt',
      ];
    case 'approval':
      return [
        'approvalUp',
        'approvalDown',
        'approvalConfirm',
        'approvalEscape',
        'interrupt',
      ];
    case 'unknown':
    default:
      if (agent?.app === 'claude-code' && agent.rexSettings && !agent.chatId)
        return ['status', 'none', 'none', 'none', 'none'];
      return ['status', 'none', settingsAction, 'none', 'interrupt'];
  }
}
/** Keys that move through Claude's menus. The Rex profile answers Claude through
 * its hook instead, with keys that only a waiting request brings (ADR 0012). */
const claudeMenuActions: ReadonlySet<string> = new Set([
  'up',
  'down',
  'left',
  'right',
  'answer',
  'escape',
  'questionPrev',
  'questionNext',
  'claudeToggle',
  'approvalUp',
  'approvalDown',
  'approvalConfirm',
  'approvalEscape',
]);
/**
 * The Rex profile has no Model, Effort or Permissions key (ADR 0012). A key an
 * older version saved with one stays blank. Claude's Mode is its Permissions
 * key by another name, because both step through the same permission modes.
 */
export function rexProfileAction(
  action: string,
  agent: AgentSnapshot | null | undefined,
) {
  return [
    'model',
    'effort',
    'effortIncrease',
    'effortDecrease',
    'permissions',
  ].includes(action) ||
    (agent?.app === 'claude-code' &&
      (action === 'plan' || claudeMenuActions.has(action)))
    ? 'none'
    : action;
}
export const navigationRow = [
  'next',
  'banknext',
  'collapse',
  'none',
  'attention',
] as const;
function rawLayout(
  agent: AgentSnapshot | null | undefined,
  capabilities?: ReadonlySet<BackendCapability> | undefined,
) {
  return [...navigationRow, ...homeRow(agent, capabilities)];
}
export function layout(
  _page: number,
  agent: AgentSnapshot | null | undefined,
  capabilities?: ReadonlySet<BackendCapability>,
  controls?: ReadonlySet<ControlId>,
) {
  const actions = rawLayout(agent, capabilities);
  if (!controls) return actions;
  return actions.map((action) =>
    verifiedAction(action, capabilities ?? new Set(), controls)
      ? action
      : 'none',
  );
}
export const localActions: Set<string> = new Set([
  'none',
  'status',
  'inputInfo',
  'claudeInfo',
  'claudeModeInfo',
  'more',
  'questions',
  'prompts',
  'back',
  'sessions',
  'groupSessions',
  'collapse',
  'banknext',
  'bankprev',
  'next',
  'previous',
  'attention',
]);
export function needsContext(action: string) {
  return (
    !localActions.has(action) &&
    !action.startsWith('agent:') &&
    !action.startsWith('session:')
  );
}
/**
 * The long-press action of a key, or null. `previous` and `bankprev` are
 * reachable only from here: `rawMapping` keeps them out of per-key overrides.
 */
export function holdActionOf(action: string): 'previous' | 'bankprev' | null {
  if (action === 'next') return 'previous';
  if (action === 'banknext') return 'bankprev';
  return null;
}
export function needsChat(
  action: string,
  target: AgentSnapshot | null | undefined,
) {
  return target?.state !== 'blocked' && action !== 'zoom';
}
