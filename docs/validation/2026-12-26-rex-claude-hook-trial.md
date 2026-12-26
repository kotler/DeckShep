# Rex trial of Claude's hook answers, 2026-12-26

The owner authorized two runs of the
[browser trial](../../tests/live/README.md#try-the-answer-keys) for Claude's answer keys
through the permission hook, as in
[ADR 0012](../adr/0012-mac-profile-for-every-agent.md#claude-the-hook). Claude ran them on
the owner's Mac with a new trial agent only: macOS 27.3, Rex 1.0.2, Claude Code 2.1.358 with
Haiku and the mode that asks, in a pane of 130 columns and 50 rows. The hook was on in the
trial folder only. Stream Deck, the installed plugin and a physical deck were not part of it.

## First run, commit `89fad90`

It failed at the first step. The row stayed blank for every request. Rex reports the width of
a pane as `columns`, and DeckShep read `cols`, so no request ever seemed to fit. The tests had
the same wrong name. They now use Rex's, and the answer of Rex is checked against a schema.

## Second run, commit `d33141b`

| Step                         | Result                                                                          |
| ---------------------------- | ------------------------------------------------------------------------------- |
| 1. Approve                   | Passed: the file was made and the turn finished                                 |
| 2. No rule or mode change    | Passed: it asked again, and the settings file and mode were the same            |
| 3. Deny and stop             | Passed: no file, and the turn ended                                             |
| 4. Deny                      | Passed: no file, and Claude went on in the same turn                            |
| 5. Options                   | Passed with option 2 of 3: Claude named the second choice                       |
| 6. Answered in Rex first     | Passed: refused, no stray character                                             |
| 7. Two requests in a row     | Passed: the key answered the one that Rex showed, and the second still waited   |
| 8. Moved highlight           | Passed on the first press, with "always allow" highlighted                      |
| 9. Requests it does not know | Blank: 45-line command, new file, file edit, several answers                    |
| 10. Another pane             | Passed: refused right after the switch, and the keys came back with the pane    |
| Small pane                   | Blank at 14 rows, and the keys were back at 50                                  |
| 11. A helper agent           | Blank while the helper waited. The keys came back before the next typed prompt. |
| 12. A long wait              | Passed after more than two minutes                                              |
| Page ended during a request  | Passed: Claude was answered in Rex                                              |

- Of 11 presses, 8 were sent, 3 were refused and none was uncertain. The time to the write
  was 497 to 562 ms. No press answered another request.
- The checksums of the settings, hook and rule files were the same before and after.
- After the agent's first prompt the dot moved to another agent in Rex once. Pressing the
  agent's key fixed it.

## The helper agent

A sandbox run of the same Claude Code explained the early return. When a helper reports back,
Claude sends the same event as for a typed prompt, and that lifts the block. This is fine when
nothing else is open. It showed one gap, though: with two helpers, the first could report back
while the second still waited on screen, and a request of the main agent behind it could get
keys if it came within three seconds.

Claude notes one time for as long as any request waits. DeckShep now also counts the requests
of helpers since that time, and leaves the row blank if there is one. A unit test repeats the
measured order of events, and `npm run compat:claude` checks the one time on each release.
This fix came after the second run and can only leave the row blank more often.

## What this proves

**Approve**, **Deny**, **Deny and stop** and the options are in `provenAnswers` for Claude.
All options use the same route. Only option 2 was pressed in Rex.

Not tested: options 1, 3 and 4 in Rex, a pane of 20 to 22 rows, the installed plugin and a
physical deck.
