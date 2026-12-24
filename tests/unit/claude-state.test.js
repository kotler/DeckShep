'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict'),
  fs = require('node:fs'),
  os = require('node:os'),
  path = require('node:path');
const S = require('../../src/agents/claude/state');
test('Claude checks the resolved release or bundle against its CLI registration', async (t) => {
  const {
    claudeKeyboardIdentity,
  } = require('../../src/agents/claude/keyboard-identity');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-release-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const versions = 'claude/versions/';
  const version = '2.1.358';
  const suffix = '2e91923ba1d1.c83b3603';
  const bundle =
    versions +
    'bundles/' +
    version +
    '@' +
    suffix +
    '/claude.app/Contents/MacOS/claude';
  function file(relative) {
    const name = path.join(root, relative);
    fs.mkdirSync(path.dirname(name), { recursive: true });
    fs.writeFileSync(name, '');
    return name;
  }
  assert.equal(S.nativeVersion(file(versions + '2.1.319')), '2.1.319');
  for (const hash of [suffix, 'ba0af4e8fa90.fc96b9c3', '72a7498efce8.6f3f0cb4'])
    assert.equal(S.nativeVersion(file(bundle.replace(suffix, hash))), version);
  const link = path.join(root, versions, version);
  fs.symlinkSync(path.join(root, bundle), link);
  assert.equal(S.nativeVersion(link), version);
  const elsewhere = file('elsewhere/claude');
  const wrong = path.join(root, versions, '2.1.357');
  fs.symlinkSync(elsewhere, wrong);
  assert.equal(S.nativeVersion(wrong), null);
  assert.equal(
    S.nativeVersion(path.join(root, versions) + '/../../elsewhere/claude'),
    null,
  );
  for (const [i, relative] of [
    bundle.replace('claude.app', 'other.app'),
    bundle.replace('bundles', 'bundle'),
    bundle.replace('Contents', 'extra/Contents'),
    bundle.replace(version, ''),
    bundle.replace('@' + suffix, ''),
    bundle.replace(suffix, suffix.slice(1)),
    bundle.replace(suffix, suffix + '0'),
    bundle.replace(suffix, suffix.toUpperCase()),
    bundle + '/extra',
    bundle + '-other',
  ].entries())
    assert.equal(S.nativeVersion(file(i + '/' + relative)), null, relative);

  const agent = {
    app: 'claude-code',
    pid: 42,
    cwd: '/sample',
    state: 'working',
  };
  const inspect = async () => ({
    pid: 42,
    startedAt: 'start',
    executable: link,
    version: S.nativeVersion(link),
  });
  const registration = file('sessions/42.json');
  const check = (release) => {
    fs.writeFileSync(
      registration,
      JSON.stringify({
        pid: 42,
        pidDomain: 'darwin',
        kind: 'interactive',
        entrypoint: 'cli',
        version: release,
        cwd: agent.cwd,
        sessionId: 'chat-one',
        procStart: 'start',
        status: 'busy',
        statusUpdatedAt: 1,
      }),
    );
    return claudeKeyboardIdentity(agent, inspect, root);
  };
  assert.ok(await check(version));
  await assert.rejects(check('2.1.357'), /Check Claude CLI/);
});

