# DeckShep privacy and local processing

DeckShep connects to the user's existing local terminal and coding-agent
interfaces. The plugin has no hosted account or analytics service. It does not
include model usage; provider and terminal applications have their own terms and
data practices.

Local agent discovery and status/control checks process identifiers, project
labels and native state. Some checks read the visible terminal content to verify
that the intended agent and request are still current. Prompt shortcuts can send
user-configured text through the existing agent when its guards and consent
requirements permit it. These local operations should not be described as never
accessing prompt or terminal content.

While a key can show a Rex agent, DeckShep also listens to Rex's own events to learn
when to look again. Rex sends every event, and some hold a title, a path or copied text.
DeckShep keeps only the event's name, pane and reported state in memory, and drops the
rest. Nothing from an event is saved or logged.

Optional Rex visible-pane checks temporarily use the clipboard and restore its
formats. Status polling does not use clipboard focus, except in the Mac profile
with several Rex sessions attached. There it makes a few copies to tell when you
have seen a finished reply. Optional Claude metadata
hooks and native controls require explicit setup. Fresh installs keep those
integrations, clipboard checks, Herdr title matching, and status and controls for
desktop chats off. The Mac profile shows chats and agents from the start for a new user.
An upgrade turns nothing on.

Claude hooks read each event's JSON in memory. DeckShep stores only session,
model and effort captions, process identity, lifecycle epochs and hashed request
digests in a private plugin folder; prompts, assistant messages, tool inputs and
outputs, and transcripts are never stored or logged. DeckShep never changes a
Claude Code or Codex status line. The Codex footer check only reads the pane, and
the only status-line write is restoring your recorded original for older setups,
when you choose removal or **Restore your original status line**.

While a key of the Mac profile is on the deck, DeckShep reads local records of the Claude
and ChatGPT desktop apps, unless you turn off **Show Claude chats** or **Show ChatGPT
chats** under **Advanced**. These start on for a new user. It uses each chat's ID, title, folder, times,
origin, archived flag and which chat is on screen. Titles and
folder names appear on your keys, and none of these records is copied to disk.
The Omarchy preview reads the same records on Linux, only after `desktop enable` for that app.
**Turn on status and controls** adds hooks to that app. Status stores session and chat IDs,
process identity, the reported state and hashed tool identifiers in the private plugin
folder. Controls, which you can turn off on their own, add
a second hook that passes each prompt, tool call and request of that app to
the running plugin over a private socket on this Mac. DeckShep keeps a request in
memory only while Claude waits for your answer, and never logs or stores it. Your
**Queue message** is saved in Stream Deck's settings. A copy of the app's hook file
from before each change is kept in the private plugin folder.

In the same way, the Mac profile shows agents of Rex and Herdr App if they run on this
Mac. Their titles, folders and status are not saved, and nothing is sent to a pane until
you press a key. **Allow Rex controls** starts off. While it is on and Rex is in front,
DeckShep also reads the request that a waiting Codex agent shows, in memory only. If
Claude's controls are on too, it keeps the request of a waiting Claude agent in memory
until it is answered, for at most 10 minutes. It never logs or stores it. The Rex profile
keeps a waiting Claude's request in the same way, once **Enable Claude native controls**,
the visible-pane checks and **Claude answers** are on.

The Mac profile's microphone key does nothing until you allow it in macOS. It uses a small
app, **DeckShep Dictation**, which needs your permission in macOS
to press keys in Claude and ChatGPT. It presses only the app's own dictation shortcut,
after a press on the deck. It checks whether these apps use the microphone, but never
records sound, reads their windows or sees the dictated text. How the app turns speech
into text is up to Claude or ChatGPT. DeckShep reads the dictation shortcut from each
app's settings file. Claude's file can hold other private settings, which are neither
kept nor logged. No other part of DeckShep asks for this permission.

The Omarchy preview's microphone key is off until you turn it on. It tells Superwhisper
to start, stop or cancel after a press, and reads only what Superwhisper is doing, never
the dictated text. How speech becomes text is up to Superwhisper's own settings.
DeckShep also saves that an app's status hooks have worked: the random ID of their setup,
with nothing about any chat.

Preferences, custom configuration, integration setup records and upgrade backups
stay on the Mac. Draft validation retains hashes and identity in memory. Public
diagnostic reports omit prompt/settings contents and home paths. Backup folders
can contain private customizations and should not be shared as support reports.
See [uninstall and cleanup](UNINSTALL.md) for removal.

Public support channels and any distribution-specific privacy notice require
owner review before publication. No support email is active merely because it is
proposed in source. Review diagnostic details before posting to GitHub Issues;
use private vulnerability reporting for security reports once the owner enables it.
