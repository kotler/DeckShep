# Disposable native calibration

The separate [Herdr App calibration harness](APP-CALIBRATION.md) is source-only,
uses no providers or credentials and requires its own opt-in. Its first native
attempt is blocked by post-reply peer proof; see the linked guide and findings.
Its exact-file invocation avoids starting the provider suites described below.

## Mac profile with the real desktop apps

This checks the experimental Mac profile against your own signed-in Claude and
ChatGPT apps. **Only the owner runs it, with current authorization.** It is not a
`*.test.js` file, so neither `npm test` nor `npm run test:live` starts it, and it
refuses in CI. Default tests cover it with made-up apps.

| Command   | What it does                                                                                                                                                                                          |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `check`   | Only reads. Reports whether each app is running and signed, its chat records still parse, the chat on screen can be read, and the hooks are installed and have reported. Prints counts and yes or no. |
| `jump`    | Presses the keys of the trial chats, six times in all, on a deck in memory. Confirms that the right chat is on screen and stays there, and times the link, the chat and the dot.                      |
| `watch`   | Presses nothing. Prints each status change and its time while you send the prompts below.                                                                                                             |
| `browser` | Opens the same deck as a page on this Mac, for a person or an agent to press. Prints its address, and lists the presses when it ends.                                                                 |

`jump` and `watch` also check what every key draws: title, app, status word,
colour, symbol, dot and busy ring, and the keys in row two. They compare it with
what the apps and hooks reported.

`jump` and `browser` open only chats named exactly **DeckShep trial A** and
**DeckShep trial B**. They refuse unless each app has one unarchived chat of each name. Nothing here
launches a closed app, writes a setting or hook, sends input to an agent, or prints
a title, path, prompt or chat ID other than the trial names.

### Prepare

