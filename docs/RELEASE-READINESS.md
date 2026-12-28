# Public-release readiness

DeckShep is being prepared for a free, Apache-2.0 release. No public repository,
release or Marketplace submission is created by this preparation. Source is
maintained in `kotler/DeckShep`; visibility changes require owner authorization.
The DeckShep name and key-and-crook logo are reserved under [TRADEMARKS.md](../TRADEMARKS.md).

## Mechanical gate

`npm run release:check` validates `release/readiness.json`. It intentionally fails
until the owner records evidence for the exact version. Never mark a review
complete based on fixture results, a draft or an unanswered request.

- Product and version must match root `package.json` exactly.
- Apache-2.0 metadata and the SHA-256 of `LICENSE` must match; `NOTICE` and
  `TRADEMARKS.md` must be present.
- The pinned LobeHub revision, provenance hash and the two SVG/license hashes
  must match the vendored files. Both records must state trademark permission
  as **pending**. MIT covers the SVG code; it does not grant provider trademarks.
- Launch validation must name this version and have an owner-verified review,
  calendar date and a nonempty, repository-local evidence file.
- GitHub Issues is the sole public beta support channel. Record the approved URL,
  review date and local evidence after verifying the tracker opens while signed out.

Evidence paths must resolve to regular files inside the repository without
symlinks. Record only privacy-safe summaries, not credentials, private mail or
terminal transcripts. The gate checks records mechanically; it does not establish
legal clearance or completion of physical testing.
Marketplace eligibility is reviewed separately. Provider trademark permission is still pending when it passes.

## Open validation and distribution work

[The beta checklist](BETA-CHECKLIST.md) remains the source for physical and
independent checks: Claude controls/questions/approvals on hardware, mixed-agent
navigation, hook lifecycle and custom bindings, a clean Mac install and upgrade, Intel
execution, optional signing/notarization and cleanup fingerprints. Do not claim
these passed from fixtures or a universal build. Version 1.6.1 ships the Rex, Herdr App and Mac profiles. Herdr App input controls
and Herdr TUI distribution remain deferred. The App 0.1.16 / Core 0.1.21 native
record includes a failed background-editor assertion. Preserve that open item
when reviewing exact-version launch evidence.

The owner approved launch validation for the 1.4.0 Rex beta and selected
`kotler/DeckShep` Issues. Signed-out access was verified on November 12, 2026. Before publishing a release,
the owner must enable private vulnerability reporting, review the snapshot audit
and downloaded artifact, and authorize publication separately. GitHub Releases
and a **free** Marketplace listing are the intended channels. Marketplace AI-use
disclosure, eligibility, public support/privacy URLs and final media still need
owner review; see [MARKETPLACE.md](MARKETPLACE.md).

Local beta packaging remains available without changing any pending approval.
Stable packaging requires `--release` and a clean source commit; the workflow
uses the same evidence gate and creates drafts only. See [RELEASING.md](RELEASING.md).

## 1.5.0 beta 1 publication decision

On November 15, 2026 the owner explicitly requested tagging and publishing after
merging the navigation release and Dependabot updates. That direction records
exact-version beta publication approval in `release/readiness.json`; it does not
turn the disclosed Herdr background-editor failure, hardware, clean-Mac or Intel
checks into passes. Private vulnerability reporting was enabled and verified
through GitHub’s API before publication. The prepared artifact and source audits
passed. See [the release evidence](validation/2026-11-15-herdr-navigation-release-prep.md).
Marketplace submission and provider trademark permission remain separate.

## 1.5.0 beta 2 publication decision

On December 22, 2026 the owner merged session grouping and asked to “cut a
release”. The exact-version 1.5.0 record in `release/readiness.json` is unchanged
from beta 1. The workflow builds a draft; the owner reviews it before it is
published. See [the release record](validation/2026-12-22-1.5.0-beta.2-release.md).

## 1.5.0 beta 4 publication decision

On December 23, 2026, after checking the Mac profile on their own deck, the owner
asked to merge it, prepare a beta “for mac os support” with a README update and
release notes, and “release tag and publish”. The exact-version 1.5.0 record in
`release/readiness.json` is unchanged from beta 1. The Mac profile's evidence is
its [deck record](validation/2026-12-23-mac-profile-deck.md). See
[the release record](validation/2026-12-23-1.5.0-beta.4-release.md).

## 1.5.0 beta 5 publication decision

On December 23, 2026, after trying row three on their own deck, the owner asked about
a new beta and agreed to prepare it once row three merged. The exact-version 1.5.0
record in `release/readiness.json` is unchanged from beta 1. The workflow builds a
draft; the owner reviews it before it is published. See
[the release record](validation/2026-12-23-1.5.0-beta.5-release.md).

## 1.6.0 beta 1 publication decision

On December 24, 2026, after trying this code on their own deck and approving its last
two pull requests, the owner asked to “prep beta 1.6.0 release, create release notes,
update README, tag build, publish”. That direction records exact-version beta publication
approval in `release/readiness.json`. It does not turn the open Herdr App, clean-Mac or
Intel checks into passes. See
[the release record](validation/2026-12-24-1.6.0-beta.1-release.md).

## 1.6.0 beta 2 publication decision

On December 24, 2026 the owner asked to merge pull request 78 and “then cut a 1.6.0
beta 2 release with the recent changes”. The exact-version 1.6.0 record in
`release/readiness.json` is unchanged from beta 1. The open checks stay open. See
[the release record](validation/2026-12-24-1.6.0-beta.2-release.md).

## 1.6.0 beta 3 publication decision

On December 26, 2026 the owner asked to “cut and publish a new 1.6.0 beta”. The
exact-version 1.6.0 record in `release/readiness.json` is unchanged from beta 1. The open
checks stay open. See
[the release record](validation/2026-12-26-1.6.0-beta.3-release.md).

## 1.6.1 beta 1 publication decision

On December 27, 2026 the owner asked, once pull request 101 is merged, to “cut a new 1.6.1
beta release”. That direction records exact-version beta publication approval in
`release/readiness.json`. The owner also chose to leave the Herdr **Approve** label out,
because the check that [ADR 0008](adr/0008-herdr-app-navigation-release.md) asks for has not
been done. The open checks stay open. See
[the release record](validation/2026-12-27-1.6.1-beta.1-release.md).
