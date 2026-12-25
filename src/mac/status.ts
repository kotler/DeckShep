import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { reviewedAutomatically } from '../agents/codex/reviewer';
import {
  digest,
  hookEvents,
  hookMeaning,
  nextReport,
  reportedActivity,
  type DesktopReport,
  type StatusRecord,
} from '../agents/shared/desktop-status';
import type { WindowProvider } from '../domain/window-roster';
import { readOwned, withFileLock, writeOwned } from '../platform/owned-files';
import { pluginDirectory } from '../platform/paths';
import { parse } from '../schemas';
import { desktopConversation } from '../schemas/omarchy';
import type { RunningApp } from './system';
import {
  desktopWorker,
  processes,
  type DesktopWorker,
  type ProcessId,
} from './workers';

const KEPT_MS = 7 * 24 * 60 * 60 * 1000;
/** How long an app's processes count as running once they cannot be read. It
 * covers a few readings, each up to 1.8 s late, and little that has ended. */
const PROVEN_MS = 10_000;
const stateDirectory = () => path.join(pluginDirectory, 'state');
const recordsIn = (state: string) => path.join(state, 'desktop');

/** The current Show status consent, or undefined while it is off. */
function consent(provider: WindowProvider, state: string): string | undefined {
  try {
    return parse(
      'macHookSetup',
      readOwned(path.join(state, provider + '-setup.json')),
    ).desktop?.epoch;
  } catch {
    return undefined;
  }
}
/** How Claude's desktop app marks its own agents. */
export const fromClaudeDesktop = (entry: string | undefined): boolean =>
  ['claude-desktop', 'claude-desktop-3p'].includes(entry ?? '');
interface RecordPorts {
  parent: number;
  environment: NodeJS.ProcessEnv;
  state: string;
  processes: typeof processes;
}
/**
 * Stores what one hook says about a desktop chat. Returns false when the event
 * is not a desktop app's, or when Show status is off.
 */
export async function recordDesktopHook(
  provider: WindowProvider,
  raw: Buffer,
  {
    parent = process.ppid,
    environment = process.env,
    state = stateDirectory(),
    processes: list = processes,
  }: Partial<RecordPorts> = {},
): Promise<boolean> {
  const epoch = consent(provider, state);
  if (!epoch) return false;
  if (
    provider === 'claude' &&
    !fromClaudeDesktop(environment.CLAUDE_CODE_ENTRYPOINT)
  )
    return false;
  const found = desktopWorker(provider, parent, await list());
  if (!found) return false;
  try {
    await store(provider, epoch, raw, found, environment, state, list);
  } catch {
    // An event that cannot be stored says nothing, but it is still a chat's.
  }
  return true;
}
async function store(
  provider: WindowProvider,
  epoch: string,
  raw: Buffer,
  { worker, app }: DesktopWorker,
  environment: NodeJS.ProcessEnv,
  state: string,
  list: typeof processes,
): Promise<void> {
  const input = parse('macHook', raw);
  const name = input.hook_event_name;
  if (!hookEvents[provider].includes(name)) return;
  if (provider === 'codex' && reviewedAutomatically(input)) return;
  const { kind, asyncQuestion, completion } = hookMeaning(
    provider,
    input,
    true,
  );
  const revision = randomUUID();
  const event: StatusRecord = {
    provider,
    epoch,
    session: input.session_id,
    ...worker,
    desktop: {
      ...app,
      chat:
        provider === 'claude'
          ? desktopConversation.claude.safeParse(
              environment.CLAUDE_CODE_HOST_SESSION_ID,
            ).data
          : undefined,
      asyncQuestion: asyncQuestion || undefined,
      tool: digest(input.tool_use_id),
    },
    kind,
    request: kind ? revision : null,
    revision,
    completion,
  };
  const directory = recordsIn(state);
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const file = path.join(directory, `${provider}-${event.session}.json`);
  const current = await list([worker.pid, app.pid]);
  // Tools run in parallel, so their hooks can overlap.
  withFileLock(path.join(directory, 'events.lock'), () => {
    if (
      consent(provider, state) !== epoch ||
      !same(worker, current) ||
      !same(app, current)
    )
      return;
    if (name === 'SessionEnd') return fs.rmSync(file, { force: true });
    const next = nextReport(
      stored(file, epoch),
      event,
      name,
      digest(input.tool_name),
    );
    if (next) writeOwned(file, next);
    if (name === 'SessionStart') prune(directory);
  });
}
const same = ({ pid, start }: ProcessId, facts: Map<number, ProcessId>) =>
  facts.get(pid)?.start === start;
function stored(file: string, epoch: string): StatusRecord | undefined {
  try {
    const record = parse('macStatus', readOwned(file, true, 4096));
    return record.epoch === epoch ? record : undefined;
  } catch {
    // A missing or unreadable record is replaced, or it would block every event.
    return undefined;
  }
}
function prune(directory: string): void {
  for (const name of fs.readdirSync(directory)) {
    const file = path.join(directory, name);
    const info = fs.lstatSync(file, { throwIfNoEntry: false });
    if (info && name.endsWith('.json') && Date.now() - info.mtimeMs > KEPT_MS)
      fs.rmSync(file, { force: true });
  }
}
/** Stores that a turn DeckShep ended is over, as Claude sends no event. A turn
 * that finished or failed by itself keeps its own status. */
