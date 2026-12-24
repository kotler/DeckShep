# 0014 — Google Antigravity as a third agent in the Mac profile

Status: proposed, 2026-12-24. Nothing here is built. The evidence is Google's public
documentation and changelog, read on 2026-12-24 (App 2.43.0, CLI 1.6.4). No Antigravity
hook, link or record has been tried on a Mac yet.

## Context

Google Antigravity runs the same agent in several places. Two of them are on the Mac
beside the agents that DeckShep already shows:

- **The desktop app**, which holds many conversations in one window, like Claude and
  ChatGPT.
- **The command line, `agy`**, which runs in a terminal such as Rex or Herdr App.

Three facts shape this decision:

1. **No link opens an existing conversation in the app.** `antigravity://` links can start
   a new one. Users [asked for the missing link](https://discuss.ai.google.dev/t/feature-request-support-antigravity-conversation-conversationid-deep-link-to-focus-an-existing-conversation/212435)
   on 2026-12-11, and the thread has no answer from Google.
2. **No hook says that a permission request is waiting.** The
   [native hooks](https://antigravity.google/docs/hooks/) are `SessionStart`,
   `PreToolUse`, `PostToolUse`, `PreInvocation`, `PostInvocation` and `Stop`.
3. **`agy` reports its own status to the terminal.** Since
   [1.4.0](https://github.com/google-antigravity/antigravity-cli/blob/main/CHANGELOG.md)
   it sends working, blocked, done and failed over OSC 7501. In Rex, DeckShep already reads
   that signal for Codex and Claude.

## Decision

Antigravity becomes a third provider, beside Codex and Claude, **in the Mac profile only**.
It arrives in two steps, and each ships only after its own trial.

### Step 1: `agy` in Rex and Herdr App

One key per agent. The terminal app focuses the pane and reports the status, as it does
for Codex and Claude, so the key opens the exact agent
([ADR 0001](0001-terminal-backend-agent-provider-split.md)). In Rex, DeckShep recognises
`agy` by its process. In Herdr App it uses the agent name that Herdr reports. DeckShep
installs no Antigravity hook for this. It comes first because it depends on no missing
link or hook.

### Step 2: the desktop app, as one app key

The app gets the single **app key** that [ADR 0009](0009-mac-profile.md) uses when chats
cannot be listed or opened. A press brings Antigravity forward. With the user's consent,
hooks add the most urgent status among its conversations.

It gets **no key per conversation** until DeckShep can open that exact conversation. A key
that names one conversation and opens another breaks the promise of every other key. The
conversation list is a second gap: Google does not document how the app stores it.

| Status on the app key | Signal | Evidence |
| --- | --- | --- |
| Working | `PreInvocation` | Documented event, untried |
| Asking | `PreToolUse` for `ask_question`, until its `PostToolUse` | Documented tool and events, untried |
| Done | `Stop` with `fullyIdle` true | Documented fields, untried |
| Idle | `Stop` with the reason `USER_CANCELED` | A guess from the documented value |
| Error | `Stop` with the reason `ERROR` | A guess from the documented value |
| Approve | None | A tool that waits for permission looks like one that is running |

So the app key can say **Working** while Antigravity waits for permission, and
**Attention** misses that request. The settings must say so next to the status switch.

### Row three stays blank

Neither step adds a control. [ADR 0003](0003-capability-gated-controls.md) asks for native
evidence first, and an app key has no chat for [ADR 0010](0010-mac-row-three-controls.md)'s
keys to act on. This is where each control stands for later:

| Control | Desktop app | `agy` in Rex |
| --- | --- | --- |
| Approve, Deny, Deny and stop | No route. `PreToolUse` can allow or deny, but it appears to answer before the request is on screen, so nobody could read it first | Needs the trial in [ADR 0012](0012-mac-profile-for-every-agent.md) |
| Option 1–4 | No documented way to return an answer | The same trial |
| Queue | Candidate. `Stop` can continue the turn, but the text arrives as a system message. `PostInvocation` can add a user message | Candidate. `agy` queues a message typed while it works, by default |
| Stop next step, Interrupt | Candidate. `PreInvocation` can end the turn before the next model call | Candidate. Esc interrupts |
| Microphone | Candidate. The shortcut is Control+M, which many programs treat as Return, so a trial must show that it never sends the message | Not planned |
| Steer | `PreInvocation` can add a user message. ADR 0010 left Steer out until a provider documents a route, so the owner may want to look again. It would still be blank for Claude and Codex | Not planned |
| Model, Effort, Permissions, Mode | No route in the hooks | Not planned |

### Consent and safety

- **One new switch, Show Antigravity, off for everyone.** It covers the app key and `agy`
  agents. Without it, an update would add keys that the user did not choose. Turning it on
  for new users would change [ADR 0013](0013-recommended-mac-settings.md), so the owner
  decides that after the trial.
- **Status has its own switch**, with a preview and undo, as for Claude and Codex.
- **DeckShep edits only its own named entry** in `~/.gemini/config/hooks.json`. The app,
  `agy` and Antigravity's editor all read that file, so one entry hears all three. The hook
  has to recognise the desktop app and ignore the others. The payload does not name the
  program. Its `transcriptPath` differs, which is a clue and not proof, so the hook also
  checks which process started it.
- **A status hook never decides anything.** It returns no `auto_approve`, `deny`, changed
  arguments or added text. Before CLI 1.5.30 a reply without a decision blocked the tool,
  so setup refuses older versions. The matching app version is not known.
- **It keeps no text.** Every hook receives the user's last message and the transcript's
  path. DeckShep drops both, and never stores or logs them.
- **The app's publisher is checked** before a press, as for Claude and ChatGPT.
- Presses use the existing guarded delivery
  ([ADR 0002](0002-guard-pipeline-and-single-deliver.md)), and payloads pass strict schemas
  ([ADR 0006](0006-external-boundary-validation.md)).

### Left out

Antigravity's own editor and its extensions for other editors, the mobile app, the web
version, remote agents and `agy` in other terminals. The Rex and Herdr App profiles and
Omarchy do not change.

## Trial

The owner runs this on a Mac with test conversations. It needs the current live-test
authorization that `AGENTS.md` requires.

| Question | If it fails |
| --- | --- |
| Which process does Rex show for `agy`, and which name does Herdr App report? Herdr's [documentation](https://herdr.dev/docs/agents/) uses `antigravity-cli` | No key in that terminal app |
| Does Rex show working, blocked, done and failed for `agy`, and clear each one? | Rex keys open the agent without a status |
| Does a press reach the exact pane, with two `agy` agents in one folder? | Step 1 does not ship there |
| Do the app's hooks fire for a prompt, a question, a finished reply, a cancel and an error? | That status is left out |
| Does the hook tell the desktop app from `agy` and the editor every time? | No status on the app key |
| Do subagents or background tasks cause a false **Done**? | **Done** is left out |
| How much time does the hook add to each step? | A Swift hook, as in ADR 0010 |
| Can the app's conversation list and the one on screen be read? | The app key stays, which is the plan anyway |

## Alternatives rejected

- **Wait until Google adds the link.** `agy` agents do not need it, and the app key is
  useful without it.
- **A key per conversation that only raises the app.** It would name one conversation and
  often show another.
- **Antigravity's private local server.** At least
  [one other project](https://github.com/T0mSIlver/starbridge/pull/995) answers approvals
  through it. It is undocumented, like the ChatGPT socket that ADR 0010 rejected.
- **Pressing the app's shortcuts.** Option+Return accepts a waiting step and Option+Up or
  Down changes conversation. This needs Accessibility permission and acts on whatever is on
  screen, which ADRs 0009 and 0010 rejected.
- **Remote Control or the local web page.** Both open a different window from the one the
  user works in, and Remote Control opens the Mac to other devices.
- **A separate Antigravity profile.** The Mac profile is meant to hold every agent.

## Consequences

- Antigravity shows less than Claude and ChatGPT: one key for the whole app, no
  **Approve** and no row three.
- The code assumes two providers. In `src/app/mac-rex.ts` and `src/app/mac-herdr.ts` any
  agent that is not Codex becomes Claude. Earlier checks keep other agents out today. Both
  places must name each provider before a third is let in.
- Existing hook records and Omarchy's schemas must keep refusing the new provider where it
  is not supported.
- The Antigravity logo needs the same provider-mark permission that is
  [still pending](../../TRADEMARKS.md) for the others.
- New settings follow the existing downgrade rule: an older DeckShep starts from defaults
  with consent off.

Reconsider keys per conversation when Google documents a link to an existing conversation,
and **Approve** when a hook reports a waiting permission request, which users have also
[asked for](https://github.com/google-antigravity/antigravity-cli/issues/2464).
