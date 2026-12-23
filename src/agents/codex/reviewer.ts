import fs from 'node:fs';
import { parse } from '../../schemas';
import type { hookPayload } from '../../schemas/omarchy';
import type { z } from 'zod';

/** How much of the record's end to search. A turn can hold long tool output. */
const TAILS = [256 * 1024, 4 * 1024 * 1024, 32 * 1024 * 1024];
/**
 * Whether Codex reviews this approval request itself, so that nobody has to
 * answer it. Its hook runs either way, and only the turn's settings in the
 * session record tell them apart. Anything unproven counts as the user's.
 */
export function reviewedAutomatically(
  input: z.infer<typeof hookPayload>,
): boolean {
  const { hook_event_name: name, transcript_path: file, turn_id: turn } = input;
  if (name !== 'PermissionRequest' || !file || !turn) return false;
  try {
    return reviewerOf(file, turn) === 'auto_review';
  } catch {
    return false;
  }
}
function reviewerOf(file: string, turn: string): string | undefined {
  const fd = fs.openSync(
    file,
    fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK,
  );
  try {
    const info = fs.fstatSync(fd);
    if (!info.isFile() || info.uid !== process.getuid?.()) return undefined;
    for (const tail of TAILS) {
      const start = Math.max(0, info.size - tail);
      const buffer = Buffer.alloc(info.size - start);
      const size = fs.readSync(fd, buffer, 0, buffer.length, start);
      const lines = buffer.subarray(0, size).toString('utf8').split('\n');
      // The first line may be cut off.
      if (start) lines.shift();
      for (const line of lines.reverse()) {
        if (!line.includes('"turn_context"')) continue;
        const { type, payload } = parse('codexTurn', Buffer.from(line));
        if (type === 'turn_context' && payload.turn_id === turn)
          return payload.approvals_reviewer;
      }
      if (!start) return undefined;
    }
    return undefined;
  } finally {
    fs.closeSync(fd);
  }
}
