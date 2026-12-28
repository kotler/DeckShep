## 1.6.1 beta 1 — keys that work on the first press

- **Fewer "Press again" messages.** In the **Mac** profile, an agent's own key and
  **Attention** open the agent on the first press, also when another app has just come
  forward or the agent's status has just changed.
- **The dot follows faster.** After you open a Rex or Herdr App agent, the dot moves as soon
  as DeckShep sees it in front. The **Requested** notice is gone.
- **Herdr agents no longer vanish.** Once Herdr had numbered 20 or more terminals, every Herdr
  agent could disappear from the deck, in the Herdr App profile too.
- **The Rex profile answers Claude like the Mac profile.** A waiting Claude has **Approve**,
  **Deny** and **Deny and stop**, or up to four options. They replace **Up**, **Down**,
  **Confirm** and **Esc** and go through Claude's own hook, so an update of Claude that
  rewords its menus no longer turns them off.
- **To get these keys,** click **Turn on Claude answers** in the settings of a Rex key. If
  Claude's controls are already on in the Mac profile, there is nothing to turn on.
- **No longer answered from the Rex profile:** Claude's file edits, MCP tools, plans, long
  requests and questions with several answers. The first key says **Answer in Rex**. Codex
  keeps its keys.
- Fixed: with Claude's metadata hooks on, **Interrupt**, **Queue** and **Steer** come back as
  soon as Claude goes on after an answer.
- Fixed: **Queue**, **Interrupt** and the answer keys of a Rex agent say **Open Rex first**
  in the Mac profile when Rex is not in front. **Stop next step** and **Queue** no longer
  come back for a moment when a desktop chat's turn ends.
- **Omarchy preview, from source only:** the themes of the Mac profile, and dictation that
  belongs to the agent where it began. See [Omarchy](OMARCHY.md).
- **Before you downgrade:** this version adds no saved setting on macOS, so 1.6.0 beta 3 can
  read its settings. The limits for older versions are unchanged.
- The [release record](validation/2026-12-27-1.6.1-beta.1-release.md) lists what was
  tested. The Rex profile's new Claude keys have not passed a trial in Rex yet.

## 1.6.0 beta 3 — answer Rex agents from the Mac profile

