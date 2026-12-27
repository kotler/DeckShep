# 0012 — One Mac profile for Rex, Herdr App and desktop chats

Status: the row three layout is accepted, 2026-12-24. Grouping by app and
opt-in Rex and Herdr App navigation are built in Mac rows one and two.
The dot follows Rex after signature verification. Rex row three is built for
Working. Herdr row three stays blank. In Rex, **Approve** and **Deny and stop** for Codex
passed a [live trial](../validation/2026-12-25-rex-answer-keys-trial.md) and are on. Codex's
other answer keys are built but switched off in the code. The owner chose Claude's hook
for its answers on 2026-12-26, and they passed
[their own trial](../validation/2026-12-26-rex-claude-hook-trial.md). The Rex profile answers
Claude the same way since 2026-12-26. The microphone key and the
physical deck trial are pending. This replaces "Rex and Herdr
App agents keep their own controls when they join this profile" in
[ADR 0010](0010-mac-row-three-controls.md). The rest of 0009 and 0010 stands.
Showing agents and opening Herdr agents start on for new users since
[ADR 0013](0013-recommended-mac-settings.md).

## Decision

Rex and Herdr App agents join the Mac profile that [ADR 0009](0009-mac-profile.md)
started. Rows one and two treat every agent alike. **Rex agents use the Mac profile's
row three**, as the owner decided on 2026-12-24, so that a key does not change meaning
when the dot moves to another app. Row three is blank while row one lists apps, sessions
or spaces, because the dot is then on a group (ADR 0010).

Herdr App agents stay navigation only, under ADRs
[0004](0004-herdr-app-backend.md), [0007](0007-herdr-app-0.1.14-source-review.md) and
[0008](0008-herdr-app-navigation-release.md). Row three is blank for them.

