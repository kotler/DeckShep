const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const {
  desktopWorker,
  processes,
  terminalWorker,
} = require('../../src/mac/workers');
const {
  HookStatus,
  clearDesktopStatus,
  desktopStatusEnabled,
  recordDesktopHook,
  settleDesktopTurn,
} = require('../../src/mac/status');
const { runDesktopHook } = require('../../src/mac/hook');
const { withFileLock } = require('../../src/platform/owned-files');

const uuid = (n) => `0000000${n}-0000-4000-8000-000000000000`;
const EPOCH = uuid(9);
const START = '1800000000';
const claudeMain = '/Applications/Claude.app/Contents/MacOS/Claude';
const claudeHelper = '/Applications/Claude.app/Contents/Helpers/disclaimer';
const claudeWorker = '/data/Claude/claude.app/Contents/MacOS/claude';
const codexMain = '/Applications/ChatGPT.app/Contents/MacOS/ChatGPT';
const codexWorker =
  '/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex';
/** Processes from the app down to the hook's own shell, as pids 10, 20, 30… */
function tree(...commands) {
  return new Map(
    commands.map((command, n) => [
      (n + 1) * 10,
      { pid: (n + 1) * 10, parent: n * 10, start: START, command },
    ]),
  );
}
const claudeTree = () =>
  tree(claudeMain, claudeHelper, claudeWorker, '/bin/sh');
const codexTree = () => tree(codexMain, codexWorker, '/bin/zsh');

let state;
beforeEach(() => {
  state = fs.mkdtempSync(path.join(os.tmpdir(), 'mac-status-'));
});
afterEach(() => fs.rmSync(state, { recursive: true, force: true }));
function allow(provider, epoch = EPOCH) {
  fs.writeFileSync(
    path.join(state, provider + '-setup.json'),
    JSON.stringify({ schema: 1, active: false, desktop: { epoch } }),
    { mode: 0o600 },
  );
}
const directory = () => path.join(state, 'desktop');
const files = () =>
  fs.existsSync(directory())
    ? fs.readdirSync(directory()).filter((name) => name.endsWith('.json'))
    : [];
function send(provider, name, fields = {}, options = {}) {
  const table =
    options.table ?? (provider === 'claude' ? claudeTree() : codexTree());
  return recordDesktopHook(
    provider,
    Buffer.from(
      JSON.stringify({
        session_id: uuid(1),
        hook_event_name: name,
        prompt: 'PRIVATE prompt',
        cwd: '/PRIVATE/folder',
        tool_input: { command: 'PRIVATE command' },
        ...fields,
      }),
    ),
    {
      state,
      parent: Math.max(...table.keys()),
      environment: {
        CLAUDE_CODE_ENTRYPOINT: 'claude-desktop',
        CLAUDE_CODE_HOST_SESSION_ID: 'local_' + uuid(5),
        ...options.environment,
      },
      processes: options.processes ?? (async () => table),
    },
  );
}
const read = (provider, { pid = 10, table } = {}) =>
  new HookStatus(
    state,
    async () => table ?? (provider === 'claude' ? claudeTree() : codexTree()),
  ).reports({ provider, pid });
const states = async (...args) =>
  (await read(...args)).map(({ activity }) => activity.state);

test('only an agent that the app itself started counts as a desktop chat', () => {
  const find = (provider, table) =>
    desktopWorker(provider, Math.max(...table.keys()), table);
  assert.deepEqual(find('claude', claudeTree()), {
    worker: { pid: 30, start: START },
    app: { pid: 10, start: START },
  });
  assert.deepEqual(find('codex', codexTree()), {
    worker: { pid: 20, start: START },
    app: { pid: 10, start: START },
  });
  const refused = {
    'a terminal agent': tree('/Terminal', '/bin/zsh', 'claude', '/bin/sh'),
    'an agent that a chat’s agent started': tree(
      claudeMain,
      claudeHelper,
      claudeWorker,
      '/bin/zsh',
      '/opt/bin/claude',
      '/bin/sh',
    ),
    'a helper outside the app': tree(claudeMain, '/tmp/helper', claudeWorker),
    'another app of a similar name': tree(
      '/Applications/NotClaude.app/Contents/MacOS/Claude',
      claudeWorker,
    ),
    'no agent at all': tree(claudeMain, '/bin/sh'),
    'the other provider': codexTree(),
  };
  for (const [name, table] of Object.entries(refused))
    assert.equal(find('claude', table), undefined, name);
  // Stream Deck's plugin runs a Codex of its own.
  assert.equal(
    find('codex', tree('/StreamDeck/node20', '/plugin/bin/codex', '/bin/sh')),
    undefined,
  );
});

