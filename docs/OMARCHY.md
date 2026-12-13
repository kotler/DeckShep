# DeckShep for Omarchy

The Linux preview gives coding-agent terminals and the Codex and Claude desktop apps keys on a Stream Deck MK.2 through OpenDeck. Open a supported desktop app or start Codex or Claude in a configured terminal. DeckShep discovers windows when the profile appears and follows later launches and exits.

## Set up the preview

Use Node 22.13 or later, native OpenDeck and a Hyprland session exposing hexadecimal stable window IDs and the Lua focus dispatcher (target version 0.56.2). From the checkout, run `npm ci` and `npm run build:omarchy`. With OpenDeck closed, copy the resulting `com.kotl3r.deckshep.omarchy.sdPlugin` directory into OpenDeck's plugins directory, retaining that directory name. The following commands assume the native Linux configuration location.

```sh
cd "${XDG_CONFIG_HOME:-$HOME/.config}/opendeck/plugins/com.kotl3r.deckshep.omarchy.sdPlugin"
node bin/deckshep.cjs profile
```

The profile is enough for desktop window keys. For terminal agent tracking, run `node bin/deckshep.cjs enable codex` or `node bin/deckshep.cjs enable claude` for each CLI you use. For Codex status and Attention, review and trust the DeckShep entries in `/hooks`. Launch `codex` normally so it can use its local app-server daemon. With one connected terminal and one loaded conversation, DeckShep can match them automatically after a trusted hook runs. For several Codex terminals sharing a daemon, select **Thread ID** as the only item in the `/title` picker and save. Codex remembers that choice for future windows. A session running with an embedded server still gets a focus key. [Codex terminal title settings](https://developers.openai.com/codex/cli/slash-commands/#configure-terminal-title-items-with-title)

If you used the earlier preview, remove its `init codex` line from your shell startup file and open a fresh shell. The old shell function passed a title override that caused ordinary Codex launches to skip their daemon. [Codex 0.171 daemon selection](https://github.com/openai/codex/blob/rust-v0.171.0/codex-rs/tui/src/daemon_startup.rs#L80-L114)

The profile command adds a new **Omarchy** profile for an existing device. With multiple devices, pass its directory name from OpenDeck's `profiles` folder. Open OpenDeck and select **Omarchy**. [OpenDeck profile storage](https://github.com/nekename/OpenDeck/blob/main/src-tauri/src/store/profiles.rs)

Enabling a provider installs observational command hooks in its user hooks file and records the executable. Setup looks past Omarchy’s account launchers. DeckShep follows the packaged Codex and Claude Code launchers on each scan, including when an earlier mise installation disappears. If one CLI is missing during an update, the other CLI and desktop windows remain available. Start a fresh terminal session after an upgrade to use the new executable.

For a custom installation, pass the absolute path of its native executable as the last argument to `enable`. If you move a custom binary, run `enable` again with its new path. Use `disable codex` or `disable claude` to revoke consent and remove that provider’s hook entries.

## Window discovery

### Desktop apps

Open the native Codex or Claude app and select the **Omarchy** profile. A first-row key labeled **Codex app** or **Claude app** brings that window forward. Press **Back** to return to the window where you started. This works with the Omarchy packages `openai-codex-desktop` and `claude-desktop`. Desktop window discovery checks the compositor window, its owning process and the installed package executable. It works independently of terminal setup.

To try individual chat keys, run either command below from the installed plugin directory. Each command enables read-only accessibility discovery for that app. It requires Python 3, PyGObject and AT-SPI on the Linux desktop.

```sh
node bin/deckshep.cjs desktop enable codex
node bin/deckshep.cjs desktop enable claude
```

Use one window of that app in its default profile and open the chat sidebar. When the app exposes a local conversation route or a navigation link with a chat ID, DeckShep gives it a **Chat** key labeled with the last five characters of its ID. The key raises the window or opens the app’s link to that conversation. DeckShep checks the foreground window and reads the selected chat ID again before recording the jump. **Focus unknown** means the app did not confirm that destination. **Back** returns to the original chat when its ID is available.

Several windows of the same app, a custom app profile, or a view without identifiable chats get window keys. If a previously readable app stops responding, its chat keys become **Unmatched** until discovery recovers. Chat discovery reads route and selection metadata and keeps those observations in memory. Use `desktop disable codex` or `desktop disable claude` to return that app to window keys. [Desktop conversation discovery](plans/DESKTOP-AGENT-DISCOVERY.md)

**Desktop agent status** uses the provider hooks installed by `enable codex` or `enable claude`. A local Codex or Claude Code chat can show **Ready** when its session starts, **Working** while it handles a prompt, **Request** for a question or permission, and **Done** when its reply finishes. A Claude Code turn failure shows **Error**. These labels work on both window and individual chat keys. **Window** or **Focus only** means DeckShep has yet to match current activity to that key.

**Attention** in row two prioritizes requests, then errors, then finished replies. When one chat is working and another has a notification, the app’s first-row key shows **Working** and **Attention** shows the notification. Two seconds of focus acknowledges a request or completion. The first-row key keeps **Request** until the provider clears it and returns to **Ready** after an acknowledged completion.

To try it, leave one window of the provider open. Ask for a short reply in a local coding chat and switch to your editor before it finishes. Look for **Attention / Done / Codex app** or **Claude app**. Press **Attention** to raise the app and **Back** to return to the editor. With chat discovery enabled, a verified chat ID can take you straight to a different chat even when the app is already in front. If the app owns the event but its chat is missing from the sidebar, Attention can still raise that app from another window.

If the app is already in front and there is no other target, **In focus** appears under the reason on the Attention key. Pressing it keeps focus where it is. Desktop alerts require the app to emit its provider hook. Remote sessions, shared servers without a provable desktop owner, and multiple windows sharing the same worker do not supply a unique destination.

### Terminals

DeckShep checks the native executable, process start time, foreground process group, terminal device, process ancestry and the emulator's owned PTY master. It joins these to a mapped compositor window and focuses only by instance and stable ID. **Page** counts detected agents and shows how many still need a window match. A project name supplies a caption. Run `node /path/to/bin/deckshep.cjs name "API review"` in the window to give it a nickname, or omit the name to clear it.

Standalone Foot works with the ordinary terminal launcher. For shared-server Foot, configure your terminal shortcut once to run `node /path/to/bin/deckshep.cjs footclient` in place of `footclient`. It passes a fresh Wayland toplevel tag to Foot and to that window's shell. Both sides must agree. Existing untagged shared-server windows with multiple PTYs remain unmatched. Ghostty, Alacritty and kitty can also match a single window with one verified PTY. Waiting is enabled for Foot and Alacritty. Matching Ghostty and kitty windows have focus keys while tab visibility remains unverified. A multiplexer, an inaccessible process or a shared emulator with ambiguous windows can prevent matching. [Foot client options](https://man.archlinux.org/man/footclient.1.en) · [Hyprland window IDs and tags](https://github.com/hyprwm/Hyprland/blob/v0.56.2/src/debug/HyprCtl.cpp)

## Waiting and navigation

The five top keys show the provider, project and agent status. They use the Rex status colors and shapes. **Ready** is green, **Working** is blue, **Waiting** is amber, **Done** has a green check and **Error** has a red cross. A gray **Unknown** key still focuses its terminal. It means DeckShep can identify the window but lacks current activity evidence. Codex needs a verified connection to the daemon hosting its conversation. Claude uses its interactive registration and a matching hook. A Stop hook followed by an idle provider marks a finished reply. After installation, the next recorded completion can light **Done**. On an earlier Claude setup, run `enable claude` again to register the StopFailure hook for failed turns.

| Row two | What it does |
| --- | --- |
| 1 · **Attention** | Shows the reason and destination. It visits another window with a waiting question or permission first, then an error, then a finished reply. Repeated presses cycle within the highest available priority across pages. **No target** means there is nothing verified to visit in another window. |
| 2 · **Page** | Shows the current page and agent count. When a whole desktop window has a key, the total reads **targets** and includes those windows. An extra line shows unmatched agents when needed. Press to see the next five keys. If discovery is unavailable, the key shows **Offline**. |
| 3 · **Pin / Collapse** | Hold for about half a second to switch between **Fixed** and **Dynamic** positions. Fixed is the default. A short press on **Collapse** closes confirmed gaps. Dynamic closes them automatically. The key shows the current mode and remembers it across restarts. |
| 4 · **Back** | Returns to the window you were in before the first deck jump. Editor → Codex → Claude → Back returns to the editor. Switching focus yourself ends that trip. |
| 5 | Unassigned. Available for your own OpenDeck action. |

On an older Omarchy profile, the former **Status** action goes blank after the plugin update. Right-click that key in OpenDeck and choose **Delete** to free the slot. Row three is also available. The Rex profile puts **Next agent** at the left of row two and **Attention** at the right. [Rex key map](PROFILES.md#key-map-stream-deck-mk2-53)

A finished reply stays **Done** until its window has been focused for two seconds. It then shows **Ready** and drops out of Attention. A new completion can light the same key again. Answer questions and permissions at the terminal keyboard.

Waiting requires an explicit request hook and fresh provider evidence for the foreground agent. Claude's interactive session registration must report a live wait. For Codex, DeckShep uses the CLI's structured Thread ID title when available. With the default title it verifies that the foreground CLI is the daemon's only external client and its single user conversation matches the trusted hook. Codex 0.172 can briefly load an internal thread to generate a title. DeckShep verifies that thread's native purpose and rechecks the client and loaded threads before showing a status. A second external client, another user conversation or an unidentified thread makes the automatic match ambiguous.

The ID is used to verify which loaded root thread the foreground CLI displays. The daemon must own the request and its socket, connect to that CLI, and report the matching blocking flag. If the daemon identifies a generic app-server thread as coming from another client, the window keeps its focus key and stays out of Attention. DeckShep stores only request identity and process metadata in its private runtime directory. Diagnostics omit window titles, prompt text and project paths. [Codex hook events](https://developers.openai.com/codex/hooks) · [Claude hook events](https://code.claude.com/docs/en/hooks)

## Verification

A virtual OpenDeck host focused both native desktop apps and returned to the original editor in an isolated Hyprland session. Exact chat selection passed a native Chromium fixture. Signed-in conversation switching in Codex and Claude remains to be verified. [Desktop test results](plans/DESKTOP-AGENT-DISCOVERY.md#selection-and-verification)

The Linux preview passed isolated native tests on Hyprland 0.56.2 and Foot 1.28.0. Two copies of a synthetic agent shared one Foot server and received distinct focus keys. Real Codex CLI 0.171.0 and Claude Code 2.1.329 sessions each displayed a question and a permission request. The packaged plugin showed Waiting, Attention focused each requesting window across workspaces, and Back returned to Neovim. Answering the questions and declining the permissions cleared the badges. These runs used a virtual OpenDeck host.

Codex CLI 0.172.0 with its default title showed **Working**, **Done**, **Ready** and **Waiting** against a local mock provider. Attention visited both a finished reply and a choice question. Answering the question cleared the badge. [Codex 0.172 validation](validation/2026-11-27-omarchy-codex.md)

On a physical MK.2, the owner confirmed that a first-row key brought its terminal forward and that **Back** worked. To check a finished reply on hardware, ask Claude for a short reply and switch to your editor before it finishes. When the key shows **Done**, press **Attention** to visit the reply. After two seconds of focus the key can show **Ready**. Press **Back** to return to the editor.

The automated fixtures also exercise Linux PTYs, private compositor sockets, a synthetic Codex WebSocket daemon, Claude registration and hook records, and desktop conversation selection. Run the focused suite with `node --import tsx --test tests/integration/omarchy-*.test.js`.
