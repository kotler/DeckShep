const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { ClaudeChats } = require('../../src/agents/claude/desktop-chats');
const { CodexChats } = require('../../src/agents/codex/desktop-chats');
const { LaunchServices } = require('../../src/mac/system');
const { MacSource } = require('../../src/mac/source');
const { exec } = require('../../src/platform/exec');
const { WindowController } = require('../../src/app/window-controller');

const HOUR = 3600e3,
  NOW = 1.8e12;
const thread = (n) => `0000000${n}-0000-4000-8000-000000000000`;
let root;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'mac-source-'));
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

function record(name, fields = {}, account = 'account/org') {
  const file = path.join(root, account, `local_${name}.json`);
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.writeFileSync(
    file,
    typeof fields === 'string'
      ? fields
      : JSON.stringify({
          sessionId: 'local_' + name,
          title: 'Chat ' + name,
          cwd: '/work/' + name,
          isArchived: false,
          lastActivityAt: NOW,
          lastFocusedAt: 1000,
          ...fields,
        }),
    { mode: 0o600 },
  );
  return file;
}
const labels = ({ chats }) => chats.map(({ label }) => label).sort();

test('Claude chats come from local records, without the fields DeckShep does not use', async () => {
  record('a', { lastFocusedAt: 3000, postTurnSummary: { text: 'private' } });
  record('b', { title: '  ', lastFocusedAt: undefined });
  record('c', { isArchived: true });
  record('d', { title: 'Tidy\u202e\u0007 up' });
  fs.writeFileSync(path.join(root, 'account/org/index.json'), '{}');
  const list = await new ClaudeChats(root).list();
  assert.deepEqual(labels(list), ['Chat a', 'Tidy up', 'b']);
  assert.deepEqual(list.chats.map(({ folder }) => folder).sort(), [
    'a',
    'b',
    'd',
  ]);
  assert.equal(list.shown, 'local_a');
  assert.doesNotMatch(JSON.stringify(list), /private|work/);
});

test('only the Claude account in use is listed, since other chats cannot open', async () => {
  record('mine', { lastFocusedAt: 5000 });
  record('other', { lastFocusedAt: 4000 }, 'account-2/org');
  assert.deepEqual(labels(await new ClaudeChats(root).list()), ['Chat mine']);
});

test('no Claude chat is shown when the evidence is archived, missing or unreadable', async () => {
  const chats = new ClaudeChats(root);
  record('a', { lastFocusedAt: 3000 });
  const archived = record('b', { isArchived: true, lastFocusedAt: 4000 });
  assert.equal((await chats.list()).shown, null);
  fs.rmSync(archived);
  assert.equal((await chats.list()).shown, 'local_a');
  // A record we never read may be the one on screen, unless it is older.
  const broken = record('c', '{');
  assert.equal((await chats.list()).shown, null);
  fs.utimesSync(broken, 2, 2);
  assert.equal((await chats.list()).shown, 'local_a');
});

test('a Claude record that is being replaced keeps its last contents', async () => {
  const chats = new ClaudeChats(root);
  record('a', { lastFocusedAt: 3000 });
  await chats.list();
  record('a', '{"sessionId":');
  assert.deepEqual(await chats.list(), {
    chats: [
      {
        id: 'local_a',
        label: 'Chat a',
        folder: 'a',
        activeAt: NOW,
        shownAt: 3000,
      },
    ],
    shown: 'local_a',
    shownAt: 3000,
  });
  record('a', { title: 'Renamed' });
  assert.deepEqual(labels(await chats.list()), ['Renamed']);
});

test('Claude records in a new format, or that are not plain files, are refused', async () => {
  await assert.rejects(new ClaudeChats(path.join(root, 'none')).list());
  record('a', { isArchived: undefined });
  await assert.rejects(new ClaudeChats(root).list(), /unavailable/);
  const real = path.join(root, 'elsewhere.json');
  fs.renameSync(record('b'), real);
  fs.symlinkSync(real, path.join(root, 'account/org/local_b.json'));
  await assert.rejects(new ClaudeChats(root).list(), /unavailable/);
  record('wrong-name', { sessionId: 'local_other' });
  await assert.rejects(new ClaudeChats(root).list(), /unavailable/);
});

const sqlite = '/usr/bin/sqlite3';
function database(version, rows) {
  const columns =
    'id, name, title, cwd, archived, source, originator, thread_source, attached_thread_parent_id, recency_at_ms';
  const value = (v) =>
    v === null ? 'null' : typeof v === 'number' ? v : `'${v}'`;
  execFileSync(sqlite, [
    '-batch',
    '-init',
    '/dev/null',
    path.join(root, `state_${version}.sqlite`),
    `create table threads (${columns});` +
      rows
        .map((row, n) => {
          const r = {
            id: thread(n),
            name: null,
            title: 'private first prompt',
            cwd: '/work/folder' + n,
            archived: 0,
            source: 'vscode',
            originator: 'Codex Desktop',
            thread_source: 'user',
            attached_thread_parent_id: null,
            recency_at_ms: NOW - n,
            ...row,
          };
          return `insert into threads values (${columns
            .split(', ')
            .map((c) => value(r[c]))
            .join(',')});`;
        })
        .join(''),
  ]);
}

test(
  'Codex lists the desktop app’s own threads and never the first prompt',
  { skip: !fs.existsSync(sqlite) && 'needs sqlite3' },
  async () => {
    database(4, [{ name: 'Out of date' }]);
    database(5, [
      { name: 'Named' },
      {},
      { name: 'Archived', archived: 1 },
      { name: 'Helper', source: '{"subagent":{}}' },
      { name: 'Review', thread_source: 'guardian_review' },
      { name: 'Terminal', originator: 'codex-tui' },
      { name: 'Child', attached_thread_parent_id: thread(0) },
      { name: 'Handoff', originator: 'codex_work_desktop' },
      { name: 'Old app', thread_source: null },
    ]);
    const list = await new CodexChats(root).list();
    assert.deepEqual(
      list.chats.map(({ label }) => label),
      ['Named', 'folder1', 'Handoff', 'Old app'],
    );
    assert.equal(list.chats[0].folder, 'folder0');
    assert.equal(list.chats[0].activeAt, NOW);
    assert.equal(list.shown, undefined);
    assert.doesNotMatch(JSON.stringify(list), /private|work/);
  },
);

