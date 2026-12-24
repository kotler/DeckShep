const { test } = require('node:test');
const assert = require('node:assert/strict');
const { setImmediate: flush } = require('node:timers/promises');
const { MacWindowPort } = require('../../src/app/mac-window-port');
const { AgentMetadata } = require('../../src/agents/codex/metadata');
const { ClaudeControls } = require('../../src/agents/claude/controls');
const { Bridge } = require('../../src/app/session');

const view = (id) => ({
  instance: 'mac',
  groupByApp: false,
  active: id,
  agents: [],
  windows: new Set([id]),
  live: new Set([id]),
  focusable: new Set([id]),
  unmatched: 0,
});

test('the port publishes only the newest read of a source', async () => {
  for (const outcome of ['resolve', 'reject']) {
    const reads = [];
    const source = {
      terminal: 'rex',
      replacesReads: true,
      busy: false,
      epoch: 0,
      configure: () => true,
      snapshot() {
        const read = Promise.withResolvers();
        reads.push(read);
        return read.promise;
      },
    };
    const port = new MacWindowPort(
      { generation: 0, snapshot: async () => view('desktop') },
      [source],
      () => false,
      () => 0,
    );
    const published = [];
    port.listen((next) => published.push([...next.windows]));
    port.pollTerminals('rex');
    reads.shift().resolve(view('rex/first'));
    await flush();
    port.pollTerminals('rex');
    published.length = 0;
    const press = port.recheck(
      { stableId: 'rex', conversation: 'new' },
      { pressedAt: 0 },
    );
    await flush();
    assert.equal(reads.length, 2, 'The press starts its own read at once');
    reads[0][outcome](
      outcome === 'resolve' ? view('rex/old') : Error('raw error'),
    );
    await flush();
    assert.deepEqual(published, []);
    // Nor may a desktop read publish the old result in passing.
    const combined = await port.snapshot();
    assert.deepEqual([...combined.windows], ['desktop', 'rex/first']);
    // The old read must not free the slot that the press now holds.
    port.pollTerminals('rex');
    assert.equal(reads.length, 2);
    reads[1].resolve(view('rex/new'));
    await press;
    assert.deepEqual(published, [['desktop', 'rex/new']]);
  }
});

test('a replaced read writes nothing that a press shares', async () => {
  const checks = (b) => {
    let replaced = false;
    b.checkSource = () => {
      if (replaced) throw Error('Rex read replaced');
    };
    return () => (replaced = true);
  };
  const codex = {
    app: 'codex',
    session: 's',
    block: 'b',
    pid: 7,
    cwd: '/p',
    state: 'working',
    statusAt: 'now',
  };
  {
    const b = { config: {} };
    const replace = checks(b);
    const metadata = new AgentMetadata(b);
    metadata.read = async () => {
      replace();
      return { chatId: 'old' };
    };
    await assert.rejects(metadata.refresh([{ ...codex }], true), /replaced/);
    assert.equal(metadata.cache.size, 0);
  }
  {
    const b = new Bridge({ allowClipboardFocus: true }, async () => ({}));
    const replace = checks(b);
    b.lastClient = { client_id: 'c', session_ids: ['s', 't'] };
    b.agents = [codex];
    b.readVisible = async () => {
      replace();
      return 'b';
    };
    await assert.rejects(b.displayedAgent(), /replaced/);
  }
  {
    const b = new Bridge({}, async (args) =>
      args[0] === 'client'
        ? {
            clients: [
              {
                client_id: 'new',
                connection_state: 'connected',
                info: { kind: 'app', platform: 'macos', name: 'Rex' },
              },
            ],
          }
        : args[0] === 'ls'
          ? { sessions: [{ session_id: 's' }] }
          : (replace(), { windows: [] }),
    );
    const replace = checks(b);
    await assert.rejects(b.discover(), /replaced/);
    assert.equal(b.agents, undefined);
    assert.equal(b.lastClient, undefined);
  }
  {
    const b = { config: { claude: { enabled: true } } };
    const replace = checks(b);
    const startedAt = 'Fri Nov 6 12:00:00 2026';
    const version = '2.1.319';
    const read = async (late) => {
      const controls = new ClaudeControls(b, {
        now: () => 10000,
        setupMode: () => 'status',
        inspect: async () => ({ pid: 7, startedAt, version }),
        read: async () => ({
          configDirectory: '/fixture',
          schema: 1,
          pid: 7,
          startedAt,
          version,
          sessionId: 'chat',
          generation: 'one',
          turnId: 'turn',
          cwd: '/p',
          state: 'working',
          updatedAt: 10000,
          metadataAt: 10000,
        }),
        bindingsDefault: async () => {
          if (late) replace();
          return true;
        },
      });
      await controls.enrich({ ...codex, app: 'claude-code', name: 'claude' });
      return controls.bindings.size;
    };
    assert.equal(await read(false), 1);
    assert.equal(await read(true), 0);
  }
});