test('a hook in a terminal belongs to the nearest agent above it', () => {
  const find = (...commands) => {
    const table = tree(...commands);
    const { worker, app } =
      terminalWorker('claude', Math.max(...table.keys()), table) ?? {};
    assert.equal(app, undefined);
    return worker && [table.get(worker.pid).command, worker.start];
  };
  const shell = ['/Terminal', '/bin/zsh'];
  assert.deepEqual(find(...shell, 'claude', '/bin/sh', 'hook'), [
    'claude',
    START,
  ]);
  // The native program is named after its version.
  const native = '/x/claude/versions/2.1.358';
  assert.deepEqual(find(...shell, 'claude', '/bin/sh', native, 'hook'), [
    native,
    START,
  ]);
  assert.equal(find(...shell, '/bin/sh', 'hook'), undefined);
  assert.equal(find(...shell, 'codex', 'hook'), undefined);
});

test('one failed process reading loses no status, and proves nothing new', async () => {
  allow('claude');
  let now = 1e12,
    table = claudeTree(),
    broken = false;
  const app = { provider: 'claude', pid: 10, launch: 'first' };
  const status = new HookStatus(
    state,
    async () => {
      if (broken) throw Error('Processes unavailable');
      return table;
    },
    () => now,
  );
  const shown = async (...args) =>
    (await status.reports(...args)).map(({ activity }) => activity.state);
  const ask = (name) => send('claude', name, { tool_name: 'Bash' });
  await ask('PermissionRequest');
  broken = true;
  await assert.rejects(status.reports(app), /unavailable/, 'nothing known yet');
  broken = false;
  assert.deepEqual(await shown(app), ['approval']);
  broken = true;
  assert.deepEqual(await shown(app), ['approval']);
  // A press asks for proof from this moment.
  await assert.rejects(status.reports(app, true), /unavailable/);
  // What the hooks say is still read each time.
  await send('claude', 'Stop');
  assert.deepEqual(await shown(app), ['done']);
  // A process that no reading has covered might be running or not.
  table = claudeTree();
  table.set(50, { ...table.get(30), pid: 50 });
  table.set(60, { ...table.get(40), pid: 60, parent: 50 });
  await send('claude', 'UserPromptSubmit', { session_id: uuid(2) }, { table });
  await assert.rejects(status.reports(app), /unavailable/);
  broken = false;
  assert.equal((await shown(app)).length, 1, 'one chat, its newest status');
  broken = true;
  // Another launch of the app has no status from before, even with its old pid.
  await assert.rejects(status.reports({ ...app, launch: 'second' }));
  assert.deepEqual(await shown(app), ['working']);
  now += 10_001;
  await assert.rejects(status.reports(app), /unavailable/, 'too long ago');
  now -= 10_001;
  // Turning Show status off, or off and on again, forgets everything at once.
  allow('claude', uuid(8));
  assert.deepEqual(await shown(app), []);
  fs.rmSync(path.join(state, 'claude-setup.json'));
  assert.deepEqual(await shown(app), []);
});