test(
  'Codex names the chat on screen, or says that it cannot tell',
  { skip: !fs.existsSync(sqlite) && 'needs sqlite3' },
  async () => {
    database(5, [{}]);
    const file = path.join(root, '.codex-global-state.sqlite');
    const save = (...values) => {
      fs.rmSync(file, { force: true });
      execFileSync(sqlite, [
        '-batch',
        '-init',
        '/dev/null',
        file,
        'create table settings (scope, key, value);' +
          ["('global', 'prompt-history', '\"private\"')"]
            .concat(
              values.map(
                (value, n) =>
                  `('owner${n}', 'desktop-last-route-v1', '${value}')`,
              ),
            )
            .map((row) => `insert into settings values ${row};`)
            .join(''),
      ]);
    };
    const queries = [];
    const chats = new CodexChats(root, (file, args, options) => {
      queries.push(args.at(-1));
      return exec(file, args, options);
    });
    const shown = async () => (await chats.list()).shown;
    const route = (value) => JSON.stringify({ route: value, row: {} });
    assert.equal(await shown(), undefined, 'no settings');
    save(route('/local/' + thread(1)));
    assert.equal(await shown(), thread(1));
    const before = queries.length;
    assert.equal(await shown(), thread(1));
    assert.equal(queries.length, before + 1, 'only the list is read again');
    save(JSON.stringify('/local/' + thread(2) + '?tab=diff'));
    assert.equal(await shown(), thread(2));
    save(route('/settings'));
    assert.equal(await shown(), null);
    for (const values of [
      [],
      ['not json'],
      [route(5)],
      [route('/local/' + thread(1)), route('/local/' + thread(2))],
    ]) {
      save(...values);
      assert.equal(await shown(), undefined, JSON.stringify(values));
    }
  },
);

test(
  'Codex chats can be read after its agent has closed the file',
  { skip: !fs.existsSync(sqlite) && 'needs sqlite3' },
  async () => {
    database(5, [{ name: 'Named' }]);
    const file = path.join(root, 'state_5.sqlite');
    execFileSync(sqlite, [file, 'pragma journal_mode=wal;']);
    // The agent's own SQLite removes these when it closes the file.
    const close = () => {
      for (const suffix of ['-wal', '-shm'])
        fs.rmSync(file + suffix, { force: true });
    };
    close();
    const labels = async (run) =>
      (await new CodexChats(root, run).list()).chats.map(({ label }) => label);
    assert.deepEqual(await labels(), ['Named']);
    // The Mac's SQLite refuses to open it. Others add the missing files instead.
    if (process.platform === 'darwin')
      assert.deepEqual(
        fs.readdirSync(root),
        ['state_5.sqlite'],
        'changed files',
      );
    close();

    // Reading past a writer could show half of a change.
    fs.writeFileSync(file + '-wal', '');
    let immutable = 0;
    const count = (change) => async (command, args, options) => {
      if (!args.at(-2).includes('immutable')) throw Error('unable to open');
      immutable++;
      const output = await exec(command, args, options);
      change?.();
      return output;
    };
    await assert.rejects(labels(count()), /unable to open/);
    assert.equal(immutable, 0);
    fs.rmSync(file + '-wal');
    assert.deepEqual(await labels(count()), ['Named']);
    for (const change of [
      () => fs.writeFileSync(file + '-wal', ''),
      () => fs.appendFileSync(file, 'x'),
    ]) {
      await assert.rejects(labels(count(change)), /unable to open/);
      fs.rmSync(file + '-wal', { force: true });
    }
  },
);

test('a chat on screen that could not be read once is read again', async () => {
  for (const name of ['state_5.sqlite', '.codex-global-state.sqlite'])
    fs.writeFileSync(path.join(root, name), '');
  let busy = true;
  const chats = new CodexChats(root, async (_, args) => {
    if (!args.at(-1).includes('settings')) return '[]';
    if (busy) throw Error('database is locked');
    return JSON.stringify([{ route: '/local/' + thread(1) }]);
  });
  assert.equal((await chats.list()).shown, undefined);
  busy = false;
  assert.equal((await chats.list()).shown, thread(1));
});

test('Codex records that are missing or in a new format are refused', async () => {
  const answer = (output) => new CodexChats(root, async () => output).list();
  await assert.rejects(answer('[]'), /ENOENT/);
  fs.writeFileSync(path.join(root, 'state_5.sqlite'), '');
  assert.deepEqual((await answer('')).chats, []);
  await assert.rejects(answer('[{"id":"x"}]'), /Invalid/);
  await assert.rejects(answer('no such column'), /Invalid/);
});

const claudeEntry = (serial, app = 'Claude') =>
  `"Claude" ASN:0x0-0x${serial}: \n    bundleID="com.anthropic.claudefordesktop"\n    bundle path="/Applications/${app}.app"\n    executable path=[ NULL ] \n    pid = 10 !cgsConnection type=[ NULL ] \n\n`;
const codexEntry =
  '[ NULL ]  ASN:0x0-0x2: \n    bundleID="com.openai.codex"\n    bundle path="/Applications/ChatGPT.app"\n    pid = 20 !signalled\n\n';
function services({ entries, front = 'ASN:0x0-0x9:', unsigned }) {
  const calls = [];
  const run = async (file, args) => {
    calls.push([path.basename(file), ...args]);
    if (file.endsWith('codesign') && args.at(-1) === unsigned)
      throw Error('App unverified');
    if (args[0] === 'front')
      return [
        front,
        ...entries.map((entry) => /ASN:[^:]+/.exec(entry)[0] + '-"App":'),
        '',
      ].join('\n');
    return args[0] === 'info' ? entries.join('') : '';
  };
  return { calls, system: new LaunchServices(run) };
}

