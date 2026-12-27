# 0010 — Row three controls for desktop chats, through hooks only

Status: accepted, 2026-12-23. The microphone key [works on a deck](../validation/2026-12-23-mac-microphone-trial.md#the-key-itself-2026-12-23). The other keys
were [tried](../validation/2026-12-23-mac-row-three-trial.md) in a browser first, then
built and tried on a physical Stream Deck. This replaces "Navigation only" in
[ADR 0009](0009-mac-profile.md); the rest of that record stands. The microphone key
starts on for new users since [ADR 0013](0013-recommended-mac-settings.md), and still
needs the macOS permission. The evidence is in
the [controls plan](../plans/MAC-CONTROLS-PLAN.md).

## Context

In Rex, row three types into the selected agent's terminal and reads the result
back. A desktop chat has no terminal, and each app keeps its connection to its
agent private. Both providers document hooks that can answer a permission request,
refuse a tool and continue a finished turn. They document no way for another
program to change a desktop chat's model, effort or permissions.

## Decision

Row three acts on the chat with the dot, and only through documented hooks. A key
without such a route stays blank. Row three is also blank while row one lists apps,
sessions or spaces, as the owner asked on 2026-12-24: the dot is then on a group, so
nobody can tell which chat a key would act on. The optional
[microphone key](#the-microphone-key) is the one exception, and the only key that
needs a macOS permission to control other apps.

**Codex and Claude share one layout**, as the owner asked on 2026-12-23. In the
same state, a position does the same thing in both apps, even when DeckShep
reaches it differently. A position never gets a second meaning for one app. A
key that would work once something is fixed is grey and
[says what](#why-a-working-chat-has-no-stop-key), instead of blank. A
control that works in only one app is blank in the other, as
[approvals and questions](#approvals-and-questions-in-codex) are for Codex.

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
| Confirm, Esc on an approval     | **Approve**, **Deny**  | `PermissionRequest` allows or denies one request | Blank. The request is hidden while a hook holds it. |
| Interrupt on an approval        | **Deny and stop**      | The denial's `interrupt` field | Blank, for the same reason |
| Up, Down, Confirm on a question | **Option 1–4**         | `answers` for `AskUserQuestion`                                                                         | No documented answer. Blank, and the chat's key says **Asking**.                                                   |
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

### Why a working chat has no stop key

Accepted by the owner on 2026-12-25, after a working Codex chat had no **Stop next
step** and nothing on the deck said why. This replaces blank keys for untrusted hooks.
While a chat works and its app's controls are on, **Queue** and **Stop** are grey, do
nothing and give the reason on their second line:

| Grey key says   | What DeckShep knows |
| --------------- | ------------------- |
| Restart ChatGPT | ChatGPT was started before its controls were turned on for the first time, and it reads hooks only when it starts. Claude reads them while it is open. |
| No signal yet   | This chat's control hooks have not been heard since the plugin started. They may not be trusted, or the next message or tool brings the keys. |
| Not connected   | DeckShep could not open the socket that the hooks use. It tries again at every reading. |

- A reason is for display only. It never enables a control or stands in for a check.
- The control setup record keeps the time of the first installation. After controls are
  turned off and on, ChatGPT may still have the hooks, so the key says **No signal yet**.
  So does a setup from before this change. An older DeckShep cannot read the new record
  and treats controls as off.
- DeckShep cannot see whether Codex trusts a hook, so no key claims that it does not.
- The keys stay blank where the user turned controls off, where an app has no such
  control, and in every state other than **Working**.

### The microphone key

The owner asked for it on 2026-12-23. It is built, but the built key has not been tried
on a deck yet. It was
[tried](../validation/2026-12-23-mac-microphone-trial.md) on a physical deck the same
day, in both apps, with a separate test plugin. The trial changed three things in the
first plan: one key does both gestures, the permission goes to a helper app, and the
key has more states.

**One key, two gestures**, as the owner suggested, with no setting to choose:

- **Hold to talk**: holding the key for 450 ms or longer listens until it is released.
- **Tap to start, tap to stop**: a shorter press starts listening and the next one stops.

Both start listening on key-down, so neither waits for the other. In both, DeckShep
sends the shortcut once to start and once to stop. The trial held Claude's shortcut down
for a hold instead. That only works while Claude's **Hold to record** is on, which
DeckShep cannot read, and a crash could have left the key down.

- **The app does the listening.** DeckShep only presses the app's own dictation
  shortcut. It never records sound or sees the text. It asks macOS only whether the app
  is using a microphone.
- **Nothing is sent.** The text waits in the message box for the user to read, edit and
  send.
- **The shortcut goes to that app alone**, never to whatever is in front. It is sent to
  start only while that app is in front.
- **It is grey while anything blocks it**, with a crossed-out microphone so that colour
  is not the only sign. It never disappears from a state that has it, except while row
  one lists groups. Pressing the grey key starts nothing and says what is missing.
- **It needs a macOS permission**, because macOS requires one to press a key for the
  user. The key is off until the user turns it on, and the rest of row three works
  without it.
- **It shows starting, listening, finishing and each problem**, with its own shape as
  well as colour. Listening means that the microphone is on, not only that a key was
  sent. Finishing ends when the microphone is off. DeckShep cannot see when the app has
  finished writing the text.
- **It always lets go.** Switching chats, leaving the app, a lost deck, a plugin restart
  or a two minute limit stops listening in both gestures. The program that sends the keys
  keeps these rules itself, so they still hold when the plugin is gone.
- **It needs the app in front, with the chat that has the dot.** ChatGPT does not always
  say which chat it shows, so there only the app is checked then. The key does not open the
  chat itself. Press the chat first.
- **Stopping is never refused**, so the key stays in column 3 while an app listens, even
  over **Option 3** and while row one lists groups. Starting needs every check to pass,
  but the press or release that stops always works. The one exception is a microphone
  that is already off: the shortcut is a toggle there, and sending it would start
  listening again.

| What blocks it                                       | Grey key says  |
| ---------------------------------------------------- | -------------- |
| It is not turned on, or macOS has not allowed it     | Allow access   |
| The app has no dictation shortcut that DeckShep knows | Set shortcut   |
| The app is not open                                  | App not open   |
| The chat with the dot is not in front                | Chat not ready |
| The app already uses the microphone                  | Mic in use     |
| DeckShep cannot tell                                 | Unavailable    |

| What went wrong                                         | Key says      |
| ------------------------------------------------------- | ------------- |
| The shortcut was sent and the microphone stayed off     | Did not start |
| The microphone stays on after DeckShep has sent the stop | Stop in app   |

**The permission belongs to a small DeckShep helper app**, not to Stream Deck. In macOS
27.3 it is called **System & App Protection Override**. A helper that Stream Deck starts
directly counts as Stream Deck there, so allowing it would allow every plugin. A helper
app that macOS opens counts as itself. The user adds it with **+** and limits it to
Claude and ChatGPT under **Choose Apps**. macOS shows no prompt of its own.

**Setup instructions ship with the key**, as the owner asked:

- **In the Stream Deck app**, the key's settings list the steps for each app in order,
  with a mark on the ones that are done. They name the exact macOS setting and app
  setting, and offer buttons that open the macOS one and show the helper app in Finder.
  The marks update by themselves. DeckShep changes neither setting itself.
- **In the README**, a short section has the same steps, says what the permission allows
  and how to take it back, and explains each message on the grey key.
- Pressing the grey key points to these settings when something has to be set up. The steps are written from the trial,
  so they match what the apps and macOS really show.

It keeps column 3 and is blank while a chat asks for approval or an answer, because
options use that column.

The trial had to show three things for each app:

| Before it is built                                                                              | Claude  | ChatGPT |
| ----------------------------------------------------------------------------------------------- | ------- | ------- |
| Listening starts and stops when it should, and the text lands in the message box without being sent | Passed  | Passed  |
| macOS gives the permission to the helper, and DeckShep can tell when it is missing              | Passed  | Passed  |
| DeckShep can tell which shortcut is set                                                         | In code | In code |

The trial used each app's default shortcut, Command+D in Claude and Command+Shift+D in
ChatGPT. Both can be changed in the app. Each app keeps its choice in a plain settings
file, found by reading the app's code: `claude_desktop_config.json` and
`keybindings.json` in the Codex home. DeckShep reads that one value before each start. It
presses only a letter, digit or function key with Command or Control, so never Return. A
file that cannot be read means **Unavailable**, not the default. A changed shortcut has
not been tried yet.

**The app's own Dictate button was tried first** and is not used. The owner chose the
Dictate key of Elgato's ChatGPT plugin as the model, and that key looks for this button.
In the trial Claude's button was not found, and ChatGPT's ignored the press. The shortcut
worked every time and does not read the app's window. DeckShep keeps the behaviour of
that key, not its route or its code.

A control that fails in one app stays grey there, unless the owner decides otherwise.

### Safety rules

1. **Read before approving.** Approve, Deny and options appear only while the app
   shows the request, its chat has the dot and the app is in front. The app must
   show the full request itself, because a key has 15 characters.
2. **A person must be the reviewer.** Codex runs `PermissionRequest`
   for requests it reviews automatically too. DeckShep holds no Codex request at all.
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
  save status while Stream Deck is closed. Omarchy status hooks stay on Node.

### Linux sender boundary for Omarchy Claude answers

Owner-approved on 2026-12-26: Omarchy may use a small Linux-specific native
credential-checking boundary for a Claude `PermissionRequest` answer candidate.
This is a narrow exception to the Node-only Omarchy hook decision above. It does
not replace or alter Omarchy's Node status hooks, the Mac Swift hook, or their
delivery paths. The helper has no broad privileges and adds no external runtime
dependency.

The Linux boundary must bind kernel `SO_PEERCRED` from the accepted socket to
the connected hook process, then verify the same-user identity, exact packaged
helper executable, Claude parent process and start time, and the matching
session against current process and window evidence. Claimed PIDs or event
fields alone are never sender proof. Ambiguity, replacement, malformed input,
or loss of foreground Foot identity releases the request without an answer.
The candidate still uses the existing single-use guarded `deliver()` route and
never retries an uncertain answer.

This exception authorizes preparatory code and fixture checks only. Omarchy
Approve and Deny keys remain hidden and disabled until the control independently
passes the native request-display, sender, focus, exact-request and one-answer
proof required by [ADR 0003](0003-capability-gated-controls.md). Existing
provider consent remains unchanged; enabling observational hooks does not
enable answer controls.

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

Before anything was built, each control was judged on its own in both apps, in a browser. The [trial record](../validation/2026-12-23-mac-row-three-trial.md) has the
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

### Approvals and questions in Codex

Codex failed the reading rule for both, because ChatGPT hides them while a hook waits.
**Approve**, **Deny**, **Deny and stop** and the options are therefore for Claude only,
and those positions are blank for Codex. The user answers in ChatGPT. The owner decided
this for questions on 2026-12-23, after a trial that showed the question outside
ChatGPT. The [plan](../plans/MAC-CONTROLS-PLAN.md#chatgpt-questions-stay-in-chatgpt) has
the details. Leaving both apps blank was the alternative.

### As built

- `src/mac/controls.ts` decides which request a key belongs to and keeps the table of
  proven controls for each app. A press goes through `deliver()` with a permit that
  names the chat, the action and the one request or turn on the key.
- **Queue** and **Stop next step** appear only in a chat whose own control hooks have
  been heard since the plugin started. Until then they are grey and
  [say why](#why-a-working-chat-has-no-stop-key).
- The stored status is corrected in memory after an answer. Only the end of a stopped
  Claude turn is also written to the status record.
- A chat's subagents are left alone: their events are refused, so **Stop next step**
  takes effect when the subagent returns.
- The hook entry for Claude's `PermissionRequest` has a 610 second limit, longer than
  every hold. A desktop chat is held for 30 seconds, and Claude in Rex for 10 minutes
  ([ADR 0012](0012-mac-profile-for-every-agent.md#claude-the-hook)).

- `native/mac-dictation.swift` is the helper app. It checks that its commands come from
  the plugin beside it, started by Stream Deck, as the hook does. The plugin checks the
  helper by its process and pinned hash. A start goes through `deliver()` with its own
  permit. A stop needs none, because the helper only stops what it started.
- The helper and the hook accept only Node, signed by its publisher, that Stream Deck
  started with this plugin's script. The plugin ignores the signal that would open Node's
  debugger. Two ways in remain: another Stream Deck plugin could start that Node with our
  script and load its own code through the environment, and a program of the user could
  change the plugin's files. It would get the dictation shortcuts and no text. Such a
  program already runs as the user.
- The helper app is signed with the hardened runtime in every build, so that no other
  program can load code into it and use its permission.
- A stop is sent once. Only the user's own press sends another, because the shortcut is a
  toggle. When macOS does not say whether the microphone is on, nothing is sent.

### What the keys had to meet

- **Queue:** the chat stays on **Working** until the reply to the queued message is
  finished, in both apps.
- **Stop next step:** DeckShep marks the Claude turn finished itself, because no
  turn-end event follows.
- **Deny:** position 2 stays blank for a moment afterwards, so that a second press
  cannot become **Queue**.
- **Codex requests** are not held at all. A hold only delays the app's own prompt.
- **Claude requests** are held for 30 seconds. A longer hold needs its own test.
- **The Swift hook** has a sender check, tested against a program that only pretends to
  be the hook. Run on its own, it took 3 ms with Stream Deck closed and 32 ms with it
  open. It has not been timed inside the apps.
- **Each key** is tried on a physical Stream Deck. All passed.

## Consequences

- The Mac profile can send input to an agent for the first time. The README,
  privacy, uninstall and setup docs must say so before release.
- With the shared layout, a limit in one app leaves a blank position there.
- Row three has fewer keys than in Rex and is blank for an idle chat.
- While controls are on for an app, each of its tool calls starts one more short
  process.
- The plugin has one more Swift program to build and sign for both processor types.
- A queued message continues a turn that status hooks just reported as **Done**, so
  status must return to **Working** without a new prompt event.
- The microphone key adds a helper app to build, sign and explain. A build with a different
  signature may need the permission again.
- New settings follow the existing downgrade rule: an older DeckShep starts from
  defaults with consent off.
- Rex agents use this layout when they join the profile, and Herdr App agents have no row
  three. [ADR 0012](0012-mac-profile-for-every-agent.md) replaced the first plan, in which
  both kept their own controls.

Reconsider Steer, Model, Effort, Permissions and Codex questions if a provider
documents a route, or if the owner decides to accept Accessibility permission.
