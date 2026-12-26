// Only the owner runs this against trial agents. See README.md.
const fs = require('node:fs');
const os = require('node:os');
const { machine, Refusal } = require('./mac-desktop/machine.cjs');
const { browser } = require('./mac-rex/browser.cjs');
const { hooks } = require('./mac-rex/hooks.cjs');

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
    claude = hooks,
    build,
  } = {},
) {
  try {
    const [command] = args;
    if (
      args.length !== 1 ||
      !['browser', 'hooks-on', 'hooks-off'].includes(command)
    )
      throw new Refusal(
        'Use browser, hooks-on or hooks-off. See tests/live/README.md.',
      );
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
    const mac = { ...machine({ home, run }), home };
    const own = claude(mac);
    if (command !== 'browser') {
      await own.change(command === 'hooks-on', say, build);
      return 0;
    }
    const on = own.on();
    if (on && !own.trusted()) return await own.restart(args, signal);
    say(
      on
        ? 'Claude can be answered through its hook.'
        : 'Claude has no answer keys. Use hooks-on for them.',
    );
    await browser(mac, {
      say,
      signal,
      now,
      connector,
      open: on ? own.open : undefined,
    });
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

/** With an input, the page ends when that closes. */
function start(args, input) {
  const stop = new AbortController();
  for (const name of ['SIGINT', 'SIGTERM'])
    process.on(name, () => stop.abort());
  input?.resume().once('end', () => stop.abort());
  void main(args, { signal: stop.signal }).then((code) => {
    if (input) process.exit(code);
    process.exitCode = code;
  });
}
if (require.main === module) start(process.argv.slice(2));
module.exports = { main, start: (args) => start(args, process.stdin) };
