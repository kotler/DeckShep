import type { Config } from '../domain/types';
import type { AppFocusBackendFactory } from './herdr-app-backend';
import type { ClaudeRequests } from './claude-requests';
import { MacRex } from './mac-rex';
import type { Bridge } from './session';
import type { CoreFactory } from './herdr-approval';
import { MacHerdr } from './mac-herdr';
import { MacWindowPort } from './mac-window-port';
import type { TerminalApp, WindowProvider } from '../domain/window-roster';
import type { HostFrame } from './host-frame';
import {
  macInspectorRequest,
  type DesktopControlSetup,
  type DictationHelp,
  type MacChoices,
  type DesktopStatusSetup,
  type MacPanelPreferences,
} from './mac-inspector';
import { WindowController, type WindowPort } from './window-controller';

/** Settings the Mac desktop reads before each look at the apps. */
interface MacSettingsPort {
  read(): {
    groupByApp: boolean;
    showChats: Record<WindowProvider, boolean>;
    showWorkChats: boolean;
    queueMessage: string;
    dictation: boolean;
  };
  setGroupByApp(value: boolean): void;
}
/** The real desktop apps. Only the plugin entry supplies them. */
export interface MacDesktop {
  rexInFront?(): Promise<boolean>;
  /** Proof that a terminal app is not running. A failed look is no proof. */
  hasQuit?(app: TerminalApp): Promise<boolean>;
  peerInFront?(pid: number): Promise<boolean>;
  bringForward?(app: string): Promise<void>;
  source(settings: MacSettingsPort): WindowPort;
  /** What Claude asks in a terminal, brought by DeckShep's hook. Each profile
   * has its own consent. */
  claudeRequests?: { mac?: ClaudeRequests; rex?: ClaudeRequests };
  setup: Record<WindowProvider, DesktopStatusSetup>;
  controls: Record<WindowProvider, DesktopControlSetup>;
  /** Opens what the user needs to allow the dictation helper. */
  dictation?: DictationHelp;
}
interface Options {
  base: Config;
  core?: CoreFactory;
  coreConfig?(): Config;
  rex(config: Config): Bridge;
  controls: import('./mac-rex-controls').ControlDependencies;
  backend: AppFocusBackendFactory;
  desktop: MacDesktop;
  preferences(): Required<MacPanelPreferences>;
  save(patch: unknown): void;
  choices: MacChoices;
  emit(event: string, context: string, payload: Record<string, unknown>): void;
  clock(): number;
}
interface Attached {
  settings?: Record<string, unknown>;
  coordinates?: { row: number; column: number };
}
/** Connects the Mac profile's keys and panel to the shared navigation. */
export class MacController {
  readonly keys = new Map<string, Attached>();
  readonly setupBusy = false;
  readonly #port: MacWindowPort;
  readonly #app: WindowController;
  constructor(private readonly options: Options) {
    const { desktop, preferences, save, emit, clock } = options;
    const herdr = new MacHerdr(
      options.base,
      options.backend,
      preferences,
      clock,
      desktop.peerInFront,
      desktop.bringForward,
      Date.now,
      options.core && options.coreConfig
        ? {
            factory: options.core,
            config: options.coreConfig,
            redraw: () => this.#app.refreshApprovalLabels(),
          }
        : undefined,
    );
    this.#port = new MacWindowPort(
      desktop.source({
        read: () => {
          const saved = preferences();
          return {
            groupByApp: saved.macGroupByApp,
            showWorkChats: saved.macShowWorkChats,
            showChats: {
              claude: saved.macShowClaudeChats,
              codex: saved.macShowCodexChats,
            },
            queueMessage: saved.macQueueMessage.trim(),
            dictation: saved.macDictation,
          };
        },
        setGroupByApp: (value) => save({ macGroupByApp: value }),
      }),
      [
        new MacRex(
          options.base,
          options.rex,
          preferences,
          clock,
          desktop.rexInFront,
          options.controls,
          desktop.claudeRequests?.mac,
        ),
        herdr,
      ],
      () => preferences().macGroupByApp,
      clock,
      desktop.hasQuit,
      {
        rex: {
          on: () => preferences().macGroupRexSessions,
          save: (on) => save({ macGroupRexSessions: on }),
        },
        herdr: {
          on: () => preferences().macGroupHerdrSpaces,
          save: (on) => save({ macGroupHerdrSpaces: on }),
        },
      },
    );
    this.#app = new WindowController(
      this.#port,
      {
        deliver: ({ event, context, payload }: HostFrame) => {
          if (context) emit(event, context, { ...payload });
        },
      },
      clock,
      () => preferences().animationEnabled,
      () => preferences().macTheme,
      () => preferences().macShep,
      (agent) => herdr.showsApproval(agent),
    );
  }
  attach(context: string, payload: Attached): void {
    this.keys.set(context, payload);
    const { row, column } = payload.coordinates ?? { row: -1, column: 0 };
    this.#app.appear(context, row * 5 + column);
    void this.refresh();
    this.refreshTerminals();
  }
  detach(context: string): void {
    this.keys.delete(context);
    this.#app.disappear(context);
    if (!this.#app.visible) this.#port.retireTerminals();
  }
  keyDown(context: string): void {
    this.#app.keyDown(context);
  }
  keyUp(context: string): Promise<void> {
    return this.#app.keyUp(context);
  }
  render(): void {
    this.#app.animate();
    if (this.#app.visible) this.#port.pollDue();
  }
  refreshTerminals(terminal?: 'herdr' | 'rex'): void {
    if (this.#app.visible) this.#port.pollTerminals(terminal);
  }
  /** The Rex to listen to while a key shows and Rex agents are on. */
  get followedRex(): string | undefined {
    const { base, preferences } = this.options;
    return this.#app.visible && preferences().macShowRexAgents
      ? (base.rexPath ?? '')
      : undefined;
  }
  async rexChanged(): Promise<void> {
    if (this.#app.visible) await this.#port.terminalChanged('rex');
  }
  refresh(): Promise<boolean> {
    return this.#app.refresh();
  }
  initialize(): Promise<boolean> {
    return this.refresh();
  }
  /** Reads again even if a read is under way: consent may have changed. */
  applySettings(): void {
    this.#port.configure();
    void this.#app.refresh(true);
    this.refreshTerminals();
  }
  async settled(): Promise<void> {
    this.refreshTerminals();
    await this.refresh();
  }
  inspectorRequest(event: Parameters<typeof macInspectorRequest>[0]): void {
    const { desktop, preferences, save, choices, emit } = this.options;
    const all = this.#app.roster.snapshot?.agents ?? [];
    // An agent in a terminal does not mean that its provider's app is running.
    const agents = all.filter(({ terminal }) => !terminal);
    const chats = (provider: WindowProvider) =>
      agents.filter((a) => a.provider === provider && a.surface === 'chat');
    macInspectorRequest(event, {
      preferences,
      running: [...new Set(agents.map(({ provider }) => provider))],
      counts: {
        claude: chats('claude').length,
        codex: chats('codex').length,
        rex: all.filter(({ terminal }) => terminal === 'rex').length,
        herdr: all.filter(({ terminal }) => terminal === 'herdr').length,
      },
      workCount: agents.filter((a) => a.surface === 'work').length,
      codexReports: chats('codex').some(({ state }) => state !== 'unknown'),
      choices,
      setup: desktop.setup,
      controls: desktop.controls,
      dictation: this.#port.dictation,
      dictationHelp: desktop.dictation,
      save,
      emit,
    });
  }
}
