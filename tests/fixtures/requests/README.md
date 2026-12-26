# Request screens

What Codex CLI 0.180.0 drew for a request on 2026-12-25, captured from `tmux` on
Linux. It ran in an empty temporary home and talked to a made-up model on the same
machine, which asked for each request. No account, prompt
or real project is in them, and paths are replaced with `/sample`.

They show what the parser in `src/agents/codex/request-screen.ts` accepts or leaves to
the user. They are not evidence of how Rex reports or draws the same screens.

Claude's requests come from its permission hook, so no screen of them is read.
