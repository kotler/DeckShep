import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

export function copyDependencyLicenses(licenseDirectory) {
  const require = createRequire(import.meta.url),
    sdkRequire = createRequire(require.resolve('@elgato/streamdeck'));
  for (const name of [
    '@elgato/streamdeck',
    '@elgato/schemas',
    '@elgato/utils',
    'ws',
    '@iarna/toml',
    'zod',
  ]) {
    const metadata = [
      ...(require.resolve.paths(name) || []),
      ...(sdkRequire.resolve.paths(name) || []),
    ]
      .map((base) => path.join(base, name, 'package.json'))
      .find((file) => fs.existsSync(file));
    if (!metadata) throw Error('Dependency license metadata missing');
    const directory = path.dirname(metadata),
      license = ['LICENSE', 'LICENSE.md', 'LICENSE.txt']
        .map((file) => path.join(directory, file))
        .find((file) => fs.existsSync(file));
    if (!license) throw Error('Dependency license missing');
    fs.copyFileSync(
      license,
      path.join(
        licenseDirectory,
        name.replaceAll('/', '-').replace('@', '') + '.txt',
      ),
    );
  }
}
