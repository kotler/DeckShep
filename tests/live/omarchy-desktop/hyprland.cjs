// What Hyprland itself says is open and in front, to check the plugin against.
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');

const run = promisify(execFile);
const ctl = async (...args) =>
  (await run('/usr/bin/hyprctl', args, { timeout: 2000 })).stdout;
const query = async (name) => JSON.parse((await ctl('-j', name)) || '{}');
const APPS = {
  chatgpt: 'Codex app',
  codex: 'Codex app',
  'com.openai.codex': 'Codex app',
  'com.openai.chatgpt': 'Codex app',
  claude: 'Claude app',
  'claude-desktop': 'Claude app',
  'com.anthropic.claude': 'Claude app',
  foot: 'Foot',
  footclient: 'Foot',
  alacritty: 'Alacritty',
  kitty: 'kitty',
  'com.mitchellh.ghostty': 'Ghostty',
};
/** The window in front, by ID and kind. Its title stays private. */
async function front() {
  const { stableId = null, class: name = '' } = await query('activewindow');
  return {
    id: stableId,
    name: APPS[name.toLowerCase()] ?? (stableId ? 'another window' : 'nothing'),
  };
}
module.exports = {
  front,
  windows: async () => (await query('clients')).map(({ stableId }) => stableId),
  focus: (id) => ctl('dispatch', `hl.dsp.focus({ window = "stableid:${id}" })`),
};
