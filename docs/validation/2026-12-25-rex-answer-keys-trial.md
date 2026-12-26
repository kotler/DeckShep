# Rex answer keys trial, 2026-12-25

The owner authorized one run of the
[browser trial](../../tests/live/README.md#try-the-answer-keys) for the answer keys in
[ADR 0012](../adr/0012-mac-profile-for-every-agent.md). Claude ran it on the owner's Mac
with new trial agents only: macOS 27.3, Rex 1.0.2 (server 1.0.1), Claude Code 2.1.358 with
Haiku 5.5 and Codex 0.180.0 with GPT-6 Luna. Both CLIs were signed in. Stream Deck, the
installed plugin and a physical deck were not part of it.

Plain `codex` never showed an approval in this folder, so Codex ran with `-s read-only` and
`-a on-request`. Each result is from a single run.

## First run

| Step                         | Claude                                                     | Codex                                        |
| ---------------------------- | ---------------------------------------------------------- | -------------------------------------------- |
| 1. Approve                   | Not done, the row was blank                                | Passed                                       |
| 2. No rule or mode change    | Not done                                                   | Passed: it asked again and no rule was added |
| 3. Deny and stop             | Not done, the row was blank                                | Passed: no file, and the turn ended          |
| 4. Deny                      | Blank, as expected                                         | Never offered by Codex, so not tried         |
| 5. Options                   | Passed with option 2 of 3                                  | Not done: Codex closed its question first    |
| 6. Answered in Rex first     | Passed on a question: refused, no stray character          | Passed: refused, no stray character          |
| 7. Two requests in a row     | Passed on questions: one key sent, the next still waited   | Passed: one key sent, the next still waited  |
| 8. Moved highlight           | Passed on a question                                       | Passed: only that command ran                |
| 9. Requests it does not know | Blank: 42-line command, several answers, half-typed answer | Blank: 45-line command, file edit            |
| 10. Another pane             | Passed on a question                                       | Passed. A press in the gap was refused.      |

- Of 25 presses, 7 were sent, 18 were refused and none was uncertain. The time to the write
  was 526 to 582 ms. No press answered another request.
- The checksums of the settings, hook and rule files were the same before and after.
- After a switch to another pane, the old keys stayed visible for up to two seconds. A press
  then was refused.

## Findings

- **Claude showed no approval keys.** A signed-in Claude Code adds the hint `ctrl+x r to
report unwanted prompt`. Captures without an account do not have it, so DeckShep did not
  know the layout. It is accepted since.
- **A waiting Codex agent could not be opened from its key.** Codex switches the start of
  its title between `[ ! ] Action Required` and `[ . ] Action Required` every second.
  DeckShep took that for a rename. It now leaves this part out of the title.

## Second run, 2026-12-26

The owner authorized one more run on the same Mac and versions, with new agents, at commit
`e2664f6`. That is the code after the fixes above and after a review made the reader of
Codex requests stricter.

**Codex:** every step passed.

- The agent's own key worked while its title blinked: 5 of 5 presses were sent.
- **Approve** ran only the one command, also with "don't ask again" highlighted. Codex asked
  again next time and no rule was added. **Deny and stop** ended the turn.
- A press after an answer in Rex, a second quick press and a press after a switch to another
  pane were refused.
- The row was blank for a 45-line command, a file edit and a command that holds the text of
  another request.

**Claude approvals:** the keys appeared and every step passed. Moving the highlight off
**Yes** removes `tab to amend` from the hints. That probably changed the text that DeckShep
compares, so the first press after it was refused and the second one worked.

- Of 27 presses, 15 were sent, 12 were refused and none was uncertain. The time to the write
  was 537 to 602 ms.
- The checksums of the settings, hook and rule files were the same before and after.
- **A Codex question got no keys.** Codex queues it and opens it with `⇧←`, in a layout that
  DeckShep does not know, and the agent's status stays **Working**.
- With three sessions open in Rex, Claude's row once stayed blank for at least 10 seconds
  after a pane switch. Pressing the agent's key fixed it.

## What this proves

**Approve** and **Deny and stop** for Codex are in `provenAnswers`. Everything else stays
blank in the plugin: Codex's **Deny** and options, and every Claude answer. Claude's
**Approve**, **Deny and stop** and options worked, but they wait for the decision on whether
a hook answers Claude in Rex.