test('running apps come from LaunchServices and must carry their publisher’s signature', async () => {
  const f = services({
    entries: [claudeEntry(1), codexEntry],
    front: 'ASN:0x0-0x1:',
  });
  const apps = await f.system.apps();
  assert.deepEqual(apps, [
    {
      provider: 'claude',
      launch: '0x0-0x1/10',
      pid: 10,
      path: '/Applications/Claude.app',
      front: true,
    },
    {
      provider: 'codex',
      launch: '0x0-0x2/20',
      pid: 20,
      path: '/Applications/ChatGPT.app',
      front: false,
    },
  ]);
  const checks = () => f.calls.filter(([name]) => name === 'codesign');
  assert.equal(checks().length, 2);
  assert.match(checks()[0].join(' '), /anchor apple generic.*Q6L2SF6YDW/);
  assert.match(checks()[1].join(' '), /anchor apple generic.*2DC432GLL2/);
  await f.system.apps();
  assert.equal(checks().length, 2);
  await f.system.open(apps[0], 'claude://code');
  await f.system.open(apps[1]);
  assert.deepEqual(f.calls.slice(-2), [
    ['open', '-a', '/Applications/Claude.app', 'claude://code'],
    ['open', '-a', '/Applications/ChatGPT.app'],
  ]);
});

test('an app has quit only when macOS answers and does not list it', async () => {
  const quit = (front, entries = []) =>
    services({ entries, front }).system.hasQuit('rex');
  assert.equal(await quit('ASN:0x0-0x9:'), true);
  assert.equal(await quit('ASN:0x0-0x9:', [claudeEntry(1)]), false);
  assert.equal(await quit('[ NULL ] '), false);
  assert.equal(await quit(''), false);
  const f = services({ entries: [] });
  await f.system.hasQuit('herdr');
  assert.deepEqual(f.calls, [
    ['lsappinfo', 'front', 'find', 'bundleid=dev.herdr.app'],
  ]);
});

test('an app counts as in front only when macOS names it', async () => {
  for (const front of ['ASN:0x0-0x9:', '[ NULL ] ', '']) {
    const { system } = services({
      entries: [claudeEntry(1).replace(': \n', ': (in front) \n'), codexEntry],
      front,
    });
    const apps = await system.apps();
    assert.deepEqual(
      apps.map((app) => app.front),
      [false, false],
    );
  }
});

test('closed, unsigned and duplicate apps are left out', async () => {
  const providers = async (options) =>
    (await services(options).system.apps()).map(({ provider }) => provider);
  assert.deepEqual(await providers({ entries: [] }), []);
  assert.deepEqual(
    await providers({
      entries: [claudeEntry(1), codexEntry],
      unsigned: '/Applications/Claude.app',
    }),
    ['codex'],
  );
  assert.deepEqual(
    await providers({
      entries: [claudeEntry(1), claudeEntry(3, 'Copy'), codexEntry],
    }),
    ['codex'],
  );
});

/** Two running apps behind the real source, controller and guards. */
function deck({ showChats = { claude: true, codex: true } } = {}) {
  let clock = 0;
  const frames = new Map(),
    opened = [],
    reads = [];
  const chat = (id, label, age) => ({
    id,
    label,
    activeAt: NOW - age * HOUR,
  });
  const f = {
    frames,
    opened,
    reads,
    settings: { groupByApp: false, showChats },
    apps: ['claude', 'codex'].map((provider) => ({
      provider,
      launch: provider + '-1',
      path: `/Applications/${provider}.app`,
      front: false,
    })),
    lists: {
      claude: {
        chats: [
          chat('local_a', 'Alpha', 1),
          chat('local_b', 'Beta', 3),
          chat('local_old', 'Old', 25),
        ],
        shown: 'local_a',
      },
      codex: {
        chats: [chat(thread(1), 'Gamma', 2), chat(thread(2), 'Delta', 4)],
        // As when ChatGPT's settings cannot be read.
        shown: undefined,
      },
    },
    /** What the app does with a link. The test decides how it reports it. */
    onOpen(app, link) {
      f.front(app.provider);
      if (app.provider === 'claude' && link)
        f.lists.claude = {
          ...f.lists.claude,
          shown: link.split('session=')[1],
        };
    },
    front(provider) {
      f.apps = f.apps.map((app) => ({
        ...app,
        front: app.provider === provider,
      }));
    },
    beforeApps() {},
    reports: {},
    heard: [],
    /** How long the test has run for the source, in ms. */
    later: 0,
    /** What one chat's hooks last said. */
    report(provider, chat, state, attentionId) {
      f.reports[provider] = [
        ...(f.reports[provider] ?? []).filter((r) => r.chat !== chat),
        {
          chat,
          activity: {
            state,
            stateKnown: true,
            statusLabel: state,
            ...(attentionId ? { attentionId } : {}),
          },
        },
      ];
    },
  };
  const reader = (provider) => ({
    list: async () => {
      reads.push(provider);
      if (!f.lists[provider]) throw Error('unreadable');
      return f.lists[provider];
    },
  });
  f.source = new MacSource(
    {
      read: () => structuredClone(f.settings),
      setGroupByApp: (value) => {
        f.settings.groupByApp = value;
      },
    },
    {
      apps: async () => {
        await f.beforeApps();
        return f.apps;
      },
      open: async (app, link) => {
        opened.push(link ?? app.path);
        f.onOpen(app, link);
      },
    },
    { claude: reader('claude'), codex: reader('codex') },
    {
      reports: async ({ provider }, fresh) => {
        if (f.unread || (fresh && f.unproven)) throw Error('unreadable');
        return f.reports[provider] ?? [];
      },
      heard: (provider) => f.heard.includes(provider),
    },
    () => NOW + f.later,
  );
  f.source.confirmWithin = 400;
  f.app = new WindowController(
    f.source,
    {
      deliver(frame) {
        if (frame.event === 'setImage')
          frames.set(
            Number(frame.context),
            Buffer.from(frame.payload.image.split(',')[1], 'base64').toString(),
          );
      },
    },
    () => clock,
  );
  for (let k = 0; k < 10; k++) f.app.appear(String(k), k);
  f.wait = (ms) => (clock += ms);
  f.tap = async (k) => {
    clock += 351;
    f.app.keyDown(String(k));
    await f.app.keyUp(String(k));
  };
  f.text = (k) =>
    [...frames.get(k).matchAll(/<text[^>]*>([^<]*)</g)].map((m) => m[1]);
  f.titles = () => [0, 1, 2, 3, 4].map((k) => f.text(k)[0]);
  /** The title of the one key with the selection dot. */
  f.dot = () => {
    const keys = [0, 1, 2, 3, 4].filter((k) =>
      frames.get(k).includes('selected-agent'),
    );
    assert.ok(keys.length <= 1, 'more than one dot');
    return keys.length ? f.text(keys[0])[0] : undefined;
  };
  f.selected = () => f.app.roster.at(f.app.roster.snapshot.active)?.project;
  return f;
}
const claudeLink = (id) => 'claude://code/continue?session=' + id;
const codexLink = (n) => 'codex://threads/' + thread(n);

