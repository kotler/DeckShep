const { test } = require('node:test');
const assert = require('node:assert/strict');
const { GuardPipeline } = require('../../src/guards/pipeline');
const { oneQuestion } = require('../../src/agents/claude/permission-request');
const { MacControls } = require('../../src/mac/controls');

const thread = '00000000-0000-4000-8000-000000000002';
const chats = { claude: 'local_a', codex: thread };
const question = (fields = {}, count = 2) => ({
  questions: [
    {
      question: 'Which one?',
      header: 'Pick',
      multiSelect: false,
      options: ['One', 'Two', 'Three', 'Four', 'Five']
        .slice(0, count)
        .map((label) => ({ label, description: 'About ' + label })),
      ...fields,
    },
  ],
});
const flush = async () => {
  for (let n = 0; n < 5; n++) await new Promise((r) => setImmediate(r));
};
/** Row three over a made-up socket. The app and its hook are the test. */
async function fixture({ message = 'Run the tests next.', terminal } = {}) {
  const f = {
    now: 10_000,
    enabled: { claude: true, codex: true },
    message,
    settled: [],
    changes: 0,
    opened: 0,
    closed: 0,
    writes: 0,
  };
  f.controls = new MacControls(
    {
      enabled: (provider) => f.enabled[provider],
      since: () => {
        if (f.unreadable) throw Error('Record unavailable');
        return f.since;
      },
      message: () => f.message,
      open: async (ports) => {
        f.opened++;
        if (f.broken) throw Error('Socket in use');
        f.ports = ports;
        return { close: async () => void f.closed++ };
      },
      settle: (provider, session) => f.settled.push([provider, session]),
      terminal,
    },
    () => f.now,
  );
  f.controls.listen(() => f.changes++);
  f.apps = [
    { provider: 'claude', pid: 1 },
    { provider: 'codex', pid: 2 },
  ];
  f.look = async () => {
    f.controls.look(f.apps);
    await flush();
  };
  await f.look();
  /** One event, as the socket passes it on. */
  f.send = (name, fields = {}, options = {}) => {
    const { provider = 'claude', chat, pid, result = 'printed' } = options;
    const event = {
      provider,
      name,
      session: provider === 'codex' ? (chat ?? thread) : thread,
      chat: provider === 'claude' ? (chat ?? 'local_a') : undefined,
      raw: Buffer.from(
        JSON.stringify({
          session_id: thread,
          hook_event_name: name,
          tool_name: 'Bash',
          tool_input: { command: 'example' },
          ...fields,
        }),
      ),
    };
    const sent = { answers: [], wanted: f.ports.wants(event) };
    const ended = new AbortController();
    sent.end = () => ended.abort();
    // The sender is checked in between, which takes a moment.
    sent.prove = () =>
      f.ports.request({
        ...event,
        sender: {
          worker: { pid: 9, start: '1' },
          app: { pid: pid ?? (provider === 'claude' ? 1 : 2), start: '1' },
        },
        ended: ended.signal,
        answer: async (output) => {
          if (ended.signal.aborted) return 'ended';
          await options.printing;
          ended.abort();
          sent.answers.push(output);
          return output ? result : 'passed';
        },
      });
    if (sent.wanted && !options.unproven) sent.prove();
    return sent;
  };
  const target = (provider, chat = chats[provider]) => ({
    instance: 'mac',
    stableId: provider,
    conversation: chat,
  });
  f.keys = (state, { provider = 'claude', chat, front = true } = {}) =>
    Array.from(
      { length: 5 },
      (_, n) => f.controls.keys(target(provider, chat), state, front)[n],
    );
  f.words = (...args) =>
    f.keys(...args).map((key) => key?.lines.join(' ') ?? '');
  f.press = async (position, state, options = {}) => {
    const { provider = 'claude', chat } = options;
    const key = options.key ?? f.keys(state, options)[position];
    const said = await f.controls.press(
      target(provider, chat),
      key.action,
      key.key,
      () => {
        if (options.refused) throw Error('Refused');
        f.writes++;
      },
    );
    await flush();
    return said;
  };
  f.status = (state, id = 'one', provider = 'claude', appStartedAt) =>
    f.controls.current(provider, {
      chat: chats[provider],
      appStartedAt,
      activity: {
        state,
        attentionId: ['ready', 'working'].includes(state) ? null : id,
      },
    }).activity.state;
  return f;
}
const decision = (sent) => sent.answers[0].hookSpecificOutput.decision;

