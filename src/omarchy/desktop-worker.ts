import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { WindowProvider } from '../domain/window-roster';
import { executableId, providerImage, type Procfs } from './proc';
import {
  heardFile,
  ownedDirectory,
  readOwned,
  runtimeDir,
  withOwnedLock,
  writeOwned,
  readConfig,
} from './files';
import { parse } from '../schemas';
import {
  nextReport,
  reportedActivity,
  type DesktopReport,
  type StatusRecord,
} from '../agents/shared/desktop-status';

export const desktopPackages = {
  codex: '/usr/lib/chatgpt/ChatGPT',
  claude: '/usr/lib/claude-desktop/claude-desktop',
};
type Owner = { pid: number; start: string };

function desktopCore(
  provider: WindowProvider,
  exe: string,
  app: string,
  configured: string,
): boolean {
  if (executableId(exe) === providerImage(configured)) return true;
  if (provider === 'codex')
    return (
      executableId(exe) ===
      executableId(path.join(path.dirname(app), 'resources', 'codex'))
    );
  const root = path.join(
    process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'),
    'Claude',
    'claude-code',
  );
  const running = fs.realpathSync(exe);
  return (
    /^\d+\.\d+\.\d+\/[0-9a-f]{12}\/claude$/.test(
      path.relative(root, running),
    ) && executableId(running) === executableId(exe)
  );
}

/** A terminal, a shared daemon and a tool launched by an agent cannot own an
 * app alert. Only the packaged Electron main process or its utility process
 * may have started this local stdio worker. */
export function desktopWorkerOwner(
  provider: WindowProvider,
  reporter: Owner,
  configured: string,
  proc: Procfs,
  packages = desktopPackages,
): Owner | undefined {
  try {
    const { pid } = reporter;
    const worker = proc.stat(pid);
    if (worker.start !== reporter.start || worker.parent < 2) return;
    const app = packages[provider];
    const image = executableId(app);
    let args = proc.args(pid);
    if (provider === 'claude' && args.join() === '--args-from-env')
      args = proc.packedArgs(pid);
    if (provider === 'codex') {
      let i = 0;
      while (args[i] === '-c' || args[i] === '--config') i += 2;
      if (
        args[i] !== 'app-server' ||
        args.some(
          (v, index) =>
            v === 'daemon' ||
            v === 'proxy' ||
            (v === '--listen' && args[index + 1] !== 'stdio://') ||
            (v.startsWith('--listen=') && v !== '--listen=stdio://'),
        )
      )
        return;
    } else if (
      !['--input-format', '--output-format'].every(
        (flag) =>
          args.includes(flag) && args[args.indexOf(flag) + 1] === 'stream-json',
      ) ||
      args.some((v) => /^--sdk-url(?:=|$)/.test(v))
    )
      return;
    let owner = worker.parent;
    const chain = [{ pid, start: worker.start, parent: owner }];
    // Claude 2.1.354 starts its worker through one packaged helper.
    if (
      provider === 'claude' &&
      executableId(proc.file(owner, 'exe')) ===
        providerImage(path.join(path.dirname(app), 'resources', 'disclaimer'))
    ) {
      const helper = proc.stat(owner);
      chain.push({ pid: owner, start: helper.start, parent: helper.parent });
      owner = helper.parent;
    }
    // Chromium can put its Node utility process under the zygote on Linux.
    for (let depth = 0; depth < 5 && owner > 1; depth++) {
      if (executableId(proc.file(owner, 'exe')) !== image) return;
      const parent = proc.stat(owner);
      chain.push({ pid: owner, start: parent.start, parent: parent.parent });
      const role = proc.args(owner, app).find((v) => /^--type(?:=|$)/.test(v));
      if (!role) {
        if (
          !desktopCore(provider, proc.file(pid, 'exe'), app, configured) ||
          !chain.every((entry) => {
            const current = proc.stat(entry.pid);
            return (
              current.start === entry.start && current.parent === entry.parent
            );
          })
        )
          return;
        return { pid: owner, start: parent.start };
      }
      if (role !== '--type=utility' && role !== '--type=zygote') return;
      owner = parent.parent;
    }
  } catch {
    return;
  }
}

function desktopDir(provider: WindowProvider, owner: Owner, create = false) {
  const root = runtimeDir();
  if (create) fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  ownedDirectory(root, true);
  return path.join(
    root,
    ['desktop', provider, owner.pid, owner.start].join('-'),
  );
}
function desktopRecordFile(
  provider: WindowProvider,
  owner: Owner,
  pid: number,
  start: string,
  session: string,
) {
  const dir = desktopDir(provider, owner, true);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  ownedDirectory(dir, true);
  return path.join(dir, [pid, start, session].join('-') + '.json');
}
/** Whether the provider's hooks have reported a desktop chat since they were set
 * up. Until then they may not be trusted, so silence says nothing. */
