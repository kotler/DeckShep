const { test } = require('node:test');
const assert = require('node:assert/strict');
const { harness } = require('../helpers/plugin-harness');
const { KeyboardScreen } = require('../helpers/keyboard-screen');
const { ClaudeKeyboardScreen } = require('../helpers/claude-keyboard-screen');
const { BackgroundControls } = require('../../src/agents/codex/background');
const defaults = require('../../com.kotl3r.deckshep.sdPlugin/config.json');

async function fixture(
  count = 2,
  { mixed = false, bound = false, initialReadFailures = 0 } = {},
) {
  let metadataGate;
  const h = harness({
    fs: {
      readFileSync: () =>
        JSON.stringify({
          ...defaults,
          allowClipboardFocus: true,
          claude: { ...defaults.claude, enabled: true },
        }),
    },
    metadataFactory: () => ({
      hydrate() {},
      async refresh(agents) {
        if (metadataGate) {
          metadataGate.started.resolve();
          await metadataGate.done.promise;
        }
        return agents;
      },
    }),
  });
  h.setLive(h.live.slice(0, count));
  const screens = new Map(
    h.live.map((agent, index) => [
      agent.block,
      mixed && index === 1 ? new ClaudeKeyboardScreen() : new KeyboardScreen(),
    ]),
  );
  for (const screen of screens.values())
    if (screen instanceof KeyboardScreen) {
      screen.showShortcutRow = true;
      screen.modeOnShortcutRow = true;
    }
  for (const [index, agent] of h.live.entries()) {
    if (mixed && index === 1) {
      agent.app = 'claude-code';
      agent.name = 'claude';
    }
    agent.chatId = bound ? agent.chatId : null;
    agent.rexSettings = {};
  }
  const b = h.api.bridge;
  b.inspectKeyboardProcess = async (pid) => ({
    pid,
    codex: true,
    image: 'fixture',
    startedAt: '1',
  });
  b.inspectClaudeKeyboard = async (agent) => 'fixture-process-' + agent.pid;
  b.agent = async (target) => {
    const agent = h.live.find((item) => item.block === target.block);
    return agent && { ...agent };
  };
  b.readKeyboardView = async (agent) => {
    if (initialReadFailures > 0) {
      initialReadFailures--;
      throw Error('Rex view changed');
    }
    return screens.get(agent.block).view();
  };
  b.readKeyboardText = async (agent) => screens.get(agent.block).view().text;
  const original = b.run.bind(b);
  b.run = (args, input, target) => {
    if (!['send', 'send-key'].includes(args[0]))
      return original(args, input, target);
    target ||= b.actionContext?.target || b.lastTarget;
    return b.delivery.run(
      args,
      input,
      async (beforeIO) => {
        beforeIO();
        const key = input ? input.slice(6, -6) : args.at(-1);
        screens.get(target.block).send(key);
        h.calls.push({ block: target.block, key });
      },
      target,
    );
  };
  h.api.keys.clear();
  await h.appear('rex');
  await new Promise(setImmediate);
  h.tick(500);
  return {
    h,
    b,
    screens,
    face(row, column) {
      const image = Buffer.from(
        h.api.keys.get('rex:' + row + ',' + column).lastImage.split(',')[1],
        'base64',
      ).toString();
      return Array.from(
        image.matchAll(/<text\b[^>]*>([^<]*)<\/text>/g),
        (match) => match[1],
      );
    },
    press(column) {
      return h.profilePress('rex', 2, column);
    },
    async select(block) {
      h.tick(500);
      await h.profilePress(
        'rex',
        0,
        h.live.findIndex((agent) => agent.block === block),
      );
      await new Promise(setImmediate);
      h.tick(500);
      assert.equal(b.lastTarget.block, block);
    },
    pauseMetadata() {
      metadataGate = {
        started: Promise.withResolvers(),
        done: Promise.withResolvers(),
      };
      return metadataGate;
    },
  };
}

test('a fresh Codex pane recovers a torn first read before its first Mode press', async () => {
  const f = await fixture(1, { initialReadFailures: 1 });
  // Initialization observes the pane independently of the host event queue.
  // Wait for its frame without another poll or a provider turn fixing it.
  const verified = () =>
    f.h.api.keys.get('rex:2,3').presented.target?.rexSettings?.viewHash;
  const deadline = Date.now() + 1000;
  while (!verified() && Date.now() < deadline)
    await new Promise((resolve) => setTimeout(resolve, 10));
  f.h.tick(500);
  await f.press(3);
  assert.deepEqual(
    f.h.socket.frames.filter((frame) => frame.event === 'showAlert'),
    [],
    'the first press must not fail with Agent view changed',
  );
  assert.equal(f.screens.get('a').plan, true);
  assert.equal(f.screens.get('a').command, '');
  assert.deepEqual(f.face(2, 3), ['Mode', 'Plan']);
});

test('a failed startup recovery still refuses a Mode press without its captured digest', async () => {
  const f = await fixture(1, { initialReadFailures: 2 });
  await f.h.api.refresh(false, true);
  f.h.tick(500);
  const before = f.h.calls.length;
  await f.press(3);
  assert.equal(f.h.api.keys.get('rex:2,3').feedback.message, 'Agent view…');
  assert.equal(f.h.calls.length, before);
  assert.equal(f.screens.get('a').plan, false);
  assert.equal(f.screens.get('a').command, '');
});

