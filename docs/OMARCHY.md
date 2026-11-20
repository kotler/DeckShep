# DeckShep for Omarchy

The Linux preview gives ordinary coding-agent terminal windows keys on a Stream Deck MK.2 through OpenDeck. A direct Foot window is the simplest starting point. Start Codex or Claude as usual in two windows, including two in the same project. DeckShep finds running agents when the profile appears and reconciles later launches and exits.

## Set up the preview

Use Node 22.13 or later, native OpenDeck and a Hyprland session exposing hexadecimal stable window IDs and the Lua focus dispatcher (target version 0.56.2). From the checkout, run `npm ci` and `npm run build:omarchy`. With OpenDeck closed, copy the resulting `com.kotl3r.deckshep.omarchy.sdPlugin` directory into OpenDeck's plugins directory, retaining that directory name. The following commands assume the native Linux configuration location.

```sh
cd "${XDG_CONFIG_HOME:-$HOME/.config}/opendeck/plugins/com.kotl3r.deckshep.omarchy.sdPlugin"
node bin/deckshep.cjs profile
node bin/deckshep.cjs enable codex
node bin/deckshep.cjs enable claude
```

Run `enable` for each provider you use. For Codex Waiting, open Codex, review and trust the DeckShep entries in `/hooks`, then open the `/title` picker. Select **Thread ID** as the only title item and save. Codex remembers that choice for future windows. Launch `codex` normally so it can use its local app-server daemon. A session running with an embedded server still gets a focus key. [Codex terminal title settings](https://developers.openai.com/codex/cli/slash-commands/#configure-terminal-title-items-with-title)

If you used the earlier preview, remove its `init codex` line from your shell startup file and open a fresh shell. The old shell function passed a title override that caused ordinary Codex launches to skip their daemon. [Codex 0.171 daemon selection](https://github.com/openai/codex/blob/rust-v0.171.0/codex-rs/tui/src/daemon_startup.rs#L80-L114)

The profile command adds a new **Omarchy** profile for an existing device. With multiple devices, pass its directory name from OpenDeck's `profiles` folder. Open OpenDeck and select **Omarchy**. For a CLI installed through a launcher, pass the absolute path of its native executable as the last argument to `enable`. Enabling installs observational command hooks in the provider's user hooks file and records the executable. Use `disable codex` or `disable claude` to revoke consent and remove that provider’s hook entries. [OpenDeck profile storage](https://github.com/nekename/OpenDeck/blob/main/src-tauri/src/store/profiles.rs)

## Window discovery

DeckShep checks the native executable, process start time, foreground process group, terminal device, process ancestry and the emulator's owned PTY master. It joins these to a mapped compositor window and focuses only by instance and stable ID. Unmatched agents appear as a count on **Status**. A project name supplies a caption. Run `node /path/to/bin/deckshep.cjs name "API review"` in the window to give it a nickname, or omit the name to clear it.

Standalone Foot works with the ordinary terminal launcher. For shared-server Foot, configure your terminal shortcut once to run `node /path/to/bin/deckshep.cjs footclient` in place of `footclient`. It passes a fresh Wayland toplevel tag to Foot and to that window's shell. Both sides must agree. Existing untagged shared-server windows with multiple PTYs remain unmatched. Ghostty, Alacritty and kitty can also match a single window with one verified PTY. Waiting is enabled for Foot and Alacritty. Matching Ghostty and kitty windows have focus keys while tab visibility remains unverified. A multiplexer, an inaccessible process or a shared emulator with ambiguous windows can prevent matching. [Foot client options](https://man.archlinux.org/man/footclient.1.en) · [Hyprland window IDs and tags](https://github.com/hyprwm/Hyprland/blob/v0.56.2/src/debug/HyprCtl.cpp)

## Waiting and navigation

The five top keys show agents. Row two contains **Attention**, **Page**, **Collapse**, **Back** and **Status**. A closed slot leaves a gap. New windows append until you press Collapse. Page browses locally. Attention cycles through current reachable requests across pages. After several jumps, Back returns directly to your starting window. Switching windows yourself ends the trip. Answer questions and approvals using the terminal keyboard.

Waiting requires an explicit request hook and fresh provider evidence for the foreground agent. Claude's interactive session registration must report a live wait. For Codex, DeckShep reads the thread ID from the terminal title supplied by the CLI.

The ID is used to verify which loaded root thread the foreground CLI displays. The daemon must own the request and its socket, connect to that CLI, and report the matching blocking flag. If the daemon identifies a generic app-server thread as coming from another client, the window keeps its focus key and stays out of Attention. DeckShep stores only request identity and process metadata in its private runtime directory. Diagnostics omit window titles, prompt text and project paths. [Codex hook events](https://developers.openai.com/codex/hooks) · [Claude hook events](https://code.claude.com/docs/en/hooks)

## Verification

The Linux preview passed isolated native tests on Hyprland 0.56.2 and Foot 1.28.0. Two copies of a synthetic agent shared one Foot server and received distinct focus keys. Real Codex CLI 0.171.0 and Claude Code 2.1.329 sessions each displayed a question and a permission request. The packaged plugin showed Waiting, Attention focused each requesting window across workspaces, and Back returned to Neovim. Answering the questions and declining the permissions cleared the badges. These runs used a virtual OpenDeck host. Physical OpenDeck/MK.2 operation still needs qualification.

The automated fixtures also exercise Linux PTYs, private compositor sockets, a synthetic Codex WebSocket daemon, and Claude registration and hook records. Run the focused suite with `node --import tsx --test tests/integration/omarchy-linux.test.js tests/integration/omarchy-windows.test.js`.
