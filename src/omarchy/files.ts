import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import { ownedDirectory, readOwned, writeOwned } from '../platform/owned-files';
import { parse, validate } from '../schemas';

export { ownedDirectory, readOwned, writeOwned };

export const configDir = () =>
  path.join(
    process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'),
    'deckshep-omarchy',
  );
export function runtimeDir(): string {
  const root = process.env.XDG_RUNTIME_DIR;
  if (!root || !path.isAbsolute(root)) throw Error('Runtime unavailable');
  ownedDirectory(root, true);
  return path.join(root, 'deckshep-omarchy');
}
export const configFile = () => path.join(configDir(), 'settings.json');
/** Holds the setup under which a provider's hooks last reported a desktop chat. */
export const heardFile = (provider: string) =>
  path.join(configDir(), 'heard-' + provider + '.json');
export function readConfig() {
  try {
    return parse('omarchyConfig', readOwned(configFile(), true));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT')
      return validate('omarchyConfig', {});
    throw error;
  }
}

/** Linux flock is attached to the inherited open file description. Closing
 * our descriptor releases it even if the CLI is interrupted. */
export function withSettingsLock<T>(change: () => T): T {
  return withOwnedLock(path.join(configDir(), 'settings.lock'), change);
}
export function withOwnedLock<T>(file: string, change: () => T): T {
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { mode: 0o700, recursive: true });
  ownedDirectory(dir, true);
  const fd = fs.openSync(
    file,
    fs.constants.O_RDWR |
      fs.constants.O_CREAT |
      fs.constants.O_NOFOLLOW |
      fs.constants.O_NONBLOCK,
    0o600,
  );
  try {
    if (!fs.fstatSync(fd).isFile()) throw Error('Settings unavailable');
    execFileSync('/usr/bin/flock', ['-x', '-w', '3', '3'], {
      stdio: ['ignore', 'ignore', 'ignore', fd],
      timeout: 3500,
    });
    return change();
  } finally {
    fs.closeSync(fd);
  }
}
