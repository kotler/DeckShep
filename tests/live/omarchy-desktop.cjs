// Checks the Omarchy plugin on a real Hyprland. See README.md.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { AUTHORIZATION, authorization } = require('./mac-desktop/machine.cjs');
const { browser, Refusal } = require('./omarchy-desktop/browser.cjs');
const { PARTS, sandbox } = require('./omarchy-desktop/sandbox.cjs');

const USAGE = `Use sandbox, sandbox with ${PARTS.join(', ')}, or browser.`;
const MARKS = { pass: 'pass', fail: 'FAIL', unsure: '?   ', known: 'known' };
const build = async (directory) => {
  const { buildOmarchy } = await import('../../scripts/build-omarchy.mjs');
  return buildOmarchy(directory);
};

function report(results, say) {
  let group;
  for (const result of results) {
    if (result.group !== group) say('\n' + (group = result.group));
    say(
      `  ${MARKS[result.outcome].padEnd(5)} ${result.item}` +
        (result.note ? `: ${result.note}` : ''),
    );
  }
  const count = (outcome) =>
    results.filter((result) => result.outcome === outcome).length;
  say(
    `\n${count('pass')} passed, ${count('fail')} failed, ${count('unsure')} not confirmed, ${count('known')} known`,
  );
  return count('fail') || count('unsure') ? 1 : 0;
}
/** Returns the exit code: 0 when nothing failed and everything was checked. */
async function main(
  [command, part, ...rest],
  { env = process.env, say = console.log, signal, ports = {} } = {},
) {
  let dir;
  try {
    if (
      rest.length ||
      !['sandbox', 'browser'].includes(command) ||
      (part !== undefined && (command === 'browser' || !PARTS.includes(part)))
    )
      throw new Refusal(USAGE);
    if (command === 'sandbox')
      return report(await sandbox({ build, only: part }), say);
    const reason = authorization(env);
    if (reason) throw new Refusal(reason);
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'deckshep-live-'));
    const plugin = ports.plugin ?? (await build(dir));
    return report(await browser({ plugin, say, signal, ...ports }), say);
  } catch (error) {
    // Any other error could carry a path.
    say(
      error instanceof Refusal
        ? error.message
        : 'Stopped by an unexpected error.',
    );
    return 1;
  } finally {
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
}
if (require.main === module) {
  const stop = new AbortController();
  const args = process.argv.slice(2);
  if (args[0] === 'browser')
    for (const name of ['SIGINT', 'SIGTERM'])
      process.once(name, () => stop.abort());
  void main(args, { signal: stop.signal }).then((code) => process.exit(code));
}
module.exports = { AUTHORIZATION, main };