test('Approve, Deny and Deny and stop answer the one request on screen', async () => {
  const wanted = [
    [0, { behavior: 'allow' }],
    [1, { behavior: 'deny' }],
    [4, { behavior: 'deny', interrupt: true }],
  ];
  for (const [position, expected] of wanted) {
    const f = await fixture();
    const sent = f.send('PermissionRequest');
    assert.deepEqual(f.words('approval'), [
      'Approve',
      'Deny',
      '',
      '',
      'Deny and stop',
    ]);
    const key = f.keys('approval')[position];
    assert.equal(await f.press(position, 'approval'), undefined);
    const { message, ...rest } = decision(sent);
    assert.deepEqual(rest, expected);
    assert.equal(typeof message === 'string', expected.behavior === 'deny');
    assert.equal(sent.answers.length, 1);
    await assert.rejects(f.press(position, 'approval', { key }));
    assert.equal(f.writes, 1);
  }
});

test('a request has keys only in front, in its own chat and app', async () => {
  const f = await fixture();
  const blank = ['', '', '', '', ''];
  f.send('PermissionRequest');
  assert.deepEqual(f.words('approval', { front: false }), blank);
  assert.deepEqual(f.words('approval', { chat: 'local_b' }), blank);
  f.apps[0].pid = 7;
  await f.look();
  assert.deepEqual(f.words('approval'), blank, 'the app was started again');
});

test('an answer in the app, a new turn or a timeout cancels the press', async () => {
  for (const cancel of ['end', 'UserPromptSubmit', 'Stop', 'Interrupt']) {
    const f = await fixture();
    const sent = f.send('PermissionRequest');
    const key = f.keys('approval')[0];
    if (cancel === 'end') sent.end();
    else f.send(cancel);
    assert.ok(f.changes > 0);
    assert.equal(f.words('approval')[0], '');
    await assert.rejects(f.press(0, 'approval', { key }));
    assert.ok(!sent.answers.some(Boolean));
    assert.equal(f.writes, 0);
  }
});

test('a press meant for one request cannot answer the next', async () => {
  const f = await fixture();
  f.send('PermissionRequest').end();
  const second = f.send('PermissionRequest');
  const old = f.keys('approval')[0];
  second.end();
  const third = f.send('PermissionRequest');
  await assert.rejects(f.press(0, 'approval', { key: old }));
  assert.deepEqual(third.answers, []);
  await assert.rejects(f.press(0, 'approval', { refused: true }));
  assert.deepEqual(third.answers, [], 'a refused permit sends nothing');
  await f.press(0, 'approval');
  assert.equal(decision(third).behavior, 'allow');
});

test('a second request in a chat goes straight to the app', async () => {
  const f = await fixture();
  const first = f.send('PermissionRequest');
  assert.equal(f.send('PermissionRequest').wanted, false);
  assert.equal(f.status('approval', 'second'), 'approval');
  await f.press(0, 'approval');
  assert.equal(decision(first).behavior, 'allow');
  assert.equal(f.status('approval', 'second'), 'approval', 'still waiting');
});

test('of two requests proven at the same time, the first keeps its keys', async () => {
  const f = await fixture();
  const first = f.send('PermissionRequest', {}, { unproven: true });
  const second = f.send('PermissionRequest', {}, { unproven: true });
  assert.ok(first.wanted && second.wanted);
  first.prove();
  const key = f.keys('approval')[0];
  second.prove();
  await flush();
  assert.deepEqual(second.answers, [undefined]);
  await f.press(0, 'approval', { key });
  assert.deepEqual(decision(first), { behavior: 'allow' });
});

