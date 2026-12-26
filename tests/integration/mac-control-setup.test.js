const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ControlSetup } = require('../../src/app/control-setup');

let home, state, hook;
beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "mac-control's-"));
  state = path.join(home, 'plugin/state');
  hook = path.join(home, 'plugin/bin/deckshep-mac-control-hook');
  fs.mkdirSync(path.dirname(hook), { recursive: true, mode: 0o700 });
  fs.mkdirSync(state, { mode: 0o700 });
  fs.writeFileSync(hook, '');
});
afterEach(() => fs.rmSync(home, { recursive: true, force: true }));
const file = () => path.join(home, 'app/settings.json');
const setup = (provider = 'claude') =>
  new ControlSetup(provider, {
    settings: file(),
    state,
    hook,
    socket: path.join(home, 'hook.sock'),
  });
const status = { hooks: [{ type: 'command', command: 'status', timeout: 5 }] };
const original = {
  permissions: { allow: ['Read'] },
  hooks: { Stop: [status], Notification: [status] },
};
const write = (value = original) => {
  fs.mkdirSync(path.dirname(file()), { recursive: true, mode: 0o700 });
  fs.writeFileSync(file(), JSON.stringify(value), { mode: 0o600 });
};
const read = () => JSON.parse(fs.readFileSync(file(), 'utf8'));
const change = (enable, provider) => {
  const target = setup(provider);
  const preview = target.preview(enable);
  target.apply();
  assert.deepEqual(read(), JSON.parse(preview.after), 'exactly the preview');
};

for (const provider of ['claude', 'codex'])
  test(`${provider} controls add their own hooks and take only those away`, () => {
    write();
    change(true, provider);
    const { hooks, permissions } = read();
    assert.deepEqual(permissions, original.permissions);
    assert.deepEqual(hooks.Stop[0], status);
    assert.equal(hooks.Stop.length, 2);
    // ChatGPT would hide a request while a hook holds it.
    const held = hooks.PermissionRequest?.[0].hooks[0];
    assert.equal(held?.timeout, provider === 'claude' ? 610 : undefined);
    assert.equal(
      hooks.SessionEnd[0].hooks[0].timeout > 3,
      provider === 'claude',
    );
    assert.equal(setup(provider).enabled(), true);
    change(true, provider);
    assert.equal(read().hooks.Stop.length, 2, 'not added twice');
    change(false, provider);
    assert.deepEqual(read(), original);
    assert.equal(setup(provider).enabled(), false);
    const backups = fs.readdirSync(path.join(state, 'control-backups'));
    assert.equal(backups.length, 3);
    assert.equal(
      fs.statSync(path.join(state, 'control-backups', backups[0])).mode & 0o777,
      0o600,
    );
  });

test('the command runs as written, whatever is in the path', () => {
  write();
  fs.writeFileSync(hook, '#!/bin/sh\nprintf "%s|" "$@"\n');
  fs.chmodSync(hook, 0o700);
  change(true);
  const { command } = read().hooks.PreToolUse[0].hooks[0];
  assert.equal(
    require('node:child_process').execFileSync('/bin/sh', ['-c', command], {
      encoding: 'utf8',
    }),
    `claude|${path.join(home, 'hook.sock')}|`,
  );
});

test('an app without a settings file gets one, and loses it to nobody', () => {
  change(true);
  assert.equal(Object.keys(read().hooks).length, 7);
  change(false);
  assert.deepEqual(read(), {});
});

test('nothing is written without a matching preview', () => {
  write();
  assert.throws(() => setup().apply(), /Preview/);
  const target = setup();
  target.preview(true);
  write({ hooks: {} });
  assert.throws(() => target.apply(), /changed/);
  assert.deepEqual(read(), { hooks: {} });
  assert.equal(target.enabled(), false);
  for (const hooks of [[], { Stop: {} }, { Stop: [null] }]) {
    write({ hooks });
    assert.throws(() => setup().preview(true));
  }
  write();
  fs.rmSync(hook);
  assert.throws(() => setup().preview(true));
  // Another setup is writing.
  fs.writeFileSync(hook, '');
  const busy = setup();
  busy.preview(true);
  fs.writeFileSync(file() + '.switchboard-lock', '');
  assert.throws(() => busy.apply());
  assert.deepEqual(read(), original);
  assert.equal(busy.enabled(), false);
});

test('consent belongs to one exact hook', () => {
  write();
  change(true);
  const moved = new ControlSetup('claude', {
    settings: file(),
    state,
    hook: hook + '-2',
    socket: path.join(home, 'hook.sock'),
  });
  assert.equal(moved.enabled(), false);
  // Turning it off still removes the entries that were recorded.
  moved.preview(false);
  moved.apply();
  assert.deepEqual(read(), original);
});

test('only the first installation says which apps cannot have the hooks', () => {
  assert.equal(setup().since(), undefined);
  write();
  const before = Date.now();
  change(true);
  const since = setup().since();
  assert.ok(since >= before && since <= Date.now());
  // An upgrade restore and other tools rewrite the files, but not the time.
  const later = Date.now() / 1000 + 60;
  fs.utimesSync(file(), later, later);
  fs.utimesSync(path.join(state, 'claude-controls.json'), later, later);
  assert.equal(setup().since(), since);
  // An app that is still open keeps the hooks it loaded before.
  change(false);
  assert.equal(setup().since(), undefined);
  change(true);
  assert.equal(setup().enabled(), true);
  assert.equal(setup().since(), undefined);
  // Records from before the time was kept still count as consent.
  fs.writeFileSync(
    path.join(state, 'claude-controls.json'),
    JSON.stringify({ schema: 1, command: setup().command }),
  );
  assert.equal(setup().enabled(), true);
  assert.equal(setup().since(), undefined);
});