test('claude state', async () => {
  const own = await S.processInfo(process.pid);
  assert.equal(own.pid, process.pid);
  assert(own.startedAt);
  const executableDir = fs.mkdtempSync(
      path.join(os.tmpdir(), 'switchboard-claude-image-'),
    ),
    image = path.join(executableDir, 'claude/versions/2.1.319');
  fs.mkdirSync(path.dirname(image), { recursive: true });
  fs.writeFileSync(image, 'fixture');
  try {
    const state =
      String(process.getuid()) + ' 1 Sat Nov 7 12:00:00 2026 claude\n';
    const found = await S.processInfo(42, async (file) =>
      file === '/bin/ps' ? state : 'p42\nftxt\nn' + image + '\n',
    );
    assert.equal(found.version, '2.1.319');
    assert.equal(found.executable, image);
    const spoof = await S.processInfo(42, async (file) =>
      file === '/bin/ps' ? state : 'p42\nftxt\nn/bin/sh\n',
    );
    assert.equal(
      spoof.version,
      null,
      'a Claude-looking argv0 cannot establish native executable identity',
    );
    let reads = 0;
    await assert.rejects(
      () =>
        S.processInfo(42, async (file) =>
          file === '/bin/ps'
            ? ++reads === 1
              ? state
              : state.replace('12:00:00', '12:01:00')
            : 'p42\nftxt\nn' + image + '\n',
        ),
      /replaced/,
    );
  } finally {
    fs.rmSync(executableDir, { recursive: true, force: true });
  }
  const p = {
      pid: 42,
      ppid: 1,
      startedAt: 'Fri Nov 6 12:00:00 2026',
      version: '2.1.319',
    },
    a = { pid: 42, cwd: '/project' },
    base = {
      session_id: 'chat-one',
      cwd: '/project',
      permission_mode: 'default',
    },
    event = (hook, fields = {}) => ({
      ...base,
      hook_event_name: hook,
      ...fields,
    });
  let n = 0;
  const id = () => String(++n);
  let r = S.reduce(
    null,
    event('SessionStart', {
      session_title: 'Named chat',
      model: 'secret-ignored',
      transcript_path: '/PRIVATE_TRANSCRIPT',
    }),
    p,
    1000,
    id,
  );
  assert.equal(r.state, 'idle');
  assert.equal(r.title, 'Named chat');
  assert.equal(r.model, null);
  assert.equal(S.validate(r, a, p, 1000), r);
  for (const patch of [
    { pid: 43 },
    { startedAt: 'reused PID' },
    { version: '2.1.320' },
    { cwd: '/other' },
    { ended: true },
    { updatedAt: 2002 },
    { state: 'blocked', kind: 'permission', requestId: null },
  ])
    assert.throws(() => S.validate({ ...r, ...patch }, a, p, 1000));
  assert.throws(() => S.validate(r, a, p, 86402000));
  r = S.reduce(
    r,
    {
      ...base,
      model: { id: 'claude-sonnet-4-6', display_name: 'Sonnet 4.6' },
      effort: { level: 'high' },
      session_name: 'Renamed chat',
      prompt_id: 'native-prompt-id',
      vim: { mode: 'INSERT' },
      cost: { private: 'SECRET_COST' },
      transcript_path: 'PRIVATE',
    },
    p,
    1100,
    id,
    true,
  );
  assert.equal(r.title, 'Renamed chat');
  assert.equal(r.promptId, 'native-prompt-id');
  assert.equal(r.model, 'claude-sonnet-4-6');
  assert.equal(r.effort, 'high');
  assert.equal(r.vimMode, 'INSERT');
  assert(!JSON.stringify(r).includes('PRIVATE'));
  assert(!JSON.stringify(r).includes('SECRET'));
  assert.equal(
    S.reduce(
      r,
      { ...base, session_id: 'child', model: { id: 'untrusted' } },
      p,
      1101,
      id,
      true,
    ),
    null,
  );
  assert.equal(
    S.reduce(r, { ...base, agent: { name: 'subagent' } }, p, 1102, id, true),
    null,
  );
  const rootGeneration = r.generation;
  r = S.reduce(
    r,
    event('UserPromptSubmit', {
      prompt: 'PRIVATE_PROMPT',
      transcript_path: 'PRIVATE',
    }),
    p,
    1200,
    id,
  );
  const turn = r.turnId;
  assert.equal(r.state, 'working');
  assert(!JSON.stringify(r).includes('PRIVATE'));
  assert.equal(
    S.reduce(
      r,
      event('Stop', { agent_id: 'child', last_assistant_message: 'SECRET' }),
      p,
      1201,
      id,
    ),
    null,
  );
  r = S.reduce(
    r,
    event('PreToolUse', {
      tool_name: 'AskUserQuestion',
      tool_use_id: 'tool-q',
      tool_input: { questions: ['PRIVATE QUESTION'] },
    }),
    p,
    1300,
    id,
  );
  assert.equal(r.state, 'blocked');
  assert.equal(r.kind, 'question');
  assert(!JSON.stringify(r).includes('PRIVATE'));
  const initialQuestion = r.requestId;
  r = S.reduce(
    r,
    event('PermissionRequest', {
      tool_name: 'AskUserQuestion',
      tool_input: { questions: ['PRIVATE QUESTION'] },
    }),
    p,
    1310,
    id,
  );
  assert.equal(
    r.kind,
    'question',
    'manual-mode permission hook for AskUserQuestion remains a question',
  );
  assert.equal(r.toolId, 'tool-q');
  assert.equal(
    r.requestId,
    initialQuestion,
    'an ID-less permission event preserves the same exact tool request',
  );
  const different = S.reduce(
    r,
    event('PermissionRequest', {
      tool_name: 'AskUserQuestion',
      tool_input: { questions: ['DIFFERENT PRIVATE QUESTION'] },
    }),
    p,
    1320,
    id,
  );
  assert.equal(
    different.toolId,
    null,
    'a different tool body cannot inherit the old completion ID',
  );
  assert.equal(
    S.reduce(
      different,
      event('PostToolUse', { tool_use_id: 'tool-q' }),
      p,
      1330,
      id,
    ),
    null,
  );
  const questionId = r.requestId;
  assert.equal(
    S.reduce(r, event('PostToolUse', { tool_use_id: 'other' }), p, 1350, id),
    null,
  );
  assert.equal(
    S.reduce(r, event('PreToolUse', { tool_name: 'Bash' }), p, 1350, id),
    null,
    'parallel tool cannot dismiss waiting request',
  );
  r = S.reduce(
    r,
    event('PostToolUse', {
      tool_use_id: 'tool-q',
      tool_response: 'PRIVATE ANSWERS',
    }),
    p,
    1400,
    id,
  );
  assert.equal(r.state, 'working');
  assert.equal(r.turnId, turn);
  assert.equal(r.requestId, null);
  assert.equal(r.pendingToolId, null);
  assert.equal(r.pendingToolDigest, null);
  let command = S.reduce(
    r,
    event('PreToolUse', {
      tool_name: 'Bash',
      tool_use_id: 'command-one',
      tool_input: { command: 'PRIVATE COMMAND' },
    }),
    p,
    1410,
    id,
  );
  command = S.reduce(
    command,
    event('PermissionRequest', {
      tool_name: 'Bash',
      tool_input: { command: 'PRIVATE COMMAND' },
    }),
    p,
    1420,
    id,
  );
  assert.equal(command.toolId, 'command-one');
  assert(!JSON.stringify(command).includes('PRIVATE'));
  command = S.reduce(
    command,
    event('PostToolUseFailure', { tool_use_id: 'command-one' }),
    p,
    1430,
    id,
  );
  assert.equal(command.state, 'working');
  const nextTurn = S.reduce(
    S.reduce(
      r,
      event('PreToolUse', {
        tool_name: 'Bash',
        tool_use_id: 'old',
        tool_input: { command: 'PRIVATE COMMAND' },
      }),
      p,
      1410,
      id,
    ),
    event('UserPromptSubmit'),
    p,
    1440,
    id,
  );
  assert.equal(
    S.reduce(
      nextTurn,
      event('PermissionRequest', {
        tool_name: 'Bash',
        tool_input: { command: 'PRIVATE COMMAND' },
      }),
      p,
      1450,
      id,
    ).toolId,
    null,
    'old-turn tool IDs cannot grant completion authority',
  );
  r = S.reduce(
    r,
    event('PermissionRequest', {
      tool_name: 'Bash',
      tool_use_id: 'tool-p',
      tool_input: { command: 'PRIVATE COMMAND' },
    }),
    p,
    1500,
    id,
  );
  assert.equal(r.kind, 'permission');
  assert.notEqual(r.requestId, questionId);
  assert(!JSON.stringify(r).includes('PRIVATE'));
  assert.equal(
    S.reduce(
      r,
      event('Notification', {
        notification_type: 'permission_prompt',
        message: 'text',
      }),
      p,
      1501,
      id,
    ),
    null,
  );
  r = S.reduce(
    r,
    event('Stop', { last_assistant_message: 'PRIVATE RESULT' }),
    p,
    1600,
    id,
  );
  assert.equal(r.state, 'done');
  assert.equal(r.requestId, null);
  assert.equal(
    S.reduce(r, event('PreToolUse'), p, 1500, id),
    null,
    'late earlier event refused',
  );
  r = S.reduce(r, event('SessionStart', { source: 'clear' }), p, 1700, id);
  assert.notEqual(r.generation, rootGeneration);
  assert.equal(r.state, 'idle');
  r = S.reduce(r, event('SessionEnd'), p, 1800, id);
  assert(r.ended);
  assert.throws(() => S.validate(r, a, p, 1800));
  assert.equal(S.reduce(null, event('Stop'), p, 1, id), null);
  assert.equal(
    S.reduce(null, event('SessionStart'), { ...p, version: 'future' }, 1, id),
    null,
  );
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'switchboard-claude-state-'));
  fs.chmodSync(d, 0o700);
  try {
    assert.equal(S.defaultBindings(d), true);
    fs.writeFileSync(path.join(d, 'keybindings.json'), '{}');
    assert.equal(S.defaultBindings(d), false);
    fs.unlinkSync(path.join(d, 'keybindings.json'));
    const inspect = async (pid) =>
      pid === 77 ? { pid, ppid: 42, version: null } : p;
    await S.record(event('SessionStart'), {
      dir: d,
      inspect,
      parent: 77,
      now: 2000,
    });
    assert.equal(S.readRecord(42, d).sessionId, 'chat-one');
    assert.equal(fs.statSync(path.join(d, '42.json')).mode & 0o777, 0o600);
    fs.writeFileSync(path.join(d, '42.lock'), '');
    assert.equal(
      await S.record(event('UserPromptSubmit'), {
        dir: d,
        inspect,
        parent: 77,
        now: 2100,
        lockTimeoutMs: 0,
      }),
      null,
    );
    fs.unlinkSync(path.join(d, '42.lock'));
    assert.throws(
      () => S.readRecord(42, d),
      'a skipped lifecycle report invalidates stale authority',
    );
    await S.record(event('UserPromptSubmit'), {
      dir: d,
      inspect,
      parent: 77,
      now: 2150,
    });
    assert.equal(S.readRecord(42, d).state, 'working');
    await S.invalidate({ dir: d, inspect, parent: 77 });
    assert.throws(() => S.readRecord(42, d));
    await S.record(event('PostToolUse', { tool_use_id: 'parallel' }), {
      dir: d,
      inspect,
      parent: 77,
      now: 2155,
    });
    assert.throws(
      () => S.readRecord(42, d),
      'a tool callback cannot repair a lost input epoch',
    );
    await S.record(event('SessionStart', { source: 'compact' }), {
      dir: d,
      inspect,
      parent: 77,
      now: 2156,
    });
    assert.throws(
      () => S.readRecord(42, d),
      'compaction cannot restore lost session proof',
    );
    await S.record(event('UserPromptSubmit'), {
      dir: d,
      inspect,
      parent: 77,
      now: 2160,
    });
    assert.equal(S.readRecord(42, d).state, 'working');
    await S.record(
      { ...base, session_id: 'another-root', model: { id: 'claude-test' } },
      { dir: d, inspect, parent: 77, now: 2170, statusline: true },
    );
    assert.throws(
      () => S.readRecord(42, d),
      'a different status-line session revokes stale root authority',
    );
    await S.record(
      { ...base, model: { id: 'claude-test' } },
      { dir: d, inspect, parent: 77, now: 2180, statusline: true },
    );
    assert.throws(
      () => S.readRecord(42, d),
      'metadata refresh cannot repair invalid identity',
    );
    await S.record(event('UserPromptSubmit'), {
      dir: d,
      inspect,
      parent: 77,
      now: 2190,
    });
    assert.equal(S.readRecord(42, d).state, 'working');
    await Promise.all([
      S.record(event('PreToolUse', { tool_name: 'Read' }), {
        dir: d,
        inspect,
        parent: 77,
        now: 2191,
      }),
      S.record(event('PreToolUse', { tool_name: 'Read' }), {
        dir: d,
        inspect,
        parent: 77,
        now: 2192,
      }),
    ]);
    assert.equal(
      S.readRecord(42, d).state,
      'working',
      'concurrent ordinary lifecycle writes serialize without revoking identity',
    );
    let count = 0;
    await assert.rejects(() =>
      S.record(event('UserPromptSubmit'), {
        dir: d,
        inspect: async (pid) =>
          pid === 77
            ? { pid, ppid: 42 }
            : ++count > 1
              ? { ...p, startedAt: 'replaced' }
              : p,
        parent: 77,
        now: 2200,
      }),
    );
    fs.chmodSync(path.join(d, '42.json'), 0o644);
    assert.throws(() => S.readRecord(42, d));
    fs.unlinkSync(path.join(d, '42.json'));
    fs.symlinkSync('/dev/null', path.join(d, '42.json'));
    assert.throws(() => S.readRecord(42, d));
    fs.chmodSync(d, 0o755);
    assert.throws(() => S.readRecord(42, d));
  } finally {
    fs.rmSync(d, { recursive: true, force: true });
  }
  console.log(
    'PASS Claude metadata privacy, root/subagent isolation, lifecycle/request epochs, version/cwd/PID-reuse guards, exact tool completion, private atomic records and no authority from status-line callbacks',
  );
});

