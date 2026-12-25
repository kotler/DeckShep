import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import type {
  DictationFace,
  DictationPlace,
  DictationPort,
  Talk,
} from '../app/window-controller';
import type { WindowAgent } from '../domain/window-roster';
import { exec } from '../platform/exec';
import { parse } from '../schemas';
import { readOwned } from './files';

const PROGRAM = '/usr/bin/superwhisper';
const BUS = 'com.superwhisper.Indicator';
/** How often the phase is read while DeckShep's own dictation runs. */
const POLL_MS = 200;
/** A hung service must not hold up the agent keys. */
const LOOK_MS = 250;
/** A start needs a phase that was read this recently. */
const FRESH_MS = 2000;
const START_MS = 4000;
/** After a start that seemed to fail, the microphone may still come on. */
const LATE_MS = 30_000;
/** Between two stops, and how long a stopped start may stay silent. */
const STOP_MS = 1000;
const QUIET_MS = 3000;
const STOPS = 3;
const LOST_MS = 5000;
/** The words are typed into the window in front, so jumps wait this long at most. */
const TYPING_MS = 10_000;
export const LIMIT_MS = 120_000;
/** The guard's own limit, for a plugin that hangs. */
const GUARD_S = LIMIT_MS / 1000 + 10;

type Verb = 'start' | 'stop' | 'cancel';
/** Ends the guard, which first sends `last` if there is one. */
type Release = (last?: 'stop' | 'cancel') => void;
export interface OmarchyDictationPorts {
  /** Omarchy's saved dictation program. Undefined when none is chosen. */
  choice(): string | undefined;
  /** What Superwhisper is doing. Never its text. */
  phase(): Promise<string>;
  run(verb: Verb): Promise<void>;
  /** Starts a process that ends dictation when this one cannot. */
  guard(): Release;
  later(run: () => void, ms: number): void;
}
/** Omarchy keeps the choice in a file of one word. */
function choice(): string | undefined {
  const file = path.join(
    process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'),
    'omarchy/defaults/dictation',
  );
  try {
    return readOwned(file, false, 128).toString().trim() || undefined;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}
/** Only this property is read. The program's status command and socket also carry
 * the last dictated text. */
const phase = async () =>
  parse(
    'omarchyDictationPhase',
    await exec(
      '/usr/bin/busctl',
      [
        ...['--user', '--json=short', '--auto-start=no', '--timeout=1'],
        ...['get-property', BUS, '/com/superwhisper/Indicator', BUS, 'Phase'],
      ],
      { timeout: 1200, maxBuffer: 4096 },
    ),
  ).data;
/** Detached, so that a stop still arrives when the plugin is closing. */
const run = (verb: Verb) =>
  new Promise<void>((resolve, reject) => {
    const child = spawn(PROGRAM, [verb], { detached: true, stdio: 'ignore' });
    const failed = () => reject(Error('Dictation command failed'));
    child.once('error', failed);
    child.once('exit', (code) => (code === 0 ? resolve() : failed()));
    child.unref();
  });
/** Waits for its release. A closed pipe or the time limit discards the dictation
 * instead, so a plugin that crashed or hung cannot leave the microphone on. */
export function dictationGuard(program = PROGRAM, seconds = GUARD_S): Release {
  const child = spawn(
    '/usr/bin/bash',
    [
      '-c',
      'read -r -t "$2" word; case $word in done) ;; stop) exec "$1" stop ;; *) exec "$1" cancel ;; esac',
      'deckshep-dictation-guard',
      program,
      String(seconds),
    ],
    { detached: true, stdio: ['pipe', 'ignore', 'ignore'] },
  );
  child.on('error', () => {});
  child.stdin.on('error', () => {});
  if (!child.pid) throw Error('Dictation guard unavailable');
  child.unref();
  return (last) => {
    if (child.stdin.writable) child.stdin.end((last ?? 'done') + '\n');
  };
}
const native: OmarchyDictationPorts = {
  choice,
  phase,
  run,
  guard: () => dictationGuard(),
  later: (run, ms) => void setTimeout(run, ms).unref(),
};

/** The dictation that this key started. */
interface Own {
  /** Where it began: a window, or one chat of it. */
  agent: string;
  at: number;
  /** The microphone has been on. */
  heard?: boolean;
  failed?: boolean;
  release: Release;
  ending?: {
    verb: 'stop' | 'cancel';
    at: number;
    sentAt: number;
    sent: number;
  };
}
/** The microphone key on Omarchy: Superwhisper listens, and types the words into the
 * window in front when it stops. So a stop needs an agent there that can take them. */
export class OmarchyDictation implements DictationPort {
  #enabled = false;
  #choice?: string;
  #phase?: string;
  #readAt = -Infinity;
  #reading?: Promise<void>;
  #polling = false;
  #own?: Own;
  #place: DictationPlace = 'lost';
  #agents: ReadonlySet<string> = new Set();
  #sent: Promise<void> = Promise.resolve();
  #sending = 0;
  #changed = () => {};
  constructor(
    private readonly ports: OmarchyDictationPorts = native,
    private readonly now: () => number = () => performance.now(),
  ) {}

  listen(changed: () => void): void {
    this.#changed = changed;
  }
  /** Follows consent and the phase. Part of every reading of the desktop. */
  async look(enabled: boolean): Promise<void> {
    this.#enabled = enabled;
    if (!enabled) this.gone();
    if (!enabled && !this.#own) {
      this.#phase = undefined;
      return;
    }
    await Promise.race([
      this.read(),
      new Promise<void>((resolve) => this.ports.later(resolve, LOOK_MS)),
    ]);
  }
  /** The agents that have a window now. */
  open(agents: ReadonlySet<string>): void {
    this.#agents = agents;
  }
  private read(): Promise<void> {
    return (this.#reading ??= this.observe().finally(() => {
      this.#reading = undefined;
    }));
  }
  private async observe(): Promise<void> {
    const before = this.stamp();
    try {
      this.#choice = this.ports.choice();
      this.#phase =
        this.#choice === 'superwhisper' || this.#own
          ? await this.ports.phase()
          : undefined;
      this.#readAt = this.now();
    } catch {
      this.#phase = undefined;
    }
    this.settle();
    if (this.stamp() !== before) this.#changed();
  }
  private stamp(): string {
    const own = this.#own;
    return JSON.stringify([
      this.#choice,
      this.#phase,
      own && [own.agent, own.failed, own.ending?.sent],
    ]);
  }
  private poll(): void {
    if (this.#polling) return;
    this.#polling = true;
    this.ports.later(() => {
      this.#polling = false;
      if (!this.#own) return;
      void this.read().then(() => {
        if (this.#own) this.poll();
      });
    }, POLL_MS);
  }
  private settle(): void {
    const own = this.#own,
      phase = this.#phase,
      now = this.now();
    if (!own) return;
    const { ending } = own;
    if (phase === undefined) {
      // The program is gone, or no longer says whether it listens.
      if (now - Math.max(own.at, this.#readAt) < LOST_MS) return;
      this.send('cancel');
      return this.finish(own);
    }
    if (phase === 'recording') {
      own.heard = true;
      own.failed = false;
    }
    if (phase === 'idle') {
      const quiet = ending
        ? !this.#sending && now - ending.sentAt > QUIET_MS
        : now - own.at > LATE_MS;
      if (own.heard || quiet) return this.finish(own);
      if (!ending && now - own.at > START_MS) own.failed = true;
      return;
    }
    if (!ending) {
      if (own.heard && phase !== 'recording') {
        // Ended at the keyboard, or by the program itself.
        own.ending = { verb: 'stop', at: now, sentAt: now, sent: STOPS };
        own.release();
      } else if (now - own.at >= LIMIT_MS) this.end(own, this.lastVerb(own));
      return;
    }
    if (phase !== 'recording') {
      // It has let go of the microphone. A crash must not lose the words now.
      if (own.heard) own.release();
      return;
    }
    // A stop can arrive before the microphone is on. It does nothing when it is off.
    if (
      !this.#sending &&
      ending.sent < STOPS &&
      now - ending.sentAt > STOP_MS
    ) {
      if (this.#place !== 'ready') ending.verb = 'cancel';
      ending.sent++;
      ending.sentAt = now;
      this.send(ending.verb);
    }
  }
  private finish(own: Own): void {
    own.release();
    this.#own = undefined;
  }
  private send(verb: Verb, failed = () => {}): void {
    this.#sending++;
    // In order, so that a quick stop cannot overtake its start.
    this.#sent = this.#sent
      .then(() => this.ports.run(verb))
      .catch(failed)
      .finally(() => this.#sending--);
  }
  private end(own: Own, verb: 'stop' | 'cancel'): void {
    const now = this.now();
    own.ending = { verb, at: now, sentAt: now, sent: 1 };
    this.send(verb);
    this.#changed();
  }
  /** How to end without a press. The words are only typed where they belong. */
  private lastVerb(own: Own) {
    return own.heard && this.#place === 'ready' ? 'stop' : 'cancel';
  }
  private get stuck(): boolean {
    const ending = this.#own?.ending;
    return (
      !!ending &&
      this.#phase === 'recording' &&
      ending.sent >= STOPS &&
      this.now() - ending.sentAt > STOP_MS
    );
  }
  get active(): string | undefined {
    return this.#own?.failed ? undefined : this.#own?.agent;
  }
  /** Several agents in one window share its keyboard, so none of them is meant. */
  takes(agent: WindowAgent): boolean {
    return agent.members.length < 2;
  }
  face(app: string, front: boolean): DictationFace {
    const own = this.#own;
    const grey = (...lines: string[]): DictationFace => ({
      key: app,
      icon: 'micOff',
      lines,
    });
    if (own && !own.failed) return { key: own.agent, ...this.running(own) };
    if (!this.#enabled) return grey('Not', 'turned on');
    if (!this.#choice) return grey('Set', 'dictation');
    if (this.#choice !== 'superwhisper') return grey('Not', 'supported');
    if (this.#phase === undefined) return grey('Not running');
    if (this.#phase === 'warming') return grey('Warming up');
    if (this.#phase !== 'idle') return grey('Mic in use');
    if (!front) return grey('Agent', 'not ready');
    return {
      does: 'start',
      key: app,
      icon: own?.failed ? 'micOff' : 'mic',
      lines: own?.failed ? ['Did not', 'start'] : ['Dictate'],
      tone: 'plain',
    };
  }
  private running(own: Own): Omit<DictationFace, 'key'> {
    if (own.ending && !this.stuck)
      return { icon: 'mic', lines: ['Finishing'], tone: 'plain' };
    const live = { icon: 'micLive', tone: 'stop' } as const;
    if (this.#place === 'ready')
      return {
        ...live,
        does: 'stop',
        icon: own.heard ? 'micLive' : 'mic',
        lines: this.stuck
          ? ['Did not', 'stop']
          : [own.heard ? 'Listening' : 'Starting'],
      };
    if (this.#place === 'asking')
      return { ...live, does: 'discard', lines: ['Discard', 'or answer'] };
    return this.#place === 'away' && this.#agents.has(own.agent)
      ? { ...live, does: 'return', lines: ['Back to', 'agent'] }
      : { ...live, does: 'discard', lines: ['Discard'] };
  }
  start(
    app: string,
    shown: string | null,
    talk: Talk,
    beforeWrite: () => void,
  ): void {
    if (
      !this.#enabled ||
      this.#place !== 'ready' ||
      this.ports.choice() !== 'superwhisper' ||
      this.#phase !== 'idle' ||
      this.now() - this.#readAt > FRESH_MS ||
      (this.#own && !this.#own.failed)
    )
      throw Error('Dictation unavailable');
    if (talk.over) return;
    const release = this.ports.guard();
    try {
      beforeWrite();
    } catch (error) {
      release();
      throw error;
    }
    this.#own?.release();
    const own: Own = { agent: shown ?? app, at: this.now(), release };
    this.#own = own;
    this.send('start', () => {
      own.failed = true;
      this.#changed();
    });
    talk.began = true;
    this.poll();
    this.#changed();
  }
  /** By a press, or by the end of a hold. Without an agent in front that can take the
   * words, it goes on listening, and the key says what to do. */
  stop(): void {
    const own = this.#own;
    if (own && (!own.ending || this.stuck) && this.#place === 'ready')
      this.end(own, 'stop');
  }
  discard(): void {
    const own = this.#own;
    if (own && (!own.ending || this.stuck)) this.end(own, 'cancel');
  }
  /** The guard sends the last command, because this process may be about to exit. */
  gone(): void {
    const own = this.#own;
    if (!own) return;
    const verb = own.ending?.verb ?? this.lastVerb(own);
    own.release(verb);
    const now = this.now();
    own.ending ??= { verb, at: now, sentAt: now, sent: 1 };
  }
  close(): void {
    this.gone();
  }
  /** Another agent may be opened while listening: the words go where the user stops.
   * It has to wait while they are being typed. */
  jumping(): boolean {
    const ending = this.#own?.ending;
    return ending?.verb !== 'stop' || this.now() - ending.at > TYPING_MS;
  }
  shown(_id: string | null, place: DictationPlace): void {
    this.#place = place;
  }
}
