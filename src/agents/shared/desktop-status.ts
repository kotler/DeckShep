import { createHash } from 'node:crypto';
import { attentionCandidates } from '../../domain/navigation';
import {
  focusOnly,
  type WindowActivity,
  type WindowProvider,
} from '../../domain/window-roster';
import type { z } from 'zod';
import {
  maxToolCalls,
  type hookPayload,
  type statusRecord,
} from '../../schemas/omarchy';

// How the hooks of a desktop app's agent become a chat's status. The rules are
// the same on every platform. Finding the agent and storing records are not.

export type StatusRecord = z.infer<typeof statusRecord>;
type HookInput = z.infer<typeof hookPayload>;
/** The events that report a desktop chat's status. */
export const hookEvents = {
  codex: [
    'SessionStart',
    'UserPromptSubmit',
    'PreToolUse',
    'PermissionRequest',
    'PostToolUse',
    'Stop',
    'Interrupt',
    'SessionEnd',
  ],
  claude: [
    'SessionStart',
    'UserPromptSubmit',
    'PreToolUse',
    'PermissionRequest',
    'PostToolUse',
    'PostToolUseFailure',
    'PostToolBatch',
    'PermissionDenied',
    'Stop',
    'StopFailure',
    'Interrupt',
    'SessionEnd',
  ],
};
export const digest = (value: string | undefined) =>
  value ? createHash('sha256').update(value).digest('hex') : undefined;
const questionTools = [
  'AskUserQuestion',
  'request_user_input',
  'RequestUserInput',
];
/** What an event asks of the user, or says about the end of a turn. */
export function hookMeaning(
  provider: WindowProvider,
  input: HookInput,
  desktop: boolean,
): Pick<StatusRecord, 'kind' | 'completion'> & { asyncQuestion: boolean } {
  const asyncQuestion =
    desktop &&
    provider === 'codex' &&
    input.hook_event_name === 'PreToolUse' &&
    ['request_user_input_async', 'functions.request_user_input_async'].includes(
      input.tool_name ?? '',
    );
  const permission = input.hook_event_name === 'PermissionRequest';
  // Claude also requests permission to run its question tool.
  const question =
    asyncQuestion ||
    ((input.hook_event_name === 'PreToolUse' ||
      (permission && provider === 'claude')) &&
      questionTools.includes(input.tool_name ?? ''));
  const kind = question ? 'question' : permission ? 'permission' : null;
  const completion =
    input.hook_event_name === 'Stop'
      ? 'done'
      : input.hook_event_name === 'StopFailure'
        ? 'error'
        : undefined;
  return { kind, asyncQuestion, completion };
}
export interface DesktopReport {
  chat?: string;
  activity:
    | { state: 'question' | 'approval' | 'error' | 'done'; attentionId: string }
    | { state: 'ready' | 'working'; attentionId: null };
}
const toolResults = [
  'PostToolUse',
  'PostToolUseFailure',
  'PermissionDenied',
  'PostToolBatch',
];
/** What an event without a request or completion changes, if anything. */
export function nextActivity(
  prior:
    | {
        kind: string | null;
        completion?: string;
        activity?: string;
        asyncQuestion?: boolean;
        tool?: string;
      }
    | undefined,
  name: string,
  tool: string | undefined,
): 'ready' | 'working' | undefined {
  // SessionStart can also mean resume or compaction during an existing turn.
  if (name === 'SessionStart' && prior) return;
  const toolStart = name === 'PreToolUse';
  const toolResult = toolResults.includes(name);
  // A parallel tool cannot resolve another tool's request. Returning an
  // async question tool only posts the question, even for a matching ID.
  if (
    (toolStart || toolResult) &&
    prior?.kind &&
    (toolStart || prior.asyncQuestion || prior.tool !== tool)
  )
    return;
  // A late tool result cannot reopen a finished or interrupted turn.
  if (toolResult && (!prior || prior.completion || prior.activity === 'ready'))
    return;
  return name === 'SessionStart' || name === 'Interrupt' ? 'ready' : 'working';
}
type ToolCall = NonNullable<
  NonNullable<StatusRecord['desktop']>['calls']
>[number];
/** Claude's permission request names its tool but not the call. Every
 * unfinished call of that tool may own it, so all of them have to finish
 * before the request clears. A blocked or refused call sends no result. It
 * lasts until its batch ends, which is when Claude has resolved every call. */
