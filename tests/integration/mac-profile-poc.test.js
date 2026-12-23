const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');
const { test, beforeEach, afterEach } = require('node:test');
const {
  AUTHORIZATION,
  hooksOff,
  hooksOn,
  jump,
  scenarios,
  stateDirectory,
  summarizeEvents,
} = require('../poc/mac-profile/trial.mjs');

const script = path.resolve('tests/poc/mac-profile/trial.mjs');
const A = 'local_aaaa',
  B = 'local_bbbb';
let home, saved, sessions, settings;
const write = (file, value) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, value);
};
const session = (id, title, focused = 1) =>
  write(
    path.join(sessions, id + '.json'),
    JSON.stringify({
      sessionId: id,
      cliSessionId: 'cli-' + id,
      title,
      lastFocusedAt: focused,
      cwd: '/private-folder',
    }),
  );
beforeEach(() => {
  saved = { ...process.env };
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'mac-profile-poc-'));
  process.env.HOME = home;
  for (const name of [
    'CODEX_HOME',
    'CLAUDE_CONFIG_DIR',
    'ASW_LIVE',
    'ASW_LIVE_AUTHORIZATION',
    'CLAUDE_CODE_HOST_SESSION_ID',
  ])
    delete process.env[name];
  sessions = path.join(
    home,
    'Library/Application Support/Claude/claude-code-sessions/x/y',
  );
  settings = path.join(home, '.claude/settings.json');
  session(A, 'DeckShep trial A');
  session(B, 'DeckShep trial B');
  session('local_cccc', 'Private work');
});
afterEach(() => {
  // Restore in place: replacing process.env would detach os.homedir() from HOME.
  for (const name of Object.keys(process.env))
    if (!(name in saved)) delete process.env[name];
  Object.assign(process.env, saved);
  fs.rmSync(home, { recursive: true, force: true });
});

test('trial hooks restore the original settings byte for byte', () => {
  const original =
    '{"theme":"dark","hooks":{"Stop":[{"hooks":[{"type":"command","command":"mine"}]}]}}';
  write(settings, original);
  hooksOn(['claude']);
  const installed = JSON.parse(fs.readFileSync(settings, 'utf8'));
  assert.equal(installed.hooks.Stop[0].hooks[0].command, 'mine');
  assert.equal(installed.hooks.Stop.length, 2);
  assert.throws(() => hooksOn(['claude']), /already on/);
  hooksOff();
  assert.equal(fs.readFileSync(settings, 'utf8'), original);
});

test('a settings change made during the trial survives hooks-off', () => {
  write(settings, '{"theme":"dark"}');
  hooksOn(['claude']);
  const changed = JSON.parse(fs.readFileSync(settings, 'utf8'));
  changed.theme = 'light';
  fs.writeFileSync(settings, JSON.stringify(changed));
  hooksOff();
  assert.deepEqual(JSON.parse(fs.readFileSync(settings, 'utf8')), {
    theme: 'light',
    hooks: {},
  });
});

test('a missing settings file is removed again', () => {
  hooksOn(['claude']);
  assert.ok(fs.existsSync(settings));
  hooksOff();
  assert.equal(fs.existsSync(settings), false);
});

test('a linked settings file or a missing trial chat changes nothing', () => {
  write(path.join(home, 'real.json'), '{}');
  fs.mkdirSync(path.dirname(settings), { recursive: true });
  fs.symlinkSync(path.join(home, 'real.json'), settings);
  assert.throws(() => hooksOn(['claude']), /link/);
  assert.equal(fs.readFileSync(path.join(home, 'real.json'), 'utf8'), '{}');
  session(B, 'Renamed');
  assert.throws(() => hooksOn(['claude']), /found 0 chats/);
  assert.equal(fs.existsSync(stateDirectory()), false);
});

