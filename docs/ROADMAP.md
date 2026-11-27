# DeckShep roadmap

The layout examples use the 15-key Omarchy profile. The Pin toggle is implemented in the preview. Desktop conversations and voice input are the next two milestones.

## 1. Pin toggle in row two

Hold row two, key three for about half a second to switch between **fixed** and **dynamic** agent positions. The key shows the current mode. Both modes discover agents automatically, and the choice persists across restarts.

In fixed mode, closing B in a row of A, B and C leaves C on key 3. Tap **Collapse** to move C to key 2. In dynamic mode, C moves to key 2 automatically once the closure is confirmed. The surviving agents keep their order as their activity changes.

The two-page fixture covers a held key changing targets, automatic compaction, a manual collapse and an ambiguous window. The packaged plugin also switched modes in a native Hyprland session. The next hardware check is a long press on key three followed by closing the middle of three agent windows. [Omarchy key map](OMARCHY.md#waiting-and-navigation) · [Native run](validation/2026-11-27-omarchy-codex.md)

## 2. Track agents in the Codex and Claude Code desktop apps

Give an active desktop conversation its own agent key. The first milestone for each app is to distinguish two conversations in the same project and focus the correct one from the deck, including when both share an app window. Add Waiting and Attention when the app exposes a verifiable pending request for that conversation.

Start by checking what each desktop app exposes for identifying conversations and bringing one to the foreground. Use those findings to choose the first app and OS pairing.

## 3. Microphone button in row three

Let the user select an agent and speak to it from the deck. A first version could use push-to-talk to place speech in the selected agent’s draft for review and sending. The key should show when the microphone is listening and let the user cancel. If the selected agent changes during recording, pause delivery and let the user choose the destination.

Try one spoken turn end to end, then decide whether the interaction should support tap-to-record, sending on release, or spoken replies from the agent.
