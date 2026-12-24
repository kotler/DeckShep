import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { copyDependencyLicenses } from './dependency-licenses.mjs';
import { createHash } from 'node:crypto';
import { tree } from './archive.mjs';
import { bundle, writeOldHookNames } from './bundle.mjs';
import { dictationApp, dictationProgram } from './native-helpers.mjs';
import { buildBackends, profileArchive, PROFILE_NAMES } from './profiles.mjs';
export const root = fileURLToPath(new URL('..', import.meta.url));
export const pluginName = 'com.kotl3r.deckshep.sdPlugin';
export function run(binary, args, options = {}) {
  const result = spawnSync(binary, args, {
    stdio: 'inherit',
    cwd: root,
    ...options,
  });
  if (result.error || result.status !== 0)
    throw Error('Build command failed: ' + path.basename(binary));
}
export async function build({ universal = false } = {}) {
  if (process.platform !== 'darwin')
    throw Error('The clipboard helper must be built on macOS');
  const out = path.join(root, 'dist'),
    source = path.join(root, pluginName),
    destination = path.join(out, pluginName);
  if (fs.existsSync(out) && fs.lstatSync(out).isSymbolicLink())
    throw Error('Unsafe output directory');
  if (fs.lstatSync(source).isSymbolicLink())
    throw Error('Unsafe plugin source directory');
  fs.mkdirSync(out, { recursive: true });
  fs.rmSync(destination, { recursive: true, force: true });
  fs.mkdirSync(path.join(destination, 'bin'), { recursive: true });
  // Whitelist resources; never copy an installed state directory or dependencies.
  for (const name of [
    'manifest.json',
    'config.json',
    'inspector.html',
    'assets',
    'icon.png',
    'icon@2x.png',
    'action-icon.svg',
    'loading.svg',
  ]) {
    const resource = path.join(source, name),
      stat = fs.lstatSync(resource);
    if (stat.isSymbolicLink()) throw Error('Unsafe build resource');
    if (stat.isDirectory()) tree(resource);
    fs.cpSync(resource, path.join(destination, name), {
      recursive: true,
      dereference: false,
    });
  }
  const version = JSON.parse(
    fs.readFileSync(path.join(root, 'package.json')),
  ).version;
  const metadata = {
    name: 'deckshep-streamdeck',
    version,
    private: true,
    license: 'Apache-2.0',
    author: 'Everett Kotler',
    description: 'Local Stream Deck agent controller',
  };
  fs.writeFileSync(
    path.join(destination, 'package.json'),
    JSON.stringify(metadata, null, 2) + '\n',
  );
  fs.writeFileSync(
    path.join(destination, 'package-lock.json'),
    JSON.stringify(
      {
        name: metadata.name,
        version,
        lockfileVersion: 3,
        requires: true,
        packages: { '': metadata },
      },
      null,
      2,
    ) + '\n',
  );
  const temporary = fs.mkdtempSync(path.join(out, 'helper-build-'));
  try {
    const architectures = universal
      ? ['arm64', 'x86_64']
      : [os.arch() === 'arm64' ? 'arm64' : 'x86_64'];
    for (const [name, sources, flags, oldest = '13.0'] of [
      ['visible-pane', ['visible-pane.swift'], []],
      ['deckshep-codex-hook-process', ['codex-hook-process.swift'], []],
      [
        'herdr-app-peer',
        [
          'herdr-app-peer.swift',
          'herdr-app-session.swift',
          'herdr-app-peer-main.swift',
        ],
        ['-lbsm'],
      ],
      [
        'deckshep-mac-control-hook',
        [
          'mac-control-hook.swift',
          'mac-plugin-check.swift',
          'mac-control-hook-trust.swift',
        ],
        ['-lbsm'],
      ],
      [
        dictationProgram,
        [
          'mac-dictation.swift',
          'mac-dictation-keeper.swift',
          'mac-plugin-check.swift',
          'mac-control-hook-trust.swift',
        ],
        ['-lbsm'],
        // The first macOS that says which process uses the microphone.
        '14.4',
      ],
    ]) {
      const app = name === dictationProgram;
      for (const architecture of architectures)
        run('swiftc', [
          '-O',
          '-target',
          architecture + '-apple-macosx' + oldest,
          '-module-cache-path',
          path.join(out, 'swift-cache'),
          ...sources.map((source) => path.join(root, 'native', source)),
          ...flags,
          '-o',
          path.join(temporary, architecture),
        ]);
      const helper = path.join(destination, 'bin', name);
      fs.mkdirSync(path.dirname(helper), { recursive: true });
      if (app)
        fs.copyFileSync(
          path.join(root, 'native/mac-dictation-Info.plist'),
          path.join(destination, 'bin', dictationApp, 'Contents/Info.plist'),
        );
      if (universal)
        run('lipo', [
          '-create',
          ...architectures.map((a) => path.join(temporary, a)),
          '-output',
          helper,
        ]);
      else fs.copyFileSync(path.join(temporary, architectures[0]), helper);
      const identity = process.env.ASW_SIGN_IDENTITY || '-';
      run('codesign', [
        '--force',
        '--sign',
        identity,
        // Without the hardened runtime another program could load its code into
        // the helper and use the permission that the user gave it.
        ...(app || identity !== '-' ? ['--options', 'runtime'] : []),
        ...(identity === '-' ? [] : ['--timestamp']),
        app ? path.join(destination, 'bin', dictationApp) : helper,
      ]);
    }
  } finally {
    fs.rmSync(temporary, { recursive: true, force: true });
  }
  const entries = [
    ['src/plugin/entry.mts', 'bin/plugin.js'],
    ['src/plugin/hook-entry.ts', 'deckshep-claude-hook.js'],
    ['src/plugin/configure-entry.ts', 'configure-claude.js'],
    ['src/plugin/codex-hook-entry.ts', 'deckshep-codex-hook.js'],
    ['src/plugin/configure-codex-entry.ts', 'configure-codex.js'],
    ['src/inspector/index.ts', 'inspector.js', { browser: true }],
    [
      'src/app/preferences.ts',
      'preferences.js',
      { browser: true, name: 'RexPreferences' },
    ],
    ['src/plugin/doctor-entry.ts', 'bin/doctor.js'],
  ];
  const helperSha256 = (name) =>
    createHash('sha256')
      .update(fs.readFileSync(path.join(destination, 'bin', name)))
      .digest('hex');
  for (const [entry, output, options] of entries) {
    if (!fs.existsSync(path.join(root, entry))) continue;
    await bundle(path.join(root, entry), path.join(destination, output), {
      ...options,
      peerHelperSha256: helperSha256('herdr-app-peer'),
      controlHookSha256: helperSha256('deckshep-mac-control-hook'),
      dictationSha256: helperSha256(dictationProgram),
    });
    // Stable standalone source-install paths are also generated, never tracked.
    fs.mkdirSync(path.dirname(path.join(source, output)), { recursive: true });
    fs.copyFileSync(path.join(destination, output), path.join(source, output));
  }
  for (const directory of [destination, source]) writeOldHookNames(directory);
  fs.copyFileSync(
    path.join(root, 'vendor/sdpi/sdpi-components.js'),
    path.join(destination, 'sdpi-components.js'),
  );
  const licenseDirectory = path.join(destination, 'assets/licenses');
  fs.mkdirSync(licenseDirectory, { recursive: true });
  fs.copyFileSync(
    path.join(root, 'vendor/sdpi/LICENSE'),
    path.join(licenseDirectory, 'sdpi-components.txt'),
  );
  fs.copyFileSync(
    path.join(root, 'THIRD-PARTY-NOTICES.md'),
    path.join(destination, 'THIRD-PARTY-NOTICES.md'),
  );
  fs.copyFileSync(
    path.join(root, 'LICENSE'),
    path.join(destination, 'LICENSE'),
  );
  for (const name of ['NOTICE', 'TRADEMARKS.md'])
    fs.copyFileSync(path.join(root, name), path.join(destination, name));
  copyDependencyLicenses(licenseDirectory);
  const manifest = JSON.parse(
    fs.readFileSync(path.join(destination, 'manifest.json')),
  );
  manifest.Profiles = [];
  const experimental = JSON.parse(
    fs.readFileSync(path.join(destination, 'config.json')),
  ).experimental;
  for (const backend of buildBackends(experimental)) {
    const data = profileArchive(out, backend, manifest.Version),
      name = PROFILE_NAMES[backend];
    fs.writeFileSync(path.join(out, name + '.streamDeckProfile'), data);
    fs.mkdirSync(path.join(destination, 'profiles'), { recursive: true });
    fs.writeFileSync(
      path.join(destination, 'profiles', name + '.streamDeckProfile'),
      data,
    );
    manifest.Profiles.push({
      Name: 'profiles/' + name,
      DeviceType: 0,
      Readonly: false,
      DontAutoSwitchWhenInstalled: true,
      AutoInstall: true,
    });
  }
  fs.writeFileSync(
    path.join(destination, 'manifest.json'),
    JSON.stringify(manifest, null, 2) + '\n',
  );
  return destination;
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await build({ universal: process.argv.includes('--universal') });
  console.log(
    'Built plugin, universal option and bundled profiles. Nothing installed.',
  );
}
