# DeckShep

DeckShep presents agent navigation and controls on a Stream Deck.

## Language

**Herdr App observation source** is the reader supplying Herdr App’s reported
pane roster and selection. Reports belong to that source’s lifetime and expire
when it is retired.

**Herdr App roster** is the stable order of agent slots on the Herdr App profile.
A bank is a group of five slots shown together. Grouped by space, the row shows
one key per Herdr space, or the agents of the open space. A confirmed deck selection
reveals the chosen agent’s bank and sets the starting point for Next. The
selection dot follows the pane Herdr App reports.

**Rex settings observation** is the settings information DeckShep can show for
the agent in the focused Rex pane. A caption can remain visible through a brief
redraw. A settings press requires fresh evidence from the pane.

**Mac profile** is the profile for every agent on the Mac. It starts with
desktop chats.

**Desktop chat** is a local coding conversation in the ChatGPT/Codex or Claude
desktop app. Ordinary chats, Cowork, cloud and remote sessions are not desktop
chats.

**Work key** opens a visited ChatGPT Work Mode conversation. It has no local
agent status or input controls. See [ADR 0015](adr/0015-chatgpt-work-mode.md).

**App key** is the single key that stands for a desktop app when its chats cannot
be listed.

**Confirmed jump** is a press after which the app itself reports the chosen chat
as focused. A press without that report is a **requested jump**.
