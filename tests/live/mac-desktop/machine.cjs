// Where one Mac keeps what the Mac profile reads. See ../README.md.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { exec } = require('../../../src/platform/exec');
const { pluginName } = require('../../../src/platform/paths');
const { processes } = require('../../../src/mac/workers');

const AUTHORIZATION = 'signed-in-desktop-apps';
const APPS = {
  claude: {
    name: 'Claude',
    bundle: 'com.anthropic.claudefordesktop',
    link: (id) => 'claude://code/continue?session=' + id,
  },
  codex: {
    name: 'ChatGPT',
    bundle: 'com.openai.codex',
    link: (id) => 'codex://threads/' + id,
  },
};
/** A reason to stop that names nothing private, so it can be printed. */
class Refusal extends Error {}
/** A trial chat went away, so its key now stands for something else. */
class ChatGone extends Refusal {}

function authorization(env = process.env) {
  if (env.CI) return 'Live checks never run in CI';
  if (env.ASW_LIVE !== '1' || env.ASW_LIVE_AUTHORIZATION !== AUTHORIZATION)
    return `This uses your signed-in apps. Set ASW_LIVE=1 and ASW_LIVE_AUTHORIZATION=${AUTHORIZATION} to allow it now. See tests/live/README.md.`;
  return null;
}
/** Paths come from the home folder alone. Apps opened from the Dock, and the
 * plugin, do not see CODEX_HOME or CLAUDE_CONFIG_DIR from a shell. */
function machine({ home = os.homedir(), run = exec } = {}) {
  if (process.env.NODE_TEST_CONTEXT && home === os.userInfo().homedir)
    throw Error('Tests must use a temporary home');
  const support = path.join(home, 'Library/Application Support');
  let plugin = path.join(support, 'com.elgato.StreamDeck/Plugins', pluginName);
  try {
    plugin = fs.realpathSync(plugin); // A development build is a link.
  } catch {
    // Not installed. The check says so, and jump works without it.
  }
  const codexHome = path.join(home, '.codex');
  return {
    run,
    processes: (only) => processes(only, run),
    claudeRoot: path.join(support, 'Claude/claude-code-sessions'),
    codexHome,
    plugin,
    state: path.join(plugin, 'state'),
    // The live deck's own hook, socket and record of what it changed.
    controls: path.join(support, 'DeckShep/live-controls'),
    hookFiles: {
      claude: path.join(home, '.claude/settings.json'),
      codex: path.join(codexHome, 'hooks.json'),
    },
  };
}
module.exports = {
  APPS,
  AUTHORIZATION,
  ChatGone,
  Refusal,
  authorization,
  machine,
};
