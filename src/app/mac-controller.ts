import type { WindowProvider } from '../domain/window-roster';
import type { HostFrame } from './host-frame';
import {
  macInspectorRequest,
  type DesktopControlSetup,
  type DesktopStatusSetup,
  type MacPanelPreferences,
} from './mac-inspector';
import { WindowController, type WindowPort } from './window-controller';

/** Settings the Mac desktop reads before each look at the apps. */
interface MacSettingsPort {
  read(): {
    groupByApp: boolean;
    showChats: Record<WindowProvider, boolean>;
    queueMessage: string;
  };
  setGroupByApp(value: boolean): void;
}
/** The real desktop apps. Only the plugin entry supplies them. */
export interface MacDesktop {
  source(settings: MacSettingsPort): WindowPort;
  setup: Record<WindowProvider, DesktopStatusSetup>;
  controls: Record<WindowProvider, DesktopControlSetup>;
}
interface Options {
  desktop: MacDesktop;
  preferences(): Required<MacPanelPreferences>;
  save(patch: unknown): void;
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
  readonly #app: WindowController;
  constructor(private readonly options: Options) {
    const { desktop, preferences, save, emit, clock } = options;
    this.#app = new WindowController(
      desktop.source({
        read: () => {
          const saved = preferences();
          return {
            groupByApp: saved.macGroupByApp,
            showChats: {
              claude: saved.macShowClaudeChats,
              codex: saved.macShowCodexChats,
            },
            queueMessage: saved.macQueueMessage.trim(),
          };
        },
        setGroupByApp: (value) => save({ macGroupByApp: value }),
      }),
      {
        deliver: ({ event, context, payload }: HostFrame) => {
          if (context) emit(event, context, { ...payload });
        },
      },
      clock,
      () => preferences().animationEnabled,
    );
  }
  attach(context: string, payload: Attached): void {
    this.keys.set(context, payload);
    const { row, column } = payload.coordinates ?? { row: -1, column: 0 };
    this.#app.appear(context, row * 5 + column);
    void this.refresh();
  }
  detach(context: string): void {
    this.keys.delete(context);
    this.#app.disappear(context);
  }
  keyDown(context: string): void {
    this.#app.keyDown(context);
  }
  keyUp(context: string): Promise<void> {
    return this.#app.keyUp(context);
  }
  render(): void {
    this.#app.animate();
  }
  refresh(): Promise<boolean> {
    return this.#app.refresh();
  }
  initialize(): Promise<boolean> {
    return this.refresh();
  }
  /** Reads again even if a read is under way: consent may have changed. */
  applySettings(): void {
    void this.#app.refresh(true);
  }
  async settled(): Promise<void> {
    await this.refresh();
  }
  inspectorRequest(event: Parameters<typeof macInspectorRequest>[0]): void {
    const { desktop, preferences, save, emit } = this.options;
    // An agent in a terminal does not mean that its provider's app is running.
    const agents = (this.#app.roster.snapshot?.agents ?? []).filter(
      ({ terminal }) => !terminal,
    );
    macInspectorRequest(event, {
      preferences,
      running: [...new Set(agents.map(({ provider }) => provider))],
      setup: desktop.setup,
      controls: desktop.controls,
      save,
      emit,
    });
  }
}
