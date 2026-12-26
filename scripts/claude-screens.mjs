// Press every Claude control DeckShep offers in Rex on a real Claude Code
// release, and check that DeckShep still reads each screen it draws.
//
//   npm run compat:claude                    the latest release
//   npm run compat:claude -- stable          another channel, or 2.1.358
//   npm run compat:claude -- 2.1.358 --record   also keep the screens as tests
//
// The release is downloaded into a temporary folder and runs in the sandbox of
// tests/helpers/claude-sandbox.cjs: no account, no inference, no Rex and nothing
// of an installed Claude. Rex's own copy of the screen is not covered.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { openClaude } = require('../tests/helpers/claude-sandbox.cjs');
const { checks, idle } = require('../tests/helpers/claude-checks.cjs');
const {
  hookChecks,
  openHook,
} = require('../tests/helpers/claude-hook-checks.cjs');
const { checkFrame } = require('../tests/helpers/claude-frames.cjs');
const { ROOT, recorder } = require('../tests/helpers/screen-corpus.cjs');

// Rex is not part of this, and neither is the hook program, which needs macOS.
const all = { ...checks, ...hookChecks };
const args = process.argv.slice(2),
  record = args.includes('--record'),
  release = args.find((value) => !value.startsWith('--')) ?? 'latest';
if (!/^(?:latest|stable|next|\d+\.\d+\.\d+)$/.test(release))
  throw Error('Name a channel (latest, stable, next) or a release');

const npm = (...options) =>
  execFileSync('npm', options, { encoding: 'utf8' }).trim();
const version = npm('view', `@anthropic-ai/claude-code@${release}`, 'version');
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-claude-release-'));

async function run(name, binary) {
  const { turns, press, rows, columns } = all[name];
  const hook = all[name].hook && (await openHook());
  const claude = await openClaude({
      binary,
      args: ['--effort', 'medium', '--permission-mode', 'default'],
      turns,
      rows,
      columns,
      settings: hook?.settings,
    }),
    seen = [];
  try {
    // The start page is animated for a moment.
    await claude.until(idle, 'prompt', { quiet: 1500 });
    await press(
      claude,
      (step, view, expect) => {
        checkFrame(view, expect, step);
        seen.push({ step, view, expect });
      },
      hook,
    );
    return { seen, folder: claude.folder };
  } catch (error) {
    return { error, screen: error.screen ?? claude.view().text };
  } finally {
    await claude.close();
    await hook?.close();
  }
}

const results = {};
try {
  console.log(`Claude Code ${version} (${release})`);
  const target = `${process.platform}-${process.arch}`;
  npm(
    'pack',
    '--silent',
    '--pack-destination',
    directory,
    `@anthropic-ai/claude-code-${target}@${version}`,
  );
  const [archive] = fs.readdirSync(directory);
  execFileSync('tar', ['-xzf', path.join(directory, archive), '-C', directory]);
  const binary = path.join(directory, 'package/claude');
  const queue = Object.keys(all);
  await Promise.all(
    [1, 2, 3].map(async () => {
      for (let name; (name = queue.shift());) {
        let result = await run(name, binary);
        // A busy machine can miss a repaint. A changed screen fails twice.
        if (result.error) result = await run(name, binary);
        results[name] = result;
        console.log(`${result.error ? 'FAIL' : 'ok  '} ${name}`);
      }
    }),
  );
} finally {
  fs.rmSync(directory, { recursive: true, force: true });
}

const failed = Object.entries(results).filter(([, { error }]) => error);
for (const [name, { error, screen }] of failed)
  console.log(
    `\n--- ${name}: ${error.message}\n${screen.replace(/\n{3,}/g, '\n\n')}`,
  );
if (failed.length) {
  console.log(
    `\nDeckShep does not read Claude Code ${version} in: ${failed.map(([name]) => name).join(', ')}`,
  );
  process.exitCode = 1;
} else if (record) {
  fs.rmSync(path.join(ROOT, 'claude', version), {
    recursive: true,
    force: true,
  });
  for (const [scenario, { seen, folder }] of Object.entries(results)) {
    const frames = recorder({
      provider: 'claude',
      version,
      scenario,
      enabled: true,
      secrets: [folder],
    });
    for (const { step, view, expect } of seen) {
      frames.note(step);
      frames.save(view, expect);
    }
  }
}
