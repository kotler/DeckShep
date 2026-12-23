const test = require('node:test'),
  assert = require('node:assert/strict'),
  fs = require('node:fs'),
  os = require('node:os'),
  path = require('node:path');
const { ActivityWatch } = require('../../src/omarchy/activity-watch');
const { runtimeDir, writeOwned } = require('../../src/omarchy/files');

test(
  'new hook reports and Claude status changes are noticed without waiting for a poll',
  { skip: process.platform !== 'linux' },
  async (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ds-w-'));
    const env = {
      XDG_RUNTIME_DIR: dir,
      CLAUDE_CONFIG_DIR: path.join(dir, 'claude'),
    };
    for (const [key, value] of Object.entries(env)) {
      const old = process.env[key];
      process.env[key] = value;
      t.after(() => {
        if (old === undefined) delete process.env[key];
        else process.env[key] = old;
      });
    }
    let wake,
      changes = 0;
    const watch = new ActivityWatch(() => {
      changes++;
      wake?.();
    });
    t.after(() => {
      watch.close();
      fs.rmSync(dir, { recursive: true, force: true });
    });
    const quiet = async () => {
      let seen;
      do {
        seen = changes;
        await new Promise((resolve) => setTimeout(resolve, 60));
      } while (seen !== changes);
    };
    const noticed = async (change) => {
      await quiet();
      const before = changes;
      const next = new Promise((resolve) => (wake = resolve));
      const limit = setTimeout(() => wake(), 5000);
      change();
      await next;
      clearTimeout(limit);
      assert.ok(changes > before);
    };

    // Neither folder exists before the first agent reports.
    watch.check();
    await noticed(() => writeOwned(path.join(runtimeDir(), 'a.json'), 1));
    const app = path.join(runtimeDir(), 'desktop-claude-1-2');
    await noticed(() => fs.mkdirSync(app, { mode: 0o700 }));
    await noticed(() => writeOwned(path.join(app, 'chat.json'), 1));

    const sessions = path.join(env.CLAUDE_CONFIG_DIR, 'sessions');
    fs.mkdirSync(sessions, { recursive: true });
    watch.check();
    const status = path.join(sessions, '1.json');
    await noticed(() => fs.writeFileSync(status, 'busy'));
    await noticed(() => fs.writeFileSync(status, 'idle'));

    // A recreated folder is followed again. Some filesystems, including ext4,
    // give the new folder the inode number of the one just removed.
    const { statSync } = fs,
      { ino } = statSync(sessions);
    t.mock.method(fs, 'statSync', (file, ...rest) => {
      const info = statSync(file, ...rest);
      if (file === sessions) info.ino = ino;
      return info;
    });
    await noticed(() => fs.rmSync(sessions, { recursive: true }));
    await quiet();
    fs.mkdirSync(sessions);
    watch.check();
    await noticed(() => fs.writeFileSync(status, 'busy'));

    watch.close();
    await quiet();
    const last = changes;
    fs.writeFileSync(status, 'idle');
    await quiet();
    assert.equal(changes, last);
  },
);
