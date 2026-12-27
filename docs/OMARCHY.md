# DeckShep for Omarchy

The Linux preview gives coding-agent terminals and the Codex and Claude desktop apps keys on a Stream Deck MK.2 through OpenDeck. Open a supported desktop app or start Codex or Claude in a configured terminal. DeckShep discovers windows when the profile appears and follows later launches and exits.

## Set up the preview

Use Node 22.13 or later, native OpenDeck and a Hyprland session exposing hexadecimal stable window IDs and the Lua focus dispatcher (target version 0.56.2). From the checkout, run `npm ci` and `npm run build:omarchy`. With OpenDeck closed, copy the resulting `com.kotl3r.deckshep.omarchy.sdPlugin` directory into OpenDeck's plugins directory, retaining that directory name. The following commands assume the native Linux configuration location.

```sh
cd "${XDG_CONFIG_HOME:-$HOME/.config}/opendeck/plugins/com.kotl3r.deckshep.omarchy.sdPlugin"
node bin/deckshep.cjs profile
```

The profile is enough for desktop window keys. For terminal agent tracking, run `node bin/deckshep.cjs enable codex` or `node bin/deckshep.cjs enable claude` for each CLI you use. For Codex status and Attention, review and trust the DeckShep entries in `/hooks`. Launch `codex` normally so it can use its local app-server daemon. With one connected terminal and one loaded conversation, DeckShep can match them automatically after a trusted hook runs. For several Codex terminals sharing a daemon, select **Thread ID** as the only item in the `/title` picker and save. Codex remembers that choice for future windows. A Codex terminal that runs without the shared daemon reports from its own hooks and needs no title setting. [Codex terminal title settings](https://developers.openai.com/codex/cli/slash-commands/#configure-terminal-title-items-with-title)

If you used the earlier preview, remove its `init codex` line from your shell startup file and open a fresh shell. The old shell function passed a title override that caused ordinary Codex launches to skip their daemon. [Codex 0.171 daemon selection](https://github.com/openai/codex/blob/rust-v0.171.0/codex-rs/tui/src/daemon_startup.rs#L80-L114)

The profile command adds a new **Omarchy** profile for an existing device. It replaces an existing Omarchy profile, so run it after every upgrade. Close OpenDeck first, because it saves its own copy. With multiple devices, pass its directory name from OpenDeck's `profiles` folder. Open OpenDeck and select **Omarchy**. [OpenDeck profile storage](https://github.com/nekename/OpenDeck/blob/main/src-tauri/src/store/profiles.rs)

Enabling a provider installs observational command hooks in its user hooks file and records the executable. Setup looks past Omarchy’s account launchers. DeckShep follows the packaged Codex and Claude Code launchers on each scan, including when an earlier mise installation disappears. If one CLI is missing during an update, the other CLI and desktop windows remain available. Start a fresh terminal session after an upgrade to use the new executable.

For a custom installation, pass the absolute path of its native executable as the last argument to `enable`. If you move a custom binary, run `enable` again with its new path. Use `disable codex` or `disable claude` to revoke consent and remove that provider’s hook entries.

## Window discovery

### Desktop apps

Open the native Codex or Claude app and select the **Omarchy** profile. A first-row key labeled **Codex app** or **Claude app** brings that window forward. This works with the Omarchy packages `openai-codex-desktop` and `claude-desktop`. Desktop window discovery checks the compositor window, its owning process and the installed package executable. It works independently of terminal setup.

#### One key per chat

As in the Mac profile, each local coding chat can have its own key. This is off until you turn it on for each app. Run these from the installed plugin directory:

```sh
node bin/deckshep.cjs desktop enable claude
node bin/deckshep.cjs desktop enable codex
```

The keys appear within a few seconds. `desktop disable claude` or `desktop disable codex` returns that app to one key. Codex chats need the `sqlite3` command, which the `sqlite` package installs.

Each key shows the chat’s title, or its folder’s name when it has no title. A chat has a key when it was active in the last 24 hours, or while it is working or needs you. Archived chats have none, and neither do chats that run remotely or were started in a terminal. A press opens that chat through the app’s own link and brings the app forward. This needs Hyprland’s `misc:focus_on_activate`, which Omarchy turns on. The dot marks the chat on screen while its app is in front. **Focus unknown** means the app did not confirm that it shows the chat. Claude reports only the last coding chat it showed. If another view of Claude covers that chat, two seconds in front still count as having seen its reply, as on the Mac.

DeckShep reads the records that the apps keep on this computer: `claude-code-sessions` in Claude’s settings folder, and the Codex thread list and last view in `~/.codex`. It takes each chat’s ID, title, folder, times, origin and archived mark, and which chat is on screen. It never reads messages and saves none of this. The earlier preview looked for chats through Linux accessibility instead. That is gone, and Python is no longer needed.

You get one key per app window when an app has several windows, uses a custom profile, or has no recent chats. If the records of an app stop being readable, its chat keys become **Unmatched** until they can be read again. [How the chats are found](plans/DESKTOP-AGENT-DISCOVERY.md)

Two things differ from the Mac profile. The dot leaves the row when you go to a window without an agent, as it does for terminals here. Row three has no keys for approving, answering or queueing.

**Desktop agent status** uses the provider hooks installed by `enable codex` or `enable claude`. A local Codex or Claude Code chat can show **Idle** when its session starts, **Working** while it handles a prompt, **Asking** or **Approval** for a question or permission, and **Done** when its reply finishes. A Claude Code turn failure shows **Error**. A denied Claude request returns to **Idle** when the denial ends the turn, which needs the Interrupt hook described below. An approved Claude request returns to **Working** when its tool finishes. Claude does not say which call a request belongs to, so with parallel calls of the same tool **Approval** stays until all of them finish. A blocked or denied call sends no result of its own. If Claude continues the turn, **Approval** clears when that group of tool calls ends, which needs the PostToolBatch hook. These labels work on both window and individual chat keys. **Window** or **No status** means DeckShep has yet to match current activity to that key. Once any chat of an app has reported, its silent chats show **Idle**. A finished reply stays **Done** when the app closes the agent behind it.

The Omarchy hooks report Claude requests but do not hold them for DeckShep answers. Answer questions and permissions in the terminal. A Linux control socket, sender proof and foreground request binding exist as a fixture-only candidate, but have not passed the native trial required by ADR 0003. Omarchy does not show Approve or Deny keys, and the candidate cannot dispatch in the production plugin.

**Attention** in row two prioritizes requests, then errors, then finished replies. When one chat is working and another has a notification, the app’s first-row key shows **Working** and **Attention** shows the notification. Two seconds of focus acknowledges a request or completion. The first-row key keeps **Asking** or **Approval** until the provider clears it and returns to **Idle** after an acknowledged completion.

To try it, leave one window of the provider open. Ask for a short reply in a local coding chat and switch to your editor before it finishes. Look for the chat name, **Done** and **1 total** on row two, key five. Press it to raise the app. With one key per chat, Attention goes straight to that chat, even when the app is already in front. If a chat without a key asks for something, Attention raises its app.

If the app is already in front and there is no other target, **In focus** appears under the reason on the Attention key. Pressing it keeps focus where it is. Desktop alerts require the app to emit its provider hook. Remote sessions, shared servers without a provable desktop owner, and multiple windows sharing the same worker do not supply a unique destination.

### Terminals

DeckShep checks the native executable, process start time, foreground process group, terminal device, process ancestry and the emulator's owned PTY master. It joins these to a mapped compositor window and focuses only by instance and stable ID. **Page** shows how many agents still need a window match. A project name supplies a caption. Run `node /path/to/bin/deckshep.cjs name "API review"` in the window to give it a nickname, or omit the name to clear it.

Standalone Foot works with the ordinary terminal launcher. For shared-server Foot, configure your terminal shortcut once to run `node /path/to/bin/deckshep.cjs footclient` in place of `footclient`. It passes a fresh Wayland toplevel tag to Foot and to that window's shell. Both sides must agree. Existing untagged shared-server windows with multiple PTYs remain unmatched. Ghostty, Alacritty and kitty can also match a single window with one verified PTY. Status and Attention work in Foot, Alacritty and Ghostty. Matching kitty windows have focus keys only. Ghostty can run several windows, tabs and splits in one process. DeckShep matches it only while that process has a single terminal session, and otherwise counts its agents as unmatched. A multiplexer, an inaccessible process or a shared emulator with ambiguous windows can prevent matching. [Foot client options](https://man.archlinux.org/man/footclient.1.en) · [Hyprland window IDs and tags](https://github.com/hyprwm/Hyprland/blob/v0.56.2/src/debug/HyprCtl.cpp)

## Waiting and navigation

The five top keys show the nickname or project, the provider and the agent status. They use the Mac key themes and shape-coded states. **Idle** has a coffee cup, **Working** has moving blue dots, **Asking** and **Approval** are amber, **Done** has a green check and **Error** has a red cross. A gray **Unknown** key still focuses its terminal. It means DeckShep can identify the window but lacks current activity evidence. Codex needs a verified connection to the daemon hosting its conversation, or hook events from its own process when it runs without the daemon. In that second case, a key can keep showing **Approval** after you approve, until the command finishes. Claude uses its interactive registration and a matching hook. A Stop hook followed by an idle provider marks a finished reply. After installation, the next recorded completion can light **Done**. On an earlier Claude setup, run `enable claude` again to register the StopFailure hook for failed turns, the Interrupt hook for denied requests and interrupted turns, and the PostToolBatch hook for blocked or denied calls in a continuing turn. Interrupt needs Claude Code 2.1.335 or later.

Row two follows the [Rex key map](PROFILES.md#key-map-stream-deck-mk2-53). As in Rex, a key with nothing to do stays blank.

| Row two | Tap | Hold (about half a second) |
| --- | --- | --- |
| 1 · **Next agent** | Focus the next agent, across pages and apps. From any other window, it continues after the agent you used last. | Focus the previous agent |
| 2 · **Page** | Show the next five keys. It appears when there is more than one page, and counts the live keys on other pages. It also reports agents without a window match. | Show the previous five |
| 3 · **Collapse** | Close gaps left by ended agents. It appears when there is a gap. | |
| 4 · **Group by app** | Group row one by Codex and Claude. See below. | |
| 5 · **Attention** | Focus an agent in another window that needs you: a question or approval first, then an error, then a finished reply. It shows the reason and how many agents need you. Repeated presses cycle within the highest priority. | |

Agents keep their keys until you press Collapse. The row turns to an agent’s page when you focus its window. If discovery is unavailable, the first-row keys show **Offline**.

### Key themes

Omarchy uses the same two themes as the Mac profile. **Quiet mark** is the default
when no theme is saved. It shows the large provider mark behind the text; the
selected key is lit, while other keys stay dark. **Status band** shows the app or
CLI above the title and places the status in a colored band. Both show
**Idle**, **Working**, **Asking**, **Approval**, **Done** and **Error** with shapes as
well as color.

From the installed plugin directory, select either theme without replacing the
profile or changing consent:

```sh
node bin/deckshep.cjs theme quiet
node bin/deckshep.cjs theme band
node bin/deckshep.cjs theme
```

The last command prints the selected theme. The choice is saved across restarts
and reflected on the next successful deck refresh. The theme changes appearance,
not what any key is allowed to do.

### Group agents by app

Press **Group by app** to list your apps on row one. It appears when both Codex and Claude have agents. The **Codex** and **Claude** keys each show how many agents are live and the most urgent state among them. Terminal sessions and that provider’s desktop windows and chats share a key.

Press an app to see only its agents. Key four becomes **Back**, which returns to the app list. From the list, **Show all agents** ungroups the row. **Next agent** and **Attention** cover both apps and open the one they visit. These keys change only the deck. Grouping is off by default and is remembered across restarts.

### Dictate to an agent

The microphone key is reserved at row three, key three, as in the Mac profile. Omarchy must be set to **Superwhisper** with `omarchy default dictation`. Voxtype and Hex are not supported. Superwhisper inserts after transcription into the window then in focus. This follows Omarchy's native behavior; keep the intended destination focused until transcription finishes. The key stays off until you run `microphone enable`.

1. Close OpenDeck.
2. In the installed plugin directory, run `node bin/deckshep.cjs microphone enable`, then `node bin/deckshep.cjs profile`.
3. Open OpenDeck and focus an agent. The key says **Dictate**.

If you have your own action on that key, it stays and the command says so. `microphone disable` turns dictation off, and `profile` then removes the key.

DeckShep tracks the agent where dictation began, offers **Back to agent** if focus moves, and requests cancellation when it observes a destination change after stopping. Superwhisper does not provide a destination token, so it can still insert into whichever window is focused when it finishes. Dictation is opt-in. DeckShep does not record audio or read transcripts.

In a desktop app the key also works in a chat without its own key, such as an old one. Once the app's hooks have reported any chat, DeckShep takes a chat without a report as idle. It remembers this until you set the hooks up again.

The current-focus behavior is an explicit opt-in through `microphone enable`. DeckShep continues to check the visible agent and requests cancellation when it detects a focus change, while Superwhisper itself chooses the window that receives the text when transcription completes.

| Key says | What to do |
| --- | --- |
| Not turned on | Run `microphone enable`. |
| Set dictation | Choose Superwhisper in Omarchy. |
| Not supported | Omarchy uses another dictation program. |
| Unavailable | DeckShep cannot read Omarchy's choice in `~/.config/omarchy/defaults/dictation`. Only you may be able to change that file. |
| Not running | Start Superwhisper, then check again. |
| Warming up | Wait until Superwhisper has loaded its model. |
| No status | Turn on status for this provider, or type one prompt. A desktop app needs that only once after setup. |
| Mic in use | Superwhisper is busy with a dictation that this key did not start. End it at the keyboard. |

An earlier physical-deck trial showed short dictations could work, but did not verify an original-destination guarantee. Returning to the agent, discarding and the two minute limit were tested only with a stand-in for Superwhisper. This build accepts Superwhisper's current-focus insertion behavior; those trials do not establish where a real service will insert after focus changes.

### Update an earlier Omarchy profile

Replacing the profile is part of upgrading. Close OpenDeck, install the new plugin directory, then run `node bin/deckshep.cjs profile` from it. Rows one and two get the current layout, including **Attention** on row two, key five. Your own actions on row three stay. The command first saves the old profile and prints the backup’s location.

Earlier previews had Attention on key one and a key that returned to your previous window. That return key is gone. Holding Collapse no longer switches position modes: keys always stay in place until you press it. Row three stays yours, except for the [microphone key](#dictate-to-an-agent) if you turn it on.

A finished reply stays **Done** until its window has been focused for two seconds. It then shows **Idle** and drops out of Attention. A new completion can light the same key again. Answer questions and permissions at the terminal keyboard.

Waiting requires an explicit request hook and fresh provider evidence for the foreground agent. Claude's interactive session registration must report a live wait. For Codex, DeckShep uses the CLI's structured Thread ID title when available. With the default title it verifies that the foreground CLI is the daemon's only external client and its single user conversation matches the trusted hook. Codex 0.172 can briefly load an internal thread to generate a title. DeckShep verifies that thread's native purpose and rechecks the client and loaded threads before showing a status. A second external client, another user conversation or an unidentified thread makes the automatic match ambiguous.

The ID is used to verify which loaded root thread the foreground CLI displays. The daemon must own the request and its socket, connect to that CLI, and report the matching blocking flag. If the daemon identifies a generic app-server thread as coming from another client, the window keeps its focus key and stays out of Attention. DeckShep stores only request identity and process metadata in its private runtime directory. Diagnostics omit window titles, prompt text and project paths. [Codex hook events](https://developers.openai.com/codex/hooks) · [Claude hook events](https://code.claude.com/docs/en/hooks)

## Verification

The current row two and app grouping passed a scripted run on Hyprland 0.57.2 with OpenDeck 2.14.3 and a connected MK.2. It used six synthetic Claude agents and one synthetic Codex agent in Foot windows, and checked every key image and the focused window after each step. Presses were injected at the plugin, so physical presses, the LCD itself and signed-in providers were outside that run.

The runs below used the earlier second row, with Attention on key one and a Back key that returned to the previous window.

A virtual OpenDeck host focused both native desktop apps and returned to the original editor in an isolated Hyprland session. Chat keys from the apps’ records passed fixture tests. Switching between signed-in chats remains to be verified. [Desktop test results](plans/DESKTOP-AGENT-DISCOVERY.md#selection-and-verification)

The Linux preview passed isolated native tests on Hyprland 0.56.2 and Foot 1.28.0. Two copies of a synthetic agent shared one Foot server and received distinct focus keys. Real Codex CLI 0.171.0 and Claude Code 2.1.329 sessions each displayed a question and a permission request. The packaged plugin showed Waiting, Attention focused each requesting window across workspaces, and Back returned to Neovim. Answering the questions and declining the permissions cleared the badges. These runs used a virtual OpenDeck host.

Codex CLI 0.172.0 with its default title showed **Working**, **Done**, **Ready** and **Waiting** against a local mock provider. Attention visited both a finished reply and a choice question. Answering the question cleared the badge. [Codex 0.172 validation](validation/2026-11-27-omarchy-codex.md)

On a physical MK.2, the owner confirmed that a first-row key brought its terminal forward and that **Back** worked. To check a finished reply on hardware, ask Claude for a short reply and switch to your editor before it finishes. When the key shows **Done**, press **Attention** to visit the reply. After two seconds of focus the key can show **Idle**. Press **Back** to return to the editor.

The automated fixtures also exercise Linux PTYs, private compositor sockets, a synthetic Codex WebSocket daemon, Claude registration and hook records, and desktop conversation selection. Run the focused suite with `node --import tsx --test tests/integration/omarchy-*.test.js`. To check the built plugin's keys in a private Hyprland, run `npm run test:omarchy:sandbox`. [Omarchy live checks](../tests/live/README.md#omarchy-plugin-on-a-real-hyprland)