test('a second press while the first is on its way does nothing', async () => {
  const f = await fixture();
  let printed;
  const printing = new Promise((resolve) => (printed = resolve));
  const sent = f.send('PermissionRequest', {}, { printing });
  const [approve, deny] = f.keys('approval');
  const presses = Promise.allSettled(
    [approve, approve, deny].map((key) => f.press(0, 'approval', { key })),
  );
  await flush();
  printed();
  assert.deepEqual(
    (await presses).map(({ status }) => status),
    ['fulfilled', 'rejected', 'rejected'],
  );
  assert.equal(f.writes, 1);
  assert.equal(sent.answers.length, 1);
});

test('Claude plans and ChatGPT requests are left to the app', async () => {
  const f = await fixture();
  assert.equal(
    f.send('PermissionRequest', { tool_name: 'ExitPlanMode' }).wanted,
    false,
  );
  assert.equal(
    f.send('PermissionRequest', {}, { provider: 'codex' }).wanted,
    false,
  );
  assert.deepEqual(f.words('approval', { provider: 'codex' }), [
    '',
    '',
    '',
    '',
    '',
  ]);
});

test('options answer one question with the label Claude sent', async () => {
  const f = await fixture();
  const input = question({}, 4);
  const sent = f.send('PermissionRequest', {
    tool_name: 'AskUserQuestion',
    tool_input: input,
  });
  assert.deepEqual(f.words('question'), [
    'Option 1',
    'Option 2',
    'Option 3',
    'Option 4',
    '',
  ]);
  await f.press(2, 'question');
  assert.deepEqual(decision(sent), {
    behavior: 'allow',
    updatedInput: { ...input, answers: { 'Which one?': 'Three' } },
  });
  // A key can never approve a question or answer an approval.
  const again = f.send('PermissionRequest');
  const { key } = f.keys('approval')[0];
  await assert.rejects(
    f.press(0, 'approval', { key: { action: 'option1', key } }),
  );
  assert.deepEqual(again.answers, []);
});

test('a question that needs more than one plain choice is left to the app', () => {
  assert.ok(oneQuestion(question()));
  for (const input of [
    undefined,
    {},
    question({}, 1),
    question({}, 5),
    question({ multiSelect: true }),
    question({ question: '' }),
    question({ options: [{ label: 'Same' }, { label: 'Same' }] }),
    question({ options: [{ label: 'One' }, 'Two'] }),
    { questions: [...question().questions, ...question().questions] },
  ])
    assert.equal(oneQuestion(input), undefined);
});

test('an answer that may not have arrived says so and is never repeated', async () => {
  const f = await fixture();
  const sent = f.send('PermissionRequest', {}, { result: 'unknown' });
  assert.equal(await f.press(0, 'approval'), 'Check the app');
  assert.equal(sent.answers.length, 1);
  assert.equal(f.status('approval'), 'approval');
});

test('after a request, a late second press cannot queue a message', async () => {
  const f = await fixture();
  f.send('PermissionRequest');
  await f.press(1, 'approval');
  assert.deepEqual(f.words('working'), ['', '', '', '', 'Stop next step']);
  f.now += 1500;
  assert.equal(f.words('working')[1], 'Queue');
});

test('an answered request shows Working until its tool reports', async () => {
  const f = await fixture();
  f.send('PermissionRequest');
  assert.equal(f.status('approval'), 'approval');
  await f.press(0, 'approval');
  assert.equal(f.status('approval'), 'working');
  f.send('PermissionRequest');
  assert.equal(f.status('approval', 'two'), 'approval');
});

const silent = ['', 'Queue No signal yet', '', '', 'Stop No signal yet'];
const restart = ['', 'Queue Restart ChatGPT', '', '', 'Stop Restart ChatGPT'];

