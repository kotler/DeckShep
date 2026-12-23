import type { WindowProvider } from '../domain/window-roster';
import { exec } from '../platform/exec';

export interface ProcessId {
  pid: number;
  /** Seconds since 1970, so a reused process ID is not the same process. */
  start: string;
}
interface ProcessFact extends ProcessId {
  parent: number;
  command: string;
}
/** An agent working for a desktop app, and the app's own main process. */
export interface DesktopWorker {
  worker: ProcessId;
  app: ProcessId;
}
const mainProcess: Record<WindowProvider, RegExp> = {
  claude: /^(\/.*\/Claude\.app\/Contents\/)MacOS\/Claude$/,
  codex: /^(\/.*\/ChatGPT\.app\/Contents\/)MacOS\/ChatGPT$/,
};
const row =
  /^\s*(\d+)\s+(\d+)\s+([A-Z][a-z]{2} [A-Z][a-z]{2}\s+\d{1,2} \d{2}:\d{2}:\d{2} \d{4})\s+(.+?)\s*$/;

/** This user's processes, or only the ones named. Never reads arguments. */
export async function processes(
  only?: number[],
  run = exec,
): Promise<Map<number, ProcessFact>> {
  const output = await run(
    '/bin/ps',
    [
      ...(only ? ['-p', only.join(',')] : ['-x']),
      '-o',
      'pid=,ppid=,lstart=,comm=',
    ],
    {
      maxBuffer: 4e6,
      env: { LC_ALL: 'C', TZ: 'UTC' },
      message: 'Processes unavailable',
    },
  );
  const facts = new Map<number, ProcessFact>();
  for (const line of output.split('\n')) {
    const match = row.exec(line);
    if (!match) continue;
    const pid = Number(match[1]);
    const start = Date.parse(match[3] + ' UTC') / 1000;
    if (!Number.isSafeInteger(start)) continue;
    facts.set(pid, {
      pid,
      parent: Number(match[2]),
      start: String(start),
      command: match[4],
    });
  }
  return facts;
}
/**
 * The desktop app's agent that ran a hook. The nearest agent has to be the
 * app's own, started from inside its bundle. An agent in a terminal, or one that
 * a chat's agent started itself, has a shell above it and is not a chat.
 */
export function desktopWorker(
  provider: WindowProvider,
  from: number,
  facts: Map<number, ProcessFact>,
): DesktopWorker | undefined {
  let current = facts.get(from);
  for (let depth = 0; current && depth < 8; depth++) {
    if (current.command.split('/').at(-1) === provider) break;
    current = facts.get(current.parent);
  }
  if (current?.command.split('/').at(-1) !== provider) return;
  const worker = current;
  const above: ProcessFact[] = [];
  for (let depth = 0; depth < 5; depth++) {
    current = facts.get(current.parent);
    if (!current) return;
    above.push(current);
    const bundle = mainProcess[provider].exec(current.command)?.[1];
    if (!bundle) continue;
    return above.every(({ command }) => command.startsWith(bundle))
      ? {
          worker: { pid: worker.pid, start: worker.start },
          app: { pid: current.pid, start: current.start },
        }
      : undefined;
  }
}
