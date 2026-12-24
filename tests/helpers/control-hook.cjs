// Builds the control hook and the helper that names a connection's process.
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');

const run = promisify(execFile);
const root = path.resolve(__dirname, '../..');
const hook = 'native/mac-control-hook.swift';
const check = 'native/mac-plugin-check.swift';
const programs = {
  shipped: [hook, check, 'native/mac-control-hook-trust.swift'],
  // Accepts a plugin that macOS's own bash started, instead of Stream Deck.
  trusting: [hook, check, 'tests/fixtures/mac-control-hook-trust.swift'],
  peer: [
    'native/herdr-app-peer.swift',
    'native/herdr-app-session.swift',
    'native/herdr-app-peer-main.swift',
  ],
};
/** Compiles the named programs into a folder, side by side. */
async function buildHooks(folder, names = Object.keys(programs)) {
  await Promise.all(
    names.map(async (name) => {
      const file = path.join(folder, name);
      await run(
        'swiftc',
        [
          '-target',
          (process.arch === 'arm64' ? 'arm64' : 'x86_64') + '-apple-macosx13.0',
          '-module-cache-path',
          path.join(folder, 'cache'),
          ...programs[name],
          '-lbsm',
          '-o',
          file,
        ],
        { cwd: root, timeout: 90_000 },
      );
      await run('codesign', ['--force', '--sign', '-', file]);
    }),
  );
}
/** A command that runs a script with this repository's TypeScript loader. */
const nodeArguments = (script) => [
  '--require',
  path.join(root, 'node_modules/tsx/dist/preflight.cjs'),
  '--import',
  require('node:url').pathToFileURL(
    path.join(root, 'node_modules/tsx/dist/loader.mjs'),
  ).href,
  script,
];
/** Makes bash the parent of a program. The exit keeps it there. */
const underBash = (program, args) => [
  '-c',
  '"$@"; exit $?',
  'deck',
  program,
  ...args,
];
module.exports = { buildHooks, nodeArguments, root, underBash };