test('each recent chat gets a key, the last used first, and keeps its place', async () => {
  const f = deck();
  await f.app.refresh();
  assert.deepEqual(f.titles().slice(0, 4), ['Alpha', 'Gamma', 'Beta', 'Delta']);
  assert.equal(f.selected(), undefined);
  f.lists.claude.chats[1].activeAt = NOW;
  f.front('claude');
  await f.app.refresh();
  assert.deepEqual(f.titles().slice(0, 4), ['Alpha', 'Gamma', 'Beta', 'Delta']);
  assert.equal(f.selected(), 'Alpha');
  // A chat that stops qualifying leaves a gap for Collapse.
  f.lists.claude.chats[0].activeAt = NOW - 25 * HOUR;
  await f.app.refresh();
  assert.match(f.titles()[0], /Closed/);
  await f.tap(7);
  assert.deepEqual(f.titles().slice(0, 3), ['Gamma', 'Beta', 'Delta']);
  assert.deepEqual(f.opened, []);
});

test('without consent an app has one key and its records are not read', async () => {
  const f = deck({ showChats: { claude: false, codex: false } });
  await f.app.refresh();
  assert.deepEqual(f.titles().slice(0, 2), ['Claude app', 'Codex app']);
  await f.tap(1);
  assert.deepEqual(f.opened, ['/Applications/codex.app']);
  assert.equal(f.selected(), 'Desktop');
  assert.deepEqual(f.text(1).slice(0, 1), ['Codex app']);
  assert.deepEqual(f.reads, []);
});

test('an app whose list never worked, or is empty, has one key', async () => {
  const f = deck();
  f.lists.claude = undefined;
  f.lists.codex.chats = [];
  await f.app.refresh();
  assert.deepEqual(f.titles().slice(0, 2), ['Claude app', 'Codex app']);
});

test('chat keys stay, unavailable, when a working list stops responding', async () => {
  const f = deck();
  await f.app.refresh();
  const { claude } = f.lists;
  f.lists.claude = undefined;
  await f.app.refresh();
  await f.app.refresh();
  assert.match(f.titles()[0], /Unmatched/);
  assert.equal(f.titles()[1], 'Gamma');
  await f.tap(0);
  assert.deepEqual(f.opened, []);
  assert.equal(f.app.roster.gaps, 0);
  f.lists.claude = claude;
  await f.app.refresh();
  assert.deepEqual(f.titles().slice(0, 4), ['Alpha', 'Gamma', 'Beta', 'Delta']);
  // Closing the app closes its keys.
  f.apps = f.apps.filter(({ provider }) => provider === 'codex');
  await f.app.refresh();
  assert.equal(f.app.roster.gaps, 2);
});

test('a Claude jump is confirmed once Claude reports the chat', async () => {
  const f = deck();
  await f.app.refresh();
  const report = f.onOpen;
  // Claude comes forward on its old chat, then reports the new one.
  f.onOpen = (app, link) => {
    f.front('claude');
    setTimeout(() => report(app, link), 100);
  };
  await f.tap(2);
  assert.deepEqual(f.opened, [claudeLink('local_b')]);
  assert.equal(f.selected(), 'Beta');
  assert.equal(f.text(2)[0], 'Beta');
});

test('a Claude jump without a report, or to another chat, is not confirmed', async () => {
  for (const shown of ['local_a', 'local_old']) {
    const f = deck();
    await f.app.refresh();
    f.onOpen = () => {
      f.front('claude');
      f.lists.claude = { ...f.lists.claude, shown };
    };
    await f.tap(2);
    assert.equal(f.opened.length, 1);
    assert.deepEqual(f.text(2).slice(0, 2), ['Focus', 'unknown'], shown);
  }
});

/** Claude saves a time when a chat comes into view. It saves nothing when it
 * opens a chat that is on screen already, beside or behind the one it named. */
function alreadyVisible({ front = 'claude', shown = 'local_a' } = {}) {
  const f = deck();
  const chat = (id, label, age) => ({ id, label, activeAt: NOW - age * HOUR });
  f.lists.claude = {
    chats: [
      chat('local_a', 'Alpha', 1),
      chat('local_b', 'Beta', 3),
      chat('local_c', 'Eta', 5),
    ],
    shown,
    shownAt: NOW - HOUR,
  };
  f.front(front);
  f.onOpen = () => {
    f.front('claude');
    setTimeout(() => (f.later += 1500), 100);
  };
  return f;
}
for (const [name, options] of [
  ['beside the one it named', {}],
  ['and Claude was behind another app', { front: null }],
  ['and the one it named was archived', { shown: null }],
])
  test(`a Claude chat already on screen is confirmed, ${name}`, async () => {
    const f = alreadyVisible(options);
    await f.app.refresh();
    await f.tap(f.titles().indexOf('Beta'));
    assert.deepEqual(f.opened, [claudeLink('local_b')]);
    assert.doesNotMatch(f.titles().join(' '), /Focus/);
    assert.equal(f.selected(), 'Beta');
    // What Claude reports later counts again.
    f.lists.claude = {
      ...f.lists.claude,
      shown: 'local_a',
      shownAt: NOW + f.later,
    };
    await f.app.refresh();
    assert.equal(f.selected(), 'Alpha');
  });
