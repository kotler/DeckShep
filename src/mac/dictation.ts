import type {
  DictationFace,
  DictationPort,
  DictationSetup,
  Talk,
} from '../app/window-controller';
import type { WindowAgent, WindowProvider } from '../domain/window-roster';
import type { DictationPhase } from '../schemas';
import type { DictationLink, OpenDictation } from './dictation-helper';
import type { DictationShortcut } from './dictation-shortcut';
import type { RunningApp } from './system';

/** A helper that keeps failing is not opened again and again. */
const REOPEN_MS = 10_000;
/** Phases in which the key stops. */
const active = new Set<DictationPhase>([
  'starting',
  'listening',
  'stopping',
  'stuck',
]);
/** After a start that seemed to fail, the app may still begin to listen, such as
 * once macOS has asked about the microphone. */
const mayListen = new Set<DictationPhase>([...active, 'notStarted']);
const blocked: Partial<Record<DictationPhase, string>> = {
  noAccess: 'Allow access',
  noShortcut: 'Set shortcut',
  notOpen: 'App not open',
  notInFront: 'Chat not ready',
  micInUse: 'Mic in use',
  unknown: 'Unavailable',
};
const faces: Partial<Record<DictationPhase, Omit<DictationFace, 'key'>>> = {
  starting: { does: 'stop', icon: 'mic', lines: ['Starting'], tone: 'plain' },
  listening: {
    does: 'stop',
    icon: 'micLive',
    lines: ['Listening'],
    tone: 'stop',
  },
  stopping: { does: 'stop', icon: 'mic', lines: ['Finishing'], tone: 'plain' },
  stuck: {
    does: 'stop',
    icon: 'micLive',
    lines: ['Stop', 'in app'],
    tone: 'stop',
  },
  notStarted: {
    does: 'start',
    icon: 'micOff',
    lines: ['Did not', 'start'],
    tone: 'plain',
  },
};
export interface MacDictationPorts {
  /** The saved consent. */
  enabled(): boolean;
  shortcut(provider: WindowProvider): DictationShortcut;
  open: OpenDictation;
}
/** The microphone key: one press starts the app's own dictation, and the next one
 * or the end of a hold stops it. The helper ends it when this plugin cannot. */
export class MacDictation implements DictationPort {
  readonly #phases = new Map<WindowProvider, DictationPhase>();
  #shortcuts = new Map<WindowProvider, DictationShortcut>();
  #apps = new Map<WindowProvider, RunningApp>();
  #link?: DictationLink;
  #opening?: object;
  #triedAt = -Infinity;
  /** Apps that listened when the helper was lost. Nobody ends that for them. */
  readonly #lost = new Set<WindowProvider>();
  /** The chat on screen when listening began. */
  #chat?: string | null;
  #changed = () => {};
  constructor(
    private readonly ports: MacDictationPorts,
    private readonly now: () => number = Date.now,
  ) {}

