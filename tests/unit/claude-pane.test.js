const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'),
  os = require('node:os'),
  path = require('node:path');
const {
  claudeKeyboardIdentity,
  claudeWait,
  registeredProcess,
} = require('../../src/agents/claude/keyboard-identity');
const {
  observeSettings,
  performRexKeyboard,
} = require('../../src/app/rex-keyboard-settings');
const { ClaudeKeyboardScreen } = require('../helpers/claude-keyboard-screen');
const agent = {
  app: 'claude-code',
  pid: 41,
  cwd: '/fixture',
  session: 'ses',
  block: 'block',
  window: 'window',
  name: 'claude',
  state: 'idle',
};

test('CLI registration uses UTC for both kernel start reads on a Pacific host', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'deck-utc-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const versions = path.join(dir, 'claude', 'versions');
  fs.mkdirSync(versions, { recursive: true });
  const executable = path.join(versions, '3.2.1');
  fs.writeFileSync(executable, 'fixture');
  const utc = 'Wed Nov 11 07:12:06 2026';
  let timeReads = 0;
  const fact = await registeredProcess(
    agent.pid,
    async (file, args, options) => {
      if (file === '/usr/sbin/lsof') return 'p41\nftxt\nn' + executable + '\n';
      timeReads++;
      const time = options.env.TZ === 'UTC' ? utc : 'Tue Nov 10 23:12:06 2026';
      return process.getuid() + ' 2 ' + time + ' ' + executable + '\n';
    },
  );
  assert.equal(fact.startedAt, utc);
  assert.equal(timeReads, 2);
  assert.equal(fact.version, '3.2.1');
});

test('interactive registration binds the foreground Claude process, session, directory and default shortcuts', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'deck-claude-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, 'sessions'), { mode: 0o700 });
  const file = path.join(dir, 'sessions', '41.json'),
    start = 'Tue Nov 3 01:02:03 2026';
  const record = {
    pid: 41,
    entrypoint: 'cli',
    kind: 'interactive',
    pidDomain: 'darwin',
    procStart: start.replace('Nov 3', 'Nov  3'),
    cwd: agent.cwd,
    version: '3.2.1',
    sessionId: 'root-session',
  };
  const write = (overrides = {}) =>
    fs.writeFileSync(file, JSON.stringify({ ...record, ...overrides }), {
      mode: 0o600,
    });
  const read = (state = 'idle') =>
    claudeKeyboardIdentity(
      { ...agent, state },
      async () => ({
        pid: 41,
        version: '3.2.1',
        startedAt: start,
        executable: 'native',
      }),
      dir,
    );
  write();
  const first = await read();
  assert.match(first, /^[a-f0-9]{64}$/);
  await assert.rejects(read('unknown'));
  await assert.rejects(read('working'));
  write({ status: 'idle' });
  assert.equal(await read('unknown'), first);
  write({ status: 'waiting' });
  await assert.rejects(read('unknown'));
  write({ status: 'busy', statusUpdatedAt: 100 });
  await assert.rejects(read('unknown'));
  const busy = await read('working');
  write({ status: 'busy', statusUpdatedAt: 100, updatedAt: 101 });
  assert.equal(await read('working'), busy);
  write({ status: 'busy', statusUpdatedAt: 102 });
  assert.notEqual(await read('working'), busy);
  write({ status: 'idle', statusUpdatedAt: 102 });
  await assert.rejects(read('working'));
  write({ sessionId: 'other' });
  assert.notEqual(await read(), first);
  for (const changed of [
    { kind: 'sdk' },
    { cwd: '/other' },
    { pid: 42 },
    { version: '3.2.2' },
    { procStart: 'different' },
    { pidDomain: 'remote' },
    { entrypoint: 'sdk' },
    { sessionId: '' },
  ]) {
    write(changed);
    await assert.rejects(read(), /Check Claude CLI/);
  }
  write();
  fs.chmodSync(file, 0o666);
  await assert.rejects(read());
  fs.chmodSync(file, 0o600);
  fs.writeFileSync(path.join(dir, 'keybindings.json'), '{}');
  await assert.rejects(read(), /Custom Claude keys/);
  // An answer through the hook presses no key. It needs the exact wait.
  const waits = () =>
    claudeWait(
      agent,
      async () => ({ pid: 41, version: '3.2.1', startedAt: start }),
      dir,
    );
  write({ status: 'waiting', statusUpdatedAt: 100 });
  assert.deepEqual(await waits(), {
    pid: 41,
    start: String(Date.UTC(2026, 10, 3, 1, 2, 3) / 1000),
    session: 'root-session',
    since: 100,
  });
  for (const other of [
    { status: 'busy', statusUpdatedAt: 100 },
    { status: 'waiting' },
    { status: 'waiting', statusUpdatedAt: '100' },
    { status: 'waiting', statusUpdatedAt: Date.now() + 60_000 },
    { status: 'waiting', statusUpdatedAt: 100, cwd: '/other' },
    { status: 'waiting', statusUpdatedAt: 100, procStart: 'different' },
  ]) {
    write(other);
    await assert.rejects(waits(), /Check Claude CLI/);
  }
  write();
  fs.unlinkSync(path.join(dir, 'keybindings.json'));
  fs.renameSync(file, file + '.bak');
  fs.symlinkSync(file + '.bak', file);
  await assert.rejects(read());
});

