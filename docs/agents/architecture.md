# Architecture and key behavior

Read this reference before changing module boundaries, event handling, rendering,
key layout or backend/provider composition. Paths below are repository-relative.

Two independent axes, composed only in `src/app` (ADR 0001):

- **Terminal backends** (`src/terminals/{rex,herdr-tui,herdr-app}`, contract in
  `src/terminals/contract`) own discovery, topology, native focus, reads and
  delivery.
- **Providers** (`src/agents/{codex,claude}`, interface in `src/agents/shared`)
  own identity, state and control semantics.
- A control is available only where provider support meets _verified_ backend
  capabilities (ADR 0003). Herdr TUI has no verified composer cursor.

Layers. `npm run deps` (`.dependency-cruiser.cjs`) enforces that domain imports
nothing, guards import only domain, agents and terminals never import each
other, app or plugin, only plugin imports the Stream Deck SDK, and only plugin
imports from `src/omarchy` or `src/mac`; the other rows are conventions:

| Layer                             | Holds                                                          | May import                                                         |
| --------------------------------- | -------------------------------------------------------------- | ------------------------------------------------------------------ |
| `src/domain`                      | types, layout tables, labels, capabilities, navigation ranking | nothing                                                            |
| `src/guards`                      | press pipeline, permits, context stamps                        | domain                                                             |
| `src/platform`                    | exec, paths, process info                                      | node builtins, domain                                              |
| `src/agents/*`, `src/terminals/*` | providers and backends                                         | domain, guards, platform, schemas; never each other, app or plugin |
| `src/render`                      | `KeySpec`, frame cache, text metrics, SVG drawing              | domain, platform                                                   |
| `src/app`                         | controllers, delivery, key faces, gestures, preferences, setup | everything except plugin                                           |
| `src/plugin`                      | entry points                                                   | the only place that imports `@elgato/streamdeck`                   |

### Event and render flow

- `src/plugin/entry.mts` forwards host events (`willAppear`, `willDisappear`,
  `didReceiveSettings`, `keyDown`, `keyUp`, `sendToPlugin`) to
  `app.receive(event)` as objects, validated against the `hostEvent` schema.
  The app sends typed `HostFrame`s (`src/app/host-frame.ts`) through
  `HostPort.deliver`; string sockets remain for test fixtures.
- Presses run on one serial queue in `src/app/controller.ts`. A press acts on
  the context _presented at key-down_ (`k.presented`, `pressedAt`); it is never
  re-captured at execution time. A press that waited more than
  `QUEUE_STALE_MS` (2000) is refused with "Press again".
- `src/app/press-gesture.ts` turns key-down/key-up into `tap` or `hold`
  (`HOLD_MS` 450). A key with no hold action taps on key-down. A hold replaces
  only the action and passes the same guards. In the `herdr-app` scope the hold
  also carries its own target, captured in the key's presentation.
- Input reaches a terminal only through the guarded `deliver()` in
  `src/app/delivery.ts`, with a single-use permit and no retries (ADR 0002).
- The Rex controller schedules focused settings reads. `src/app/rex-settings-observations.ts`
  shares pending reads for the same focus and rechecks the live roster before
  publishing. A confirmed picker change retires the old read and releases its
  waiters immediately. A brief redraw can preserve a caption for the same
  process. The controller waits for the post-picker pane observation before
  repainting. Optional Codex metadata refreshes independently and cannot hold
  the completed frame or press queue. The next settings press still requires
  fresh pane evidence. Before its first verified Codex view, a torn passive
  read gets one recovery read after 50 ms, with focus and lifetime rechecked
  before and after it. A failed recovery exposes no digest and grants no input.
- `src/terminals/rex/events.ts` follows `rex events --all --json` while a Rex key, or a
  Mac key with **Show Rex agents**, is on the deck. An event only starts the ordinary
  read early. Its content is never evidence about a pane, moves no dot and permits no
  input, so press guards do not know about it. The two-second check stays: Rex sends no
  event for the app in front, the captions from providers or a lost stream. Client events
  are ignored, because DeckShep's own commands connect clients. So are titles, which
  agents animate, `session_view_changed`, which follows almost every event, and repeated
  **Working** reports. A second passes after each look, and a waiting press goes first. An
  ended stream is retried after 2 to 60 seconds. The event format was recorded
  from Rex 1.0.1 (`docs/validation/2026-12-25-rex-events.md`).