  listen(changed: () => void): void {
    this.#changed = changed;
  }
  /** Follows consent and the running apps. Part of every reading. */
  look(apps: RunningApp[]): void {
    this.#apps = new Map(apps.map((app) => [app.provider, app]));
    if (!this.ports.enabled()) return this.close();
    this.#shortcuts = new Map(
      apps.map(({ provider }) => [provider, this.ports.shortcut(provider)]),
    );
    if (!this.#link && !this.#opening && this.now() - this.#triedAt > REOPEN_MS)
      void this.open();
  }
  private async open(): Promise<void> {
    const opening = (this.#opening = {});
    this.#triedAt = this.now();
    let gone = false;
    let link: DictationLink | undefined;
    try {
      link = await this.ports.open({
        phase: (app, phase) => {
          if (gone || (this.#opening !== opening && this.#link !== link))
            return;
          this.#phases.set(app, phase);
          if (phase !== 'micInUse') this.#lost.delete(app);
          this.#changed();
        },
        closed: () => {
          gone = true;
          if (this.#link !== link) return;
          this.#link = undefined;
          for (const [app, phase] of this.#phases)
            if (mayListen.has(phase)) this.#lost.add(app);
          this.#phases.clear();
          this.#changed();
        },
      });
      // Turned off, or no key left, while the helper was opening.
      if (this.#opening !== opening || gone) return link.close();
      this.#link = link;
    } catch {
      // The key says Unavailable. A later reading tries again.
    } finally {
      if (this.#opening === opening) this.#opening = undefined;
    }
  }
  close(): void {
    this.#opening = undefined;
    this.#triedAt = -Infinity;
    const link = this.#link;
    this.#link = undefined;
    this.#phases.clear();
    link?.close();
  }
  get active(): WindowProvider | undefined {
    return [...this.#phases].find(([, phase]) => active.has(phase))?.[0];
  }
  /** What the key shows for one app. `front` means that the app is in front. */
  face(provider: WindowProvider, front: boolean): DictationFace {
    const phase = this.#phases.get(provider);
    const key = JSON.stringify([this.#apps.get(provider)?.launch]);
    const grey = (text: string, help = false): DictationFace => ({
      does: help ? 'help' : undefined,
      key,
      icon: 'micOff',
      lines: text.split(' '),
    });
    if (!this.ports.enabled()) return grey('Allow access', true);
    const shown = phase && faces[phase];
    if (shown) return { ...shown, key };
    if (phase === 'micInUse' && this.#lost.has(provider))
      return grey('Stop in app');
    const problem = phase ? blocked[phase] : 'Unavailable';
    if (problem)
      return grey(problem, phase === 'noAccess' || phase === 'noShortcut');
    const shortcut = this.#shortcuts.get(provider);
    if (shortcut === 'none') return grey('Set shortcut', true);
    if (!shortcut || shortcut === 'unknown') return grey('Unavailable');
    if (!front) return grey('Chat not ready');
    return {
      does: 'start',
      key,
      icon: 'mic',
      lines: ['Dictate'],
      tone: 'plain',
    };
  }
  start(
    provider: WindowProvider,
    chat: string | null,
    talk: Talk,
    beforeWrite: () => void,
  ): void {
    const app = this.#apps.get(provider);
    const phase = this.#phases.get(provider);
    // The key may show what an earlier reading found.
    const shortcut = this.ports.shortcut(provider);
    if (
      !this.#link ||
      !app?.front ||
      !this.ports.enabled() ||
      typeof shortcut === 'string' ||
      (phase !== 'ready' && phase !== 'notStarted')
    )
      throw Error('Dictation unavailable');
    if (talk.over) return;
    beforeWrite();
    this.#link.send(
      `start ${provider} ${app.pid} ${shortcut.key} ${shortcut.modifiers} ${this.now()}`,
    );
    talk.began = true;
    this.#chat = chat;
    this.#phases.set(provider, 'starting');
    this.#changed();
  }
  /** Never refused. The helper sends one stop, and only while the app listens. A
   * press after that has failed allows one more. */
  stop(pressed = false): void {
    for (const [provider, phase] of this.#phases)
      if (mayListen.has(phase))
        this.#link?.send((pressed ? 'retry ' : 'stop ') + provider);
  }
  /** Only the desktop apps have dictation of their own. */
  takes(agent: WindowAgent): boolean {
    return !!agent.surface && agent.surface !== 'work' && !agent.terminal;
  }
  gone(): void {
    this.stop();
  }
  jumping(on: boolean): void {
    if (on) this.stop();
  }
  /** Another chat on screen would get the rest of the words. */
  shown(id: string | null): void {
    if (!id || id === this.#chat) return;
    if (![...this.#phases.values()].some((phase) => mayListen.has(phase)))
      return;
    // A new chat gets its ID later. Until then only the app is known.
    if (id.split('/')[0] === this.#chat) this.#chat = id;
    else if (id !== this.#chat?.split('/')[0]) {
      this.#chat = id;
      this.stop();
    }
  }
  setup(provider: WindowProvider): DictationSetup {
    const shortcut = this.ports.shortcut(provider);
    const phase = this.#phases.get(provider);
    return {
      shortcut: typeof shortcut === 'string' ? shortcut : 'set',
      allowed: phase && phase !== 'notOpen' ? phase !== 'noAccess' : undefined,
    };
  }
}
