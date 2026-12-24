# DeckShep documentation

DeckShep’s public beta targets the 15-key Stream Deck MK.2 with agents running in Rex. Start with the guide for your task.

| Task | Start here |
| --- | --- |
| Install, configure or remove DeckShep | [Installation](INSTALL.md), [older preview identity](IDENTITY.md), [uninstall](UNINSTALL.md) |
| Understand the physical keys | [Profile and key map](PROFILES.md), [compatibility matrix](COMPATIBILITY.md) |
| See proposed features for the deck | [Product roadmap](ROADMAP.md) |
| Configure agent integrations | [Codex optional hooks](CODEX-HOOKS.md), [Claude controls and optional hooks](CLAUDE.md) |
| Troubleshoot or share diagnostics | [Support](SUPPORT.md), [privacy](PRIVACY.md) |
| Work on the next beta | [Current Rex beta plan](plans/REX-BETA-PLAN.md), [physical checklist](BETA-CHECKLIST.md) |
| Prepare a distribution | [Release readiness](RELEASE-READINESS.md), [release procedure](RELEASING.md), [release notes](RELEASE-NOTES.md), [Marketplace](MARKETPLACE.md) |
| Work on an experimental backend | [Herdr TUI](HERDR.md), [Herdr App](HERDR-APP.md), [private preview](HERDR-APP-LIVE-PREVIEW.md), [hardware checks](HERDR-APP-HARDWARE-TEST.md) |

## Where decisions and evidence live

- **adr/** records architectural decisions. Start with the [backend/provider split](adr/0001-terminal-backend-agent-provider-split.md), [press and delivery guards](adr/0002-guard-pipeline-and-single-deliver.md) and [capability checks](adr/0003-capability-gated-controls.md).
- **plans/** contains design proposals and the [current work plan](plans/REX-BETA-PLAN.md).
- The [Omarchy agent window plan](plans/OMARCHY-TERMINAL-WINDOWS.md) covers automatic Codex and Claude discovery, stable keys, Collapse, Attention and Back across workspaces.
- The [Mac profile plan](plans/MAC-PROFILE-PLAN.md) covers keys for local coding chats in the ChatGPT/Codex and Claude desktop apps on macOS. It passed its [deck trial](validation/2026-12-23-mac-profile-deck.md) and is in the packaged builds.
- The [Mac controls plan](plans/MAC-CONTROLS-PLAN.md) and [ADR 0010](adr/0010-mac-row-three-controls.md) cover row three for those chats: what each app's hooks can answer, and which keys were left out.
- [ADR 0013](adr/0013-recommended-mac-settings.md) says which Mac settings start on for a new user, and why an upgrade turns nothing on.
- [ADR 0014](adr/0014-google-antigravity.md) proposes how Google Antigravity joins the Mac profile. Nothing in it is built.
- **validation/** holds test procedures and dated observations. Use the [key-state test plan](validation/KEY-STATE-TEST-PLAN.md) to run a case and the [Rex walkthrough](validation/2026-11-11-rex-beta-walkthrough.md) to look up its result.
- Still undecided: how to tell which chat is on screen when several Codex clients share one daemon. See the [options](plans/CODEX-REX-CLIENT-IDENTITY.md), the [hook identity record](validation/2026-11-10-codex-hook-identity.md) and the [panel record](validation/2026-11-10-codex-hook-panel-integration.md).
- Removed plans and review reports stay in the Git history: `git log --diff-filter=D --name-only -- docs`.

## Verification

Run `npm test` from the repository root for fixture coverage. For native checks, use the ownership and authorization rules in the [live harness guide](../tests/live/README.md). For release claims, record the build, environment, action and observed result. The [release checklist](BETA-CHECKLIST.md) tracks independent install and hardware checks.
