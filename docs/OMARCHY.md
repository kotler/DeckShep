# DeckShep for Omarchy

The Linux preview gives ordinary coding-agent terminal windows keys on a Stream Deck MK.2 through OpenDeck. A direct Foot window is the simplest starting point. Start Codex or Claude as usual in two windows, including two in the same project. DeckShep finds running agents when the profile appears and reconciles later launches and exits.

## Set up the preview

Use Node 22.13 or later, native OpenDeck and a Hyprland session exposing hexadecimal stable window IDs and the Lua focus dispatcher (target version 0.56.2). From the checkout, run `npm ci` and `npm run build:omarchy`. With OpenDeck closed, copy the resulting `com.kotl3r.deckshep.omarchy.sdPlugin` directory into OpenDeck's plugins directory, retaining that directory name. The following commands assume the native Linux configuration location.

```sh
cd "${XDG_CONFIG_HOME:-$HOME/.config}/opendeck/plugins/com.kotl3r.deckshep.omarchy.sdPlugin"
node bin/deckshep.cjs profile
node bin/deckshep.cjs enable claude
```

For Codex, add the following line once to your Bash or Zsh startup file after your PATH setup. It registers the provider and makes ordinary interactive launches expose their thread identity for Waiting.

```sh
eval "$(node "${XDG_CONFIG_HOME:-$HOME/.config}/opendeck/plugins/com.kotl3r.deckshep.omarchy.sdPlugin/bin/deckshep.cjs" init codex)"
```

For Fish, pipe the output of `node /path/to/bin/deckshep.cjs init codex fish` into `source` in your startup file. To enable Codex window discovery alone, run `node bin/deckshep.cjs enable codex`. Open a new shell to pick up the startup integration. Review and trust the DeckShep command entries in Codex’s `/hooks` menu when prompted. A running CLI with no thread reference still earns a verified focus key.

The profile command adds a new **Omarchy** profile for an existing device. With multiple devices, pass its directory name from OpenDeck's `profiles` folder. Open OpenDeck and select **Omarchy**. For a CLI installed through a launcher, pass the absolute path of its native executable as the last argument to `enable`. Enabling installs observational command hooks in the provider's user hooks file and records the executable. Remove the Codex shell initialization line if present, then use `disable codex` or `disable claude` to revoke consent and remove that provider’s hook entries. [OpenDeck profile storage](https://github.com/nekename/OpenDeck/blob/main/src-tauri/src/store/profiles.rs)

## Window discovery

DeckShep checks the native executable, process start time, foreground process group, terminal device, process ancestry and the emulator's owned PTY master. It joins these to a mapped compositor window and focuses only by instance and stable ID. Unmatched agents appear as a count on **Status**. A project name supplies a caption. Run `node /path/to/bin/deckshep.cjs name "API review"` in the window to give it a nickname, or omit the name to clear it.

Standalone Foot works with the ordinary terminal launcher. For shared-server Foot, configure your terminal shortcut once to run `node /path/to/bin/deckshep.cjs footclient` in place of `footclient`. It passes a fresh Wayland toplevel tag to Foot and to that window's shell. Both sides must agree. Existing untagged shared-server windows with multiple PTYs remain unmatched. Ghostty, Alacritty and kitty can also match a single window with one verified PTY. Waiting is enabled for Foot and Alacritty. Matching Ghostty and kitty windows have focus keys while tab visibility remains unverified. A multiplexer, an inaccessible process or a shared emulator with ambiguous windows can prevent matching. [Foot client options](https://man.archlinux.org/man/footclient.1.en) · [Hyprland window IDs and tags](https://github.com/hyprwm/Hyprland/blob/v0.56.2/src/debug/HyprCtl.cpp)

## Waiting and navigation

The five top keys show agents. Row two contains **Attention**, **Page**, **Collapse**, **Back** and **Status**. A closed slot leaves a gap. New windows append until you press Collapse. Page browses locally. Attention cycles through current reachable requests across pages. After several jumps, Back returns directly to your starting window. Switching windows yourself ends the trip. Answer questions and approvals using the terminal keyboard.

Waiting requires an explicit request hook and fresh provider evidence for the foreground agent. Claude's interactive session registration must report a live wait. The Codex shell integration adds the native thread-ID item to the terminal title for that invocation. It leaves the provider’s saved configuration under user control.

The ID is used to verify which loaded root thread the foreground CLI displays. The daemon must own the request and its socket, connect to that CLI, and report the matching blocking flag. Missing evidence leaves a focus key. DeckShep stores only request identity and process metadata in its private runtime directory. Diagnostics omit window titles, prompt text and project paths. [Codex hook events](https://developers.openai.com/codex/hooks) · [Claude hook events](https://code.claude.com/docs/en/hooks)

## Verification

The Linux preview passed an isolated native focus test on Hyprland 0.56.2 and Foot 1.28.0. Two copies of a synthetic agent in the same project shared one Foot server and received distinct keys automatically. Each key focused the expected window, including across workspaces. Back returned to the original Neovim window. The check used the packaged plugin and a virtual OpenDeck host. Live Codex and Claude Waiting prompts and the physical OpenDeck/MK.2 workflow still need qualification.

The automated fixtures also exercise Linux PTYs, private compositor sockets, a synthetic Codex WebSocket daemon, and Claude registration and hook records. Run the focused suite with `node --import tsx --test tests/integration/omarchy-linux.test.js tests/integration/omarchy-windows.test.js`.
