import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readOwned } from '../../platform/owned-files';
import { parse } from '../../schemas';
import {
  chatLabel,
  folderName,
  type ChatList,
  type ChatReader,
} from '../shared/desktop-chats';

type Session = ReturnType<typeof parse<'desktopClaudeSession'>>;
interface Stored {
  stamp: string;
  folder: string;
  session: Session;
}
const MAX_RECORD = 4e6;
const directories = (parent: string) =>
  fs
    .readdirSync(parent, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => path.join(parent, entry.name));

/** Claude keeps one file per local Code session, in a folder per account. */
export class ClaudeChats implements ChatReader {
  #stored = new Map<string, Stored>();
  constructor(
    private readonly root = path.join(
      os.homedir(),
      'Library/Application Support/Claude/claude-code-sessions',
    ),
  ) {}

  async list(): Promise<ChatList> {
    const { records, unreadableAt } = this.read();
    if (!records.length) {
      if (unreadableAt) throw Error('Claude chats unavailable');
      return { chats: [], shown: null };
    }
    const latest = records.reduce((a, b) =>
      (b.session.lastFocusedAt ?? 0) > (a.session.lastFocusedAt ?? 0) ? b : a,
    );
    const focusedAt = latest.session.lastFocusedAt ?? 0;
    // Only the signed-in account's chats can open, so use the folder in use.
    const sessions = records
      .filter(({ folder }) => folder === latest.folder)
      .map(({ session }) => session)
      .filter((session) => !session.isArchived);
    return {
      chats: sessions.map((session) => ({
        id: session.sessionId,
        label: chatLabel(session.title, session.cwd),
        folder: folderName(session.cwd),
        activeAt: session.lastActivityAt,
        shownAt: session.lastFocusedAt,
      })),
      // A record we cannot read may name a newer focus than the ones we can.
      shown:
        focusedAt && !latest.session.isArchived && unreadableAt < focusedAt
          ? latest.session.sessionId
          : null,
      shownAt: Math.max(focusedAt, unreadableAt),
    };
  }
  /** Files are replaced whole, so an unchanged file keeps its parsed fields. */
  private read(): { records: Stored[]; unreadableAt: number } {
    const next = new Map<string, Stored>();
    let unreadableAt = 0;
    for (const folder of directories(this.root).flatMap(directories))
      for (const name of fs.readdirSync(folder)) {
        const id = /^(local_.+)\.json$/.exec(name)?.[1];
        if (!id) continue;
        const file = path.join(folder, name);
        const info = fs.lstatSync(file, { throwIfNoEntry: false });
        if (!info) continue;
        const stamp = [info.ino, info.size, info.mtimeMs].join('/');
        const previous = this.#stored.get(file);
        if (previous?.stamp === stamp) {
          next.set(file, previous);
          continue;
        }
        try {
          const session = parse(
            'desktopClaudeSession',
            readOwned(file, false, MAX_RECORD),
          );
          if (session.sessionId !== id) throw Error('Session mismatch');
          next.set(file, { stamp, folder, session });
        } catch {
          // Claude may be replacing the file. Its old stamp forces a retry.
          if (previous) next.set(file, previous);
          else unreadableAt = Math.max(unreadableAt, info.mtimeMs);
        }
      }
    this.#stored = next;
    return { records: [...next.values()], unreadableAt };
  }
}
