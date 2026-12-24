# Row three controls for desktop chats

Status: investigation, 2026-12-23. The keys were
[tried on live chats](../validation/2026-12-23-mac-row-three-trial.md) that day.
Steps 1 to 5 below are built and
passed automated tests, but were not yet tried in the apps with the Swift hook. The owner wants this settled before Rex and Herdr App join the Mac
profile. The sections below describe what was known before the trial.
[ADR 0010](../adr/0010-mac-row-three-controls.md) proposes the decision for each key.

Sources: the official docs, the app code of ChatGPT 26.1218.51550 and Claude
19.56994.1 with Claude Code 2.1.355, the protocol of Codex CLI
0.180.0-alpha.5.1, and process details on one Mac. A second pass read the shipped code of Elgato's
ChatGPT plugin and similar GitHub projects. No message was sent to either app,
and no connection was made to an app's socket.

## Why the Rex controls do not carry over

Rex controls type into a terminal pane and read it back. A desktop chat has no
pane. Each app starts its own agent process and talks to it over private pipes,
so DeckShep cannot join that conversation.

## What each key could use

| Key               | Claude                                                                                           | Codex                                                                                                              |
| ----------------- | ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| Approve, Deny     | `PermissionRequest` hook. Documented.                                                            | `PermissionRequest` hook. Documented.                                                                              |
| Answer a question | The same hook can return `answers`. Documented for `AskUserQuestion`, not tried on Desktop.      | No documented route. A `PreToolUse` refusal could carry the answer; not tried.                                     |
| Interrupt         | A `PreToolUse` hook can refuse the next tool and ask Claude to stop. Not immediate.              | The same hook, also not immediate. The protocol has `turn/interrupt`, but only the app's own server runs the turn. |
| Queue a message   | The `Stop` hook can continue the turn with a message. AgentDeck does this; not tried on Desktop. | The `Stop` hook. Documented as a new user prompt. The shared queue below is undocumented.                          |
| Steer             | A hook can add context, which is not a user message                                              | Protocol has `turn/steer`, with the same limit as Interrupt                                                        |
| Model, Effort     | Menu shortcuts only, which need Accessibility                                                    | Protocol has `thread/settings/update`. Effect on a chat open in the app is unknown.                                |
| Permissions, Mode | Desktop ignores a hook's `setMode` in local sessions                                             | As for Model                                                                                                       |

- **Approve and Deny.** For Claude, the docs say hooks run alongside the host and
  the first answer counts, so the dialog should stay usable. Codex normally waits
  for a command hook. AgentDeck measured this in the CLI: the prompt appeared
  about 0.1 seconds after its hook answered, and the terminal showed "Running
  hook" until then.
- **Automatic review.** AgentDeck reports that Codex sends `PermissionRequest`
  before it chooses a reviewer, so requests it reviews itself fire the hook too,
  and the payload does not say which. Not checked here. AgentDeck reads `approvals_reviewer` from the session record and
  holds only when it is `user`. On this Mac, 3 of the 11 recent desktop turns that
  could ask used automatic review.
- **Queue for Codex.** `thread/queue/add` stores a message in
  `~/.codex/queue_1.sqlite`. ChatGPT handles `codex://threads/wake/<id>` by
  checking that queue and resuming the thread. Neither is in the public docs.
- **Keyboard shortcuts** exist in Claude for Stop, Model, Effort and Permission
  mode. Sending them needs Accessibility permission and the right chat in front.
  ADR 0009 rejected that permission.

## How Elgato's ChatGPT plugin works

Its JavaScript is readable. Its manifest is not, and was left alone. No code was
copied. On a Mac it has two routes:

1. **A private ChatGPT socket**, `~/.codex/ipc/ipc.sock`. The app window that owns
   a chat accepts `thread-follower-*` messages for prompts, steering, interrupts,
   model and effort, approvals and answers. This is the route for the useful
   controls.
2. **Accessibility scripting** for buttons in the ChatGPT window, such as the
   permission menu. It needs Accessibility permission.

The first route does not work with ChatGPT 26.1218.51550 on this Mac. The socket
file dates from November 19 and nothing listens on it. The app's code no longer
contains the `thread-follower` messages. All ten plugin logs say
`appUnavailable`. Another project saw the same loss in 26.1209.

