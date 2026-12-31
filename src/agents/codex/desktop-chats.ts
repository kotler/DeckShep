import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { exec } from '../../platform/exec';
import { ownedDirectory } from '../../platform/owned-files';
import { parse } from '../../schemas';
import { WORK_QUERY, visitedWork } from './work-chats';
import {
  chatLabel,
  folderName,
  type ChatList,
  type ChatReader,
  type WorkVisits,
} from '../shared/desktop-chats';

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

// The app reopens this view after a restart, and saves it on every change. The
// value is a route, or an object around one. A second row is another account.
const ROUTE = `select coalesce(json_extract(value, '$.route'),
    json_extract(value, '$')) as route
  from settings where key = 'desktop-last-route-v1' limit 2`;
const chatRoute = /^\/[a-z-]+\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\b/;

/** The ChatGPT app keeps its Codex threads in a versioned SQLite file. */
export class CodexChats implements ChatReader {
  #route?: { stamp: string; shown?: string | null };
  constructor(
    private readonly home = process.env.CODEX_HOME ||
      path.join(os.homedir(), '.codex'),
    private readonly run = exec,
  ) {}

  async list(work?: WorkVisits): Promise<ChatList> {
    if (work) {
      const [local, visits] = await Promise.all([
        this.local().catch(() => undefined),
        this.work(work).catch(() => undefined),
      ]);
      if (!visits?.chats.length) {
        if (!local) throw Error('Codex chats unavailable');
        return local;
      }
      return {
        chats: [...(local?.chats ?? []), ...visits.chats],
        shown: visits.shown ?? this.localRoute(visits.route),
      };
    }
    return this.local();
  }
  private async work(visits: WorkVisits) {
    ownedDirectory(this.home, false);
    const file = path.join(this.home, '.codex-global-state.sqlite');
    ownedFile(file);
    return visitedWork(await this.query(file, WORK_QUERY), visits);
  }
  private localRoute(route: string) {
    return route.startsWith('/c/')
      ? null
      : (chatRoute.exec(route)?.[1] ?? null);
  }
  private async local(): Promise<ChatList> {
    const [output, shown] = await Promise.all([
      this.query(this.file(), QUERY),
      this.shown(),
    ]);
    const threads = parse('desktopCodexThreads', output);
    return {
      chats: threads.map(({ id, name, cwd, active }) => ({
        id,
        label: chatLabel(name, cwd),
        folder: folderName(cwd),
        activeAt: active,
      })),
      shown,
    };
  }
  /** Read again only after the app saved its settings. */
  private async shown(): Promise<string | null | undefined> {
    try {
      const file = path.join(this.home, '.codex-global-state.sqlite');
      const stamp = stampOf(file);
      if (this.#route?.stamp !== stamp) {
        const [{ route }] = parse(
          'desktopCodexRoute',
          await this.query(file, ROUTE),
        );
        this.#route = { stamp, shown: this.localRoute(route) };
      }
      return this.#route.shown;
    } catch {
      return undefined;
    }
  }
  /** Codex removes the files beside its database when it closes it. SQLite then
   * cannot open it for reading alone, unless told that nothing will change it. */
  private async query(file: string, sql: string): Promise<string> {
    try {
      return await this.sqlite(file, sql);
    } catch (error) {
      const before = closedFile(file);
      if (!before) throw error;
      const closed = pathToFileURL(file).href + '?immutable=1';
      const output = await this.sqlite(closed, sql);
      if (closedFile(file) !== before) throw error;
      return output;
    }
  }
  private async sqlite(file: string, sql: string): Promise<string> {
    const output = await this.run(
      '/usr/bin/sqlite3',
      // An init file of the user's own could change the output. Wait while the
      // app is saving.
      [
        '-batch',
        '-init',
        '/dev/null',
        '-cmd',
        '.timeout 500',
        '-readonly',
        '-json',
        file,
        sql,
      ],
      { maxBuffer: 4e6, message: 'Codex chats unavailable' },
    );
    return output.trim() || '[]';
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
    ownedFile(file);
    return file;
  }
}
function ownedFile(file: string): fs.Stats {
  const info = fs.lstatSync(file);
  if (!info.isFile() || info.uid !== process.getuid?.())
    throw Error('Codex chats unavailable');
  return info;
}
/** Changes with every change of the file. */
function stampOf(file: string): string {
  const { ino, size, mtimeMs } = ownedFile(file);
  return [ino, size, mtimeMs].join('/');
}
/** Identifies a database that nobody has open. */
function closedFile(file: string): string | undefined {
  if (['-wal', '-shm', '-journal'].some((end) => fs.existsSync(file + end)))
    return;
  return stampOf(file);
}
