const { test } = require('node:test');
const assert = require('node:assert/strict');
const { setTimeout: wait } = require('node:timers/promises');
const { harness } = require('../helpers/plugin-harness');
const {
  fakeServer,
  respond,
  coreReply,
} = require('../helpers/herdr-app-server');
const { preferenceCodec } = require('../../src/app/experimental-preferences');
const { list } = require('../fixtures/backends/herdr-app/index.cjs');

async function until(check, timeoutMs = 1000) {
  const end = performance.now() + timeoutMs;
  while (!check() && performance.now() < end) await wait(5);
  assert.ok(check());
}

// Both real profile timers and the Core transport, with disposable peers only.
async function deck(t, scope, appSuffix = '', labels = true) {
  let hold,
    reads = 0,
    connections = 0;
  const wire = structuredClone(list);
  const terminal = wire.terminals[0];
  terminal.status = { state: 'blocked', kind: 'permission', app: 'claude' };
  const peer = await fakeServer(t, (socket, request) => {
    if (request.method === 'hello') connections++;
    if (request.method !== 'terminal.list') return coreReply(socket, request);
    reads++;
    const reply = () => respond(socket, request, wire);
    if (hold) hold.resolve(reply);
    else reply();
  });
  const target = {
    space: 's',
    tab: 'b',
    pane: 'p',
    terminal: terminal.address,
  };
  const pane = {
    target,
    name: 'Q7',
    reportedApp: 'claude-code',
    reportedStatus: 'blocked',
  };
  const view = {
    provenance: 'app-model',
    endpointGeneration: 1,
    verifiedFocus: false,
    selected: target,
    panes: [pane],
  };
  const timers = [];
  let render;
  const h = harness({
    experimentalHerdrApp: true,
    herdrApprovalLabels: labels,
    setInterval: (work, ms) => {
      if (ms === 750) timers.push(work);
      if (ms === 250) render = work;
    },
    appFocusBackend: {
      recordCount: 1,
      helperAvailable: () => true,
      create: () => ({
        generation: 1,
        peerKey: 'fixture',
        recordKey: 'fixture',
        dispose() {},
        async observe() {
          return structuredClone(view);
        },
      }),
    },
    mac: {
      source: () => ({
        generation: 1,
        async snapshot() {
          return {
            instance: 'mac',
            groupByApp: false,
            active: null,
            agents: [],
            windows: new Set(),
            live: new Set(),
            focusable: new Set(),
            unmatched: 0,
          };
        },
      }),
    },
  });
  h.api.keys.clear(); // No unrelated Rex keys on this deck.
  const settings = preferenceCodec(true).store();
  settings.profiles['herdr-app'] = {
    herdrAppHome: peer.directory + appSuffix,
    herdrAppReadbackEnabled: true,
    herdrAppCoreSocketPath: peer.file,
  };
  settings.profiles.mac = {
    macHerdrAppHome: peer.directory,
    macShowHerdrAgents: true,
  };
  h.socket.emit(
    'message',
    JSON.stringify({
      event: 'didReceiveGlobalSettings',
      payload: { settings },
    }),
  );
  const images = (profile = scope) =>
    h.socket.frames
      .filter((x) => x.event === 'setImage' && x.context === profile + ':0,0')
      .map((x) =>
        Buffer.from(x.payload.image.split(',')[1], 'base64').toString(),
      );
  const frames = () =>
    images().map(
      (svg) => svg.match(/>(Waiting|Asking|Approve|Working)</)?.[1] ?? 'other',
    );
  const word = () => frames().at(-1);
  await h.appear(scope);
  t.after(() => h.hide(scope));
  if (labels) await until(() => word() === 'Approve');
  return {
    h,
    images,
    peer,
    view,
    pane,
    terminal,
    wire,
    frames,
    word,
    connections: () => connections,
    reads: () => reads,
    async frame() {
      await wait(250);
      h.tick(250);
      render();
    },
    refresh() {
      for (const work of timers) work();
    },
    async poll() {
      const before = reads;
      for (const work of timers) work();
      await until(() => reads > before);
    },
    async delay() {
      hold = Promise.withResolvers();
      for (const work of timers) work();
      const reply = await hold.promise;
      hold = undefined;
      return reply;
    },
  };
}

test('Mac follows the same Q7 permission after switching profiles with a trailing slash in App home', async (t) => {
  const f = await deck(t, 'herdr-app', '/');
  assert.match(f.images().at(-1), />Q7</);
  f.h.hide('herdr-app');
  await f.h.appear('mac');
  t.after(() => f.h.hide('mac'));
  const tile = () => f.images('mac').at(-1) ?? '';
  await until(() => tile().includes('>Q7<'));
  await until(() => tile().includes('>Approve<'));
  for (const socket of f.peer.clients) socket.destroy();
  await until(() => tile().includes('>Asking<'));
  assert.ok(tile().includes('>Q7<'));
  await f.poll();
  await until(() => tile().includes('>Approve<'));
  f.terminal.status.kind = 'question';
  await f.poll();
  await until(() => tile().includes('>Asking<'));
  assert.ok(tile().includes('>Q7<'));
  assert.deepEqual(f.h.calls, []);
});

