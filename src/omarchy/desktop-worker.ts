import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { WindowProvider } from '../domain/omarchy';
import { executableId, providerImage, type Procfs } from './proc';
import {
  ownedDirectory,
  readOwned,
  runtimeDir,
  withOwnedLock,
  writeOwned,
  readConfig,
} from './files';
import { parse } from '../schemas';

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
interface DesktopReport {
  chat?: string;
  activity:
    | { state: 'question' | 'approval' | 'error' | 'done'; attentionId: string }
    | { state: 'ready' | 'working'; attentionId: null };
}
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
  const toolResult = [
    'PostToolUse',
    'PostToolUseFailure',
    'PermissionDenied',
  ].includes(name);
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
export function writeDesktopReport(
  event: ReturnType<typeof parse<'omarchyRequest'>>,
  name: string,
  proc: Procfs,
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
    if (name === 'SessionEnd') {
      fs.rmSync(file, { force: true });
      return;
    }
    if (event.kind || event.completion) {
      writeOwned(file, event);
      return;
    }
    let prior;
    try {
      const stored = parse('omarchyRequest', readOwned(file, true, 4096));
      if (stored.epoch === event.epoch) prior = stored;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    const activity = nextActivity(
      prior && { ...prior.desktop, ...prior },
      name,
      owner.tool,
    );
    if (!activity) return;
    if (
      prior?.desktop?.activity === activity &&
      prior.desktop.chat === owner.chat
    )
      return;
    writeOwned(file, { ...event, desktop: { ...owner, activity } });
  });
}
export function desktopReports(
  provider: WindowProvider,
  owner: Owner,
  cfg: ReturnType<typeof readConfig>,
  proc: Procfs,
  packages = desktopPackages,
): DesktopReport[] {
  const result: DesktopReport[] = [];
  const setup = cfg[provider];
  if (!setup) return result;
  try {
    const dir = desktopDir(provider, owner);
    ownedDirectory(dir, true);
    const files = fs.readdirSync(dir);
    if (files.length > 4096) return result;
    for (const file of files.sort()) {
      const match =
        /^(\d+)-(\d+)-([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\.json$/.exec(
          file,
        );
      if (!match) continue;
      const [, reporterPid, reporterStart, session] = match;
      let event: ReturnType<typeof parse<'omarchyRequest'>>;
      try {
        event = parse(
          'omarchyRequest',
          readOwned(path.join(dir, file), true, 4096),
        );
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
        const live = desktopWorkerOwner(
          provider,
          { pid: event.pid, start: event.start },
          setup.executable,
          proc,
          packages,
        );
        if (live?.pid !== owner.pid || live.start !== owner.start) continue;
      } catch {
        continue;
      }
      const chat = provider === 'codex' ? session : event.desktop?.chat;
      if (event.desktop.activity) {
        if (!event.kind && !event.request && !event.completion)
          result.push({
            chat,
            activity: { state: event.desktop.activity, attentionId: null },
          });
      } else if (
        event.kind &&
        event.request === event.revision &&
        !event.completion
      ) {
        result.push({
          chat,
          activity: {
            state: event.kind === 'permission' ? 'approval' : 'question',
            attentionId: session + '/' + event.revision,
          },
        });
      } else if (event.completion && !event.kind && !event.request) {
        result.push({
          chat,
          activity: {
            state: event.completion,
            attentionId: session + '/' + event.revision,
          },
        });
      }
    }
  } catch {
    /* No observed desktop events yet. */
  }
  return result;
}