test('a working chat that was not heard says why, and its keys do nothing', async () => {
  const f = await fixture();
  f.since = 5000;
  const codex = { provider: 'codex' };
  f.status('working', 'one', 'codex', 4000);
  assert.deepEqual(f.words('working', codex), restart);
  for (const [n, key] of f.keys('working', codex).entries()) {
    if (key) assert.ok(key.lines.every((line) => line.length <= 15));
    assert.equal(key?.action, undefined);
    for (const action of ['queue', 'stopNextStep'])
      await assert.rejects(
        f.press(n, 'working', { ...codex, key: { key: key?.key, action } }),
      );
  }
  assert.equal(f.writes, 0);
  for (const state of ['ready', 'done', 'error', 'approval', 'question'])
    assert.deepEqual(f.words(state, codex), ['', '', '', '', ''], state);
  // Claude loads new hooks while it is open.
  f.status('working', 'one', 'claude', 4000);
  assert.deepEqual(f.words('working'), silent);
  f.status('working', 'one', 'codex', 6000);
  assert.deepEqual(f.words('working', codex), silent, 'ChatGPT was restarted');
  f.status('working', 'one', 'codex', 4000);
  f.unreadable = true;
  assert.equal(f.status('working', 'one', 'codex', 4000), 'working');
  assert.deepEqual(f.words('working', codex), silent, 'nothing is guessed');
  f.send('UserPromptSubmit', {}, codex);
  assert.equal(f.words('working', codex)[4], 'Stop next step');
  f.enabled.codex = false;
  await f.look();
  assert.deepEqual(f.words('working', codex), ['', '', '', '', ''], 'off');
});

for (const provider of ['claude', 'codex'])
  test(`Queue sends one message at the end of a ${provider} turn`, async () => {
    const f = await fixture();
    const at = { provider };
    assert.deepEqual(f.words('working', at), silent, 'not heard');
    f.send('UserPromptSubmit', {}, at);
    assert.equal(f.words('working', at)[1], 'Queue');
    await f.press(1, 'working', at);
    assert.equal(f.words('working', at)[1], 'Queue On');
    await f.press(1, 'working', at);
    assert.equal(f.send('Stop', {}, at).wanted, false, 'it was removed');
    f.send('UserPromptSubmit', {}, at);
    await f.press(1, 'working', at);
    const sent = f.send('Stop', {}, at);
    await flush();
    assert.deepEqual(sent.answers, [
      { decision: 'block', reason: 'Run the tests next.' },
    ]);
    // The first end of the turn is not the end.
    assert.equal(f.status('done', 'one', provider), 'working');
    f.now += 60_000;
    assert.equal(f.status('done', 'one', provider), 'working');
    assert.equal(f.words('working', at)[1], 'Queue', 'once');
    assert.equal(f.send('Stop', {}, at).wanted, false);
    assert.equal(f.status('done', 'two', provider), 'done');
  });

test('an answered request does not come back while the turn ends', async () => {
  for (const event of ['Stop', 'Interrupt', 'UserPromptSubmit']) {
    const f = await fixture();
    f.send('PermissionRequest');
    f.status('approval');
    await f.press(1, 'approval');
    f.now += 60_000;
    f.send(event);
    // The status hook of the same event is slower.
    assert.equal(f.status('approval'), 'working', event);
    f.send('UserPromptSubmit');
    assert.equal(f.status('approval'), 'working', event + ', then a prompt');
    assert.equal(f.status('done', 'two'), 'done');
    assert.equal(f.status('approval', 'three'), 'approval', 'a new request');
    // If it never stores anything, the stored status counts again.
    f.now += 5000;
    assert.equal(f.status('approval'), 'approval', event);
  }
});

test('a new Done is believed even if its event never arrived here', async () => {
  const f = await fixture();
  f.send('UserPromptSubmit');
  await f.press(1, 'working');
  f.send('Stop');
  await flush();
  assert.equal(f.status('done', 'one'), 'working');
  assert.equal(f.status('done', 'two'), 'done');
});