test('the process list is read without arguments, and start times are exact', async () => {
  let call;
  const facts = await processes([1, 42], async (file, args, options) => {
    call = { file, args, env: options.env };
    return (
      '    1     0 Thu Dec 17 09:00:00 2026     /sbin/launchd\n' +
      '   42     1 Tue Dec  1 01:02:03 2026     /Applications/My App.app/x y\n' +
      'garbage\n'
    );
  });
  assert.deepEqual(call.args, ['-p', '1,42', '-o', 'pid=,ppid=,lstart=,comm=']);
  assert.equal(call.env.TZ, 'UTC');
  assert.equal(facts.size, 2);
  assert.deepEqual(facts.get(42), {
    pid: 42,
    parent: 1,
    start: String(Date.UTC(2026, 11, 1, 1, 2, 3) / 1000),
    command: '/Applications/My App.app/x y',
  });
});

test(
  'macOS lists this test in the expected format',
  { skip: process.platform !== 'darwin' && 'needs macOS' },
  async () => {
    const self = (await processes([process.pid])).get(process.pid);
    assert.equal(self.parent, process.ppid);
    const started = Date.now() / 1000 - process.uptime();
    assert.ok(Math.abs(Number(self.start) - started) < 5);
  },
);

test('hooks move a Claude chat through working, approval and done', async () => {
  allow('claude');
  const step = async (name, fields) => {
    assert.equal(await send('claude', name, fields), true);
    return states('claude');
  };
  const tool = { tool_name: 'Bash', tool_use_id: 'one' };
  assert.deepEqual(await step('UserPromptSubmit'), ['working']);
  assert.deepEqual(await step('PreToolUse', tool), ['working']);
  assert.deepEqual(await step('PermissionRequest', { tool_name: 'Bash' }), [
    'approval',
  ]);
  assert.deepEqual(await step('PostToolUse', tool), ['working']);
  assert.deepEqual(await step('Stop'), ['done']);
  const [report] = await read('claude');
  assert.equal(report.chat, 'local_' + uuid(5));
  await step('SessionEnd');
  assert.deepEqual(files(), []);
});

test('a Codex chat is named by its thread, and a question shows as one', async () => {
  allow('codex');
  await send('codex', 'UserPromptSubmit');
  await send('codex', 'PreToolUse', { tool_name: 'request_user_input' });
  const [report] = await read('codex');
  assert.equal(report.chat, uuid(1));
  assert.equal(report.activity.state, 'question');
});

/** A Codex session record whose newest turn has this reviewer. */
function session(reviewer, { turn = uuid(6), after = '' } = {}) {
  const file = path.join(state, 'rollout.jsonl');
  const line = (turn_id, approvals_reviewer) =>
    JSON.stringify({
      type: 'turn_context',
      payload: { turn_id, approvals_reviewer, cwd: '/PRIVATE/folder' },
    }) + '\n';
  fs.writeFileSync(file, line(uuid(7), 'user') + line(turn, reviewer) + after);
  return file;
}
const request = (transcript_path) => ({
  tool_name: 'Bash',
  turn_id: uuid(6),
  transcript_path,
});

test('a request that Codex reviews itself does not ask the user', async () => {
  allow('codex');
  const start = { tool_name: 'Bash', tool_use_id: 'one' };
  await send('codex', 'UserPromptSubmit');
  await send('codex', 'PreToolUse', start);
  // A long tool output can follow the turn's settings.
  const after = JSON.stringify({ output: 'PRIVATE'.repeat(200_000) }) + '\n';
  await send(
    'codex',
    'PermissionRequest',
    request(session('auto_review', { after })),
  );
  assert.deepEqual(await states('codex'), ['working']);
  await send('codex', 'PostToolUse', start);
  assert.deepEqual(await states('codex'), ['working']);
  await send('codex', 'Stop');
  assert.deepEqual(await states('codex'), ['done']);
});

test('an unproven reviewer still shows Approve', async () => {
  allow('codex');
  const link = path.join(state, 'link.jsonl');
  fs.symlinkSync(session('auto_review'), link);
  const cases = {
    'the user': () => session('user'),
    'a reviewer this version does not know': () => session('someone_else'),
    'an older turn': () => session('auto_review', { turn: uuid(8) }),
    'a record that is damaged': () => {
      const file = session('user');
      fs.writeFileSync(file, '{"turn_context" broken\n');
      return file;
    },
    'a missing record': () => path.join(state, 'missing.jsonl'),
    'a link': () => {
      session('auto_review');
      return link;
    },
    'no record at all': () => null,
  };
  for (const [name, transcript] of Object.entries(cases)) {
    await send('codex', 'UserPromptSubmit');
    await send('codex', 'PermissionRequest', request(transcript()));
    assert.deepEqual(await states('codex'), ['approval'], name);
  }
});