test('parent lifecycle preserves working through compaction and child events and distinguishes terminal failure', () => {
  const process = { pid: 42, startedAt: 'start', version: '2.1.322' };
  const agent = { pid: 42, cwd: '/fixture' };
  let now = 1000;
  let record;
  function apply(name, fields = {}) {
    const next = S.reduce(
      record,
      {
        cwd: agent.cwd,
        session_id: 'test-parent',
        hook_event_name: name,
        ...fields,
      },
      process,
      ++now,
    );
    if (next) record = S.validate(next, agent, process, now);
    return next;
  }
  apply('UserPromptSubmit');
  const turn = record.turnId;
  apply('PostToolUseFailure', { tool_use_id: 'recoverable' });
  for (const event of [
    'PreCompact',
    'PostCompact',
    'SubagentStop',
    'TeammateIdle',
  ]) {
    apply(event);
    assert.equal(record.state, 'working');
    assert.equal(record.turnId, turn);
  }
  const generation = record.generation;
  apply('SessionStart', { source: 'compact' });
  assert.equal(record.state, 'working');
  assert.equal(record.turnId, turn);
  assert.notEqual(record.generation, generation);
  apply('StopFailure', { agent_id: 'child' });
  assert.equal(record.state, 'working');
  apply('StopFailure', { last_assistant_message: 'PRIVATE' });
  assert.equal(record.state, 'error');
  for (const event of ['PostToolUseFailure', 'PostToolUse', 'Notification']) {
    apply(event, { tool_use_id: 'late', notification_type: 'idle_prompt' });
    assert.equal(record.state, 'error');
  }
  apply('UserPromptSubmit');
  assert.notEqual(record.turnId, turn);
  apply('Stop');
  apply('Notification', { notification_type: 'idle_prompt' });
  assert.equal(record.state, 'done');
  assert(!JSON.stringify(record).includes('PRIVATE'));
});

