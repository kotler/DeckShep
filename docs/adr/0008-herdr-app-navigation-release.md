# 0008 — Herdr App navigation release

Status: accepted scope, 2026-11-15. Release preparation is authorized; publishing
and exact-version launch approval remain owner actions. In the Mac profile, opening
agents starts on for new users since [ADR 0013](0013-recommended-mac-settings.md). The
Herdr App profile keeps its own consent, off.

## Decision

Version 1.5.0 packages **Rex** and **Herdr App**. Herdr TUI remains an
experimental source build. This supersedes the Rex-only distribution policy
and the experimental-only App composition in ADRs 0004 and 0007. Their input,
identity and verified keyboard-focus limits still apply.

The App profile provides the App-reported agent roster, selection dot, stable
slots and agent/Next/Page/Collapse/Attention navigation. Tiles show chat name
when available, folder and reported state. Agent, Next and Attention presses
select on the deck or send one consented plain pane request. Page and Collapse
are local. App selection changes reveal the target
bank once, preserving later Page browsing.

The third row defaults to blank. Model, Effort, Permissions, Mode, Interrupt,
question handling and all other provider input remain deferred. Saved preview
provider/input choices round-trip for compatibility but project to disabled
runtime settings. The controller never routes those overrides to provider
input. No Herdr mod is shipped or installed. Rex behavior stays unchanged.

### Amendment, 2026-12-22: Rex navigation parity

The owner asked for the App profile to match Rex's navigation, grouping by space
instead of session. This replaces the original taps-only rule.

- Row 2, column 4 toggles `herdrAppGroupBySpace`, an App preference that is off
  by default. Opening a space, Back and the toggle are local and grant nothing.
- Holding Next requests the previous agent; holding Page pages back. The hold's
  target is captured at key-down. It uses the same permit, ranking check on a
  fresh read, arming delay and single send as Next, and its one-second deadline
  still runs from key-down, so a hold has about half of it left when it fires.
- A finished agent selected in Herdr for two seconds reads as Ready, using Rex's
  completion rule. Attention's ranking check on the fresh read applies the same
  seen set, which only relabels an agent that is still finished. A deck-only
  choice does not count, and retiring the App source forgets what was seen.
- The third row stays blank and provider input stays deferred.

### Amendment, 2026-12-24: bring Herdr App forward from the Mac profile

The owner tried Herdr agents in the Mac profile and found that a press switched the
pane while the app stayed behind other windows. In the Mac profile only, a press now
does two things in order, under the same **Allow plain focus requests** consent:

1. It sends the one plain pane request, as before.
2. After Herdr acknowledges it, DeckShep asks macOS to open the app bundle of the
   process that it verified on the socket, as it does for Rex.

The second step has its own single-use lease and repeats every check, so a changed
key, pane, process or consent stops it. Neither step is retried. A lost or refused
request never brings the app forward. This still does not establish keyboard focus:
the dot moves only when that process is in front and reports the pane as selected.
Herdr's own `raise` command stays unused. The Herdr App profile is unchanged.

### Amendment, 2026-12-24: read and navigate under a Herdr notice

When an agent finishes behind another app, Herdr shows a notice for about five
seconds and lists it as an overlay named `toast`. DeckShep refused any overlay, so
every Herdr key lost its status just as an agent finished.

An overlay named exactly `toast` no longer refuses the read. Keys keep their
status, the dot keeps following the selection, and a consented press may send its
one plain pane request. This applies to the Herdr App and Mac profiles. Any other
name, an unnamed overlay, a float or a reported error still refuses both. A notice
from a Herdr mod with another name is refused too. Every other check is unchanged.

### Amendment, 2026-12-26 — Read-only approval labels

The App reports one waiting state, `blocked`. On an individual agent key only,
DeckShep may replace **Waiting** (Herdr App) or **Asking** (Mac) with **Approve**.
The App alone supplies the roster, names, selection, state and Attention order.
The word changes no press target, guard, permit, capability or consent. Row three
stays blank. Answering Claude requests remains deferred.

Both profiles use the Herdr App profile's existing optional Core readback switch
and explicit socket. Each uses its own read-only client. Mac requires Herdr
agents to be shown and the same App data folder. It keeps its own navigation
settings. No endpoint search, new default or migration is involved.

