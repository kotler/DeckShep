# 0011 — Show which agent needs attention and acknowledge each press

Status: proposed, 2026-12-23. First trial on the Rex profile with Signal artwork
on the 15-key Stream Deck MK.2. The Mac profile has its key themes, its named Attention
destination, **Sort by**, [press feedback](#how-a-key-responds), [motion cues](#when-motion-earns-a-place)
and [Shep](#shep-and-the-occasional-sheep). That is all of this proposal that can be built for it.
The Rex and Herdr App profiles stay unchanged until the owner decides whether they stay
([ADR 0012](0012-mac-profile-for-every-agent.md)). The trials with people under
[Scope and acceptance](#scope-and-acceptance) have not been run.

## Decision

**Show the destination before a press, acknowledge it immediately and confirm
the outcome only when observed.** Keep agent positions stable until the user
chooses **Collapse** or **Sort by**. The controller publishes each key's
state and action together. It can then add or cancel visual feedback without
changing what a press does.

Suppose **Build** is selected, **Tests** failed, **Docs** finished and **Deploy**
needs permission on page two. Attention should read **Go to / Deploy / Waiting**
with **3 total** if it fits. A press marks Attention immediately. When Rex reports
Deploy selected, its bank appears with the dot on Deploy. **Approval** stays on
the agent key. The count can fall to two because Deploy is now selected. Only a
separate, guarded **Confirm** can answer the highlighted choice from the deck.

The decision covers that separation, manual sorting, the order of Attention
visits and the priority of feedback. Artwork, animation durations and Shep
are trials. Each can be dropped independently.

## Context and evidence

The December 22–23 studies of agent workflows, key artwork, motion, frame
rates and responsiveness exposed three problems. The
[Rex fixture](../../tests/helpers/plugin-harness.js) reproduced the
navigation and timing findings on `2810acd` with a synthetic clock. A second run
on `8243c2d` gave the same destinations, visits, 750 press times, contrast, label
and image request counts. The delayed discovery, focus change and polling cases
were not run again, but the Rex controller, key faces and renderer are unchanged.

| Question | What we observed | Design consequence |
| --- | --- | --- |
| Where will I go? | Five different off-page destinations produced identical images on all 15 keys. With three waiting agents, six presses visited Cache and Index alternately and never reached Deploy. | Name the destination and rotate visits among equally urgent agents. |
| Did my press register? | In 750 deliberately delayed trials, the first busy image took 200–449 ms for a direct press, 310–559 ms for a 110 ms tap on Next, and 650–899 ms for a hold. A blocked discovery delayed a direct response to 800 ms in another trial. | Send press feedback independently of discovery and animation ticks. |
| Can I read the result? | In 72-pixel mockups the lowest sampled contrast on Done rose from 2.24∶1 at peak pulse to 5.05∶1 with a subdued mark, a dark overlay and no pulse. Prefix truncation left only 22 distinct labels for 28 synthetic titles. | Keep the name field still and check for collisions after fitting. |

The Mac profile and Omarchy already solve part of this. Their
[shared roster](../../src/domain/window-roster.ts) rotates Attention among equally
urgent agents, and Mac chat titles that would look the same
[show where they differ](../../src/render/title.ts). Rex and Herdr App do neither.

[Autonomous Harness Pro](https://www.autonomous.ai/meet-harness-pro) surfaces
pending decisions. [Work Louder’s Claude integration](https://github.com/worklouder/claude-plugin#controls)
assigns sessions to familiar physical keys. Combine those strengths by putting
urgency on Attention while leaving reordering to the user. Borrow the
[Codex Micro](https://learn.chatgpt.com/docs/features/codex-micro) distinction
between switching sessions and answering a request.

## What the keys say

- **Row one identifies the agent and state.** Keep the bold name and project
  left aligned. Test a written provider above them, a dark title field and a
  colored band at the bottom against a quieter three-line face with an 8%
  provider mark and 12% dark overlay. Keep photos and wallpaper out of the
  text field. Reserve one white mark for selection.
  **Offer both faces as themes**, as the owner decided on 2026-12-23:
  the band as **Status band**, the three-line face as **Quiet mark**. The merged Mac
  profile also has to name the app, so Status band's top line is the provider's mark
  and the app: **Rex**, **Herdr** or **Desktop**. The project keeps its own line,
  except under a title that needs two.
  After trying both on the deck on 2026-12-24, the owner chose Quiet mark in place of
  Signal in the Mac profile, and found Status band's provider marks and the selection dot
  hard to see. The dot also had the same shape as **Ready**. So Status band has a solid
  white mark, 16 pixels wide. Quiet mark keeps its large mark behind the text, centered
  on the key and now at 2∶1 instead of 8%. That is as bright as 4.5∶1 text over it
  allows.
  The owner also found a white frame hard to see, a slightly dimmed key not distinct
  enough and a white or colored top wrong. After seeing a ribbon, a pin and a pointer, the
  owner kept the dot. It is now 10 pixels wide instead of 6, and 4 pixels in from
  the corner's edges, because the deck rounds a key more than the artwork does. The selected
  key is filled with its state's color in Quiet mark, and has the brightest band in Status
  band. Every other agent's key is dark.
  In the Mac profile **Ready** became **Idle** with a coffee cup, so that the dot has a
  shape of its own, and **Working** became three moving dots. The dots are an exception to
  the motion rules below. On 2026-12-27, the owner chose the same two themes for
  Omarchy, with **Quiet mark** as the default when no theme is saved and **Status
  band** selectable through the existing private configuration CLI. Omarchy keeps
  its own window and agent identity, grouping, status, consent and input guards.
  Its terminal keys name **CLI**, not **Desktop**. The other profiles keep
  Signal, Ready and their own shapes.
  The owner also moved the project to Quiet mark's top line in place of the app. The app
  is there only when no project is known or the project is the title. So a Rex or Herdr
  agent can look like a desktop chat of the same provider, which the owner accepted.
- **Row two controls navigation and layout.** Use a bent arrow for Attention
  and distinct symbols for Next, Page, Collapse, Sort by, grouping and Back.
  Keep the hold corner visible. Leave unavailable slots blank. In the Mac profile, Back
  takes the place of Next agent inside a group, and the grouping key stays (ADR 0012).
- **Row three names the action.** Keep the verb and its qualifier together,
  such as **Confirm / highlighted**. Keep unavailable controls dim. No status,
  decoration or successful navigation adds a control.

Pair every state with text and a shape. Try a slate disc for **Ready**, a blue
triangle for **Working**, a half disc for **Bg task**, a drawn question mark for
**Asking**, a warning triangle for **Approval**, a green check for **Done** and
a cross for **Error**. Preserve distinct unknown, closed, empty and offline
faces. Reserve action verbs for controls that can perform them. Agent keys say
**Approve** today, the same word as the Mac key that approves a request, so
change the status to **Approval**.

Check at 72 × 72 pixels, including grayscale, glare, host overrides and a finger
over the center. Keep lettering at least 20 units on the 144-unit canvas.
Use [4.5∶1 for text](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html)
and [3∶1 for essential shapes](https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html)
as design checks in every frame.
Drop decoration before reducing legibility. Keep feedback within 15 characters
at whole words and inspector messages within 160.

Preserve established aliases and short names. When labels collide, fit the
distinguishing suffix on the newcomer first, ellipsize by grapheme cluster and
check again. Mac chat titles change every colliding label at once, so compare
the two. Keep the project visible. A fitted label never establishes identity.

## Sort by shares the Collapse key

Use **row two, column three** for both actions. When there are gaps to close,
show **Collapse**. Otherwise, show **Sort by** with the next criterion on the
second line. A tap applies the displayed choice immediately and the key then
offers the next one. There is no menu, hold or double-tap delay.

On 2026-12-24 the owner added **Time in Done** for every view, and **Project**,
**Session** and **Space** for agents grouped by app. The Mac profile has this key.
The other profiles do not have it yet. On 2026-12-26 the owner split **Age**
into **Oldest** and **Youngest**.

| View | Successive taps when Collapse is absent |
| --- | --- |
| Ungrouped | App → Status → Oldest → Youngest → Time in Done → App |
| Grouped by app, on the app list and inside an app, session or space | Project → Session → Space → Status → Oldest → Youngest → Time in Done → Project |

Skip **App** while the row is grouped by app or has only one app. Offer
**Session** only where Rex agents in view span several sessions, and **Space** the
same way for Herdr. Leaving the group restores the full cycle. Changing groups alone
never sorts agents. The key is blank when no two agents could change places.

| Criterion | Order |
| --- | --- |
| Status | Waiting for an answer or approval first, then Error, unseen Done, Working, background, Ready and unknown. Include the selected agent. |
| App | Alphabetical by displayed app name, keeping agents from the same app together. |
| Project | Alphabetical by folder name. Agents without a known folder come last. |
| Session, Space | Alphabetical by the name on its group key. |
| Oldest, Youngest | The longest or the shortest known agent first, measured from when this roster first saw it. A status change never resets its age. |
| Time in Done | Unseen Done first, the longest wait at the front. Rex and the desktop hooks report when a reply finished. Herdr does not, so its wait starts when DeckShep first sees it. |

Sort once across all pages of the current agent list. Inside a group, sort
only its agents. From the app list, apply the sort within each app and
keep the app keys in place. A list of sessions or spaces does reorder, because the
owner asked to sort by them. Each key goes where its first agent lands. Preserve the previous order on ties. Later
status changes update labels without moving agents. Keep the current page
and the same selected agent, even if its key moves off-page. Recompute page
labels and Attention's destination from the new order. Sorting cannot mark a
reply seen or advance the Attention visit history.

Publish the new faces and press mappings together. If a gap appears, restore
Collapse immediately. After the last gap closes, resume the next sort choice.
Capture the action, criterion, grouping and roster at key-down. If the shared
key changes meaning before a press runs, reject that press. A tap intended to
sort must never close a gap, or vice versa. Preserve custom key assignments
and the existing offline behavior.

## How Attention chooses a destination

Derive the caption, reason, count and captured target from **one published
roster**. Use the existing [navigation snapshot](../../src/domain/navigation.ts).
Prefer a safe, unique alias or title. Fall back to **Page 2** or **Other group**
if showing a name would be ambiguous or disclose private work. Omit an
uncertain location. Never read conversation text to fill a label. Count all
eligible other agents across banks. Drop the count if it crowds the label or
people mistake it for the number of approvals.

1. Preserve the Rex exclusions for the selected pane and control target.
   Rank waiting questions and approvals first, then errors, then unseen Done.
   Leave Attention blank when nobody qualifies.
2. Within the highest available priority, start after its last confirmed
   Attention visit and wrap in stable slot order. From Build, three unchanged
   waits must yield **Cache → Index → Deploy** in three successful presses,
   including across groups and banks. Start from the rule in the shared roster,
   which keeps one last visit across all priorities.
3. Advance only when Rex reports the captured destination selected. Keep this
   history in memory for the live roster. Invalidate it on replacement or
   reconnect. Reconcile closures, grouping, sorting and Collapse by identity.
   A slot reused by a new agent inherits nothing.
4. Recheck the captured destination and reason before acting. If either is
   stale, refuse and show the new candidate. Never redirect a captured press.
   Failed, hidden, expired or uncertain jumps do not advance the visit order.

Keep Rex navigation independent of provider hooks and daemons. In the
inspector, distinguish discovering an agent from confirming focus. When the
outcome is unknown, say **Jump requested. Check Rex.**

## How a key responds

The [controller](../../src/app/controller.ts) retains the last complete face
and its press context. Keep separate, temporary visual state for each active
press. During discovery, a receipt can reuse a still-valid face without
publishing half a roster. It cannot recapture a target, change the mapping
or restart the arming clock.

Keep deadlines and task identity in the controller. Give the pure
[renderer](../../src/render/spec.ts) only the resulting marks and a discrete
frame number. Identical frames still hit the [cache](../../src/render/frame.ts).
An unchanged key sends nothing. Keep animation clocks and phase out of the
press stamp. Preserve the timestamps that identify requests.

| Moment | Proposed feedback |
| --- | --- |
| Key-down on an available action | Show a neutral inset edge immediately. It means “press received.” Send an already available result directly. Keep the name, status and selection mark intact. |
| Gesture resolves | Direct keys act on key-down. Next and Page tap on release or hold once at 450 ms. Preserve the original key-down time and context for both. |
| 200 ms after gesture resolution | Check once at this deadline. If still pending, show a small open arc. A repeat press cannot issue another action. |
| One second after gesture resolution | If still waiting, replace the arc with **Checking** during an actual read or **Pending** for an outstanding result. Never freeze a spinner or invent progress. |
| Result, refusal or loss of visibility | Clear pending art before publishing the outcome. Preserve the scoped reason and host alert on refusal. Discard callbacks for retired keys. No minimum display time. |

A focus change at 205 ms generated both a ring and a plain result in the same
millisecond. Coalesce those updates. Bind every delayed draw to the current
appearance, generation, target and press. Recompose from the latest valid face
so an old callback cannot erase a newer request, refusal or selection.

The Mac profile has this feedback since 2026-12-24, in both themes:

- On key-down the whole key is drawn at nine tenths of its size, as if pressed in, until
  the result or the arc. This replaces the inset edge above: the owner tried a white one
  on 2026-12-24 and did not like it. Each later mark replaces the one before.
- The arc stands still. It needs no animation and looks the same with motion off.
- **Checking** and **Pending** take the key's top line, so the title, status and dot stay.
  **Checking** means that DeckShep reads and has sent nothing yet. **Pending** means that
  the app has the request, or that the press waits behind another one.
- The mark belongs to the face that was pressed. As soon as the key means something else,
  its agent's state changes or the dot arrives, the mark goes. So the result comes in one
  image without it. An app that comes forward before its chat does not end the mark.
- A press that is refused still shows its reason. There was no host alert to keep.

Rex and Herdr App keep the turning ring. Omarchy uses the Mac theme press
feedback since 2026-12-27. Since 2026-12-25 **Page** and the other Mac
keys that only change the layout act on the slots that the keys show, without a reading. A
press still waits for an earlier one.

Keep three delays separate.

- **Press to feedback.** Target 95% of host image requests within 50 ms of
  key-down and 95% of visible responses within 100 ms of a physical press.
  [Apple’s responsiveness guidance](https://developer.apple.com/documentation/xcode/improving-app-responsiveness)
  informs the target. The fixture measures image requests only.
- **Gesture to outcome.** In a six-agent fixture, Page released at 90 ms but
  the row first changed at 890 ms after an imposed discovery delay. Test local
  paging from a coherent snapshot, publishing faces and press mappings together.
  Abandon the shortcut if the roster or generation changes. Page cannot grant focus.
- **Source change to display.** A two-second Rex poll saw persistent requests
  after 1 ms or 1,999 ms depending on arrival. Where trusted change events
  already exist, combine them into a fresh read and retain fallback polling.
  Preserve timeout handling. No extra consent, required hooks or replay of
  requests that already cleared.

[ADR 0002](0002-guard-pipeline-and-single-deliver.md) and
[ADR 0003](0003-capability-gated-controls.md) still govern every action.
Keep identity, process, focus, digest, cursor, generation and visibility checks.
Refuse a contextual press made during the 350 ms arming interval even if it
executes later. Refuse queue age over 2,000 ms with **Press again**. Preserve
single-use permits, the existing `deliver()` path and no retries. An uncertain
write must never invite another press as though nothing was sent.

## When motion earns a place

Publish every new fact immediately. Animate at most one key per deck. If
presses overlap, acknowledge each with a static mark and allow only the
active operation to animate. Otherwise prefer a new wait, then
an error, then an unseen completion. Use the matching visible agent or group,
or Attention only if it represents the hidden event. A selected agent can
signal its own wait. Leave no backlog. Seed the first observation silently.
Trigger a cue once per observed state change or identifiable new request.
Repainting, a timestamp change alone, paging or reconnecting cannot replay it.
The owner made one exception on 2026-12-24: in the Mac profile's themes the three dots
of every **Working** agent move, not one key per deck. They step twice a second, all
together, so five keys send at most ten images a second. The key's color and text stay
still, every frame keeps the contrast checks, and the animation switch stops the dots.
The frame number is not part of the press stamp.

When a new state arrives mid-cue, discard the remaining frames. A request
that has already cleared never appears just to finish a sequence.

| Event | Optional treatment to test | What remains |
| --- | --- | --- |
| Ready, Working or background | No continuous pulse. Mac and Omarchy themes move the dots of Working | Name, state word and shape |
| New question or approval | Amber edge brackets once, comparing 500 ms and 1 s | The request until its source clears it |
| Error | Edges contract over 500 ms | Cross and Error |
| New Done | Underline fades over 750 ms | Check and Done until two seconds of continuous Rex selection. Leaving early resets the dwell. |
| Confirmed Attention jump | A 500 ms destination accent, dropped if it competes with a request | The reported dot and the actual state |
| Ordinary navigation, offline or disappearance | No slide, flourish or exit delay | Current layout, offline face or no key |

After ten seconds of work, someone should be able to leave and return to
the same name and status. Show a known step only when observed. Never infer
a stall from elapsed time. With motion off, retain static press feedback,
text and shape. Drop decorative frames first when several things change at once.

The Mac profile has these cues since 2026-12-25, in both themes. The animation switch stops
them. What the table left open is settled like this:

- **The whole key moves, and nothing is drawn on it.** The owner did not like the edges and
  lines of the table above. The deck's keys are recessed, so their edges are hard to see.
- A new question or approval beats twice like a heart, in 0.8 seconds. An error shakes the
  key from side to side for half a second. A new Done hops, also for half a second. Where a
  confirmed **Attention** jump ended, the key pops up in 0.3 seconds.
- People found icons that move in place far better than a new color, also at the edge of
  their view, and small or jerky motion as well as large or smooth
  ([Bartram, Ware and Calvert, 2003](https://www.interruptions.net/literature/Bartram-IJHCS03.pdf)).
  Zoom distracted more than a short move, so only a request gets the repeated zoom. Something
  that grows also takes attention, unlike something that shrinks
  ([Franconeri and Simons, 2003](https://visualcognition.psych.northwestern.edu/publications/FranconeriSimons_Motion.pdf)).
- People read a heartbeat as "needs attention", a head shaking no as "cannot complete" and a
  bounce as "newly available"
  ([Harrison and others, 2011](https://faculty.washington.edu/garyhs/docs/harrison-CHI2011-kineticons.pdf)).
- They play at ten images a second, which is Elgato's limit. The dots of every **Working**
  agent stand still meanwhile, and a cue ends a visit of Shep. The text moves with its key
  and stays whole.
- The pop comes once the dot itself has arrived. Without that report within six seconds
  there is none.
- The cue is on the agent's own key, or on its group's key if that shows this agent, or on
  **Attention** if that goes to it. Otherwise there is none.
- News is a new state, or a new request ID in the same state. Rex may report only a time, and
  Herdr has no ID at all, so there a second request in the same state may go unmarked.
- The first reading of an agent is silent, also after the deck was hidden or a reading of
  the desktop failed.
- News of the same or a higher rank replaces a running cue. Lower news is dropped.
- A press on the key ends its cue. A cue is no part of the press stamp and does not restart
  the arming time.

### Shep and the occasional sheep

Test **Occasional Shep animations** separately, off by default. Turning off
either this setting or the main animation switch suppresses all cameos.
After 60 seconds of continuous Working activity, one visible key may briefly
show Shep, an Australian Shepherd. Allow one appearance per identifiable task
and at least five minutes between starts across the deck. Prefer the longest
eligible task, then slot order. Skip uncertain identities, background tasks
and any period with a pending decision, error or press.

An appearance can overlap a working label for 1.75 seconds, with 7 poses at
4 FPS or 14 at 8 FPS. Start with a slide in from the right, elbow tucked and
a short paw wave beside the cheek, then slide out. Compare the overhead peek,
left-side fetch, coffee from below and diagonal flyby.

**Occasionally a sheep wanders in.** For the trial, replace every fifth
appearance with a woolly sheep peeking in from the left. Shep leans in from
the right and tilts an ear. The sheep backs out and Shep ducks away. Both
stay inside the same key and share the same 1.75 seconds. Count starts in
memory only. The sheep never gets an extra turn, timer or setting.

No character, direction or prop conveys progress. Any press, urgent event,
completion, selection or visibility change, target replacement or disabled
setting cancels the entire overlay immediately. Restore the current face
without an exit sequence or replay.

The Mac profile has this since 2026-12-25, in both themes, as **Occasional Shep
animations** under **Advanced**. What the trial left open is settled like this:

- A visit has 14 poses at 8 a second. The dots of every **Working** agent stand still
  meanwhile, so the deck sends at most eight images a second for it.
- The owner asked for pixel art, drawn by Codex, and for the sheep to come alone. A pixel of
  the art is two of the deck's. The source is in `docs/images/shep`.
- Shep's visits take turns: the wave from the right, the overhead peek, the fetch from the
  left and the flyby. Every third visit is the sheep's, which grazes, hops across or pops
  up from below. This replaces every fifth visit with both in one key. The coffee from
  below is left out, because a coffee cup now means **Idle**.
- A task lasts until its agent is **Idle**, **Done** or has an error. A question interrupts
  it and restarts the 60 seconds, but earns no second visit.
- A visit cut short counts as the task's visit and toward the five minutes.
- Shep is drawn over the text but under the selection dot. Only an agent's own key gets
  him, never the key of an app, session or space.
- The visit is no part of the press stamp. A press on any key ends it first, and then acts
  on what the key showed.

## Alternatives and consequences

- **Raise the global frame rate.** At the 250 ms tick, five Working keys sent
  1,090 image requests in a minute. Sampling at 125 ms raised that to 1,960
  and still left a 200 ms minimum before the ordinary ring. Compare still,
  4 and 8 requested FPS on one cue. Treat [Elgato’s guidance](https://docs.elgato.com/streamdeck/sdk/style-guide/plugin-guidelines/)
  of ten programmatic calls per second as a conservative shared budget for
  sustained decoration. Physical FPS remains unmeasured.
- **Continuously sort by urgency.** An incoming request could move a key
  under a finger. A one-time sort gives the user control over when the row
  changes. Attention still leads to urgent work between sorts.
- **Move the dot optimistically or finish every animation.** Either can make
  stale information look current. A separate press mark costs an extra image
  on some presses and lets a confirmed result replace it immediately.

## Scope and acceptance

Start with Rex. [Herdr App](0008-herdr-app-navigation-release.md) retains its
reported dot, **Deck only** when consent is off, existing holds and blank
default third row. Acknowledgement alone proves no focus. The
[Mac profile](0009-mac-profile.md) keeps its own dot and completion rules. When
its dot falls back to the chat last opened or messaged, that guess cannot prove
that a reply was seen. Preserve [Omarchy](../OMARCHY.md) window
identity, group order and completion rules in its separate bundle. No change
to installed identities, consent defaults, provider capabilities or packaging.

Row three of the Mac profile can now answer the chat with the dot, as
[ADR 0010](0010-mac-row-three-controls.md) decides. If this proposal reaches that
profile, keep these rules:

- Keep the shared layout and its blank positions. Dim only a key that ADR 0010
  shows without an action, such as **Queue** with no saved message.
- A press mark, sort or animation never moves the dot, changes which request or
  turn a key answers, or keeps a key after its request has ended.
- **Approve** and **Deny** answer a request there, as **Confirm** does in Rex.
  Attention still only opens the chat.
- When an answer may not have arrived, keep **Check the app**. Never show it as
  sent.

1. **Prove correctness first.** Exercise 199/200/201 ms, 449/450 ms gestures,
   349/350 ms arming and 2,000/2,001 ms queue age with a fake clock. Cover slow
   discovery, repeated presses, off-page ties, replacement and cancellation
   during every effect. On the fifth eligible appearance, interrupt the sheep
   with an approval. The request must replace both characters on the first
   frame, with no second key, replay or extra appearance. Reject any stale
   target, duplicate input or false success.
   Test both sort cycles through wraparound with more than five agents,
   ties and a status change. Toggle app grouping while **App** is next.
   Open and close a gap during a press. Verify the key never performs the
   other action, moves focus, clears Done or sends provider input.
2. **Test the still faces before motion.** In a counterbalanced 12-person
   pilot, show fictional decks for one second, then without a time limit. Ask
   who needs help, where Attention goes, what the count means and whether the
   press approves anything. Redesign any variant that suggests approval.
3. **Time real use separately.** In an authorized hardware trial compare
   first visible response, verified destination time, repeat presses and missed
   requests. Hold operation duration constant. Require all three equal waits
   to be reachable in three confirmed visits. Keep the simpler treatment
   unless motion helps without slowing the correct action.
4. **Test lasting value.** In a voluntary follow-up, measure correct return
   visits on days with eligible work in weeks two and four. Track unprompted
   demonstrations separately from a colleague successfully repeating the jump.
   Compare Shep enabled and disabled, including distraction and opt-outs.
   Use synthetic demos and opt-in tallies only. No content collection, share
   prompts or background telemetry. The pilot cannot establish viral growth.
