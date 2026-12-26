const { test } = require('node:test');
const assert = require('node:assert/strict');
const { harness } = require('../helpers/plugin-harness');

test('manual Rex selection, a shell, and closing the active tab move or clear the dot without input', async () => {
  const h = harness({ fixtureConsent: true });
  const dots = () =>
    Array.from({ length: 5 }, (_, column) => column).filter((column) =>
      h.image(0, column).includes('id="selected-agent"'),
    );
  await h.api.refresh();
  assert.deepEqual(dots(), [0]);
  h.native('b');
  await h.api.refresh();
  assert.deepEqual(dots(), [1]);
  const stale = h.api.keys.get('2,0').presented;
  h.native('shell');
  await h.api.refresh();
  assert.deepEqual(dots(), []);
  assert.equal(h.api.bridge.lastTarget, null);
  for (let column = 0; column < 5; column++) {
    assert.equal(h.api.keys.get('2,' + column).presented.action, 'none');
    await h.press(2, column);
  }
  h.native('a');
  h.setLive(h.live.filter((agent) => agent.block !== 'b'));
  await h.api.refresh();
  assert.deepEqual(dots(), [0]);
  h.tick();
  await h.press(2, 0, stale);
  assert.deepEqual(h.calls, []);
});

test('background arrivals never steal selection; manual focus follows the visible bank and PID', async () => {
  const h = harness({ fixtureConsent: true });
  await h.api.refresh();
  const agents = Array.from({ length: 6 }, (_, i) => ({
    ...h.live[0],
    block: 'p' + i,
    pid: 100 + i,
  }));
  h.setLive([...h.live, ...agents]);
  await h.api.refresh();
  assert.equal(h.api.bridge.lastTarget.block, 'a');
  h.native('p5');
  await h.api.refresh();
  assert.equal(h.api.getBank(), 1);
  assert.equal(h.api.bridge.lastNavigationTarget.block, 'p5');
  assert(h.image(0, 2).includes('id="selected-agent"'));
  h.change('p5', { pid: 200 });
  await h.api.refresh();
  assert.equal(h.api.bridge.lastNavigationTarget.pid, 200);
  h.setLive(h.live.filter((agent) => agent.block !== 'p5'));
  h.native('b');
  await h.api.refresh();
  assert.equal(h.api.getBank(), 0);
  assert(h.image(0, 1).includes('id="selected-agent"'));
  assert.deepEqual(h.calls, []);
});

test('the Codex Mode caption survives rediscovery before the next pane read finishes', async () => {
  const { KeyboardScreen } = require('../helpers/keyboard-screen');
  const screen = new KeyboardScreen();
  screen.plan = true;
  const h = harness({
    fixtureConsent: true,
    metadataFactory: () => ({
      hydrate(agents) {
        for (const agent of agents) agent.chatId = 'verified-chat';
      },
      async refresh(agents) {
        return agents;
      },
    }),
  });
  h.change('a', { chatId: undefined, rexSettings: {} });
  const b = h.api.bridge;
  b.displayedAgent = async () => b.agents[0];
  b.inspectKeyboardProcess = async (pid) => ({
    pid,
    codex: true,
    image: 'codex',
    startedAt: 'start',
  });
  b.readKeyboardView = async () => screen.view();
  await h.api.refresh();
  await new Promise(setImmediate);
  const steady = h.image(2, 3);
  assert.match(steady, />Mode<.*>Plan</s);
  let finish;
  b.readKeyboardView = () =>
    new Promise((resolve) => {
      finish = resolve;
    });
  await h.api.refresh();
  assert.equal(
    h.image(2, 3) === steady,
    true,
    'pending rediscovery must keep the last complete caption',
  );
  finish(screen.view());
  await new Promise(setImmediate);
  b.readKeyboardView = async () => {
    throw Error('Rex view changed');
  };
  await h.api.refresh();
  await new Promise(setImmediate);
  assert.equal(
    h.image(2, 3) === steady,
    true,
    'one torn read must not blink the caption',
  );
  assert.equal(
    h.api.keys.get('2,3').presented.target.rexSettings.viewHash,
    undefined,
  );
});

test('a pending Rex settings read cannot publish after Codex metadata replaces the chat in the live roster', async () => {
  const { KeyboardScreen } = require('../helpers/keyboard-screen');
  const screen = new KeyboardScreen();
  const h = harness({ fixtureConsent: true });
  h.change('a', { rexSettings: {} });
  const bridge = h.api.bridge;
  bridge.inspectKeyboardProcess = async (pid) => ({
    pid,
    codex: true,
    image: 'codex',
    startedAt: 'start',
  });
  const pending = Promise.withResolvers();
  bridge.readKeyboardView = () => pending.promise;
  await h.api.refresh();
  const live = bridge.agents.find((agent) => agent.block === 'a');
  live.chatId = 'replacement';
  pending.resolve(screen.view());
  await new Promise(setImmediate);
  assert.deepEqual(live.rexSettings, {});
  h.api.render();
  assert.equal(
    h.api.keys.get('2,3').presented.target?.rexSettings?.viewHash,
    undefined,
  );
});

test('a settings completion rehydrates Codex identity when metadata is still finishing on an older roster', async () => {
  const { KeyboardScreen } = require('../helpers/keyboard-screen');
  const screen = new KeyboardScreen();
  const publishMetadata = Promise.withResolvers();
  const finishMetadata = Promise.withResolvers();
  let cachedChat = 'chat-a';
  const h = harness({
    fixtureConsent: true,
    metadataFactory: () => ({
      hydrate(agents) {
        for (const agent of agents) agent.chatId = cachedChat;
      },
      async refresh(agents) {
        await publishMetadata.promise;
        cachedChat = 'chat-b';
        agents[0].chatId = cachedChat;
        await finishMetadata.promise;
        return agents;
      },
    }),
  });
  h.change('a', { rexSettings: {} });
  const bridge = h.api.bridge;
  bridge.inspectKeyboardProcess = async (pid) => ({
    pid,
    codex: true,
    image: 'codex',
    startedAt: 'start',
  });
  const settingsRead = Promise.withResolvers();
  bridge.readKeyboardView = () => settingsRead.promise;
  try {
    await h.api.refresh();
    const old = bridge.agents[0];
    await h.api.refresh();
    const current = bridge.agents[0];
    assert.notEqual(current, old);
    publishMetadata.resolve();
    await new Promise(setImmediate);
    assert.equal(old.chatId, 'chat-b');
    assert.equal(current.chatId, 'chat-a');
    settingsRead.resolve(screen.view());
    await new Promise(setImmediate);
    assert.equal(current.chatId, 'chat-b');
    assert.deepEqual(current.rexSettings, {});
    assert.equal(
      h.api.keys.get('2,3').presented.target?.rexSettings?.viewHash,
      undefined,
    );
  } finally {
    settingsRead.resolve(screen.view());
    finishMetadata.resolve();
    await new Promise(setImmediate);
  }
});