- Check one `terminal.list` between two `server.status` reads on one validated
  connection. Project only local address, status state, kind and provider.
  Never use message text. Keep the inspector count separate from the roster.
- Require a unique local address on both sides, a live Core terminal, the same
  recognized provider after normalization, `blocked` on both sides and explicit
  Core kind `permission`. Any ambiguity or missing evidence keeps the App word.
- Publish the App observation immediately. Neither polling nor pressing waits
  for Core. Drop late, failed, expired or disconnected reads. A new observation,
  changed endpoint, suspension, revocation or retirement invalidates the label.

A local address such as `t2` is unique only within one Core. Two Cores can
report the same address, provider and waiting state. A wrong word is possible
even when these checks pass. This match proves no connection binding and
cannot authorize a command. Before release, separately authorize a read-only
check against test-owned Herdr to verify the reported fields and timing.

On 2026-12-27 the owner chose to leave the word out of 1.6.1 beta 1, because that
check has not been done. The packaged plugin therefore never passes
`herdrApprovalLabels`, and Core supplies only the terminal count in setup. The
code and its tests stay. After the check, set it in `src/plugin/dependencies.ts`
and describe the label in the user guides and the inspector.

## Navigation trust and updates

The production factory uses the native descriptor-based peer session and the
exact packaged helper hash. It checks endpoint ownership and permissions,
retains kernel peer identity through the reply, reads the connected executable
and plist and verifies the matching live code-signing hash against Herdr’s
Developer ID (`dev.herdr.app`, team `2W9652Q7QR`). It accepts signed updates
without pinning a marketing version. A changed or unknown command contract
refuses a request. Test/preview factories cannot be selected by preferences,
host messages or environment variables and remain denied by package audits.

Plain requests retain their separate default-off consent, key-down target,
350 ms arming delay, queue expiry, pane/terminal/selection/ranking checks,
endpoint generation and single-use lease. A native request is sent once with
bounded preflight. A lost reply reports uncertainty and is never retried.
Acknowledgement establishes a request, not OS keyboard focus. App-reported
identity cannot grant provider capabilities; `backendCapabilities['herdr-app']`
therefore remains empty.

The owned App home must be private with no ACL. A recreated socket may keep
Herdr’s mode 0755 when owner and link checks pass. Parent checks remain strict;
DeckShep never changes permissions. The next poll revalidates the replacement.

## Settings, packaging and upgrade

Use the existing App profile/page/key IDs. Production enables the existing v3
codec, preserving v1/v2 Rex and TUI preferences and previous v3 App settings.
App focus consent never inherits from another profile, readback or input flag.
The explicit v2 rollback projection preserves Rex/TUI settings; an exact App
rollback requires the recorded backup. No setup or migration runs implicitly.

Release archives include both profiles, fresh empty App connection settings,
all consents off, a pinned peer helper and no test factory, mod or prototype
runtime. The temporary-home installer test checks that a missing App profile is
added while customized Rex keys, config and hook records survive.

## Evidence and remaining release checks

[App 0.1.16 / Core 0.1.21 native validation](../validation/2026-11-15-herdr-app-0.1.16-core-0.1.21.md)
records passing isolated lifecycle calibration, request acknowledgements,
stale-target refusal, restart/reconnect, cleanup and settings preservation.
The full live virtual-deck navigation case failed its background-editor
assertion with Chrome frontmost. The activation cause is unresolved. It must
remain visible in launch review; no native end-to-end or hardware pass is
claimed from fixtures or the standalone calibration.

The separate Model prototype changed a real offline Codex setting, but Core
also delivered queued input after expiry and writer closure. That evidence
grants no released input capability. See the [deferred controls plan](../plans/HERDR-APP-MODEL-PRODUCTION-PLAN.md).

Automated merge checks and universal packaging are recorded in the
[1.5.0 preparation record](../validation/2026-11-15-herdr-navigation-release-prep.md).
Exact-version launch approval, physical navigation/profile switching, clean-Mac
installation and Intel execution retain their own checks. No owner verification
is inferred from this scope decision.
