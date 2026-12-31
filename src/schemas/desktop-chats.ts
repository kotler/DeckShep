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
  desktopWorkRoutes: z
    .array(
      z.object({
        scope: z.string().regex(/^electron-owner-atoms:[a-f0-9]{64}$/),
        route: z
          .string()
          .max(4096)
          .regex(/^[^\x00-\x1f\x7f]+$/),
        binding: z
          .string()
          .regex(/^local-chatgpt:[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/),
        chat: desktopConversation.codex,
        project: z.string().max(256).nullable(),
        model: z
          .string()
          .max(128)
          .regex(/^[A-Za-z0-9._-]+$/)
          .nullable(),
      }),
    )
    .max(500),
  desktopCodexRoute: z
    .array(z.object({ route: z.string().max(4096) }))
    .length(1),
};
