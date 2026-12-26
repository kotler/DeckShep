# Rex live events — 2026-12-25

One run of `tests/live/rex-events.test.js` at commit `6451592`, on the owner's
Mac mini with Rex 1.0.1 (API revision 31) and Node 26.13.1. The owner approved a
separate test server. It used a private socket and a temporary home, with shells
and `cat` as panes. No agent, Rex app or Stream Deck took part.

**The run failed on one step.** `rex send` was refused in the step that started a
program in a shell. The cause is unknown, because the test drops the command's
error text. The test stopped at that assertion, so its later ones did not run.
The recorded numbers below meet each of them. The step was then removed. The
changed test has not been run.

| Step                              | Looks     | First look                     |
| --------------------------------- | --------- | ------------------------------ |
| The commands of one regular check | 0         |                                |
| Six title changes                 | 0         |                                |
| **Working**, then four repeats    | 1, then 0 | 44 ms                          |
| Question, done, cleared           | 1 each    | 42 to 44 ms                    |
| Window opened, focused, closed    | 2, 1, 1   | 117 to 182 ms                  |
| Session renamed, created, ended   | 1, 2, 1   | 127, 139, 744 ms               |
| Server stopped                    | 1         | stream end noticed after 46 ms |
| Server started again              | 2         | 1195 ms                        |

Times start with the step and include the command that made the change.

- The format matches `rexEvent`: `session_event` around `block_event`, with the
  status record's `state`, `kind` and `owner.pid` in place.
- DeckShep's own reads cause `client_joined`, `client_connected`,
  `client_disconnected` and `client_left`, and nothing else. None starts a look.
- `session_view_changed` followed window, focus, rename and close events. It did
  not follow titles, statuses or client events.
- When the server stops, `rex events` exits with status 4.

Not covered: real agents, the Rex app, a change of focus between two panes of one
window, a dropped connection while the server lives, and keys on a deck.
