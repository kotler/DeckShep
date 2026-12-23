import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import path from 'node:path';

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

/** `O_EXLOCK` on macOS. Node has no name for it. */
const EXCLUSIVE = 0x20;
/**
 * Runs a short change that no other process may overlap. macOS has no flock
 * command, but can lock a file as it opens. Closing it, or a crash, unlocks it.
 */
export function withFileLock<T>(file: string, change: () => T): T {
  const deadline = Date.now() + 1000;
  let fd: number | undefined;
  while (fd === undefined)
    try {
      fd = fs.openSync(
        file,
        fs.constants.O_RDWR |
          fs.constants.O_CREAT |
          fs.constants.O_NOFOLLOW |
          fs.constants.O_NONBLOCK |
          (process.platform === 'darwin' ? EXCLUSIVE : 0),
        0o600,
      );
    } catch (error) {
      if (
        (error as NodeJS.ErrnoException).code !== 'EAGAIN' ||
        Date.now() > deadline
      )
        throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
    }
  try {
    return change();
  } finally {
    fs.closeSync(fd);
  }
}
