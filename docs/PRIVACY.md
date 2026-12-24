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

Optional Rex visible-pane checks temporarily use the clipboard and restore its
formats. Status polling does not use clipboard focus. Optional Claude metadata
hooks and native controls require explicit setup. Fresh installs keep those
integrations, clipboard checks, Herdr title matching, **Show chats** and
**Show status** off.

Claude hooks read each event's JSON in memory. DeckShep stores only session,
model and effort captions, process identity, lifecycle epochs and hashed request
digests in a private plugin folder; prompts, assistant messages, tool inputs and
outputs, and transcripts are never stored or logged. DeckShep never changes a
Claude Code or Codex status line. The Codex footer check only reads the pane, and
the only status-line write is restoring your recorded original for older setups,
when you choose removal or **Restore your original status line**.

The Mac profile reads local records of the Claude and ChatGPT desktop apps only after
you turn on **Show chats** for that app. It uses each chat's ID, title, folder, times,
origin, archived flag and which chat is on screen. Titles appear on your keys, and
none of these records is copied to disk. **Show status** stores session and chat IDs,
process identity, the reported state and hashed tool identifiers in the private plugin
folder. It also turns on **Allow controls**, which you can turn off on its own and
which adds a second hook that passes each prompt, tool call and request of that app to
the running plugin over a private socket on this Mac. DeckShep keeps a request in
memory only while Claude waits for your answer, and never logs or stores it. Your
**Queue message** is saved in Stream Deck's settings. A copy of the app's hook file
from before each change is kept in the private plugin folder.

The Mac profile's microphone key is off until you turn on **Allow the microphone key**.
It then opens a small app, **DeckShep Dictation**, which needs your permission in macOS
to press keys in Claude and ChatGPT. It presses only the app's own dictation shortcut,
after a press on the deck. It checks whether these apps use the microphone, but never
records sound, reads their windows or sees the dictated text. How the app turns speech
into text is up to Claude or ChatGPT. DeckShep reads the dictation shortcut from each
app's settings file. Claude's file can hold other private settings, which are neither
kept nor logged. No other part of DeckShep asks for this permission.

Preferences, custom configuration, integration setup records and upgrade backups
stay on the Mac. Draft validation retains hashes and identity in memory. Public
diagnostic reports omit prompt/settings contents and home paths. Backup folders
can contain private customizations and should not be shared as support reports.
See [uninstall and cleanup](UNINSTALL.md) for removal.

Public support channels and any distribution-specific privacy notice require
owner review before publication. No support email is active merely because it is
proposed in source. Review diagnostic details before posting to GitHub Issues;
use private vulnerability reporting for security reports once the owner enables it.
