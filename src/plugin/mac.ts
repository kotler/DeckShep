import { CodexDesktopSetup } from '../app/codex-setup';
import type { MacDesktop } from '../app/mac-controller';
import type { DesktopStatusSetup } from '../app/mac-inspector';
import { IntegrationSetup } from '../app/setup';
import type { WindowProvider } from '../domain/window-roster';
import { ClaudeChats } from '../mac/claude-chats';
import { CodexChats } from '../mac/codex-chats';
import { MacSource } from '../mac/source';
import {
  HookStatus,
  clearDesktopStatus,
  desktopStatusEnabled,
} from '../mac/status';
import { LaunchServices } from '../mac/system';

/** The Claude and ChatGPT apps on this Mac. Nothing is read until a Mac key
 * appears, and no chat or status without its own consent. */
export function macDesktop(): MacDesktop {
  const claude = new IntegrationSetup();
  const codex = new CodexDesktopSetup();
  const status = (
    provider: WindowProvider,
    setup: Pick<DesktopStatusSetup, 'preview' | 'apply' | 'undo'>,
  ): DesktopStatusSetup => ({
    ...setup,
    enabled: () => desktopStatusEnabled(provider),
    clear: () => clearDesktopStatus(provider),
  });
  return {
    source: (settings) =>
      new MacSource(
        settings,
        new LaunchServices(),
        { claude: new ClaudeChats(), codex: new CodexChats() },
        new HookStatus(),
      ),
    setup: {
      claude: status('claude', {
        preview: (enable) => claude.preview(false, false, enable),
        apply: () => claude.apply(),
        undo: () => claude.undo(),
      }),
      codex: status('codex', {
        preview: (enable) => codex.preview(enable),
        apply: () => codex.apply(),
        undo: () => codex.undo(),
      }),
    },
  };
}
