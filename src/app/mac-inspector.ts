import type { WindowProvider } from '../domain/window-roster';
import type { macPreferences } from './experimental-preferences';

export type MacPanelPreferences = ReturnType<typeof macPreferences> & {
  animationEnabled?: boolean;
};

/** Desktop chat status for one provider: its hooks, and what they stored. */
export interface DesktopStatusSetup {
  enabled(): boolean;
  preview(enable: boolean): { before: string; after: string };
  apply(): void;
  undo(): void;
  /** Forgets stored statuses. Runs after status is turned off. */
  clear(): void;
}
const names = { claude: 'Claude', codex: 'Codex' };
const applied: Record<WindowProvider, string> = {
  claude: 'Claude status is on. Chats update from their next message.',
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
    setup: Record<WindowProvider, DesktopStatusSetup>;
    save(patch: unknown): void;
    emit(
      event: string,
      context: string,
      payload: Record<string, unknown>,
    ): void;
  },
): void {
  const { setup } = options;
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
      showStatus: {
        claude: setup.claude.enabled(),
        codex: setup.codex.enabled(),
      },
      setupBusy: false,
      message: message.slice(0, 160),
    });
  const { kind, provider, preferences } = event.payload ?? {};
  if (kind === 'preferences') {
    try {
      options.save(preferences);
      return status('Preferences saved');
    } catch {
      return status('Preferences not saved; try again');
    }
  }
  if (provider !== 'claude' && provider !== 'codex') return status();
  const target = setup[provider];
  const name = names[provider];
  try {
    const before = target.enabled();
    switch (kind) {
      case 'desktopStatusPreview':
        emit({
          kind: 'desktopStatusPreview',
          provider,
          ...target.preview(!target.enabled()),
        });
        return status(
          `Review the exact changes below, then click Turn status ${before ? 'off' : 'on'}`,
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
    if (now) return status(applied[provider]);
    return status(name + ' status is off. Its stored statuses were removed.');
  } catch {
    status(name + ' hooks changed or unavailable; preview again');
  }
}