test('without hooks, Interrupt needs the same working pane and current native hint at delivery', async () => {
  const border = '─'.repeat(32);
  const hint =
    '⏵⏵ accept edits on (shift+tab to cycle) · esc to interrupt · ← for agents';
  const working = [border, '❯ ', border, hint].join('\n');
  for (const race of [
    'none',
    'custom status',
    'status only',
    'hint',
    'history',
    'draft',
    'focus',
    'turn',
    'consent',
    'process',
    'uncertain',
  ]) {
    const source = { ...agent, state: 'working', statusAt: 'first' };
    const writes = [];
    let reads = 0;
    const b = {
      config: {
        backend: 'rex',
        allowClipboardFocus: true,
        claude: { enabled: true },
      },
      claude: { submissions: new Map() },
      inspectClaudeKeyboard: async () =>
        reads && ['process', 'turn'].includes(race) ? 'replaced' : 'registered',
      agent: async () => source,
      focused: async () => ({
        ...source,
        ...(reads && race === 'focus' ? { block: 'another' } : {}),
      }),
      assertDeliveryVisible() {},
      readKeyboardText: async () => {
        reads++;
        source.statusAt = 'refreshed';
        if (race === 'consent') b.config.claude.enabled = false;
        if (race === 'history')
          return hint + '\n' + working.replace(hint, '? for shortcuts');
        if (race === 'draft') return working.replace('❯ ', '❯ draft');
        if (race === 'custom status' || race === 'status only')
          return working.replace(
            hint,
            'Haiku 4.5 | project | branch | context 12%\n' +
              (race === 'custom status' ? hint : '? for shortcuts'),
          );
        return reads === 2 && race === 'hint'
          ? working.replace(hint, '? for shortcuts')
          : working;
      },
      run: async (args) => {
        writes.push(args.at(-1));
        if (race === 'uncertain') throw Error('Delivery uncertain');
      },
    };
    const target = { ...source, rexSettings: await observeSettings(b, source) };
    const press = () =>
      performRexKeyboard(b, { scope: 'rex', action: 'interrupt', target });
    if (race === 'none' || race === 'custom status') await press();
    else await assert.rejects(press);
    if (race === 'none' || race === 'uncertain')
      await assert.rejects(press, /already requested/);
    assert.deepEqual(
      writes,
      ['none', 'custom status', 'uncertain'].includes(race) ? ['escape'] : [],
      race,
    );
  }
});

test('an empty composer with the current Claude spinner can interrupt when shortcuts are hidden', () => {
  const {
    hasClaudeInterruptCue,
  } = require('../../src/agents/claude/interrupt-cue');
  const border = '─'.repeat(30);
  const pane = (lines, footer = '') =>
    [...lines, border, '❯ ', border, footer].join('\n');
  const spinning = '✻ Thinking… (3s · ↓ 40 tokens)';
  assert(hasClaudeInterruptCue(pane([spinning])));
  const custom = 'Haiku 4.5 | esc to interrupt | branch | context 12%';
  const generating =
    'Haiku 4.5 | project | branch\n⏵⏵ accept edits on (shift+tab to cycle) · ← for agents';
  assert(
    hasClaudeInterruptCue(pane([spinning, '● high · /effort'], generating)),
  );
  assert(hasClaudeInterruptCue(pane([spinning], generating)));
  assert(!hasClaudeInterruptCue(pane([], generating)));
  assert(
    hasClaudeInterruptCue(pane([spinning], custom + '\n⏵⏵ accept edits on')),
  );
  assert(!hasClaudeInterruptCue(pane([], custom)));
  assert(
    !hasClaudeInterruptCue(pane([spinning], custom + '\nEnter to confirm')),
  );
  assert(hasClaudeInterruptCue(pane(['✳ Working…', ''], '? for shortcuts')));
  assert(!hasClaudeInterruptCue(pane([spinning, 'A response has finished.'])));
  assert(
    !hasClaudeInterruptCue(
      pane([spinning], 'Enter to confirm · Esc to cancel'),
    ),
  );
  assert(!hasClaudeInterruptCue(pane(['Esc to interrupt'])));
  assert(
    !hasClaudeInterruptCue(pane([spinning]).replace('❯ ', '❯ unfinished')),
  );
});

