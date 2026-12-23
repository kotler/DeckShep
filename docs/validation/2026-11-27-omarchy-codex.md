# Codex 0.172 on Omarchy with the default title

On November 27, a disposable Foot 1.28.0 window reproduced **Codex · Unknown** during an active turn on Codex CLI 0.172.0. The window used the default terminal title, the eight trusted DeckShep hooks and the ordinary Codex launcher. A local mock model held a response open long enough to check the key, then completed the turn on demand.

Two observations explained the missing status. The managed app-server ran a separate copy of the installed executable. Its socket connected to the foreground CLI. The daemon also loaded a `thread_title` worker alongside the user's thread. Both had the same project and TUI origin. Only the user thread matched the request hook. [Codex daemon package selection](https://github.com/openai/codex/blob/rust-v0.172.0/codex-rs/app-server-daemon/src/managed_install.rs)

After the fix, the packaged plugin showed **Working** during the turn and **Done** after the reply finished in the background. **Attention** focused the independently identified Codex window. The tile changed to **Ready** after two seconds of focus, and **Back** returned to the starting window. Holding the third key in row two switched between **Fixed** and **Dynamic** while the starting window retained focus.

In a second turn the local model requested a choice in Codex Plan mode. The daemon reported `waitingOnUserInput`, and the current hook recorded a question. Both the terminal key and **Attention** showed **Waiting**. Attention focused the terminal. Submitting a choice through that Foot window's verified PTY cleared the badge.

The run used native Hyprland 0.56.2 in a private PID and network namespace, a disposable home, verified compositor sockets, and a virtual OpenDeck host under Node 22.23.3. The local model needed no signed-in account. The recording retained key states and focus outcomes. A physical press on the updated build remains a separate hardware check.