test('Approve clears when the approved Codex command finishes', async () => {
  allow('codex');
  const step = async (name, fields) => {
    await send('codex', name, { turn_id: uuid(6), ...fields });
    return (await states('codex'))[0];
  };
  const one = { tool_name: 'Bash', tool_use_id: 'one' };
  const two = { tool_name: 'Bash', tool_use_id: 'two' };
  await step('UserPromptSubmit');
  await step('PreToolUse', one);
  // The request names its tool, but not the call.
  assert.equal(
    await step('PermissionRequest', { tool_name: 'Bash' }),
    'approval',
  );
  assert.equal(await step('PostToolUse', one), 'working');
  // Either of two calls may own a request, so both have to finish.
  await step('PreToolUse', one);
  await step('PreToolUse', two);
  await step('PermissionRequest', { tool_name: 'Bash' });
  assert.equal(await step('PostToolUse', one), 'approval');
  assert.equal(await step('PostToolUse', two), 'working');
  // A denied command reports nothing, so its request ends with the turn.
  await step('PreToolUse', one);
  await step('PermissionRequest', { tool_name: 'Bash' });
  assert.equal(await step('Stop'), 'done');
  // Another tool that finishes says nothing about the request.
  await step('UserPromptSubmit');
  await step('PreToolUse', { tool_name: 'Read', tool_use_id: 'three' });
  await step('PreToolUse', one);
  await step('PermissionRequest', { tool_name: 'Bash' });
  assert.equal(
    await step('PostToolUse', { tool_name: 'Read', tool_use_id: 'three' }),
    'approval',
  );
});

test('a Codex question stays open after its tool returns', async () => {
  allow('codex');
  const question = {
    tool_name: 'request_user_input_async',
    tool_use_id: 'ask',
  };
  const step = async (name, fields) => {
    await send('codex', name, fields);
    return (await states('codex'))[0];
  };
  await step('UserPromptSubmit');
  assert.equal(await step('PreToolUse', question), 'question');
  assert.equal(await step('PostToolUse', question), 'question');
  const other = { tool_name: 'Bash', tool_use_id: 'one' };
  assert.equal(await step('PreToolUse', other), 'question');
  assert.equal(await step('PostToolUse', other), 'question');
  assert.equal(await step('UserPromptSubmit'), 'working');
});

test('stored statuses are private and never hold what anyone wrote', async () => {
  allow('claude');
  await send('claude', 'UserPromptSubmit');
  await send('claude', 'PreToolUse', { tool_name: 'Bash', tool_use_id: 'x' });
  const file = path.join(directory(), files()[0]);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.equal(fs.statSync(directory()).mode & 0o777, 0o700);
  assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /PRIVATE|Bash/);
});

test('nothing is stored without consent, from other agents, or for subagents', async () => {
  assert.equal(await send('claude', 'UserPromptSubmit'), false);
  assert.equal(desktopStatusEnabled('claude', state), false);
  allow('codex');
  assert.equal(await send('claude', 'UserPromptSubmit'), false);
  allow('claude');
  assert.equal(desktopStatusEnabled('claude', state), true);
  const environment = { CLAUDE_CODE_ENTRYPOINT: 'cli' };
  assert.equal(
    await send('claude', 'UserPromptSubmit', {}, { environment }),
    false,
  );
  const table = tree('/Terminal', '/bin/zsh', 'claude', '/bin/sh');
  assert.equal(await send('claude', 'UserPromptSubmit', {}, { table }), false);
  // These are the app's own, so the event stops here, but nothing is stored.
  assert.equal(
    await send('claude', 'UserPromptSubmit', { agent_id: 'sub' }),
    true,
  );
  assert.equal(await send('claude', 'SomethingNew'), true);
  assert.equal(
    await send('claude', 'UserPromptSubmit', { session_id: '../escape' }),
    true,
  );
  assert.deepEqual(files(), []);
});

