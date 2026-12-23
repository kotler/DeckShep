# Mac profile deck trial, 2026-12-23

The owner installed source builds with the **Mac** profile and used them on
their own Stream Deck MK.2, with macOS 27.3, Stream Deck 8.0.0, Claude 19.56994.1
and ChatGPT 26.1218.51550. Both apps were signed in and had real chats as well as
two test chats each. The owner reported what the keys showed. Read-only checks of
stored statuses and app records supplied the times below.

| Check | Claude | Codex |
| --- | --- | --- |
| Keys, exact chat from the deck, grouping, **Collapse** | Passed | Passed |
| The dot follows a chat opened from the deck or with the mouse | Passed | Passed, after the fixes below |
| **Working**, **Done**, then **Ready** once the reply was seen | Passed | Passed, after the fixes below |
| **Asking**, and **Attention** opens the chat | Passed | Not covered, see below |
| **Approve**, with the request approved and denied | Passed | Passed |

## Changed because of the trial

- Long titles were cut before the part that told two chats apart. They now take
  two lines.
- Codex jumps showed **Chat requested** instead of the busy ring, and left the
  dot on Claude.
- A chat that was doing nothing said **Focus only**. It now says **Ready**, or
  **No status** until its app has reported.
- The panel's button said **Apply with backup** whether it turned status on or
  off, and status was turned off again by mistake. It now says which.
- Codex warned about the 5 second timeout on `SessionEnd` and `Interrupt`. It
  allows 3.
- **Done** stayed on a Codex chat that was read with the mouse, and the dot did
  not follow a click inside ChatGPT. Both now use the view that ChatGPT saves.

## Findings

- **ChatGPT saves the view on screen** as `desktop-last-route-v1` in
  `.codex-global-state.sqlite`. It changed within about half a second of a click.
  The value was seen both as an object and as plain text. The earlier plan said
  that nothing showed the thread on screen.
- **A denied Codex request ended its turn.** In one run Codex recorded the denial
  at 09:22:54.9 and the turn's end at 09:22:56.1.
- **A denied Claude request cleared on macOS.** The time was not reported, and
  which hook cleared it was not captured.
- **Codex question boxes closed before they could be answered.** Codex accepted
  its own question tool after 0.2 seconds and ended the turn one to two seconds
  later. DeckShep's hook returns nothing to Codex, but this was not repeated with
  the hooks removed, so that is not ruled out.
- **Codex runs hooks in the chat's folder.** When that folder was deleted, every
  hook failed, including those of other tools. Such a chat can say **Ready** while
  it works. This is not fixed.
- **Codex trust survives the timeout change.** Its saved hashes for the two
  events already matched 3 seconds.

## Final check

The owner then installed a source build of `main` at `906ee76` and repeated four
steps. A Claude chat and both Codex chats opened, with readable titles that
matched. A Claude question showed **Asking** and lit **Attention**, **Attention**
opened that chat, and **Asking** became **Done** after the answer. The owner
could not confirm the dot in this run. It passed earlier, and its code had not
changed since. The owner read **Attention** as "1 agents". The same code renders
"1 agent", so that is unexplained.

Not covered: failed turns, interrupts, several requests at once, several windows
or accounts, light appearance, other Stream Deck models, and packaged builds.
