import { z } from 'zod';
import { desktopConversation } from './omarchy';

const time = z.number().int().nonnegative().safe();
const folder = z.string().max(4096).regex(/^\//);

// Neither app documents these records. Name only the fields DeckShep uses, so
// nothing else leaves the parser, and require them so a new format is refused.
export const desktopChatSchemas = {
  desktopClaudeSession: z.object({
    sessionId: desktopConversation.claude,
    title: z.string().nullish(),
    cwd: folder,
    isArchived: z.boolean(),
    lastActivityAt: time,
    lastFocusedAt: time.optional(),
  }),
  desktopCodexThreads: z
    .array(
      z.object({
        id: desktopConversation.codex,
        name: z.string().nullable(),
        cwd: folder,
        active: time,
      }),
    )
    .max(500),
  desktopCodexRoute: z
    .array(z.object({ route: z.string().max(4096) }))
    .length(1),
};
