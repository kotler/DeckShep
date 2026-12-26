const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { WindowController } = require('../../src/app/window-controller');
const { GuardPipeline } = require('../../src/guards/pipeline');
const { OmarchyDictation } = require('../../src/omarchy/dictation');
const {
  microphoneKey: MICROPHONE,
  openDeckProfile,
} = require('../../src/omarchy/setup');

const wait = () => new Promise((resolve) => setImmediate(resolve));

/** Two agents and an editor on Omarchy, with a made-up Superwhisper. */
async function deck() {
  const f = {
    clock: 0,
    phase: 'idle',
    enabled: true,
    sent: [],
    focused: [],
    targets: [],
    frames: new Map(),
  };
  const agent = (id, provider) => ({
    id,
    provider,
    project: id,
    binding: id,
    members: [id],
    state: 'ready',
    attentionId: null,
  });
  f.agents = [agent('a1', 'claude'), agent('b2', 'codex')];
  const dictation = new OmarchyDictation(
    {
      choice: () => 'superwhisper',
      phase: async () => f.phase,
      run: async (verb) => void f.sent.push(verb),
      destinationBound: () => true,
      guard:
        () =>
        (last = 'done') =>
          last === 'done' || f.sent.push('guard ' + last),
      later: () => {},
    },
    () => f.clock,
  );
  f.source = {
    scope: 'omarchy',
    revision: 0,
    generation: 1,
    active: 'a1',
    addresses: new Map([
      ['a1', 'a1'],
      ['b2', 'b2'],
      ['ed', 'ed'],
    ]),
    dictation,
    async snapshot() {
      if (f.offline) throw Error('Offline');
      await dictation.look(f.enabled);
      const ids = f.agents.flatMap(({ id }) => [id, id.split('/')[0]]);
      dictation.open(new Set(ids));
      ids.push('ed');
      return {
        groupByApp: false,
        instance: 'test',
        windows: new Set(ids),
        focusable: new Set(ids),
        active: f.source.active,
        agents: f.agents.map((a) => ({ ...a })),
        appAlerts: f.alerts,
        front: f.front,
        used: f.used,
        live: new Set(ids),
        unmatched: 0,
      };
    },
    async focus(target, check) {
      await f.opening?.();
      check();
      f.focused.push(target.stableId);
      f.targets.push(target);
      f.source.active = target.stableId;
    },
    toggleGroups() {},
  };
  f.app = new WindowController(
    f.source,
    {
      deliver(frame) {
        if (frame.event === 'setImage')
          f.frames.set(
            frame.context,
            Buffer.from(frame.payload.image.split(',')[1], 'base64').toString(),
          );
      },
    },
    () => f.clock,
  );
  for (const k of [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, MICROPHONE])
    f.app.appear('k' + k, k);
  f.text = (k = MICROPHONE) =>
    [...f.frames.get('k' + k).matchAll(/>([^<>]+)<\/text>/g)]
      .map(([, line]) => line)
      .join(' ');
  f.down = (k = MICROPHONE) => {
    f.clock += 400;
    f.app.keyDown('k' + k);
  };
  f.up = async (k = MICROPHONE) => {
    await f.app.keyUp('k' + k);
    await wait();
  };
  f.tap = async (k) => {
    f.down(k);
    await f.up(k);
  };
  f.look = async (phase = f.phase) => {
    f.phase = phase;
    await f.app.refresh(true);
  };
  /** The user goes to another window without the deck. */
  f.go = async (id) => {
    f.source.active = id;
    f.source.revision++;
    f.app.desktopEvent('0x' + id);
  };
  await f.look();
  return f;
}

test('the key belongs to the agent in front, and a tap starts and stops it', async () => {
  const f = await deck();
  assert.equal(f.text(), 'Dictate');
  await f.go('ed');
  assert.equal(f.text(), '', 'no agent is in front');
  await f.tap();
  assert.deepEqual(f.sent, []);
  await f.go('b2');
  await f.look();
  await f.tap();
  assert.deepEqual(f.sent, ['start']);
  await f.look('recording');
  assert.equal(f.text(), 'Listening');
  await f.tap();
  assert.deepEqual(f.sent, ['start', 'stop']);
  await f.look('idle');
  assert.equal(f.text(), 'Dictate');
});

