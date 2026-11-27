# Desktop conversation discovery on Omarchy

Start with Codex on Linux. It has a documented link for an existing local chat and a command a tester can use to verify which chat opened.

## Codex

`codex://threads/<thread-id>` opens a local chat by its technical ID. **Copy chat deep link** (`Ctrl+Alt+L` by default on Linux) copies the current chat’s link. [OpenAI desktop commands](https://learn.chatgpt.com/docs/app/commands#deep-links)

The App Server’s `thread/list` returns stored threads. Set `useStateDbOnly` to `true` to skip scanning session logs to repair metadata. `thread/loaded/list` returns IDs in memory on the queried server. DeckShep still needs to identify which threads belong to the desktop app and which one its foreground window displays. [App Server thread lists](https://learn.chatgpt.com/docs/app-server#list-loaded-threads)

## Claude Code

Desktop and the CLI keep separate session lists. `claude agents --json` reports runtime state and a CLI session UUID when available. The Agent SDK’s `listSessions()` enumerates saved history. The guides leave the mapping to Desktop’s `local_…` IDs unverified. [Desktop and CLI sessions](https://code.claude.com/docs/en/desktop#coming-from-the-cli) · [Agent view JSON](https://code.claude.com/docs/en/agent-view#list-sessions-as-json) · [Agent SDK sessions](https://code.claude.com/docs/en/agent-sdk/sessions)

The installed Linux package `claude-desktop` 6.28899.6-1 handles `claude://code/continue?session=<desktop-id>` for `local_…` IDs. With the OS entry points enabled, it searches nonarchived sessions for that exact ID. The handler returns before the lookup completes. A miss opens the Code landing page. See `app.asar`, `.vite/build/index.chunk-DqepnCaA.js`, functions `U8i` and `J8i`. The separate `claude-code-url-handler.desktop` sends `claude-cli` links to the CLI. Anthropic’s public desktop guide documents `claude://code/new`. [Claude Desktop links](https://support.claude.com/en/articles/14729294-open-claude-desktop-with-a-link)

## Proposed focus test

In an isolated Codex window, alternate between two chats in the same project, starting each jump from another window. Check the foreground window and freshly copied chat ID after each jump. Include an archived ID and a terminal-only chat to test roster membership. For automatic confirmation, test whether Linux accessibility exposes the selected chat’s ID without reading conversation text. Keep focus unconfirmed when only the app window can be verified. [Linux accessibility hyperlink API](https://gnome.pages.gitlab.gnome.org/at-spi2-core/libatspi/method.Hyperlink.get_uri.html)
