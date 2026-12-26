'use strict';
// The Rex profile answers a waiting Claude through its hook (ADR 0012). The real
// bridge, guards and requests run here. Rex, Claude and the socket are made up.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { harness } = require('../helpers/plugin-harness');
const { Bridge } = require('../../src/app/session');
const { GuardPipeline } = require('../../src/guards/pipeline');
const { MacControls } = require('../../src/mac/controls');
const { TerminalRequests } = require('../../src/mac/terminal-requests');

const ASKED = 1_000_000;
const session = '00000001-0000-4000-8000-000000000000';
const flush = async () => {
  for (let n = 0; n < 60; n++) await new Promise(setImmediate);
};
const bash = (command = 'touch made-1') => ({
  tool_name: 'Bash',
  tool_input: { command, description: 'Create a file' },
});
const choice = (fields) => ({
  tool_name: 'AskUserQuestion',
  tool_input: {
    questions: [
      {
        question: 'Which colour?',
        header: 'Colour',
        multiSelect: false,
        options: ['Red', 'Blue', 'Green'].map((label) => ({ label })),
        ...fields,
      },
    ],
  },
});

/** A deck with the Rex profile, and one Claude in the visible pane. */
async function deck({ config, codex, metadata } = {}) {
  const f = {
    hooks: true,
    said: [],
    commands: [],
    reads: [],
    enriched: 0,
    shown: 'a',
    client: 'local',
    size: { rows: 60, columns: 120 },
    since: ASKED - 50,
    start: 'start',
    pane: {
      pid: 101,
      name: codex ? 'codex' : 'claude',
      state: 'blocked',
      kind: 'permission',
      at: '2026-12-26T12:00:00Z',
    },
    config: { allowClipboardFocus: true, claude: { enabled: true }, ...config },
  };
  f.route = new TerminalRequests(
    () => f.hooks,
    () => f.controls.follow(),
  );
  f.controls = new MacControls({
    enabled: () => f.desktop ?? false,
    since: () => undefined,
    message: () => '',
    settle() {},
    terminal: f.route,
    open: async (ports) => {
      f.ports = ports;
      return { close: async () => void (f.ports = undefined) };
    },
  });
  f.requests = f.route.profile();
  const process_ = () => ({
    foreground: {
      pid: f.pane.pid,
      name: f.pane.name,
      user_id: process.getuid(),
      path: '/bin/' + f.pane.name,
      cwd: f.pane.cwd ?? '/sample',
    },
  });
  const run = async (args) => {
    const [command] = args;
    if (['send', 'send-key', 'focus', '-C', 'zoom'].includes(command)) {
      f.commands.push(args.slice(5).join(' ') || command);
      return;
    }
    f.reads.push(args);
    await f.onRead?.(args);
    if (command === 'client')
      return {
        clients: [
          {
            client_id: f.client,
            session_ids: ['s/1'],
            connection_state: 'connected',
            info: { kind: 'app', platform: 'macos', name: 'Rex' },
          },
        ],
      };
    if (command === 'ls') return { sessions: [{ session_id: 's/1' }] };
    if (command === 'session')
      return {
        active_window_id: 'w',
        windows: [
          {
            window_id: 'w',
            focused_block_id: f.shown,
            layers: [
              {
                blocks: ['a', 'shell'].map((block_id) => ({
                  creator_name: 'com.superlogical.terminal',
                  block_id,
                })),
              },
            ],
          },
        ],
      };
    if (args[5] === 'shell')
      return { foreground: { pid: 7, name: 'zsh', cwd: '/' } };
    const { pid, name, state, kind, at } = f.pane;
    switch (args[6]) {
      case 'process':
        return process_();
      case 'title':
        return { title: 'North' };
      case 'size':
        return f.size;
      case 'program_status':
        return {
          records: state
            ? [
                {
                  owner: { pid, name },
                  app: name === 'claude' ? 'claude-code' : 'codex',
                  updated_at: f.at ?? at,
                  state,
                  kind,
                },
              ]
            : [],
        };
    }
    throw Error('Unexpected command');
  };
  const preview = [];
  const h = harness({
    clock: () => f.now,
    fs: {
      readFileSync: (file) =>
        JSON.stringify({
          ...JSON.parse(fs.readFileSync(file, 'utf8')),
          statusMaxAgeMs: 1e15,
          ...f.config,
        }),
    },
    backendFactory: (config) => {
      const bridge = new Bridge(
        config,
        run,
        () => assert.fail('An answer brings nothing forward'),
        async () => f.shown,
      );
      bridge.inspectClaudeWait = async ({ pid }) => {
        if (!f.since) throw Error('Check Claude CLI');
        return { pid, start: f.start, session, since: f.since };
      };
      bridge.claude.enrich = async (a) => {
        f.enriched++;
        return { ...a, ...metadata?.(a) };
      };
      bridge.readKeyboardText = async () => {
        f.screens = (f.screens ?? 0) + 1;
        throw Error('No screen here');
      };
      f.bridge = bridge;
      return bridge;
    },
    mac: {
      claudeRequests: { rex: f.requests },
      controls: {
        claude: {
          enabled: () => f.hooks,
          preview: (on) => {
            preview.push(on);
            return { before: '{}', after: '{"hooks":1}' };
          },
          apply: () => void (f.hooks = preview.pop()),
        },
      },
    },
  });
  Object.assign(f, { h, now: 10_000 });
  f.ask = (event = bash(), { at = ASKED, pid = f.pane.pid, helper } = {}) => {
    const sent = {
      provider: 'claude',
      name: 'PermissionRequest',
      session,
      terminal: { at, helper: !!helper },
      raw: Buffer.from(JSON.stringify(event)),
    };
    if (!f.ports?.wants(sent)) return undefined;
    const ended = new AbortController();
    const held = { passed: false, end: () => ended.abort() };
    f.ports.request({
      ...sent,
      sender: { worker: { pid, start: 'start' } },
      ended: ended.signal,
      answer: async (output) => {
        if (ended.signal.aborted) return 'ended';
        ended.abort();
        if (!output) {
          held.passed = true;
          return 'passed';
        }
        const { behavior, interrupt, updatedInput } =
          output.hookSpecificOutput.decision;
        f.said.push(
          updatedInput
            ? Object.values(updatedInput.answers).join()
            : behavior + (interrupt ? ' and stop' : ''),
        );
        return f.printed ?? 'printed';
      },
    });
    return held;
  };
  f.look = async () => {
    await h.api.refresh();
    await flush();
  };
  f.text = (column, row = 2) =>
    [...h.image(row, column).matchAll(/<text[^>]*>([^<]*)</g)]
      .map((m) => m[1])
      .filter(Boolean)
      .join(' ');
  f.row = () => {
    h.api.render();
    return [0, 1, 2, 3, 4].map((column) => f.text(column));
  };
  f.tick = (ms = 400) => (f.now += ms);
  f.press = async (column, display) => {
    await h.press(2, column, display);
    await flush();
  };
  await f.look();
  return f;
}
/** The same, with a request that has been on the keys for a moment. */
async function asked(event, options) {
  const f = await deck(options);
  f.held = f.ask(event);
  await f.look();
  f.row();
  f.tick();
  return f;
}
const blank = ['', '', '', '', ''];
const inRex = ['Answer in Rex', '', '', '', ''];
const approval = ['Approve', 'Deny', '', '', 'Deny and stop'];