test('holding the key talks until it is let go', async () => {
  const f = await deck();
  f.down();
  await wait();
  assert.deepEqual(f.sent, ['start'], 'it does not wait for the release');
  await f.look('recording');
  f.clock += 600;
  await f.up();
  assert.deepEqual(f.sent, ['start', 'stop']);
  await f.look('idle');
  // Let go in another window, it listens on instead of typing there.
  f.down();
  await wait();
  await f.look('recording');
  f.clock += 600;
  await f.go('ed');
  await f.up();
  assert.deepEqual(f.sent.slice(2), ['start']);
  assert.equal(f.text(), 'Back to agent');
});

test('a request blanks the key, and holds back words that would answer it', async () => {
  const f = await deck();
  f.agents[0].state = 'approval';
  await f.look();
  assert.equal(f.text(), '');
  f.agents[0].state = 'unknown';
  await f.look();
  assert.equal(f.text(), 'No status');
  await f.tap();
  assert.deepEqual(f.sent, []);
  f.agents[0].state = 'working';
  // Another chat of the window works, and the one on screen may be the one asking.
  f.alerts = [{ ...f.agents[0], state: 'approval', attentionId: 'x' }];
  await f.look();
  assert.equal(f.text(), '');
  f.alerts = [];
  f.agents[0].state = 'ready';
  await f.look();
  await f.tap();
  f.agents[0].state = 'question';
  await f.look('recording');
  assert.equal(f.text(), 'Discard or answer');
  await f.tap();
  assert.deepEqual(f.sent, ['start', 'cancel']);
});

test('dictation stays bound to its starting agent across a window change', async () => {
  const f = await deck();
  await f.tap();
  await f.look('recording');
  await f.go('ed');
  assert.equal(f.text(), 'Back to agent');
  // Held for long: the end of this press must not stop what it has returned to.
  f.down();
  await wait();
  f.clock += 600;
  await f.up();
  await f.look();
  assert.deepEqual(f.focused, ['a1']);
  assert.deepEqual(f.sent, ['start']);
  assert.equal(f.text(), 'Listening');
  // Another agent cannot receive words from this capture.
  await f.tap(1);
  assert.deepEqual(f.focused, ['a1', 'b2']);
  await f.look();
  assert.equal(f.text(), 'Back to agent');
  await f.tap();
  assert.deepEqual(f.sent, ['start']);
  await f.tap(0);
  await f.look();
  assert.equal(f.text(), 'Listening');
  await f.tap();
  assert.deepEqual(f.sent, ['start', 'stop']);
  // While they are being typed, no key may move the focus.
  await f.look('delivering');
  assert.equal(f.text(), 'Finishing');
  await f.tap(1);
  assert.match(f.text(1), /Still typing/);
  assert.deepEqual(f.focused, ['a1', 'b2', 'a1']);
  await f.look('idle');
  f.clock += 2000;
  await f.tap(0);
  assert.deepEqual(f.focused, ['a1', 'b2', 'a1']);
});

test('a stop during a jump waits for the window that opens', async () => {
  const f = await deck();
  await f.tap();
  await f.look('recording');
  f.opening = async () => {
    f.opening = undefined;
    assert.equal(f.text(), 'Listening');
    f.app.keyDown('k' + MICROPHONE);
    void f.app.keyUp('k' + MICROPHONE);
  };
  await f.tap(1);
  assert.deepEqual(f.focused, ['b2']);
  assert.deepEqual(f.sent, ['start']);
  await f.look();
  await f.tap();
  assert.deepEqual(f.sent, ['start'], 'a different agent cannot receive it');
  await f.tap(0);
  await f.look();
  await f.tap();
  assert.deepEqual(f.sent, ['start', 'stop']);
});

test('a second deck keeps the key when the first one loses it', async () => {
  const f = await deck();
  f.app.appear('other', MICROPHONE);
  await f.tap();
  await f.look('recording');
  f.app.disappear('other');
  assert.deepEqual(f.sent, ['start']);
  f.app.disappear('k' + MICROPHONE);
  assert.deepEqual(f.sent, ['start', 'guard stop']);
});

test('without a readable desktop the words can only be discarded', async () => {
  const f = await deck();
  await f.tap();
  await f.look('recording');
  f.offline = true;
  await f.look();
  assert.equal(f.text(), 'Discard');
  await f.tap();
  assert.deepEqual(f.sent, ['start', 'cancel']);
});

