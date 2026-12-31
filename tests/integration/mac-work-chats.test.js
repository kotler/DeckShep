const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { CodexChats } = require('../../src/agents/codex/desktop-chats');
const { MacSource } = require('../../src/mac/source');
const { WindowController } = require('../../src/app/window-controller');
const { windowRef } = require('../../src/domain/window-roster');

const uuid = (n) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const project = '/g/g-p-' + 'a'.repeat(32) + '-example/c/' + uuid(1);
const plain = '/c/' + uuid(2);
const scope = 'electron-owner-atoms:' + 'a'.repeat(64);
const now = 1800000000000;
const bindings = {
  ['local-chatgpt:' + uuid(3)]: uuid(1),
  ['local-chatgpt:' + uuid(4)]: uuid(2),
};
const picker = (n) => JSON.stringify(['user-example', uuid(5), uuid(n)]);
const model = { selectionMode: 'model', pending: { slug: 'example-wm' } };
const models = { [picker(1)]: model, [picker(2)]: model };

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'work-chats-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const sqlite = (name, sql) =>
    execFileSync('/usr/bin/sqlite3', [
      '-batch',
      '-init',
      '/dev/null',
      path.join(dir, name),
      sql,
    ]);
  sqlite(
    'state_5.sqlite',
    'create table threads(id,name,cwd,recency_at_ms,archived,source,originator,thread_source,attached_thread_parent_id);',
  );
  const reader = new CodexChats(dir);
  const f = {
    reader,
    sqlite,
    save(
      route,
      {
        owner = scope,
        links = bindings,
        versions = models,
        other = false,
        catalog = [],
      } = {},
    ) {
      const rows = [
        [owner, 'desktop-last-route-v1', { route }],
        ...catalog,
        [owner, 'client-thread-bindings-v1', links],
        [
          owner,
          'chatgpt-sidebar-state-v2',
          {
            [uuid(5)]: {
              projects: [{ id: 'g-p-' + 'a'.repeat(32), name: 'Garden' }],
            },
          },
        ],
        [owner, 'chatgpt-conversation-model-picker-versions-v1', versions],
      ];
      if (other) rows.push(['other', 'desktop-last-route-v1', { route }]);
      sqlite(
        '.codex-global-state.sqlite',
        'create table if not exists settings(scope,key,value);delete from settings;' +
          rows
            .map(
              ([s, k, v]) =>
                "insert into settings values ('" +
                s +
                "','" +
                k +
                "','" +
                JSON.stringify(v).replaceAll("'", "''") +
                "');",
            )
            .join(''),
      );
    },
    settings: {
      groupByApp: false,
      showChats: { codex: true, claude: false },
      showWorkChats: true,
    },
    app: { provider: 'codex', launch: 'one', front: true },
    opens: [],
    time: now,
  };
  f.save(project);
  f.source = new MacSource(
    { read: () => structuredClone(f.settings) },
    {
      apps: async () => [{ ...f.app }],
      open: async (app, link) => {
        f.opens.push(link);
        f.save(new URL(link).pathname);
      },
    },
    { codex: reader },
    {
      reports: async () => [
        { chat: uuid(1), activity: { state: 'working', attentionId: null } },
      ],
      heard: () => true,
    },
    () => f.time,
  );
  return f;
}

test('a visited Work route has an independent key even with no local threads', async (t) => {
  const f = fixture(t);
  assert.deepEqual((await f.reader.list()).chats, []);
  const a = await f.source.snapshot();
  assert.equal(a.agents[0].surface, 'work');
  assert.equal(a.agents[0].folder, 'Garden');
  assert.equal(a.agents[0].state, 'unknown');
  assert.equal(a.active, a.agents[0].id);
  assert.doesNotMatch(JSON.stringify(a.agents), /example|00000000-/);
  f.save(plain);
  const b = await f.source.snapshot();
  assert.equal(b.agents.length, 2);
  assert.notEqual(b.active, a.active);
  assert.equal(b.agents.find((x) => x.id === a.active).state, 'unknown');
  let consumed = 0;
  await f.source.focus(windowRef('mac', a.active), () => consumed++, {
    action: 'tile',
  });
  assert.equal(consumed, 1);
  assert.deepEqual(f.opens, ['https://chatgpt.com' + project]);
  assert.equal((await f.source.snapshot()).active, a.active);
});

