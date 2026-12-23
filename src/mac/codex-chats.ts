import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { exec } from '../platform/exec';
import { ownedDirectory } from '../platform/owned-files';
import { parse } from '../schemas';
import { chatLabel, type ChatList, type ChatReader } from './chats';

// `title` repeats the first prompt, so it is never read: `name` is the title.
// Review and helper threads have a JSON source. Terminal threads name another
// originator, and belong to the profile of the terminal that runs them.
const QUERY = `select id, name, cwd, recency_at_ms as active from threads
  where archived = 0
    and source not like '{%'
    and originator in ('Codex Desktop', 'codex_work_desktop')
    and coalesce(thread_source, 'user') not in ('subagent', 'guardian_review')
    and attached_thread_parent_id is null
  order by recency_at_ms desc limit 500`;

/** The ChatGPT app keeps its Codex threads in a versioned SQLite file. */
export class CodexChats implements ChatReader {
  constructor(
    private readonly home = process.env.CODEX_HOME ||
      path.join(os.homedir(), '.codex'),
    private readonly run = exec,
  ) {}

  async list(): Promise<ChatList> {
    const output = await this.run(
      '/usr/bin/sqlite3',
      // An init file of the user's own could change the output.
      [
        '-batch',
        '-init',
        '/dev/null',
        '-readonly',
        '-json',
        this.file(),
        QUERY,
      ],
      { maxBuffer: 4e6, message: 'Codex chats unavailable' },
    );
    const threads = parse('macCodexThreads', output.trim() || '[]');
    return {
      chats: threads.map(({ id, name, cwd, active }) => ({
        id,
        label: chatLabel(name, cwd),
        activeAt: active,
      })),
      shown: null,
    };
  }
  /** The newest version: an update leaves the old file behind, out of date. */
  private file(): string {
    ownedDirectory(this.home, false);
    const version = fs
      .readdirSync(this.home)
      .flatMap((name) => /^state_(\d{1,4})\.sqlite$/.exec(name)?.[1] ?? [])
      .map(Number)
      .sort((a, b) => b - a)[0];
    const file = path.join(this.home, `state_${version}.sqlite`);
    const info = fs.lstatSync(file);
    if (!info.isFile() || info.uid !== process.getuid?.())
      throw Error('Codex chats unavailable');
    return file;
  }
}
