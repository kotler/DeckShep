# DeckShep roadmap

These three features are proposed, in the order requested. The layout examples use the 15-key Omarchy profile.

## 1. Pin toggle in row two

One key switches the first row between **fixed** and **dynamic** agent positions. Discovery stays automatic in both modes.

In fixed mode, closing B in a row of A, B and C leaves C on key 3. Collapse lets the user close the gap explicitly. The proposed first version of dynamic mode moves C to key 2 automatically and preserves the order of the remaining agents.

Try switching modes with agents on two pages. If a held key is reassigned to another agent, ignore the release. Decide where Pin fits alongside Attention, Page, Collapse, Back and Status, and whether dynamic ordering should also respond to activity. [Current Omarchy layout](OMARCHY.md#waiting-and-navigation)

## 2. Track agents in the Codex and Claude Code desktop apps

Give an active desktop conversation its own agent key. The first milestone for each app is to distinguish two conversations in the same project and focus the correct one from the deck, including when both share an app window. Add Waiting and Attention when the app exposes a verifiable pending request for that conversation.

Start by checking what each desktop app exposes for identifying conversations and bringing one to the foreground. Use those findings to choose the first app and OS pairing.

## 3. Microphone button in row three

Let the user select an agent and speak to it from the deck. A first version could use push-to-talk to place speech in the selected agent’s draft for review and sending. The key should show when the microphone is listening and let the user cancel. If the selected agent changes during recording, pause delivery and let the user choose the destination.

Try one spoken turn end to end, then decide whether the interaction should support tap-to-record, sending on release, or spoken replies from the agent.