- **Answer agents in Rex.** When an agent in Rex waits for you, the bottom row of the
  **Mac** profile can now answer it. Codex gets **Approve** and **Deny and stop** for a
  command. Claude gets **Approve**, **Deny**, **Deny and stop** and up to four options.
  The keys appear only when Rex shows the whole request. File edits and some other requests
  are still answered in Rex. See [row 3 for Rex](PROFILES.md#row-3-for-rex-on-mac).
- **To get these keys after an update,** turn on **Allow Rex controls** again. If Claude's
  controls are already on, turn them off and on once under **Advanced**.
- **Model, Effort and Permissions are gone from the Rex profile**, for Codex and Claude,
  and so is Claude's **Mode**. Claude's updates kept breaking them, and the Mac profile
  never had them. Change these settings in Rex. Codex keeps **Mode**.
- **Keys that move once.** In the Mac profile, a key beats when its agent asks something,
  shakes for an error and hops for a finished reply. The key that **Attention** goes to pops
  up. **Animate working keys** turns this off.
- **Grey keys say why.** If a working desktop chat cannot be stopped or queued yet, the keys
  say so, for example **Restart ChatGPT**. They used to be blank.
- **Sort by** offers **Oldest** and **Youngest** instead of **Age**.
- **Faster status.** A Rex agent's new status shows as soon as Rex reports it, instead of up
  to two seconds later.
- Fixed: Claude questions with several choices work again in the Rex profile. The key of a
  waiting Codex agent in Rex opens it again. Shep's eyes stay still when he peeks in.
- **Omarchy preview, from source only:** one key with a title for each desktop chat, and a
  microphone key for Superwhisper. Both are off until you turn them on. See
  [Omarchy](OMARCHY.md).
- **Before you downgrade:** once you turn **Allow Rex controls** on or off in this version,
  1.6.0 beta 2 and earlier cannot read the saved settings. They start from defaults with
  consent off, for every profile.
- The [release record](validation/2026-12-26-1.6.0-beta.3-release.md) lists what was
  tested. The answer keys passed trials in Rex, but not yet from the installed plugin or on
  a real deck.

## 1.6.0 beta 2 — sort, group and meet Shep

This beta changes the **Mac** profile. The Rex and Herdr App profiles stay as they are.

- **Sort by.** The third key in row 2 now sorts your agents by app, status, age or time
  in Done. Each press sorts once, and nothing moves until you press again. When there is a gap
  to close, the key is **Collapse**, as before.
- **Group by session or space.** After **Group by app**, open Rex or Herdr App and press
  the same key to give each Rex session or Herdr space its own key. DeckShep remembers
  this for each app. See [group and sort agents](PROFILES.md#group-and-sort-agents-on-mac).
- **Back** has moved. Inside a group it takes the place of **Next agent**. On the list of
  apps, **Next agent** goes to the next agent and shows all agents again.
- **You can see your press.** A key looks pressed in at once. If the result takes longer,
  the key shows a small arc and then says **Checking** or **Pending**.
- **Shep.** Turn on **Occasional Shep animations** under **Advanced**, and a pixel art
  Australian Shepherd, or a sheep, may look in on an agent that has worked for more than
  a minute. It is off until you turn it on. See [Shep](PROFILES.md#shep).
- Row 3 is blank while row 1 lists apps, sessions or spaces, so that a press never acts on
  an agent you cannot see.
- After you quit Rex or Herdr App, its keys say **Closed** and **Collapse** removes them.
  They used to stay **Unmatched**.
- **Before you downgrade:** once you press **Group by session** or **Group by space**, or
  change **Occasional Shep animations**, 1.6.0 beta 1 cannot read the saved settings. It
  starts from defaults with consent off, for every profile.
- The [release record](validation/2026-12-24-1.6.0-beta.2-release.md) lists what was
  tested. The other limits of 1.6.0 beta 1 are unchanged.

## 1.6.0 beta 1 — every agent on one deck

- The **Mac** profile now shows Rex and Herdr App agents beside your Claude and ChatGPT
  chats, with one key each. **Next agent**, **Attention** and **Group by app** cover all
  of them. The Rex and Herdr App profiles stay as they are.
- A working Rex agent gets **Queue** and **Interrupt** in the bottom row, if you turn on
  **Allow Rex controls**. Herdr App agents can only be opened.
- **New look.** **Quiet mark** is the default theme, and **Status band** is the other.
  The selected agent's key lights up, and **Attention** names the agent it goes to.
- **Microphone key.** Hold it to talk, or tap it to start and stop dictation in Claude or
  ChatGPT. Your words wait in the message box, unsent. It needs macOS 14.4 or later and
  your permission. See [the microphone key](PROFILES.md#the-microphone-key).
- **Less to set up.** A new user sees chats and agents right away. Hooks, the clipboard
  and keys sent to Rex still start off. Each app has one line that says what is left to do.
- Rex recognizes newer Claude Code installs, Claude with a custom status line and Codex
  0.180. A Herdr notice no longer blocks the Herdr keys.
- **If you upgrade:** nothing new turns on. **Use recommended settings** in the Mac key
  settings turns on what you have not chosen yet.
- **Before you downgrade:** 1.5.0 beta 5 and earlier cannot read settings that name Rex,
  Herdr App, a theme or the microphone key. They start from defaults with consent off,
  for every profile.
- **Before you uninstall:** turn off status and controls for each app, and remove
  **DeckShep Dictation** from the macOS list if you allowed it. See
  [Uninstall](UNINSTALL.md).
- The [release record](validation/2026-12-24-1.6.0-beta.1-release.md) lists what was
  tested. The Herdr App, clean-Mac and Intel limits from 1.5.0 beta 1 are unchanged.

## 1.5.0 beta 5 — answer desktop chats from the deck

- The bottom row of the **Mac** profile now answers the chat with the white dot.
  Claude chats get **Approve**, **Deny**, **Deny and stop** and up to four answer
  options. Claude and ChatGPT chats get **Queue**, which sends your saved message
  when the reply ends, and **Stop next step**.
- **ChatGPT's approvals and questions** are still answered in ChatGPT, because it
  hides them while a hook waits. The chat's key says **Approve** or **Asking**.
- **Show status** now also turns on **Allow controls**, in one preview. You can turn
  controls off on their own. DeckShep still changes neither app's settings until you
  turn on **Show status**. See [how row 3 works](PROFILES.md#row-3-answer-a-desktop-chat).
- Codex chats keep their keys while ChatGPT is open but its agent has shut down.
  Fewer keys say **Focus unknown**, **Attention** moves on to the next chat, and a
  request that ChatGPT reviews itself no longer says **Approve**.
- **If you use beta 4 with Show status on:** turn on **Allow controls** yourself, and
  for Codex trust the new entries with `/hooks` in the Codex CLI, then restart ChatGPT.
- DeckShep's hook files have new names. Hooks you already set up keep working, for Rex
  too, and get the new names when you turn them off and on.
- **Before you downgrade:** once a **Queue message** is saved, beta 4 cannot read
  DeckShep's saved settings. It starts from defaults with consent off, for Rex and
  Herdr App too.
- **Before you uninstall:** turn off **Show status** for each app, which also turns off
  its controls. See [Uninstall](UNINSTALL.md).
- The [release record](validation/2026-12-23-1.5.0-beta.5-release.md) lists what was
  tested. Clean-Mac and Intel limits from beta 1 are unchanged.

## 1.5.0 beta 4 — Mac profile for desktop chats

- Adds the **Mac** profile alongside Rex and Herdr App. It gives local coding
  chats in the Claude and ChatGPT desktop apps their own keys, with Next, Page,
  Collapse, Group by app and Attention. It only navigates: row three is blank.
- A new profile shows one key per running app. **Show chats** and **Show status**
  are separate for each app and off until you turn them on. DeckShep never asks
  for Accessibility permission. See [Mac setup](PROFILES.md#mac-profile).
- Herdr App agents can be [grouped by space](PROFILES.md#group-agents-by-herdr-space).
  Hold **Next agent** or **Page** to go backward. Its keys now look and count like
  their Rex counterparts. These changes passed automated tests only.
- **Before you downgrade:** once a Mac setting has been changed or Herdr App
  grouping used, beta 3 and earlier cannot read DeckShep's saved settings. They
  start from defaults with consent off, for Rex and Herdr App too.
- **Before you uninstall:** turn off **Show status** for each app. See
  [Uninstall](UNINSTALL.md).
- Codex status needs the Codex CLI once, to trust the hooks. Codex questions have
  not been confirmed on the deck, and a Codex chat whose folder was deleted can
  say **Ready** while it works.
- Beta 4 is a macOS release. Its source also contains Omarchy fixes, but they have
  not been tried together on an Omarchy machine.
- The [release record](validation/2026-12-23-1.5.0-beta.4-release.md) lists what
  was tested. Clean-Mac and Intel limits from beta 1 are unchanged.

## 1.5.0 beta 3 — Omarchy preview for Linux

- Codex and Claude terminals and desktop windows on Hyprland, through a separate
  OpenDeck plugin built from source. See the [Omarchy guide](OMARCHY.md).
- Rex and Herdr App behavior on macOS is unchanged from beta 2.

## 1.5.0 beta 2 — group agents by Rex session

- Adds a **Group by session** key on row 2, column 4 of the Rex profile. Row 1
  then lists your Rex sessions with their agent count and most urgent state.
  Press one to see its agents, **Back** to return, and **Show all agents** to
  ungroup. It is off by default and appears once Rex has agents in more than one
  session. See [Profiles](PROFILES.md#group-agents-by-rex-session).
- Recognizes the stable Rex app, which beta 1 reported as **Rex offline**.
- Rex setting keys update as soon as a change is confirmed, recover from an
  incomplete first read of a fresh Codex session, and accept more native Codex
  and Claude layouts.
- Herdr App keys no longer show the **On deck** caption.
- Existing identities, profiles and explicit consents are preserved. Beta 1
  cannot read settings saved after grouping is used: after a downgrade it uses
  its defaults with consent off.
- The [release record](validation/2026-12-22-1.5.0-beta.2-release.md) lists what
  was tested. The Herdr App background-editor assertion, clean-Mac and Intel
  limits from beta 1 are unchanged.

## 1.5.0 beta 1 — Herdr App navigation

- Adds the Herdr App profile alongside Rex, with chat/folder agent tiles,
  stable slots, Next, Page, Collapse and Attention. App gestures are tap-only.
- Pane requests require explicit consent and a verified Herdr publisher,
  live socket peer, packaged helper and current command contract. Signed App
  updates are accepted without a version pin. The dot follows App selection;
  acknowledgement does not verify keyboard focus.
- Agent controls will follow later. Herdr App’s bottom row is blank and saved
  provider overrides stay inactive. Rex controls are unchanged. Herdr TUI is
  still source-only. No mod, hooks or code is installed into Herdr.
- Setup and upgrade preserve existing identities, Rex settings and explicit
  consents. See [Herdr App setup](HERDR-APP.md).
- The [native record](validation/2026-11-15-herdr-app-0.1.16-core-0.1.21.md)
  distinguishes passing lifecycle calibration from the failed background-editor
  assertion. The owner authorized publishing this beta with those limits
  retained; no new native keyboard-focus pass is claimed.

- Includes the five reviewed Dependabot updates. All 772 runnable repository
  tests, 61 synthetic Playwright cases and four bundled golden tests passed.
  The installed Rex 0.1.0-preview.19 read-contract smoke passed in a private,
  test-owned server. Native agent control and hardware limits remain unchanged.

Earlier entries describe historical release scopes.

## Rex-only first release — development update

- Zoom has been removed from the deck and inspector action choices. Reviewer
  is now Permissions at the former Home Zoom position; its old key is empty.
  The bank key is now Page without an arrow. Confirm stays in place.
- The deck has one dynamic Home layout. Row 2 is Next agent / Page / Collapse;
  each is hidden when unnecessary. Row 3 contains the selected agent's controls.
  Use the keyboard for extra navigation and prompt actions previously on pages
  2 and 3.
- Release builds ship only the Rex profile. Herdr TUI and Herdr App stay in
  source behind `experimental.herdr` / `experimental.herdrApp`.
- DeckShep never changes a Claude Code or Codex status line. Codex footer setup
  is a read-only check: you enable the session ID in your own footer, and Codex
  keys in Rex show **No footer ID** until you do.
- Claude controls run in hooks-only mode, using press-time process, lifecycle
  and native-view proof instead of a status-line heartbeat. Setup also registers
  PostModelSwitch for the Model caption.
- `configure-claude.js --statusline` is refused. Older setups that chained
  DeckShep's status line keep working and can **Restore your original status
  line**, which keeps the hooks.
- Live validation of the hooks-only fields and flows is pending; see
  [BETA-CHECKLIST.md](BETA-CHECKLIST.md).

## DeckShep identity reset — development update

- Uses `com.kotl3r.deckshep` and `com.kotl3r.deckshep.key`, with new DeckShep
  profile/page/key UUIDs and a matching source folder/installer.
- Older preview profiles must be recreated. Remove Claude hooks through the old
  plugin's original registration before setting up the new plugin. See
  [IDENTITY.md](IDENTITY.md). No consent or setup records transfer implicitly.
- Same-identity backup/restore remains available. Shared cross-version mutexes
  retain their filenames to prevent concurrent settings/clipboard writes.

Earlier preview notes below describe the identities in use at those checkpoints.

## LobeHub agent artwork — development update

- Uses pinned LobeHub static SVGs for the active Codex and Claude providers in both key styles. Removes the copied Codex app PNGs; no runtime icon download or React dependency is added.
- Preserves text/control positions and selection indicators, with centered 104-pixel provider marks. Adds the upstream MIT notice and asset provenance. Provider trademark permissions remain pending; this is not public-release clearance.

## 1.4.0 DeckShep private review — not released

- Renames the product to DeckShep and profiles to Rex / Herdr, with original key-and-crook branding by Everett Kotler. Existing plugin, action, profile and per-key UUIDs, hook paths, consent and settings remain compatible.
- Prepares a free Apache-2.0 release with NOTICE and reserved DeckShep branding. LobeHub SVGs include MIT attribution; provider trademark permission remains pending. The public-release evidence gate still blocks unreviewed release; nothing is published by this checkpoint.
- Isolated native validation from the refactor remains applicable; physical, clean-Mac, Intel execution and launch checks remain open.

# 1.3.4 Claude validation preview — not released

- Claude Model and Effort cycle directly from Home in Rex and Herdr, with session-only application and verified readback. Native defaults, permissions and drafts are preserved; unexpected consent or credit prompts require the keyboard.
- Corrects real Claude NBSP and named-composer layouts, paused-modal heartbeat handling and same-root selection retention. Reduces repeated waiting-key focus checks while retaining exact selection-change refusal.
- Herdr arrows now validate once immediately before input against the exact root/request/prompt body, read stable viewport pairs in parallel, and release the next queued key without a post-arrow scan. Confirm keeps its full preflight and exact selection guard. Bash approval snapshots include the complete styled panel, excluding unrelated chat animations; native padding, line endings and choice-dependent hints are handled without input retries.
- Exact tool IDs survive ID-less permission callbacks only for the same hashed tool input. Missing completion hooks can recover only from native idle/done, a newer fresh heartbeat and a verified empty composer; private lifecycle authority is never rewritten.
- Permission waiting status is CHOICE. Physical approval responsiveness remains a beta gate; Herdr's server-side request polling adds latency.
- Claude's native checkbox layout exposes Toggle and keeps Review → Submit on Home, including the recognized review screen that Herdr reports as done. Stale Review presses cannot submit answers. The native API flow passed; physical validation remains in progress.
- Resolves the OS executable image for bare-name Claude launches such as Herdr, with owner/start-time checks, without trusting argv0 as a path.
- Physical validation is in progress. See [the exact Claude test record](validation/2026-11-07-claude.md). Automated coverage has 36 groups plus eight distribution tests.

# 1.3.3 artwork update — not released

- Replaces the generic Claude spokes with a recognizable filled Claude starburst, centered at 104 × 104 pixels in the background of Claude agent keys at 28% white opacity. Chat/project/status text and the selection dot remain on top.
- The provider artwork is shared by Rex and Herdr. Includes source attribution; native controls are unchanged.

# 1.3.2 development fix — not released

- Restores Rex discovery for existing Codex processes whose executable paths disappear from Rex metadata after a Homebrew upgrade. Resolves only the reported foreground PID using OS owner, start-time and executable checks, then rechecks the pane foreground; a process name alone is insufficient.
- Read-only live discovery finds the two original Codex processes alongside both Claude processes. Agents remain running; no native controls are exercised.
- Installed locally and verified in Stream Deck: two Codex keys followed by two Claude keys; only Stream Deck restarted.
- Adds missing-path, owner/start/PID replacement and shell-refusal regression coverage (35 JavaScript groups; eight distribution tests).

# 1.3.1 development preview — not released

- Separate **Rex Agents** and **Herdr Agents** profiles with pinned controllers and independent selection, banks, pages, connections and opt-ins. Animation and prompt text remain shared.
- Existing Rex profile/layout preserved; the source installer adds only missing profiles and backs up before changing installed files. Bundles include both importable profiles.
- Migrates existing explicit consent, custom prompts and socket preferences. Profile changes discard tracked submissions and reject stale queued controls.
- Installed locally after a full backup; all 64 pre-existing profile files remained byte-for-byte unchanged. Both profiles appear in Stream Deck Preferences; Rex Agents remains selected. Only Stream Deck was restarted.
- 34 automated regression groups and eight distribution tests passed. No live Claude controls or physical keys were tested for this update. See [profiles](PROFILES.md).

# 1.3.0 development preview — not released

- Optional native Claude 2.1.319 metadata hooks/status-line bridge, disabled controls by default, with explicit preview/apply/remove setup.
- Mixed Claude/Codex slots, cycling, Collapse, provider artwork, labels and metadata isolation.
- Guarded Rex picker/session-only apply, waiting/checkbox keys, Interrupt, staged Send and provider-specific Queue/Send-now; scoped Herdr waiting/Interrupt keys.
- Claude permission modes remain keyboard-only, and Herdr composer/model actions remain unavailable.
- 33 automated regression groups and seven distribution tests; no live Claude control or physical validation. No installed-plugin or live-agent changes. See [Claude preview](CLAUDE.md).

# 1.2.1 beta checkpoint — November 6, 2026

Beta 2 adds uninstall instructions to the README, install guide and downloadable bundle, covering the plugin, profile, manual fallback and optional native-setting cleanup. It contains the same plugin runtime as beta 1. Beta 1 remains an immutable checkpoint.

- Merged experimental Herdr support into main alongside the validated Rex baseline.
- Reorganized README and installation/upgrade guides; versioned bundles include source provenance, checksums and archive verification.
- Explicit opt-in thread-ID title matching for daemon-backed Codex, without changing global settings or trusting hook session claims.
- Requires complete unique loaded-ID matching, matching folder, interactive root-thread identity, stable pane/foreground and daemon generation.
- Missing or changed titles clear selection and refuse stale presses, including after restoring the same title. Native turn identities and metadata caches follow the binding generation.
- Live API tests passed for Model, Effort, Reviewer, Plan/Default, restoration, title loss/rebinding, new-chat isolation, a multiple-choice answer, one-time print-only approval, Interrupt and background-terminal Stop in two disposable agents. The installed physical core controls subsequently passed; see HERDR.md for exact coverage and remaining gates.
- Seven distribution regression tests cover archive/default integrity, checksums and installer preflight/upgrade behavior.
- 28 automated groups cover the Rex baseline and the new title resolver and guards. Send, Steer, Queue and prompt staging remain unavailable in Herdr.

# Herdr development build 1.2.0 — November 6, 2026

- Opt-in local Herdr 0.9.5 / protocol 22 backend with explicit session selection and foreground/process/session guards.
- Native Codex controls reuse the guarded daemon path; Herdr focus checks use its API without the clipboard.
- Send, Steer, Queue and prompt staging stay unavailable until a trustworthy composer cursor is exposed.
- Live testing fixed the one-response-per-connection transport, retained known Herdr titles when daemon metadata is unavailable, and strengthened waiting-request guards.
- 27 automated groups cover the Rex baseline and new Herdr transport, routing and controller-switch tests. Live Herdr API discovery, six-agent navigation, closed-slot/Collapse behavior, focus and Zoom passed. Native-control validation is blocked by the tested integration/daemon combination; physical validation remains pending. See HERDR.md.

# Local beta changes — November 5, 2026

- Signal controls with thick inset color accents, full-color live agent keys and a white selection dot.
- One Effort key shows the verified current level and cycles the selected model’s supported levels, wrapping at the end; Plan/Default shows the verified native mode.
- Effort has a brain icon matching the control family. Ready agents now have Zoom in the same third-row position used during running/background work.
- Next agent brings the selected slot's bank into view, including wraparound. Reselection instructions fit on two lines.
- Waits for Codex's native Max/Ultra status-line animation to finish before verifying the selected chat. Error captions remain visible after the hardware warning icon clears.
- Home changes its third row for ready, working, question and permission-request states.
- Stable slots, explicit Collapse, cycling banks/agents and fixed Page/Interrupt positions.
- Complete becomes Ready after two continuous seconds selected; empty slots omit Idle.
- Codex model and reviewer use the existing daemon without restarting running agents.
- Staged Send now verifies input digest, cursor, chat and latest turn before submission; edited or already-submitted drafts are refused.
- A detected focus mismatch clears stale selection and asks for reselection.
- In-app shared preferences, connection/setup status and explicit selected-agent footer setup.
- Incomplete Rex discovery cannot compact away known agent slots.
- Clean universal-helper build, official Elgato validation/packaging and private-state/path audit.

This remains a beta. Core Rex and Herdr hardware workflows passed locally; independent installation, Intel execution, public licensing and artwork redistribution remain outstanding. Nothing is uploaded by the build.

- Interrupt and background terminal cleanup are separate. Verified background-only activity gets a BACKGROUND label and a scoped Stop terminals key. Stale chat/turn/terminal sets are refused; uncertain stop writes are not retried.

- Composer checks isolate the active input block from recent transcript prompts, allowing Steer/Queue and staged Send after short exchanges while still rejecting ambiguous input and stale cursors.

- Larger multi-line key captions and agent labels; agent branding moves into a faint monochrome background watermark to free space for text.
