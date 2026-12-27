const { test } = require('node:test');
const assert = require('node:assert/strict');
const { GuardPipeline } = require('../../src/guards/pipeline');
const {
  OmarchyClaudeAnswerPermits,
} = require('../../src/omarchy/claude-answer-candidate');
const {
  deliverOmarchyClaudeAnswer,
} = require('../../src/omarchy/app-delivery-candidate');

function fixture() {
  const target = {
    session: '11111111-1111-4111-8111-111111111111',
    block: '/fixture/project',
    window: 'foot-window-1',
    pid: 100,
    app: 'claude-code',
    name: 'Claude Code',
    state: 'blocked',
    kind: 'permission',
  };
  let captured = Object.freeze({
    id: '33333333-3333-4333-8333-333333333333',
    session: target.session,
    tool: 'a'.repeat(64),
    pid: target.pid,
    start: '1000',
    footPid: 200,
    footStart: '900',
    instance: 'fixture-instance',
    revision: 12,
    window: 'foot-window-1',
  });
  let visible = true;
  const current = {
    visible,
    scope: 'omarchy',
    appearance: 3,
    visibility: 4,
    generation: 5,
    backendKey: 'omarchy-fixture',
    page: 0,
    stamp: 'request-stamp',
  };
  const context = {
    scope: 'omarchy',
    appearance: 3,
    visibility: 4,
    generation: 5,
    backendKey: 'omarchy-fixture',
    action: 'approve',
    verificationKey: captured.id,
    page: 0,
    stamp: 'request-stamp',
    target,
    armedAt: 100,
    pressedAt: 101,
    setupBusy: false,
    verifyChat: true,
  };
  const guards = new GuardPipeline(
    () => current,
    () => 101,
  );
  const permits = new OmarchyClaudeAnswerPermits();
  const authorized = permits.capture(
    {
      uid: process.getuid(),
      pid: 301,
      parentPid: target.pid,
      parentStart: '1000',
      terminalSession: 42,
    },
    {
      raw: Buffer.from(
        JSON.stringify({
          session_id: target.session,
          hook_event_name: 'PermissionRequest',
          tool_name: 'Bash',
          tool_use_id: 'opaque-tool-id',
          tool_input: { command: 'fixture' },
        }),
      ),
    },
    {
      provider: 'claude',
      epoch: '22222222-2222-4222-8222-222222222222',
      session: target.session,
      pid: target.pid,
      start: '1000',
      request: captured.id,
      requestTool: require('node:crypto')
        .createHash('sha256')
        .update('opaque-tool-id')
        .digest('hex'),
      kind: 'permission',
    },
    {
      session: target.session,
      pid: target.pid,
      cwd: target.block,
      state: 'waiting',
    },
    {
      instance: captured.instance,
      revision: captured.revision,
      active: captured.window,
      windows: [
        {
          stableId: captured.window,
          address: '0x1',
          pid: captured.footPid,
          xdgTag: 'deckshep-00000000000000000000000000000001',
          mapped: true,
          hidden: false,
        },
      ],
      agents: [
        {
          provider: 'claude',
          pid: captured.pid,
          start: captured.start,
          session: 42,
          key: `claude/${captured.pid}/${captured.start}`,
          cwd: target.block,
          terminal: {
            pid: captured.footPid,
            start: captured.footStart,
            type: 'foot',
            tag: 'deckshep-00000000000000000000000000000001',
            masters: 2,
            single: false,
          },
        },
      ],
    },
    process.getuid(),
  );
  captured = authorized;
  const recheck = async () => authorized;
  const dispatch = (overrides = {}) =>
    deliverOmarchyClaudeAnswer({
      guards,
      context,
      target,
      generation: 5,
      permits,
      captured,
      recheck,
      send: async () => 'printed',
      ...overrides,
    });
  return { captured, context, current, dispatch, guards, permits, target };
}

test('candidate answer uses app deliver and consumes the guarded permit once before hook output', async () => {
  const x = fixture();
  let sends = 0;
  let answer;
  assert.equal(
    await x.dispatch({
      send: async (value) => ((sends++, (answer = value)), 'printed'),
    }),
    'printed',
  );
  assert.equal(sends, 1);
  assert.deepEqual(answer, {
    hookSpecificOutput: {
      hookEventName: 'PermissionRequest',
      decision: { behavior: 'allow' },
    },
  });
  await assert.rejects(x.dispatch(), /Request changed/);
});

test('candidate answer derives deny and interrupt only from the captured control', async () => {
  for (const [action, decision] of [
    ['deny', { behavior: 'deny' }],
    ['denyAndStop', { behavior: 'deny', interrupt: true }],
  ]) {
    const x = fixture();
    x.context.action = action;
    let answer;
    await x.dispatch({ send: async (value) => ((answer = value), 'printed') });
    assert.deepEqual(answer.hookSpecificOutput.decision, decision);
  }
});

test('candidate answer rechecks the request immediately before guarded delivery', async () => {
  const x = fixture();
  let checks = 0;
  let sends = 0;
  await assert.rejects(
    x.dispatch({
      recheck: async () => (++checks === 1 ? x.captured : undefined),
      send: async () => (sends++, 'printed'),
    }),
    /Request changed/,
  );
  assert.equal(checks, 2);
  assert.equal(sends, 0);
  await assert.rejects(x.dispatch(), /Request changed/);
});

test('candidate answer burns its permit when visibility changes during the one send', async () => {
  const x = fixture();
  let sends = 0;
  await assert.rejects(
    x.dispatch({
      send: async () => {
        sends++;
        x.current.visible = false;
        throw Error('uncertain write');
      },
    }),
    /uncertain write/,
  );
  assert.equal(sends, 1);
  await assert.rejects(x.dispatch(), /Profile changed/);
});

test('candidate answer refuses wrong action, context, and target before minting a permit', async () => {
  for (const changes of [
    { context: { action: 'focus' } },
    { context: { scope: 'mac' } },
    { context: { verificationKey: 'old-request' } },
    {
      target: {
        session: 'other',
        block: 'b',
        pid: 101,
        app: 'claude-code',
        name: 'Claude',
      },
    },
  ]) {
    const x = fixture();
    await assert.rejects(
      x.dispatch({
        ...changes,
        context: { ...x.context, ...(changes.context ?? {}) },
        target: changes.target ?? x.target,
      }),
      /Request changed/,
    );
  }
});
