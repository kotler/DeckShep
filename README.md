# DeckShep

DeckShep gives each of your Codex and Claude Code agents a key on your 15-key Stream Deck MK.2. The **Mac** profile puts local chats in the Claude and ChatGPT desktop apps on one deck with your agents in Rex and Herdr App. Tap a key to open that agent. **Attention** takes you to one that needs you, and the bottom row acts on the agent with the white dot.

![The Mac profile with five agents from the desktop apps, Rex and Herdr App. The selected Claude chat is working, and the bottom row has Queue, Dictate and Stop next step](docs/images/mac-quiet.png)

*The Mac profile in its default theme, Quiet mark. The pictures on this page show made-up agents, drawn by the plugin.*

## Choose your setup

| Platform | What you can do |
| --- | --- |
| **macOS · [Every agent on one deck](#open-your-agents-on-one-deck)** | The **Mac** profile opens Claude and ChatGPT chats, Rex agents and Herdr App agents, and shows which ones need you. The bottom row answers a Claude request, queues a message, starts dictation or stops the agent. What it offers depends on the app. |
| **macOS · Rex** | Focus panes, [group agents by Rex session](docs/PROFILES.md#group-agents-by-rex-session), and control the selected agent. Both Rex 1.0 and Rex Beta work. Connect only one at a time. |
| **macOS · [Herdr App](docs/HERDR-APP.md)** | Browse agents, [group them by space](docs/PROFILES.md#group-agents-by-herdr-space), and use Next, Page, Collapse and Attention. Selection stays on the deck until you enable **Allow plain focus requests**. The bottom row stays blank. |
| **Linux · [Omarchy preview](#omarchy-preview-on-linux)** | Use OpenDeck on Hyprland to focus terminal agents, desktop windows and individual local chats. Build the separate Linux plugin from source. |

[Herdr TUI](docs/HERDR.md) remains experimental and requires a source build. [Product roadmap](docs/ROADMAP.md) · [Changelog](CHANGELOG.md)

## Get started on macOS

You’ll need macOS 13 or later, Elgato Stream Deck 6.6 or later, and a Stream Deck MK.2. Connect the deck and open the Stream Deck app once so it creates the device profile.

### Install the plugin

If you customized an earlier installation, back it up before upgrading. [Upgrade and restore instructions](docs/INSTALL.md#upgrading-a-customized-deckshep-installation)

1. [Download DeckShep 1.6.1 beta 1 for macOS (ZIP)](https://github.com/kotler/DeckShep/releases/download/v1.6.1-beta.1/deckshep-1.6.1-beta.1-macos.zip).
2. Extract the ZIP and double-click `com.kotl3r.deckshep.streamDeckPlugin`.
3. Accept the bundled **Rex**, **Herdr App** and **Mac** profiles in the Stream Deck app. Choose **Mac** for [every agent on one deck](#open-your-agents-on-one-deck). Choose **Rex** for more Rex controls, such as Steer and answering questions. For Herdr App alone, choose **Herdr App** and follow its [setup guide](docs/HERDR-APP.md).

<details>
<summary>Install from a source checkout</summary>

With Node.js 22 (22.13 or later) and Xcode Command Line Tools installed, run these commands from the repository root.

```sh
npm ci
npm run build
```

Quit **Stream Deck** from its menu. Leave Rex and your agents running, then install the plugin and reopen the app.

```sh
node scripts/install.mjs
open -a "Elgato Stream Deck"
```

If you have multiple MK.2 devices, pass `--device-uuid <uuid>` to the installer.

</details>

### Connect your first agent in Rex

1. Enable **Remote Control** in Rex and open a Codex CLI or native Claude Code session.
2. Choose the **Rex** profile in Stream Deck. Select a **DeckShep Key** in the editor, then click **Enable visible-pane checks**. This lets DeckShep verify where a press will go. When the check uses the clipboard, it temporarily copies the pane ID and restores the clipboard afterward.
3. For Claude Code, also click **Enable Claude native controls** and use the CLI’s default keybindings.
4. Tap the agent in the top row. Rex focuses its pane, and a white dot marks the selection on the deck. Send the agent a message, and **Interrupt** lights up while it works.

You can select agents and switch Codex between Plan and Default without hooks. Claude can also interrupt a verified running turn with an empty prompt. For Codex **Interrupt**, DeckShep needs to verify the thread through [Codex hooks](#optional-hooks) or the session ID in your footer. If you see **No footer ID**, follow the [Codex setup steps](docs/INSTALL.md).

### Open your agents on one deck

The **Mac** profile works with local Claude Code chats in the Claude app, local Codex chats in the ChatGPT app, and agents in Rex and Herdr App.

1. Choose the **Mac** profile. Local chats from the last 24 hours get a key, and so do agents in Rex and Herdr App. For Rex, enable **Remote Control** there first.
2. Select a key in the Stream Deck editor to open the settings. Under Claude or ChatGPT, click **Turn on status and controls**, check the change it shows, and click **Apply**. Keys now show Working, Asking, Approve and Done, and the bottom row answers the selected chat.
3. For Codex, also open `/hooks` in the Codex CLI, trust DeckShep’s entries and restart ChatGPT. This needs the CLI, because `/hooks` doesn’t work in the app.
4. For **Queue** and **Interrupt** in Rex, and to answer agents there, turn on **Allow Rex controls**. Answering Claude also needs **Turn on status and controls** under Claude.

Tap a key to open its chat or agent. When an agent asks something, fails or finishes, its key moves once. **Attention** takes you to one that needs you. [How the Mac profile works](docs/PROFILES.md#mac-profile)

**Group by app** gives each app one key with its count. Press an app to see its agents, and **Back** to return. Inside Rex you can also group by session, and inside Herdr App by space. **Sort by** puts the agents in the order the key names, such as status or oldest first, and offers another order for the next press. When a closed agent leaves a gap, **Collapse** takes its place. [Group and sort agents](docs/PROFILES.md#group-and-sort-agents-on-mac)

**What is on by default?** For a new user, DeckShep shows chats and agents, opens them when you press their key, and has the microphone key ready for you to allow in macOS. It reads titles, folders and times on this Mac and doesn’t save them. Hooks, the clipboard and keys sent to Rex stay off until you turn them on. Every switch is under **Advanced**.

**Upgrading?** Your settings stay as they are, and nothing new turns on. Click **Use recommended settings** to turn on what you haven’t chosen yet.

- **From 1.6.0, in the Rex profile:** Claude has new answer keys. Click **Turn on Claude answers** in the settings of a Rex key. If Claude’s controls are already on in the Mac profile, there is nothing to turn on.
- **From 1.6.0 beta 1 or 2, in the Mac profile:** to answer agents in Rex, turn on **Allow Rex controls** again. If Claude’s controls are already on, turn them off and on once under **Advanced**, so that a request can wait for 10 minutes.
- **From 1.5.0:** the keys look different, because **Quiet mark** is the new default theme. If you come from beta 4 with **Show status** on, open **Advanced** and turn on controls yourself.

**Downgrading?** An older version that can’t read your settings starts from defaults with every permission off, for the Rex profile too.

- **1.6.0 beta 2 and earlier** can’t read them once you turn **Allow Rex controls** on or off in 1.6.0 beta 3 or later.
- **1.6.0 beta 1** can’t read them once you press **Group by session** or **Group by space**, or change **Occasional Shep animations**.
- **1.5.0 beta 5 and earlier** can’t read settings that name Rex, Herdr App, a theme or the microphone key, and a new user’s settings do so from the start.

The selected agent has a white dot, and the bottom row acts on it.

| Selected agent | Bottom row |
| --- | --- |
| **Claude app** | **Approve**, **Deny**, **Deny and stop** and up to four answer options. **Queue**, **Stop next step** and **Dictate**. |
| **ChatGPT app** | **Queue**, **Stop next step** and **Dictate**. Answer approvals and questions in ChatGPT. |
| **Rex** | **Queue** and **Interrupt** while the agent is working. **Approve** and **Deny and stop** for a Codex command. **Approve**, **Deny**, **Deny and stop** and up to four options for Claude. Answer other requests in Rex. |
| **Herdr App** | Blank. DeckShep only opens these agents. |

In a desktop chat, **Queue** sends the message in your settings when the reply ends. In Rex, it sends the text you typed there. If a working chat’s **Queue** and **Stop** keys are grey, they say why, such as **Restart ChatGPT**. [How the bottom row works](docs/PROFILES.md#row-3-answer-a-desktop-chat)

![The Mac profile in the Status band theme. The selected Claude chat waits for approval, and the bottom row has Approve, Deny and Deny and stop](docs/images/mac-band.png)

*The same agents in the other theme, Status band, with a Claude chat that waits for approval. Change the look with **Theme** in the Mac settings.* [About the themes](docs/PROFILES.md#choose-a-theme)

#### Meet Shep

![Seven working agents’ keys. A pixel art Australian Shepherd waves, peeks in, fetches a ball and flies past in a cape, and a sheep grazes, hops and pops up](docs/images/shep/visits.gif)

*Every visit in turn. On your deck, one key gets one visit at a time.*

Turn on **Occasional Shep animations** under **Advanced**, and Shep or a sheep may look in for two seconds on an agent that has worked for more than a minute. Visits are at least five minutes apart, and never while an agent needs you. It also needs **Animate working keys**. [When Shep comes](docs/PROFILES.md#shep)

#### Talk to a desktop chat

Hold the microphone key and talk, or tap it to start and tap it again to stop. Claude or ChatGPT listens and puts your words in its message box. Nothing is sent until you send it. The key works while the app is in front, and stops after two minutes or when you leave the chat.

It needs macOS 14.4 or later and your permission. Until then the key is grey and says **Allow access**. The Mac settings show what is still missing:

1. Click **Show DeckShep Dictation in Finder**, then **Open macOS settings**. The setting is **System & App Protection Override** under **Privacy & Security**. Before macOS 27 it is called **Accessibility**.
2. Click **+** and add **DeckShep Dictation**, not Stream Deck. Under **Choose Apps**, pick only Claude and ChatGPT. Older versions of macOS can’t limit it to some apps.

The permission lets this small helper press keys in the apps you allow. DeckShep uses it only for the app’s dictation shortcut, and never records sound. To take it back, turn off **Microphone key** under **Advanced** and remove **DeckShep Dictation** from the same macOS list. [What each message on the key means](docs/PROFILES.md#the-microphone-key)

## Using the deck in Rex

| Row | What it does |
| --- | --- |
| **1 · Agents** | Shows up to five agents at a time, with their project and state. Tap one to focus it. Codex and Claude sessions can share the same row. |
| **2 · Navigation** | **Next agent** focuses the next agent. **Page** appears when there are more than five slots. Hold either key to go backward. **Collapse** closes gaps left by ended sessions. **Group by session** appears when agents span multiple Rex sessions. **Attention** takes you to another agent waiting for an answer, reporting an error, or finished, in that priority order. |
| **3 · Selected agent** | Shows the actions available for the focused agent’s current state. |

| When the agent is… | What you can do |
| --- | --- |
| **Ready** | Codex has a **Mode** key for Plan and Default. Change the model, effort and permissions in Rex. |
| **Working** | Press **Interrupt** to stop the current reply. With a verified turn and text in the agent’s input box, **Steer** sends the text to the current turn and **Queue** schedules it for the next one. Claude requires hooks for Steer and Queue. Codex also checks the visible footer and cursor before sending text. |
| **Asking a question or requesting approval** | Use **Up** or **Down** to highlight an option, **Confirm** to accept it, or **Esc** to go back. Claude has **Approve**, **Deny** and **Deny and stop**, or up to four options, once you click **Turn on Claude answers** in the key settings. Answer file edits and its other requests in Rex. |
| **Running only background terminals** | Codex shows **Stop** with the number of background terminals for the selected chat. |

[Full key map and gestures](docs/PROFILES.md#key-map-stream-deck-mk2-53)

**Working and asking** in the Rex profile, shown here with Codex.

![Working Codex session with Steer, Queue, and Interrupt keys](docs/images/rex-working.png)

![Codex question with Up, Down, Confirm, and Esc keys](docs/images/rex-question.png)

## Optional hooks

Hooks let DeckShep associate a terminal pane with a particular agent session or request. Setup is separate for each CLI. You can keep your existing status line.

**Claude Code.** To enable Queue and Steer, select a DeckShep key in Stream Deck, choose **Preview changes**, then **Apply with backup**. Check the entries with `/hooks` in Claude. A new session or your next submitted message can establish the connection. To answer Claude from the deck, use **Turn on Claude answers** in the same settings. [Claude controls and hook removal](docs/CLAUDE.md)

**Codex CLI.** For controls that need a verified thread, you can install the Codex hooks or include the session ID in your own Codex footer. After installing hooks, review and trust DeckShep’s entries in Codex’s `/hooks` menu. After a new session or submitted message, select the Codex agent on the deck and click **Check selected Codex agent**. Look for **hook identity** in the inspector. [Codex hook setup and verification](docs/CODEX-HOOKS.md)

<details>
<summary>Preview and install hooks from Terminal</summary>

Use Node.js 22 (22.13 or later). Set the path to the installed plugin, then run the pair of commands for the CLI you want. The first command previews the changes and the second applies them.

```sh
plugin_dir="$HOME/Library/Application Support/com.elgato.StreamDeck/Plugins/com.kotl3r.deckshep.sdPlugin"
```

**Claude Code**

```sh
node "$plugin_dir/configure-claude.js"
node "$plugin_dir/configure-claude.js" --apply
```

**Codex CLI**

```sh
node "$plugin_dir/configure-codex.js"
node "$plugin_dir/configure-codex.js" --apply
```

</details>

## Omarchy preview on Linux

Download the [1.5.0 beta 3 source ZIP](https://github.com/kotler/DeckShep/archive/refs/tags/v1.5.0-beta.3.zip) and extract it, or use a current checkout. Later betas are macOS releases, but their source also updates the preview. The source of 1.6.0 beta 3 adds chat titles and a [microphone key](docs/OMARCHY.md#dictate-to-an-agent) for Superwhisper, which is off until you turn it on. The source of 1.6.1 beta 1 adds the [Mac key themes](docs/OMARCHY.md#key-themes) and changes how dictation follows the window in front. Build the separate OpenDeck plugin with `npm ci` and `npm run build:omarchy`. Follow the [Omarchy setup guide](docs/OMARCHY.md#set-up-the-preview) to install it and create the profile. Codex and Claude desktop windows appear automatically. Enable each CLI separately for terminal tracking and activity alerts. [Individual chat keys](docs/OMARCHY.md#desktop-apps) require a separate opt-in.

The second row has **Next agent**, **Page**, **Collapse**, **Group by app** and **Attention**. Agents keep their keys until you press **Collapse**. **Attention** visits questions and approvals first, then errors, then unseen replies.

**Upgrading the preview?** Close OpenDeck and run `node bin/deckshep.cjs profile` from the installed plugin directory to replace the old layout. If you previously enabled Claude and are upgrading to the source of 1.5.0 beta 4 or later, rerun `node bin/deckshep.cjs enable claude` there so denied or blocked requests clear correctly.

## Troubleshooting and privacy

In Rex, if a key is blank or shows **Unavailable**, select it in the Stream Deck editor and click **Refresh status**. Check that Rex is reachable, the white dot is on the intended agent, and the CLI is in the state the action expects. If you switched tabs or closed a session, select the intended agent again. [Setup and diagnostics](docs/INSTALL.md#diagnose) · [Uninstall and cleanup](docs/UNINSTALL.md)

DeckShep runs locally. The Mac profile reads the desktop apps’ local chat records to name the keys. This is on for a new user, and you can turn it off for each app under **Advanced**. Before uninstalling, click **Turn off status and controls** for each app. In Rex, some controls read the visible terminal to verify the prompt or selection before sending input. Diagnostics omit prompt text, transcripts, and home paths. [Privacy and local processing](docs/PRIVACY.md)

The macOS beta has been exercised against live CLIs in Rex and on the MK.2. Physical coverage varies by control. Independent clean-Mac installation and Intel execution are still pending. [Beta checklist](docs/BETA-CHECKLIST.md) · [Compatibility](docs/COMPATIBILITY.md) · [Contributing](docs/CONTRIBUTING.md)

## License and attribution

The icons on the top-row agent keys come from LobeHub’s MIT-licensed Lobe Icons collection. Each icon identifies which agent is running in the corresponding Rex pane: Codex CLI or Claude Code. The Codex and Claude marks belong to OpenAI and Anthropic, respectively. [Lobe Icons](https://github.com/lobehub/lobe-icons)

DeckShep is licensed under Apache-2.0. The DeckShep name and branding are reserved. DeckShep is independent of OpenAI, Anthropic, Elgato, Rex, and Herdr. [License](LICENSE) · [Notice](NOTICE) · [Trademarks](TRADEMARKS.md) · [Third-party notices](THIRD-PARTY-NOTICES.md)