test('Codex Mode updates its face and releases the press while optional metadata is pending', async () => {
  const f = await fixture(1);
  const paused = f.pauseMetadata();
  let finished = false;
  const press = f.press(3).then(() => {
    finished = true;
  });
  try {
    await paused.started.promise;
    await new Promise(setImmediate);
    assert.equal(f.screens.get('a').plan, true);
    assert.deepEqual(f.face(2, 3), ['Mode', 'Plan']);
    assert.equal(
      finished,
      true,
      'optional metadata must not hold the key queue',
    );
    f.h.tick(2500);
    await f.press(3);
    assert.equal(f.screens.get('a').plan, false);
    assert(!f.h.socket.frames.some((frame) => frame.event === 'showAlert'));
    f.h.change('a', { state: 'working', statusAt: 'next-turn' });
    f.screens.get('a').surface = 'working';
    await f.h.api.refresh();
    await new Promise(setImmediate);
    f.h.tick(500);
    const before = f.h.calls.length;
    await f.press(4);
    assert.deepEqual(f.h.calls.slice(before), [{ block: 'a', key: 'escape' }]);
  } finally {
    paused.done.resolve();
    await press;
  }
});

test('switching between Codex and Claude, Mode acts on the selected Codex agent only', async () => {
  const f = await fixture(2, { mixed: true });
  const codex = f.screens.get('a');
  const claude = f.screens.get('b').view().text;
  for (const selected of ['a', 'b', 'a', 'b']) {
    await f.select(selected);
    const before = f.h.calls.length;
    for (const plan of [true, false]) {
      f.h.tick(500);
      for (const column of [0, 1, 2, 3]) await f.press(column);
      if (selected === 'b') continue;
      assert.equal(codex.plan, plan);
      // Codex names only Plan in its footer.
      assert.deepEqual(f.face(2, 3), plan ? ['Mode', 'Plan'] : ['Mode', '']);
    }
    if (selected === 'b') assert.equal(f.h.calls.length, before);
    assert.equal(f.screens.get('b').view().text, claude);
  }
  assert.deepEqual([codex.model, codex.effort, codex.permissions], [0, 1, 0]);
});

test('Interrupt sends one Escape to the focused working Codex agent after switching away and back', async () => {
  const f = await fixture();
  for (const selected of ['a', 'b', 'a']) {
    await f.select(selected);
    f.h.change(selected, { state: 'working', statusAt: 'run-' + f.h.tick(0) });
    f.screens.get(selected).surface = 'working';
    await f.h.api.refresh();
    await new Promise(setImmediate);
    f.h.tick(500);
    const before = f.h.calls.length;
    await f.press(4);
    assert.equal(f.screens.get(selected).surface, 'idle');
    assert.deepEqual(f.h.calls.slice(before), [
      { block: selected, key: 'escape' },
    ]);
    f.h.change(selected, { state: 'idle' });
  }
  assert.deepEqual(
    f.h.socket.frames.filter((frame) => frame.event === 'showAlert'),
    [],
  );
});

test('bound Codex Interrupt verifies the selected chat and active turn after switching agents', async () => {
  const f = await fixture(2, { bound: true });
  const reads = [];
  f.b.codexIdentity = async (_bridge, agent) => agent.chatId;
  f.b.verifyRunning = (agent) =>
    new BackgroundControls(f.b, {
      socketFor: async (pid) => ({ pid, socket: '/fixture/owned-' + pid }),
      footer: f.b.codexIdentity,
      connect: async () => ({
        close() {},
        async request(method, params) {
          reads.push({ method, params });
          if (method === 'thread/read')
            return {
              thread: {
                id: agent.chatId,
                cwd: agent.cwd,
                status: { type: 'active', activeFlags: [] },
              },
            };
          if (method === 'thread/turns/list')
            return {
              data: [
                {
                  id: agent.runId,
                  status: 'inProgress',
                  itemsView: 'notLoaded',
                  items: [],
                },
              ],
            };
          assert.fail('Unexpected daemon mutation');
        },
      }),
    }).running(agent);
  for (const selected of ['a', 'b', 'a']) {
    await f.select(selected);
    f.h.change(selected, {
      state: 'working',
      runId: 'turn-' + selected,
      statusAt: 'working-' + f.h.tick(0),
    });
    f.screens.get(selected).surface = 'working';
    await f.h.api.refresh();
    await new Promise(setImmediate);
    f.h.tick(500);
    const before = f.h.calls.length;
    await f.press(4);
    assert.deepEqual(
      f.h.calls.slice(before),
      [{ block: selected, key: 'escape' }],
      JSON.stringify(f.h.api.keys.get('rex:2,4').feedback),
    );
    assert.equal(f.screens.get(selected).surface, 'idle');
    f.h.change(selected, { state: 'idle', runId: null });
  }
  assert.equal(
    reads.filter((item) => item.method === 'thread/turns/list').length,
    3,
  );
  assert.deepEqual(
    f.h.socket.frames.filter((frame) => frame.event === 'showAlert'),
    [],
  );
});