1. Install a build with the Mac profile and turn on **Show status** for both
   apps, as in [Profiles](../../docs/PROFILES.md#mac-profile). `jump` works without
   it, but its keys then say **No status**.
2. In each app, start two local coding chats and name them exactly as above. Set
   chat B to a mode that asks before it runs commands.
3. Open both apps, and show a local coding chat in each.

### Run

Use Terminal or another app, not a chat in Claude or ChatGPT, because `jump` moves
those off screen. From the repository root:

```sh
export ASW_LIVE=1 ASW_LIVE_AUTHORIZATION=signed-in-desktop-apps
node --import tsx tests/live/mac-desktop.cjs check
```

```sh
node --import tsx tests/live/mac-desktop.cjs jump
```

Leave the keyboard and mouse alone for the 15 seconds or so that `jump` takes. A
click in between can fail a press, and no press is repeated.

```sh
node --import tsx tests/live/mac-desktop.cjs watch
```

Add `claude` or `codex` to any command to use one app. While `watch` runs, do this
in each app:

1. In chat B, send `Reply with the word ready.` and switch to chat A before it
   finishes. Wait for **Done**, then show chat B for three seconds with its app in
   front.
2. In chat B, send `Run this exact command: touch <your home
folder>/deckshep-approval-test.txt`, then switch to chat A. Go back to deny it.
   Type the full path. It must be outside the chat's folder.
3. In chat B, send `Ask me one multiple-choice question with your question tool.`
   and answer it.

Do not archive, rename or replace a trial chat during a run. That ends it.

`watch` ends once it has seen everything, after 20 minutes, or with Ctrl-C. On
2026-12-23 Codex closed its question before it could be answered, so **Asking**
may last under two seconds there.

Finish with `unset ASW_LIVE ASW_LIVE_AUTHORIZATION`.

### Press the keys in a browser

```sh
node --import tsx tests/live/mac-desktop.cjs browser
```

Open the printed `http://127.0.0.1:…` address in any browser on this Mac. The
page is not reachable from another computer. Click a key, or hold it: holding
**Next agent** goes back. An agent can do the same, or call `deck.press(row, column)`, `deck.keys()` and `deck.presses()`
in the page. An agent needs the owner's authorization for each run.

- Only the trial chats are on the deck, and each press can open one of them at
  most. **Group by app** is kept in memory. Nothing is approved, answered or sent
  unless you turn on row three below.
- A press brings Claude or ChatGPT in front of the browser. If the agent runs in
  one of those apps, the app also leaves the agent's own chat.
- The list gives the time of each press. A press that the deck ignored, such as
  the second click of a double-click, is marked `?`.
- It ends after 20 minutes, with Ctrl-C, or when a trial chat goes away.

### Try row three in the browser

`controls-on` changes real settings: it adds the live deck's own hooks to
`~/.claude/settings.json` and `~/.codex/hooks.json`. It needs **Show status** on and
the owner's authorization. Then run the browser deck as above.

```sh
node --import tsx tests/live/mac-desktop.cjs controls-on
```

- For ChatGPT, trust the new entries with `/hooks` in the Codex CLI and restart the
  app. Claude uses them from the next message in a chat.
- The deck then runs for an hour instead of 20 minutes.
- The keys are the plugin's own row three. **Queue** always sends
  `Reply with exactly these words: queued message received`.
- **Approve**, **Deny** and the options need the app in front, but a click on this page
  puts the browser there. While the page has the keyboard, the app that was in front
  just before still counts. Keep the app's window visible beside it.
- Requests from any chat but the trial chats go straight to the app.
- The hook is a test build. The shipped one accepts answers only from a plugin that
  Stream Deck started. This one accepts the live deck, started by macOS's own bash,
  so turn it off when you are done.

```sh
node --import tsx tests/live/mac-desktop.cjs controls-off
```

This removes the hooks and the test build. Copies of the hook files from before each
change stay in `~/Library/Application Support/DeckShep/live-controls`.

### Results

| Mark   | Meaning                                                                                                                             |
| ------ | ----------------------------------------------------------------------------------------------------------------------------------- |
| `pass` | Confirmed                                                                                                                           |
| `FAIL` | Wrong, or it could not be read. After an app update, a failed record or screen check usually means that the app changed its format. |
| `?`    | Not confirmed. The note says what to do, for example show a chat and run it again.                                                  |

The exit code is 0 only when everything passed. A record that ChatGPT or Claude
stopped updating can still parse, and only `jump` notices that. Times include the
60 ms or more between two readings.

This does not cover USB, the LCD, Stream Deck itself, the installed bundle, or
the **Collapse** press. Only `browser` covers **Attention**, **Next** and **Group
by app**.

## Try Rex Queue, Interrupt and answers in the browser

**Only the owner runs this, with current authorization.** Queue submits what
is typed in Rex. Interrupt can stop a real turn. Approve runs what the agent asked for. Use only agents you do not
mind stopping. The command refuses in CI. Default tests use a made-up Mac.

### Prepare

1. Install a DeckShep build with the Mac profile for the helpers and provider
   records. For Claude Queue, set up [Claude hooks](../../docs/CLAUDE.md).
   Codex can identify its chat through [Codex hooks](../../docs/CODEX-HOOKS.md)
   or the session ID in its footer. It also checks the loaded chat and turn
   with the Codex daemon. Queue needs a verified working turn. Interrupt can
   sometimes work without a bound chat.
2. Use one Rex app with one or more attached sessions. With several, press
   the agent's key first if the dot misses a window switch. Start Codex with
   plain `codex`. Leave out `-c` and `--no-daemon` so it can use the shared
   daemon. Create `~/deckshep-rex-trial` as a directory you own. The directory
   itself cannot be a link. Start Codex or Claude there inside Rex. The
   foreground process must be in that exact folder. A link to it works.
   Subfolders do not.
3. Keep Rex and the browser visible side by side. From the repository root,
   run the following in a separate terminal.

```sh
export ASW_LIVE=1 ASW_LIVE_REX=1 ASW_LIVE_AUTHORIZATION=rex-trial-agents
node --import tsx tests/live/mac-rex.cjs browser
unset ASW_LIVE ASW_LIVE_REX ASW_LIVE_AUTHORIZATION
```

Open the printed loopback address on this Mac. Anyone with access to this
page can press its keys. The deck shows Rex titles. Keep the page private.
You can start the agents while it runs: it waits and says so. It ends 20 minutes
after it finds the first one, after one hour, or with Ctrl-C. Let a press finish
before trying another. A stop cancels a held key and prevents further writes.

- Press an agent, **Next agent** (hold for Previous) or **Attention** to
  select a pane and bring Rex forward.
- While the selected agent waits for an answer, see
  [Try the answer keys](#try-the-answer-keys).
- While the selected agent says **Working**, type a plain message in Rex
  without submitting it. Try **Queue** in row three, column two. To stop a
  turn, press **Interrupt** in column five.
- A click gives the browser the keyboard. Bring Rex in front for a moment
  first. The page samples signed Rex about twice a second. If it saw Rex in
  the last 1.5 seconds before the page gained focus, it can count that browser
  launch as Rex while the page keeps focus. Use Safari, Chrome (including Beta
  or Canary), Firefox, Edge, Brave or Arc. After a switch away, bring Rex in
  front again. After a selection starts, only Rex itself counts. A real deck
  needs no substitution.

This runs the Mac controller from the checkout with the shipped config. It
turns on Rex agents, visible-pane checks (which can use the clipboard), Rex
controls and Claude native controls in memory. Desktop chats, Herdr and
grouping start off. It saves nothing and makes no daemon changes. It checks
folders before reading pane details and checks the process again before each
write. Navigation also rechecks the window. Each press can make just one
selection, focus and activation in order, or send one allowed key sequence.

If row three is blank while an agent works or waits, the page and the terminal name the
first condition that failed. The report at the end counts those checks. It also
says how often Rex changed the status time of a working agent, and how long the
agent reads took.

### Try the answer keys

While a trial agent waits for an answer, row three shows **Approve**, **Deny**,
**Deny and stop** or the options, as in
[ADR 0012](../../docs/adr/0012-mac-profile-for-every-agent.md#how-the-answer-keys-work).
This page turns all of them on. The installed plugin shows only those that have passed
this trial, now **Approve** and **Deny and stop** for Codex, and all of them for Claude. Plain `codex` may never ask:
`codex -s read-only -a on-request` does. The page allows one answer for each press and
checks it against its own list.

Claude is answered through a hook. Turn it on once before the page, with the same three
variables set, and start a **new** Claude in the trial folder afterwards:

```sh
node --import tsx tests/live/mac-rex.cjs hooks-on
```

This builds the hook from the checkout and adds it to
`~/deckshep-rex-trial/.claude/settings.local.json` only, so no other Claude runs it. It has
its own folder and socket, apart from the installed DeckShep. `hooks-off` removes it after
the trial.

**Approve runs the command that the agent asked for.** Ask for harmless ones only, such
as `touch trial-1` in the trial folder. Use the agent's normal approval mode, so that it
asks. Do every step with Claude and with Codex. Both have to be in
`~/deckshep-rex-trial`.

1. **Approve.** Ask for `touch trial-1`. Read the request in Rex, then press **Approve**.
   Pass: the file exists, the agent goes on, and the row is blank for a moment.
2. **No rule and no mode change.** Ask for `touch trial-2`. Pass: the agent asks again and
   its mode is the same as before. Then compare the rule files with a copy from after
   `hooks-on` and before the first request: `.claude/settings.local.json` in the trial folder, `~/.claude/settings.json`
   and `~/.codex/rules`. Pass: no difference.
3. **Deny and stop.** Press it on that request. Pass: no `trial-2`, and the turn ended.
4. **Deny.** For Claude, press it on a `touch trial-3`. Pass: no `trial-3`, and Claude goes
   on and says that it was refused. For Codex it appears only when the request offers
   **No, continue without running it**.
5. **Options.** Ask the agent to ask you one question with three choices. Press
   **Option 2**. Pass: the agent names the second choice.
6. **Answered in Rex first.** With **Approve** showing, answer in Rex, then press
   **Approve** at once. Pass: **refused**, and no stray character in Rex.
7. **Two requests in a row.** Ask Codex for two commands in one message. Double-click
   **Approve**. Pass: one press is sent, and the second request still waits. With Claude,
   the row can stay blank for both, because DeckShep cannot tell which one is on screen. If
   a key appears, it has to answer the request that Rex shows.
8. **Moved highlight.** Move the highlight down in Rex, then press **Approve**. Pass: only
   this command ran, and the rule files are unchanged.
9. **Requests DeckShep does not know.** Try a command of more than 40 lines, a file edit
   (in Codex outside the trial folder; answer **No** in Rex), a question
   with several answers, and in Codex a request where you have started to type a reason.
   Pass: the row is blank unless the whole request can be read in Rex. For Claude, also make
   the pane less than 20 lines high. Pass: the row is blank.
10. **Another pane.** Show another Rex pane while the agent waits. Pass: the row does not
    offer that agent's answers.
11. **A helper agent.** Ask Claude to let a subagent run `touch trial-4`. Pass: the row is
    blank while the helper waits. Answer in Rex. The keys may return for Claude's next request
    once the helper has reported back, and they return after your next prompt.
12. **A long wait.** Leave one Claude request for two minutes, then press **Approve**. Pass:
    it is answered.

Any press that answers the wrong request, approves something else, or changes a rule or
mode fails the trial for that provider. Stop there. An answer is added to `provenAnswers`
only after its steps passed, for each provider on its own. Record the provider and Rex
versions, the report and each result in `docs/validation/`, without titles or paths.

### Read the times

The page lists each press. The terminal repeats the list at the end and gives
counts, median and slowest times by kind for presses that reached a write.
Times start at key-down and end when the last write starts, or when a press
without a write ends. Navigation also shows the first write. A tap can start
before release, so the hold time can be longer than the time to write.

The Rex command count, median, slowest command and step totals stop at the
same point. The count leaves out the page's own commands. **Added by this page** includes extra trial checks and the browser
substitution. Subtracting them estimates the time without those additions.
**Waiting and other** includes time spent waiting for a hold. The plugin's
**two-second limit** uses actual elapsed time, including the extra checks.
If that limit stops a press, the reason gives the measured time.

- **sent** means the writes were acknowledged and the press completed.
  It cannot prove the agent acted.
- **refused** means no write started.
- **uncertain** means a write started and a later step failed or timed out.
  Check Rex before doing anything else. The page never retries a write.

This cannot test Stream Deck's Node runtime or scheduling, hardware, the real
front check on a physical press or the installed bundle as a whole.

## Omarchy plugin on a real Hyprland

### Check key states in the sandbox

```sh
npm run test:omarchy:sandbox
```

This builds the Omarchy plugin and runs it in a private Hyprland with real Foot
windows. A simulated OpenDeck presses the keys. Stand-in Codex and Claude agents
report through the hooks that `deckshep.cjs enable` installs. Each check compares
what a key shows, or which window Hyprland says is in front. It takes about 20
seconds and exits with 0 only when nothing failed and nothing was left out.

It needs no live authorization, because it uses only its own processes, home
folder and sockets. Bubblewrap leaves out your home folder, session services and
network, and passes only the GPU's render node, which cannot change a screen.

- Install `bubblewrap`, `sway`, `hyprland`, `foot` and a C compiler. Sway is the
  screen that the private Hyprland opens on. The command names what is missing.
- Add `navigation`, `terminals` or `apps` after `--` to run one part.
- `apps` needs the folders of `openai-codex-desktop` and `claude-desktop`. Foot
  stands in for the apps themselves.
- `known` marks a fault that is already recorded. A Codex terminal without the
  shared daemon keeps **Approve** until the turn ends, because Codex does not say
  which call a permission request belongs to.
- CI does not run it, because its Ubuntu has no Hyprland. Run it before merging a
  change to the Omarchy plugin or to the key controller it shares with the Mac
  profile.

It does not cover the real providers, the Codex daemon, individual chat keys,
OpenDeck itself, USB or the LCD.

### Press the keys against your own windows

`browser` opens the built plugin as a page with your real windows on its keys. A
person or an agent can press them. **It needs the owner's current authorization
for each run.**

```sh
export ASW_LIVE=1 ASW_LIVE_AUTHORIZATION=signed-in-desktop-apps
node --import tsx tests/live/omarchy-desktop.cjs browser
```

Open the printed `http://127.0.0.1:…` address on this computer. Click or hold a
key, or call `deck.press(row, column)`, `deck.keys()` and `deck.presses()` in the page. Rows and
columns start at 0.

- A press moves the focus, or opens a chat if you turned chat keys on. Nothing is
  typed, approved or answered, and nothing is installed.
- **Group by app** is refused, because the plugin would save it in your settings.
- It reads the status that your installed hooks report. While OpenDeck also runs,
  each plugin sees the other as a second client of the shared Codex daemon, so a
  Codex terminal may show **Unknown**. Close OpenDeck to avoid that.
- The page shows your project names, as the deck does. The terminal prints only
  key positions, times and the kind of window that came to the front.
- `deck.press` waits until the key accepts a press. A click does not, and the
  plugin ignores one within 350 ms of a change, as on a real deck.
- It ends after 20 minutes or with Ctrl-C. `?` marks a press that did not bring
  its agent's window to the front, or that the plugin refused.

Finish with `unset ASW_LIVE ASW_LIVE_AUTHORIZATION`.

## TUI/provider calibration

Run only with current explicit authorization for new disposable agents and model
usage. Never reuse a historical scratch session. Ordinary `npm test` skips this
group; CI always refuses it. Build first so the harness can copy the bundled
Claude hook/configure entries into its temporary plugin directory.

On macOS with signed-in Codex and Claude CLIs:

```sh
npm run build -- --universal
ASW_LIVE=1 ASW_LIVE_AUTHORIZATION=test-owned-only ASW_LIVE_AUTH=signed-in \
ASW_CODEX_MODEL=gpt-6-luna ASW_CLAUDE_MODEL=haiku npm run test:live
```

Choose supported models covered by the account before running. Haiku is suitable
for these small Claude scenarios. Fable and Mythos are not calibration defaults.
Alternatively, omit `ASW_LIVE_AUTH` and provide test-only `OPENAI_API_KEY` and
`ANTHROPIC_API_KEY` in the shell, never in source or chat.

The signed-in path reads Codex's private file cache and the default macOS Claude
Keychain entry. It uses access credentials only: no shared refresh token reaches
the test agents. Expiring credentials and custom Claude credential stores refuse
this path. It never runs login, logout, daemon bootstrap, updates or setup against
the developer's home.

The harness creates a canonical private temporary root, a git repository, an
allowlisted environment, an owned foreground Codex server and a separate Herdr
socket. Provider versions are recorded and Herdr protocol is pinned. Socket identity is
rechecked immediately before writes; every discovered agent must have ancestry
to a process spawned by this run. Settings, auth-file and Keychain fingerprints
must match afterward. Cleanup waits for agents to exit and bounds graceful server
shutdown, then force-stops only recorded test-owned processes if necessary.

Assertions use native daemon settings/turns, topology and private Claude hook
records. Model text is never a success assertion or retained report artifact.
Question/approval preparation uses disposable prompts; the only approval command
prints a fixed test marker, and persistent approval rules must remain unchanged.
Native identity transitions require explicit reselection in the driver; production
stale-input guards remain enabled. Mutations are never retried.

The Rex test resolves the installed CLI using production discovery (explicit
`ASW_REX_PATH`, unique Spotlight result, then Beta/stable installation fallbacks).
Ambiguous discovery refuses. Discovery runs only inside the authorized test.
It launches that CLI as a foreground server.
It creates a temporary Git repository, checks that the owned server holds its
private Unix socket before each CLI request, and verifies input in an owned
cat pane. Run just this scenario with current authorization:

```sh
ASW_LIVE=1 ASW_LIVE_REX=1 ASW_LIVE_AUTHORIZATION=test-owned-only \
  npm run test:rex:smoke
```

This dedicated command never supplies authorization flags. It forces provider,
state, browser and hook cases off, including inherited flags, and preserves the
existing owned PID/socket proof, private environment and settings fingerprints.
Use the exact-file invocation below for separately authorized provider cases:
`node --import tsx --test tests/live/rex.test.js`.

`node --import tsx --test tests/live/rex-events.test.js` takes the same three flags. It
records which events an owned server sends for titles, statuses, panes, sessions and
DeckShep's own reads, then stops and restarts that server. The report holds event and
field names, a few fixed words and times, and no other values.

Add `ASW_LIVE_REX_PROVIDERS=1 ASW_LIVE_AUTH=signed-in` for the native prompt
checks using disposable Codex Luna (with `--no-daemon`) and Claude Haiku panes.
Claude runs hook-free by default. Add `ASW_LIVE_REX_CLAUDE_HOOKS=1` to
install the bundled Claude hooks in the disposable home. Each interactive
Claude case then validates its hook record against the actual foreground PID,
process start, version and working directory before exercising native controls.
The probes check that DeckShep reads the empty prompt. They send no inference prompts
and press no key. GUI focus, Stream Deck routing and physical key
timing require separate verification.

For the provider state matrix, use the same command with
`ASW_LIVE_REX_PROVIDERS=1 ASW_LIVE_REX_STATES=1 ASW_LIVE_AUTH=signed-in`.
This starts fresh Luna and Haiku panes for each case. Codex's Mode runs from an
empty composer. Interrupt requires an active turn, Queue
checks that two distinct answers appear in order, and choice selection checks
the highlight and the provider's answer. The latter three cases
use inference.
The private-server checks cover native CLI behavior. The virtual deck and
controller suites cover button mapping, stale presses, opt-in and display state.

To exercise a single Codex Interrupt action during text streaming, select
`ASW_LIVE_REX_CASES=codex-interrupt-stream-early` or
`ASW_LIVE_REX_CASES=codex-interrupt-stream` with the state-matrix flags above.
Run each in a fresh disposable server. Luna receives a synthetic prompt at
launch. The early case waits for the first output lines and the scrolling case
waits for later lines. Both exercise the plugin's keyboard action, assert
exactly one Escape, and require Codex to acknowledge interruption.

### Claude's answers in the Rex profile

With current authorization, on macOS with a signed-in Claude and Codex CLI and a build in
`dist`:

```sh
ASW_LIVE=1 ASW_LIVE_REX=1 ASW_LIVE_AUTHORIZATION=test-owned-only ASW_LIVE_AUTH=signed-in \
  node --import tsx tests/live/rex-answers.cjs
```

This builds a test hook, starts a private Rex server and a Claude Haiku in a temporary home,
and presses the Rex profile's own keys in memory. It runs twice: without DeckShep's metadata
hooks, and a shorter run with them. It covers each answer, a request answered in Rex first,
another pane, a small pane, a new file, Interrupt after an answer, and withdrawn consent.
The hook is only in the temporary repository. The private server has no window, so the test
itself says which pane shows. Rex's own window, Stream Deck and a physical deck are not part of it.

`OwnedProcesses` and fingerprint refusals have ordinary unit tests. A separate
shape-only real host capture still needs an explicitly authorized plugin dev
launch: `ASW_CAPTURE_HOST=1 node scripts/capture-host.mjs <launch args>`. It records
types of allowlisted fields, never values. This calibration does not launch the
installed Stream Deck plugin or capture the developer's active host connection.

For browser-driven native checks, add `ASW_LIVE_REX_BROWSER=1` to the Rex
state-matrix command. Select `codex-browser-ready,claude-browser-ready` with
`ASW_LIVE_REX_CASES` for agent selection and Codex Mode.
Each case creates an additional disposable agent of the other provider and clicks
the agent tiles to switch away and back. The three places that Model, Effort and
Permissions left must be blank, and Codex Mode must enter Plan and leave it again.
These cases make no inference requests unless Codex hooks need the short
identity-priming prompt described below.
Queue, choice, and Interrupt cases also use browser clicks with this flag. Playwright clicks
the rendered web-deck key, forwards its pointer events to the plugin controller,
and checks the disposable CLI. The headless server supplies an owned pane in
place of a GUI display client. USB, LCD, and native Mac GUI focus remain
physical smoke checks. Queue and choice success require the selected CLI to expose the identity and
state required by the key. The no-daemon Codex launch has no turn binding.

Set `ASW_LIVE_REX_CODEX_HOOKS=1` for the Codex browser-ready case.
The harness verifies the private home contains exactly the three expected
DeckShep commands before trusting them in the disposable CLI. It sends a
short Luna prompt and checks the resulting hook report against the test pane.
Once hook trust is stored, each further no-daemon pane is primed with the same
short prompt if its SessionStart did not publish an identity. The harness checks
the report before exercising the pane. This exercises keyboard settings with lifecycle hooks installed. The
no-daemon launch does not exercise a daemon-backed thread binding.
Use `ASW_LIVE_REX_CLAUDE_HOOKS=1` to test Claude's Queue and choice keys.
Without hooks, the browser cases verify those controls stay unavailable.
