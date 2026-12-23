import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { readOwned, runtimeDir, writeOwned } from './files';
import { executableId } from './proc';

type Setup = { executable: string; hooks: string; epoch: string };

function fileStamp(file: string): string {
  const s = fs.statSync(file, { bigint: true });
  return [s.dev, s.ino, s.size, s.ctimeNs, s.mtimeNs].join('/');
}

/** Codex can launch a separate copy from its managed package. Verify that it
 * is the selected executable and byte-identical to the opted-in CLI. Hook
 * invocations reuse the comparison only while both file generations match. */
export function managedCodexImage(image: string, setup: Setup): boolean {
  const selected = path.join(
    path.dirname(setup.hooks),
    'packages',
    'app-server-daemon',
    'current',
    'bin',
    'codex',
  );
  try {
    if (executableId(image) !== executableId(selected)) return false;
    const stamp = () =>
      [setup.epoch, fileStamp(setup.executable), fileStamp(image)].join('|');
    const expected = stamp();
    const file = path.join(runtimeDir(), 'managed-codex-image.json');
    try {
      if (JSON.parse(readOwned(file, true, 1024).toString()) === expected)
        return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return false;
    }
    execFileSync('/usr/bin/cmp', ['-s', '--', setup.executable, image], {
      timeout: 3000,
      stdio: 'ignore',
    });
    if (stamp() !== expected || executableId(image) !== executableId(selected))
      return false;
    writeOwned(file, expected);
    return true;
  } catch {
    return false;
  }
}
