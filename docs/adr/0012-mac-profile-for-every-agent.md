# 0012 — One Mac profile for Rex, Herdr App and desktop chats

Status: the row three layout is accepted, 2026-12-24. Grouping by app and
opt-in Rex and Herdr App navigation are built in Mac rows one and two.
The dot follows Rex after its code signature is verified. That has not been
tried with a live Rex yet. Both terminals have a blank third row. Rex row three and
the physical deck trial are pending. This replaces "Rex and Herdr App
agents keep their own controls when they join this profile" in
[ADR 0010](0010-mac-row-three-controls.md). The rest of 0009 and 0010 stands.

## Decision

Rex and Herdr App agents join the Mac profile that [ADR 0009](0009-mac-profile.md)
started. Rows one and two treat every agent alike. **Rex agents use the Mac profile's
row three**, as the owner decided on 2026-12-24, so that a key does not change meaning
when the dot moves to another app.

Herdr App agents stay navigation only, under ADRs
[0004](0004-herdr-app-backend.md), [0007](0007-herdr-app-0.1.14-source-review.md) and
[0008](0008-herdr-app-navigation-release.md). Row three is blank for them.

The Rex and Herdr App profiles keep shipping, unchanged, until the Mac profile has
passed a trial on a physical deck. The owner then decides whether they stay.

### Row three for a Rex agent

| State                | Column 1 | Column 2 | Column 3 | Column 4                   | Column 5       |
| -------------------- | -------- | -------- | -------- | -------------------------- | -------------- |
| Ready, Done, Error   | Model    | Effort   |          | Permissions, hold for Mode |                |
| Working              |          | Queue    |          | Steer                      | Interrupt      |
| Background terminals |          |          |          |                            | Stop terminals |
| Approve              | Approve  | Deny     |          |                            | Deny and stop  |
| Asking               | Option 1 | Option 2 | Option 3 | Option 4                   |                |

- Column 3 stays free outside questions. ADR 0010 keeps it for the microphone key.
- Column 1 is blank while an agent works, so that a late press can never become
  **Approve**. **Steer** therefore moves to column 4.
- Column 5 is blank for a ready agent, so that a late **Interrupt** cannot change a
  setting. **Mode**, which only Codex has, becomes a hold on **Permissions**.
- **Queue** sends the text typed in Rex. In a desktop chat it sends the saved message.
  The key's second line says which.

### What a Rex answer key has to prove

**Approve**, **Deny**, **Deny and stop** and the options are new in Rex. Today DeckShep
sends one arrow, Enter or Esc after checking that the request has not changed, but it
does not know which choice is highlighted. Each key stays blank until a trial shows,
for that provider in Rex, that:

1. The full request is readable in Rex before the press.
2. The press answers that one request, once.
3. An answer in Rex first cancels the press.
4. **Approve** never adds a rule or changes the mode.

Either the provider's hook or one checked key in the terminal may carry the answer. The
trial needs the owner's authorization for live tests.

### Navigation and consent

- An agent has a provider, Claude or Codex, and may have a terminal app, Rex or Herdr.
  The logo shows the provider. **Group by app** and the key's second line use the app.
- Each app is read on its own schedule, so that a slow or failed read in one cannot hold
  up or blank the others.
- The Mac settings get their own switches for Rex and Herdr, all off at first. Consent
  given in another profile is not copied.
- Every press still passes the native checks of its own backend, with its own permits
  (ADR 0002). A Mac permit does not replace them.

## Alternatives rejected

- **Rex keeps its own row three.** It would be ready sooner, but the same position would
  do different things in Rex and in a desktop chat.
- **Up, Down, Confirm and Esc for every app.** The desktop apps have no highlighted
  choice that DeckShep can move.

## Consequences

- Choices such as "Yes, and don't ask again" and questions with several answers are
  answered in Rex.
- Grouping by Rex session, grouping by Herdr space and per-key overrides are not in the
  Mac profile.
- Until the trial passes, a Rex request can be answered from the deck only in the Rex
  profile.
- New Mac settings follow the existing downgrade rule: an older DeckShep starts from
  defaults with consent off.
