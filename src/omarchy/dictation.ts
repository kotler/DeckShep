import fs from 'node:fs';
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
/** The microphone may still come on this long after a start that seemed to fail. */
const LATE_MS = 10_000;
/** A press this soon after another window came to the front was meant for the face
 * before it. */
const ARM_MS = 350;
/** Between two stops, and how long a stopped start may stay silent. */
const STOP_MS = 1000;
const QUIET_MS = 3000;
const LOST_MS = 5000;
const COMMAND_MS = 5000;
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
  /** True only when the service binds async insertion to a verified destination. */
  destinationBound?(): boolean;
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
    // Dotfile managers keep a link here.
    const real = fs.realpathSync(file);
    return readOwned(real, false, 128).toString().trim() || undefined;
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
/** Rejects only when the command says that it failed. After the time limit nobody
 * knows, and the phase has to tell. Detached, so that it outlives the plugin. */
export const runDictation = (
  verb: Verb,
  program = PROGRAM,
  limit = COMMAND_MS,
) =>
  new Promise<void>((resolve, reject) => {
    const child = spawn(program, [verb], { detached: true, stdio: 'ignore' });
    const timer = setTimeout(() => {
      resolve();
      try {
        // The program is a script, which has a child of its own.
        process.kill(-child.pid!, 'SIGKILL');
      } catch {
        // It has just ended.
      }
    }, limit);
    const failed = () => reject(Error('Dictation command failed'));
    child.once('error', () => {
      clearTimeout(timer);
      failed();
    });
    child.once('exit', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else failed();
    });
    child.unref();
  });
/** Waits for its release. A closed pipe or the time limit discards the dictation
 * instead, so a plugin that crashed or hung cannot leave the microphone on. Early on
 * it cancels twice, because the start may still be on its way. */
