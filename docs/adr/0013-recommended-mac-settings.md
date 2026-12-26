# 0013 — A new user starts with the recommended Mac settings

Status: accepted, 2026-12-24. This changes one thing in each of four records: which
Mac settings start on. It replaces "by opt-in" for chat lists in
[ADR 0009](0009-mac-profile.md), "all off at first" for showing agents in
[ADR 0012](0012-mac-profile-for-every-agent.md), the default-off focus consent of
[ADR 0008](0008-herdr-app-navigation-release.md) in the Mac profile only, and "off until
the user turns it on" for the microphone key in
[ADR 0010](0010-mac-row-three-controls.md). Everything else in them stands.

## Context

The Mac profile had 18 settings and 13 buttons on one page. A new user saw one key for
each app until they found the right switches. The owner asked on 2026-12-24 for settings
that are as turnkey as possible: on where they can be, and gone where nobody needs them.

## Decision

**A new user starts with these on**, as the owner chose on 2026-12-24:

| Setting | Why it can start on |
| --- | --- |
| Show Claude and ChatGPT chats | Reads records on this Mac and saves none of them |
| Show Rex and Herdr App agents | Only reads. An app that is missing adds no key |
| Open Herdr App agents from the deck | A press on a Rex or desktop key opens its agent too. Every press keeps its permits and Herdr's signature check |
| Microphone key | macOS still blocks it until the user allows DeckShep Dictation |

The queue message starts with a plain request to continue the agreed task.

**These still take a click**, because they change another app's files, can use the
clipboard or send keys:

- **Status and controls** for Claude and for Codex. The exact hook change is shown first.
- **Rex controls**. One switch now covers visible-pane checks, Rex controls and Claude's
  native controls in Rex. Its text names the clipboard and both agents.

**The choices are saved, not assumed.** A user is new when Stream Deck returns no saved
DeckShep settings at all. DeckShep then saves the choices above as if the user had made
them. A setting that is absent still means off. So nothing is read while the saved
settings are on their way, or when they cannot be read.

**An upgrade turns nothing on** ([IDENTITY.md](../IDENTITY.md)). DeckShep saves its
settings when it first starts, so an existing user is never taken for a new one. They get
a **Use recommended settings** button for as long as one of these choices is open. It
keeps every choice that was already made, on or off.

**No saved setting is renamed or removed.** The settings check refuses a name it does not
know and then starts from defaults, so removing one would reset people's settings. The
Rex switch writes the settings that exist, four since the Rex answer keys. If only some of them are on, the page
says so and nothing changes until the switch is used.

**Settings that nobody needs are gone from the page:** the greyed-out controller choice,
Herdr App's inactive provider controls, and **Group chats by app**, which has its own key
on the deck. Two more show only to someone who uses them: Herdr's Core socket with its
terminal count, and **Bring Rex forward** when it was turned off.

## Alternatives rejected

- **Changing the defaults in the code.** An absent setting would then mean on. That
  turns settings on for existing users, and also before the saved ones have arrived.
- **One button and nothing on.** It keeps every record as it was, but a new user still
  has to find it.
- **Hooks on by default.** DeckShep would change Claude's and Codex's files unasked.

## Consequences

- A new user's saved settings name Rex, Herdr and the microphone from the first start.
  Beta 5 and earlier cannot read those. After a downgrade they start from defaults with
  consent off, for Rex too.
- The Rex and Herdr App profiles keep their own consent, all off. Nothing is copied to
  them.
- DeckShep looks for Rex every 15 seconds instead of every two when it is not installed.