test('a Claude chat that came into view together with another is confirmed', async () => {
  for (const [ago, first] of [
    [44, 'Beta'],
    // Another chat replaced it since.
    [5000, 'Focus'],
  ]) {
    const f = alreadyVisible({ front: null });
    await f.app.refresh();
    f.onOpen = () => {
      f.front('claude');
      f.later += 6000;
      const { chats } = f.lists.claude;
      const shownAt = NOW + f.later;
      f.lists.claude = {
        chats: chats.map((chat) =>
          chat.id === 'local_b' ? { ...chat, shownAt: shownAt - ago } : chat,
        ),
        shown: 'local_a',
        shownAt,
      };
    };
    const key = f.titles().indexOf('Beta');
    await f.tap(key);
    assert.equal(f.text(key)[0], first, String(ago));
  }
});
test('Attention cycles through the chats that need you, also those on screen', async () => {
  const f = alreadyVisible();
  for (const id of ['local_b', 'local_c'])
    f.report('claude', id, 'question', 'ask-' + id);
  await f.app.refresh();
  for (let n = 0; n < 4; n++) await f.tap(9);
  assert.deepEqual(
    f.opened,
    ['local_b', 'local_c', 'local_b', 'local_c'].map(claudeLink),
  );
  assert.doesNotMatch(f.text(9).join(' '), /Focus unknown/);
});
test('a Claude jump is not confirmed before it settles, or when it goes elsewhere', async () => {
  for (const onOpen of [
    // Too soon to tell.
    (f) => f.front('claude'),
    // Another chat came into view.
    (f) => {
      f.front('claude');
      f.later += 1500;
      f.lists.claude = {
        ...f.lists.claude,
        shown: 'local_c',
        shownAt: NOW + 200,
      };
    },
    // Claude never came forward.
    (f) => (f.later += 1500),
  ]) {
    const f = alreadyVisible({ front: null });
    await f.app.refresh();
    f.onOpen = () => onOpen(f);
    const key = f.titles().indexOf('Beta');
    await f.tap(key);
    assert.equal(f.opened.length, 1);
    assert.deepEqual(f.text(key).slice(0, 2), ['Focus', 'unknown']);
  }
});

test('the chat Claude last reported is opened again, as another view may cover it', async () => {
  const f = deck();
  f.front('claude');
  await f.app.refresh();
  assert.equal(f.selected(), 'Alpha');
  await f.tap(0);
  assert.deepEqual(f.opened, [claudeLink('local_a')]);
  assert.equal(f.text(0)[0], 'Alpha');
});

test('a Codex jump looks like a Claude one, and the one dot moves to its chat', async () => {
  const f = deck();
  f.front('claude');
  await f.app.refresh();
  assert.equal(f.dot(), 'Alpha');
  await f.tap(1);
  assert.deepEqual(f.opened, [codexLink(1)]);
  assert.deepEqual(f.text(1).slice(0, 2), ['Gamma', 'Codex app']);
  assert.equal(f.dot(), 'Gamma');
  // ChatGPT is already in front now.
  await f.tap(3);
  assert.equal(f.dot(), 'Delta');
  // It stays there behind any other app, and Next continues from it.
  f.front(null);
  await f.app.refresh();
  assert.equal(f.dot(), 'Delta');
  await f.tap(1);
  await f.tap(5);
  assert.deepEqual(f.opened.slice(-2), [codexLink(1), claudeLink('local_b')]);
  assert.equal(f.dot(), 'Beta');
  await f.tap(5);
  assert.equal(f.opened.at(-1), codexLink(2));
});

test('the dot and Done follow the Codex chat on screen, as they do for Claude', async () => {
  const f = deck();
  const show = (n) =>
    (f.lists.codex = { ...f.lists.codex, shown: n && thread(n) });
  const state = (k) => f.text(k)[2];
  const wait = async (ms) => {
    for (let n = 0; n < ms; n += 1000) {
      f.wait(1000);
      await f.app.refresh();
    }
  };
  show(1);
  f.front('codex');
  f.report('codex', thread(2), 'done', 'reply-1');
  await wait(4000);
  assert.equal(f.dot(), 'Gamma');
  assert.equal(state(3), 'Done', 'another chat was on screen');
  // The user clicks the chat inside ChatGPT, without sending anything.
  show(2);
  await f.app.refresh();
  assert.equal(f.dot(), 'Delta');
  assert.equal(state(3), 'Done', 'cleared before it could be seen');
  await wait(3000);
  assert.equal(state(3), 'Ready');
  // A reply that arrives while its chat is on screen clears too, but not
  // while another app covers it.
  f.front(null);
  f.report('codex', thread(2), 'done', 'reply-2');
  await wait(4000);
  assert.equal(f.dot(), 'Delta');
  assert.equal(state(3), 'Done');
  f.front('codex');
  await wait(3000);
  assert.equal(state(3), 'Ready');
});

test('a Codex jump waits for ChatGPT to show the chat, when it says which', async () => {
  for (const [shown, first] of [
    [thread(2), 'Delta'],
    [thread(1), 'Focus'],
    [null, 'Focus'],
  ]) {
    const f = deck();
    f.lists.codex = { ...f.lists.codex, shown: thread(1) };
    await f.app.refresh();
    f.onOpen = () => {
      f.front('codex');
      setTimeout(() => {
        f.lists.codex = { ...f.lists.codex, shown };
      }, 100);
    };
    await f.tap(3);
    assert.deepEqual(f.opened, [codexLink(2)]);
    assert.equal(f.text(3)[0], first, String(shown));
  }
});

