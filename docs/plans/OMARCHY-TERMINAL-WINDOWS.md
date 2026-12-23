# Automatic agent discovery on Omarchy

*Native focus, Back, gaps and Collapse passed on Hyprland. Real Codex and Claude questions and permission requests passed the Waiting and Attention checks in Foot. The owner confirmed first-row terminal focus and Back on the physical MK.2. A second emulator, a native three-agent trip across deck pages and the full hardware workflow still need qualification. [Build and setup](../OMARCHY.md) · [Native focus results](../validation/2026-11-19-omarchy-focus.md) · [Provider Waiting results](../validation/2026-11-20-omarchy-waiting.md)*

Enable DeckShep once for each CLI, then launch `codex` or `claude` as usual in ordinary terminal windows. DeckShep discovers agents already running at startup and agents launched afterward. Each verified window gets a Stream Deck key automatically. From an editor or browser, press a key to reach its agent. After visiting several agents, one **Back** press returns to the window where the trip began.

**First proof.** Run two sessions of the same CLI in the same repository, in separate windows of the same terminal emulator. Leave the first idle while DeckShep starts and launch the second afterward. Both keys must appear through automatic matching, and each press must focus the correct window. For daily use, both Codex CLI and Claude Code must also pass the **Waiting** workflow.

## What earns a key

| What DeckShep can verify | What the user sees |
| --- | --- |
| An opted-in agent is running, but its window is uncertain | **Page** includes it in the total and shows a count such as **1 unmatched**. The session gets a slot when discovery can match it to one live window. |
| The agent belongs to a particular top-level terminal window | A focus key for that window, wherever it moves across workspaces and monitors. The focus marker follows Hyprland’s observed active window. |
| The matched agent has a current, explicit blocking question or approval, and one press can bring that request into view | A **Waiting** badge with a shape cue. The key is eligible for **Attention**. |
| The matched agent has a verified error or a newly finished reply | **Error** or **Done** with its own color and shape. Attention visits an error before a completion. |

A finished reply ending in a question mark counts as a completed turn. Its **Done** state can qualify for Attention when no other window has a higher-priority alert. A verified outer window with a request in a hidden tab or pane gets ordinary window focus until DeckShep can reveal the requesting view. The user answers at the keyboard. An individual tab, tmux pane or Herdr pane can gain navigation support later through its own verified integration. [Capability policy](../adr/0003-capability-gated-controls.md)

## Stable keys, gaps and Collapse

Show five windows per page. A newly matched window appends to the roster. Its slot follows that window when it moves, when its title changes and when a different CLI starts there. An idle CLI keeps a live key. A confirmed agent exit to the shell or window closure leaves a gap. A replacement agent verified in the **same live window** reclaims its slot before Collapse, with a fresh session binding.

| Event | Page 1 | Page 2 |
| --- | --- | --- |
| Five agent windows are matched | A · B · C · D · E | — |
| B exits, then F starts in a different window | A · **gap** · C · D · E | F |
| The user presses **Collapse** | A · C · D · E · F | — |

**Page** browses the deck while desktop focus stays put. The third key in row two shows **Fixed** or **Dynamic**. Hold it for half a second to switch modes. In Fixed mode, **Collapse** appears on that key when there is a gap. A tap refreshes discovery, removes confirmed gaps, preserves the order of surviving windows and brings the page number back into range. Dynamic mode applies the same compaction after discovery. An unmatched surviving slot postpones compaction. After compaction, a later agent in the vacated window appends like a new arrival. A window recreated by the same emulator has a new identity. [Omarchy roadmap](../ROADMAP.md) · [Window navigation tests](../../tests/integration/omarchy-windows.test.js)

Show the provider and a short project name when available. Give otherwise identical captions stable suffixes such as **API 1** and **API 2**. If the first closes, the survivor stays **API 2**, even after Collapse moves its key. An optional user-chosen name overrides the automatic caption. Scope names and suffixes to the window so a new occupant of a physical key gets its own label. [Existing caption lookup](../../src/domain/labels.ts) · [Key rendering conventions](../agents/architecture.md)

## Attention and Back

**Attention** uses Rex’s priority order for other reachable windows. Visit waiting questions and permissions first, then errors, then finished replies. Within the highest available priority, advance from the last confirmed visit in stable deck order and reveal the destination’s page. With A, C and F waiting, successive presses can visit A → C → F → A. Visiting keeps a waiting badge lit until the request clears. Two seconds of focus acknowledges the specific finished turn. Recheck the displayed target and event identity at dispatch. A stale press asks for a fresh press. [Shared Attention ranking](../../src/domain/navigation.ts)

