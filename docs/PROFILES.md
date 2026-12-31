# Rex, Herdr App and Mac profiles

DeckShep packages **Rex**, **Herdr App** and **Mac** for the 15-key Stream Deck
MK.2. Mac arrived in 1.5.0-beta.4, and its row 3 controls in
1.5.0-beta.5. Rex and Herdr App agents, themes and the microphone key joined it
in 1.6.0-beta.1, and grouping by session or space, sorting and Shep in 1.6.0-beta.2.
Answers for Rex agents and keys that move once came in 1.6.0-beta.3.
In 1.6.1-beta.1 the Rex profile answers Claude as the Mac profile does.
Select a profile at the top of Stream Deck’s editor. Each has independent
connection settings, consent, selection and banks. Herdr TUI stays experimental
and is available only in a source build with `experimental.herdr: true`.
Profile, page and key identities remain unchanged.

Each profile pins its controller. The key settings show a read-only **Controller for this profile** field. Configure Rex visible-pane consent and bring-to-front behavior in Rex; configure the explicit Herdr session socket and title matching in Herdr. Claude native-control opt-in is separate for each controller. Animation and Review/Tests/Continue prompt text are shared.

Selection, bank, page and stable slots are independent for Rex and Herdr during a plugin run. Switching away clears tracked Send drafts and native picker confirmations, while leaving typed text and agents running. Returning retains that controller’s navigation state; restarting the plugin rebuilds navigation and slots. Connection preferences persist across restarts. Hidden controllers stop periodic polling. Queued presses for a hidden or replaced key are refused; an operation already sent to a native API can still finish.

With visible-pane checks enabled, each Rex refresh (normally every two seconds)
reads the active window and focused block from session inspection when the client
has one known session. No clipboard operation is used for those polls. With
ambiguous attachments, the Mac visible-pane check runs on startup or changes
to reported focus, not on every refresh. A purely client-local session switch
with unchanged server focus may not be visible until an explicit selection.
Manual tab changes and closing the active tab move the
dot to the agent Rex now shows, including across pages. A shell, missing agent,
or unreadable focus clears the dot. Opening an agent in the background does
not steal selection. Focus tracking sends no terminal input.