export function settleDesktopTurn(
  provider: WindowProvider,
  session: string,
  state = stateDirectory(),
): void {
  const directory = recordsIn(state);
  if (!fs.existsSync(directory)) return;
  const file = path.join(directory, `${provider}-${session}.json`);
  withFileLock(path.join(directory, 'events.lock'), () => {
    const epoch = consent(provider, state);
    const record = epoch && stored(file, epoch);
    if (!record || !record.desktop || record.completion) return;
    writeOwned(file, {
      ...record,
      kind: null,
      request: null,
      desktop: { ...record.desktop, activity: 'ready', calls: [] },
    });
  });
}
/** Forgets every status an app's hooks stored. */
export function clearDesktopStatus(
  provider: WindowProvider,
  state = stateDirectory(),
): void {
  const directory = recordsIn(state);
  if (!fs.existsSync(directory)) return;
  for (const name of fs.readdirSync(directory))
    if (name.startsWith(provider + '-') && name.endsWith('.json'))
      fs.rmSync(path.join(directory, name), { force: true });
}

export interface StatusReader {
  /** The newest status of each chat. Empty while Show status is off. Rejects
   * when it cannot tell. `fresh` accepts only processes seen running now. */
  reports(app: RunningApp, fresh?: boolean): Promise<DesktopReport[]>;
  /** Whether this app's hooks have reported since Show status was turned on.
   * Until then its hooks may not be trusted, so silence says nothing. */
  heard(provider: WindowProvider): boolean;
}
interface Proof {
  launch: string;
  at: number;
  asked: Set<number>;
  facts: Map<number, ProcessId>;
}
export class HookStatus implements StatusReader {
  /** Each app's processes, as last read. */
  readonly #proofs = new Map<WindowProvider, Proof>();
  constructor(
    private readonly state = stateDirectory(),
    private readonly list = processes,
    private readonly now: () => number = Date.now,
  ) {}
  /** One slow `ps` must not make a waiting chat look idle. The records are read
   * again every time, so only the proof that a process still runs is reused. */
  private async running(
    { provider, launch }: RunningApp,
    pids: number[],
    fresh: boolean,
  ): Promise<Map<number, ProcessId>> {
    try {
      const facts = await this.list(pids);
      this.#proofs.set(provider, {
        launch,
        at: this.now(),
        asked: new Set(pids),
        facts,
      });
      return facts;
    } catch (error) {
      const proof = this.#proofs.get(provider);
      if (
        fresh ||
        proof?.launch !== launch ||
        this.now() - proof.at > PROVEN_MS ||
        !pids.every((pid) => proof.asked.has(pid))
      )
        throw error;
      return proof.facts;
    }
  }
  heard(provider: WindowProvider): boolean {
    const epoch = consent(provider, this.state);
    const directory = recordsIn(this.state);
    if (!epoch || !fs.existsSync(directory)) return false;
    return fs
      .readdirSync(directory)
      .some(
        (name) =>
          name.startsWith(provider + '-') &&
          name.endsWith('.json') &&
          !!stored(path.join(directory, name), epoch)?.desktop,
      );
  }
  async reports(app: RunningApp, fresh = false): Promise<DesktopReport[]> {
    const { provider, pid } = app;
    const epoch = consent(provider, this.state);
    const directory = recordsIn(this.state);
    if (!epoch || !fs.existsSync(directory)) return [];
    const records = fs.readdirSync(directory).flatMap((name) => {
      if (!name.startsWith(provider + '-') || !name.endsWith('.json'))
        return [];
      const file = path.join(directory, name);
      const at = fs.lstatSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0;
      const record = stored(file, epoch);
      return record?.desktop?.pid === pid &&
        name === `${provider}-${record.session}.json`
        ? [{ at, record, desktop: record.desktop }]
        : [];
    });
    if (!records.length) return [];
    const live = await this.running(
      app,
      [...new Set([pid, ...records.map(({ record }) => record.pid)])],
      fresh,
    );
    const newest = new Map<string, DesktopReport>();
    for (const { at, record, desktop } of records.sort((a, b) => b.at - a.at)) {
      const activity = reportedActivity(record);
      // A reply stays unread after its worker exits. Anything else needs one.
      if (
        !activity ||
        !same(desktop, live) ||
        (!record.completion && !same(record as ProcessId, live))
      )
        continue;
      const chat = provider === 'codex' ? record.session : desktop.chat;
      const key = chat ?? record.session;
      if (!newest.has(key))
        newest.set(key, {
          chat,
          activity,
          appStartedAt: Number(desktop.start) * 1000,
          ...(activity.state === 'done' ? { doneAt: at } : {}),
        });
    }
    return [...newest.values()];
  }
}
export const desktopStatusEnabled = (
  provider: WindowProvider,
  state = stateDirectory(),
): boolean => consent(provider, state) !== undefined;
