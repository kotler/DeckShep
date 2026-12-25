import { z } from 'zod';

export const stableId = z.string().regex(/^[a-f0-9]{1,16}$/);
export const instanceId = z.string().regex(/^[A-Za-z0-9_-]{1,160}$/);
const uuid = z.string().uuid();
const provider = z.enum(['codex', 'claude']);
const appClass = z
  .string()
  .transform((value) => {
    switch (value.toLowerCase()) {
      case 'chatgpt':
      case 'codex':
      case 'com.openai.codex':
      case 'com.openai.chatgpt':
        return 'codex' as const;
      case 'claude':
      case 'claude-desktop':
      case 'com.anthropic.claude':
        return 'claude' as const;
      default:
        return undefined;
    }
  })
  .optional();
export const desktopConversation = {
  codex: z.string().regex(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/),
  claude: z.string().regex(/^local_[A-Za-z0-9-]{1,64}$/),
};
function desktopView(id: z.ZodString) {
  return z
    .object({
      selected: id.nullable(),
      chats: z.array(id).max(128),
    })
    .strict();
}
const file = z
  .string()
  .max(4096)
  .regex(/^\/[^\x00-\x1f\x7f]*$/);
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const requestKind = z.enum(['permission', 'question']);
/** The most tool calls one record holds. Records stay under 4096 bytes. */
export const maxToolCalls = 12;
const settings = z.object({
  executable: file,
  hooks: file,
  command: z.string().max(8192),
  epoch: uuid,
});
export function threadReference(value: string): string {
  return /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-(?:[a-f0-9]{12}|[a-f0-9]{5}\.\.\.)$/.test(
    value,
  )
    ? value
    : '';
}
const client = z.object({
  stableId,
  pid: z.number().int(),
  mapped: z.boolean(),
  hidden: z.boolean(),
  address: z.string().regex(/^0x[a-f0-9]+$/),
  initialClass: appClass,
  class: appClass,
  xdgTag: z.string().max(512).optional(),
  // Discard every title except a provider's structured thread reference.
  title: z.string().transform(threadReference).optional(),
});
/** The only fields kept from an agent's hook. Subagent events are refused. */
export const hookPayload = z.object({
  session_id: uuid,
  hook_event_name: z.string().min(1).max(64),
  tool_name: z.string().max(256).optional(),
  tool_use_id: z.string().min(1).max(1024).optional().catch(undefined),
  // Codex only: where to look up who reviews the turn's requests. Never stored.
  turn_id: z.string().min(1).max(256).optional().catch(undefined),
  transcript_path: file.optional().catch(undefined),
  agent_id: z.never().optional(),
  agent_type: z.never().optional(),
  subagent: z.never().optional(),
});
/** The one setting read from a Codex session record. */
export const codexTurn = z.object({
  type: z.string(),
  payload: z.object({
    turn_id: z.string().optional(),
    approvals_reviewer: z.string().optional(),
  }),
});
/** The status one agent session last reported. */
export const statusRecord = z.object({
  provider,
  epoch: uuid,
  session: uuid,
  pid: z.number().int().positive(),
  start: z.string().max(128),
  desktop: z
    .object({
      pid: z.number().int().positive(),
      start: z.string().regex(/^\d+$/),
      chat: desktopConversation.claude.optional(),
      activity: z.enum(['ready', 'working']).optional(),
      asyncQuestion: z.literal(true).optional(),
      tool: digest.optional(),
      // Claude's unfinished tool calls. A call without an ID never finishes.
      calls: z
        .array(
          z.object({
            id: digest.optional(),
            name: digest,
            asked: requestKind.optional(),
          }),
        )
        .max(maxToolCalls)
        .optional(),
    })
    .optional(),
  request: uuid.nullable(),
  kind: requestKind.nullable(),
  revision: uuid.optional(),
  completion: z.enum(['done', 'error']).optional(),
  // A Codex CLI without the shared daemon reports only through its hooks.
  standalone: z
    .object({
      activity: z.enum(['ready', 'working']).optional(),
      tool: digest.optional(),
    })
    .optional(),
});
export const omarchySchemas = {
  omarchyCodexView: desktopView(desktopConversation.codex),
  omarchyClaudeView: desktopView(desktopConversation.claude),
  omarchyClients: z.array(client).max(2048),
  omarchyActive: z.union([z.object({ stableId }), z.object({}).strict()]),
  omarchyInstances: z
    .array(z.object({ instance: instanceId, wl_socket: z.string().max(255) }))
    .max(64),
  omarchyConfig: z.object({
    groupByApp: z.boolean().default(false),
    desktopChats: z
      .object({ codex: z.boolean().optional(), claude: z.boolean().optional() })
      .optional(),
    microphone: z.boolean().optional(),
    codex: settings.optional(),
    claude: settings.optional(),
    names: z.record(z.string().max(196), z.string().max(64)).default({}),
  }),
  /** One D-Bus property, as busctl prints it. */
  omarchyDictationPhase: z.object({
    type: z.literal('s'),
    data: z.string().min(1).max(32),
  }),
  // OpenDeck owns this file, so fields DeckShep does not read are kept.
  omarchyProfile: z.looseObject({
    keys: z
      .array(
        z
          .looseObject({
            action: z.looseObject({ uuid: z.string() }),
          })
          .nullable(),
      )
      .length(15),
  }),
  omarchyPackedArgs: z.array(z.string()).max(1024),
  omarchySettings: z.record(z.string(), z.unknown()),
  omarchyHook: hookPayload,
  codexTurn,
  omarchyRequest: statusRecord,
  omarchyClaude: z.object({
    pid: z.number().int().positive(),
    kind: z.literal('interactive'),
    entrypoint: z.literal('cli'),
    sessionId: uuid,
    status: z.string().max(24),
    statusUpdatedAt: z.number().int().positive(),
    cwd: file,
  }),
};
