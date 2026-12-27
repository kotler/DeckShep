const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const {
  bindClaudeRequest,
  OmarchyClaudeAnswerPermits,
  sameBoundRequest,
} = require('../../src/omarchy/claude-answer-candidate');

const requestTool = (id) => createHash('sha256').update(id).digest('hex');

function fixture() {
  const session = '11111111-1111-4111-8111-111111111111';
  const tag = 'deckshep-00000000000000000000000000000001';
  const peer = {
    uid: process.getuid(),
    pid: 301,
    parentPid: 100,
    parentStart: '1000',
    terminalSession: 42,
  };
  const hook = (values = {}) => ({
    raw: Buffer.from(
      JSON.stringify({
        session_id: values.session ?? session,
        hook_event_name: values.name ?? 'PermissionRequest',
        tool_name: values.toolName ?? 'Bash',
        tool_use_id: values.toolUseId ?? 'tool-opaque-1',
        tool_input: values.toolInput ?? { command: 'fixture command' },
      }),
    ),
  });
  const hookEvent = hook();
  const record = {
    provider: 'claude',
    epoch: '22222222-2222-4222-8222-222222222222',
    session,
    pid: 100,
    start: '1000',
    request: '33333333-3333-4333-8333-333333333333',
    requestTool: requestTool('tool-opaque-1'),
    kind: 'permission',
  };
  const status = {
    session,
    pid: 100,
    cwd: '/fixture/project',
    state: 'waiting',
  };
  const agent = {
    provider: 'claude',
    pid: 100,
    start: '1000',
    session: 42,
    key: 'claude/100/1000',
    cwd: '/fixture/project',
    terminal: {
      pid: 200,
      start: '900',
      type: 'foot',
      tag,
      masters: 2,
      single: false,
    },
  };
  const foreground = {
    instance: 'fixture-instance',
    revision: 12,
    active: 'foot-window-1',
    windows: [
      {
        stableId: 'foot-window-1',
        address: '0x1',
        pid: 200,
        xdgTag: tag,
        mapped: true,
        hidden: false,
      },
    ],
    agents: [agent],
  };
  const bind = (changes = {}) =>
    bindClaudeRequest(
      changes.peer ?? peer,
      changes.hook ?? hookEvent,
      changes.record ?? record,
      changes.status ?? status,
      changes.foreground ?? foreground,
      process.getuid(),
    );
  return {
    agent,
    bind,
    foreground,
    hook,
    hookEvent,
    peer,
    record,
    session,
    status,
  };
}

test('candidate binds one waiting permission to the exact Claude call and focused Foot window', () => {
  const x = fixture();
  const bound = x.bind();
  assert.deepEqual(
    {
      id: bound.id,
      session: bound.session,
      pid: bound.pid,
      start: bound.start,
      footPid: bound.footPid,
      footStart: bound.footStart,
      instance: bound.instance,
      revision: bound.revision,
      window: bound.window,
    },
    {
      id: x.record.request,
      session: x.session,
      pid: 100,
      start: '1000',
      footPid: 200,
      footStart: '900',
      instance: 'fixture-instance',
      revision: 12,
      window: 'foot-window-1',
    },
  );
});

test('candidate refuses stale, answered, changed-session, or mismatched tool requests', () => {
  const x = fixture();
  assert.equal(
    x.bind({ hook: x.hook({ toolUseId: 'tool-other' }) }),
    undefined,
  );
  assert.equal(x.bind({ hook: x.hook({ session: 'other' }) }), undefined);
  assert.equal(x.bind({ hook: x.hook({ name: 'PreToolUse' }) }), undefined);
  assert.equal(
    x.bind({ hook: x.hook({ toolName: 'ExitPlanMode' }) }),
    undefined,
  );
  assert.equal(
    x.bind({
      hook: x.hook({
        toolName: 'AskUserQuestion',
        toolInput: {
          questions: [
            {
              question: 'Synthetic question?',
              options: [{ label: 'One' }, { label: 'Two' }],
            },
          ],
        },
      }),
      record: { ...x.record, kind: 'question' },
    }),
    undefined,
  );
  assert.equal(x.bind({ record: { ...x.record, request: null } }), undefined);
  assert.equal(
    x.bind({ record: { ...x.record, requestTool: undefined } }),
    undefined,
  );
  assert.equal(x.bind({ status: { ...x.status, state: 'idle' } }), undefined);
  assert.equal(
    x.bind({ peer: { ...x.peer, parentStart: 'old-process' } }),
    undefined,
  );
  assert.equal(x.bind({ peer: { ...x.peer, terminalSession: 43 } }), undefined);
});

test('candidate refuses ambiguous Claude or Foot identity and non-Foot terminals', () => {
  const x = fixture();
  assert.equal(
    x.bind({
      foreground: { ...x.foreground, agents: [x.agent, { ...x.agent }] },
    }),
    undefined,
  );
  assert.equal(
    x.bind({
      foreground: {
        ...x.foreground,
        windows: [...x.foreground.windows, { ...x.foreground.windows[0] }],
      },
    }),
    undefined,
  );
  assert.equal(
    x.bind({
      foreground: {
        ...x.foreground,
        agents: [
          { ...x.agent, terminal: { ...x.agent.terminal, type: 'kitty' } },
        ],
      },
    }),
    undefined,
  );
});

test('candidate requires the exact visible focused Foot window', () => {
  const x = fixture();
  assert.equal(
    x.bind({ foreground: { ...x.foreground, active: 'other-window' } }),
    undefined,
  );
  assert.equal(
    x.bind({
      foreground: {
        ...x.foreground,
        windows: [{ ...x.foreground.windows[0], hidden: true }],
      },
    }),
    undefined,
  );
  assert.equal(
    x.bind({
      foreground: {
        ...x.foreground,
        windows: [{ ...x.foreground.windows[0], mapped: false }],
      },
    }),
    undefined,
  );
});

test('press-time candidate becomes stale after focus, revision, or request changes', () => {
  const x = fixture();
  const captured = x.bind();
  assert.equal(sameBoundRequest(captured, x.bind()), true);
  assert.equal(
    sameBoundRequest(
      captured,
      x.bind({ foreground: { ...x.foreground, revision: 13 } }),
    ),
    false,
  );
  assert.equal(
    sameBoundRequest(
      captured,
      x.bind({ foreground: { ...x.foreground, active: 'other-window' } }),
    ),
    false,
  );
  assert.equal(
    sameBoundRequest(
      captured,
      x.bind({
        record: {
          ...x.record,
          request: '44444444-4444-4444-8444-444444444444',
        },
      }),
    ),
    false,
  );
});

test('candidate consumes its single-use permit before delivery and never retries', async () => {
  const x = fixture();
  const permits = new OmarchyClaudeAnswerPermits();
  const captured = permits.capture(
    x.peer,
    x.hookEvent,
    x.record,
    x.status,
    x.foreground,
    process.getuid(),
  );
  let calls = 0;
  const dispatch = () =>
    permits.deliverOnce(captured, x.bind(), async () => {
      calls++;
      throw Error('uncertain');
    });
  await assert.rejects(dispatch, /uncertain/);
  await assert.rejects(dispatch, /Request changed/);
  assert.equal(calls, 1);
});
