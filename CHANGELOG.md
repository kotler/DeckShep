# Changelog

All notable changes are documented here. Versions follow Semantic Versioning;
preview artifacts use `-beta.N` release tags.

## [Unreleased]

## [1.6.1-beta.1] — 2026-12-27

### Changed

- Rex profile: a waiting Claude has **Approve**, **Deny** and **Deny and stop**, or up to
  four options, as in the Mac profile. They replace **Up**, **Down**, **Confirm** and
  **Esc** and go through Claude's own hook, so an update of Claude that rewords its menus
  no longer turns them off. To get them, click **Turn on Claude answers** in the settings
  of a Rex key. If Claude's controls are already on in the Mac profile, there is nothing
  to turn on. See [Profiles](docs/PROFILES.md#key-map-stream-deck-mk2-53).
- Mac profile: after you open a Rex or Herdr App agent, the dot moves as soon as DeckShep
  sees that agent in front, instead of at its next regular check. The **Requested** notice is
  gone. **Focus unknown** still means that a request failed or its reply was lost.
- Omarchy preview: the keys use the themes of the Mac profile. **Quiet mark** is the default,
  and `theme band` chooses **Status band**. **Ready** is now **Idle**, and **Approve** is
  **Approval**. See [Omarchy](docs/OMARCHY.md#key-themes).
- Omarchy preview: dictation belongs to the agent where it began. If you go to another window
  while you talk, the key says **Back to agent**, also when another agent is in front. If you
  leave after you stop, DeckShep asks Superwhisper to discard the words. Superwhisper types
  into the window in front when it finishes, so stay there until it has. See
  [Omarchy](docs/OMARCHY.md#dictate-to-an-agent).

### Removed

- Rex profile: answering Claude's file edits, MCP tools, plans, long requests and questions
  with several answers from the deck. The first key says **Answer in Rex** for them. Codex keeps its
  keys.

### Fixed

- Herdr App and Mac profiles: Herdr agents no longer disappear once Herdr has had 20 or more
  terminals. DeckShep did not know the addresses that Herdr gives them from there on, and
  refused the whole list.
- Mac profile: a Herdr agent's own key opens it on the first press after another app or
  Herdr pane has come forward. It used to say **Press again**.
- Rex and Mac profiles: with Claude's metadata hooks on, **Interrupt**, **Queue** and
  **Steer** come back as soon as Claude goes on after an answer. They used to wait until
  the tool had finished, or for your next prompt after a refusal.
- Rex profile: consent that you withdraw in the key settings now also stops a press that is
  still being checked.
- Mac profile: the key of a desktop chat, and **Attention**, open their agent on the first
  press after another app has come forward. So does an agent's own key when its status has
  just changed. They used to say **Press again**.
- Mac profile: the key of a desktop chat, and **Attention**, also open their chat when
  another app comes forward, or DeckShep's own regular reading ends, while the press is
  still being checked. They used to say **Press again** then. **Next** and **Previous** no
  longer stop for a reading that finds nothing new.
- Mac profile: **Interrupt**, **Queue** and the answer keys of a Rex agent say **Open Rex
  first** when Rex is not in front, instead of **Press again**.
- Mac profile: **Stop next step** and **Queue** no longer come back for a moment when a
  desktop chat's turn ends.

## [1.6.0-beta.3] — 2026-12-26

### Removed

- Rex profile: **Model**, **Effort** and **Permissions**, for Codex and Claude. The Mac
  profile never had them. Their places are blank, and so is a key you had saved as one of
  them. Change these settings in Rex. Codex keeps **Mode**.

### Added

- Omarchy preview: a microphone key in row 3, off until you turn it on. Hold it to talk,
  or tap it to start and stop Superwhisper. The words go to the agent in front, unsent.
  If you leave the agent, DeckShep keeps the words until you return, pick another agent
  or discard them. See [Omarchy](docs/OMARCHY.md#dictate-to-an-agent).
- Mac profile: **Approve** and **Deny and stop** for a Codex agent in Rex that asks to run
  a command. If **Allow Rex controls** was already on, turn it on again to get them.
  **Approve** runs only this one command. Other requests are still answered in Rex. See
  [Profiles](docs/PROFILES.md#row-3-for-rex-on-mac).
- Mac profile: **Approve**, **Deny**, **Deny and stop** and up to four options for a Claude
  agent in Rex. They need **Allow Rex controls** and Claude's controls. If you turned on
  Claude's controls earlier, turn them off and on again so that a request can wait for 10
  minutes. File edits, long requests and requests of helper agents are answered in Rex. See
  [Profiles](docs/PROFILES.md#row-3-for-rex-on-mac).
- Mac profile: a key moves once when something new happens to its agent. It beats like a heart
  for a question or approval, shakes for an error and hops for a finished reply. When
  **Attention** has reached its agent, that key pops up. **Animate working keys** turns this
  off. See [Profiles](docs/PROFILES.md#what-moves-on-mac).

### Changed

- Mac profile: **Sort by** offers **Oldest** and **Youngest** instead of **Age**. Oldest is
  the order that Age had.
- Mac profile: **Page** and the other keys that only change the layout no longer wait for a
  reading of the apps.
- Rex and Mac profiles: a Rex agent's new status shows as soon as Rex reports it, instead
  of at the next two-second check. DeckShep listens to Rex's own events for this, only
  while a key can show a Rex agent. If Rex does not offer them, the check works as before.
- Mac profile: while a desktop chat works and its keys cannot act yet, **Queue** and **Stop**
  are grey and say why, such as **Restart ChatGPT**. They used to be blank. See
  [Profiles](docs/PROFILES.md#row-3-answer-a-desktop-chat).
- Once **Allow Rex controls** is turned on or off, 1.6.0-beta.2 and earlier cannot read the
  saved settings. After a downgrade they use their defaults with consent off. Controls of a
  desktop app that were first turned on in this version are off there.
- Omarchy preview: `desktop enable claude` and `desktop enable codex` now give each local chat
  its own key with its title, as in the Mac profile. They read the apps' own chat records
  instead of the Linux accessibility tree, so Python is no longer needed. If you had turned
  this on before, DeckShep now also reads titles, folder names and times. See
  [Omarchy](docs/OMARCHY.md#one-key-per-chat).

### Fixed

- Rex: Claude questions with several choices are read again. Claude 2.1.326 and later
  reworded the hint lines that DeckShep checks before it presses a key.
- Mac profile: the key of a waiting Codex agent in Rex opens it again. The blinking
  **Action Required** in its title used to cause **Press again**.
- Mac profile: Shep's eyes stay still when he peeks in from the top. They used to move one
  at a time.

## [1.6.0-beta.2] — 2026-12-24

### Added

- Mac profile: inside an app that **Group by app** opened, the same key now offers
  **Group by session** for Rex and **Group by space** for Herdr App when there are several.
  DeckShep remembers the choice for each app.
- Mac profile: **Sort by** takes the place of **Collapse** while there are no gaps. Each
  press sorts the agents once: by app, status, age or time in Done, and inside groups
  also by project, session or space. See
  [Profiles](docs/PROFILES.md#group-and-sort-agents-on-mac).
- Mac profile: **Occasional Shep animations**, off at first. While an agent works for more
  than a minute, a pixel art Australian Shepherd may look in on its key for two seconds.
  Every third time a sheep comes instead. See [Profiles](docs/PROFILES.md#shep).

### Changed

- Mac profile: inside a group, **Back** takes the place of **Next agent** instead of
  **Group by app**. On the app list, **Next agent** goes to the next agent and
  shows all agents again.
- Mac profile: a key looks pressed in as soon as you press it. If the result takes longer
  than 200 ms, it shows a small open arc, and after a second it says **Checking** or
  **Pending**. See [Profiles](docs/PROFILES.md#what-a-press-shows-on-mac).
- Mac profile: row 3 is blank while row 1 lists apps, sessions or spaces, because no key
  there shows which agent it would act on.
- Once **Group by session** or **Group by space** is pressed, or **Occasional Shep
  animations** is changed, 1.6.0-beta.1 cannot read the saved settings. After a downgrade
  it uses its defaults with consent off.

### Fixed

- Mac profile: after you quit Rex or Herdr App, its keys say **Closed** instead of
  **Unmatched**, and **Collapse** frees them.

## [1.6.0-beta.1] — 2026-12-24

### Added

- Mac profile: Rex and Herdr App agents beside the desktop chats, with one key each. In
  Rex, a **Working** agent also gets **Queue** and **Interrupt** in row 3, if you turn on
  **Allow Rex controls**. **Done** changes to **Idle** once you have looked at the agent.
  An agent left open for days after a reply shows **Idle**. See
  [Profiles](docs/PROFILES.md#show-rex-agents-on-mac).
- Mac profile: new key artwork with a **Theme** setting. **Quiet mark**, the default,
  has a large logo behind the text and fills the selected key with its state's color.
  **Status band** has the logo in the corner and the color in a band at the bottom. Both
  show the title and folder, mark the selected agent with a larger dot and keep other
  agents' keys dark. Ready is now **Idle**, with a coffee cup. **Working** is three moving
  dots. **Attention** names the agent it goes to. See
  [Profiles](docs/PROFILES.md#choose-a-theme).
- Mac profile: a microphone key in row 3. Hold it to talk, or tap it to start and stop
  dictation in Claude or ChatGPT. The words wait in the message box, unsent. It needs
  a macOS permission for DeckShep's own helper app. See
  [Profiles](docs/PROFILES.md#the-microphone-key).

### Changed

- Mac profile: a new user now sees chats and agents right away. Claude, ChatGPT, Rex and
  Herdr App agents show, a press opens them, and the microphone key waits for its macOS
  permission. Hooks, the clipboard and keys sent to Rex still start off. An upgrade turns
  nothing on. **Use recommended settings** does so for whatever you have not chosen yet.
- Mac settings: each app has one line that says what is left to do, and one button turns
  on its status and controls. One switch covers Rex controls. The rest is under
  **Advanced**, and settings that nobody needed are gone. **Group chats by app** stays a
  key on the deck.
- Rex and Herdr App settings: the prompt boxes show only on a key that uses them, and the
  checklist is under **Troubleshooting**. Herdr's Core socket shows only if you set it.
- A new user's settings name Rex, Herdr App and the microphone key from the first start.
  1.5.0-beta.5 and earlier cannot read those, or a **Theme**, and use their defaults with
  consent off.

### Fixed

- Rex and Mac profiles: Claude Code installed as an app bundle (2.1.356 and later) is
  recognized. A custom Claude status line no longer hides a working screen, and Codex
  0.180's **Esc** hint on its own row is recognized.
- Herdr App and Mac profiles: Herdr's own notice, such as the one when an agent finishes,
  no longer makes every Herdr key say **Unmatched** or refuse a press.

## [1.5.0-beta.5] — 2026-12-23

### Added

- Mac profile: row 3 can answer the chat with the dot. Claude gets **Approve**,
  **Deny**, **Deny and stop** and up to four options for a question. Claude and
  ChatGPT both get **Queue**, which sends a saved message when the reply ends, and
  **Stop next step**. Turning on **Show status** now also turns on **Allow controls**,
  in one preview. You can turn controls off on their own. If **Show status** is
  already on, turn on **Allow controls** yourself. See
  [Profiles](docs/PROFILES.md#row-3-answer-a-desktop-chat).

### Changed

- Once a **Queue message** is saved, beta 4 cannot read the saved settings. After a
  downgrade it uses its defaults with consent off.
- Every hook in the plugin now has `deckshep` in its name, such as
  `deckshep-claude-hook.js`. Hooks you already set up keep working under their old
  name, with nothing to trust again. They get the new name when you turn them off
  and on.

### Fixed

- Mac profile: Codex chats keep their keys while the ChatGPT app is open but its
  agent has shut down. DeckShep could not read their list then.
- Mac profile: a key no longer says **Focus unknown** when its chat did open but
  the app briefly reported no chat, or macOS no app in front, on the way.
- Mac profile: a Claude chat that is already on screen opens without **Focus
  unknown**, and pressing **Attention** again goes on to the next chat that needs
  you instead of the same one.
- Codex chats in the ChatGPT app no longer say **Approve**, or light
  **Attention**, for a request that ChatGPT reviews itself.
- **Approve** on those chats clears when the approved command finishes, instead
  of staying until the end of the turn.

## [1.5.0-beta.4] — 2026-12-23

### Added

- **Mac** profile for local coding chats in the Claude and ChatGPT desktop apps,
  with Next, Page, Collapse, Group by app and Attention. It only navigates.
  Reading chats and showing their status are off until you turn them on. See
  [Profiles](docs/PROFILES.md#mac-profile).
- Group the Herdr App agent row by space with the **Group by space** key on row
  2, column 4 (off by default). Row 1 lists your spaces with their agent count
  and most urgent state. Press one to see only its agents, **Back** to return,
  and **Show all agents** to ungroup. Attention and Next agent still cover every
  space and open the right one.
- In the Herdr App profile, hold **Next agent** for the previous agent and
  **Page** for the previous page, as in Rex. Both keys now act when you release
  them.

### Changed

- Once a Mac setting is changed or Herdr App grouping is used, beta 3 and earlier
  cannot read the saved settings. After a downgrade they use their defaults with
  consent off.
- Herdr App keys look like their Rex counterparts. Attention shows the kind and
  how many agents need you instead of the next agent's name, Page counts agents
  on other pages, Collapse counts gaps, live control keys are blue, and working,
  waiting and newly finished agents pulse. The animation setting covers both
  profiles.
- In the Herdr App profile, a finished agent shows Ready once it has been
  selected in Herdr for two seconds, and Attention stops counting it, as in Rex.

### Fixed

- Omarchy preview: a Claude question shows Asking instead of Approve, an approved
  request in the Claude desktop app returns to Working when its tool finishes,
  and a denied request clears when the turn ends or continues. Run `enable claude`
  again to register the new Interrupt and PostToolBatch hooks.

## [1.5.0-beta.3] — 2026-12-22

### Changed

- Omarchy preview: row 2 and the key design now match the Rex profile: Next
  agent, Page, Collapse, Group by app and Attention. Hold Next or Page to go
  backward. When upgrading, close OpenDeck and run the `profile` command: it now
  replaces an existing Omarchy profile and saves a backup. The key that returned
  to the previous window is removed. So is the Fixed and Dynamic toggle: agents
  keep their keys until Collapse, as in Rex.

### Added

- Omarchy preview: **Group by app** lists Codex and Claude on row 1 with their
  agent count and most urgent state.
- Omarchy preview: agent status and Attention work in a Ghostty process with one
  terminal session.

### Fixed

- Omarchy preview: the Claude desktop app shows its activity again. Claude Code
  2.1.354 starts its worker through a helper that DeckShep did not recognize.
- Omarchy preview: Codex terminals that run without the shared daemon show their
  status instead of Unknown.
- Omarchy preview: agent status and Attention update as soon as an agent reports,
  instead of on the next 1.5 second check.

## [1.5.0-beta.2] — 2026-12-22

### Added

- Group the Rex agent row by session with the **Group by session** key on row 2,
  column 4 (off by default). Row 1 lists your sessions with their agent count
  and most urgent state. Press one to see only its agents, **Back** to return,
  and **Show all agents** to ungroup. Attention and Next agent still cover every
  session and open the right one. (#27)

### Fixed

- Recognize the stable Rex app, which reports its client name as `Rex`. Agent
  keys no longer show "Rex offline" with Rex 1.0. Rex Beta still works, and
  having both apps connected is still refused as ambiguous.
- Rex setting keys show a confirmed change right away. They no longer wait for
  Codex metadata, which also held back the next press.
- Read Codex settings again once when the first read of a fresh session is
  incomplete, so Model, Effort, Permissions and Mode are not left blank.
- Recognize Codex's Plan mode footer beside shortcuts and while a slash command
  is typed, and Claude's max-effort badge. Both could refuse a valid press.
- Herdr App agent keys no longer show the **On deck** caption. The dot still
  follows the pane Herdr App reports.

### Dependencies

- Update ws to 8.23.0, Rollup to 4.68.7, Playwright to 1.65.1 and
  dependency-cruiser to 18.8.0, and lock patched minimatch and cross-spawn.

## [1.5.0-beta.1] — 2026-11-15

### Added

- Package the Herdr App navigation profile alongside Rex. Agent tiles show the
  chat name, folder and App-reported state. Next, Page, Collapse and Attention
  retain stable slots, recheck destinations and refuse stale presses.
- Accept signed Herdr App updates through the verified socket peer, retained
  native helper and current pane.focus command. Focus requests require separate
  default-off consent. Socket recreation needs no manual permission changes
  inside an owned private App home.

### Scope

- Herdr App’s bottom row stays blank. Model and all other agent input controls
  are deferred; saved preview input/provider opt-ins grant no runtime capability.
- Rex behavior and persisted identities are unchanged. Herdr TUI remains an
  experimental source build. No Herdr mod is installed.
- Native lifecycle calibration passed on App 0.1.16 / Core 0.1.21. The full live
  virtual-deck background-editor assertion failed with Chrome frontmost; its
  cause remains unresolved. Hardware, clean-Mac and Intel execution claims
  require their own evidence.

### Dependencies and validation

- Update Knip to 6.45.1, Prettier to 3.10.0, ws to 8.22.2, TypeScript ESLint
  to 8.72.2 and Rollup to 4.68.2.
- Repeat the automated suite and run the owned-server read-contract smoke
  against installed Rex 0.1.0-preview.19 (App build 1973, API revision 14).
  Provider controls and GUI focus retain their separate native checks.

## Earlier development changes

### Changed

- Add an Attention key at row 2, column 5. It appears only when another agent
  is waiting on you, has an error or has finished, shows what and how many, and
  one press focuses the first of them through the same guarded focus path as an
  agent key. It is blank when nothing needs you.
- Add hold gestures: hold Next agent (450 ms) for the previous agent and hold
  Page for the previous page. Keys without a hold action still act on key-down
  with no added delay; a hold uses the context captured at key-down and passes
  the same guards as a tap.
- Refuse a press that waited more than two seconds behind other work instead of
  running it late. The key shows "Press again" and no input is sent.
- Redraw the keys for 72×72 legibility. Each agent state has its own shape next
  to the status word, so state no longer depends on colour alone. Status words
  are now Ready, Working, Bg task, Asking, Approve, Done, Error and Unknown.
  Text is never drawn below 10 px: long captions wrap at a space or end with an
  ellipsis. Unavailable controls are dimmed, unused keys are fully blank, and an
  offline slot shows one line.
- Shorten fixed captions to fit: Stop terminals is now Stop with the terminal
  count, and refused-press captions use whole words (for example "Press again"
  or "Target changed") instead of a message cut at 15 characters.
- Render only what changed. Key images are cached by content and a refresh tick
  that changes nothing no longer builds or encodes any image; the empty title is
  sent once per key appearance. Animation steps are quantised so pulsing keys
  reuse cached frames.
- Pass host events and frames between the Stream Deck adapter and the controller
  as typed objects, without a JSON and schema round trip per frame.

- Name the reason on the status key when the selected agent's controls are
  unavailable, instead of a bare "Check Rex": for example "Enable checks",
  "Custom keys", "Not at prompt" or "No status yet". The setup checklist adds
  one line explaining it.
- Report the Claude Code release in the setup checklist and warn when it is
  different from the tested releases (2.1.319 and 2.1.322). Nothing is disabled; no
  version is pinned.
- Add an opt-in Codex Interrupt through the app-server (`turn/interrupt`),
  switched on with `daemonControls.interruptEnabled` in `config.json` (default
  off). It names the turn the key was drawn for, so it cannot stop a later
  turn, is sent once per turn and leaves a typed draft alone. The default stays
  one Escape key. It has fixture coverage only and has not been run against a
  live Codex.
- The Claude information key now reads "Enable keys" when Claude controls are
  off; "Enable controls" did not fit and was cut.

### Fixed

- Fix keyboard Interrupt in Rex when Claude Code or Codex is streaming a reply
  and the usual Escape hint disappears. Codex now reads the prompt and cursor
  together as new output scrolls. Claude checks the selected session's busy
  registration and the visible composer before sending Escape.
- Keep the agent row for one cycle when a single Rex call times out, instead of
  flashing "Rex offline". A second timeout in a row, or any refused or
  malformed reply, still shows offline at once, and every press still makes its
  own fresh reads.
- Restore the clipboard when the optional visible-pane check times out after Rex
  has already copied a pane ID. Another app's clipboard change is still never
  overwritten.
- Keep socket paths out of Herdr connection errors.
- Draw the second line of an offline agent slot at a valid position.

### Internal

- Move key captions and colours out of the controller into a pure, unit-tested
  `key-face` module, and tap/hold bookkeeping into `press-gesture`.
- Type `src/domain`, `src/guards`, `src/platform`, `src/terminals/rex` and
  `src/terminals/herdr-tui` strictly, convert them to ES imports, and enforce
  `no-explicit-any` there.

### Changed

- Follow unambiguous Rex session focus without polling the clipboard. Present
  agent settings and press targets together after discovery so a slow refresh
  cannot flash Unknown or refuse an unchanged Codex control. Recognize the
  native context-percentage footer when opening a settings picker.

- Make the first two Rex rows independent of provider integrations. Use Rex
  titles, owned process/status records and physical pane selection for the agent
  bar and navigation; refresh Claude proof asynchronously for row 3. Preserve
  row-3 identity/input guards and existing optional hook setup.
- Integrate explicitly addressed Rex panel/PID observations into active Codex
  hooks. Commit lifecycle reports first; keep optional metadata in separate
  private epoch-bound sidecars. Query failures preserve lifecycle state and
  observations grant no shared-daemon control authority.
- Follow the visible Rex pane for the selection dot, including manual tab changes,
  shell tabs and tab closures. Background agent arrivals do not steal selection.
- Route the four Rex ready-state settings keys through native keyboard controls.
  Model and Effort use session-only selection; Permissions cycles actual native
  profiles. Unknown views and extra confirmations stop input. The status line
  and terminal title need no changes.
- Keep in-flight Codex metadata isolated from render hydration so hook identity
  epochs and safe verification diagnostics survive concurrent display refreshes.

- Add optional Codex lifecycle-hook identity for Rex, with private setup/report
  records, exact process/pane checks, single-client/single-thread proofs and
  captured-epoch refusals. Preserve independent footer verification and all
  native composer/focus/provider guards. Fresh installs do not enable hooks.

- Remove Zoom from deck layouts and inspector action choices. Its former Home
  and Prompts positions become available; question/approval Confirm stays in place.
- Rename Reviewer to Permissions and move the Codex Home key to the former
  Zoom position. Rename the bank button to Page without an arrow.
- Keep one dynamic Home layout. Row 2 is Next agent / Page / Collapse, shown
  only for multiple agents / multiple agent pages / gaps respectively. Remove
  the Questions/Prompts page selector; keep contextual questions in row 3.
- Embed provider watermarks as inline SVG paths with explicit fills so they
  render in Stream Deck's native editor.
- Fit long key captions with an explicit font size as well as SVG text-length
  hints, preventing native clipping of labels such as Permissions.
- Preserve the missing Codex footer-ID hint across discovery refreshes and bring
  the read-only footer-check result into view in the setup panel.
- Reset prelaunch plugin/action IDs to `com.kotl3r.deckshep` / `.key`, with a
  matching plugin folder/installer and fresh profile/page/key UUIDs. Older preview
  profiles require recreation and exact Claude-hook removal before new setup.
- Adopt Apache-2.0 with NOTICE; reserve the DeckShep name and key-and-crook branding.
- Vendor pinned LobeHub Codex/Claude SVGs with MIT attribution and provenance;
  provider trademark permission remains pending. Provider watermarks use the
  existing icon positions; text and control coordinates remain unchanged.
- Prepare free distribution, contributor guidance and a public-release evidence gate.
- Separate terminal contracts, providers, guarded delivery and injectable app.
- Strict TypeScript, external schemas, official Stream Deck SDK and offline UI.
- Scope the first release to Rex: default and release builds bundle only the
  Rex profile. Herdr TUI/App stay in source behind `experimental.herdr` /
  `experimental.herdrApp`, with unchanged profile IDs; the Rex doctor no longer
  probes Herdr sockets.
- Preserve stable Claude helper entry points.
- Make Codex footer setup read-only. **Check selected Codex agent** now only
  reads the pane and the daemon; it never opens settings dialogs, stores a
  preset or changes the status line. Users enable the session ID in their own
  footer, and Codex keys in Rex show **No footer ID** until they do.
- Run Claude controls in hooks-only mode. Without DeckShep's status line,
  controls use press-time process, lifecycle and native-view proof instead of a
  heartbeat; Model/Effort read the native picker, and hook captions are
  display only (`?` after 30 minutes). Setup also registers PostModelSwitch.
- Remove the Claude status-line install option. `configure-claude.js
--statusline` is refused; older setups get **Restore your original status
  line** (`--restore-statusline`), which keeps the hooks.
- Node build/package/recovery tools, guided setup/undo and privacy-safe doctor.
- Automated fixture host, CI audits and draft-only release workflow.

### Added

- Fixed phase and execution-failure diagnostics for optional hook panel reads,
  without recording command output, arguments or paths or granting identity.
- Add an isolated hook-to-Rex-process registration POC, including explicit panel
  targeting, private candidate records, lifecycle/race refusals and a synthetic
  shared-daemon stale-context counterexample. It grants no production authority.
- Privacy-safe Rex server API-revision diagnostics and fixture regression cases
  for app reconnects, changed panes/processes/requests and uncertain writes.
- Disabled Herdr App fixture foundation, v3 reservation/rollback and source ADR.
- One-time backup/native-install migration for legacy customizations and Claude
  records, included in the beta ZIP.
- Disposable signed-in Herdr calibration for both providers, native settings
  restoration, questions, one-time approvals, Interrupt and Collapse.

### Compatibility

- New DeckShep identities are fixed after the prelaunch reset. Consent defaults
  and v2/v1 preference semantics stay unchanged. Cross-identity preview upgrades
  are explicit fresh setups; independent installer validation remains pending.

## [1.3.4] - 2026-11-07

### Added

- Experimental Claude Code controls and mixed Codex/Claude banks, disabled until
  explicit setup. See the retained validation records for native coverage.