test('the recorder keeps no prompt, path or ID and names no other chat', () => {
  write(settings, '{}');
  hooksOn(['claude']);
  const { command } = JSON.parse(fs.readFileSync(settings, 'utf8')).hooks
    .Stop[0].hooks[0];
  const fire = (input) => {
    const run = spawnSync('/bin/sh', ['-c', command], {
      input: JSON.stringify({
        prompt: 'secret words',
        cwd: '/private-folder',
        ...input,
      }),
      encoding: 'utf8',
    });
    assert.deepEqual([run.status, run.stdout, run.stderr], [0, '', '']);
  };
  fire({ hook_event_name: 'Stop', session_id: 'cli-' + A });
  fire({
    hook_event_name: 'PreToolUse',
    session_id: 'cli-' + B,
    tool_name: 'AskUserQuestion',
  });
  fire({ hook_event_name: 'Stop', session_id: 'cli-local_cccc' });
  const log = fs.readFileSync(
    path.join(stateDirectory(), 'events.jsonl'),
    'utf8',
  );
  assert.doesNotMatch(log, /secret|private-folder|local_|cli-/);
  const lines = log.trim().split('\n').map(JSON.parse);
  assert.deepEqual(
    lines.map((l) => [l.chat, l.event, l.question]),
    [
      ['A', 'Stop', false],
      ['B', 'PreToolUse', true],
      [null, 'Stop', undefined],
    ],
  );
  assert.equal(summarizeEvents(log).length, 3);
});

test(
  'Codex trial chats come from exact names and keep existing hooks first',
  { skip: process.platform !== 'darwin' },
  () => {
    const codex = path.join(home, '.codex');
    const id = (n) => `01a00000-0000-7000-8000-00000000000${n}`;
    fs.mkdirSync(codex);
    execFileSync('/usr/bin/sqlite3', [
      path.join(codex, 'state_5.sqlite'),
      `create table threads (id text, title text, name text);
       insert into threads values ('${id(1)}','first words','DeckShep trial A'),
       ('${id(2)}','DeckShep trial B',null),('${id(3)}','Private work',null);`,
    ]);
    const hooks = path.join(codex, 'hooks.json');
    const original =
      '{"hooks":{"SessionStart":[{"hooks":[{"type":"command","command":"mine"}]}]}}';
    write(hooks, original);
    hooksOn(['codex']);
    // Codex records hook trust by position, so earlier entries must not move.
    const { SessionStart } = JSON.parse(fs.readFileSync(hooks, 'utf8')).hooks;
    assert.equal(SessionStart[0].hooks[0].command, 'mine');
    assert.equal(SessionStart.length, 2);
    const trial = fs.readFileSync(
      path.join(stateDirectory(), 'trial.json'),
      'utf8',
    );
    assert.deepEqual(
      JSON.parse(trial).chats.codex.map((c) => c.id),
      [id(1), id(2)],
    );
    hooksOff();
    assert.equal(fs.readFileSync(hooks, 'utf8'), original);
  },
);

test('a test can never reach the real home folder', () => {
  process.env.HOME = os.userInfo().homedir;
  assert.throws(() => hooksOn(['claude']), /temporary home/);
  assert.throws(() => hooksOff(), /temporary home/);
});

test('live steps refuse without the exact authorization or in CI', () => {
  write(settings, '{}');
  for (const extra of [
    {},
    { ASW_LIVE: '1', ASW_LIVE_AUTHORIZATION: 'test-owned-only' },
    { ASW_LIVE: '1', ASW_LIVE_AUTHORIZATION: AUTHORIZATION, CI: 'true' },
  ])
    for (const args of [['hooks-on'], ['jump', 'claude']]) {
      const env = { ...process.env, ...extra };
      if (!extra.CI) delete env.CI;
      const run = spawnSync(
        process.execPath,
        ['--import', 'tsx', script, ...args],
        { env, encoding: 'utf8' },
      );
      assert.equal(run.status, 1);
      assert.match(run.stderr, /explicit authorization/);
    }
  assert.equal(fs.readFileSync(settings, 'utf8'), '{}');
});

test('jumps only name trial chats and report which focus record moved', async () => {
  let clock = 0;
  const opened = [];
  const port = {
    running: () => true,
    front: () => 'com.anthropic.claudefordesktop',
    open: (app, link) => opened.push(link),
    sessions: () => [
      { id: A, focused: 1 },
      { id: B, focused: opened.length === 1 ? 2 : 1 },
    ],
    wait: async (ms) => void (clock += ms),
    now: () => clock,
    say: () => {},
  };
  const answers = scenarios.flatMap(() => ['', 'b']);
  const results = await jump('claude', async () => answers.shift(), port);
  assert.deepEqual(
    opened.map((link) => link.split('session=')[1]).filter((id) => id !== A),
    [B, B, opened[4].split('session=')[1], B],
  );
  assert.notEqual(results[0].focusRecordMs, null);
  assert.equal(results[1].focusRecordMs, null);
  assert.equal(results[0].otherFocusRecords, 0);
  await assert.rejects(
    jump('claude', async () => '', { ...port, running: () => false }),
    /not running/,
  );
  assert.equal(opened.length, 6);
});