**Back** remembers the active window before the first confirmed deck jump. Editor → A → F → **Back** returns to the editor. Agent keys and Attention share that return destination across pages. Page, Collapse and tapping an already-focused window preserve it. A manual focus switch ends the trip. A closed origin disables Back. A successful return consumes it.

## Linux integration

1. **Match sessions to windows.** For startup discovery, test a live provider inventory or revalidate active records from the opted-in hooks. Reconcile subsequent lifecycle events. Investigate which terminals expose a read-only link from each top-level window to its terminal device and foreground process. Verify that link against the provider session, process owner and start time. One emulator process can own two windows with the same title and project. On missing or ambiguous evidence, update the unmatched count and reconcile again as evidence arrives.

   Existing Claude hooks and Codex thread flags can report blocking activity. Their current pane and process checks need a Linux equivalent before they can qualify a badge. [Claude request events](../../src/agents/claude/state.ts) · [Codex waiting flags](../../src/app/herdr-session.ts) · [Current Codex binding](../CODEX-HOOKS.md) · [Claude process checks](../CLAUDE.md#hooks-only-mode)
2. **Track the desktop.** Run in the signed-in user’s graphical session. On the planning machine, Hyprland 0.56.2 on Omarchy 4.5.0 exposes a hexadecimal `stableId` and an exact `stableid:` selector. Key each window by compositor instance and stable ID. Use the event socket to refresh bounded `clients` and `activewindow` observations, including events received during a read. On reconnect, invalidate pending presses and recheck the roster against the live instance. On controller or compositor restart, rebuild from live sessions. Keep diagnostics to bounded counts and reason codes. Omit prompts, transcripts, raw window titles and private paths. [Window ID allocation](https://github.com/hyprwm/Hyprland/blob/v0.56.2/src/desktop/view/Window.cpp) · [Client JSON](https://github.com/hyprwm/Hyprland/blob/v0.56.2/src/debug/HyprCtl.cpp) · [Focus by stable ID](https://github.com/hyprwm/Hyprland/pull/14984/files) · [Hyprland IPC](https://wiki.hypr.land/ipc/)
3. **Guard each press.** Carry a typed window reference through the existing guarded delivery path. The current permit key omits the optional window field. Bind a focus permit to the compositor instance, stable ID and displayed action. At key-down capture the host appearance, slot revision, generation and applicable agent binding or request. Recheck just before dispatch, including the 350 ms arming delay and two-second queue expiry. Consume the permit once. A lost reply yields **Focus unknown** and another attempt requires a fresh press. Confirm the target through a fresh active-window observation before recording a visit or Back origin. A reused slot, replaced session or changed request invalidates its old press. [Target types](../../src/domain/types.ts) · [Permit matching](../../src/guards/pipeline.ts) · [Guarded delivery](../../src/app/delivery.ts) · [Delivery contract](../adr/0002-guard-pipeline-and-single-deliver.md)
4. **Connect the MK.2.** Reuse DeckShep’s key rendering and host frames. Try OpenDeck with a Linux preview entry point and profile. The current macOS build compiles Swift helpers. Qualify host registration, key events, image rendering and disconnects on Linux before choosing the shipping format. [Host frames](../../src/app/host-frame.ts) · [Current build](../../scripts/build.mjs) · [Profile identity rules](../IDENTITY.md) · [OpenDeck](https://github.com/nekename/OpenDeck) · [Supported devices](https://github.com/nekename/OpenDeck/wiki/0.-FAQ)

## Implementation checkpoints

| Checkpoint | Evidence to collect |
| --- | --- |
| 1. Automatic discovery and focus | Drive the first proof through the virtual host, then an isolated Hyprland session with one supported CLI and emulator. Include the shared-emulator-PID case. Check the actual active window ID after each press. Exercise an initially unmatched session becoming matched, a window moving, and a window being replaced between key-down and dispatch. |
| 2. Stable deck navigation | Reproduce the gap table, a same-window CLI replacement before and after Collapse, duplicate labels, and an incomplete discovery refresh. Check that a press from an old key appearance produces zero focus requests. |
| 3. Daily use with both CLIs | Qualify Codex CLI and Claude Code individually and together, including across two terminal emulators. Exercise a visible question, approval, ordinary completion, hidden tab and resolved request. From an editor, cycle through three waiting agents across two pages and return to the original editor with one Back press. |
| 4. Physical MK.2 | Repeat the daily workflow using OpenDeck on the desk. Verify label legibility, the observed focus marker, one action per press, cancellation on profile disappearance, and recovery after reconnect. Record the host, emulator and provider versions exercised. |

Fixture, native and physical results should be recorded separately. Native and hardware checks use test-owned sessions and the repository’s live-test authorization rules. [Virtual host](../../tests/e2e/README.md) · [Live test rules](../../tests/live/README.md)