/** Attention on Delta, a Codex chat with a question. ChatGPT shows Gamma. */
async function attention(front, steps) {
  const f = deck();
  const show = (shown) => (f.lists.codex = { ...f.lists.codex, shown });
  show(thread(1));
  f.front(front);
  f.report('codex', thread(2), 'question', 'ask-1');
  await f.app.refresh();
  f.onOpen = () =>
    steps.forEach((step, n) => setTimeout(() => step(f, show), n * 130));
  await f.tap(9);
  assert.deepEqual(f.opened, [codexLink(2)]);
  return f;
}
const arrives = (f, show) => {
  f.beforeApps = () => {};
  f.front('codex');
  show(thread(2));
};
for (const [name, front, step] of [
  ['no app is in front', 'claude', (f) => f.front(null)],
  ['ChatGPT shows no chat', 'codex', (f, show) => show(null)],
  ['the open chat cannot be read', 'codex', (f, show) => show(undefined)],
  [
    'ChatGPT comes forward without a chat',
    'claude',
    (f, show) => {
      f.front('codex');
      show(null);
    },
  ],
  [
    'the apps cannot be read',
    'claude',
    (f) => {
      f.beforeApps = () => {
        throw Error('unavailable');
      };
    },
  ],
])
  test(`Attention still confirms its chat when ${name} for a moment`, async () => {
    const f = await attention(front, [step, arrives]);
    assert.doesNotMatch(f.text(9).join(' '), /Focus unknown/);
    assert.equal(f.selected(), 'Delta');
  });
for (const [name, steps] of [
  ['stays away from both apps', [(f) => f.front(null)]],
  ['ends on no chat', [(f, show) => (f.front('codex'), show(null))]],
  [
    'opens another chat first',
    [(f) => f.front('codex'), (f) => f.front('claude'), arrives],
  ],
])
  test(`Attention does not confirm a jump that ${name}`, async () => {
    const f = await attention(null, steps);
    assert.deepEqual(f.text(9).slice(0, 2), ['Focus', 'unknown']);
  });

test('bringing ChatGPT forward moves the dot to the Codex chat used last', async () => {
  const f = deck();
  f.front('claude');
  await f.app.refresh();
  const { chats } = f.lists.codex;
  const show = async (front) => {
    f.front(front);
    await f.app.refresh();
    return f.dot();
  };
  // Nothing was opened from the deck yet: Gamma had the newest message.
  assert.equal(await show('codex'), 'Gamma');
  assert.equal(await show(null), 'Gamma', 'it stays behind another app');
  assert.equal(await show('claude'), 'Alpha');
  // A chat opened from the deck is newer than any message.
  await f.tap(3);
  assert.equal(await show('claude'), 'Alpha');
  assert.equal(await show('codex'), 'Delta');
  // A message sent after that says which chat is on screen now.
  chats[0].activeAt = NOW + 1;
  assert.equal(await show('codex'), 'Gamma');
  // A chat that lost its key cannot have the dot.
  chats[0].activeAt = NOW - 1;
  assert.equal(await show('codex'), 'Delta');
  const [delta] = chats.splice(1, 1);
  assert.equal(await show('codex'), 'Gamma');
  chats.splice(0, 1, delta);
  assert.equal(await show('codex'), 'Delta');
  f.lists.codex.chats = [];
  await f.tap(7);
  assert.equal(await show('codex'), 'Codex app');
});

test('a Codex reply is not seen just because ChatGPT comes forward', async () => {
  const f = deck();
  f.report('codex', thread(1), 'done', 'reply-1');
  f.front('codex');
  await f.app.refresh();
  assert.equal(f.dot(), 'Gamma');
  for (let n = 0; n < 4; n++) {
    f.wait(1500);
    await f.app.refresh();
  }
  assert.equal(f.text(1)[2], 'Done');
});

test('both apps show the busy ring while a chat takes time to open', async () => {
  for (const key of [1, 2]) {
    const f = deck();
    await f.app.refresh();
    const arrive = f.onOpen;
    let opened;
    f.onOpen = (...link) => (opened = link);
    const before = f.frames.get(key);
    const press = f.tap(key);
    while (!opened) await new Promise((resolve) => setImmediate(resolve));
    f.wait(250);
    f.app.animate();
    assert.match(f.frames.get(key), /busy-ring/);
    assert.equal(f.dot(), 'Alpha', 'the dot moved too early');
    arrive(...opened);
    await press;
    assert.doesNotMatch(f.frames.get(key), /busy-ring/);
    assert.notEqual(f.frames.get(key), before);
  }
});

test('an app key has the dot when its app is in front, or its chat had it last', async () => {
  const f = deck();
  f.settings.groupByApp = true;
  f.front('claude');
  await f.app.refresh();
  const dotted = () =>
    [0, 1].map((k) => f.frames.get(k).includes('selected-agent'));
  assert.deepEqual(dotted(), [true, false]);
  f.front(null);
  await f.app.refresh();
  assert.deepEqual(dotted(), [true, false]);
  f.front('codex');
  await f.app.refresh();
  assert.deepEqual(dotted(), [false, true]);
});

test('a Codex jump that never brings the app forward is reported, and keeps the dot', async () => {
  const f = deck();
  await f.app.refresh();
  f.onOpen = () => {};
  await f.tap(1);
  assert.deepEqual(f.text(1).slice(0, 2), ['Focus', 'unknown']);
  assert.equal(f.dot(), 'Alpha');
});

test('a chat that has said nothing is Ready, once its app has reported', async () => {
  const f = deck();
  await f.app.refresh();
  assert.deepEqual(f.text(0), ['Alpha', 'Claude app', 'No status']);
  f.heard = ['claude'];
  f.report('claude', 'local_b', 'working');
  await f.app.refresh();
  assert.equal(f.text(0)[2], 'Ready');
  assert.equal(f.text(2)[2], 'Working');
  // Codex's hooks may still be waiting to be trusted.
  assert.equal(f.text(1)[2], 'No status');
});

test('nothing opens when the chat or desktop changes during a press', async () => {
  const claude = (f, fields) =>
    (f.lists.claude = { ...f.lists.claude, ...fields });
  const changes = {
    archived: (f) => claude(f, { chats: f.lists.claude.chats.slice(0, 1) }),
    'another chat shown': (f) => claude(f, { shown: 'local_old' }),
    unreadable: (f) => (f.lists.claude = undefined),
    quit: (f) => (f.apps = f.apps.slice(1)),
    restarted: (f) =>
      (f.apps = [{ ...f.apps[0], launch: 'claude-2' }, f.apps[1]]),
    'consent withdrawn': (f) => (f.settings.showChats.claude = false),
  };
  for (const [name, change] of Object.entries(changes)) {
    const f = deck();
    await f.app.refresh();
    const { snapshot } = f.source;
    // The press takes its own reading first; the change lands after that.
    f.source.snapshot = async function () {
      const result = await snapshot.call(this);
      change(f);
      return result;
    };
    await f.tap(2);
    assert.deepEqual(f.opened, [], name);
    assert.deepEqual(f.text(2).slice(0, 2), ['Press', 'again'], name);
  }
});