test('external Claude requests displace a choice without retaining form, URL or answer content', () => {
  const process = { pid: 42, startedAt: 'start', version: '2.1.322' };
  let record,
    now = 100;
  function apply(name, fields = {}) {
    const next = S.reduce(
      record,
      {
        cwd: '/fixture',
        session_id: 'test-parent',
        hook_event_name: name,
        ...fields,
      },
      process,
      ++now,
    );
    if (next)
      record = S.validate(next, { pid: 42, cwd: '/fixture' }, process, now);
  }
  apply('UserPromptSubmit');
  apply('PreToolUse', {
    tool_name: 'AskUserQuestion',
    tool_use_id: 'question',
  });
  const choice = record.requestId;
  for (const [mode, kind] of [
    ['url', 'auth'],
    ['form', 'form'],
  ]) {
    apply('PreToolUse', { tool_name: 'mcp_tool', tool_use_id: 'tool' });
    const fields = {
      mode,
      mcp_server_name: 'PRIVATE_SERVER',
      elicitation_id: 'request-' + mode,
    };
    apply('Elicitation', {
      ...fields,
      message: 'PRIVATE',
      url: 'PRIVATE_URL',
      requested_schema: { title: 'PRIVATE_FORM' },
    });
    assert.equal(record.state, 'blocked');
    assert.equal(record.kind, kind);
    assert.notEqual(record.requestId, choice);
    apply('ElicitationResult', {
      ...fields,
      elicitation_id: 'old',
      action: 'accept',
    });
    apply('PostToolUse', { tool_use_id: 'question' });
    assert.equal(record.kind, kind);
    apply('ElicitationResult', {
      ...fields,
      action: 'accept',
      content: { answer: 'PRIVATE_ANSWER' },
    });
    assert.equal(record.state, 'working');
    assert(!JSON.stringify(record).includes('PRIVATE'));
  }
  apply('PreToolUse', { tool_name: 'mcp_form', tool_use_id: 'origin' });
  apply('Elicitation', { mcp_server_name: 'PRIVATE_SERVER' });
  apply('ElicitationResult', {
    mcp_server_name: 'PRIVATE_SERVER',
    action: 'accept',
  });
  apply('PostToolUse', { tool_use_id: 'other' });
  assert.equal(record.kind, 'form');
  apply('PostToolUse', { tool_use_id: 'origin' });
  assert.equal(record.state, 'working');
});
