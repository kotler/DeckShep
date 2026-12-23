// The owner runs this against the real Claude and ChatGPT apps. See README.md.
const {
  APPS,
  Refusal,
  authorization,
  machine,
} = require('./mac-desktop/machine.cjs');
const { check } = require('./mac-desktop/check.cjs');
const { jump, watch } = require('./mac-desktop/runs.cjs');
const { browser } = require('./mac-desktop/browser.cjs');
const {
  controlPorts,
  controls,
  startedByShell,
  turnedOn,
  underTrustedShell,
} = require('./mac-desktop/controls.cjs');

const USAGE =
  'Use check, jump, watch, browser, controls-on or controls-off, then claude or codex for one app only.';
const COMMANDS = [
  'check',
  'jump',
  'watch',
  'browser',
  'controls-on',
  'controls-off',
];
const MARKS = { pass: 'pass', fail: 'FAIL', unsure: '?   ' };

function report(results, say) {
  let group;
  for (const result of results) {
    if (result.group !== group) say('\n' + (group = result.group));
    say(
      `  ${MARKS[result.outcome]}  ${result.item}` +
        (result.note ? `: ${result.note}` : ''),
    );
  }
  const count = (outcome) =>
    results.filter((result) => result.outcome === outcome).length;
  say(
    `\n${count('pass')} passed, ${count('fail')} failed, ${count('unsure')} not confirmed`,
  );
  return results.every(({ outcome }) => outcome === 'pass') ? 0 : 1;
}
/** Returns the exit code: 0 only when everything passed. */
async function main(
  [command, provider, ...rest],
  { env = process.env, say = console.log, on = machine, signal, ports } = {},
) {
  try {
    if (
      !COMMANDS.includes(command) ||
      (provider !== undefined && !Object.hasOwn(APPS, provider)) ||
      rest.length
    )
      throw new Refusal(USAGE);
    const reason = authorization(env);
    if (reason) throw new Refusal(reason);
    const providers = provider ? [provider] : Object.keys(APPS);
    const mac = on();
    if (command === 'check') {
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      return report(await check(mac, providers, wait), say);
    }
    if (command.startsWith('controls-')) {
      const on = command === 'controls-on';
      await controls(mac, providers, { say, ports }, on);
      return 0;
    }
    let answers;
    if (command === 'browser') {
      if (!ports && turnedOn(mac).length && !startedByShell(mac))
        return await underTrustedShell(
          mac,
          [command, ...(provider ? [provider] : [])],
          signal,
        );
      answers = ports?.answers ?? controlPorts(mac, providers);
      say(
        answers
          ? 'Row three can answer the trial chats.'
          : 'Row three is off. See tests/live/README.md to turn it on.',
      );
    }
    const run = { jump, watch, browser }[command];
    return report(
      await run(mac, providers, { say, signal, ports: { ...ports, answers } }),
      say,
    );
  } catch (error) {
    // Any other error could carry a path or a record.
    say(
      error instanceof Refusal
        ? error.message
        : 'Stopped by an unexpected error.',
    );
    return 1;
  }
}
/** Runs one command. Ctrl-C ends a watch or a browser deck properly, and stops
 * anything else at once. */
function start(args, input) {
  const stop = new AbortController();
  if (['watch', 'browser'].includes(args[0]))
    for (const name of ['SIGINT', 'SIGTERM'])
      process.once(name, () => stop.abort());
  input?.resume().once('end', () => stop.abort());
  void main(args, { signal: stop.signal }).then((code) => {
    process.exit(code);
  });
}
if (require.main === module) start(process.argv.slice(2));
module.exports = { main, start: (args) => start(args, process.stdin) };