- Rendering: `render()` gathers per-key inputs, `src/app/key-face.ts` (pure)
  returns a `KeySpec` (`src/render/spec.ts`), and `src/render/frame.ts` caches
  the encoded image by spec. A tick that changes nothing builds and sends
  nothing. `src/render/signal.ts` draws every other profile. `src/render/themes.ts`
  draws the Mac profile, in one of the two themes of ADR 0011: **Quiet mark** (`quiet`,
  the default) or **Status band** (`band`), saved as `macTheme`. They ignore `pulse`.
  `workFrame` moves the dots of a working agent, and stays out of the press
  stamp. `shep` draws one pose of a visit (`src/render/shep.ts`,
  from the strips in `docs/images/shep` by `scripts/shep-art.mjs`) in front of the text, and
  stays out of the stamp too. A controller that sets `app`, `project` or `attention` must put them in the stamp.
- External data is validated at the boundary with zod schemas in `src/schemas`
  (ADR 0006).

`scripts/build.mjs` and `bundle.mjs` (Rollup) bundle the TypeScript into the
plugin folder; root JS in `com.kotl3r.deckshep.sdPlugin/` (`deckshep-claude-hook.js`,
`configure-claude.js`, `deckshep-codex-hook.js`, `configure-codex.js`, `inspector.js`,
`preferences.js`) is **generated**.

### Key map (5×3, one page, no folders)

|                             | Column 1   | Column 2 | Column 3 | Column 4     | Column 5            |
| --------------------------- | ---------- | -------- | -------- | ------------ | ------------------- |
| Row 1                       | Agent      | Agent    | Agent    | Agent        | Agent               |
| Row 2                       | Next agent | Page     | Collapse |              | Attention           |
| Row 3, ready                |            |          |          | Mode (Codex) | Interrupt           |
| Row 3, working              | Steer      | Queue    |          |              | Interrupt           |
| Row 3, background           |            |          |          |              | Stop                |
| Row 3, Codex waits          | Up         | Down     | Confirm  | Esc          | Interrupt or Toggle |
| Row 3, Claude asks          | Option 1   | Option 2 | Option 3 | Option 4     |                     |
| Row 3, Claude wants a yes   | Approve    | Deny     |          |              | Deny and stop       |