Codex's **Mode** key switches between Plan and Default with Codex's own command. The
deck reads the focused view passively and leaves the subtitle blank until it can read
the mode. It does not require a thread ID. Working Claude panes can Interrupt without
hooks. DeckShep rechecks the focused CLI’s busy timestamp and a visible Escape hint or
working spinner before sending one Escape. Queue and Steer still require hook identity.
The Rex profile has no Model, Effort or Permissions key since 2026-12-25
([ADR 0012](adr/0012-mac-profile-for-every-agent.md#keys-that-left-the-rex-profile)).
A key saved as one of them stays blank.

A Claude that waits has the answer keys of the Mac profile: **Approve**, **Deny** and
**Deny and stop**, or **Option 1** to **Option 4**. To turn them on, open the settings of
a Rex key, turn on **Enable Claude native controls** and the visible-pane checks, and click
**Turn on Claude answers**. A Claude that was already running gets them once it has loaded
the hook. If they do not appear, start a new one. The keys appear only for
[requests that DeckShep can answer safely](#row-3-for-rex-on-mac). For any other, such as
a file edit, an MCP tool, a plan or a question with several answers, the first key says
**Answer in Rex**. **Set up answers** means that Claude answers are off.

Neither the terminal title nor the status line is changed.

In Rex, rows 1–2 use Rex discovery, owned program-status records, terminal titles
and physical pane selection. They work without Codex/Claude hook or daemon
metadata. Row 2 remains Next agent / Page / Collapse; Page is local and Collapse
removes closed slots after fresh Rex discovery. Missing titles fall back to the
Rex session label or Codex/Claude Code. Row 3 keeps provider-specific settings,
identity and input guards; provider details do not override the Rex agent bar.

The Herdr App profile uses the same agent and navigation positions. Tiles,
Next and Attention select locally or request an App pane with verified publisher
and separate consent. Page, Collapse and grouping act locally. A changed App selection reveals its bank once; later Page browsing is
preserved. The third row is blank while agent controls are deferred, and saved
provider overrides stay inactive. [Herdr App guide](HERDR-APP.md)

### Group agents by Rex session

With many agents, press **Group by session** on row 2, column 4. The key appears
once Rex has agents in more than one session. Press it again, now **Show all
agents**, to return to the flat row. Grouping is off by default, applies to the
whole Rex profile and is remembered across restarts.

- **Session list.** Each row 1 key is a Rex session: its label, how many agents
  are live, and the most urgent state among them (asking or approval, error,
  done, working, ready). A session without a label shows its position, such as
  **Session 3**. The dot marks the session you are using.
- **Inside a session.** Press a session to see only its agents, on the usual
  agent keys. **Back** takes over row 2, column 4 and names the open session.
  To ungroup from here, press Back and then **Show all agents**. A quick second
  tap on Back is ignored, so it does not ungroup by accident.
- **Other keys.** You can assign Back or the grouping key to any key. An assigned
  grouping key also works inside a session.
- **Page** moves through sessions in the list and through agents in a session.
- **Attention** and **Next agent** still cover every session, and open the
  session of the agent they visit.
- Choosing a pane in Rex moves an open session along with you. The session list
  stays open until you press a key.

Grouping, opening a session and pressing Back only change the deck. A press queued before
the row changed is refused with **Press again** or an alert. Saved settings that
include this option are not read by DeckShep 1.5.0-beta.1 or earlier: after a
downgrade, that version uses its defaults with consent off.

### Group agents by Herdr space

The Herdr App profile groups the same way, by space instead of session. Press
**Group by space** on row 2, column 4, and **Show all agents** to return to the
flat row. It is off by default, saved separately from the Rex setting, and
remembered across restarts.

- **Space list.** Each row 1 key is a space: its Herdr name, how many agents are
  live, and the most urgent state among them. A space without a name shows its
  folder. The dot marks the space holding the agent Herdr reports as selected.
- **Inside a space**, the agent keys, **Back**, **Page**, **Attention** and
  **Next agent** work as they do inside a Rex session.
- Choosing a pane in Herdr moves an open space along with you. The space list
  stays open until you press a key. If Herdr's view becomes unavailable, an open
  space returns to the one you are using.

Grouping sends nothing to Herdr and needs no focus consent. Once you have used
the grouping key, DeckShep 1.5.0-beta.3 or earlier cannot read the saved
settings: after a downgrade it uses its defaults with consent off.

## Mac profile

The **Mac** profile gives local coding chats in the Claude and ChatGPT desktop
apps their own keys. To set it up:

1. Choose the **Mac** profile in Stream Deck. A new user sees chats and agents right
   away. For Rex agents, enable **Remote Control** in Rex.
2. Select one of its keys to open the settings. Under **Claude** or **ChatGPT and
   Codex**, click **Turn on status and controls**, check the change, then click
   **Apply**. For Codex, also trust the new hooks with `/hooks` in the Codex CLI and
   restart ChatGPT. `/hooks` does not work in the app.
3. For Rex, turn on **Allow Rex controls** if you want **Queue** and **Interrupt**, and
   to answer agents that wait for you. For Claude's answers, step 2 is needed too.
4. For the microphone key, allow **DeckShep Dictation** in macOS. The settings show the
   steps while it is missing.
5. Change the **Queue message** if you like. It starts as a request to continue the
   agreed task.

The line under each app says what it does now and what is left to do.

| Setting | New user | After an upgrade |
| --- | --- | --- |
| Show Claude, ChatGPT, Rex and Herdr App | On | As you left it |
| Open Herdr App agents from the deck | On | As you left it |
| Microphone key | On, waits for macOS | As you left it |
| Status and controls for Claude and for Codex | Off | As you left it |
| Allow Rex controls | Off | As you left it |
| Theme | Quiet mark | Quiet mark |
| Animation | On | As you left it |
| Occasional Shep animations | Off | Off |

After an upgrade, **Use recommended settings** turns on the first three rows where you
never made a choice. Anything you turned off stays off. The button goes away when nothing
is left to choose. The switches are under **Advanced**, where you can also turn controls
off and keep status. [Why these start on](adr/0013-recommended-mac-settings.md)

How it behaves:

- Each chat active in the last 24 hours has its own key. With an app's chats turned
  off, the running app has one key, and a press brings it forward.
- Status adds Working, Asking, Approve and Done. A chat that is not doing anything says
  Idle. Until an app's hooks have reported once, its chats say **No status**.
- A long chat title takes two lines. Status band then leaves out the folder. Titles that
  would look the same show the part where they differ, such as **…tests** and
  **…docs**.
- The dot marks the chat you looked at last, however you opened it. **Done**
  clears after its chat has been on screen for two seconds, with its app in
  front. Both apps save which chat they show, but not officially. If DeckShep
  cannot read that for ChatGPT, the dot marks the Codex chat you last opened from
  the deck or sent a message in, and **Done** clears after you press its key or
  send another message.
- Press **Attention** again to go to the next chat that needs you: first the
  chats that ask a question or approval, then errors, then finished replies.
- Row 2 works as in Rex, with [**Group by app**](#group-and-sort-agents-on-mac) in
  column 4 and **Sort by** in column 3 while there is no gap to collapse. While controls
  are off, row 3 of a desktop chat has only the [microphone key](#the-microphone-key).

### Visit ChatGPT Work Mode conversations on Mac

Under **Advanced**, enable **Show ChatGPT chats** and **Show visited Work Mode
chats**. The second switch starts off, including after upgrades. Selecting it
saves a new Mac setting. Versions that predate this switch may reject those
settings after a downgrade and start with consent off.

Visit a Work Mode conversation in ChatGPT. When the app saves both its path and
a recognizable Work model marker, the key shows **Work** and **Open**. A project
name appears when available. Numbers distinguish multiple Work keys. If a chat
has no marker, it may first appear during the next turn. The app can also omit
the marker entirely. DeckShep cannot list the full Work history.

Press a key to request that conversation in the running ChatGPT app. **Requested**
means the link was sent. DeckShep remembers visits only in memory, for up to 24
hours after the route was last seen and within the same ChatGPT launch. Revisit
a chat if its key disappears. Work keys have no status, microphone or reply
controls. Local Codex hook settings apply only to local sessions.
[How Work discovery works](adr/0015-chatgpt-work-mode.md)

### Group and sort agents on Mac

**Group by app** gives each app one key with its count and most urgent status. Press it
to see that app's agents. Inside an app, **Back** takes the place of **Next agent**. It
goes one level up and names the open group. **Next agent** on the list of apps goes to the
next agent and shows all agents again, like **Show all agents**.

If your Rex agents are in several sessions, column 4 then says **Group by session**. Press
it to give each session one key, and press a session to see its agents. **Show all Rex
agents** ends the grouping. **Herdr** does the same with spaces. DeckShep remembers the
choice for each app. A session or space without a name has a number, such as
**Session 2**.

When there are no gaps to close, the **Collapse** key becomes **Sort by** and names the
order that a press applies. The next press applies the next order.

- With all agents in one row: **App**, **Status**, **Oldest**, **Youngest**, **Time in
  Done**.
- With **Group by app** on: **Project**, **Session**, **Space**, **Status**, **Oldest**,
  **Youngest**, **Time in Done**. **Session** and **Space** appear only if there are
  several.

**Status** starts with agents that wait for you, then errors, finished replies and working
agents. **Oldest** starts with the agent that DeckShep has known longest, and **Youngest**
with the one it found last. DeckShep counts from when the profile started, so agents that
were already there have the same age and keep their order. **Time in Done** starts with the finished reply that has waited
longest.

Each press sorts once. Keys then stay in place, even if a status changes, until you press
again. New agents join at the end. In the app list, the app keys stay where they are and
the agents inside each app are sorted. The order is not kept when Stream Deck restarts.

### What a press shows on Mac

| When | The key shows |
| --- | --- |
| At once | The key looks pressed in, a little smaller: DeckShep has your press. |
| After 200 ms | A small open arc: the result is still to come. |
| After one second | **Checking** while DeckShep reads the apps and has sent nothing yet, or **Pending** while it waits for an app or for another key's press. |

For **Next agent**, the time counts from when you let go or the hold begins. The mark goes
when the result arrives. Pressing the same key again before that does nothing. If DeckShep
refuses the press, the key says why, such as **Press again**.

An agent's own key always opens that agent, so it works on the first press even if another
app has just come forward or the agent's status has just changed. **Attention** goes to the
agent it named, also after another app has come forward. It says **Press again** if that
agent no longer needs you for the same reason, or if another chat or pane of that app has
come into view. A desktop chat's own key says it too if that happens while the press is being
checked. **Next agent** starts from the agent in front, so any such change stops it.

### What moves on Mac

When something new happens to an agent, its whole key moves once:

| What happened | How the key moves |
| --- | --- |
| An agent asks or needs approval | It beats twice, like a heart |
| An error | It shakes from side to side |
| A finished reply | It hops |
| **Attention** has reached its agent | That agent's key pops up |

If the agent has no key on this page, **Attention** shows it when it goes to that agent. Only
one key does this at a time, and a request comes before an error or a finished reply. Nothing
is repeated or saved up while the deck shows another profile. A press works as always. Turn
off **Animate working keys** under **Advanced** to stop all of this.

### Choose a theme

**Theme** in the Mac key settings changes how every Mac key looks. It changes no
press.

The selected agent has a white dot in the corner. Every other agent's key is dark.

- **Quiet mark** is the default. It has a large logo behind the text and fills the
  selected key with its state's color. Other keys show the state in color at the bottom.
- **Status band** has the logo in the corner and the state's color in a band at the
  bottom. The band is brightest on the selected key, and dark on others that need nothing
  from you.

Both show the title, the project folder and the state. Quiet mark has the folder at the
top. If no folder is known, or if it is the same as the title, the app is there instead:
**Desktop**, **Rex** or **Herdr**. Status band always has the app at the top, and leaves
out the folder when it is the title or when the title needs two lines.

**Attention** names the agent it goes to. If that name looks like another one, it says
**Other group**, the page or **Other agent** instead.

The three dots of a **Working** agent move twice a second. Turn off **Animate working
keys** under **Advanced** to keep them still. The Rex and Herdr App profiles share this
setting.

### Shep

Turn on **Occasional Shep animations** under **Advanced** in the Mac key settings, and an
Australian Shepherd may look in on a working agent's key. He waves, peeks in from the top,
fetches a ball or flies past in a cape. Every third time a sheep comes instead, on its own.
It grazes, hops across or pops up from below. This is off until you turn it on, and needs **Animate working keys**.

- A visit takes 1.75 seconds. He comes only to an agent that has worked for a minute
  without a pause, once per task, and at most once in five minutes on the whole deck.
- He stays away while any agent has an error or waits for you, and while row 1 lists
  apps, sessions or spaces.
- Any press, new request, finished reply or move of the dot ends the visit at once. A press
  does what the key says, as always.
- He may cover part of the key's text while he is there, but never the dot. He says
  nothing about how the work is going.

### Show Rex agents on Mac

The Rex switches in the Mac key settings are independent of the Rex profile.
With **Show Rex agents** off, Mac never contacts Rex. If Rex is not installed,
DeckShep looks for it again every 15 seconds.

- **Show Rex agents** reads the connected app's panes, titles and process-owned
  status every two seconds without provider hooks or daemons. A tile press
  refreshes its own pane. Next, Previous and Attention refresh the roster.
  Reports expire after 24 hours. An agent whose last one was **Idle** or
  **Done** then shows **Idle** for as long as it stays open.
  **Group by app** groups both providers under Rex, and by session if there are
  several. Slow or offline panes
  keep their keys.
  After you quit Rex, its keys say **Closed** until **Collapse**, even if its
  background server keeps the agents running. If you open Rex again before that,
  its agents get their keys back. Rex Beta's keys stay **Unmatched** instead.
- An agent key, Next, Previous or Attention
  can select the session and window, focus the pane and bring Rex forward.
  The dot moves once DeckShep sees that pane in front. If a write fails or times out,
  the key says **Focus unknown**. Earlier steps may have taken effect. DeckShep
  stops there and never retries.
- **Allow Rex controls** also checks for a changed pane before a press. After a
  change, Next, Previous, Attention and row three say **Press again**.
  When session focus is ambiguous, the helper may temporarily copy a pane ID
  and restore the clipboard. With this switch off Mac skips these checks.
- The dot follows the visible pane when checks are on and signed Rex is in
  front. With several sessions attached, a switch Rex does not report can
  leave it behind until a press. Press the agent's key first.
  Viewing a pane for about two seconds clears **Done**, and takes a waiting
  request out of Attention. With several sessions, DeckShep checks this with
  two or three extra copies of the pane ID. While another pane is in view it
  makes up to seven, further and further apart. Press the agent's key, or leave
  Rex and come back, to make it look again. If you copy something in the same
  split second, the clipboard can go back to what it held before.
  Next and Previous can continue from a requested pane without moving the dot.

### Row 3 for Rex on Mac

Turn on **Allow Rex controls** for Queue, Interrupt and answers, with
**Show Rex agents** on. The switch starts off and covers Codex and Claude. DeckShep checks the visible
pane, its process and provider records. It can query a running Codex daemon.

The switch covers several saved settings. After an update that adds one, such as the
answers, the settings say **partly on**. DeckShep keeps to what was on until you
turn on the switch again. Once you use the switch, 1.6.0-beta.2 and earlier cannot read
the saved settings. After a downgrade they use their defaults with consent off.

Only the agent with the dot has keys here, while it is **Working** or waits for an answer
that DeckShep can give. Rex must be in front with at least one attached session.
**Open Rex first** means that another app was in front, and nothing was sent. A click on
Virtual Stream Deck can put its own window in front, so use a physical deck for these keys.

- **Queue** in column 2 sends the text already typed in Rex. The second line
  says **Typed in Rex**. Queue needs a verified chat and turn.
- **Interrupt** in column 5 sends Escape. It can also work without hooks when
  DeckShep verifies the running turn on screen. That needs an empty message
  box, and a Codex status line that is off or starts with the model.

When Codex asks to run a command:

- **Approve** in column 1 runs this one command. It never picks "don't ask again".
- **Deny and stop** in column 5 refuses it and ends the turn.

When Claude asks for permission or asks a question:

- **Approve**, **Deny** and **Deny and stop** have the same places as for a desktop chat.
  After **Deny**, Claude goes on without it. **Approve** never adds a rule or changes the
  mode.
- **Option 1** to **Option 4** answer one question with one choice.
- This needs Claude's controls, under **Claude** in the settings. The answer goes through
  that hook, so nothing is typed in Rex. You can still answer in Rex at any time, and after
  10 minutes only there. If you turned on Claude's controls in an older version, turn them
  off and on again. Until then a request waits for 40 seconds.
- A Claude that was already running gets the keys once it has loaded the hook. If they do
  not appear, start a new one.

Read the request in Rex first. The keys appear only when DeckShep is sure that Rex shows
all of it. They stay blank for a request that is too long for the pane, a file edit, a
Codex question, network access in Codex, and in Claude for MCP tools, plans, and several
questions or answers. They are also blank when Claude has two requests open, and after a
helper agent asked something, until Claude's next prompt. After an answer the row is blank
for a moment.

**Check input box** means DeckShep found a draft or no message box. **Check
Codex** or **Check Claude** means it could not verify a running reply. None of
these sends anything.

Dimmed keys explain why a control is unavailable and do nothing. All other
positions and states are blank, including background terminals alone.
Answer all other requests in Rex. **Check Rex** means the key may have worked.
DeckShep never retries.

### Show Herdr App agents on Mac

Mac checks the connected publisher before showing the roster. These settings are
independent of the Herdr App and Rex profiles. With **Show Herdr App agents** off,
Mac never probes Herdr.

**Herdr App’s data folder** is not the app. Leave it empty for the usual one,
`~/.config/herdr-app`. If you moved it, enter the absolute path.

- The logo identifies the provider. Status band also names the app, **Herdr**. In Quiet
  mark, an agent in a project folder can look like a desktop chat of the same provider.
  **Group by app** keeps its agents together, by space if there are several. An
  unavailable pane keeps its key.
  A closed pane leaves a gap until **Collapse**, and so does every agent after you
  quit Herdr App.
- **Deck only** means a press shows **Focus off** and leaves the dot alone.
  Next, Previous and Attention skip these agents. Attention counts only agents
  it can visit. **Open Herdr App agents from the deck** lets an agent key, Next, Previous or
  Attention request a pane once and then bring Herdr App forward.
  The dot moves once Herdr reports that pane while its app is in front. If it stays
  put, Herdr accepted the request but DeckShep did not see the switch.
  Keyboard focus is unverified. **Focus unknown** means delivery is uncertain.
  DeckShep never retries the request.
- After another Herdr pane has come into view, Next, Previous and Attention say
  **Press again**.
- The dot follows the pane Herdr reports selected while its verified process is
  in front. With another unrelated app in front it stays put. Only a
  foreground selection can clear **Done** after two seconds. Row 3 stays blank.

Older versions that do not recognize the new Mac settings reject the saved
settings after a downgrade and start with defaults and consent off.

### Row 3: answer a desktop chat

Row 3 acts on the chat with the dot. It is blank while row 1 lists apps, sessions or
spaces, because the dot then does not show which chat it is. Only a microphone key that is
listening stays, so that you can stop it. Controls are separate for each app. They turn on
and off with status, which they need. Under **Advanced** you can turn them off on their
own. If you turned on **Show status** in 1.5.0-beta.4 or earlier, turn on controls there
yourself: DeckShep never adds hooks without a preview.

| The chat says | Column 1 | Column 2 | Column 3 | Column 4 | Column 5 |
| --- | --- | --- | --- | --- | --- |
| Idle, Done, Error | | | Microphone | | |
| Working | | Queue | Microphone | | Stop next step |
| Approve (Claude) | Approve | Deny | | | Deny and stop |
| Asking (Claude) | Option 1 | Option 2 | Option 3 | Option 4 | |

- **Approve**, **Deny** and the options appear only while Claude is in front and
  shows that request. Read it there first: a key cannot show it. You can always
  answer in Claude instead, and after 30 seconds only Claude can.
- **Approve** allows that one request. It never adds a rule or changes the mode.
  Claude's plans, and questions with several answers, are answered in Claude.
- ChatGPT hides a request while DeckShep holds it, so its approvals and questions are
  answered in ChatGPT. The chat's key says **Asking** or **Approve**, and a press
  opens it.
- **Queue** holds your saved message until the reply ends, then sends it once. Press
  it again to remove the message. Stopping the chat, a failed reply or restarting
  Stream Deck also removes it.
- **Stop next step** refuses the agent's next tool and asks it to end its turn. The
  tool that is running, and text being written, still finish. A few tools, such as
  Codex web search, cannot be refused.
- A chat gets these keys after its next message or tool, once its app has loaded the
  new hooks. Until then, **Queue** and **Stop** of a working chat are grey and say why:

  | Grey key says | What to do |
  | --- | --- |
  | Restart ChatGPT | ChatGPT was open before you turned its controls on. Quit it and open it again. |
  | No signal yet | Send a message or wait for the agent's next tool. If it stays in ChatGPT, trust DeckShep's hooks with `/hooks` in the Codex CLI, then restart ChatGPT. If it stays in Claude, check that `/hooks` lists them. |
  | Not connected | DeckShep cannot listen for the apps. If it stays, restart Stream Deck. |

- **Check the app** means that DeckShep cannot tell whether an answer arrived. It
  never sends one twice.

### The microphone key

The key in column 3 uses the dictation of the Claude and ChatGPT apps. It does not need
hooks. The [README](../README.md#talk-to-a-desktop-chat) has the setup.

- **Hold it** for about half a second or longer to talk until you let go, or **tap it**
  to start and tap again to stop.
- Your words wait in the app's message box. DeckShep never sends them, sees them or
  records sound. It only presses the app's dictation shortcut.
- It works while the selected chat's app is in front. If the key says **Chat not ready**,
  press the chat's key first. ChatGPT does not always say which chat it shows, so check
  that the right one is open.
- It stops after two minutes, and when you open another chat, leave the app, or
  Stream Deck closes.
- While an app listens, the key stays in column 3 so that you can stop it, even when a
  question would use that place.
- **Finishing** ends when the microphone is off. The app may need a moment longer to
  write your words.

| The key says | What to do |
| --- | --- |
| Allow access | Allow **DeckShep Dictation** in macOS. The settings show the steps. |
| Set shortcut | Set a dictation shortcut in the app: one letter, digit or function key with Command or Control. |
| Chat not ready | Bring the chat to the front. |
| App not open | Open the app. |
| Mic in use | The app already uses the microphone, such as for a voice chat. End that first. |
| Did not start | The app did not listen. Check its microphone permission and the shortcut, then try again. |
| Stop in app | The app still listens. Press the key once more, or stop it in the app if the key is grey. |
| Unavailable | DeckShep could not start its helper or read the app's shortcuts. |

DeckShep 1.5.0-beta.5 or earlier cannot read saved settings that name Rex, Herdr App,
a theme or the microphone key. A new user's settings name them from the first start, and
an upgrade does so once you change one or click **Use recommended settings**. Beta 4
cannot read a **Queue message** either, and beta 3 no Mac setting. After a downgrade they
use their defaults with consent off, for every profile.
The [Mac profile plan](plans/MAC-PROFILE-PLAN.md) has the details.

## Key map (Stream Deck MK.2, 5×3)

One page, no folders. Row 1 shows agents, row 2 navigates, row 3 controls the
selected agent in Rex. Herdr App’s third row stays blank, and the Mac profile has
[its own](#row-3-answer-a-desktop-chat).

| | Column 1 | Column 2 | Column 3 | Column 4 | Column 5 |
| --- | --- | --- | --- | --- | --- |
| Row 1 | Agent | Agent | Agent | Agent | Agent |
| Row 2 | Next agent | Page | Collapse | Group by session or space, Show all agents or Back | Attention |
| Row 3, ready | | | | Mode (Codex only) | Interrupt |
| Row 3, working | Steer | Queue | | | Interrupt |
| Row 3, background | | | | | Stop |
| Row 3, question (Codex) | Up | Down | Confirm | Esc | Interrupt or Toggle |
| Row 3, approval (Codex) | Up | Down | Confirm | Esc | Interrupt |
| Row 3, question (Claude) | Option 1 | Option 2 | Option 3 | Option 4 | |
| Row 3, approval (Claude) | Approve | Deny | | | Deny and stop |

| Key | Tap | Hold (450 ms) |
| --- | --- | --- |
| Agent | Focus that agent | |
| Session or space (grouped row) | Show its agents | |
| Back (grouped row) | Return to the session or space list | |
| Group by session or space / Show all agents | Turn grouping on or off | |
| Next agent | Focus the next agent | Focus the previous agent |
| Page | Next group of five | Previous group of five |
| Attention | Focus the first other agent that needs you | |
| Row 3 keys | The labelled control | |

A key with a hold action acts when you release it, or at 450 ms if you keep
holding; a small corner mark shows which keys have one. All other keys act on
key-down. Both gestures use the state the key showed when you pressed it, and a
press that waits more than two seconds behind other work is refused with
"Press again".

In Rex and Herdr TUI, **Attention** stays blank until another agent is waiting on a question or
approval, has an error, or has finished, in that order of priority. It shows the
kind and the count, including agents on other pages. Pressing it focuses the
first such agent exactly as its own agent key would and moves the page to it.
In Herdr App, tap Attention to select its first agent locally or request its pane when verified focus is enabled.
A finished agent that has been selected in the terminal for two seconds shows
Ready, and Attention stops counting it.

Each agent key pairs its colour with a shape beside the status word: disc Ready,
triangle Working, half disc Bg task, `?` Asking, `!` Approve, check Done, cross
Error, ring Unknown.

## Install or upgrade

The bundle includes **Rex**, **Herdr App** and **Mac** `.streamDeckProfile` files. Import each profile you want to use. On upgrade, keep your existing profiles and import only the new ones, once each. The source installer adds only missing profile UUIDs and preserves existing layouts, including customized Rex keys. It backs up profiles and the previous plugin first.

Older unmarked keys safely default to Rex, even if the former global controller preference was Herdr. The first load migrates explicit consent, custom prompts and Herdr connection preferences to versioned settings. A legacy preference projection is retained for older-plugin rollback; restore your backup when you need an exact rollback of all settings.

Select Herdr and enter your intended local session socket in a key’s settings. The plugin does not guess a socket or automatically create/attach a session. See [Herdr setup](HERDR.md#setup). Rex retains its separate consent and setup; see [Rex setup](INSTALL.md).

Copied scoped keys retain their controller binding. Newly dragged or legacy unmarked keys default to Rex. Use the supplied profiles to keep controller bindings consistent. Copies of the same backend profile share that backend’s controller state; this release does not provide separate state per device or multiple simultaneous Herdr sessions.

See [uninstall instructions](UNINSTALL.md) to remove either profile or the shared plugin. Claude and mixed-agent controls remain a development preview with automated coverage only; separate profiles do not establish native-control compatibility.

## Herdr App settings

The App home and plain-focus-request consent are independent of Rex and TUI.
Fresh installs and migrations grant no App consent. App-reported panes and deck
selection stay separate from provider/chat identity. Plain focus requests require
explicit consent, a verified connected publisher and a matching command contract.
See [App setup](HERDR-APP.md).
