import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { WindowProvider } from '../domain/window-roster';
import { firstBytes } from './proc';
import { readConfig } from './files';

export function nativeImage(file: string): boolean {
  try {
    const fd = fs.openSync(
      file,
      fs.constants.O_RDONLY | fs.constants.O_NONBLOCK,
    );
    try {
      if (!fs.fstatSync(fd).isFile()) return false;
      const magic = Buffer.alloc(4);
      fs.readSync(fd, magic, 0, 4, 0);
      if (magic.readUInt32BE() !== 0x7f454c46) return false;
      fs.accessSync(file, fs.constants.X_OK);
      return true;
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return false;
  }
}

// Omarchy ships small shell launchers. Read only a literal exec target in
// this provider's package directory. Never run a launcher during discovery.
function packageImage(
  launcher: string,
  directory: string,
  provider: WindowProvider,
) {
  if (nativeImage(launcher)) return launcher;
  try {
    if (!fs.statSync(launcher).isFile()) return;
    const script = firstBytes(launcher, 8192).toString();
    const targets = [...script.matchAll(/^[ \t]*exec[ \t]+(\S+)/gm)];
    if (targets.length !== 1) return;
    const file = targets[0][1].replace(/^(['"])(.+)\1$/, '$2');
    if (
      file.startsWith(directory + '/') &&
      path.basename(file) === provider &&
      path.normalize(file) === file &&
      fs.realpathSync(file).startsWith(directory + '/') &&
      nativeImage(file)
    )
      return file;
  } catch {
    // The package may be between versions. Check again on the next scan.
  }
}

export function currentExecutable(
  provider: WindowProvider,
  saved: string,
  usr = '/usr',
  home = os.homedir(),
): string {
  const launcher = path.join(usr, 'bin', provider);
  const directory = path.join(
    usr,
    'lib',
    provider === 'codex' ? 'openai-codex' : 'claude-code',
  );
  const mise = path.join(home, '.local/share/mise/installs', provider);
  const relative = path.relative(mise, saved);
  const version = relative.split('/')[0];
  const suffix = provider === 'codex' ? 'bin/codex' : 'claude';
  const fromMise =
    /^(latest|\d+\.\d+\.\d+)$/.test(version) &&
    relative === path.join(version, suffix);
  const fromPackage =
    saved === launcher ||
    (saved.startsWith(directory + '/') && path.basename(saved) === provider);
  // Explicit custom binaries stay pinned, even if removed. Hook environments
  // and OpenDeck can have different PATHs or run inside an untrusted project.
  if (!fromMise && !fromPackage) return saved;
  const latest = path.join(mise, 'latest', suffix);
  if (fromMise) {
    if (nativeImage(saved)) return saved;
    if (latest !== saved && nativeImage(latest)) return latest;
  }
  const packaged = packageImage(launcher, directory, provider);
  if (packaged) return packaged;
  if (fromPackage && nativeImage(saved)) return saved;
  return fromPackage && nativeImage(latest) ? latest : saved;
}

/** Resolve only opted-in installations. Reading a snapshot never rewrites
 * settings, hook commands, or their consent epochs. */
export function readRuntimeConfig() {
  const config = readConfig();
  for (const provider of ['codex', 'claude'] as const) {
    const setup = config[provider];
    if (setup) setup.executable = currentExecutable(provider, setup.executable);
  }
  return config;
}
