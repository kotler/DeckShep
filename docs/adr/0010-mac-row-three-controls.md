# 0010 — Row three controls for desktop chats, through hooks only

Status: proposed, 2026-12-23. The [trial](../validation/2026-12-23-mac-row-three-trial.md)
is done. Everything except the microphone key is built with option 1 of the
[open decision](#open-decision), which the owner still has to confirm. No key has been
tried on a physical deck. If accepted, it replaces "Navigation only" in
[ADR 0009](0009-mac-profile.md); the rest of that record stands. The evidence is in
the [controls plan](../plans/MAC-CONTROLS-PLAN.md).

## Context

In Rex, row three types into the selected agent's terminal and reads the result
back. A desktop chat has no terminal, and each app keeps its connection to its
agent private. Both providers document hooks that can answer a permission request,
refuse a tool and continue a finished turn. They document no way for another
program to change a desktop chat's model, effort or permissions.

## Decision

Row three acts on the chat with the dot, and only through documented hooks. A key
without such a route stays blank. The optional
[microphone key](#the-microphone-key) is the one exception, and the only use of
Accessibility permission.

**Codex and Claude share one layout**, as the owner asked on 2026-12-23. In the
same state, a position does the same thing in both apps, even when DeckShep
reaches it differently. A position never gets a second meaning for one app. If a
control passes the trial in only one app, it does not ship until the owner decides
whether to leave it blank in the other.

### Keys by state

| State              | Column 1 | Column 2 | Column 3   | Column 4 | Column 5       |
| ------------------ | -------- | -------- | ---------- | -------- | -------------- |
| Ready, Done, Error |          |          | Microphone |          |                |
| Working            |          | Queue    | Microphone |          | Stop next step |
| Approve            | Approve  | Deny     |            |          | Deny and stop  |
| Asking             | Option 1 | Option 2 | Option 3   | Option 4 |                |

Queue and the stop keys keep their Rex columns. Column 1 is blank while a chat
works, so a late press meant for **Queue** can become **Deny** but never
**Approve**.

### Each control

| Rex control                     | Mac profile, both apps | Claude                                                                                                  | Codex                                                                                                                                      |
| ------------------------------- | ---------------------- | ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Confirm, Esc on an approval     | **Approve**, **Deny**  | `PermissionRequest` allows or denies one request                                                        | The same                                                                                                                                   |
| Interrupt on an approval        | **Deny and stop**      | The denial's `interrupt` field                                                                          | A denial that asks Codex to stop, then **Stop next step** for the rest of the turn. Its `interrupt` field fails closed, so it is not used. |
| Up, Down, Confirm on a question | **Option 1–4**         | `answers` for `AskUserQuestion`                                                                         | No documented answer. Holding `PreToolUse` hides the question, so this failed the trial.                                                   |
| Queue                           | **Queue**              | A `Stop` hook continues the turn with a message                                                         | The same, documented as a new user prompt                                                                                                  |
| Interrupt                       | **Stop next step**     | `PreToolUse` refuses the next tool and says why                                                         | The same                                                                                                                                   |
| Steer                           | Left out               | Hooks add context, not a user message. Claude may treat instructions sent that way as prompt injection. | The same limit                                                                                                                             |
| Model, Effort                   | Left out               | Needs Accessibility                                                                                     | Private routes only                                                                                                                        |
| Permissions, Mode               | Left out               | Desktop ignores a hook's `setMode` in local sessions                                                    | Private routes only                                                                                                                        |

- **Approve** allows the one request on screen. It never adds a rule, changes the
  mode or rewrites the command. Claude's plan approval is left to the app, because
  it does more than allow one tool.
- **Options** cover one question with one choice and at most four options.
  Anything else is answered in the app.
- **Queue** sends a message saved in the Mac profile's settings, because DeckShep
  cannot read the app's message box. It is the same for every chat. A chat holds one queued message. A second tap removes
  it. An interrupt, a failed turn, the end of the session or a plugin restart
  discards it.
- **Stop next step** says what it does. The current tool and any text being written
  still finish, and Codex tools that skip hooks, such as web search, are not
  stopped. The request ends with the turn.
- **Deny and stop** can leave Codex writing a short closing reply, where Claude
  stops at once. The key means the same in both.

### The microphone key

The owner asked for it on 2026-12-23. Nothing about it is built or tried yet. A setting
on the key chooses how it works, for both apps:

- **Hold to talk**, the default: holding the key listens and releasing it stops.
- **Press on, press off**: one press starts listening and the next one stops.

- **The app does the listening.** DeckShep only presses the app's own dictation
  shortcut. It never records sound or sees the text.
- **Nothing is sent.** The text waits in the message box for the user to read and send.
- **It is grey while anything blocks it**, with a crossed-out microphone so that colour
  is not the only sign. It never disappears from a state that has it. Pressing the grey
  key starts nothing and says what is missing.
- **It asks for Accessibility permission**, because macOS requires that to press a key
  for the user. The key is off until the user turns it on, and the rest of row three
  works without it.
- **It shows when it is listening**, in both modes, with its own shape as well as
  colour.
- **It always lets go.** Switching chats, leaving the app, a lost deck, a plugin restart
  or a time limit stops listening in both modes. So does changing the setting. The time
  limit matters most for **Press on, press off**, where nobody has to hold anything.
- **Stopping is never refused.** Starting needs every check to pass, but the press or
  release that stops always works.

| What blocks it                                                           | Grey key says  |
| ------------------------------------------------------------------------ | -------------- |
| It is not turned on, or macOS has not allowed it                         | Allow access   |
| The app has no dictation shortcut, or not one that suits the chosen mode | Set shortcut   |
| The app is not open                                                      | App not open   |
| The chat with the dot cannot be brought to the front                     | Chat not ready |
| DeckShep cannot tell                                                     | Unavailable    |

**Setup instructions ship with the key**, as the owner asked:

- **In the Stream Deck app**, the key's settings list the steps for each app in order,
  with a mark on the ones that are done, for the chosen mode. They name the exact macOS setting and app
  setting, and offer a button that opens the macOS one. A **Check again** button
  updates the marks. DeckShep changes neither setting itself.
- **In the README**, a short section has the same steps, says what the permission allows
  and how to take it back, and explains each message on the grey key.
- Pressing the grey key points to these settings. The steps are written from the trial,
  so they match what the apps and macOS really show.

It keeps column 3 and is blank while a chat asks for approval or an answer, because
options use that column. Before it is built, a trial has to show for each app that:

1. In both modes, listening starts and stops when it should, and the text lands in the
   message box without being sent. An app may offer a shortcut to hold, one to press
   twice, or both. DeckShep can keep a held shortcut down between two presses, but
   cannot turn a pressed one into a held one without checking what the app is doing.
2. DeckShep can tell which shortcut is set. ChatGPT's code has a hold-to-dictate
   shortcut that its docs do not mention. Claude has a dictation shortcut setting, but
   whether it works by holding is unknown.
3. macOS gives the permission to a helper that Stream Deck starts, and DeckShep can
   tell when it is missing.

A control that fails in one app stays grey there, unless the owner decides otherwise.

### Safety rules

1. **Read before approving.** Approve, Deny and options appear only while the app
   shows the request, its chat has the dot and the app is in front. The app must
   show the full request itself, because a key has 15 characters.
2. **A person must be the reviewer.** Codex runs `PermissionRequest`
   for requests it reviews automatically too. DeckShep holds a Codex request only
   when the session record says `user`. A missing or unreadable value means no.
3. **One press, one request.** A press is bound to the request on the key, armed
   after 350 ms, used once and never retried. An answer in the app, a new request
   or the end of the turn cancels it. A chat holds one request at a time, and any
   other goes straight to the app.
4. **No answer means no decision.** On a timeout, an error or a closed Stream Deck,
   the hook prints nothing and the app asks as usual.
5. **The same guards as other input.** Replies pass through the guarded delivery
   of [ADR 0002](0002-guard-pipeline-and-single-deliver.md). Each control needs its
   own evidence for each app under
   [ADR 0003](0003-capability-gated-controls.md).

### Hooks and consent

- Each app gets an **Allow controls** setting. It turns on with **Show status**, which it
  needs, and can be turned off on its own. The owner decided this on 2026-12-23. One
  preview shows both sets of hooks. **Show status** itself stays off by default, so
  nothing is added to an app's settings unasked. Users who already have **Show status**
  on turn controls on themselves.
- Controls use their own hook entries, so turning them on or off leaves the status
  entries unchanged. In Codex the new entries must be trusted once with `/hooks`.
- The waiting hook connects to a private socket that the plugin owns. If nobody
  answers the connection, it exits at once. Reply files were rejected because an
  agent could write its own approval into one.
- Commands, questions and queued text are not logged or written to status records.

### A Swift hook

The hook for these controls is a small Swift program, built and signed like the
helpers in `native/`. The owner chose this on 2026-12-23. It would otherwise start
Node once more before every tool call.

- **It only carries messages.** It reads the event, passes it to the plugin over the
  private socket, waits, and prints the plugin's reply. Every decision and safety
  rule stays in the plugin, so there is no second copy of that logic.
- **It fails open.** With Stream Deck closed, a refused connection, a timeout or a
  reply it cannot read, it prints nothing and exits normally. The app then decides as
  usual.
- **The plugin checks the sender.** Before it acts, it confirms from the connection
  that the program is DeckShep's own hook and that Claude or ChatGPT started it. What
  the message says about itself is not proof.
- **Only row three on the Mac uses it.** Status hooks stay on Node, because they also
  save status while Stream Deck is closed. Omarchy stays on Node.

## Alternatives rejected

- **Accessibility scripting for other keys**, as in claude-deck and Codex Micro, would add Model,
  Effort and Permissions. It grants access to every app, depends on button names
  and window focus, and cannot tie a press to one request.
- **ChatGPT's private socket**, as in Elgato's plugin, is gone from the current
  ChatGPT build on the owner's Mac.
- **ChatGPT's app tools socket** rejects outside programs. Starting a helper inside
  Codex to get past that check would bypass a security control.
- **Codex's shared message queue** with a `wake` link could reach an idle chat, but
  neither part is in the public docs. The `Stop` hook is.
- **Showing Model and Effort without a press** would make keys that act in Rex do
  nothing here.
- **A Node hook** took about 55 ms per event in the trial, nearly all of it Node
  starting. A test program in Swift took about 3 ms.
- **One Go or Rust hook for the Mac and Omarchy** would add a language and its build
  tools, and the process checks would still differ on each system.
- **Keeping row three blank** is the fallback for any control that fails the trial.

## Trial

Each control was judged on its own in both apps, in a browser and not on a physical
deck. The [trial record](../validation/2026-12-23-mac-row-three-trial.md) has the
details.

| Control                   | Ships only if                                                                                                                        | Claude                              | Codex                                    |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------- | ---------------------------------------- |
| Approve, Deny             | The app shows the full request while the hook waits, a press resolves that request, and answering in the app first cancels the press | Passed                              | Failed, hidden while held                |
| Automatic review in Codex | DeckShep can tell it apart, and neither holds the request nor shows **Approve**                                                      | Does not apply                      | Row three passed, row one fixed in PR 57 |
| Deny and stop             | The request is readable first, it is denied, and the agent runs no further tools in that turn                                        | Passed                              | Not tried, hidden while held             |
| Options                   | The question is readable in the app before the press, the chosen option reaches the agent, and the question closes                   | Passed                              | Failed, hidden while held                |
| Queue                     | The message arrives once as a follow-up, and the key does not flash **Done** first                                                   | Arrived once, **Done** came early   | Arrived once, **Done** not checked       |
| Stop next step            | The next tool is refused and the agent stops instead of trying another way                                                           | Passed, status stuck on **Working** | Passed                                   |
| All                       | With Stream Deck closed, no prompt or tool is noticeably slower                                                                      | 55 ms per event                     | 55 ms per event                          |

### Open decision

Codex failed the reading rule for approvals and questions, so the owner chooses for
**Approve**, **Deny**, **Deny and stop** and the options:

1. **Claude only**, with those positions blank for Codex. Recommended: the keys work
   in Claude, and a blank position never does something different.
2. **Neither app**, which keeps both rows identical and leaves **Queue** and **Stop
   next step**.

### As built

- `src/mac/controls.ts` decides which request a key belongs to and keeps the table of
  proven controls for each app. A press goes through `deliver()` with a permit that
  names the chat, the action and the one request or turn on the key.
- **Queue** and **Stop next step** appear only in a chat whose own control hooks have
  been heard since the plugin started. Untrusted hooks therefore show no keys.
- The stored status is corrected in memory after an answer. Only the end of a stopped
  Claude turn is also written to the status record.
- A chat's subagents are left alone: their events are refused, so **Stop next step**
  takes effect when the subagent returns.
- The hook entry for Claude's `PermissionRequest` has a 40 second limit, longer than
  the 30 second hold.

### Required before a key ships

- **Queue:** the chat stays on **Working** until the reply to the queued message is
  finished, in both apps.
- **Stop next step:** DeckShep marks the Claude turn finished itself, because no
  turn-end event follows.
- **Deny:** position 2 stays blank for a moment afterwards, so that a second press
  cannot become **Queue**.
- **Codex requests** are not held at all if their keys are left out. A hold only
  delays the app's own prompt.
- **Claude requests** are held for 30 seconds. A longer hold needs its own test.
- **The Swift hook** is timed in both apps with Stream Deck open and closed, and its
  sender check is tested against a program that only pretends to be the hook. The
  trial used a Node hook, so its results do not cover this.
- **Each key** is tried on a physical Stream Deck.

## Consequences

- The Mac profile can send input to an agent for the first time. The README,
  privacy, uninstall and setup docs must say so before release.
- With the shared layout, a limit in one app can hold back a key in the other.
- Row three has fewer keys than in Rex and is blank for an idle chat.
- While controls are on for an app, each of its tool calls starts one more short
  process.
- The plugin has one more Swift program to build and sign for both processor types.
- A queued message continues a turn that status hooks just reported as **Done**, so
  status must return to **Working** without a new prompt event.
- The microphone key needs a gesture that knows when a held key is released. Today a
  hold fires once.
- New settings follow the existing downgrade rule: an older DeckShep starts from
  defaults with consent off.
- Rex and Herdr App agents keep their own controls when they join this profile.

Reconsider Steer, Model, Effort, Permissions and Codex questions if a provider
documents a route, or if the owner decides to accept Accessibility permission.