test('consent or an agent that ends while a hook runs stores nothing', async () => {
  const changes = {
    'consent off': () => fs.rmSync(path.join(state, 'claude-setup.json')),
    'consent renewed': () => allow('claude', uuid(8)),
    'worker gone': (table) => table.delete(30),
    'app restarted': (table) => (table.get(10).start = '1'),
  };
  for (const [name, change] of Object.entries(changes)) {
    allow('claude');
    const table = claudeTree();
    let calls = 0;
    await send(
      'claude',
      'UserPromptSubmit',
      {},
      {
        table,
        processes: async () => {
          if (++calls === 1) return new Map(structuredClone([...table]));
          change(table);
          return table;
        },
      },
    );
    assert.equal(calls, 2);
    assert.deepEqual(files(), [], name);
  }
});

test('a status counts only for the same consent, app run and living agent', async () => {
  allow('claude');
  await send('claude', 'UserPromptSubmit');
  assert.deepEqual(await states('claude'), ['working']);
  assert.deepEqual(await states('claude', { pid: 11 }), []);
  const without = (pid) => {
    const table = claudeTree();
    table.delete(pid);
    return table;
  };
  const reused = claudeTree();
  reused.get(30).start = '1';
  assert.deepEqual(await states('claude', { table: without(30) }), []);
  assert.deepEqual(await states('claude', { table: reused }), []);
  await send('claude', 'Stop');
  // An unread reply outlives the agent, but not the app.
  assert.deepEqual(await states('claude', { table: without(30) }), ['done']);
  assert.deepEqual(await states('claude', { table: without(10) }), []);
  allow('claude', uuid(8));
  assert.deepEqual(await states('claude'), []);
});

test('a chat that moved to a new session shows the newest status only', async () => {
  allow('claude');
  await send('claude', 'Stop');
  fs.utimesSync(path.join(directory(), files()[0]), 1, 1);
  await send('claude', 'UserPromptSubmit', { session_id: uuid(2) });
  assert.equal(files().length, 2);
  assert.deepEqual(await states('claude'), ['working']);
});

test('damaged records are ignored, then replaced by the next event', async () => {
  allow('claude');
  await send('claude', 'UserPromptSubmit');
  const file = path.join(directory(), files()[0]);
  fs.writeFileSync(file, '{"provider":');
  assert.deepEqual(await states('claude'), []);
  await send('claude', 'UserPromptSubmit');
  assert.deepEqual(await states('claude'), ['working']);
  fs.renameSync(file, path.join(directory(), `claude-${uuid(3)}.json`));
  assert.deepEqual(await states('claude'), []);
});

test('old records are pruned, and turning status off forgets one app', async () => {
  allow('claude');
  allow('codex');
  await send('claude', 'Stop');
  await send('codex', 'Stop');
  const old = path.join(directory(), `claude-${uuid(1)}.json`);
  fs.utimesSync(old, 1, 1);
  await send('claude', 'SessionStart', { session_id: uuid(2) });
  assert.equal(fs.existsSync(old), false);
  await send('claude', 'Stop');
  clearDesktopStatus('claude', state);
  assert.deepEqual(files(), [`codex-${uuid(1)}.json`]);
  clearDesktopStatus('codex', path.join(state, 'none'));
});

test('an app counts as heard only after a hook under the current consent', async () => {
  const heard = (provider) => new HookStatus(state).heard(provider);
  allow('claude');
  allow('codex');
  assert.equal(heard('claude'), false);
  await send('claude', 'Stop');
  assert.equal(heard('claude'), true);
  assert.equal(heard('codex'), false);
  allow('claude', uuid(8));
  assert.equal(heard('claude'), false, 'from an earlier consent');
  allow('claude');
  fs.rmSync(path.join(state, 'claude-setup.json'));
  assert.equal(heard('claude'), false, 'Show status is off');
});