test('a queued message is dropped with its turn', async () => {
  for (const name of [
    'Interrupt',
    'StopFailure',
    'SessionEnd',
    'UserPromptSubmit',
  ]) {
    const f = await fixture();
    f.send('UserPromptSubmit');
    const old = f.keys('working')[1];
    await f.press(1, 'working');
    f.send(name);
    await assert.rejects(f.press(1, 'working', { key: old }));
    assert.equal(f.send('Stop').wanted, false, name);
  }
  // Nor is it kept when the sender could not be proven.
  const f = await fixture();
  f.send('UserPromptSubmit');
  await f.press(1, 'working');
  assert.equal(f.send('Stop', {}, { unproven: true }).wanted, true);
  assert.equal(f.status('done'), 'done');
  f.send('UserPromptSubmit');
  assert.equal(f.send('Stop').wanted, false);
});

test('Queue without a message is dimmed and does nothing', async () => {
  const f = await fixture({ message: '' });
  f.send('UserPromptSubmit');
  const [, queue] = f.keys('working');
  assert.deepEqual(queue.lines, ['Queue', 'No message']);
  assert.equal(queue.action, undefined);
  await assert.rejects(
    f.press(1, 'working', { key: { ...queue, action: 'queue' } }),
  );
});

test('Stop next step refuses tools until the turn is over', async () => {
  for (const provider of ['claude', 'codex']) {
    const f = await fixture();
    const at = { provider };
    f.send('UserPromptSubmit', {}, at);
    assert.equal(f.send('PreToolUse', {}, at).wanted, false);
    await f.press(1, 'working', at);
    await f.press(4, 'working', at);
    assert.deepEqual(f.words('working', at), ['', '', '', '', 'Stopping']);
    for (let n = 0; n < 2; n++) {
      const sent = f.send('PreToolUse', {}, at);
      await flush();
      const { hookSpecificOutput, ...rest } = sent.answers[0];
      assert.equal(hookSpecificOutput.permissionDecision, 'deny');
      assert.equal(rest.continue, provider === 'claude' ? false : undefined);
    }
    // Claude says nothing when a hook ends its turn. Codex does.
    assert.equal(
      f.status('working', 'one', provider),
      provider === 'claude' ? 'ready' : 'working',
    );
    assert.equal(f.send('Stop', {}, at).wanted, false, 'nothing is queued');
    f.send('UserPromptSubmit', {}, at);
    assert.equal(f.send('PreToolUse', {}, at).wanted, false);
    assert.equal(f.status('working', 'one', provider), 'working');
  }
});

test('a finished turn has no keys while its status still says Working', async () => {
  for (const provider of ['claude', 'codex'])
    for (const name of ['Stop', 'Interrupt', 'SessionEnd'])
      for (const next of ['UserPromptSubmit', 'PreToolUse', 'nothing']) {
        const f = await fixture();
        const at = { provider };
        f.send('UserPromptSubmit', {}, at);
        await f.press(4, 'working', at);
        f.send(name, {}, at);
        assert.deepEqual(f.words('working', at), ['', '', '', '', '']);
        // Without a stored status, Working counts again after a while.
        if (next === 'nothing') f.now += 5000;
        else f.send(next, {}, at);
        assert.equal(f.words('working', at)[4], 'Stop next step', next);
      }
});

test('a Claude turn ended here is stored as over, unless a new one began', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const again of [false, true]) {
    const f = await fixture();
    f.send('PermissionRequest');
    f.status('approval');
    await f.press(4, 'approval');
    assert.equal(f.status('approval'), 'ready');
    if (again) f.send('UserPromptSubmit');
    t.mock.timers.tick(1500);
    assert.deepEqual(f.settled, again ? [] : [['claude', thread]]);
  }
});