test('a chat without a key, or an unnamed one, takes the words through its window', async () => {
  for (const shown of ['b2', 'b2/old']) {
    const f = await deck();
    const codex = f.agents.pop();
    f.agents.push({
      ...codex,
      id: 'b2/x',
      binding: 'x',
      members: ['x'],
      surface: 'chat',
    });
    f.front = codex;
    f.used = new Map([['b2', 'b2/x']]);
    await f.go(shown);
    for (const [state, text] of [
      ['approval', ''],
      ['unknown', 'No status'],
      ['ready', 'Dictate'],
    ]) {
      f.front = { ...codex, state };
      await f.look();
      assert.equal(f.text(), text);
    }
    await f.tap();
    await f.look('recording');
    assert.equal(f.text(), 'Listening');
    await f.go('ed');
    assert.equal(f.text(), 'Back to agent');
    await f.tap();
    // Its window, not a chat that is only a guess.
    assert.deepEqual(f.targets.at(-1), { instance: 'test', stableId: 'b2' });
    await f.go(shown);
    await f.look();
    await f.tap();
    assert.deepEqual(f.sent, ['start', 'stop']);
  }
});

test('losing the key ends dictation, and a stale press starts none', async () => {
  const f = await deck();
  await f.tap();
  await f.look('recording');
  f.app.disappear('k' + MICROPHONE);
  assert.deepEqual(f.sent, ['start', 'guard stop']);
  const g = await deck();
  const { snapshot } = g.source;
  g.source.snapshot = async () => {
    // The user leaves while the press is being checked.
    g.source.active = 'ed';
    return snapshot();
  };
  await g.tap();
  assert.deepEqual(g.sent, []);
  const h = await deck();
  h.clock += 400;
  h.app.keyDown('k' + MICROPHONE);
  h.clock += 2001;
  await h.up();
  assert.deepEqual(h.sent, []);
});

test('a permit to dictate is for one window, one use and no other input', () => {
  const target = { instance: 'test', stableId: 'a1' };
  const context = {
    scope: 'omarchy',
    appearance: 1,
    visibility: 0,
    generation: 1,
    backendKey: 'omarchy',
    page: 0,
    stamp: '1',
    action: 'dictate',
    target,
    verificationKey: 'a1',
    armedAt: 0,
  };
  const guards = new GuardPipeline(() => ({ ...context, visible: true }));
  const input = {
    kind: 'providerMutation',
    method: 'dictate',
    verificationKey: 'a1',
  };
  const permit = guards.issue(context, target, 1);
  guards.consume(permit, target, 1, input);
  assert.throws(() => guards.consume(permit, target, 1, input), /expired/);
  for (const [to, wrong] of [
    [{ ...target, stableId: 'b2' }, input],
    [target, { ...input, verificationKey: 'b2' }],
    [target, { ...input, method: 'queue' }],
    [target, { kind: 'focus', verificationKey: 'dictate' }],
    [target, { kind: 'paste', text: 'x' }],
  ])
    assert.throws(() =>
      guards.consume(guards.issue(context, target, 1), to, 1, wrong),
    );
  // Row three's other answers belong to the Mac profile alone.
  for (const change of [
    { action: 'queue' },
    { action: 'approve' },
    { verificationKey: undefined },
  ])
    assert.throws(() => guards.issue({ ...context, ...change }, target, 1));
});

test(
  'the profile gets the key only after consent, and never in place of another action',
  { skip: process.platform !== 'linux' },
  (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ds-mic-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const profiles = path.join(dir, 'opendeck/profiles/deck');
    fs.mkdirSync(profiles, { recursive: true, mode: 0o700 });
    const file = path.join(profiles, 'Omarchy.json');
    const run = (...args) =>
      execFileSync(
        process.execPath,
        ['--import', 'tsx', 'src/plugin/omarchy-cli-entry.ts', ...args],
        {
          cwd: path.join(__dirname, '../..'),
          env: { ...process.env, XDG_CONFIG_HOME: dir },
          encoding: 'utf8',
          stdio: 'pipe',
        },
      );
    const read = () => JSON.parse(fs.readFileSync(file));
    run('profile');
    assert.deepEqual(read(), openDeckProfile('deck'));
    run('microphone', 'enable');
    assert.doesNotMatch(run('profile'), /your own action/);
    assert.deepEqual(read(), openDeckProfile('deck', true));
    assert.equal(read().keys.filter(Boolean).length, 11);
    const own = { action: { uuid: 'other.action' }, context: 'x' };
    const { keys, ...rest } = read();
    fs.writeFileSync(
      file,
      JSON.stringify({ ...rest, keys: keys.with(MICROPHONE, own) }),
    );
    assert.match(run('profile'), /your own action/);
    assert.deepEqual(read().keys[MICROPHONE], own);
    fs.writeFileSync(file, JSON.stringify({ ...rest, keys }));
    run('microphone', 'disable');
    run('profile');
    assert.deepEqual(read(), openDeckProfile('deck'));
    assert.throws(() => run('microphone', 'on'));
  },
);