const workingClaude = ({
  symbol = '✻',
  seconds = 9,
  tokens = '1.6k',
  tip = ['  ⎿  Tip: Run /install-github-app to tag @claude in your issues'],
  status = ['  Haiku 5.5 | project'],
  mode = ['  ⏵⏵ auto mode on (shift+tab to cycle) · esc to interrupt'],
  draft = '',
} = {}) =>
  [
    'An earlier reply.',
    '',
    `${symbol} Whatchamacalliting… (${seconds}s · ↓ ${tokens} tokens · thinking with high effort)`,
    ...tip,
    '',
    '─'.repeat(40),
    '❯ ' + draft,
    '─'.repeat(40),
    ...status,
    ...mode,
  ].join('\n');
const {
  claudeInterruptObstacle: obstacle,
  interruptFrameIdentity,
} = require('../../src/agents/claude/interrupt-cue');
const busy = 'verified-busy-registration';
const modeOnly = ['  ⏵⏵ auto mode on (shift+tab to cycle)'];

test('a working Claude is recognised under any status line, tip and spinner frame', () => {
  const statuses = [
    [],
    ['  Haiku 5.5 | project'],
    ['  Fable 5 (1M context) | project | main | ctx 4%'],
    ['  no fields at all'],
    ['  two', '  rows ⏱ 12:04'],
    ['  ⏸ plan mode on · esc to interrupt'],
  ];
  for (const status of statuses)
    for (const tip of [undefined, []])
      for (const mode of [undefined, modeOnly]) {
        const seen = new Set();
        for (const [symbol, seconds, tokens] of [
          ['✻', 9, '1.6k'],
          ['✳', 10, '1.7k'],
          ['·', 11, '2k'],
        ]) {
          const text = workingClaude({
            status,
            tip,
            mode,
            symbol,
            seconds,
            tokens,
          });
          assert.equal(obstacle(text), undefined, text);
          assert.equal(obstacle(text, busy), undefined, text);
          seen.add(interruptFrameIdentity(text, text));
        }
        // The hook route compares two reads, so a spinner tick is no change.
        assert.equal(seen.size, 1);
      }
});

test('a status line never hides a dialog, a menu, Vim or a draft', () => {
  const imitation = '  ⏵⏵ auto mode on · esc to interrupt';
  for (const status of [[], ['  Haiku 5.5 | project'], [imitation]]) {
    for (const [mode, draft, expected] of [
      [['  Enter to confirm · Esc to cancel'], '', 'unknown-footer'],
      [['  ❯ 1. Yes', '    2. No'], '', 'unknown-footer'],
      [['    First choice', '    Second choice'], '', 'unknown-footer'],
      [['  -- INSERT --', ...modeOnly], '', 'unknown-footer'],
      [['  -- NORMAL --'], '', 'unknown-footer'],
      [['  ↑↓ to navigate', ...modeOnly], '', 'unknown-footer'],
      [undefined, 'a draft', 'composer-text'],
      [undefined, '/mod', 'composer-text'],
    ])
      for (const evidence of [undefined, busy])
        assert.equal(
          obstacle(workingClaude({ status, mode, draft }), evidence),
          expected,
          JSON.stringify([status, mode, draft]),
        );
    assert.equal(
      obstacle(workingClaude({ status }).replace('❯', '!'), busy),
      'no-composer',
    );
  }
  assert.equal(obstacle('Do you want to proceed?\n❯ 1. Yes'), 'no-composer');
});

test('only a tip directly under the spinner may sit above the composer', () => {
  const quiet = { mode: modeOnly };
  for (const tip of [
    ['', '  ⎿  Tip: after a blank row'],
    ['  ⎿  Tip: one', '  ⎿  Tip: two'],
    ['⎿  not indented'],
    ['  ⎿  Tip: one', 'The reply has finished.'],
    ['', '✻ Baked for 9s'],
  ])
    assert.equal(
      obstacle(workingClaude({ ...quiet, tip })),
      'no-activity',
      tip.join('/'),
    );
  const quoted = workingClaude(quiet).replace('✻ What', '> ✻ What');
  assert.equal(obstacle(quoted), 'no-activity');
});