/** Runs while a press is being checked: after its own reading, before it opens
 * anything. */
function duringCheck(f, work) {
  const { focus } = f.source;
  f.source.focus = (...press) => {
    f.beforeApps = () => {
      f.beforeApps = () => {};
      return work();
    };
    return focus(...press);
  };
}
/** Without and with a routine reading that ends during the check. */
const readings = [
  ['', () => {}],
  [', then read', (f) => f.app.refresh()],
];

test('a chat key and Attention open their chat when another app comes forward during the press', async () => {
  for (const [from, to] of [
    ['codex', null],
    [null, 'codex'],
    [null, 'claude'],
    ['claude', null],
  ])
    for (const [read, refresh] of readings)
      for (const [name, key] of [
        ['its own key', 2],
        ['Attention', 9],
        // Next starts from the chat in front.
        ['Next', 5],
      ]) {
        const f = deck();
        f.front(from);
        f.report('claude', 'local_b', 'question', 'ask-1');
        await f.app.refresh();
        duringCheck(f, () => {
          f.front(to);
          return refresh(f);
        });
        await f.tap(key);
        const label = `${name}, ${from} to ${to}${read}`;
        const next = name === 'Next';
        assert.deepEqual(f.opened, next ? [] : [claudeLink('local_b')], label);
        if (next)
          assert.deepEqual(f.text(key).slice(0, 2), ['Press', 'again'], label);
        else {
          assert.equal(f.selected(), 'Beta', label);
          assert.doesNotMatch(f.text(key).join(' '), /Focus|Press/, label);
        }
      }
});

test('a jump is confirmed when its app went behind during the press and returns on its old chat', async () => {
  for (const [read, refresh] of readings) {
    const f = deck();
    f.front('claude');
    await f.app.refresh();
    duringCheck(f, () => {
      f.front(null);
      return refresh(f);
    });
    const report = f.onOpen;
    f.onOpen = (app, link) => {
      setTimeout(() => f.front('claude'), 100);
      setTimeout(() => report(app, link), 200);
    };
    await f.tap(2);
    assert.deepEqual(f.opened, [claudeLink('local_b')], read);
    assert.equal(f.dot(), 'Beta', read);
    assert.equal(f.text(2)[0], 'Beta', read);
  }
});

test('a jump is confirmed when the other app came forward during the press and the right one is slow', async () => {
  for (const [read, refresh] of readings)
    for (const shown of [undefined, thread(1)])
      for (const key of [2, 9]) {
        const f = deck();
        f.lists.codex = { ...f.lists.codex, shown };
        f.report('claude', 'local_b', 'question', 'ask-1');
        await f.app.refresh();
        duringCheck(f, () => {
          f.front('codex');
          return refresh(f);
        });
        const report = f.onOpen;
        f.onOpen = (app, link) => setTimeout(() => report(app, link), 100);
        await f.tap(key);
        const label = `${key} ${shown}${read}`;
        assert.deepEqual(f.opened, [claudeLink('local_b')], label);
        assert.equal(f.selected(), 'Beta', label);
        assert.doesNotMatch(f.text(key).join(' '), /Focus|Press/, label);
      }
});

test('a routine reading that finds nothing new does not stop a press', async () => {
  for (const key of [2, 5, 9]) {
    const f = deck();
    f.front('codex');
    f.report('claude', 'local_b', 'question', 'ask-1');
    await f.app.refresh();
    duringCheck(f, () => f.app.refresh());
    await f.tap(key);
    assert.equal(f.opened.length, 1, String(key));
    assert.doesNotMatch(f.text(key).join(' '), /Focus|Press/, String(key));
  }
});

test('a press opens nothing when what it was for changes while it is checked', async () => {
  const claude = (f, fields) =>
    (f.lists.claude = { ...f.lists.claude, ...fields });
  const read = (f) => f.app.refresh();
  for (const [name, change] of Object.entries({
    archived: (f) => {
      claude(f, { chats: f.lists.claude.chats.slice(0, 1) });
      return read(f);
    },
    'another chat shown': (f) => {
      claude(f, { shown: 'local_old' });
      return read(f);
    },
    unreadable: (f) => {
      f.lists.claude = undefined;
      return read(f);
    },
    answered: (f) => {
      f.report('claude', 'local_b', 'working');
      return read(f);
    },
    quit: (f) => (f.apps = f.apps.slice(1)),
    'quit, then read': (f) => {
      f.apps = f.apps.slice(1);
      return read(f);
    },
    restarted: (f) =>
      (f.apps = [{ ...f.apps[0], launch: 'claude-2' }, f.apps[1]]),
    'consent withdrawn': (f) => (f.settings.showChats.claude = false),
  }))
    for (const key of [2, 9]) {
      const f = deck();
      f.report('claude', 'local_b', 'question', 'ask-1');
      await f.app.refresh();
      duringCheck(f, () => change(f));
      await f.tap(key);
      assert.deepEqual(f.opened, [], `${name} ${key}`);
    }
});

test('a Mac press keeps the arming, stale-press and single-use protections', async () => {
  const f = deck();
  await f.app.refresh();
  f.app.keyDown('2');
  await f.app.keyUp('2');
  assert.deepEqual(f.opened, [], 'pressed before the key was armed');
  const { focus } = f.source;
  f.source.focus = (target, check, ...press) =>
    focus(
      target,
      () => {
        f.wait(2001);
        check();
      },
      ...press,
    );
  await f.tap(2);
  assert.deepEqual(f.opened, [], 'the press waited too long');
  let refused;
  f.source.focus = (target, check, ...press) =>
    focus(
      target,
      () => {
        check();
        assert.throws(check, /expired/);
        refused = true;
      },
      ...press,
    );
  await f.tap(2);
  assert.ok(refused);
  assert.equal(f.opened.length, 1);
});

