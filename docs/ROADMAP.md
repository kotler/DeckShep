# DeckShep roadmap

The 15-key Omarchy preview includes the Rex second row, app grouping and desktop window navigation. Each desktop chat can have its own key, by opt-in. A microphone key is in preview.

## 1. Rex parity in row two

Row two matches Rex: Next agent, Page, Collapse, Group by app and Attention. Agents keep their keys when one closes, and **Collapse** closes the gap. An earlier preview could switch between fixed and dynamic positions. That toggle is gone, so both profiles behave the same. [Omarchy key map](OMARCHY.md#waiting-and-navigation)

## 2. Track agents in the Codex and Claude Code desktop apps

Give an active desktop conversation its own agent key. The first milestone for each app is to distinguish two conversations in the same project and focus the correct one from the deck, including when both share an app window. Add Waiting and Attention when the app exposes a verifiable pending request for that conversation.

Both Linux desktop apps get window keys automatically. Provider hooks can now light Attention for a request or finished reply from a local desktop worker, and for a Claude Code turn failure. Opt-in chat keys come from the apps’ own records, as in the Mac profile, and route the alert to the matching chat. Signed-in two-chat verification remains open for each provider. [Desktop setup](OMARCHY.md#desktop-apps) · [Discovery and validation](plans/DESKTOP-AGENT-DISCOVERY.md)

## 3. Microphone button in row three

The key places speech in the draft of the agent in front, through Omarchy's own dictation with Superwhisper. Hold it to talk, or tap to start and stop. It shows when the microphone is listening. If another window comes to the front, it holds the words back until the user returns, picks another agent or discards them. [Microphone key](OMARCHY.md#dictate-to-an-agent)

Next, try one spoken turn end to end on the deck. Then decide on Voxtype and Hex, sending on release, and spoken replies from the agent.
