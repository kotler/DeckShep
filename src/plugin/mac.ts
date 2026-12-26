import os from 'node:os';
import path from 'node:path';
import { CodexDesktopSetup } from '../app/codex-setup';
import type { MacDesktop } from '../app/mac-controller';
import { ControlSetup } from '../app/control-setup';
import type { DesktopStatusSetup } from '../app/mac-inspector';
import { statusWithControls } from '../app/status-with-controls';
import { IntegrationSetup, setupPaths } from '../app/setup';
import type { WindowProvider } from '../domain/window-roster';
import { ClaudeChats } from '../agents/claude/desktop-chats';
import { CodexChats } from '../agents/codex/desktop-chats';
import { nativeSenderCheck } from '../mac/control-sender';
import { controlSocketFile, openControlSocket } from '../mac/control-socket';
import { MacControls } from '../mac/controls';
import { MacDictation } from '../mac/dictation';
import { dictationApp, openDictation } from '../mac/dictation-helper';
import { dictationShortcut } from '../mac/dictation-shortcut';
import { MacSource } from '../mac/source';
import { TerminalRequests } from '../mac/terminal-requests';
import {
  HookStatus,
  clearDesktopStatus,
  desktopStatusEnabled,
  settleDesktopTurn,
} from '../mac/status';
import { bringForward, LaunchServices, peerInFront } from '../mac/system';
import { exec } from '../platform/exec';
import { pluginDirectory } from '../platform/paths';

/** The Claude and ChatGPT apps on this Mac. Nothing is read until a Mac key
 * appears, and no chat or status without its own consent. */
export function macDesktop(): MacDesktop {
  const system = new LaunchServices();
  const claude = new IntegrationSetup();
  const codex = new CodexDesktopSetup();
  const status = (
    provider: WindowProvider,
    setup: Pick<DesktopStatusSetup, 'preview' | 'apply' | 'undo'>,
  ): DesktopStatusSetup =>
    statusWithControls(
      {
        ...setup,
        enabled: () => desktopStatusEnabled(provider),
        clear: () => clearDesktopStatus(provider),
      },
      controls[provider],
    );
  const allowed = (provider: WindowProvider, settings: string) =>
    new ControlSetup(provider, {
      settings,
      state: path.join(pluginDirectory, 'state'),
      hook: path.join(pluginDirectory, 'bin/deckshep-mac-control-hook'),
      socket: controlSocketFile(),
    });
  const controls = {
    claude: allowed('claude', setupPaths().settings),
    codex: allowed(
      'codex',
      path.join(
        process.env.CODEX_HOME || path.join(os.homedir(), '.codex'),
        'hooks.json',
      ),
    ),
  };
  // Its own consent is the Rex answer keys. It needs no chat status, and the Rex
  // profile can need the socket before a Mac key has ever appeared.
  const terminal = new TerminalRequests(
    () => controls.claude.enabled(),
    () => rowThree.follow(),
  );
  let queueMessage = () => '';
  const rowThree = new MacControls({
    // Row three relies on the chat's status, so it needs both.
    enabled: (provider) =>
      controls[provider].enabled() && desktopStatusEnabled(provider),
    since: (provider) => controls[provider].since(),
    message: () => queueMessage(),
    open: (ports) =>
      openControlSocket(controlSocketFile(), {
        ...ports,
        check: nativeSenderCheck(),
      }),
    settle: settleDesktopTurn,
    terminal,
  });
  return {
    controls,
    claudeRequests: { mac: terminal.profile(), rex: terminal.profile() },
    peerInFront,
    bringForward,
    rexInFront: () => system.rexInFront(),
    hasQuit: (app) => system.hasQuit(app),
    source: (settings) => {
      queueMessage = () => settings.read().queueMessage;
      return new MacSource(
        settings,
        system,
        { claude: new ClaudeChats(), codex: new CodexChats() },
        new HookStatus(),
        Date.now,
        rowThree,
        new MacDictation({
          enabled: () => settings.read().dictation,
          shortcut: dictationShortcut,
          open: openDictation,
        }),
      );
    },
    dictation: {
      openSettings: () =>
        exec('/usr/bin/open', [
          'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility',
        ]),
      showHelper: () => exec('/usr/bin/open', ['-R', dictationApp]),
    },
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
