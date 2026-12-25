const { test } = require('node:test');
const assert = require('node:assert/strict');
const { setImmediate: flush } = require('node:timers/promises');
const { harness } = require('../helpers/plugin-harness');
const { MacWindowPort } = require('../../src/app/mac-window-port');

function followed(dependencies = {}) {
  const f = { path: undefined, ticks: [] };
  f.h = harness({
    ...dependencies,
    setInterval: (fire, ms) => f.ticks.push({ fire, ms }),
    rexEvents(changed) {
      f.changed = changed;
      return {
        follow: (path) => (f.path = path),
        stop: () => (f.path = undefined),
      };
    },
  });
  f.check = () => {
    for (const { fire, ms } of f.ticks) if (ms === 2000) fire();
  };
  // The harness puts its own keys on the Rex profile.
  f.h.api.keys.clear();
  return f;
}
const text = (h, context) =>
  Buffer.from(
    h.api.keys.get(context).lastImage.split(',')[1],
    'base64',
  ).toString();

test('a Rex event shows a new state without a regular check', async () => {
  const f = followed();
  await f.h.appear('rex');
  assert.match(text(f.h, 'rex:0,1'), /Ready/);
  f.h.change('b', { state: 'blocked', kind: 'permission', statusAt: 'v2' });
  f.changed();
  await flush();
  assert.doesNotMatch(text(f.h, 'rex:0,1'), /Ready/);
});

test('an event during a read leads to exactly one more read', async () => {
  const f = followed();
  await f.h.appear('rex');
  const { bridge } = f.h.api;
  const discover = bridge.discover.bind(bridge);
  const gate = Promise.withResolvers();
  let reads = 0;
  bridge.discover = async (options) => {
    const agents = await discover(options);
    if (++reads === 1) await gate.promise;
    return agents;
  };
  f.check();
  await flush();
  f.h.change('b', { state: 'working', statusAt: 'v2' });
  const change = f.changed();
  await flush();
  assert.equal(reads, 1, 'reads never overlap');
  gate.resolve();
  await change;
  assert.equal(reads, 2);
  assert.match(text(f.h, 'rex:0,1'), /Working/);
});

test('a press goes before the read that an event asked for', async () => {
  const f = followed();
  await f.h.appear('rex');
  const { bridge } = f.h.api;
  const discover = bridge.discover.bind(bridge),
    focus = bridge.focus.bind(bridge);
  const gate = Promise.withResolvers(),
    order = [];
  let reading = false;
  bridge.discover = async (options) => {
    order.push('read');
    reading = true;
    if (order.length === 1) await gate.promise;
    const agents = await discover(options);
    await flush();
    reading = false;
    return agents;
  };
  bridge.focus = async (...args) => {
    order.push('press');
    assert.equal(reading, false, 'no read runs beside a press');
    return focus(...args);
  };
  f.check();
  const change = f.changed();
  const press = f.h.profilePress('rex', 0, 1);
  await flush();
  gate.resolve();
  await Promise.all([change, press]);
  assert.deepEqual(order.slice(0, 3), ['read', 'press', 'read']);
  assert.equal(bridge.lastTarget.block, 'b');
});

test('a timed-out read after an event is no second miss', async () => {
  const f = followed();
  await f.h.appear('rex');
  const { bridge } = f.h.api;
  bridge.discover = async () => {
    throw Object.assign(Error('Rex command failed'), { code: 'REX_TIMEOUT' });
  };
  f.check();
  await f.changed();
  await f.changed();
  assert.equal(bridge.agents.length, 2);
  f.check();
  await flush();
  assert.equal(bridge.agents.length, 0, 'the second regular check counts');
});

test('an event neither selects an agent nor sends anything', async () => {
  const f = followed();
  await f.h.appear('rex');
  const calls = f.h.calls.length,
    target = f.h.api.bridge.lastTarget;
  f.changed();
  await flush();
  assert.equal(f.h.calls.length, calls);
  assert.deepEqual(f.h.api.bridge.lastTarget, target);
});