test('a waiting Claude gets the answer keys of the Mac profile, and one press answers once', async (t) => {
  const consume = GuardPipeline.prototype.consume;
  const grants = [];
  t.mock.method(GuardPipeline.prototype, 'consume', function (...args) {
    consume.apply(this, args);
    grants.push({ input: args[3], again: () => consume.apply(this, args) });
  });
  for (const [event, kind, row, column, answer, action] of [
    [bash(), 'permission', approval, 0, 'allow', 'approve'],
    [bash(), 'permission', approval, 1, 'deny', 'deny'],
    [bash(), 'permission', approval, 4, 'deny and stop', 'denyAndStop'],
    [
      choice(),
      'question',
      ['Option 1', 'Option 2', 'Option 3', '', ''],
      1,
      'Blue',
      'option2',
    ],
  ]) {
    const f = await deck();
    f.pane.kind = kind;
    // Without a request that the hook brought, the row says where to answer.
    await f.look();
    assert.deepEqual(f.row(), inRex);
    await f.press(0);
    f.ask(event);
    await f.look();
    assert.deepEqual(f.row(), row);
    f.tick();
    grants.length = 0;
    await f.press(column);
    assert.deepEqual(f.said, [answer]);
    assert.deepEqual(
      grants.map(({ input }) => input),
      [{ kind: 'providerMutation', method: action }],
    );
    assert.throws(grants[0].again, /expired/);
    // Blank for a moment, whatever comes next, so nothing takes a second press.
    f.pane.state = 'working';
    await f.look();
    f.tick(1000);
    assert.deepEqual(f.row(), blank);
    for (let c = 0; c < 5; c++) await f.press(c);
    assert.deepEqual(f.said, [answer]);
    // Claude never gets a key, and nobody read its screen for the request.
    assert.deepEqual(f.commands, []);
  }
});

