import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { copyDependencyLicenses } from './dependency-licenses.mjs';
import { bundle } from './bundle.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const plugin = 'com.kotl3r.deckshep.omarchy';
export async function buildOmarchy(
  directory = path.join(root, 'dist', 'omarchy'),
) {
  const dest = path.join(directory, plugin + '.sdPlugin');
  const assets = path.join(root, 'com.kotl3r.deckshep.sdPlugin');
  fs.mkdirSync(path.join(dest, 'bin'), { recursive: true });
  fs.copyFileSync(
    path.join(root, 'native', 'omarchy-desktop.py'),
    path.join(dest, 'bin', 'omarchy-desktop.py'),
  );
  for (const item of ['assets', 'icon.png', 'action-icon.svg', 'loading.svg'])
    fs.cpSync(path.join(assets, item), path.join(dest, item), {
      recursive: true,
    });
  for (const item of [
    'LICENSE',
    'NOTICE',
    'THIRD-PARTY-NOTICES.md',
    'TRADEMARKS.md',
  ])
    fs.copyFileSync(path.join(root, item), path.join(dest, item));
  await bundle(
    path.join(root, 'src/plugin/omarchy-entry.mts'),
    path.join(dest, 'bin', 'plugin.cjs'),
  );
  await bundle(
    path.join(root, 'src/plugin/omarchy-cli-entry.ts'),
    path.join(dest, 'bin', 'deckshep.cjs'),
  );
  const licenses = path.join(dest, 'assets', 'licenses');
  fs.mkdirSync(licenses, { recursive: true });
  copyDependencyLicenses(licenses);
  fs.writeFileSync(
    path.join(dest, 'manifest.json'),
    JSON.stringify(
      {
        Name: 'DeckShep for Omarchy',
        UUID: plugin,
        Author: 'Everett Kotler',
        Version: '0.1.0.0',
        Category: 'DeckShep for Omarchy',
        Icon: 'icon.png',
        CategoryIcon: 'action-icon.svg',
        Description:
          'Focus coding agents in terminals and desktop apps on Hyprland.',
        CodePathLin: 'bin/plugin.cjs',
        SDKVersion: 2,
        OS: [{ Platform: 'linux' }],
        Actions: [
          {
            UUID: plugin + '.key',
            Name: 'DeckShep Key',
            Icon: 'action-icon.svg',
            Controllers: ['Keypad'],
            SupportedInMultiActions: false,
            States: [{ Image: 'loading.svg', ShowTitle: false }],
          },
        ],
      },
      null,
      2,
    ) + '\n',
  );
  fs.copyFileSync(
    path.join(root, 'docs', 'OMARCHY.md'),
    path.join(dest, 'README.md'),
  );
  return dest;
}
if (path.resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  await buildOmarchy();
  console.log('Built the OpenDeck preview in dist/omarchy.');
}
