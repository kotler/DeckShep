# Mac profile plan

Status: design agreed with the owner on 2026-12-22. All six steps are done. The [deck trial](../validation/2026-12-23-mac-profile-deck.md) for step 6 passed, except for Codex questions, which it did not cover. The profile ships from 1.5.0-beta.4. The [jump](../validation/2026-12-22-mac-profile-jumps.md) and [hook](../validation/2026-12-22-mac-profile-hooks.md) trials passed on 2026-12-22.

The **Mac** profile gives local coding chats in the ChatGPT/Codex and Claude desktop apps their own Stream Deck keys. It does for macOS what the [Omarchy preview](../OMARCHY.md) does for Linux. It is meant to become the one profile that shows every agent on the Mac. Rex and Herdr App agents join in a later release, and their own profiles stay as they are. [ADR 0009](../adr/0009-mac-profile.md) records the decisions that are hard to reverse.

## First release

| Included | Left out |
| --- | --- |
| Local Claude Code sessions in Claude, and local Codex threads in ChatGPT | Ordinary chats, Cowork, cloud and remote sessions |
| One key per chat, with an app key as the fallback | Agents in Terminal, Ghostty, iTerm and other terminal windows |
| Status and Attention, by opt-in | Approving, answering, interrupting or typing from the deck |
| The 15-key MK.2 | Rex and Herdr App agents, including settings or placeholders for them |

## Behavior

### Which chats get a key

A chat gets a key when its app is running and one of these is true:

- It was active in the last 24 hours.
- It is working or needs you, whatever its age.

Archived chats never appear. A Codex thread started in the CLI appears only while the desktop app is running it, so the same agent will not show twice once Rex joins. A chat that no longer qualifies leaves a gap until **Collapse**, as in Rex.

Each key shows the chat title, or the folder name when there is no title. An untitled Codex thread shows its folder, because Codex fills the title with the first prompt until it is named. A title that does not fit on one line takes the app's line too, because the logo already names the app. If two shortened titles would look the same, each shows the part where it differs.

### Pressing a key

A press opens the exact chat through the app's own link. Just before opening the link, it checks that the chat still exists and is not archived, because a stale link takes the user away from what they were reading. It never launches an app that is closed. If the app is running without a window, the press can still open the chat.

| | Claude | Codex |
| --- | --- | --- |
| After a press | The jump is confirmed when Claude records that session as focused. Allow about three seconds. | The same, from the view ChatGPT saves. If that cannot be read, when ChatGPT is in front |
| Selection dot | On the most recently focused chat | The same. If the view cannot be read, on the chat last opened from the deck or sent a message |
| **Done** clears | After two seconds on screen with Claude in front | The same. If the view cannot be read, after the next prompt or two seconds after a deck jump |

When ChatGPT's view cannot be read, a Codex chat opened with the mouse can stay on **Done** until one of those events. This is intended. A lingering **Done** is better than hiding an unread reply.

### Status rules from the trial

