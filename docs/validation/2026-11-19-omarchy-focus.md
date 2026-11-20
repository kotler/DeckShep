# Omarchy native window focus

On November 19, 2026, the packaged Linux preview at `5130f62` passed three isolated runs on Hyprland 0.56.2 and Foot 1.28.0. The first kept both agent windows on one workspace. The next two moved the later window to a second workspace and exercised ambiguous and replaced agents. The final run used a fresh build and launched both agents from one disposable Git repository.

## Setup and observations

A private Hyprland session used one headless output, a disposable home and private IPC, Wayland and Foot sockets. The runner checked the compositor and Foot socket owners against the processes it started. A virtual OpenDeck host sent key-down and key-up events to the packaged plugin, running under Node 22.23.3.

Each agent ran the same synthetic executable in the same directory. The runner enabled that executable for discovery in the temporary configuration and launched both windows with the packaged `footclient` command. It recorded each stable window ID from `hyprctl -j clients` as the window appeared and verified that both belonged to the same Foot server PID. A separate Foot process hosted Neovim 0.12.6. The runner checked `hyprctl -j activewindow` after each focus press.

| Scenario | Observed result |
| --- | --- |
| One agent was already open when the plugin started. A second launched afterward. | The first received key 1. The second received key 2. Both showed the project name with distinct, stable suffixes. |
| Start in Neovim, visit both agents and press Back. | Each press focused its recorded ID. Back returned directly to Neovim in both the same-workspace and cross-workspace runs. |
| Close the first window between key-down and key-up. | Its key showed Closed. Releasing it left Neovim focused. The surviving agent kept key 2. |
| Launch a third agent, then press Collapse. | The newcomer took key 3 while key 1 still showed Closed. Collapse moved the surviving agents to keys 1 and 2 in order, kept their suffixes and preserved desktop focus. Pressing the new key 1 focused the original second window. |
| Launch an untagged agent while several windows share a Foot server PID. | Status reported one unmatched agent. Its key appeared automatically once its PTY and window were the only ones left on that server. |
| Replace the foreground process in a surviving shell while holding its key. | The release displayed **Press again** and kept Neovim focused. A fresh press reached the replacement in the same stable window. After a later exit and Collapse, another agent in that shell received a new slot. |

The next day's native run exercised real Codex and Claude Waiting prompts. Physical registration, key events, legibility and reconnect behavior still require OpenDeck and an MK.2. [Provider Waiting results](2026-11-20-omarchy-waiting.md)