test('Rex is followed only while a key can show its agents', async () => {
  const f = followed();
  f.check();
  assert.equal(f.path, undefined);
  await f.h.appear('rex');
  assert.equal(f.path, '');
  f.h.hide('rex');
  assert.equal(f.path, undefined, 'ended with the last key');
  let reads = 0;
  f.h.api.bridge.discover = async () => reads++;
  f.changed();
  await flush();
  assert.equal(reads, 0, 'a late event reads nothing');
  f.check();
  assert.equal(f.path, undefined);
});

test('on Mac, Rex is followed only with Show Rex agents on', async () => {
  const view = {
    instance: 'mac',
    groupByApp: false,
    active: null,
    agents: [],
    windows: new Set(),
    live: new Set(),
    focusable: new Set(),
    unmatched: 0,
  };
  const f = followed({
    experimentalHerdrApp: true,
    mac: {
      source: () => ({
        generation: 0,
        snapshot: async () => view,
        toggleGroups() {},
        focus: async () => {},
      }),
      setup: {},
      controls: {},
    },
  });
  const save = (macShowRexAgents, revision) =>
    f.h.socket.emit(
      'message',
      JSON.stringify({
        event: 'didReceiveGlobalSettings',
        payload: {
          settings: {
            version: 3,
            revision,
            shared: {},
            profiles: {
              rex: {},
              herdr: {},
              'herdr-app': {},
              mac: { macShowRexAgents },
            },
            experimental: { herdrApp: true },
          },
        },
      }),
    );
  save(false, 1);
  await f.h.appear('mac');
  f.check();
  assert.equal(f.path, undefined);
  save(true, 2);
  assert.equal(f.path, '');
  save(false, 3);
  assert.equal(f.path, undefined, 'withdrawn at once');
});

function combined() {
  const reads = [];
  const view = (id) => ({
    instance: 'mac',
    groupByApp: false,
    active: null,
    agents: id ? [{ id }] : [],
    windows: new Set(id && [id]),
    live: new Set(),
    focusable: new Set(),
    unmatched: 0,
  });
  const source = {
    terminal: 'rex',
    busy: false,
    epoch: 0,
    configure: () => true,
    snapshot() {
      const read = Promise.withResolvers();
      reads.push(read);
      return read.promise;
    },
  };
  const f = { reads, source, view, now: 0, published: [] };
  f.port = new MacWindowPort(
    { generation: 0, snapshot: async () => view() },
    [source],
    () => false,
    () => f.now,
  );
  f.port.listen((next) => f.published.push([...next.windows]));
  return f;
}

test('on Mac, an event during a read leads to one more read', async () => {
  const f = combined();
  f.port.pollTerminals('rex');
  void f.port.terminalChanged('rex');
  assert.equal(f.reads.length, 1);
  f.reads[0].resolve(f.view('rex/old'));
  await flush();
  assert.equal(f.reads.length, 2);
  f.reads[1].resolve(f.view('rex/new'));
  await flush();
  assert.deepEqual(f.published.at(-1), ['rex/new']);
  assert.equal(f.reads.length, 2);
  f.port.terminalChanged('herdr');
  f.source.busy = true;
  f.port.terminalChanged('rex');
  assert.equal(f.reads.length, 2, 'a press in progress keeps Rex to itself');
});

test('on Mac, a read that an event started gets the time of a whole check', async () => {
  const f = combined();
  f.port.pollTerminals('rex');
  f.reads[0].resolve(f.view('rex/a'));
  await flush();
  void f.port.terminalChanged('rex');
  await flush();
  f.published.length = 0;
  f.now = 1999;
  f.port.pollTerminals('rex');
  assert.deepEqual(f.published, []);
  f.now = 2000;
  f.port.pollTerminals('rex');
  assert.deepEqual(f.published, [[]]);
});