test('what the hook cannot answer safely is answered in Rex', async () => {
  for (const [name, event, change] of [
    ['a file edit', { tool_name: 'Edit', tool_input: { file_path: 'a' } }],
    ['an MCP tool', { tool_name: 'mcp__x__y', tool_input: {} }],
    ['a plan', { tool_name: 'ExitPlanMode', tool_input: { plan: 'A' } }],
    ['several answers', choice({ multiSelect: true })],
    ['more than fits', bash('touch a\n'.repeat(60))],
    ['a small pane', bash(), (f) => (f.size = { rows: 12, columns: 120 })],
    ['another wait', bash(), (f) => (f.since = ASKED - 5000)],
    ['no record', bash(), (f) => (f.since = undefined)],
    ['another process', bash(), (f) => (f.start = 'later')],
  ]) {
    const f = await deck();
    change?.(f);
    f.ask(event);
    await f.look();
    assert.deepEqual(f.row(), inRex, name);
    f.tick();
    for (let c = 0; c < 5; c++) await f.press(c);
    assert.deepEqual([f.said, f.commands], [[], []], name);
  }
});

test('a press is refused when anything about the request or the pane has changed', async () => {
  for (const [name, change] of [
    ['answered in Rex', (f) => (f.pane.state = 'working')],
    ['Claude waits anew', (f) => (f.since = ASKED + 9000)],
    ['the hook has gone', (f) => f.held.end()],
    ['another request', (f) => f.ask(bash('rm b'), { at: ASKED + 20 })],
    ['a helper asked', (f) => f.ask(bash(), { helper: true, at: ASKED + 20 })],
    ['another process', (f) => (f.pane.pid = 102)],
    ['another folder', (f) => (f.pane.cwd = '/other')],
    ['a question now', (f) => (f.pane.kind = 'question')],
    ['another pane', (f) => (f.shown = 'shell')],
    ['another client', (f) => (f.client = 'other')],
    ['a smaller pane', (f) => (f.size = { rows: 12, columns: 120 })],
    ['hooks off', (f) => (f.hooks = false)],
  ])
    for (const late of [false, true]) {
      const f = await asked();
      assert.deepEqual(f.row(), approval);
      const { presented } = f.h.api.keys.get('2,0');
      if (late) {
        // After the press began, as the second look at the client starts.
        let clients = 0;
        f.onRead = ([command]) => {
          if (command === 'client' && ++clients === 1) change(f);
        };
      } else change(f);
      await f.press(0, presented);
      f.onRead = undefined;
      assert.deepEqual(f.said, [], name + (late ? ' during the press' : ''));
      assert.deepEqual(f.commands, []);
      assert.ok(f.h.socket.frames.some(({ event }) => event === 'showAlert'));
    }
});

