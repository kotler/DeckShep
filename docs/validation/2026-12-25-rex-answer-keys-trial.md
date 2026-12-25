# Rex answer keys trial, 2026-12-25

The owner authorized one run of the
[browser trial](../../tests/live/README.md#try-the-answer-keys) for the answer keys in
[ADR 0012](../adr/0012-mac-profile-for-every-agent.md). Claude ran it on the owner's Mac
with new trial agents only: macOS 27.3, Rex 1.0.2 (server 1.0.1), Claude Code 2.1.358 with
Haiku 5.5 and Codex 0.180.0 with GPT-6 Luna. Both CLIs were signed in. Stream Deck, the
installed plugin and a physical deck were not part of it.

Plain `codex` never showed an approval in this folder, so Codex ran with `-s read-only` and
`-a on-request`. Each result is from a single run.

## Results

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
  know the layout. It is accepted since. The approval keys still need a run.
- **A waiting Codex agent could not be opened from its key.** Codex switches the start of
  its title between `[ ! ] Action Required` and `[ . ] Action Required` every second.
  DeckShep took that for a rename. It now leaves this part out of the title.

## What this proves

**Approve** and **Deny and stop** for Codex are in `provenAnswers`. Everything else stays
blank in the plugin: Codex's **Deny** and options, and every Claude answer. Claude's options
worked, but they wait for the decision on whether a hook answers Claude in Rex.