ChatGPT now has an **app tools** socket under `/tmp/codex-app-tools-<uid>`. It
offers `send_message_to_thread`, with a model and effort for that message, but no
approval or interrupt. Elgato uses it only on Windows. On a Mac the app checks the
caller's code signature and parent processes, and a project that connected from
outside got `untrusted-process-ancestry`. Some projects get around this by starting
a helper from inside Codex. DeckShep should not: it would bypass a security check.

## Similar projects

Reviewed December 23, 2026, from their documentation and some source. None was
installed or run.

| Project                                                                                                                                    | What it controls                                                                    | How                                                                                                                 | Use for DeckShep                                                     |
| ------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| [AgentDeck](https://github.com/puritysb/AgentDeck) (MIT)                                                                                   | Approve and Deny for Codex and Claude, Claude answers, queue, stop at the next tool | Hooks                                                                                                               | Closest match. Supports the order below.                             |
| [claude-deck](https://github.com/matthberendt/claude-deck) (MIT)                                                                           | Claude Desktop: Model, Effort, Mode, Stop, Send, Steer                              | App shortcuts and Accessibility. Checks that Claude is in front, then confirms Model and Effort in the chat's file. | The model to follow if Accessibility is ever accepted                |
| [Deck for Claude](https://github.com/kotyzap/Stream-Deck-Claude-Plugin) (MIT)                                                              | Claude Desktop: Allow, Deny, Stop, Reply                                            | Finds the button by its label through Accessibility                                                                 | Presses whichever prompt is on screen, so it cannot bind one request |
| [Codex Micro](https://github.com/DEXCERRONE/stream-deck-codex-micro) (MIT)                                                                 | ChatGPT: Approve, Reject, Effort, Plan, Fast                                        | Adds shortcuts to `~/.codex/keybindings.json`, then types them                                                      | Needs Accessibility and edits a Codex file                           |
| [CodexPlusPlus](https://github.com/BigPizzaV3/CodexPlusPlus) (AGPL-3.0), [Remodex](https://github.com/Emanuele-web04/remodex) (Apache-2.0) | Codex from a phone                                                                  | The private socket above, or their own Codex server                                                                 | Depends on a route this ChatGPT build dropped                        |

AgentDeck had not confirmed that a decision from its Codex hook takes effect in
real Codex when it wrote its October notes. DeckShep's own trial has to show it.

## Next steps

[ADR 0010](../adr/0010-mac-row-three-controls.md) holds the proposed keys, safety
rules and trial results. ChatGPT hides approvals and questions while a hook waits, so
steps 2 and 3 depend on the owner's
[open decision](../adr/0010-mac-row-three-controls.md#open-decision). Suggested build
order:

1. **The Swift hook** and its private socket, without any keys. Every control needs
   it.
2. **Approve, Deny and Deny and stop**, for Claude only if the owner agrees. They help
   most when a chat is blocked.
3. **Options** for questions, on the same condition.
4. **Queue**, through the `Stop` hook in both apps, once **Done** no longer shows early.
5. **Stop next step**, through `PreToolUse` in both apps, once a stopped Claude chat no
   longer stays on **Working**.
6. **The microphone key**, after its own trial in both apps. It uses the app's dictation
   shortcut and Accessibility permission, not the hook, so it can move earlier.
   Its setup steps in the Stream Deck app and the README are part of the same change.

## ChatGPT questions stay in ChatGPT

The owner decided this on 2026-12-23, after a trial. The chat's key says **Asking**, and
the user answers in ChatGPT.

ChatGPT hides its question while a `PreToolUse` hook waits, so DeckShep would have to show
it. A trial on the live deck did that and worked: ten of ten choices came back exactly,
and every way of handing a question back left it in ChatGPT once. The owner does not want
a separate window for questions, so it was not built. The trial's code is on the local
branch `trial/codex-questions`.

Once ChatGPT shows the question, no hook can answer it. `PostToolUse` could add the choice
to the turn, but the question would stay open, and an answer in ChatGPT is not seen until
the hook ends. It could be answered twice.
