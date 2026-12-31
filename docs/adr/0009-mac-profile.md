# 0009 — One Mac-wide profile, starting with desktop chats

Status: accepted, 2026-12-22. Chat lists start on for new users since
[ADR 0013](0013-recommended-mac-settings.md). Part of the packaged profiles since 2026-12-23,
after the [deck trial](../validation/2026-12-23-mac-profile-deck.md).

## Decision

DeckShep adds a **Mac** profile to the existing `com.kotl3r.deckshep` plugin. Its
permanent scope is `mac`. It will become the one profile that shows every agent
on the Mac. The first release shows local coding chats in the ChatGPT/Codex and
Claude desktop apps. Rex and Herdr App agents join later, and their own profiles
stay unchanged.

- **Keys are chats.** Omarchy defaults to window keys. Since
  2026-12-26 its opt-in chat keys use the same records and rules. Both Mac apps normally
  use one main window, so window keys would give two keys in total. An app key
  is the fallback.
- **Chat lists come from local records, by opt-in.** DeckShep reads the apps' own
  chat records and does not ask for Accessibility permission.
- **The dot follows the last known chat.** Claude records which session came
  into view last, and nothing when a press opens one that is on screen already.
  After such a press DeckShep takes Claude to show the chat it opened, once Claude
  is in front and has recorded no other chat for a second. Chats side by side can
  be recorded together, so either may be the one that was opened.
  ChatGPT saves the view it reopens after a restart, which names the thread on
  screen. This was found during the deck trial. DeckShep reads that one value. If
  it cannot, the dot marks the chat last opened from the deck or sent a message,
  whichever is newer. That guess never counts as proof that a reply was seen.
  The first version said **Chat requested** and set no dot. The owner changed
  this in the deck trial on 2026-12-23, so that both apps behave the same.
- **Navigation only.** The profile grants no provider input capability. Jumps use
  the existing guarded delivery from ADR 0002.
- **One navigation controller.** Mac and Omarchy share it, each with its own
  source of agents. Omarchy keeps its own bundle and behavior.
- **One set of hooks per provider.** Desktop status extends the existing hooks
  and has its own consent.

[ADR 0015](0015-chatgpt-work-mode.md) adds separately enabled navigation
for visited Work Mode conversations on Mac.

## Alternatives rejected

- **A separate plugin**, as on Omarchy, would duplicate hooks and consent and
  make it harder to add Rex and Herdr. Omarchy needed one for OpenDeck on Linux.
- **Accessibility permission** could reveal the selected Codex thread, but it
  grants broad access to other apps, and ChatGPT's saved view names the thread.
- **Copying the Omarchy controller** would let two versions of the same
  navigation rules drift apart.

## Consequences

- The chat records and the exact-session links are partly undocumented. An app
  update can break them, which drops that app to a single key.
- If ChatGPT's saved view cannot be read, a Codex chat read with the mouse can
  stay on **Done** until the next prompt or deck jump.
- The profile, page and key IDs derived from `mac` are frozen once released.
- An older DeckShep rejects settings that include the new profile and starts
  from defaults with consent off.
