const { test } = require('node:test');
const assert = require('node:assert/strict');
const { setTimeout: wait } = require('node:timers/promises');
const { MacWindowPort } = require('../../src/app/mac-window-port');

const id = 'rex/a';
const view = (over) => ({
  instance: 'mac',
  groupByApp: false,
  active: null,
  agents: [{ id }],
  windows: new Set([id]),
  live: new Set([id]),
  focusable: new Set([id]),
  unmatched: 0,
  ...over,
});
function requested(over) {
  const f = { now: 0, reads: 0, published: [], read: async () => view() };
  const source = {
    terminal: 'rex',
    busy: false,
    epoch: 0,
    reportsFront: true,
    configure: () => true,
    retire() {},
    snapshot() {
      f.reads++;
      return f.read();
    },
    focus: async () => 'requested',
    ...over,
  };
  f.port = new MacWindowPort(
    { generation: 0, snapshot: async () => view({ agents: [] }) },
    [source],
    () => false,
    () => f.now,
  );
  f.port.listen((next) => f.published.push(next.agents.length));
  f.port.configure();
  f.focus = () =>
    f.port.focus(
      { stableId: 'rex', conversation: 'a' },
      () => {},
      {},
      () => {},
    );
  return f;
}

test('follow-up reads stop when Rex names the pane of one of several sessions', async () => {
  const f = requested();
  f.read = async () => view({ shown: id });
  await f.focus();
  await wait(1000);
  assert.equal(f.reads, 1);
});

test('an app that cannot say what is in front gets no follow-up reads', async () => {
  const f = requested({ reportsFront: false });
  await f.focus();
  await wait(1000);
  assert.equal(f.reads, 0);
});

test('a slow follow-up read outlasts the next tick', async () => {
  const f = requested();
  f.port.pollTerminals('rex');
  await wait(0);
  const slow = Promise.withResolvers();
  f.read = () => slow.promise;
  await f.focus();
  await wait(250);
  assert.equal(f.reads, 2);
  f.published.length = 0;
  f.now = 1999;
  f.port.pollTerminals('rex');
  assert.deepEqual(f.published, [], 'its keys stay');
  slow.resolve(view({ active: id }));
  await wait(600);
  assert.equal(f.reads, 2);
});