- A chat that has not reported shows **Ready** once any chat in its app has reported since **Show status** was turned on. Before that it shows **No status**, because Codex hooks do nothing until they are trusted.
- When macOS cannot list an app's processes, its chats keep their status for up to 10 seconds, as long as the hook records still say the same. After that they show **No status**, never **Ready**. A press on a chat that needs you always checks again and opens nothing if that fails.
- A Claude question also arrives as an approval request. The tool name decides, so the key shows **Asking**.
- **Approve** clears after a denied Claude request through the `Interrupt` hook, which reports `permission_denied`. On Omarchy, a real denial in Claude Desktop moved the key from **Approve** to **Ready** with this hook registered. A denial also cleared on macOS in the deck trial. It needs Claude Code 2.1.335 or later. If Claude carries on with the same turn after a denial or a blocked command, the `PostToolBatch` hook clears **Approve** when that group of tool calls ends. That hook has not been seen in a run yet.
- A Claude approval request carries no tool ID. Take the ID from the `PreToolUse` event just before it, so that the matching result clears **Approve**. The Omarchy preview has a tested version of these rules to reuse, merged in [PR 39](https://github.com/kotler/DeckShep/pull/39).
- A Codex question stays on **Asking** until the next prompt or the end of the turn. Its tool reports itself finished as soon as the question appears.

### App keys

An app gets a single key when its chats cannot be listed, or before you opt in. The key shows the most urgent status known for the app and brings it forward. If a list that was working stops responding, the chat keys stay in place and are marked unavailable until it recovers.

### Rows two and three

Row two matches Rex and Omarchy: Next, Page, Collapse, Group by app and Attention. Since 2026-12-24 the Collapse key sorts while there are no gaps ([ADR 0011](../adr/0011-attention-and-press-feedback.md#sort-by-shares-the-collapse-key)). Grouping is off by default. Row three is blank.

## Setup and consent

Setup happens in the key settings panel. Each app has two switches, both off by default:

- **Show chats** lets DeckShep read the chat list. It reads only the ID, title, folder, times, origin, archived flag and which chat is on screen, and saves none of them.
- **Show status** uses the provider hooks only, with a preview, apply and undo. Codex users also trust the new entries through `/hooks` in the Codex CLI, then restart ChatGPT. `/hooks` did not work in the app, so the panel must say this, and people without the CLI may not be able to use Codex status.

Desktop status extends the existing Claude and Codex hook setup, so there is one set of hooks per provider. Enabling hooks for Rex does not turn on desktop status. Turning on **Show status** adds the missing events to an existing setup and keeps its command. A setup for Rex alone still registers the same events as before.

This release never asks for macOS Accessibility permission.

## What we know so far

These come from read-only checks on one Mac on 2026-12-22, with ChatGPT 26.1218.42203 and Claude 19.56994.1. The [jump trial](../validation/2026-12-22-mac-profile-jumps.md) later that day opened links to test chats. The [hook trial](../validation/2026-12-22-mac-profile-hooks.md) installed recording hooks and removed them.

| Finding | Still unproven |
| --- | --- |
| The ChatGPT app's bundle ID is `com.openai.codex` (team `2DC432GLL2`). Claude's is `com.anthropic.claudefordesktop` (team `Q6L2SF6YDW`). | |
| Claude's app code accepts `claude://code/continue?session=<id>` for a specific session. | Split views and several windows. The right chat opened in all four scenes. |
| ChatGPT's app code builds `codex://threads/<id>` links. | Several windows. The right thread opened in all four scenes. |
| Claude keeps a local record per Code session, and its code saves a new `lastFocusedAt` when a session becomes visible. In the trial it changed only for the opened chat, within 1.7 seconds. Opening a chat that is already on screen saves nothing, as found on the deck on 2026-12-23. | Whether another view covers the chat |
| The protocol schema bundled with ChatGPT gives `thread/list` a name, folder, times, status and originator per thread, with a filter for archived ones. It names no selected thread, but the app saves the view on screen, as found in the [deck trial](../validation/2026-12-23-mac-profile-deck.md). | Which server DeckShep should ask, since each one may know different threads |
| Agent workers run under each app: Claude's through its `disclaimer` helper, Codex's under the app or one of its helper processes. | Failed turns, interrupts and subagents. Prompts, questions, approvals and finished replies all reached the right chat. |
| macOS reports the frontmost app without a permission prompt. | |

The record formats are undocumented and can change with an app update. Read them through strict schemas, and fall back to the app key when they do not match.

## Order of work

1. **Trial.** Throwaway code against two test chats in each signed-in app. See below.
2. **Share the navigation controller.** Move the Omarchy roster and controller behind a source interface that both platforms use. Omarchy behavior stays the same and its existing tests pass.
3. **Add the Mac source.** Built in `src/mac`, tested only with made-up records. Discovery, app checks, chat links and focus evidence for Codex and Claude, treated as two sources in one row. Jumps go through the existing guarded `deliver()`, with the stale-press, arming, single-use and no-retry protections. The guard pipeline allowed window focus only in the `omarchy` scope, so it needed an explicit `mac` rule.
4. **Extend hooks and the settings panel.** Built and tested with temporary files and made-up processes, then with the real apps in the deck trial. Each provider still has one hook command. Its setup record holds two separate consents, one for Rex and one for **Show status**. The panel section opens from a Mac key.
5. **Add the profile** behind an experimental flag in source builds. Done. Step 6 made the flag unnecessary, and it now has no effect. [Profiles](../PROFILES.md#mac-profile) explains the setup.
6. **Run the release check** on a physical MK.2, then add it to the packaged profiles. The check ran on 2026-12-23 and is [recorded](../validation/2026-12-23-mac-profile-deck.md). The profile is now one of the packaged ones.

### The trial

The trial script is gone: the [live check](#release-check) replaces it. The jump questions are [answered](../validation/2026-12-22-mac-profile-jumps.md): both apps opened the right chat every time. The hook questions are [answered](../validation/2026-12-22-mac-profile-hooks.md) too: both apps report prompts, questions, approvals and finished replies for the right chat.

It answers these questions for each app:

- Does the link open the right chat when the app is in front, behind another app, minimized and on another Space?
- What happens with an archived or missing chat ID?
- For Claude, does `lastFocusedAt` change only on the chat that was opened?
- Do hooks arrive for a prompt, a question, an approval and a finished reply, and can each be matched to the right chat?

If one app falls short, it ships with less. For example, Codex could have only an app key. The other app does not wait for it.

### Release check

The owner runs both parts. The profile stays out of packaged builds until they pass.

1. **Without a deck.** Run the [live check](../../tests/live/README.md#mac-profile-with-the-real-desktop-apps) against the real apps: `check`, then `jump`, then `watch`. It drives the real controller and compares what each key draws with what the apps and hooks report. Run `check` again after every Claude or ChatGPT update, because their record formats are undocumented.
2. **On an MK.2.** Press one chat key in each app, then press **Attention** while a chat waits. Check that the text can be read, the right chat opens and the dot moves.

The live check never presses **Attention**, **Next** or **Collapse**, and uses only the two trial chats of each app. It does not repeat the first trial's jumps to a minimized window, another Space, or an archived or missing chat. Try those by hand if an app changes how its links work.

## Settings and downgrades

Settings gain a `mac` profile. Older versions reject settings with an unknown profile, so a downgrade falls back to defaults with consent off for every profile. Release notes need to say so. Saving Mac settings only after the user changes one would limit this to people who use the profile.
