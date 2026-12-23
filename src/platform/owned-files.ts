import fs from 'node:fs';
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