test('nothing listens or answers without consent', async () => {
  const f = await fixture();
  const sent = f.send('PermissionRequest');
  const [approve] = f.keys('approval');
  f.enabled.claude = false;
  await assert.rejects(f.press(0, 'approval', { key: approve }));
  await f.look();
  assert.deepEqual(sent.answers, [undefined], 'the app decides');
  assert.equal(f.send('PermissionRequest').wanted, false);
  assert.equal(f.closed, 0, 'ChatGPT still uses it');
  f.enabled.codex = false;
  await f.look();
  assert.equal(f.closed, 1);
  f.enabled.claude = true;
  f.broken = true;
  await f.look();
  const closed = ['', 'Queue Not connected', '', '', 'Stop Not connected'];
  assert.deepEqual(f.words('working'), closed);
  assert.deepEqual(f.words('ready'), ['', '', '', '', '']);
  f.broken = false;
  await f.look();
  assert.equal(f.opened, 3);
  f.send('UserPromptSubmit');
  assert.equal(f.words('working')[4], 'Stop next step');
});

test('a reply permit names one chat, action and request, once', () => {
  const current = {
    visible: true,
    scope: 'mac',
    visibility: 0,
    generation: 1,
    backendKey: 'mac',
    page: 0,
    stamp: '1',
  };
  const target = {
    instance: 'mac',
    stableId: 'claude',
    conversation: 'local_a',
  };
  const context = {
    ...current,
    target,
    action: 'approve',
    verificationKey: 'one',
    armedAt: 0,
  };
  const guards = new GuardPipeline(() => current);
  const input = {
    kind: 'providerMutation',
    method: 'approve',
    verificationKey: 'one',
  };
  for (const [on, wrong] of [
    [{ ...target, conversation: 'local_b' }, input],
    [target, { ...input, method: 'deny' }],
    [target, { ...input, verificationKey: 'two' }],
    [target, { ...input, verificationKey: undefined }],
    [target, { kind: 'focus', verificationKey: 'approve' }],
    [target, { ...input, kind: 'keys' }],
  ]) {
    const permit = guards.issue(context, target, 1);
    assert.throws(() => guards.consume(permit, on, 1, wrong));
    assert.throws(() => guards.consume(permit, target, 1, input));
  }
  for (const changed of [
    { verificationKey: undefined },
    { action: 'anything' },
    { target: { ...target, conversation: 'local_b' } },
  ])
    assert.throws(() => guards.issue({ ...context, ...changed }, target, 1));
  const app = { instance: 'mac', stableId: 'claude' };
  assert.throws(() => guards.issue({ ...context, target: app }, app, 1));
  const linux = { ...current, scope: 'omarchy' };
  assert.throws(() =>
    new GuardPipeline(() => linux).issue(
      { ...context, scope: 'omarchy' },
      target,
      1,
    ),
  );
  const permit = guards.issue(context, target, 1);
  guards.consume(permit, target, 1, input);
  assert.throws(() => guards.consume(permit, target, 1, input));
});

test('Claude in a terminal shares the socket and nothing else', async () => {
  const seen = [];
  const terminal = {
    enabled: false,
    wants: ({ name }) => (seen.push(name), true),
    request: ({ name }) => seen.push(name + ' proven'),
  };
  const f = await fixture({ terminal });
  f.enabled = { claude: false, codex: false };
  await f.look();
  assert.deepEqual([f.opened, f.closed], [1, 1]);
  terminal.enabled = true;
  await f.look();
  assert.equal(f.opened, 2, 'it needs no desktop chat');
  const event = {
    provider: 'claude',
    name: 'PermissionRequest',
    session: thread,
    terminal: { at: 1, helper: false },
    raw: Buffer.from('{}'),
  };
  assert.equal(f.ports.wants(event), true);
  f.ports.request(event);
  assert.deepEqual(seen, ['PermissionRequest', 'PermissionRequest proven']);
  f.enabled = { claude: true, codex: true };
  await f.look();
  f.ports.wants({ ...event, name: 'UserPromptSubmit', chat: 'local_a' });
  assert.equal(f.words('working')[1], 'Queue No signal yet', 'no chat heard');
  terminal.enabled = false;
  f.enabled = { claude: false, codex: false };
  await f.look();
  assert.equal(f.closed, 2);
  const plain = await fixture();
  assert.equal(plain.ports.wants(event), false);
});