function claudeReport(
  prior: StatusRecord | undefined,
  event: StatusRecord,
  name: string,
  toolName: string | undefined,
): StatusRecord | undefined {
  if (event.completion) return event;
  const calls = prior?.desktop?.calls ?? [];
  const id = event.desktop?.tool;
  const withCalls = (record: StatusRecord, next: ToolCall[]) => ({
    ...record,
    desktop: record.desktop && { ...record.desktop, calls: next },
  });
  const add = (call: ToolCall) => [...calls.slice(0, maxToolCalls - 1), call];
  const { kind: asked } = event;
  if (asked && toolName) {
    if (name === 'PreToolUse')
      return withCalls(event, add({ id, name: toolName, asked }));
    // The question tool already raised this question.
    if (asked === 'question' && prior?.kind === 'question') return;
    const owns = (call: ToolCall) =>
      id ? call.id === id : call.name === toolName;
    return withCalls(
      event,
      calls.some(owns)
        ? calls.map((call) => (owns(call) ? { ...call, asked } : call))
        : add({ id, name: toolName, asked }),
    );
  }
  if (asked) return event;
  const started = name === 'PreToolUse';
  const batch = name === 'PostToolBatch';
  const finished = !batch && toolResults.includes(name);
  let left: ToolCall[] = [];
  if (started && toolName)
    // A call beyond the limit loses its ID, so its request cannot clear early.
    left = add({
      id: calls.length < maxToolCalls ? id : undefined,
      name: toolName,
    });
  else if (started || finished)
    left = calls.filter((call) => !id || call.id !== id);
  if (prior?.kind && (started || finished)) {
    const answered =
      finished && calls.some((call) => call.asked && call.id && call.id === id);
    const waiting = left.flatMap((call) => call.asked ?? []);
    if (!answered || waiting.includes(prior.kind))
      return withCalls(prior, left);
    // The other kind was hidden behind this one, so it alerts as a new request.
    if (waiting.length)
      return withCalls(
        { ...event, kind: waiting[0], request: event.revision ?? null },
        left,
      );
  }
  const activity = nextActivity(
    prior && { ...prior.desktop, ...prior, kind: null },
    name,
    undefined,
  );
  return (
    activity &&
    event.desktop && {
      ...event,
      desktop: { ...event.desktop, activity, calls: left },
    }
  );
}
/** The record an event leaves behind, or undefined when it changes nothing. */
export function nextReport(
  prior: StatusRecord | undefined,
  event: StatusRecord,
  name: string,
  toolName: string | undefined,
): StatusRecord | undefined {
  if (event.provider === 'claude')
    return claudeReport(prior, event, name, toolName);
  if (event.kind || event.completion) return event;
  const { desktop } = event;
  const activity = nextActivity(
    prior && { ...prior.desktop, ...prior },
    name,
    desktop?.tool,
  );
  if (
    !activity ||
    !desktop ||
    (prior?.desktop?.activity === activity &&
      prior.desktop.chat === desktop.chat)
  )
    return;
  return { ...event, desktop: { ...desktop, activity } };
}
/** The status a stored record stands for. Contradictory records say nothing. */
export function reportedActivity(
  event: StatusRecord,
): DesktopReport['activity'] | undefined {
  const { kind, request, completion, revision, session } = event;
  const activity = event.desktop?.activity;
  const attentionId = session + '/' + revision;
  if (activity)
    return kind || request || completion
      ? undefined
      : { state: activity, attentionId: null };
  if (kind)
    return request === revision && !completion
      ? { state: kind === 'permission' ? 'approval' : 'question', attentionId }
      : undefined;
  return completion && !request
    ? { state: completion, attentionId }
    : undefined;
}
/** What one chat's key shows, or an app key standing for its unlisted chats. */
export function activityFor(
  reports: DesktopReport[] | undefined,
  chat?: string,
  visibleChats: string[] = [],
): { status: WindowActivity; alert?: WindowActivity } {
  const matches = (reports ?? []).filter((r) =>
    chat ? r.chat === chat : !r.chat || !visibleChats.includes(r.chat),
  );
  if (!matches.length || (chat && matches.length !== 1))
    return { status: focusOnly };
  const working = matches.find(({ activity }) => activity.state === 'working');
  const ranked = attentionCandidates(
    matches.map(({ activity }) => ({
      agent: activity,
      state:
        activity.state === 'question' || activity.state === 'approval'
          ? 'blocked'
          : activity.state,
      selected: false,
    })),
  );
  const first = ranked[0];
  if (!first?.agent.attentionId)
    return { status: (working ?? matches[0]).activity };
  const peers = ranked.filter((item) => item.kind === first.kind);
  const alert =
    peers.length === 1
      ? first.agent
      : {
          ...first.agent,
          attentionId: JSON.stringify(
            peers.map(({ agent }) => agent.attentionId),
          ),
        };
  // A window can have a working conversation and another with an unread reply.
  return { status: working?.activity ?? alert, alert };
}
