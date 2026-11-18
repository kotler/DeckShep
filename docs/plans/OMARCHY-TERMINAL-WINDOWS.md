# Omarchy terminal window navigation

*Proposal · November 17, 2026*

Pin two already-open terminals to the MK.2. From a browser on another workspace, press a key to focus its terminal, then press **Back** to return to the browser. This should work with two windows of the same emulator and with different emulators. An ordinary shell is enough to exercise the entire workflow. Herdr, tmux and agent hooks are optional later integrations.

## First profile

Use the five top-row keys as fixed, manually assigned slots. The prototype keeps pins in memory for the current desktop session.

| Gesture | Behavior |
| --- | --- |
| Tap an empty **Pin window** slot | Capture the foreground top-level window shown by the latest observation. Check that it is still active before committing the pin. Show its application and workspace. Pinning the same window twice points out its existing slot. |
| Tap an occupied slot | Bring that exact window forward on its current workspace and monitor. Moving it preserves the pin. Mark it focused only when Hyprland reports it active. A tap on an already-focused window preserves the return destination. |
| Hold an occupied or **Closed** slot | Clear that slot once and suppress the tap on release. Other windows keep their key positions. A closed window leaves a **Closed** tile until the user clears it. |
| Tap **Back** | After a confirmed jump, remember the previously active window, including a browser or editor. Offer one return while the destination is still active and the origin is still live. A manual focus change cancels that return. |

The first profile operates on the outer window even when it contains tabs or splits. Use a visible shape for focus and text for closure. Keep raw window titles, terminal contents and project paths out of labels and diagnostics by default. [Key rendering conventions](../agents/architecture.md)

## Identifying and focusing the window

The planning machine has Omarchy 4.5.0 and Hyprland 0.56.2. In that Hyprland release, each new window receives a counter-based ID and client JSON exposes it as the hexadecimal string `stableId`. Hyprland also supports the exact window selector `stableid:`. Bind a pin to **compositor instance + stable ID**. Two windows can share a PID, title and working directory, and a fresh compositor can issue the same ID again. [Window ID allocation](https://github.com/hyprwm/Hyprland/blob/v0.56.2/src/desktop/view/Window.cpp) · [Client JSON](https://github.com/hyprwm/Hyprland/blob/v0.56.2/src/debug/HyprCtl.cpp) · [Upstream focus-by-ID test](https://github.com/hyprwm/Hyprland/pull/14984/files)

Run the controller in the signed-in user's graphical session. Subscribe to Hyprland's event socket and read `hyprctl -j clients` and `hyprctl -j activewindow` for that instance. Use window, workspace and monitor events to refresh a bounded snapshot. Events arriving during a read schedule another refresh. Reconnect invalidates pending presses. Rebuild the snapshot before enabling surviving pins on the same instance. A new instance or a controller restart starts with empty slots. [Hyprland IPC](https://wiki.hypr.land/ipc/)

At key-down capture the displayed window, slot revision, host appearance and compositor generation. Just before dispatch, recheck those values and the live window. A missing or malformed stable ID disables focus. Send a single focus request with the validated stable-ID selector to that instance. A stale target gets **Press again**. A lost reply gets **Focus unknown** and consumes the press. The focus marker follows the observed active window. Establish **Back** only when a bounded check confirms the requested transition. Preserve the 350 ms arming delay after a control changes and the two-second queue expiry. [Press handling](../../src/app/controller.ts) · [Delivery contract](../adr/0002-guard-pipeline-and-single-deliver.md)

## Changes in DeckShep

- Add a typed window reference and pin/return state under `src/domain`. The existing terminal contract returns agent snapshots with required session and pane fields. Keep the window reference explicit through the guarded focus path in `src/app/delivery.ts`. The current permit key omits the optional `window` field. Bind a window-focus permit to the full compositor instance and stable ID, consume it once at dispatch, and cover two windows owned by one process. [Target types](../../src/domain/types.ts) · [Permit matching](../../src/guards/pipeline.ts) · [Guarded delivery](../../src/app/delivery.ts)
- Put compositor reads and focus behind a Hyprland adapter. Give the controller the same interface for synthetic observations and recorded focus requests in tests. Both deck and future keyboard commands should enter through the same controller. Reuse the existing press gestures, key specifications and host frames. [Press gestures](../../src/app/press-gesture.ts) · [Key specifications](../../src/render/spec.ts) · [Host frames](../../src/app/host-frame.ts)
- Try OpenDeck as the Linux MK.2 host. Its project lists the MK.2 and Stream Deck SDK plugins. DeckShep's current manifest targets macOS and its build compiles Swift helpers. Plan a Linux preview entry point and profile with their own settings scope. Qualify registration, key events, image rendering and disconnect behavior before choosing the shipping format. [OpenDeck](https://github.com/nekename/OpenDeck) · [Device list](https://github.com/nekename/OpenDeck/wiki/0.-FAQ) · [Current build](../../scripts/build.mjs) · [Profile identity rules](../IDENTITY.md)

## Implementation checkpoints

| Order | Work | Acceptance |
| --- | --- | --- |
| 1 | Build pin, focus and unpin through the virtual host with a synthetic compositor. | Pin two windows sharing a PID and title. Move one to another workspace and focus it by the original ID. Close it between key-down and dispatch and replace it at the same address. The old press sends zero requests. |
| 2 | Add the Hyprland adapter and **Back**. | In an isolated compositor, start in a browser, jump to each terminal across workspaces and monitors, and return to the original browser window. Check two same-emulator windows and a second emulator. Verify the active ID after each jump. Exercise a closed origin, a compositor restart with reused IDs, and a lost focus reply. |
| 3 | Connect the Linux profile to OpenDeck. | On a physical MK.2, pin and focus two already-open terminals. Verify one action per tap or hold, the active-window marker, and cancellation on profile switch or disconnect. Compare against the virtual host for redraws and key feedback. |

Start with checkpoint 1. Its deliverable is a repeatable key-press trace with the exact requested window ID and request count. Include a press before arming, an expired queued press, and a key that disappears before release. Each must produce zero focus requests. The native and hardware checkpoints need a separately authorized run with test-owned windows and sessions. [Virtual host](../../tests/e2e/README.md) · [Live test rules](../../tests/live/README.md)

## Agent status and panes

Once window navigation works on the desk, add an opt-in way to bind one agent session to a pinned window. Verify the window-to-session association even when several windows share an emulator process. A current, unambiguous report can supply **Waiting** and feed the existing **Attention** ranking. Missing or stale evidence leaves the tile usable for window navigation. A global shortcut can invoke the same Attention action as the deck. [Attention ranking](../../src/domain/navigation.ts) · [Current Codex hook assumptions](../CODEX-HOOKS.md)

An emulator, tmux or Herdr integration can later select an individual tab or pane. **Interrupt** and approval controls need independent evidence for the current session and turn or request, plus the existing guarded input path. Qualify each action separately. [Capability policy](../adr/0003-capability-gated-controls.md)
