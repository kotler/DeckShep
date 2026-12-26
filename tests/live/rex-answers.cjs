// Claude's answer keys in the Rex profile, against a Rex server and a Claude that
// this command starts and ends. See README.md.
const fs = require('node:fs');
const path = require('node:path');
const { authorization } = require('./safety.cjs');
const { build, underTrustedShell } = require('./mac-desktop/controls.cjs');

/** The hook only believes a program that its own shell started, from its folder. */
function start() {
  require('./rex.test.js');
}
async function main(env = process.env) {
  const refused =
    process.platform !== 'darwin'
      ? 'This needs macOS'
      : authorization('rex', env) ||
        (env.ASW_LIVE_AUTH !== 'signed-in' &&
          'Set ASW_LIVE_AUTH=signed-in for the test-owned Claude');
  if (refused) {
    console.log(refused);
    return 1;
  }
  const controls = fs.realpathSync(
    fs.mkdtempSync(path.join('/tmp', 'asw-rex-hook-')),
  );
  try {
    const machine = { controls, main: 'tests/live/rex-answers.cjs' };
    console.log('Building the hook. This takes about 20 seconds.');
    await build(machine);
    Object.assign(env, {
      ASW_LIVE_REX_PROVIDERS: '1',
      ASW_LIVE_REX_STATES: '1',
      ASW_LIVE_REX_CASES: 'claude-answers',
      ASW_LIVE_REX_ANSWERS: controls,
    });
    delete env.ASW_LIVE_REX_CODEX_HOOKS;
    // Once without DeckShep's metadata hooks, and a shorter run with them.
    for (const metadata of ['0', '1']) {
      env.ASW_LIVE_REX_CLAUDE_HOOKS = metadata;
      const code = await underTrustedShell(machine, []);
      if (code) return code;
    }
    return 0;
  } finally {
    fs.rmSync(controls, { recursive: true, force: true });
  }
}
if (require.main === module)
  void main().then(
    (code) => (process.exitCode = code),
    () => {
      console.log('Stopped by an unexpected error.');
      process.exitCode = 1;
    },
  );
module.exports = { start };
