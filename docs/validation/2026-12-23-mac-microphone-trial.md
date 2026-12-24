# Microphone key trial, 2026-12-23

The owner tried dictation from a physical Stream Deck in signed-in Claude and ChatGPT,
as [ADR 0010](../adr/0010-mac-row-three-controls.md#the-microphone-key) requires before
the key is built. The trial used a separate test plugin with its own helper app. It is
not in this repository, and DeckShep itself was not changed.

|              |                       |
| ------------ | --------------------- |
| macOS        | 27.3 (26C62)          |
| Stream Deck  | 8.0.0 (24582)         |
| Claude       | 19.56994.1            |
| ChatGPT      | 26.1218.51550 (48034) |
| Trial plugin | 0.4.0.0               |

The owner reported what the apps showed and that the text stayed unsent. Everything
else comes from the trial's log, which held key events, times, app names and microphone
state, and no text or sound. Most results come from a single run.

## Results

The helper sent each app's default dictation shortcut to that app alone.

| Check                          | Claude | ChatGPT |
| ------------------------------ | ------ | ------- |
| Hold to talk, release to stop  | Passed | Passed  |
| Tap to start, tap to stop      | Passed | Passed  |
| Stops when the user leaves the app | Passed | Passed  |
| Stops after 20 seconds         | Passed | Passed  |
| The text stays unsent          | Passed | Passed  |

|                                    | Claude | ChatGPT |
| ---------------------------------- | ------ | ------- |
| Dictations started and ended       | 4      | 5       |
| Stop shortcuts sent                | 3      | 5       |
| Stops that had to be repeated      | 0      | 0       |
| Slowest key press to microphone on | 0.21 s | 0.21 s  |
| Slowest stop to microphone off     | 0.10 s | 0.09 s  |

Claude needed one stop fewer because releasing its held shortcut ends dictation.

## Findings

- **The two shortcuts differ.** Claude's Command+D can be held or pressed twice.
  ChatGPT's Command+Shift+D only switches dictation on and off, so for hold to talk the
  helper sends it once on press and once on release.
- **macOS shows no prompt.** The user adds the helper under **System & App Protection
  Override** and can limit it to chosen apps. The helper could tell for each app whether
  it was allowed.
- **A helper that Stream Deck starts counts as Stream Deck.** The first build had that
  problem. A helper app opened through macOS counts as itself.
- **Keys sent to one allowed app arrive** when the permission is limited to chosen apps.
- **The microphone state is readable** without recording anything. macOS names the
  process that uses it, which was a helper process inside each app.
- **The apps' Dictate buttons did not work** as a route. In Claude no button with a
  known name was found. In ChatGPT the button was found and macOS reported a successful
  press, but dictation did not start. The causes were not confirmed.
- **Keys for one app shared one message.** A failed button key made the working shortcut
  key look broken. That was a fault in the trial plugin.
- **The owner reported pressing the ChatGPT key twice to stop.** The log shows one press
  to start and one to stop each time, with the microphone off within 0.1 seconds. What
  ChatGPT showed while it wrote the text was not recorded.

## Not covered

- A changed or removed shortcut in either app, and how DeckShep would notice.
- Switching to another chat inside the same app while listening.
- A voice chat that is already running, or a first microphone question from macOS.
- The plugin or helper closing while an app listens, on the physical deck. The helper
  was only seen to exit when its connection closed, with no dictation running.
- When the app has finished writing the text. Only the microphone is visible.
- Time limits other than 20 seconds.

## The key itself, 2026-12-23

The owner then tried the key of DeckShep's own Mac profile, built from `9b5e64e`, on the
same Mac and deck. It always uses a tap to start and a tap to stop, also for a hold. The
times come from macOS's microphone indicator, matched with the app in front.

| Check                             | Result                                                                    |
| --------------------------------- | ------------------------------------------------------------------------- |
| Start and stop in Claude          | Worked. The microphone was on within 0.5 seconds of the press             |
| Start and stop in ChatGPT         | Worked, the same                                                          |
| Text stays unsent                 | Yes, reported by the owner                                                |
| Leaving the app stops it          | Three times, about 0.1 seconds after the other app came to the front      |
| Opening another chat from the deck | The owner reported twice that it worked. The logs show no such run |
| Two minute limit | Ended listening after 120.0 seconds in Claude and in ChatGPT, on 2026-12-24 with a later build whose helper was identical |
| Plugin and helper                 | No crash. The helper used about 0.4% of one core while nothing listened   |

- One dictation in Claude ended after 60.1 seconds, with Claude in front. The cause was not
  found. A limit of Claude's is unlikely, because a later one ran for the full two minutes.
- The stop on a chat change is proven by automated tests, not by the logs.
- The log cannot tell a hold from two taps, because both send the same commands.