test('Work discovery needs both switches and ignores local hook activity', async (t) => {
  const f = fixture(t);
  const read = f.reader.list.bind(f.reader);
  let workReads = 0;
  f.reader.list = (visits) => {
    if (visits) workReads++;
    return read(visits);
  };
  for (const [local, work] of [
    [true, undefined],
    [true, false],
    [false, true],
  ]) {
    f.settings.showChats.codex = local;
    f.settings.showWorkChats = work;
    assert.equal((await f.source.snapshot()).agents[0].surface, 'app');
  }
  assert.equal(workReads, 0);
  f.settings.showChats.codex = true;
  const a = await f.source.snapshot();
  assert.equal(workReads, 1);
  assert.equal(a.agents[0].state, 'unknown');
  f.settings.showWorkChats = false;
  await assert.rejects(
    f.source.focus(windowRef('mac', a.active), () => assert.fail(), {
      action: 'tile',
    }),
    /Settings changed/,
  );
  await f.source.snapshot();
  assert.equal(workReads, 1);
  f.settings.showWorkChats = true;
  f.save(plain);
  assert.equal((await f.source.snapshot()).agents.length, 1);
});

test('a saved conversation version must resolve uniquely in its own Work catalog', async (t) => {
  const f = fixture(t);
  const key = 'chatgpt-work-models-v1/user-example/' + uuid(5);
  const version = { id: 'Example', slugs: ['example-wm'] };
  const entry = { slug: 'example-wm', is_work_mode_model: true };
  const response = { versions: [version], models: [entry] };
  const saved = { selectionMode: 'model', versionId: version.id };
  const count = async (data, selected = saved, name = key, owner = scope) => {
    f.save(project, {
      catalog: [[owner, name, { response: data }]],
      versions: { [picker(1)]: selected },
    });
    return (await f.reader.list({ now })).chats.length;
  };
  assert.equal(await count(response), 1);
  assert.equal(
    await count(response, saved, key.replace('example', 'other')),
    0,
  );
  assert.equal(await count(response, saved, key.replace(uuid(5), uuid(9))), 0);
  assert.equal(await count(response, saved, key, 'other'), 0);
  assert.equal(await count(response, { ...saved, versionId: 'Other' }), 0);
  assert.equal(
    await count(response, { ...saved, pending: { slug: 'other' } }),
    0,
  );
  for (const data of [
    { ...response, versions: [version, version] },
    { ...response, versions: [{ ...version, slugs: ['example-wm', 'other'] }] },
    { ...response, models: [entry, entry] },
    { ...response, models: [{ ...entry, is_work_mode_model: false }] },
    { ...response, models: [] },
    {
      versions: [{ ...version, slugs: ['other'] }],
      models: [{ ...entry, slug: 'other' }],
    },
  ])
    assert.equal(await count(data), 0);
});

test('Work keys require an exact, unambiguous local ChatGPT binding and Work marker', async (t) => {
  const f = fixture(t);
  for (const [route, opts] of [
    [project, { other: true }],
    [project, { owner: 'wrong' }],
    [project, { links: {} }],
    [project, { links: { ['client-new-thread:' + uuid(3)]: uuid(1) } }],
    [
      project,
      { links: { ...bindings, ['local-chatgpt:' + uuid(9)]: uuid(1) } },
    ],
    [project, { versions: { [picker(1)]: { selectionMode: 'model' } } }],
    [
      project,
      {
        versions: {
          [picker(1)]: { selectionMode: 'model', pending: { slug: 'other' } },
        },
      },
    ],
    [project, { versions: { 'not-json': model } }],
    [plain + '?prompt=unexpected'],
    [plain + '#other'],
    [plain + '\n'],
    [plain + '/extra'],
    ['https://example.org' + plain],
    ['/g/../c/' + uuid(1)],
    ['/g/%2e%2e/c/' + uuid(1)],
    ['/share/' + uuid(1)],
    ['/local/' + uuid(1)],
    ['/c/' + uuid(8)],
  ]) {
    f.save(route, opts);
    assert.equal((await f.source.snapshot()).agents[0].surface, 'app');
  }
  assert.deepEqual(f.opens, []);
});

test('a Work press rechecks owner, link, binding, visible chat and running app', async (t) => {
  const f = fixture(t);
  const previous = await f.source.snapshot();
  for (const [route, opts] of [
    [project, { other: true }],
    [project, { owner: scope.replaceAll('a'.repeat(64), 'b'.repeat(64)) }],
    [project, { links: { ['local-chatgpt:' + uuid(7)]: uuid(1) } }],
    [project, { links: {} }],
    [plain],
    [project.replace('example', 'another')],
    [project, { versions: {} }],
  ]) {
    f.save(route, opts);
    await assert.rejects(
      f.source.focus(windowRef('mac', previous.active), () => assert.fail(), {
        action: 'tile',
      }),
      /Chat changed/,
    );
  }
  f.save(project);
  f.app.launch = 'two';
  await assert.rejects(
    f.source.focus(windowRef('mac', previous.active), () => assert.fail(), {
      action: 'tile',
    }),
    /Desktop changed/,
  );
  f.save(plain);
  assert.equal((await f.source.snapshot()).agents.length, 1);
  assert.deepEqual(f.opens, []);
});