test('a restarted app needs a new press', async () => {
  const f = deck();
  await f.app.refresh();
  f.wait(351);
  f.app.keyDown('2');
  f.apps = [{ ...f.apps[0], launch: 'claude-2' }, f.apps[1]];
  await f.app.keyUp('2');
  assert.deepEqual(f.opened, []);
});

test('grouping by app is saved through the settings', async () => {
  const f = deck();
  await f.app.refresh();
  await f.tap(8);
  assert.equal(f.settings.groupByApp, true);
  assert.deepEqual(f.titles().slice(0, 2), ['Claude', 'Codex']);
  assert.throws(() => f.source.toggleGroups(false, () => {}), /changed/);
});

test('a chat key shows its own status, and other chats keep none', async () => {
  const f = deck();
  f.report('claude', 'local_b', 'working');
  f.report('codex', thread(1), 'approval', 'ask-1');
  await f.app.refresh();
  const state = (label) =>
    f.app.roster.snapshot.agents.find(({ project }) => project === label).state;
  assert.equal(state('Beta'), 'working');
  assert.equal(state('Gamma'), 'approval');
  assert.equal(state('Alpha'), 'unknown');
});

test('a status that cannot be read is not shown as Ready', async () => {
  const f = deck();
  f.heard = ['claude'];
  f.report('claude', 'local_b', 'approval', 'ask-1');
  await f.app.refresh();
  assert.deepEqual([f.text(0)[2], f.text(2)[2]], ['Ready', 'Approve']);
  f.unread = true;
  await f.app.refresh();
  assert.deepEqual([f.text(0)[2], f.text(2)[2]], ['No status', 'No status']);
  f.unread = false;
  await f.app.refresh();
  assert.deepEqual([f.text(0)[2], f.text(2)[2]], ['Ready', 'Approve']);
  assert.equal(f.text(9)[0], 'Waiting');
});

test('a press opens nothing unless its request is confirmed at that moment', async () => {
  const f = deck();
  f.report('claude', 'local_b', 'approval', 'ask-1');
  await f.app.refresh();
  // The keys may show what an earlier reading proved. A press may not use it.
  f.unproven = true;
  await f.tap(2);
  assert.deepEqual(f.opened, []);
  assert.deepEqual(f.text(2).slice(0, 2), ['Press', 'again']);
  f.unproven = false;
  await f.tap(2);
  assert.deepEqual(f.opened, [claudeLink('local_b')]);
});

test('an old chat keeps a key while it works or waits, but not once it is done', async () => {
  for (const [state, listed] of [
    ['working', true],
    ['question', true],
    ['approval', true],
    ['done', false],
    ['error', false],
    ['ready', false],
  ]) {
    const f = deck();
    f.report('claude', 'local_old', state, state + '-1');
    await f.app.refresh();
    const projects = f.app.roster.snapshot.agents.map((a) => a.project);
    assert.equal(projects.includes('Old'), listed, state);
  }
});

test('without a chat list, the app key shows the most urgent chat', async () => {
  const f = deck({ showChats: { claude: false, codex: false } });
  f.report('claude', 'local_a', 'done', 'reply-1');
  f.report('claude', 'local_b', 'question', 'ask-1');
  await f.app.refresh();
  assert.equal(f.app.roster.snapshot.agents[0].state, 'question');
});

test('a press on a request that was answered meanwhile opens nothing', async () => {
  const f = deck();
  f.report('claude', 'local_b', 'approval', 'ask-1');
  await f.app.refresh();
  const { snapshot } = f.source;
  f.source.snapshot = async function () {
    const result = await snapshot.call(this);
    f.report('claude', 'local_b', 'working');
    return result;
  };
  const index = () =>
    [0, 1, 2, 3, 4].find((k) => f.text(k).join(' ').includes('Beta'));
  await f.tap(index());
  assert.deepEqual(f.opened, []);
});

test('a finished Codex reply clears after its chat is requested, and only then', async () => {
  const f = deck();
  f.report('codex', thread(1), 'done', 'reply-1');
  await f.app.refresh();
  const shown = () => f.app.roster.snapshot.agents;
  const done = () => shown().find((a) => a.project === 'Gamma').state;
  // Codex in front says nothing about which chat is on screen.
  f.front('codex');
  for (let n = 0; n < 4; n++) {
    f.wait(1000);
    await f.app.refresh();
  }
  assert.equal(done(), 'done');
  await f.tap(1);
  assert.deepEqual(f.opened, [codexLink(1)]);
  f.wait(1500);
  await f.app.refresh();
  assert.equal(done(), 'done', 'cleared before it could be seen');
  // The plugin reads the apps every 1.5 seconds.
  for (let n = 0; n < 2; n++) {
    f.wait(1500);
    await f.app.refresh();
  }
  assert.notEqual(done(), 'done');
  // A later reply in the same chat is news again.
  f.report('codex', thread(1), 'done', 'reply-2');
  for (let n = 0; n < 4; n++) {
    await f.app.refresh();
    f.wait(1000);
  }
  assert.equal(done(), 'done');
});

test('a finished Codex reply stays when another app comes forward', async () => {
  const f = deck();
  f.report('codex', thread(1), 'done', 'reply-1');
  await f.app.refresh();
  await f.tap(1);
  f.front('claude');
  for (let n = 0; n < 4; n++) {
    await f.app.refresh();
    f.wait(900);
  }
  assert.equal(
    f.app.roster.snapshot.agents.find((a) => a.project === 'Gamma').state,
    'done',
  );
});

test('a later Codex reply is news, even soon after its chat was requested', async () => {
  const f = deck();
  f.report('codex', thread(1), 'done', 'reply-1');
  await f.app.refresh();
  await f.tap(1);
  const state = async (ms) => {
    f.wait(ms);
    await f.app.refresh();
    return f.app.roster.snapshot.agents.find((a) => a.project === 'Gamma')
      .state;
  };
  await state(100);
  assert.equal(await state(2000), 'ready');
  f.report('codex', thread(1), 'done', 'reply-2');
  assert.equal(await state(100), 'done');
  assert.equal(await state(2000), 'done');
});