test('a press is refused early, late, twice and for the request before', async () => {
  const f = await deck();
  f.ask();
  await f.look();
  assert.deepEqual(f.row(), approval);
  // The keys came after Rex had said that Claude waits, so they are armed anew.
  await f.press(0);
  assert.deepEqual(f.said, []);
  f.tick();
  const { presented } = f.h.api.keys.get('2,0');
  await f.press(0, { ...presented, pressedAt: f.now - 2001 });
  assert.deepEqual(f.said, []);
  // Stream Deck's presses wait for each other, so the second one is late.
  await f.press(0, presented);
  await f.press(0, presented);
  assert.deepEqual(f.said, ['allow']);
  // The next request has the same words and other keys.
  f.tick(1600);
  f.since = ASKED + 60_000;
  f.ask(bash(), { at: ASKED + 60_050 });
  await f.look();
  assert.deepEqual(f.row(), approval);
  f.tick();
  await f.press(0, presented);
  assert.deepEqual(f.said, ['allow']);
  await f.press(1);
  assert.deepEqual(f.said, ['allow', 'deny']);
});

test('an answer that may have arrived is never sent again', async () => {
  const f = await asked();
  f.printed = 'unknown';
  await f.press(0);
  assert.deepEqual(f.said, ['allow']);
  assert.deepEqual(f.row(), blank);
  const { feedback } = f.h.api.keys.get('2,0');
  assert.equal(feedback.message, 'Check Rex');
  assert.ok(f.h.socket.frames.some(({ event }) => event === 'showAlert'));
});

test('a saved key keeps no way into a Claude menu, and Codex keeps its own keys', async () => {
  const f = await asked();
  const key = f.h.api.keys.get('1,3');
  for (const action of ['approvalConfirm', 'answer', 'up', 'claudeToggle']) {
    key.settings = { action };
    assert.equal(f.h.action(1, 3), 'none', action);
  }
  // The moment after an answer covers a key in any place.
  key.settings = { action: 'interrupt' };
  assert.equal(f.h.action(1, 3), 'interrupt');
  await f.press(1);
  assert.equal(f.h.action(1, 3), 'none');
  f.tick(1600);
  assert.equal(f.h.action(1, 3), 'interrupt');
  const codex = await deck({ codex: true });
  assert.equal(codex.h.action(2, 2), 'approvalConfirm');
  assert.deepEqual(codex.row().slice(0, 4), [
    'Up choice',
    'Down choice',
    'Confirm highlighted',
    'Esc choice',
  ]);
});

test('the row says what is still missing, and holds nothing without consent', async () => {
  for (const [config, reason] of [
    [{ claude: { enabled: false } }, 'Check Rex Enable Claude'],
    [{ allowClipboardFocus: false }, undefined],
  ]) {
    const f = await deck({ config });
    assert.equal(f.requests.enabled, false);
    assert.equal(f.ports, undefined, 'nothing listens');
    if (reason) assert.equal(f.row()[0], reason);
  }
  const f = await deck();
  f.hooks = false;
  await f.look();
  assert.equal(f.row()[0], 'Check Rex Set up answers');
  assert.equal(f.ports, undefined);
  // The settings turn the hook on, after the exact change was shown.
  const send = (kind) =>
    f.h.api.inspectorRequest({ context: '2,0', payload: { kind } });
  const last = () => f.h.socket.frames.at(-1).payload;
  await send('desktopAnswersPreview');
  assert.equal(last().claudeAnswers, false);
  assert.equal(f.h.socket.frames.at(-2).payload.after, '{"hooks":1}');
  await send('desktopAnswersApply');
  assert.equal(last().claudeAnswers, true);
  assert.match(last().message, /are on/);
  await f.look();
  assert.ok(f.ports);
  f.ask();
  await f.look();
  assert.deepEqual(f.row(), approval);
  await send('desktopAnswersApply');
  assert.match(last().message, /preview again|are off/);
});