This is the Rex profile. The experimental Herdr TUI build also has Model, Effort
and Permissions (`rexProfileAction` in `src/domain/layout.ts` leaves them out of
Rex, [ADR 0012](../adr/0012-mac-profile-for-every-agent.md#keys-that-left-the-rex-profile)),
and Claude there keeps the row that Codex has here.

Row 2 keys appear only when useful: Next with two or more agents, Page with
more than one bank of five, Collapse with gaps, Attention when another agent is
waiting, errored or done. Hold Next agent for the previous agent and Page for
the previous page. In the Herdr App scope, rows 1–2 use the App's local agent
roster and stable slots. The dot follows the App report. Attention rechecks the
displayed target and reason before selection or a consented focus request.
App provider overrides stay inactive and the third row defaults to blank.
App selection changes reveal its bank once; identical polls preserve later Page
browsing. Production verifies Herdr’s publisher, live peer, helper and command
contract without a marketing-version pin. It grants no provider capability.

`src/domain/app-roster.ts` owns App slots, deck selection and bank browsing.
The controller uses one frozen roster view for key faces and press capture.

`src/app/herdr-approval.ts` matches a separate read-only Core listing to one
App observation. With `herdrApprovalLabels`, which the packaged plugin leaves
out, both profiles apply **Approve** only to the rendered word, outside the
roster and press stamp (ADR 0008). Each source discards its matches when its
observation changes.

For ADR 0008 a repeat of the same source stamp and complete App snapshot
is the same logical observation. A fresh object alone does not change what
Herdr reports. Compare the endpoint, peer, selection and every pane in order,
including addresses, providers, states and names. A change removes the word
before the next image. Even an identical poll supersedes pending results.

Only a completed, matching Core listing on a still-open connection supplies
**Approve**. It expires one second from the start of that Core read, using
the existing read budget. A repeat App poll can show the word while Core
refreshes but cannot extend its life. A failed read, mismatch, disconnect,
expiry, press preflight or source retirement drops the evidence. The read
timer is cancelled on completion so it cannot later close a healthy socket.

An acknowledged focus request reconciles the preflight App observation and the
deck choice together. Suspension keeps slot order for recovery, while source
retirement resets the roster. The controller rechecks Next and Attention
ranking against the captured slots using a fresh App observation.

`src/app/herdr-app-source.ts` owns the verified port and independent App reader,
shared polls and retirement. Presses capture its source identity as well as the
endpoint generation. Retirement releases poll waiters immediately and rejects
late completions. A press waits within its original deadline before requesting
a fresh read. The controller applies source outcomes to the roster and retains
the press guards and explicit guarded focus delivery. An initial connection
probe can await an independent fallback before its first observation. Replacing
an established source releases its callers before the fallback observation.

With the opt-in `groupBySession` Rex preference, row 1 pages through
`rowSlots()` (`src/domain/session-groups.ts`): one `session:N` key per Rex
session, or the open session's `agent:N` keys. `mapping` derives `session:N`
from the agent keys, so it is never a saved override. Row 2, column 4 is
`sessions` (Back) while a session is open and otherwise `groupSessions`, which
saves the preference. It shows when grouping is on or Rex has agents in more than
one session. It refuses before the host's settings load, so it cannot overwrite
them with defaults, and ignores a tap within 350 ms of a view change. All are
local and send nothing to Rex. Presses capture the open session and the session shown at key-down, and
view and Page presses refuse after the view changed. A native selection change
moves an open session but never closes the list; Attention and Next open the
agent's session. With the preference off, only the `groupSessions` key differs
from the flat layout.

The Omarchy preview uses a shared controller (`src/app/window-controller.ts`) and
roster (`src/domain/window-roster.ts`). Keep its row 2 and faces matched to Rex. Its
`groupByApp` setting groups row 1 by provider: `app:<provider>` keys, `apps`
(Back) and `groupApps`. An agent in a terminal app sets `terminal`, and is then
grouped and named by that app instead of its provider (ADR 0012). A port with
`groupInside` (Mac) shows `apps` (Back) on the Next key inside an app. Next on the app
list turns `groupByApp` off once its jump succeeds. Inside an app, the Group key offers
`nest` or `flatten`: an agent's `place` (a Rex session or Herdr space) then gets a
`place:<id>` key. `WindowRoster.nested` changes only with a press, and `nestedApps`
carries the saved choice. Row 3 is blank while `WindowRoster.listing` is true, except for
a microphone key that can stop (ADR 0010). A port with `sorts` (Mac) shows
`sort:<order>` on the Collapse key while there are no gaps. `WindowRoster.sort` reorders
the slots once, and its order is part of the press stamp (ADR 0011). All are local.
In a theme, `Key.receipt` marks a press (ADR 0011). It adds `KeySpec.press` to the face that
is already on the key, so it cannot change a target, a stamp or the arming time. A face with
another `subject` drops it: another meaning, a newer state or the dot. The app in front is
not part of the subject, because it can change before the agent itself shows. Signal keeps `busyFrame`.
With `macShep` on, `src/domain/shep-visits.ts` decides when Shep may visit a working agent's
key, and `WindowController` keeps the one visit. `around()` lists what a visit must not
outlast. Any change to it ends the visit before the next image, without an exit or a replay.
`src/domain/motion-cues.ts` tells which wait, error or reply is new since the last reading.
`WindowController` moves one key for it (`KeySpec.cue`, posed by `src/render/cues.ts`) as long
as that key stands for the agent in the same state. Like `press` and `shep`, it stays out of the stamp.
A port with `localLayout` (Mac) runs presses without a target on the published slots, without a read.
Only `tile`, `next`, `previous` and `attention` may focus a window, which the guard
pipeline enforces. The
controller reaches the desktop only through its `WindowPort`, implemented by
`src/omarchy/discovery.ts`. Another platform supplies its own port and scope, and
`windowScopes` in `src/guards/pipeline.ts` must list that scope before its keys
can focus anything.

`src/mac` is the Mac profile's port (ADR 0009). `src/plugin/dependencies.ts`
passes `macDesktop()` to the application, which reads nothing until a Mac key
appears, and `src/app/mac-controller.ts` connects its
keys and panel. Its presses skip the shared queue. `system.ts` finds the running, signed desktop apps and opens links.
`src/agents/claude/desktop-chats.ts` and `src/agents/codex/desktop-chats.ts` read only the fields named in
`src/schemas/desktop-chats.ts`, also for Omarchy (`desktopChats`), and only with that app's setting on (`macShowClaudeChats`, `macShowCodexChats`). Codex's
`title` column repeats the first prompt, so never read it. `source.ts` turns both
into keys. Claude's last reported chat may be covered by another view, so a press
always opens the link (`reopens`). ChatGPT's settings
file holds private text. By default, query only the view on screen. Mac adds
the bounded projection in `src/agents/codex/work-chats.ts` only when both
`macShowCodexChats` and `macShowWorkChats` are on. Work keys have a separate
surface with a focus-only permit ([ADR 0015](../adr/0015-chatgpt-work-mode.md)).
When that cannot be read, `shown` is undefined and Codex jumps count as requested
once the app is in front (`unconfirmed`). The dot then marks the chat last opened
from the deck or sent a message (`used`). That is a guess: never use it to clear
**Done**.

For Mac rows 1–2, `src/app/mac-window-port.ts` combines that desktop source
with independently scheduled terminal sources (ADR 0012). The desktop polls
every 1.5 seconds, Herdr every 750 ms and Rex every two seconds while visible.
When the last Mac key disappears, both terminal readers retire. Their slots
stay unavailable until a fresh read. Each source publishes independently.
Slow or failed reads retain unavailable slots through
`uncertain`. A confirmed closure leaves a gap. A cached observation cannot
advance the two-second dwell. A press refreshes only the target source and
`WindowController` checks the displayed action against the combined roster.

`src/app/mac-herdr.ts` owns a separate `HerdrAppSource` and `AppFocusAuthority`.
Only the Mac profile's `macShowHerdrAgents` enables reads. An empty App home means
Herdr's own default folder, resolved by `appSocket()`.
The packaged peer verifier supplies the PID compared with the frontmost app.
The dot follows the App's reported selection there. Acknowledgement alone never
moves it or clears Done. Each local agent has a `herdr/<opaque id>` chat key.
Plain requests need separate consent. The sender checks the App view that
produced the cross-app ranking and consumes the App lease and Mac permit at
the same write. After the acknowledgement a second lease lets macOS open the
verified peer's app bundle (ADR 0008, 2026-12-24). Herdr has no reply keys or provider capabilities.

`src/app/mac-rex.ts` owns a separate bridge and guard pipeline. The shared
`bridge-runtime.ts` attaches a DeliveryKernel to each bridge. Mac consumes its
permit before session selection, then rechecks the key for pane focus and
activation. Each write has its own Rex permit. A tile refreshes only its
pane. Next, Previous and Attention refresh the roster. Other panes are cached
during a tile read and cannot advance completion dwell.
With visible checks on, `src/mac/system.ts` verifies Rex's bundle and signing
team in front. With one session, matching pane observations around that check
set `active`. With several, a remembered clipboard observation sets only
`shown`. It moves the dot and selects row three, but proves nothing. `active`
stays empty, so other keys never need to arm again. `mac-rex-sight.ts` measures
the dwell instead and reports `seen` agents. That needs copies two seconds
apart that show the same pane, each with signed Rex in front before and after
it. It asks for copies only while a pane with the focus of its session is
finished or waiting, backs off after a copy that shows another pane, and limits
them over time.
A navigation request alone never moves the dot or clears Done.

The combined port routes row three to the chat owner. A missing terminal
source leaves the row blank. Only a **Working** Rex agent with the dot can
show **Queue** in column 2 and **Interrupt** in column 5. Both need
`macShowRexAgents`, `macRexVisiblePane` and `macRexControls`. Claude also needs
`macRexClaudeControls`, and answers need `macRexAnswers`. The page writes all but the
first with one switch, **Allow Rex controls**. They default to off.

`mac-rex-controls.ts` reads provider metadata and process evidence separately
from navigation. Queue needs a verified chat and turn. Interrupt can also use
a verified visible turn. Each focus check verifies the raw status, provider
identity, chat, turn and process before the composer check. Rex must be in
front with the same visible pane. With several sessions, each check also
verifies the client, attached sessions, active window and focused block.
A press looks twice. The final look starts only after every read of the first
has settled. It proves the client, sessions, visible pane, process, status,
chat, turn and front app again before the write. Queue and Claude's Interrupt
also check the message box again. `mac-rex-reads.ts` runs independent reads
together, at most three Rex commands at a time. It takes the Codex chat ID,
cursor and message from one screen capture. The Rex profile keeps its serial
reads. One write consumes both the Mac and Rex permits. Navigation has a
separate list of allowed writes.

`mac-rex-answers.ts` decides which answer keys a waiting agent has (ADR 0012). For Codex
it reads the request from the pane and sends one key. For Claude the answer goes through
the control hook: `src/mac/control-socket.ts` accepts it, `terminalWorker` in `workers.ts`
names the Claude that started it, and `terminal-requests.ts` holds one request for each
session. `claudeWait` in `keyboard-identity.ts` reads from Claude's own record whether that
request is still open, and `claudeAskFits` in `agents/claude/permission-request.ts` whether
the pane is large enough to show all of it. Without **Allow Rex controls** the
held requests are off and a terminal's hook is let go at once.
`rex-claude-answers.ts` gives the Rex profile the same Claude keys. Each profile has its own
view of `terminal-requests.ts`, with its own consent.
The row clears until the next ordinary poll and rearms after 350 ms.
A press never waits for a background read of Rex. Its snapshot replaces older
reads. `checkSource()` then stops them before their next command or shared
write, and the port drops their results. Clipboard copies still take turns,
because the helper refuses two at once.

Desktop chat status comes from the provider hooks. Each provider has one installed
command and one setup record with two consents: `active` for Rex and `desktop`
for the Mac profile's status. The hook entries call `src/mac/hook.ts`
first. It records an event only when `workers.ts` proves that the nearest agent
is the desktop app's own, and otherwise passes Rex's events on unchanged.
`status.ts` stores and reads the records in `state/desktop`. The rules that turn
hooks into a status are shared with Omarchy in `src/agents/shared/desktop-status.ts`.
`src/app/mac-inspector.ts` answers the settings panel.

Every Mac setting defaults to off in `macPreferences()`, also while the saved ones are
on their way or cannot be read. `Controller` gives a new user the choices in
`recommendedMac` by saving them (ADR 0013). A new user is one whose global settings
arrive empty. An unreadable record is not empty and gets nothing.

The microphone key (ADR 0010) has three parts. `src/mac/dictation.ts` holds each app's
phase and what the key shows, `dictation-helper.ts` opens the helper app and proves that
it connected, and `dictation-shortcut.ts` reads the app's own shortcut. The helper in
`native/mac-dictation.swift` presses the keys and decides alone when dictation ends, so
that it still ends when the plugin is gone. `WindowController` sends a start through
`deliver()` and a stop at once. Never start the helper with `spawn`: macOS would count it
as Stream Deck.

Omarchy's key uses the same `DictationPort` in `src/omarchy/dictation.ts`. Superwhisper
types into the window in front when it stops, so the port sends a stop only while the
controller says that an agent there can take the words, and otherwise keeps listening or
cancels. Its start and stop are idempotent, so a stop may be repeated. A small guard
process cancels when the plugin is gone. Read only the D-Bus `Phase`: Superwhisper's
status command and socket also carry the last dictated text.

The snapshot's `front` names a desktop app in front whose chat has no key. Only dictation
uses it; it is never an agent with a key. `heard-<provider>.json` beside the settings says
that an app's hooks have reported under the present setup. Only then does silence mean idle,
and never while a record is doubted.

Herdr App groups by space with the App preference `herdrAppGroupBySpace`.
`AppRoster` owns the grouped flag and open space, so one frozen view still
supplies faces and press capture; `src/domain/space-groups.ts` summarizes a
space. `appAction` derives `space:N`, never a saved override, and reuses the
`sessions` and `groupSessions` ControlIds for Back and the toggle. View and
Collapse/Page keys include the open space in their stamp, so a view change
rearms them and refuses queued presses. The preference stays out of
`config.herdrApp`, whose digest identifies the App connection. The controller
gives `AppRoster` the finished agents already seen (`CompletionDisplay`, keyed by
pane); `matchesAppTarget` needs the same `viewed` set as the displayed ranking.

Before extending App input, read
`docs/plans/HERDR-APP-MODEL-PRODUCTION-PLAN.md` and
`docs/plans/herdr-app-agent-controls/herdr-mod-model-delivery-prototype.md`.
The test-only mod/Model and fixed Core input-gate probes are described in
`tests/e2e/README.md`. Native evidence on Core 0.1.21 includes input after expiry
and writer closure; a successful prototype is no input qualification. The
App 0.1.16 full navigation run also failed its background-editor assertion.
Preserve that open evidence when reviewing launch readiness.

In Rex, rows 1-2 use Rex discovery, status, titles and physical pane
selection and must not depend on provider hooks or daemons; row 3 carries the
provider-specific identity and input guards. Zoom and the separate Questions and
Prompts pages were removed by the owner (2026-11-10); saved overrides for them
stay inactive.

Read before changing an area: `docs/adr/*`, `docs/IDENTITY.md`,
`docs/CODEX-HOOKS.md`, `docs/CLAUDE.md` (Claude provider capabilities),
`docs/PROFILES.md`, and for Herdr App ADR 0004/0007/0008,
`docs/plans/HERDR-APP-PLAN.md` and `tests/live/APP-CALIBRATION.md`. E2E details
are in `tests/e2e/README.md`.
