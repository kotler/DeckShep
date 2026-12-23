import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { parse, validate } from '../schemas';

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
export function ownedDirectory(dir: string, privateMode: boolean): void {
  const info = fs.lstatSync(dir);
  if (
    !info.isDirectory() ||
    info.uid !== process.getuid?.() ||
    info.mode & (privateMode ? 0o077 : 0o022)
  )
    throw Error('Directory unavailable');
}
export function readOwned(
  file: string,
  privateMode = false,
  max = 128 * 1024,
): Buffer {
  ownedDirectory(path.dirname(file), privateMode);
  const fd = fs.openSync(
    file,
    fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK,
  );
  try {
    const before = fs.fstatSync(fd);
    if (
      !before.isFile() ||
      before.nlink !== 1 ||
      before.uid !== process.getuid?.() ||
      before.mode & (privateMode ? 0o077 : 0o022) ||
      before.size > max
    )
      throw Error('Record unavailable');
    const buffer = Buffer.alloc(before.size + 1);
    const size = fs.readSync(fd, buffer, 0, buffer.length, 0);
    const after = fs.fstatSync(fd);
    if (
      size !== before.size ||
      before.mtimeMs !== after.mtimeMs ||
      before.size !== after.size
    )
      throw Error('Record changed');
    return buffer.subarray(0, size);
  } finally {
    fs.closeSync(fd);
  }
}
export function writeOwned(
  file: string,
  value: unknown,
  privateMode = true,
): void {
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  ownedDirectory(dir, privateMode);
  const tmp = path.join(dir, '.' + randomUUID());
  try {
    fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n', {
      flag: 'wx',
      mode: 0o600,
    });
    fs.renameSync(tmp, file);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}
export const configFile = () => path.join(configDir(), 'settings.json');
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