test('withdrawn consent lets Claude go at once, also on a hidden deck', async () => {
  for (const hidden of [false, true]) {
    const f = await asked();
    if (hidden) for (const key of [...f.h.api.keys.keys()]) f.h.api.detach(key);
    assert.equal(f.held.passed, false);
    f.config.claude = { enabled: false };
    f.h.api.applySettings();
    assert.equal(f.held.passed, true);
    await flush();
    assert.equal(f.ports, undefined);
    assert.equal(f.ask(), undefined);
  }
});

test('its metadata hooks cannot hide or invent a request', async () => {
  const hooked = (record) => () => ({
    nativeVerified: true,
    nativeIdentity: 'native',
    claudeControlsEnabled: true,
    chatId: 'chat',
    statusAt: 'hook',
    ...record,
  });
  // The record is late, but Rex says that Claude waits.
  const late = await asked(bash(), {
    metadata: hooked({ state: 'working', runId: 'turn' }),
  });
  assert.deepEqual(late.row(), approval);
  await late.press(0);
  assert.deepEqual(late.said, ['allow']);
  // Only Claude's own form shows, which no hook brings.
  const form = await asked(bash(), {
    metadata: hooked({ state: 'blocked', kind: 'form' }),
  });
  assert.deepEqual(form.row(), inRex);
  // An older Claude does not tell Rex that it waits.
  const old = await deck({
    metadata: hooked({ state: 'blocked', kind: 'question' }),
  });
  old.pane.state = undefined;
  await old.look();
  assert.deepEqual(old.row(), inRex);
});

test('consent withdrawn in the key settings stops an answer that is being checked', async () => {
  for (const payload of [
    { kind: 'preferences', preferences: { claudeEnabled: false } },
    { kind: 'desktopAnswersApply' },
  ]) {
    const f = await asked();
    const send = (body) =>
      f.h.socket.emit(
        'message',
        JSON.stringify({
          event: 'sendToPlugin',
          context: 'rex:2,0',
          payload: body,
        }),
      );
    await f.h.appear('rex');
    f.api = f.h.controller('rex');
    await f.api.refresh();
    await flush();
    f.tick();
    assert.equal(f.api.keys.get('rex:2,0').presented.action, 'approve');
    send({ kind: 'desktopAnswersPreview' });
    let clients = 0;
    f.onRead = ([command]) => {
      if (command === 'client' && ++clients === 1) send(payload);
    };
    await f.h.profilePress('rex', 2, 0);
    await flush();
    assert.equal(clients > 0, true);
    assert.deepEqual(f.said, [], payload.kind);
  }
});

test('the two profiles share the hook and keep their own consent', async () => {
  const f = await deck();
  const mac = f.route.profile();
  const heard = [];
  mac.listen((event, pid) => heard.push([event, pid]));
  mac.follow([55]);
  // Without the Mac profile's consent, its Claude goes on at once.
  assert.equal(f.ask(bash(), { pid: 55, at: ASKED - 9000 }).passed, true);
  mac.allow(true);
  const other = f.ask(bash(), { pid: 55 });
  assert.equal(other.passed, false);
  assert.deepEqual(heard, [['came', 55]]);
  // Mac's agent stays held when the Rex profile withdraws, and the reverse.
  f.requests.allow(false);
  assert.equal(other.passed, false);
  assert.equal(
    f.requests.find({ pid: 55, start: 'start', session, since: ASKED }),
    undefined,
  );
  f.requests.allow(true);
  mac.allow(false);
  assert.equal(other.passed, true);
  assert.equal(f.requests.enabled, true);
  assert.ok(f.ports);
});

test('desktop chats are not held for a deck that shows only Rex', async () => {
  const f = await deck();
  f.desktop = true;
  assert.equal(
    f.ports.wants({
      provider: 'claude',
      name: 'PermissionRequest',
      session,
      chat: 'local_a',
      raw: Buffer.from(JSON.stringify(bash())),
    }),
    false,
  );
});
