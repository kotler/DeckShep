import { z } from 'zod';
import { desktopConversation, hookPayload, statusRecord } from './omarchy';

const time = z.number().int().nonnegative().safe();
const folder = z.string().max(4096).regex(/^\//);

// Neither app documents these records. Name only the fields DeckShep uses, so
// nothing else leaves the parser, and require them so a new format is refused.
export const macSchemas = {
  macClaudeSession: z.object({
    sessionId: desktopConversation.claude,
    title: z.string().nullish(),
    cwd: folder,
    isArchived: z.boolean(),
    lastActivityAt: time,
    lastFocusedAt: time.optional(),
  }),
  macCodexThreads: z
    .array(
      z.object({
        id: desktopConversation.codex,
        name: z.string().nullable(),
        cwd: folder,
        active: time,
      }),
    )
    .max(500),
  macCodexRoute: z.array(z.object({ route: z.string().max(4096) })).length(1),
  macHook: hookPayload,
  // Claude in a terminal. A helper agent's event has the session of its main one.
  macTerminalHook: hookPayload
    .pick({ session_id: true, hook_event_name: true })
    .extend({ agent_id: z.unknown().optional() }),
  // What the control hook says about the event that follows it.
  macControlHeader: z.strictObject({
    protocol: z.literal(1),
    provider: z.enum(['claude', 'codex']),
    bytes: z.number().int().positive().max(4_000_000),
    // Claude's own marks, from the hook's environment.
    entry: z.string().max(256).optional(),
    chat: desktopConversation.claude.optional().catch(undefined),
  }),
  // The request itself, only while its hook waits. Never stored or logged.
  macPermission: z.object({
    tool_name: z.string().min(1).max(256),
    tool_input: z.looseObject({}),
    permission_suggestions: z.unknown().optional(),
  }),
  macStatus: statusRecord,
  // Allow controls, with the exact command that DeckShep added.
  macControlSetup: z.strictObject({
    schema: z.literal(1),
    command: z.string().min(1).max(8192),
    // When these hooks were first installed, in epoch milliseconds.
    at: z.number().int().positive().optional(),
  }),
  // The part of either provider's hook setup that allows desktop status.
  macHookSetup: z.object({
    desktop: z.object({ epoch: z.string().uuid() }).optional(),
  }),
};
