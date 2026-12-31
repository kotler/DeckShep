# 0015 — Navigate visited ChatGPT Work Mode conversations on Mac

The owner requested read-only discovery and navigation on 2026-12-29. This extends
[0009](0009-mac-profile.md) to Work Mode without changing local Codex controls
or the defaults in [0013](0013-recommended-mac-settings.md). Native navigation
remains unverified.

## Discovery

ChatGPT 26.1218.102019 on one Mac kept the current Work execution in the
`durable` read-state group. None of its 71 IDs appeared in the local threads
table. All 55 IDs in the local group did. The saved ChatGPT conversation URL
used a different ID from the execution. Widening the activity cutoff or showing
review workers cannot recover that link.

With **Show ChatGPT chats** and **Show visited Work Mode chats** on, the Mac
reader uses a read-only SQLite query against ChatGPT's global settings.

- Require one saved view and a matching `local-chatgpt:` binding under the
  same owner. Use only a standalone or project conversation path ending in
  a UUID. Require the conversation's own selected model marker ending in
  `-wm` on first sight. A pending selection takes precedence. If absent,
  resolve the visible conversation’s saved version in the same owner, user
  and account’s Work catalog. Require exactly one matching version with one
  slug and one matching model explicitly marked as Work. This can identify a
  chat after its pending selection clears, including after installing DeckShep.
  The marker is an undocumented heuristic. It may be
  missing even for a real Work conversation. Never infer it from a global
  model preference, project membership, or read-state order.
- Use the matching sidebar project name when available. Never read chat
  bodies, drafts, search snippets, credentials or conversation titles. The
  roster numbers duplicate Work labels. Only the switch is persisted.
- Remember a visit in memory for up to 24 hours after last seeing its route.
  The pending model may clear. A conflicting marker, lost binding, account
  change, or app restart invalidates the old target. Data that cannot be
  validated supplies no Work links. No history is imported.
- A Work target has its own identity derived from the owner, binding and
  route. It cannot inherit a local chat's hooks, completion, microphone,
  Attention request or reply controls.

## Navigation

The installed app's link handler recognizes both HTTPS conversation paths.
The existing Mac focus operation verifies the running app and asks macOS to
open a link in that app. It builds the origin as `https://chatgpt.com` and
rejects queries, fragments, escapes and other paths. It never sends a Work
execution ID to the local Codex thread handler.

Before a press writes, re-read the metadata, compare the target and shown
chat, check settings and app launch, and consume the usual single-use focus
permit. A request can fail or time out. Never retry it. Only the saved view
can subsequently identify a displayed Work chat. A link request cannot
prove foreground focus, remote access or archive state. The local metadata
does not expose a reliable archive flag for these conversations.

## Status and controls

[OpenAI's hook documentation](https://learn.chatgpt.com/docs/hooks#hooks-with-cloud-orchestration)
distinguishes local orchestration from Work Cloud. Local-only Work and Codex
can use local hooks. Work Cloud does not run local command hooks even when a
tool runs on the Mac. Global MCP hooks require a managed workspace and remote
hook policy. They do not cover personal accounts. A tool denial does not prove
a turn was stopped. No hook setup, MCP registration or agent input was added.

To consider status under [0010](0010-mac-row-three-controls.md), require
documented events that bind a visible conversation to a specific execution
and turn. Verify start, waiting, completion, interruption, disconnect and
out-of-order events with two concurrent conversations. A read receipt or
pending model choice cannot establish any of those states.

Queue and Stop each need a documented, single-target mechanism and separate
native evidence under [0003](0003-capability-gated-controls.md). Check stale
turns, account changes, timeouts and duplicate delivery. Preserve the Codex
rule against holding approvals and questions. Do not use accessibility
scripting, internal queues, captured credentials or private service APIs.

## Verification boundary

The synthetic SQLite, controller and inspector tests exercise discovery,
isolation, outgoing links and refusals. A read-only metadata check matched
the project conversation on the development Mac. Neither check proves that
the running app opens it. The owner-only Mac check in
[the live guide](../../tests/live/README.md) requires separate authorization.
For Work, verify a disposable project and standalone conversation, switching
between them with the app in the background, and confirm that row three
stays blank. Check account changes and removed conversations before release.
