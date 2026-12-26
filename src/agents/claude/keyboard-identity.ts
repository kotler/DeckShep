import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { exec } from '../../platform/exec';
import type { AgentSnapshot } from '../../domain/types';
const {
  processInfo,
  defaultBindings,
  nativeRelease,
  session,
} = require('./state');

// Claude writes procStart using ps in UTC. Keep the hook reader's own
// timestamp convention separate from this CLI registration comparison.
export function registeredProcess(pid: number, execute = exec) {
  return processInfo(pid, (file: string, args: string[]) =>
    execute(file, args, { env: { LC_ALL: 'C', TZ: 'UTC' } }),
  );
}

const configuration = () =>
  process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');

/** Claude publishes its interactive CLI registration under the effective config
 * directory. Use only the record for the Rex foreground PID. No directory scan,
 * hook, environment read or transcript lookup is needed. */
async function registration(
  agent: AgentSnapshot,
  inspect: typeof registeredProcess,
  directory: string,
  keys: boolean,
) {
  const fail = () => Error('Check Claude CLI');
  if (
    agent.app !== 'claude-code' ||
    !Number.isSafeInteger(agent.pid) ||
    agent.pid <= 1 ||
    !agent.cwd ||
    !path.isAbsolute(agent.cwd) ||
    !path.isAbsolute(directory)
  )
    throw fail();
  try {
    const fact = await inspect(agent.pid);
    if (fact.pid !== agent.pid || !nativeRelease(fact.version)) throw fail();
    const registrations = path.join(directory, 'sessions');
    for (const folder of [directory, registrations]) {
      const s = fs.lstatSync(folder);
      if (!s.isDirectory() || s.uid !== process.getuid?.() || s.mode & 0o022)
        throw fail();
    }
    if (keys && !defaultBindings(directory)) throw Error('Custom Claude keys');
    const fd = fs.openSync(
      path.join(registrations, agent.pid + '.json'),
      fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK,
    );
    try {
      const s = fs.fstatSync(fd);
      if (
        !s.isFile() ||
        s.nlink !== 1 ||
        s.uid !== process.getuid?.() ||
        s.mode & 0o022 ||
        s.size > 32768
      )
        throw fail();
      const record = JSON.parse(fs.readFileSync(fd, 'utf8'));
      if (
        record.pid !== agent.pid ||
        record.pidDomain !== 'darwin' ||
        record.kind !== 'interactive' ||
        record.entrypoint !== 'cli' ||
        record.version !== fact.version ||
        record.cwd !== agent.cwd ||
        !session(record.sessionId) ||
        typeof record.procStart !== 'string' ||
        record.procStart.trim().replace(/\s+/g, ' ') !== fact.startedAt
      )
        throw fail();
      return { fact, record, fail };
    } finally {
      fs.closeSync(fd);
    }
  } catch (error) {
    if ((error as Error).message === 'Custom Claude keys') throw error;
    throw fail();
  }
}

/** When Claude last changed its status. Only a complete time counts. */
function changedAt(record: { statusUpdatedAt?: unknown }): number | undefined {
  const at = record.statusUpdatedAt as number;
  return Number.isSafeInteger(at) && at > 0 && at <= Date.now()
    ? at
    : undefined;
}
const digest = (...fields: unknown[]) =>
  createHash('sha256').update(JSON.stringify(fields)).digest('hex');

/** The process that DeckShep may send a key to, and its turn while it works. */
export async function claudeKeyboardIdentity(
  agent: AgentSnapshot,
  inspect = registeredProcess,
  directory = configuration(),
): Promise<string> {
  const { fact, record, fail } = await registration(
    agent,
    inspect,
    directory,
    true,
  );
  // Rex refreshes its report while Claude is still on the same turn.
  // Claude's own transition to busy identifies this interruptible interval.
  if (agent.state === 'unknown' && record.status !== 'idle') throw fail();
  const working = agent.state === 'working';
  const at = changedAt(record);
  if (working && (record.status !== 'busy' || !at)) throw fail();
  return digest(
    fact.pid,
    fact.startedAt,
    fact.executable,
    fact.version,
    directory,
    record.sessionId,
    ...(working ? [at] : []),
  );
}

/** A Claude that waits for an answer: which process and since when. */
export interface ClaudeWait {
  pid: number;
  /** Seconds since 1970, as DeckShep's hook check gives it. */
  start: string;
  session: string;
  since: number;
}
/** Claude says when it began to wait, and waits for nothing else then. No key
 * is sent for this, so custom shortcuts do not matter. */
export async function claudeWait(
  agent: AgentSnapshot,
  inspect = registeredProcess,
  directory = configuration(),
): Promise<ClaudeWait> {
  const { fact, record, fail } = await registration(
    agent,
    inspect,
    directory,
    false,
  );
  const since = changedAt(record);
  const start = Date.parse(fact.startedAt + ' UTC') / 1000;
  if (record.status !== 'waiting' || !since || !Number.isSafeInteger(start))
    throw fail();
  return {
    pid: fact.pid,
    start: String(start),
    session: record.sessionId,
    since,
  };
}
