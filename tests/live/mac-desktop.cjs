// The owner runs this against the real Claude and ChatGPT apps. See README.md.
const {
  APPS,
  Refusal,
  authorization,
  machine,
} = require('./mac-desktop/machine.cjs');
const { check } = require('./mac-desktop/check.cjs');
const { jump, watch } = require('./mac-desktop/runs.cjs');

const USAGE =
  'Use check, jump or watch, then claude or codex for one app only.';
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
      !['check', 'jump', 'watch'].includes(command) ||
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
    const run = command === 'jump' ? jump : watch;
    return report(await run(mac, providers, { say, signal, ports }), say);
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
if (require.main === module) {
  const stop = new AbortController();
  // Ctrl-C ends a watch with its summary, and stops a jump at once.
  if (process.argv[2] === 'watch') process.once('SIGINT', () => stop.abort());
  void main(process.argv.slice(2), { signal: stop.signal }).then((code) => {
    process.exitCode = code;
  });
}
module.exports = { main };
