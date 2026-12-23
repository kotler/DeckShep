# Mac profile hook trial, 2026-12-22

The owner ran a trial script, since replaced by the
[live check](../../tests/live/README.md#mac-profile-with-the-real-desktop-apps), on macOS
27.3 with signed-in Claude 19.56994.1 and ChatGPT 26.1218.42203, using the same
test chats as the [jump trial](2026-12-22-mac-profile-jumps.md). The trial hooks
were added to the user-level Claude and Codex hook files and removed afterwards.
Both files were restored byte for byte.

Every event from a test chat was matched to the right chat, and its process
ancestry led back to the desktop app.

| Step | Claude | Codex |
| --- | --- | --- |
| Prompt and finished reply, two chats | `UserPromptSubmit`, `Stop` | `UserPromptSubmit`, `Stop` |
| Question | `PreToolUse`, then `PermissionRequest`, both for `AskUserQuestion` | `PreToolUse` for `request_user_input_async` |
| Answer to the question | `PostToolUse` | A new `UserPromptSubmit` |
| Approval request | `PermissionRequest` | `PermissionRequest` |
| Denied approval | None of the registered events until the next prompt | `Stop` after three seconds |

## Findings

- **Claude questions also arrive as approval requests.** The tool name has to
  decide, or the key shows **Approve** instead of **Asking**.
- **Denying a Claude request sent none of the registered events.** One request
  stayed open for two minutes, until the next prompt. The trial did not register
  Claude's `Interrupt` event. The [hooks
  reference](https://code.claude.com/docs/en/hooks) says it fires when a denial
  ends the turn, with the reason `permission_denied`, and that `PermissionDenied`
  does not fire for a manual denial. The Claude Code 2.1.355 build in the app
  mentions the event. It was not registered in this trial, so it is untested on
  macOS. A later check on Linux is described below.
- **Claude's session record also showed the denied turn ending**, through
  `lastTurnEdgeAt` and `lastTurnCutShort`. `Interrupt` should make reading it
  unnecessary.
- **Claude approval requests carry no tool ID**, according to the same reference.
  The trial did not record this. The ID has to come from the `PreToolUse` event
  just before the request.
- **Codex reports its question tool as finished at once.** `PostToolUse` does not
  mean the question was answered. If Codex ends its turn, the question closes.
- **ChatGPT needed a restart** to use newly trusted hooks. A message sent after
  trusting them and before restarting recorded nothing. Claude picked its hooks
  up in an open session without a restart.
- **Codex hooks were trusted in the CLI.** The owner reported that `/hooks` does
  not work in the apps. Trust granted in CLI 0.179.0 applied to the app.
- **Claude's session ID differs from its desktop chat ID.** Matching used the host
  session ID or the recorded CLI session ID.

The first approval attempt in Claude ran without asking because the chat was in
Auto mode. The first Codex attempt used a path inside the workspace, so Codex had
no reason to ask.

## Checked on Omarchy

A Claude Code session on the Omarchy machine checked the same cases against commit
1dcdb7e with fixtures and reported:

- A Claude question ends up as **Approve** on both the desktop and terminal paths.
- A denied desktop request stays on **Approve** until the next prompt. The
  terminal path returns to **Ready**.
- An approved desktop request without a tool ID stays on **Approve** until the
  turn ends.

The fixes were later merged in [PR 39](https://github.com/kotler/DeckShep/pull/39).
With its first commit (6f8e51c) and claude-desktop 19.56994.1-1, the owner denied
a real command and saw the key go from **Approve** to **Ready**. The session
inferred that `Interrupt` fired, because no other event moves an existing record to
ready. It did not capture the event. An approved command ended as **Done**. What
the key showed for a real question was not reported.

Not covered: failed turns, interrupts, subagents, several requests at once, and
the Stream Deck itself.
