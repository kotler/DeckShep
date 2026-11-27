const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { DesktopApps } = require('../../src/omarchy/desktop-apps');
const { WindowSource } = require('../../src/omarchy/discovery');
const { WindowController } = require('../../src/omarchy/controller');
const { configFile, writeOwned } = require('../../src/omarchy/files');
const { GuardPipeline } = require('../../src/guards/pipeline');
const { parse } = require('../../src/schemas');

const first = 'a0000000-0000-4000-8000-0000000a0001';
const second = 'a0000000-0000-4000-8000-0000000a0002';
const local = 'local_a0000000-0000-4000-8000-0000000a0001';
const other = 'local_a0000000-0000-4000-8000-0000000a0002';

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ds-desktop-'));
  const old = process.env.XDG_CONFIG_HOME;
  process.env.XDG_CONFIG_HOME = dir;
  t.after(() => {
    if (old === undefined) delete process.env.XDG_CONFIG_HOME;
    else process.env.XDG_CONFIG_HOME = old;
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const images = {
    codex: path.join(dir, 'codex'),
    claude: path.join(dir, 'claude'),
  };
  for (const [folder, pid] of [
    ['Codex', 11],
    ['Claude', 22],
  ]) {
    const profile = path.join(dir, folder);
    fs.mkdirSync(profile, { mode: 0o700 });
    fs.symlinkSync(
      os.hostname() + '-' + pid,
      path.join(profile, 'SingletonLock'),
    );
  }
  for (const image of Object.values(images)) fs.writeFileSync(image, '');
  const window = (stableId, pid) => ({
    stableId,
    pid,
    mapped: true,
    hidden: false,
    address: '0x' + stableId,
  });
  const windows = [window('ed', 1), window('a', 11), window('b', 22)];
  windows[1].initialClass = 'codex';
  windows[2].initialClass = 'claude';
  const desktop = {
    instance: 'fixture',
    revision: 0,
    generation: 1,
    active: 'ed',
    read: async () => ({
      instance: desktop.instance,
      revision: desktop.revision,
      active: desktop.active,
      windows,
    }),
    focus: async (target, check) => {
      check();
      writes.push(target.stableId);
      desktop.active = target.stableId;
      app.desktopEvent(desktop.active);
    },
  };
  const facts = new Map([
    [11, { image: images.codex, start: '10', args: [] }],
    [22, { image: images.claude, start: '20', args: [] }],
  ]);
  const proc = {
    file: (pid) => facts.get(pid).image,
    stat: (pid) => ({ start: facts.get(pid).start }),
    args: (pid) => facts.get(pid).args,
    agents: () => [],
  };
  const views = {
    codex: { selected: first, chats: [first, second] },
    claude: { selected: local, chats: [local, other] },
  };
  const writes = [],
    reads = [],
    frames = new Map();
  let time = 0;
  const IO = {
    read: (provider) => {
      reads.push(provider);
      if (!views[provider]) throw Error('No view');
      return structuredClone(views[provider]);
    },
    open: async (image, uri) => {
      writes.push(uri);
      const provider = image === images.codex ? 'codex' : 'claude';
      desktop.active = provider === 'codex' ? 'a' : 'b';
      app.desktopEvent(desktop.active);
      if (!IO.ignore)
        views[provider].selected = uri
          .split(provider === 'codex' ? '/' : '=')
          .at(-1);
    },
  };
  const apps = new DesktopApps(
    proc,
    images,
    (...args) => IO.read(...args),
    (...args) => IO.open(...args),
  );
  const source = new WindowSource(desktop, proc, apps);
  const app = new WindowController(
    source,
    {
      deliver(frame) {
        if (frame.event === 'setImage')
          frames.set(
            frame.context,
            Buffer.from(frame.payload.image.split(',')[1], 'base64').toString(),
          );
      },
    },
    () => time,
  );
  for (let i = 0; i < 10; i++) app.appear('k' + i, i);
  const enable = (codex = true, claude = true, positionMode = 'fixed') =>
    writeOwned(configFile(), { desktopChats: { codex, claude }, positionMode });
  const arm = (i) => {
    time += 400;
    app.keyDown('k' + i);
  };
  const release = (i) => app.keyUp('k' + i);
  const tap = async (i) => {
    arm(i);
    await release(i);
  };
  return {
    app,
    source,
    views,
    enable,
    desktop,
    frames,
    arm,
    release,
    tap,
    reads,
    writes,
    windows,
    facts,
    IO,
    dir,
  };
}

test('desktop windows work with no provider setup, and chat consent is independent for each app', async (t) => {
  const f = fixture(t);
  await f.app.refresh();
  assert.deepEqual(f.reads, []);
  assert.deepEqual(
    f.app.roster.slots.map((s) => s.id),
    ['a', 'b'],
  );
  assert.match(f.frames.get('k0'), /Codex app/);
  assert.match(f.frames.get('k1'), /Claude app/);
  await f.tap(0);
  await f.tap(1);
  await f.tap(8);
  assert.deepEqual(f.writes, ['a', 'b', 'ed']);
  f.enable(true, false);
  await f.app.refresh();
  assert.deepEqual(f.reads, ['codex']);
  assert.deepEqual(
    f.app.roster.slots.map((s) => s.id),
    ['a/' + first, 'b', 'a/' + second],
  );
  assert.equal(f.app.roster.hasGaps, false);
  assert.match(f.frames.get('k5'), /No target/);
  assert.doesNotMatch(f.frames.get('k9'), /Status|Attention|Desktop/);
  f.facts.get(22).args = ['--type=renderer'];
  await f.app.refresh();
  assert.ok(f.app.roster.slots[1].gap);
});

for (const provider of ['codex', 'claude']) {
  test(
    provider +
      ' conversations share one window, verify exact selection and return Back to the originating chat',
    async (t) => {
      const f = fixture(t);
      const codex = provider === 'codex';
      const index = codex ? 1 : 3;
      const w = codex ? 'a' : 'b';
      const x = codex ? first : local,
        y = codex ? second : other;
      const route = (id) =>
        codex
          ? 'codex://threads/' + id
          : 'claude://code/continue?session=' + id;
      f.enable();
      await f.app.refresh();
      assert.match(f.frames.get('k6'), /4 agents/);
      await f.tap(index);
      assert.deepEqual(f.writes, [route(y)]);
      assert.equal(f.app.roster.origin, 'ed');
      assert.equal(f.app.roster.snapshot.active, w + '/' + y);
      await f.tap(8);
      assert.equal(f.desktop.active, 'ed');
      f.desktop.active = w;
      f.views[provider].selected = x;
      await f.app.refresh();
      await f.tap(index);
      assert.equal(f.app.roster.origin, w + '/' + x);
      await f.tap(8);
      assert.deepEqual(f.writes, [route(y), 'ed', route(y), route(x)]);
      assert.equal(f.app.roster.snapshot.active, w + '/' + x);
      assert.equal(f.app.roster.origin, null);
    },
  );
}

test('a compositor focus event alone cannot confirm a chat and an uncertain route is sent once', async (t) => {
  const f = fixture(t);
  f.enable();
  await f.app.refresh();
  f.IO.ignore = true;
  await f.tap(1);
  assert.deepEqual(f.writes, ['codex://threads/' + second]);
  assert.equal(f.app.roster.origin, null);
  assert.match(f.frames.get('k1'), /unknown/i);
});

test('missing, ambiguous, disabled and stale chat bindings cannot dispatch links', async (t) => {
  const f = fixture(t);
  f.enable(true, true, 'dynamic');
  await f.app.refresh();
  f.arm(1);
  f.views.codex.chats.pop();
  await f.release(1);
  assert.deepEqual(f.writes, []);
  assert.equal(
    f.app.roster.slots.some((s) => s.id === 'a/' + second),
    false,
  );
  f.views.codex = null;
  await f.app.refresh();
  const slot = f.app.roster.slots.find((s) => s.id === 'a/' + first);
  assert.ok(slot && !slot.agent && !slot.gap);
  assert.ok(f.app.roster.slots.some((s) => s.agent?.id === 'b/' + local));
  f.views.codex = { selected: first, chats: [first, second] };
  await f.app.refresh();
  assert.equal(slot.agent.id, 'a/' + first);
  f.desktop.active = 'a';
  await f.app.refresh();
  f.arm(1);
  f.enable(false, true, 'dynamic');
  await f.release(1);
  assert.deepEqual(f.writes, []);
  f.enable();
  f.windows.push({
    ...f.windows[1],
    stableId: 'ac',
    address: '0xac',
    hidden: true,
  });
  await f.app.refresh();
  assert.ok(f.app.roster.slots.some((s) => s.agent?.id === 'a'));
  assert.ok(!f.app.roster.slots.some((s) => s.agent?.id.startsWith('a/')));
  f.windows.pop();
  f.facts.get(11).args = ['--user-data-dir=/tmp/fixture-profile'];
  await f.app.refresh();
  assert.ok(f.app.roster.slots.some((s) => s.agent?.id === 'a'));
});

test('process replacement, link removal and visibility changes before delivery refuse a desktop press', async (t) => {
  const f = fixture(t);
  f.enable();
  await f.app.refresh();
  const initialRead = f.IO.read;
  let reads = 0;
  f.IO.read = (p) => {
    if (p === 'codex' && ++reads === 2) f.facts.get(11).start = '45';
    return initialRead(p);
  };
  await f.tap(1);
  assert.deepEqual(f.writes, []);
  await f.app.refresh();
  reads = 0;
  f.IO.read = (p) => {
    if (p === 'codex' && ++reads === 2) f.views.codex.chats = [first];
    return initialRead(p);
  };
  await f.tap(1);
  assert.deepEqual(f.writes, []);
  f.views.codex.chats = [first, second];
  await f.app.refresh();
  f.arm(1);
  f.app.disappear('k1');
  await f.release(1);
  assert.deepEqual(f.writes, []);
});

test('a matching window class needs the package image, and a chat route needs the target profile owner at dispatch', async (t) => {
  const f = fixture(t);
  const fake = { ...f.windows[1], pid: 22, stableId: 'c', address: '0xc' };
  f.windows.push(fake);
  f.enable();
  await f.app.refresh();
  assert.ok(
    !f.app.roster.slots.some((s) => s.id === 'c' || s.id.startsWith('c/')),
  );
  const read = f.IO.read;
  let reads = 0;
  f.IO.read = (provider) => {
    if (provider === 'codex' && ++reads === 2) {
      const lock = path.join(f.dir, 'Codex', 'SingletonLock');
      fs.unlinkSync(lock);
      fs.symlinkSync(os.hostname() + '-22', lock);
    }
    return read(provider);
  };
  await f.tap(1);
  assert.deepEqual(f.writes, []);
  const [window] = parse(
    'omarchyClients',
    JSON.stringify([
      {
        ...f.windows[1],
        initialClass: 'ChatGPT',
        class: 'ChatGPT',
        title: 'fixture conversation',
      },
    ]),
  );
  assert.equal(window.initialClass, 'codex');
  assert.equal(window.class, 'codex');
  assert.equal(window.title, '');
});

test('chat identity is part of the single-use window permit and route schemas reject extra data', () => {
  const target = { instance: 'test', stableId: 'a', conversation: first };
  const current = {
    visible: true,
    scope: 'omarchy',
    visibility: 1,
    generation: 1,
    backendKey: 'omarchy',
    page: 0,
    stamp: '1',
  };
  const context = { ...current, target, action: 'tile', armedAt: 0 };
  const guards = new GuardPipeline(() => current);
  assert.throws(() =>
    guards.issue(context, { ...target, conversation: second }, 1),
  );
  const permit = guards.issue(context, target, 1);
  assert.throws(() =>
    guards.consume(permit, { ...target, conversation: second }, 1, {
      kind: 'focus',
      verificationKey: 'tile',
    }),
  );
  assert.throws(() =>
    guards.consume(permit, target, 1, {
      kind: 'focus',
      verificationKey: 'tile',
    }),
  );
  for (const [schema, id] of [
    ['omarchyCodexView', randomUUID()],
    ['omarchyClaudeView', local],
  ]) {
    assert.throws(() =>
      parse(
        schema,
        JSON.stringify({ selected: id, chats: [id + '?prompt=example'] }),
      ),
    );
    assert.throws(() =>
      parse(
        schema,
        JSON.stringify({ selected: id, chats: [id], title: 'example' }),
      ),
    );
  }
});

test('the Linux accessibility reader filters routes, identities, selection and navigation landmarks', (t) => {
  if (
    process.platform !== 'linux' ||
    spawnSync('/usr/bin/python3', [
      '-I',
      '-c',
      "import gi; gi.require_version('Atspi','2.0')",
    ]).status !== 0
  ) {
    t.skip('requires Linux AT-SPI and PyGObject');
    return;
  }
  const result = spawnSync(
    '/usr/bin/python3',
    ['-I', '-B', path.join(__dirname, '../fixtures/omarchy-desktop.py')],
    { encoding: 'utf8' },
  );
  assert.equal(result.status, 0, result.stderr);
});