The Rex and Herdr App profiles keep shipping until the Mac profile has passed a
trial on a physical deck. The owner then decides whether they stay. The Herdr App
profile stays unchanged. The Rex profile lost **Model**, **Effort** and
**Permissions** on 2026-12-25, when the owner decided that it follows the Mac profile
here ([below](#keys-that-left-the-rex-profile)). Its Claude answer keys changed on
2026-12-26 ([below](#claudes-answer-keys-in-the-rex-profile)).

### Row three for a Rex agent

| State              | Column 1 | Column 2 | Column 3   | Column 4 | Column 5      |
| ------------------ | -------- | -------- | ---------- | -------- | ------------- |
| Ready, Done, Error |          |          | Microphone |          |               |
| Working            |          | Queue    | Microphone |          | Interrupt     |
| Approve            | Approve  | Deny     |            |          | Deny and stop |
| Asking             | Option 1 | Option 2 | Option 3   | Option 4 |               |

The owner asked on 2026-12-24 for the same keys in the same positions as the desktop
chats. This replaces the first version of this table, which also had **Model**,
**Effort**, **Permissions** with a hold for **Mode**, **Steer** and **Stop terminals**.

- The settings are rarely changed, and no desktop chat has them on the deck. Three of
  the six keys stay in the Rex profile: **Steer**, **Stop terminals** and Codex's
  **Mode**. If that profile stops shipping, they leave the deck, so that decision has
  to cover them.
- The microphone key is ADR 0010's. It is built for desktop chats only, and its trial has to cover Rex
  before it appears for a Rex agent.
- **Interrupt** has the position of **Stop next step** but keeps its own name, because it
  stops a Rex agent at once instead of before the next step.
- **Queue** sends the text typed in Rex. In a desktop chat it sends the saved message.
  The key's second line says which.

### Keys that left the Rex profile

The first version of this decision kept Model, Effort and Permissions in the Rex
profile. The owner removed them on 2026-12-25, for Codex and for Claude:

- They depended on the wording of each provider's own menus. Claude 2.1.326 and
  2.1.327 changed that wording, and Model and Effort stopped working.
- No other route exists. Neither Rex nor Claude's hooks can change a running agent's
  model, effort or permission mode.

Their places stay blank, so no other key moves. A key that was saved as one of them
stays blank too. In Claude that includes a key saved as Mode, because Claude's modes
are its permission modes. DeckShep therefore no longer reads the screen of an idle
Claude in Rex.

The experimental Herdr TUI build keeps its own Model, Effort and Permissions keys.

### Claude's answer keys in the Rex profile

Until 2026-12-26, a waiting Claude had **Up**, **Down**, **Confirm** and **Esc** in the Rex
profile. DeckShep read Claude's menu to know when they were safe, so an update of Claude
that reworded a menu turned them off. The owner chose to move them to Claude's hook. The
row is now the one that the Mac profile has for **Approve** and **Asking**, with the same
code, checks and [limits](#claude-the-hook).

- DeckShep no longer reads the menu of a waiting Claude in Rex, and types nothing for it. A
  key that was saved as one of the old actions stays blank while Claude is selected.
- **What was lost:** the old keys could also answer file edits, MCP tools, plans and
  questions with several answers. Those are answered in Rex now, and the first key says so.
- The keys need **Enable Claude native controls** and visible-pane checks, as before, and
  now the hook instead of the metadata hooks. **Claude answers** in the settings of a Rex
  key installs it. It is the same hook as Claude's controls in the Mac profile.
- The two profiles have their own consent. A request is held only while a profile allows it,
  and withdrawing one profile's consent lets go only of what the other may not answer.
- As with the other keys of this profile, Rex need not be the app in front. The Claude has to be in
  Rex's visible pane, which DeckShep checks again right before the answer.
- An answer consumes one permit of the Rex profile (ADR 0002).

Codex keeps **Up**, **Down**, **Confirm** and **Esc** here. So does Claude in the
experimental Herdr TUI build, which has no such hook.

### What a Rex answer key has to prove

**Approve**, **Deny**, **Deny and stop** and the options are new in Rex. Today DeckShep
sends one arrow, Enter or Esc after checking that the request has not changed, but it
does not know which choice is highlighted. Each key stays blank until a trial shows,
for that provider in Rex, that:

1. The full request is readable in Rex before the press.
2. The press answers that one request, once.
3. An answer in Rex first cancels the press.
4. **Approve** never adds a rule or changes the mode.

Either the provider's hook or one checked key in the terminal may carry the answer. The
trial needs the owner's authorization for live tests.

### How the answer keys work

`provenAnswers` in `src/app/mac-rex-answers.ts` lists the answers that a trial has shown
to work, for each provider: today **Approve** and **Deny and stop** for Codex, and all of
them for Claude. While a
provider has none, DeckShep does not read or keep its requests, and every other position
stays blank. Only the [browser trial](../../tests/live/README.md#try-the-answer-keys)
turns the rest on, in memory. The trial plan is in the same place, and the first run is in
the [trial record](../validation/2026-12-25-rex-answer-keys-trial.md). Claude's hook has
[its own](../validation/2026-12-26-rex-claude-hook-trial.md).

The two providers use different routes:

| Key           | Claude, through its hook     | Codex, with one key in the terminal                |
| ------------- | ---------------------------- | -------------------------------------------------- |
| Approve       | Allows this one request      | `y`                                                |
| Deny          | Refuses, and Claude goes on  | `d`, only with **No, continue without running it** |
| Deny and stop | Refuses and ends the turn    | Esc                                                |
| Option 1 to 4 | Answers with the option text | The option's digit                                 |

For both, a press is bound to the agent's process and the time it started waiting. After
an answer the row stays blank for 1.5 seconds, so that a second press cannot reach the
next request, **Queue** or **Interrupt**. The keys have a saved setting of their own
behind **Allow Rex controls**. It is off after an update, so the switch says **partly on**
until the user turns it on again.

#### Claude: the hook

The first version read Claude's request from the screen and sent one key. The owner
replaced it with the hook of [ADR 0010](0010-mac-row-three-controls.md) on 2026-12-26. It
does not depend on the wording of Claude's menus, it names the request it answers, and it
adds a plain **Deny**, which no Claude key offers.

- **It needs Claude's controls in the Mac settings**, which install the hook, as well as
  **Allow Rex controls**. Nothing new is installed. A setup from an older version keeps its
  40 second limit until controls are turned off and on again.
- **Claude in a terminal shows its own prompt while the hook waits.** An answer there
  counts at once. The hook itself is not told, so DeckShep also checks Claude's own record
  of the session: that it still waits for a permission, and since when.
- **A request is held for 10 minutes.** After that only Rex can answer it. A desktop chat
  keeps its 30 seconds.
- **The plugin finds the agent itself.** The connection proves which process sent the
  request, and the nearest Claude above it has to be the one in the Rex pane.
- **The request has to be readable in Rex.** Claude cuts a tall request without saying so.
  DeckShep compares the request with the size of the pane and leaves the row blank unless
  it surely fits. It knows the layout of Bash, Read, WebFetch and a question with one
  answer. Write and Edit also show lines of the file on disk, and the hook does not say how
  many, so they are answered in Rex. So are MCP tools, plans, previews, and questions
  with several answers.
- **One request at a time.** When two requests are open, such as from a helper agent,
  Claude shows one and queues the other, and the hook does not say which. The row is then
  blank. After a helper agent's request it stays blank until your next prompt or until
  a helper has reported back and no other request is open.

Real Claude Code 2.1.358, run outside Rex with a made-up model, showed all of this. `npm run
compat:claude` repeats it for each new release.

#### Codex: one key

Codex hides a request while a hook holds it ([ADR 0010](0010-mac-row-three-controls.md)),
so one checked key in the terminal carries the answer. Codex 0.180.0, run outside Rex with a
made-up model, showed that it answers without Enter, whatever is highlighted.

- DeckShep sends a key only when it knows the whole layout: the exact choices, the hints
  below them and nothing cut off. A request with several questions or answers, a typed
  reason, or a new layout after an update leaves the row blank.
- Only a plain command has these keys, not one that asks for more permissions. Codex shows
  the lines of a file edit above the request and can collapse them, so DeckShep cannot tell
  that all of it is readable. Edits and network access are answered in Rex.
- DeckShep reads the request again as the last step before it sends the key.
- **What remains:** the key itself does not name its request. If someone answers in Rex in
  the moment between the last reading and the key's arrival, the key goes to whatever
  Rex shows then.

### Navigation and consent

- An agent has a provider, Claude or Codex, and may have a terminal app, Rex or Herdr.
  The logo shows the provider. **Group by app** and the key's second line use the app.
- Inside an app that **Group by app** opened, the grouping key stays and offers **Group by
  session** for Rex or **Group by space** for Herdr App when there are several, as the owner
  asked on 2026-12-24. Each session or space key opens its agents. It is off at first and
  saved for each app. Only a press adds or removes the level, so a new session never
  replaces the row by itself.
- **Back** goes one level up. Inside an app it takes the place of **Next agent**, which the
  owner finds the least important key of row two. On the app list, **Next agent**
  goes to the next agent and shows all agents again, as the owner asked, so repeated
  presses keep stepping. A jump that fails keeps the groups.
- Each app is read on its own schedule, so that a slow or failed read in one cannot hold
  up or blank the others.
- The Mac settings get their own switches for Rex and Herdr, all off at first. Consent
  given in another profile is not copied.
- Every press still passes the native checks of its own backend, with its own permits
  (ADR 0002). A Mac permit does not replace them.

## Alternatives rejected

- **Rex keeps its own row three.** It would be ready sooner, but the same position would
  do different things in Rex and in a desktop chat.
- **Up, Down, Confirm and Esc for every app.** The desktop apps have no highlighted
  choice that DeckShep can move.

## Consequences

- Choices such as "Yes, and don't ask again" and questions with several answers are
  answered in Rex.
- Per-key overrides are not in the Mac profile. Rex sessions and Herdr spaces are groups
  inside their app only.
- Any other Codex request can be answered from the deck only in the Rex profile. Any other
  Claude request has to be answered in Rex.
- New Mac settings follow the existing downgrade rule: an older DeckShep starts from
  defaults with consent off.
