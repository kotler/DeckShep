# Mac profile jump trial, 2026-12-22

The owner ran a trial script, since replaced by the
[live check](../../tests/live/README.md#mac-profile-with-the-real-desktop-apps), on macOS
27.3 with signed-in Claude 19.56994.1 and ChatGPT 26.1218.42203. Each app had two
test chats in the same folder. The script opened each link once and watched for
four seconds. The owner reported which chat was showing.

| Scene | Claude | Codex |
| --- | --- | --- |
| App in front | Right chat, confirmed after 1144 ms | Right chat |
| Behind another app | Right chat, confirmed after 1148 ms | Right chat |
| Minimized | Right chat, confirmed after 1679 ms | Right chat |
| Another Space | Right chat, confirmed after 1261 ms | Right chat |
| Chat ID that does not exist | Neither test chat | Neither test chat |
| Archived chat | Neither test chat | An **Unarchive and open** button |

"Confirmed" means Claude's `lastFocusedAt` changed for the chat that was opened.
No other chat's value changed in any scene. The app was frontmost within 50 ms of
the first check every time. Times include up to about 100 ms of polling delay.

In the last two scenes the app was not in front when the link opened, although
the script asked for that.

A search after the trial found no record of the selected thread in the Codex thread table
or its global state file, so a Codex jump still cannot be confirmed.

Not covered: hooks, status, the Stream Deck, split views, several windows of one
app, and an app that is running with no window.