test('the packaged plugin leaves approval labels out until the ADR 0008 check', async (t) => {
  const app = await deck(t, 'herdr-app', '', false);
  await until(() => app.word() === 'Waiting');
  await app.poll();
  await wait(60);
  assert.equal(app.word(), 'Waiting');
  assert.ok(app.reads(), 'Core still supplies the terminal count');
  const mac = await deck(t, 'mac', '', false);
  await until(() => mac.word() === 'Asking');
  mac.refresh();
  await wait(60);
  assert.equal(mac.word(), 'Asking');
  assert.equal(mac.reads(), 0);
  assert.ok(![...app.frames(), ...mac.frames()].includes('Approve'));
});

for (const scope of ['herdr-app', 'mac']) {
  const fallback = scope === 'mac' ? 'Asking' : 'Waiting';
  test(
    scope +
      ' keeps every emitted frame stable during identical polls and drops proof on disconnect',
    { timeout: 6000 },
    async (t) => {
      const f = await deck(t, scope);
      const offset = f.frames().length;
      for (let i = 0; i < 3; i++) {
        for (let frame = 0; frame < 3; frame++) await f.frame();
        await f.poll();
        await wait(30);
        assert.equal(f.word(), 'Approve');
      }
      const reply = await f.delay();
      await wait(60);
      reply();
      await wait(30);
      assert.equal(f.word(), 'Approve');
      assert.ok(
        f
          .frames()
          .slice(offset)
          .every((word) => word === 'Approve'),
        'no fallback image while Core remains fresh',
      );
      assert.equal(f.connections(), 1);
      for (const socket of f.peer.clients) socket.destroy();
      // Must fall back on close itself, well before the one-second expiry.
      await until(() => f.word() === fallback, 300);
      await f.poll();
      await until(() => f.word() === 'Approve');
      assert.equal(f.connections(), 2);
    },
  );
  test(
    scope + ' polls cannot renew a Core label or resurrect a superseded result',
    { timeout: 5000 },
    async (t) => {
      const f = await deck(t, scope);
      await wait(600);
      const reply = await f.delay();
      assert.equal(f.word(), 'Approve');
      f.refresh();
      await wait(500);
      assert.equal(f.word(), fallback);
      f.h.controller(scope).render();
      assert.equal(f.word(), fallback);
      f.pane.reportedStatus = 'working';
      f.refresh();
      await until(() => f.word() === 'Working');
      reply();
      await wait(30);
      assert.equal(f.word(), 'Working');
    },
  );
  test(
    scope +
      ' clears existing evidence on Core contradiction, ambiguity and failure',
    { timeout: 5000 },
    async (t) => {
      const f = await deck(t, scope);
      const original = structuredClone(f.terminal);
      for (const bad of [
        [{ ...original, status: { ...original.status, kind: 'question' } }],
        [{ ...original, status: { ...original.status, app: 'codex' } }],
        [original, original],
        [],
        [{ ...original, status: {} }],
      ]) {
        f.wire.terminals = bad;
        await f.poll();
        await until(() => f.word() === fallback);
        f.wire.terminals = [original];
        await f.poll();
        await until(() => f.word() === 'Approve');
      }
      assert.ok(f.connections() >= 3);
    },
  );
  for (const change of [
    'selection',
    'roster',
    'provider',
    'address',
    'state',
  ]) {
    test(
      scope + ' drops the word immediately on changed App ' + change,
      { timeout: 4000 },
      async (t) => {
        const f = await deck(t, scope);
        if (change === 'selection') f.view.selected = null;
        if (change === 'roster')
          f.view.panes.push({
            ...f.pane,
            name: 'Extra',
            target: { ...f.pane.target, pane: 'extra', terminal: 't2' },
          });
        if (change === 'provider') f.pane.reportedApp = 'codex';
        if (change === 'address') f.pane.target.terminal = 't2';
        if (change === 'state') {
          f.pane.reportedStatus = 'working';
          f.refresh();
          await until(() => f.word() === 'Working');
          return;
        }
        const reply = await f.delay();
        assert.equal(f.word(), change === 'address' ? 'other' : fallback);
        reply();
        if (change === 'selection' || change === 'roster')
          await until(() => f.word() === 'Approve');
        else {
          await wait(30);
          assert.notEqual(f.word(), 'Approve');
        }
      },
    );
  }
  test(
    scope +
      ' retirement discards delayed evidence and closes the private connection',
    { timeout: 4000 },
    async (t) => {
      const f = await deck(t, scope);
      const reply = await f.delay();
      f.h.hide(scope);
      const offset = f.frames().length;
      reply();
      await until(() => f.peer.clients.size === 0);
      assert.equal(f.frames().length, offset);
    },
  );
}
