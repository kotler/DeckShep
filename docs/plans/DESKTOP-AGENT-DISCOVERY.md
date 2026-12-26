# Desktop conversation discovery on Omarchy

The Omarchy preview automatically discovers native app windows. Individual chat keys are opt-in. [Setup and key behavior](../OMARCHY.md#desktop-apps)

**Since 2026-12-26 the chats come from the apps’ own records**, with the same readers as the Mac profile ([ADR 0009](../adr/0009-mac-profile.md)). The first version looked for chat IDs in the Linux accessibility tree. It had no titles, depended on the sidebar being open, and was removed. The sections below keep what is still true of the links, the hooks and the earlier runs.

## Records

| | Claude | Codex |
| --- | --- | --- |
| Chats | One file per session in `~/.config/Claude/claude-code-sessions`, in a folder per account | The newest `~/.codex/state_<n>.sqlite` |
| Chat on screen | The newest `lastFocusedAt` | `desktop-last-route-v1` in `.codex-global-state.sqlite` |

A read-only check on one Omarchy computer on 2026-12-26 found the same fields as on macOS, with `claude-desktop` 20.3155.1 and `openai-codex-desktop` 26.1218.51550. Both formats are undocumented and can change with an app update, which drops that app to its window key.

`src/agents/claude/desktop-chats.ts` and `src/agents/codex/desktop-chats.ts` read them for both platforms. `src/agents/shared/desktop-chats.ts` decides which chats have a key and which one is on screen. The records belong to the app’s default profile, so DeckShep also checks who owns it, as before.

## Codex

`codex://threads/<thread-id>` opens a local chat by its technical ID. **Copy chat deep link** (`Ctrl+Alt+L` by default on Linux) copies the current chat’s link. [OpenAI desktop commands](https://learn.chatgpt.com/docs/app/commands#deep-links)

The App Server’s `thread/list` returns stored threads and `thread/loaded/list` returns IDs in memory on the queried server. DeckShep takes the desktop chats from the thread records. The Linux app uses `/local/<thread-id>` internally. [App Server thread lists](https://learn.chatgpt.com/docs/app-server#list-loaded-threads)

## Claude Code

Desktop and the CLI keep separate session lists. `claude agents --json` reports runtime state and a CLI session UUID when available. The Agent SDK’s `listSessions()` enumerates saved history. The guides leave the mapping to Desktop’s `local_…` IDs unverified. [Desktop and CLI sessions](https://code.claude.com/docs/en/desktop#coming-from-the-cli) · [Agent view JSON](https://code.claude.com/docs/en/agent-view#list-sessions-as-json) · [Agent SDK sessions](https://code.claude.com/docs/en/agent-sdk/sessions)

The installed Linux package `claude-desktop` 6.28899.6-1 handles `claude://code/continue?session=<desktop-id>` for `local_…` IDs. With the OS entry points enabled, it searches nonarchived sessions for that exact ID. The handler returns before the lookup completes. A miss opens the Code landing page. See `app.asar`, `.vite/build/index.chunk-DqepnCaA.js`, functions `U8i` and `J8i`. The separate `claude-code-url-handler.desktop` sends `claude-cli` links to the CLI. Anthropic’s public desktop guide documents `claude://code/new`. [Claude Desktop links](https://support.claude.com/en/articles/14729294-open-claude-desktop-with-a-link)

## Selection and verification

DeckShep checks the compositor PID, the package executable and the owner of the default app profile before it reads an app’s records. A press reads them again, and refuses if the chat is gone or another chat came on screen.

On November 27, 2026, with the accessibility reader, the packaged plugin discovered Codex Desktop 26.1120.50957 and Claude Desktop 6.28899.6 on native Hyprland 0.56.2. A virtual OpenDeck host pressed both window keys and Back. The compositor confirmed the exact PID and stable window ID of Codex, Claude and the originating editor. The run used temporary homes and private PID, network, Wayland and D-Bus namespaces.

Two test-owned Codex threads in the same project completed turns against an offline mock. Passing their existing deep links to signed-out Codex produced no selected thread ID. Opening the Code entry point in signed-out Claude exposed no local conversation. Both apps kept window keys. Controller fixtures cover both app routes, Back to a conversation, stale presses and ignored links.

Desktop Attention now consumes opted-in lifecycle hooks from a local worker launched by the verified app. Codex supplies its thread ID directly. Claude Desktop sets `CLAUDE_CODE_HOST_SESSION_ID` for its Code worker, which lets DeckShep match the Desktop ID even when its CLI session ID differs. The Linux package starts the Code SDK with user settings enabled. The desktop worker’s process generation and its Electron ancestry are checked again before focus. Terminal reports have a separate storage path.

Controller fixtures cover a background reply, an approval, an asynchronous question, a Claude turn failure, a cleared request during a press, and routing a request to another chat in the same foreground app. Separate fixtures exercise a window-only visit when the list lacks the chat. The remaining native check is to alternate between two signed-in chats in each provider and confirm which chat the app selects.

On November 29, 2026, Codex Desktop 26.1120.50957 started a local app-server through an Electron utility process. Linux exposed the utility’s flags in a single process title. DeckShep had attributed the worker’s hooks to that utility, leaving the visible window key on **Window**. With the corrected process match and lifecycle tracking, the packaged first-row key showed **Working** during a local mock response, **Done** when it finished, and **Ready** after the Codex window received focus. The Attention key showed **Done** and cleared after focus.

The run used temporary profiles, private process and network namespaces, and a virtual OpenDeck host. A test client submitted the turn to the desktop-owned worker. A private Sway compositor supplied real window PIDs and focus through a test adapter for Hyprland’s read protocol. Claude Desktop 6.28899.6 opened offline but could not load a Code session. Its lifecycle and first-row images were verified with integration fixtures. A signed-in Claude Code session and a physical MK.2 remain to be tested with this build.