test('only visited Work chats survive a cleared pending model, until expiry or loss of evidence', async (t) => {
  const f = fixture(t);
  const a = await f.source.snapshot();
  f.save(plain, {
    versions: { ...models, [picker(1)]: { selectionMode: 'model' } },
  });
  const b = await f.source.snapshot();
  assert.equal(b.agents.length, 2);
  f.time += 86400000;
  const c = await f.source.snapshot();
  assert.equal(c.agents.length, 1);
  assert.notEqual(c.active, a.active);
  f.save('/settings', { links: {} });
  assert.equal((await f.source.snapshot()).agents[0].surface, 'app');
});

test('Work keys open a guarded link once and never offer replies or dictation', async (t) => {
  const f = fixture(t);
  let clock = 0;
  const frames = new Map();
  f.source.replies = {
    look() {},
    current: (_, r) => r,
    keys: () => assert.fail('reply offered'),
    listen() {},
  };
  f.source.dictation = {
    listen() {},
    look() {},
    shown() {},
    takes: () => true,
    face: () => assert.fail('microphone offered'),
    jumping() {},
  };
  const deck = new WindowController(
    f.source,
    {
      deliver(frame) {
        if (frame.event === 'setImage')
          frames.set(
            frame.context,
            Buffer.from(frame.payload.image.split(',')[1], 'base64').toString(),
          );
      },
    },
    () => clock,
  );
  for (let i = 0; i < 15; i++) deck.appear(String(i), i);
  await deck.refresh();
  assert.match(frames.get('0'), />Open</);
  assert.match(frames.get('0'), /selected-agent/);
  f.save(plain);
  await deck.refresh();
  clock += 351;
  deck.keyDown('0');
  await deck.keyUp('0');
  assert.deepEqual(f.opens, ['https://chatgpt.com' + project]);
  f.source.dictation = undefined;
  f.source.system.open = async (_, url) => {
    f.opens.push(url);
    throw Error('timeout');
  };
  clock += 1000;
  deck.keyDown('1');
  await deck.keyUp('1');
  assert.deepEqual(f.opens, [
    'https://chatgpt.com' + project,
    'https://chatgpt.com' + plain,
  ]);
});

test('a Work target cannot acquire a permit for input', () => {
  const { GuardPipeline } = require('../../src/guards/pipeline');
  const target = windowRef('mac', 'codex/work:' + 'a'.repeat(64));
  const current = {
    scope: 'mac',
    generation: 1,
    appearance: 1,
    visibility: 1,
    backendKey: 'mac',
  };
  const guards = new GuardPipeline(() => current);
  for (const action of ['queue', 'stopNextStep', 'dictate']) {
    const press = { ...current, target, action, verificationKey: 'key' };
    assert.throws(
      () => guards.issue(press, target, 1),
      /Window focus target changed/,
    );
  }
});

test('local and Work chats keep separate identities, focus and hook states', async (t) => {
  const f = fixture(t);
  f.sqlite(
    'state_5.sqlite',
    `insert into threads values ('${uuid(1)}','Local','/work',${now - 1000},0,'vscode','Codex Desktop','user',null)`,
  );
  const a = await f.source.snapshot();
  assert.equal(a.agents.length, 2);
  const local = a.agents.find((c) => c.surface === 'chat');
  assert.equal(local.state, 'working');
  assert.equal(a.agents.find((c) => c.id === a.active).surface, 'work');
  f.save('/local/' + uuid(1));
  const b = await f.source.snapshot();
  assert.equal(b.active, local.id);
  assert.equal(b.agents.length, 2);
  f.save('/c/' + uuid(1), { versions: {} });
  const c = await f.source.snapshot();
  assert.equal(c.agents.length, 1);
  assert.equal(c.active, 'codex');
});

test('an account change while a Work press is armed cancels navigation', async (t) => {
  const f = fixture(t);
  let clock = 0;
  const deck = new WindowController(f.source, { deliver() {} }, () => clock);
  deck.appear('0', 0);
  await deck.refresh();
  clock += 351;
  f.save(project, { owner: 'electron-owner-atoms:' + 'b'.repeat(64) });
  deck.keyDown('0');
  await deck.keyUp('0');
  assert.deepEqual(f.opens, []);
});
