// Only the owner runs this against trial agents. See README.md.
const fs = require('node:fs');
const os = require('node:os');
const { machine, Refusal } = require('./mac-desktop/machine.cjs');
const { browser } = require('./mac-rex/browser.cjs');

async function main(
  args,
  {
    env = process.env,
    say = console.log,
    home = os.homedir(),
    run,
    connector,
    signal,
    now,
  } = {},
) {
  try {
    if (args.length !== 1 || args[0] !== 'browser')
      throw new Refusal('Use browser. See tests/live/README.md.');
    if (env.CI !== undefined) throw new Refusal('Live checks never run in CI.');
    if (
      env.ASW_LIVE !== '1' ||
      env.ASW_LIVE_REX !== '1' ||
      env.ASW_LIVE_AUTHORIZATION !== 'rex-trial-agents'
    )
      throw new Refusal(
        'Set ASW_LIVE=1, ASW_LIVE_REX=1 and ASW_LIVE_AUTHORIZATION=rex-trial-agents. See tests/live/README.md.',
      );
    if (
      process.env.NODE_TEST_CONTEXT &&
      (fs.realpathSync(home) === fs.realpathSync(os.userInfo().homedir) ||
        !run ||
        !connector)
    )
      throw new Refusal('Tests need a temporary home and a fake Mac.');
    await browser(
      { ...machine({ home, run }), home },
      { say, signal, now, connector },
    );
    return 0;
  } catch (error) {
    say(
      error instanceof Refusal
        ? error.message
        : 'Stopped by an unexpected error.',
    );
    return 1;
  }
}

if (require.main === module) {
  const stop = new AbortController();
  for (const name of ['SIGINT', 'SIGTERM'])
    process.on(name, () => stop.abort());
  void main(process.argv.slice(2), { signal: stop.signal }).then((code) => {
    process.exitCode = code;
  });
}
module.exports = { main };
