# Omarchy Waiting with signed-in providers

On November 20, 2026, Codex CLI 0.171.0 (GPT-6 Luna) and Claude Code 2.1.329 (Haiku) each displayed a real choice question and a command permission request. Both ran in Foot 1.28.0 on separate workspaces of one private Hyprland 0.56.2 session. A virtual OpenDeck host drove the packaged Linux plugin under Node 22.23.3.

| Check | Observed result |
| --- | --- |
| Both agents asked a question | Both keys showed Waiting. The test verified the offered choices in each terminal. Codex reported `waitingOnUserInput`. Claude's interactive registration reported `waiting`. Both had a current request hook. |
| Press Attention twice from Neovim, then Back | Hyprland's active window ID moved to Codex, then Claude, then the original editor. Each ID had been recorded independently using the PID of its test-owned Foot window. |
| Answer the questions at the keyboard | The Codex badge cleared while Claude remained eligible for Attention. Answering Claude cleared its badge. Both providers returned to idle. |
| Both agents requested permission for a print-only command | Both showed Waiting again. Codex reported `waitingOnApproval`. Claude displayed its Bash approval dialog. Attention and Back repeated the same trip. |
| Decline the permissions | Each badge cleared independently. Claude dropped out of Attention when its registration returned to idle, even though its last hook still recorded a request. Once both were idle, pressing Attention left Neovim focused. |

## Codex findings

The first run reproduced a missing badge while a Codex question was on screen. The advertised daemon endpoint was a symlink into a private directory. Linux listed the real socket path under the daemon's open descriptors. The app-server also labeled the unattached user thread with source `vscode` and originator `codex-tui`. The rebuilt plugin recognized both observations while the same question was still open. It rechecks the owned socket, CLI-to-daemon connection, title, root thread, hook and live blocking flag. An unrecognized origin on a generic app-server thread leaves a focus key.

The earlier shell integration supplied `tui.terminal_title` on the command line. An ordinary launch then used an embedded server even with the private local daemon available. Saving **Thread ID** in Codex’s `/title` picker and removing the shell override restored the normal CLI-to-daemon connection. A fresh terminal running plain `codex` against the standard private daemon passed Waiting, Attention, Back and clearing after a keyboard answer. [Codex daemon selection](https://github.com/openai/codex/blob/rust-v0.171.0/codex-rs/tui/src/daemon_startup.rs#L80-L114)

In a separate run, the validation client initialized the daemon before the terminal connected. The daemon reported that client's originator on the waiting thread. DeckShep kept the focus key available and withheld the badge. The successful ordinary launch used a fresh daemon initialized by the native TUI.

## Test scope

The runs used disposable homes and Git repositories, a private network and PID namespace, and test-owned compositor, terminal and daemon processes. The test used access-only credentials for the signed-in providers and compared host settings and credential-file fingerprints before and after cleanup. The findings apply to these provider versions in Foot. Other emulators, multi-page native navigation and the physical OpenDeck/MK.2 workflow have separate qualification steps.