test('hook input goes on to Rex unless a desktop app sent it', async () => {
  async function* input(text) {
    yield Buffer.from(text.slice(0, 5));
    yield Buffer.from(text.slice(5));
  }
  const run = async (text, record) => {
    const seen = [];
    await runDesktopHook(
      'claude',
      input(text),
      ['Stop'],
      async (chunks) => {
        for await (const chunk of chunks) seen.push(String(chunk));
      },
      record,
    );
    return seen;
  };
  const stop = '{"hook_event_name":"Stop"}';
  const no = async () => false;
  assert.deepEqual(await run(stop, no), [stop]);
  assert.deepEqual(await run(stop, async () => true), []);
  // An event only registered for desktop status means nothing to Rex.
  assert.deepEqual(await run('{"hook_event_name":"Interrupt"}', no), []);
  assert.deepEqual(await run('not json', no), ['not json']);
  const failed = async () => {
    throw Error('Processes unavailable');
  };
  assert.deepEqual(await run(stop, failed), [stop]);
});

test(
  'two hooks at once take turns, and a crashed one never blocks the next',
  { skip: process.platform !== 'darwin' && 'needs macOS file locks' },
  async (t) => {
    const lock = path.join(state, 'lock');
    const child = spawn(process.execPath, [
      '-e',
      `require('fs').openSync(${JSON.stringify(lock)}, ${
        fs.constants.O_RDWR | fs.constants.O_CREAT | 0x20
      }, 0o600); console.log('held'); setInterval(() => {}, 1000)`,
    ]);
    t.after(() => child.kill('SIGKILL'));
    await new Promise((resolve) => child.stdout.once('data', resolve));
    assert.throws(() => withFileLock(lock, () => 'ran'), { code: 'EAGAIN' });
    child.kill('SIGKILL');
    await new Promise((resolve) => child.once('exit', resolve));
    assert.equal(
      withFileLock(lock, () => 'ran'),
      'ran',
    );
  },
);

test('a Claude turn that DeckShep ended is stored as over', async () => {
  allow('claude');
  await send('claude', 'UserPromptSubmit');
  await send('claude', 'PreToolUse', { tool_name: 'Bash', tool_use_id: 'a' });
  settleDesktopTurn('claude', uuid(1), state);
  assert.deepEqual(await states('claude'), ['ready']);
  // The refused tool's late result does not reopen it. A new prompt does.
  await send('claude', 'PostToolUse', { tool_name: 'Bash', tool_use_id: 'a' });
  assert.deepEqual(await states('claude'), ['ready']);
  await send('claude', 'UserPromptSubmit');
  assert.deepEqual(await states('claude'), ['working']);
  await send('claude', 'PermissionRequest', { tool_name: 'Bash' });
  settleDesktopTurn('claude', uuid(1), state);
  assert.deepEqual(await states('claude'), ['ready']);
  await send('claude', 'UserPromptSubmit');
  await send('claude', 'Stop');
  settleDesktopTurn('claude', uuid(1), state);
  assert.deepEqual(await states('claude'), ['done'], 'it finished by itself');
  settleDesktopTurn('claude', uuid(2), state);
  assert.equal(files().length, 1, 'another chat gets no record');
  fs.rmSync(path.join(state, 'claude-setup.json'));
  settleDesktopTurn('claude', uuid(1), state);
});

test('a finished reply tells when it arrived, and nothing else does', async () => {
  allow('claude');
  await send('claude', 'UserPromptSubmit');
  assert.equal((await read('claude'))[0].doneAt, undefined);
  await send('claude', 'Stop');
  fs.utimesSync(path.join(directory(), files()[0]), 1e9, 1e9);
  assert.equal((await read('claude'))[0].doneAt, 1e12);
});

test('a status tells when its app was started', async () => {
  allow('codex');
  await send('codex', 'UserPromptSubmit');
  const { desktop } = JSON.parse(
    fs.readFileSync(path.join(directory(), files()[0]), 'utf8'),
  );
  const [{ appStartedAt }] = await read('codex');
  assert.ok(appStartedAt > 0);
  assert.equal(appStartedAt, desktop.start * 1000);
});