export function dictationGuard(program = PROGRAM, seconds = GUARD_S): Release {
  const child = spawn(
    '/usr/bin/bash',
    [
      '-c',
      'read -r -t "$2" word; case $word in done) ;; stop) exec "$1" stop ;; *) "$1" cancel; ((SECONDS < 5)) && sleep 1 && exec "$1" cancel ;; esac',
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
  run: (verb) => runDictation(verb),
  // The local Superwhisper contract exposes phase, but no destination token.
  destinationBound: () => false,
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
  /** Nothing seems to listen. It is still followed, in case that changes. */
  quiet?: 'failed' | 'stopped' | 'lost';
  /** A hold ended while the desktop could not be read. */
  letGo?: boolean;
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
  /** The last start was refused by the program itself. */
  #refused = false;
  #place: DictationPlace = 'lost';
  /** The deck is changing what is in front, so nothing may be typed now. */
  #moving = false;
  #shown: string | null = null;
  #placedAt = -Infinity;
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
    const began = this.#own?.agent;
    if (began && this.#agents.has(began) !== agents.has(began)) {
      this.#placedAt = this.now();
      if (!agents.has(began) && this.#own && !this.#own.ending)
        this.end(this.#own, 'cancel');
    }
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
    } catch {
      this.#choice = 'unreadable';
    }
    try {
      this.#phase =
        this.#choice === 'superwhisper' || this.#own
          ? await this.ports.phase()
          : undefined;
      this.#readAt = this.now();
    } catch {
      this.#phase = undefined;
    }
    if (this.#phase !== 'idle') this.#refused = false;
    this.settle();
    if (this.stamp() !== before) this.#changed();
  }
  private stamp(): string {
    const own = this.#own;
    return JSON.stringify([
      this.#choice,
      this.#phase,
      own && [own.agent, own.quiet, own.ending?.sent],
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
    if (phase === undefined) {
      if (now - Math.max(own.at, this.#readAt) < LOST_MS) return;
      // It may still listen, so the guard stays until the phase can be read again,
      // or until the guard itself has sent its last command.
      if (!own.quiet) this.end(own, 'cancel');
      own.quiet = 'lost';
      if (now - own.at > GUARD_S * 1000 + LOST_MS) this.#own = undefined;
      return;
    }
    if (phase === 'idle') {
      if (own.heard) return this.finish(own);
      const since = now - (own.ending?.sentAt ?? own.at);
      if (!this.#sending && since > LATE_MS) return this.finish(own);
      if (own.ending) {
        if (!this.#sending && since > QUIET_MS) own.quiet = 'stopped';
      } else if (since > START_MS) own.quiet = 'failed';
      return;
    }
    const recording = phase === 'recording';
    // Superwhisper inserts after transcription, so a stop is safe only while
    // the original destination is still the window in front. If it moved after
    // stop, ask the service to discard before it can type into the new window.
    if (
      own.ending?.verb === 'stop' &&
      (this.#moving || this.#place !== 'ready' || this.#shown !== own.agent)
    )
      this.end(own, 'cancel');
    // It came on after all, or it can be read again.
    if (recording) {
      own.heard = true;
      // Nobody is talking to it any more.
      if (own.quiet && own.ending?.verb === 'stop') this.end(own, 'cancel');
      own.quiet = undefined;
    }
    const { ending } = own;
    if (!ending) {
      if (own.heard && !recording) {
        // Ended at the keyboard, or by the program itself.
        own.ending = { verb: 'stop', at: now, sentAt: now, sent: 1 };
        own.release();
      } else if (now - own.at >= LIMIT_MS) this.end(own, this.lastVerb(own));
      return;
    }
    if (!recording) {
      // It has let go of the microphone. A crash must not lose the words now.
      if (own.heard) own.release();
      return;
    }
    // A stop can arrive before the microphone is on, when it does nothing.
    if (
      !this.#sending &&
      ending.verb === 'stop' &&
      ending.sent === 1 &&
      now - ending.sentAt > STOP_MS
    ) {
      // A stop is one-shot. If recording is still on after it, discard the
      // late result instead of repeating the delivery command.
      ending.verb = 'cancel';
      ending.sent++;
      ending.sentAt = now;
      this.send('cancel');
    }
  }
  private finish(own: Own): void {
    own.release();
    if (this.#own === own) this.#own = undefined;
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
    return own.heard && this.bound(own) ? 'stop' : 'cancel';
  }
  /** The exact window that started this dictation must still be in front. */
  private bound(own: Own): boolean {
    return (
      !this.#moving &&
      this.#place === 'ready' &&
      this.#shown === own.agent &&
      this.#agents.has(own.agent)
    );
  }
  private get stuck(): boolean {
    const ending = this.#own?.ending;
    return (
      !!ending &&
      this.#phase === 'recording' &&
      ending.verb === 'cancel' &&
      ending.sent > 1 &&
      this.now() - ending.sentAt > STOP_MS
    );
  }
  get active(): string | undefined {
    return this.#own?.quiet ? undefined : this.#own?.agent;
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
    if (own && !own.quiet) return { key: own.agent, ...this.running(own) };
    if (!this.#enabled) return grey('Not', 'turned on');
    if (!this.#choice) return grey('Set', 'dictation');
    if (this.#choice === 'unreadable') return grey('Unavailable');
    if (this.#choice !== 'superwhisper') return grey('Not', 'supported');
    if (this.#phase === undefined) return grey('Not running');
    if (this.#phase === 'warming') return grey('Warming up');
    if (this.#phase !== 'idle') return grey('Mic in use');
    if (this.ports.destinationBound?.() !== true)
      return grey('No', 'safe target');
    // It may wait for an approval, which dictated words could answer.
    if (this.#place === 'unknown') return grey('No status');
    if (!front) return grey('Agent', 'not ready');
    const failed = this.#refused || own?.quiet === 'failed';
    return {
      does: 'start',
      key: app,
      icon: failed ? 'micOff' : 'mic',
      lines: failed ? ['Did not', 'start'] : ['Dictate'],
      tone: 'plain',
    };
  }
  private running(own: Own): Omit<DictationFace, 'key'> {
    if (own.ending && !this.stuck)
      return { icon: 'mic', lines: ['Finishing'], tone: 'plain' };
    if (this.#shown !== own.agent && this.#agents.has(own.agent))
      return { icon: 'micLive', does: 'return', lines: ['Back to', 'agent'] };
    const live = { icon: 'micLive', tone: 'stop' } as const;
    switch (this.#place) {
      case 'ready':
        return {
          ...live,
          does: 'stop',
          icon: own.heard ? 'micLive' : 'mic',
          lines: this.stuck
            ? ['Did not', 'stop']
            : [own.heard ? 'Listening' : 'Starting'],
        };
      case 'asking':
        return { ...live, does: 'discard', lines: ['Discard', 'or answer'] };
      case 'unknown':
        return { ...live, does: 'discard', lines: ['Discard', 'no status'] };
      case 'away':
        // Already in front, its window has nothing to return to.
        if (this.#shown !== own.agent && this.#agents.has(own.agent))
          return { ...live, does: 'return', lines: ['Back to', 'agent'] };
        break;
      case 'lost':
    }
    return { ...live, does: 'discard', lines: ['Discard'] };
  }
  start(
    app: string,
    shown: string | null,
    talk: Talk,
    beforeWrite: () => void,
  ): void {
    if (
      !this.#enabled ||
      this.ports.destinationBound?.() !== true ||
      this.#place !== 'ready' ||
      this.ports.choice() !== 'superwhisper' ||
      this.#phase !== 'idle' ||
      this.now() - this.#readAt > FRESH_MS ||
      (this.#own && !this.#own.quiet)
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
    const agent = this.agentIn(shown) ?? app;
    const own: Own = { agent, at: this.now(), release };
    this.#own = own;
    this.#refused = false;
    this.send('start', () => {
      // What listens later is not this key's.
      if (own.heard || this.#own !== own) return;
      this.finish(own);
      this.#refused = true;
      this.#changed();
    });
    talk.began = true;
    this.poll();
    this.#changed();
  }
  /** Whether the face was there long enough to be the one that was pressed. */
  private get armed(): boolean {
    return this.now() - this.#placedAt >= ARM_MS;
  }
  /** By a press, or by the end of a hold. Without an agent in front that can take the
   * words, it goes on listening, and the key says what to do. */
  stop(pressed = false): void {
    const own = this.#own;
    if (!own || own.quiet || this.#moving || (own.ending && !this.stuck))
      return;
    if (this.bound(own)) {
      if (!pressed || this.armed) this.end(own, 'stop');
    } else if (!pressed)
      own.letGo = this.#place === 'lost' || this.#place === 'unknown';
  }
  discard(): void {
    const own = this.#own;
    if (own && !own.quiet && (!own.ending || this.stuck) && this.armed)
      this.end(own, 'cancel');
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
  get typing(): boolean {
    const own = this.#own;
    return (
      own?.ending?.verb === 'stop' &&
      !own.quiet &&
      this.now() - own.ending.at <= TYPING_MS
    );
  }
  jumping(on: boolean): void {
    if (this.#moving && !on) this.#placedAt = this.now();
    this.#moving = on;
  }
  /** A chat without a key is reached through its window. */
  private agentIn(id: string | null): string | null {
    return id && !this.#agents.has(id) ? id.split('/')[0] : id;
  }
  shown(chat: string | null, place: DictationPlace): void {
    const id = this.agentIn(chat);
    if (place !== this.#place || id !== this.#shown)
      this.#placedAt = this.now();
    this.#place = place;
    this.#shown = id;
    const own = this.#own;
    if (
      own &&
      own.ending?.verb === 'stop' &&
      (!this.bound(own) || this.#moving)
    )
      this.end(own, 'cancel');
    if (own?.letGo && place !== 'lost' && place !== 'unknown') {
      own.letGo = false;
      if (id === own.agent && this.bound(own)) this.stop();
    }
  }
}
