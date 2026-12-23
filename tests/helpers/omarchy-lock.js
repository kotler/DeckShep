const childProcess = require('node:child_process');

/** Omarchy is Linux-only and locks with util-linux flock, which macOS lacks.
 * These tests use one process, so elsewhere the lock can always be granted.
 * Linux runs keep the real lock. */
if (process.platform !== 'linux') {
  const { execFileSync } = childProcess;
  childProcess.execFileSync = (file, ...rest) =>
    file === '/usr/bin/flock'
      ? Buffer.alloc(0)
      : execFileSync.call(childProcess, file, ...rest);
}
