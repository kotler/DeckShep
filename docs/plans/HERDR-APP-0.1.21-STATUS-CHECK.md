# Plan for a read-only Herdr App 0.1.21 status check

Prepared 2026-12-26. **No native run or installation is authorized by this
plan.** The current release loader must still refuse this pair. This document
adds no reviewed manifest, production record, input capability or consent.

## Proposed pair and provenance

Use App 0.1.21 with a private copy of Core **0.1.21**. This Core matches the
[previously inspected Core](../validation/2026-11-15-herdr-app-0.1.16-core-0.1.21-artifacts.json)
byte for byte. The installed active Core bundle reports 0.1.23. Exclude it
from this trial. No running pair was inspected or inferred.

- The official App tag [v0.1.21](https://github.com/herdrdev/herdr-app/tree/4e6c8b3b3a146925aeae9069d4c06d328c2c44a1)
  points to `4e6c8b3b3a146925aeae9069d4c06d328c2c44a1`.
  [Cargo.toml](https://github.com/herdrdev/herdr-app/blob/4e6c8b3b3a146925aeae9069d4c06d328c2c44a1/Cargo.toml)
  reports 0.1.21. The [Core client](https://github.com/herdrdev/herdr-app/blob/4e6c8b3b3a146925aeae9069d4c06d328c2c44a1/src/hc.rs)
  treats [0.1.11](https://github.com/herdrdev/herdr-app/blob/4e6c8b3b3a146925aeae9069d4c06d328c2c44a1/distribution/core-version)
  as the minimum. That minimum does not verify this pairing.
- The existing review records Core source `1b0393f80c35b1dae34f37934d33d0144a8fc8d7`.
  Source-to-binary reproducibility remains unestablished for both programs.
- Static checks on arm64 used the release loader's trusted inventory and strict
  signature checks. Both original bundles passed the identifier, Apple anchor
  and Developer ID team `2W9652Q7QR` checks. Their inventories stayed unchanged
  through verification. No staged copies or running processes were checked.

| Static evidence | App 0.1.21 | Core 0.1.21 |
| --- | --- | --- |
| Bundle identifier | `dev.herdr.app` | `dev.herdr.core` |
| arm64 CDHash | `74759892d7e18be113f2a340756e68e493132e4a` | `0ceca91b0c34d921df4d82e82026e3d400e73730` |
| Executable SHA-256 | `d44dc7ed06d02e92eac0ff33d62f2ff59221e3f01280c5bfda31709f33bcdbff` | `8df48976b421aa60c0508e0807017f1cea75ca8d6ef43dd8d439786b3724e929` |
| Plist SHA-256 | `2f2fe545c51941faa8cc36db1b88346f2fbe8b494574171c90eb0f286fc12748` | `0f861763b82b1a12ddece52c1c2530e30cfa7a719f292cca329fbf22bb873a9a` |
| Tree SHA-256 | `4af679418c1ec4b3f2302fc0ee3484596fe73db8d5388d771807a98056f68995` | `e392da316448fb5bf07c58bb610beb136c8fcdaaaf2d225b166d16ad5a4ae4f2` |

Peer helper protocol 2, SHA-256
`358e58767c775833ee27af88e33485f7a3a06bac8c9b5b2801228f80e0058be5`.

## Before any launch

1. Review changes from the last reviewed App source. Check the
   [control socket](https://github.com/herdrdev/herdr-app/blob/4e6c8b3b3a146925aeae9069d4c06d328c2c44a1/src/control.rs),
   status projection, startup handoff, overrides for
   [Core discovery](https://github.com/herdrdev/herdr-app/blob/4e6c8b3b3a146925aeae9069d4c06d328c2c44a1/src/core_bin.rs)
   and [updates](https://github.com/herdrdev/herdr-app/blob/4e6c8b3b3a146925aeae9069d4c06d328c2c44a1/src/update.rs).
   Check all executable, network, preference and filesystem effects against
   the existing release policy. Stop on a gap.
2. Review a separate test-only status scenario **before** the normal
   `calibrate()` dispatch in `harness.cjs`. An after-scenario callback is too
   late. Exclude both calibration focus requests and `releaseScenarios()`.
   Fixture-test refusal of focus, input, attachments and unowned endpoints.
   Keep the [release harness](../../tests/live/APP-CALIBRATION.md) gates,
   artifact validation, containment probe and cleanup intact.
3. Stage exact whole bundles with the existing release artifact inspector.
   Recheck original and copy signatures, inventory, hashes and helper.
   Independently review the exact candidate report digest before allowing
   this pair in the test loader. Refuse substitutions and mixed pairs.
4. Obtain fresh owner approval for this exact pair and read-only scenario.
   Require `ASW_LIVE=1`, `ASW_LIVE_AUTHORIZATION=test-owned-only`,
   `ASW_LIVE_HERDR_APP=1`, `ASW_LIVE_HERDR_APP_RELEASE=1` and a private
   `ASW_HERDR_APP_RELEASE_ARTIFACTS` directory. Refuse CI, existing
   sessions and preexisting sockets.

## Proposed isolated trial

Use a private HOME, App home, Core session, loopback feed without payloads,
fixed test shell and deny-by-default Seatbelt policy. Verify direct child
identity, start times, executable hashes and connected peer identity before
and after reads. Observe the updater interval. Stop on any ambiguity.

Create only disposable status reporters with fixed OSC 7501 permission and
question cases. Mark them synthetic. Compare App and bracketed Core evidence
for local address, provider, waiting state and kind. Never collect message
text. Record only match results, frame words, intervals and refusal reasons.
Measure both profiles across repeated 750 ms polls and 250 ms redraws.
Check uninterrupted approval while evidence is fresh, fallback on expiration
or disconnect and recovery only with a new match. No navigation or answers.
Require verified descendant shutdown, socket cleanup and unchanged tracked
settings fingerprints. Retain the existing failure handling.

## Separate future decision

A later owner-approved trial could use Stream Deck's built-in virtual deck
and fresh test-owned Codex and Claude sessions on the least expensive suitable
models available then. Review costs, credentials, installation and isolation
separately first. Never use existing sessions. This would test status display
only. Claude answer controls, provider input and release approval remain out
of scope. The [previous navigation failure and delayed Core input](../validation/2026-11-15-herdr-app-0.1.16-core-0.1.21.md)
remain unresolved.
