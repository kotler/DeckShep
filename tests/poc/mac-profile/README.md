# Mac profile trial

A throwaway trial for step 1 of the [Mac profile plan](../../../docs/plans/MAC-PROFILE-PLAN.md).
It checks whether links open the right chat, whether Claude confirms the jump,
and whether hooks arrive from both desktop apps. It is not part of the plugin.

**The owner runs this, with current authorization.** It uses your signed-in apps
and your real hook files. Default tests cover it with temporary files only.

## What it touches

| Step | Effect |
| --- | --- |
| `check` | Reads chat titles to find the two trial chats. Changes nothing. |
| `jump` | Opens links to the trial chats, plus one to a chat ID that does not exist. It never launches a closed app. |
| `hooks-on` | Adds one recording hook per event to `~/.claude/settings.json` and `~/.codex/hooks.json`. Existing hooks keep their order. |
| `hooks-off` | Restores both files byte for byte. If a file changed in the meantime, it removes only the trial hooks. |

While hooks are on, they run in **every** Claude and Codex session on this Mac,
including CLI sessions in Rex. For the trial chats, they record the event name,
time, chat letter, whether it was a question or subagent, and which kinds of
process ran it. For any other chat they record only the provider and event name.
They never record prompts, paths or chat IDs.

Records and the undo data stay in
`~/Library/Application Support/DeckShep/mac-profile-trial/` until `clean`. The
undo data holds a copy of both hook files, and `trial.json` holds the trial chat
IDs.

## Prepare

1. In each app, start two local coding chats in the same empty folder. Send each
   one `Reply with the word ready.`
2. Rename them exactly **DeckShep trial A** and **DeckShep trial B**.
3. Before the hook test, set chat A in each app to a mode that asks before
   running commands. Claude's Auto mode may skip the request.

Run every command from the repository root in a separate terminal. If you use
Claude Desktop to work on DeckShep, do not run these from that chat, because the
jumps move it off screen.

```sh
export ASW_LIVE=1 ASW_LIVE_AUTHORIZATION=signed-in-desktop-apps
alias trial='node --import tsx tests/poc/mac-profile/trial.mjs'
trial check
```

## Test jumps

```sh
trial jump claude
trial jump codex
```

Each has six short scenarios. The script says what to set up, waits eight
seconds, opens the link, watches for four seconds, then asks which chat is
showing. The last scenario archives chat B, so unarchive it before testing hooks.
Copy the printed result lines. They contain no titles or IDs.

## Test hooks

1. Run `trial hooks-on`.
2. Run `codex` in the trial folder, open `/hooks` and trust the eight entries
   that contain `mac-profile/hook.mjs`. Then quit and reopen ChatGPT. `/hooks`
   did not work in the app.
3. In chat A of each app, send these one at a time and answer each request:
   - `Reply with the word ready.`
   - `Ask me one multiple-choice question with your question tool. Wait for my
     answer, then repeat it back.` Telling Codex to stop closes the question.
   - `Run this exact command: touch <your home folder>/deckshep-approval-test.txt`,
     then deny it. Type the full path. It must be outside the chat's folder so
     that Codex has to ask.
4. Send `Reply with the word ready.` in chat B, and switch to chat A before it
   finishes.
5. Run `trial events` and copy the output.
6. Run `trial hooks-off`. It works without the authorization variables.

An app that was already open may need a new prompt, or a restart, before it uses
the new hooks.

## Finish

Run `trial clean`, then delete the four chats and the folder. Codex may keep
unused trust entries for the trial hooks in `~/.codex/config.toml`. The script
does not edit that file.

## Reading the results

| Result | Pass |
| --- | --- |
| `showing` | Matches `target` for the first four scenarios |
| `frontBefore` | True only for `front`, `missing` and `archived`. Otherwise the setup was wrong, so repeat it. |
| `focusRecordMs` (Claude) | A number for the first four scenarios when `showing` matches `target` |
| `otherFocusRecords` (Claude) | 0 for the first four scenarios |
| Events | `UserPromptSubmit`, `PermissionRequest`, a question and `Stop`, each on the right chat |
| Ancestry | Reaches `claude-app` or `codex-app`, not only a `-other` process |
