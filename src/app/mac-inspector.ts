import type { TerminalApp, WindowProvider } from '../domain/window-roster';
import type { DictationPort } from './window-controller';
import type { macPreferences } from './experimental-preferences';

export type MacPanelPreferences = ReturnType<typeof macPreferences> & {
  animationEnabled?: boolean;
};

/** Desktop chat status for one provider: its hooks, and what they stored. The
 * plugin's turns row three on and off with it. */
export interface DesktopStatusSetup {
  enabled(): boolean;
  preview(enable: boolean): { before: string; after: string };
  apply(): void;
  undo(): void;
  /** Forgets stored statuses. Runs after status is turned off. */
  clear(): void;
}
/** Row three for one provider: its own hooks, apart from the status hooks. */
export interface DesktopControlSetup {
  enabled(): boolean;
  preview(enable: boolean): { before: string; after: string };
  apply(): void;
}
/** Neither changes a setting: DeckShep cannot allow itself. */
export interface DictationHelp {
  openSettings(): Promise<unknown>;
  showHelper(): Promise<unknown>;
}
/** Recommended settings that this user has neither turned on nor off. */
export interface MacChoices {
  open(): number;
  accept(): void;
}
const names = { claude: 'Claude', codex: 'Codex' };
const applied: Record<WindowProvider, string> = {
  claude:
    'Claude status and controls are on. Chats update from their next message.',
  codex:
    'Codex hooks added. Trust them with /hooks in the Codex CLI, not the app, then restart ChatGPT.',
};
const controlsApplied: Record<WindowProvider, string> = {
  claude:
    'Claude controls are on. Row three works from the next message in each chat.',
  codex:
    'Codex hooks added. Trust them with /hooks in the Codex CLI, not the app, then restart ChatGPT.',
};
/** Handles one request from the Mac profile's settings panel. */
export function macInspectorRequest(
  event: {
    context: string;
    payload?: Record<string, unknown> & { kind?: string };
  },
  options: {
    preferences(): MacPanelPreferences;
    /** Apps that are running now. */
    running: WindowProvider[];
    /** Chats or agents on the deck now. */
    counts: Record<WindowProvider | TerminalApp, number>;
    /** Codex trusts the hooks: a chat has reported something. */
    workCount?: number;
    codexReports: boolean;
    choices: MacChoices;
    setup: Record<WindowProvider, DesktopStatusSetup>;
    controls: Record<WindowProvider, DesktopControlSetup>;
    dictation?: Pick<DictationPort, 'setup'>;
    dictationHelp?: DictationHelp;
    save(patch: unknown): void;
    emit(
      event: string,
      context: string,
      payload: Record<string, unknown>,
    ): void;
  },
): void {
  const { setup, controls } = options;
  const emit = (payload: Record<string, unknown>) =>
    options.emit('sendToPropertyInspector', event.context, payload);
  const status = (message = '') =>
    emit({
      kind: 'status',
      profileScope: 'mac',
      profileName: 'Mac',
      backend: 'mac',
      preferences: options.preferences(),
      running: options.running,
      counts: options.counts,
      workCount: options.workCount ?? 0,
      codexReports: options.codexReports,
      openChoices: options.choices.open(),
      showStatus: {
        claude: setup.claude.enabled(),
        codex: setup.codex.enabled(),
      },
      allowControls: {
        claude: controls.claude.enabled(),
        codex: controls.codex.enabled(),
      },
      dictation: options.dictation?.setup && {
        claude: options.dictation.setup('claude'),
        codex: options.dictation.setup('codex'),
      },
      setupBusy: false,
      message: message.slice(0, 160),
    });
  const { kind, provider, preferences } = event.payload ?? {};
  if (kind === 'preferences' || kind === 'macRecommended') {
    try {
      if (kind === 'preferences') options.save(preferences);
      else options.choices.accept();
      return status('Preferences saved');
    } catch {
      return status('Preferences not saved; try again');
    }
  }
  if (kind === 'dictationSettings' || kind === 'dictationHelper') {
    const { dictationHelp: help } = options;
    void (
      kind === 'dictationSettings' ? help?.openSettings() : help?.showHelper()
    )?.catch(() => status('Could not open it. Follow the steps by hand.'));
    return status();
  }
  if (provider !== 'claude' && provider !== 'codex') return status();
  const target = setup[provider];
  const name = names[provider];
  try {
    if (kind === 'desktopControlsPreview') {
      const on = controls[provider].enabled();
      if (!on && !target.enabled())
        return status(`Turn on status for ${name} first`);
      emit({ kind, provider, ...controls[provider].preview(!on) });
      return status(
        `Review the exact change below, then click Apply to turn controls ${on ? 'off' : 'on'}`,
      );
    }
    if (kind === 'desktopControlsApply') {
      controls[provider].apply();
      return status(
        controls[provider].enabled()
          ? controlsApplied[provider]
          : name + ' controls are off and their hooks were removed.',
      );
    }
    const before = target.enabled();
    switch (kind) {
      case 'desktopStatusPreview':
        emit({
          kind: 'desktopStatusPreview',
          provider,
          ...target.preview(!target.enabled()),
        });
        return status(
          `Review the exact change below, then click Apply to turn status and controls ${before ? 'off' : 'on'}`,
        );
      case 'desktopStatusApply':
        target.apply();
        break;
      case 'desktopStatusUndo':
        target.undo();
        break;
      case undefined:
      default:
        return status();
    }
    const now = target.enabled();
    if (!now) target.clear();
    // The last change to undo may have been to the Rex controls.
    if (now === before)
      return status(name + ' hooks updated; status is unchanged');
    if (now)
      return status(
        controls[provider].enabled() || provider === 'codex'
          ? applied[provider]
          : 'Claude status is on. Its controls are off.',
      );
    return status(
      name + ' status and controls are off. Stored statuses were removed.',
    );
  } catch {
    status(name + ' hooks changed or unavailable; preview again');
  }
}