export function hooksHeard(provider: WindowProvider, epoch: string): boolean {
  try {
    const stored = readOwned(heardFile(provider), true, 256).toString();
    return stored.trim() === JSON.stringify(epoch);
  } catch {
    return false;
  }
}
function rememberHeard(provider: WindowProvider, epoch: string): void {
  if (hooksHeard(provider, epoch)) return;
  try {
    writeOwned(heardFile(provider), epoch);
  } catch {
    /* The report itself matters more. */
  }
}
export function writeDesktopReport(
  event: StatusRecord,
  name: string,
  proc: Procfs,
  toolName?: string,
) {
  const owner = event.desktop;
  if (!owner) return;
  const file = desktopRecordFile(
    event.provider,
    owner,
    event.pid,
    event.start,
    event.session,
  );
  withOwnedLock(path.join(path.dirname(file), 'events.lock'), () => {
    if (
      readConfig()[event.provider]?.epoch !== event.epoch ||
      proc.stat(event.pid).start !== event.start ||
      proc.stat(owner.pid).start !== owner.start
    )
      return;
    rememberHeard(event.provider, event.epoch);
    if (name === 'SessionEnd') {
      fs.rmSync(file, { force: true });
      return;
    }
    let prior;
    try {
      const stored = parse('omarchyRequest', readOwned(file, true, 4096));
      if (stored.epoch === event.epoch) prior = stored;
    } catch (error) {
      // An unreadable Claude record is replaced, or it would block every event.
      if (
        event.provider === 'codex' &&
        !event.kind &&
        !event.completion &&
        (error as NodeJS.ErrnoException).code !== 'ENOENT'
      )
        throw error;
    }
    const next = nextReport(prior, event, name, toolName);
    if (next) writeOwned(file, next);
  });
}
/** The process is known to be over, not just unreadable for a moment. */
function ended({ pid, start }: Owner, proc: Procfs): boolean {
  try {
    return proc.stat(pid).start !== start;
  } catch (error) {
    return ['ENOENT', 'ESRCH'].includes(
      (error as NodeJS.ErrnoException).code ?? '',
    );
  }
}
export interface DesktopReports {
  /** The newest status of each chat. */
  reports: DesktopReport[];
  /** Chats whose record exists but could not be confirmed. True means that a
   * record could not be read, so it may be about any chat. */
  doubted: ReadonlySet<string> | true;
}
export function desktopReports(
  provider: WindowProvider,
  owner: Owner,
  cfg: ReturnType<typeof readConfig>,
  proc: Procfs,
  packages = desktopPackages,
): DesktopReports {
  const setup = cfg[provider];
  const newest = new Map<
    string,
    { chat?: string; activity?: DesktopReport['activity']; at: number }
  >();
  const doubted = new Set<string>();
  const doubtful = (): DesktopReports => ({ reports: [], doubted: true });
  if (!setup) return { reports: [], doubted };
  let dir: string, files: string[];
  try {
    dir = desktopDir(provider, owner);
    ownedDirectory(dir, true);
    files = fs.readdirSync(dir);
  } catch (error) {
    // No observed desktop events yet, unless the folder cannot be read.
    return (error as NodeJS.ErrnoException).code === 'ENOENT'
      ? { reports: [], doubted }
      : doubtful();
  }
  if (files.length > 4096) return doubtful();
  let unread = false;
  for (const name of files) {
    const match =
      /^(\d+)-(\d+)-([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\.json$/.exec(
        name,
      );
    if (!match) continue;
    const [, reporterPid, reporterStart, session] = match;
    const file = path.join(dir, name);
    let event: StatusRecord, at: number;
    try {
      at = fs.lstatSync(file).mtimeMs;
      event = parse('omarchyRequest', readOwned(file, true, 4096));
    } catch (error) {
      // The session may have ended since the folder was listed.
      unread ||= (error as NodeJS.ErrnoException).code !== 'ENOENT';
      continue;
    }
    if (
      event.desktop?.pid !== owner.pid ||
      event.desktop.start !== owner.start ||
      event.epoch !== setup.epoch ||
      event.provider !== provider ||
      event.session !== session ||
      event.pid !== Number(reporterPid) ||
      event.start !== reporterStart ||
      !event.revision
    )
      continue;
    const chat = provider === 'codex' ? session : event.desktop.chat;
    const worker = { pid: event.pid, start: event.start };
    const over = ended(worker, proc);
    if (!over) {
      const live = desktopWorkerOwner(
        provider,
        worker,
        setup.executable,
        proc,
        packages,
      );
      if (live?.pid !== owner.pid || live.start !== owner.start) {
        if (chat) doubted.add(chat);
        continue;
      }
    }
    // A reply stays unread after its worker exits. Anything else needs one, but
    // still replaces what an earlier worker of the chat had reported.
    const activity =
      over && !event.completion ? undefined : reportedActivity(event);
    const key = chat ?? session;
    if (at >= (newest.get(key)?.at ?? 0))
      newest.set(key, { chat, activity, at });
  }
  return {
    // An older record of a doubted chat says nothing about it now.
    reports: [...newest.values()].flatMap(({ chat, activity }) =>
      !activity || (chat && doubted.has(chat)) ? [] : { chat, activity },
    ),
    doubted: unread || doubted,
  };
}
