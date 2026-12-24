# Row three trial, 2026-12-23

The owner tried the keys proposed in
[ADR 0010](../adr/0010-mac-row-three-controls.md) with the
trial script that is not kept in the repository, on macOS 27.3 with
signed-in Claude 19.56994.1 and ChatGPT 26.1218.51550. The keys ran on the live deck
in a browser, before any of them were in the plugin. The keys that were then built are
under [Physical deck](#physical-deck).

The owner reported what the apps and keys showed. The trial recorded control
names, outcomes and times. Most results come from a single run.

## Results

| Key                | Claude                                                                    | ChatGPT                                                          |
| ------------------ | ------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| **Approve**        | Passed                                                                    | Failed: the request is hidden while the hook waits               |
| **Deny**           | Passed                                                                    | Failed, for the same reason                                      |
| **Deny and stop**  | Passed                                                                    | Not tried. The request is hidden here too.                       |
| **Option 1–4**     | Passed with option 2 of 3                                                 | Failed: the question is hidden while the hook waits              |
| **Queue**          | Message arrived once. Failed on status: the chat said **Done** too early. | Message arrived once. The chat's status was not watched.         |
| **Stop next step** | Passed. The chat then stayed on **Working**.                              | Passed                                                           |
| Automatic review   | Does not apply                                                            | Row three passed. Row one falsely said **Approve**, since fixed. |

## Findings

- **ChatGPT shows a request only after the hook answers.** An approval stayed
  hidden for 2 seconds in one run and for the full 30 seconds in another. A
  question stayed hidden until the owner handed it back after 1.6 seconds. Each
  appeared in the app once the hook let go, so a longer hold would not help.
- **Holding a ChatGPT request delays it.** An approval that nobody presses reaches
  the user 30 seconds late.
- **Claude shows its prompt while the hook waits.** The prompt stayed readable for
  30 seconds and still worked afterwards. Answering in Claude first cancelled the
  request on the deck. Longer holds were not tried.
- **Nobody pressing is harmless.** Both apps asked as usual after the timeout.
- **Queue shows Done too early.** Status hooks report **Done** at the same event
  that sends the queued message. In Claude the key said **Done** before the reply
  to that message was visible. Claude also shows "Hook re-prompted Claude".
- **Stopping Claude leaves the chat on Working.** The tool was refused and Claude
  went idle, but no turn-end event was recorded and row one still said **Working**
  more than 10 seconds later. ChatGPT ended its turn normally.
- **Deny and Queue share position 2.** After **Deny**, the key became **Queue**
  while Claude wrote its reply. A late second press could queue a message.
- **ChatGPT reviews some requests itself and still runs the hook.** The session
  record named the reviewer, so the trial did not hold that request. The plugin did
  not check, and said **Approve**.
  [PR 57](https://github.com/kotler/DeckShep/pull/57) fixes that status.
- **ChatGPT questions carry a title and plain-text options.** The trial first
  expected another format and left two questions to the app. Those two attempts do
  not count.

## Speed with the deck closed

|                                  | Median per event | Slowest      |
| -------------------------------- | ---------------- | ------------ |
| Claude hook                      | 55 ms            | 57 ms        |
| ChatGPT hook                     | 55 ms            | 56 ms        |
| Starting Node with nothing to do | 53 ms            | Not recorded |

Almost all of the time is Node starting. The trial ran two hooks for each tool
call, one before and one after. Nobody judged whether that is noticeable in use.

Other ways to run a hook were timed afterwards on the same Mac, with Node 26.13.1
and 20 runs each. The first four only started and read an event.

|                                | Median               |
| ------------------------------ | -------------------- |
| C                              | 1 ms                 |
| Swift, also parsing the event  | 3 ms                 |
| Shell script                   | 5 ms                 |
| Python, also parsing the event | 45 ms                |
| Node with nothing to do        | 56 ms                |
| DeckShep's status hooks        | At least 75 to 78 ms |

The status hooks ran from a temporary copy that was not set up, so they stopped
early. Installed hooks use Stream Deck's own Node 20, which was not timed.

## Not covered

- **Approve**, **Deny**, **Deny and stop** or an option pressed for ChatGPT.
- Several requests at once, plan approvals, and questions with other shapes.
- Holds longer than 30 seconds in Claude.
- **Focus unknown** appeared briefly once in the browser deck. Its chat had opened,
  but Claude was not seen in front within 3 seconds. The cause is unknown. The
  live deck now logs which app was in front.

## Afterwards

The trial hooks were turned off the same day. Both hook files were restored byte
for byte.

## Physical deck

Later that day, the owner tried the finished keys on an MK.2 with the plugin built from
this change and its Swift hook. Each result is from one run.

| Key                       | Claude                                         | ChatGPT                                           |
| ------------------------- | ---------------------------------------------- | ------------------------------------------------- |
| **Approve**               | Passed: the command ran                        | Blank. Answer in the app.                         |
| **Deny**                  | Passed: the command did not run                | Blank. Answer in the app.                         |
| **Deny and stop**         | Passed: Claude stopped and tried nothing else | Blank. Answer in the app.                         |
| **Option 1–4**            | Passed                                         | Blank. **Asking** cleared after the app's answer. |
| **Queue**                 | Passed                                         | Passed                                            |
| **Stop next step**        | Passed                                         | Passed                                            |

**Deny and stop** was tried last, in a separate run. The request closed, neither the
command nor the fallback in the same message ran, and the chat went back to **Ready**.

Claude's **Allow controls** was turned on by itself. ChatGPT's came on with **Show
status**. Turning controls off removed only their own hooks from both files. A Codex CLI
chat that was already open kept listing them in `/hooks`.
