const { test } = require('node:test');
const assert = require('node:assert/strict');
const { TerminalRequests } = require('../../src/mac/terminal-requests');

const uuid = (n) => `0000000${n}-0000-4000-8000-000000000001`;
const NOW = 1_000_000;
/** Claude's terminal requests, with the socket and the sender check made up. */
function fixture() {
  const f = { hooks: true, changes: 0, consents: 0 };
  f.route = new TerminalRequests(
    () => {
      if (f.hooks === 'broken') throw Error('Unreadable');
      return f.hooks;
    },
    () => f.consents++,
  );
  f.requests = f.route.profile();
  f.requests.listen((_event, pid) => {
    assert.equal(pid, 7);
    f.changes++;
  });
  f.requests.allow(true);
  f.requests.follow([7]);
  f.send = (name, options = {}) => {
    const { session = uuid(1), at = NOW, helper = false, pid = 7 } = options;
    const event = {
      provider: 'claude',
      name,
      session,
      terminal: { at, helper },
      raw: Buffer.from(
        JSON.stringify({
          tool_name: options.tool ?? 'Bash',
          tool_input: { command: 'touch a' },
        }),
      ),
    };
    const ended = new AbortController();
    const sent = {
      answers: [],
      wanted: f.route.wants(event),
      end: () => ended.abort(),
      prove: () =>
        f.route.request({
          ...event,
          sender: { worker: { pid, start: '5' } },
          ended: ended.signal,
          answer: async (output) => {
            if (ended.signal.aborted) return 'ended';
            ended.abort();
            sent.answers.push(output);
            return output ? 'printed' : 'passed';
          },
        }),
    };
    if (sent.wanted && !options.unproven) sent.prove();
    return sent;
  };
  f.ask = (options) => f.send('PermissionRequest', options);
  f.find = (fields) =>
    f.requests.find({
      pid: 7,
      start: '5',
      session: uuid(1),
      since: NOW - 50,
      ...fields,
    });
  return f;
}
const passed = [undefined];

test('a held request belongs to one process, session and wait', async () => {
  const f = fixture();
  const sent = f.ask();
  assert.ok(f.changes);
  const found = f.find();
  assert.equal(found.ask.kind, 'approval');
  assert.equal(f.find().id, found.id);
  for (const other of [
    { pid: 8 },
    { start: '6' },
    { session: uuid(2) },
    // Claude began to wait for something else, before or after this request.
    { since: NOW - 3001 },
    { since: NOW + 1001 },
  ])
    assert.equal(f.find(other), undefined, JSON.stringify(other));
  assert.ok(f.find({ since: NOW - 3000 }));
  assert.ok(f.find({ since: NOW + 1000 }));
  assert.equal(await found.answer({ a: 1 }), 'printed');
  assert.deepEqual(sent.answers, [{ a: 1 }]);
  assert.equal(f.find(), undefined);
  assert.equal(await found.answer({ a: 2 }), 'ended');
});

test('without consent or a key of its own, Claude is not held at all', () => {
  const f = fixture();
  assert.deepEqual(f.ask({ pid: 8 }).answers, passed, 'another terminal');
  f.requests.allow(false);
  assert.equal(f.requests.enabled, false);
  assert.equal(f.ask().wanted, false);
  f.requests.allow(true);
  for (const hooks of [false, 'broken']) {
    f.hooks = true;
    const held = f.ask();
    assert.ok(f.find());
    f.hooks = hooks;
    assert.equal(f.requests.enabled, false);
    assert.deepEqual(held.answers, passed);
    assert.equal(f.ask().wanted, false);
  }
  // Consent that ends while the sender is checked.
  f.hooks = true;
  const late = f.ask({ unproven: true });
  f.requests.allow(false);
  late.prove();
  assert.deepEqual(late.answers, passed);
  assert.equal(f.find(), undefined);
});

test('the next event of the same Claude ends its request', () => {
  for (const name of [
    'Stop',
    'StopFailure',
    'Interrupt',
    'UserPromptSubmit',
    'SessionEnd',
    'PermissionRequest',
  ]) {
    const f = fixture();
    const held = f.ask();
    // Another tool may start meanwhile, and another session does not matter.
    assert.equal(f.send('PreToolUse').wanted, false);
    f.send(name, { session: uuid(2), unproven: true });
    assert.ok(f.find(), name);
    f.send(name, { at: NOW + 60_000, unproven: true });
    assert.equal(f.find(), undefined, name);
    assert.deepEqual(held.answers, passed, name);
  }
  const f = fixture();
  f.ask().end();
  assert.equal(f.find(), undefined, 'the hook went away');
});

test('requests that came together are left to Claude', () => {
  const f = fixture();
  const first = f.ask();
  const second = f.ask({ at: NOW + 20 });
  // Nothing says which of the two is on screen.
  assert.deepEqual(first.answers, passed);
  assert.equal(f.find(), undefined);
  // Claude's note of the first one can be up to a second late.
  for (const late of [200, 251, 300, 900, 1020])
    assert.equal(f.find({ since: NOW + late }), undefined, String(late));
  assert.deepEqual(second.answers, []);
  // One that only Claude can answer counts too.
  const plan = fixture();
  assert.equal(plan.ask({ tool: 'ExitPlanMode' }).wanted, false);
  plan.ask({ at: NOW + 20 });
  assert.equal(plan.find(), undefined);
  // The first was answered in the terminal, and the second came later.
  const later = fixture();
  later.ask();
  later.ask({ at: NOW + 1900 });
  assert.equal(later.find(), undefined);
  assert.ok(later.find({ since: NOW + 1850 }));
  // A newer request can overtake the sender check of an older one.
  const slow = fixture();
  const old = slow.ask({ unproven: true });
  slow.ask({ at: NOW + 5000 });
  old.prove();
  assert.deepEqual(old.answers, passed);
  assert.ok(slow.find({ since: NOW + 4950 }));
});

test('after a request of a helper agent, the keys wait for the next prompt', () => {
  const f = fixture();
  const held = f.ask();
  assert.equal(f.ask({ helper: true, at: NOW + 10 }).wanted, false);
  assert.deepEqual(held.answers, passed);
  assert.equal(f.find(), undefined);
  // Its dialog may still be on screen, so the main agent's request is unsure.
  assert.equal(f.ask({ at: NOW + 60_000 }).wanted, false);
  f.send('Stop', { at: NOW + 70_000 });
  assert.equal(f.ask({ at: NOW + 80_000 }).wanted, false);
  // Other events of a helper change nothing.
  f.send('UserPromptSubmit', { at: NOW + 90_000 });
  f.ask({ at: NOW + 100_000 });
  f.send('Stop', { helper: true });
  assert.ok(f.find({ since: NOW + 99_950 }));
  // A helper can also ask while the sender is checked.
  const slow = fixture();
  const main = slow.ask({ unproven: true });
  slow.ask({ helper: true });
  main.prove();
  assert.deepEqual(main.answers, passed);
});

test('a helper that still waits keeps the keys off after another one reports', () => {
  // As Claude Code 2.1.358 sent them: two helpers ask, the first is answered and
  // reports, and the main agent asks while the second one is on screen.
  const f = fixture();
  f.ask({ helper: true });
  f.ask({ helper: true, at: NOW + 1 });
  f.send('UserPromptSubmit', { at: NOW + 1000 });
  f.ask({ at: NOW + 1100 });
  assert.equal(f.find({ since: NOW + 7 }), undefined);
  // All were answered, and Claude began to wait anew.
  f.ask({ at: NOW + 9000 });
  assert.ok(f.find({ since: NOW + 8950 }));
});

test('old sessions are forgotten, but not one that waits', () => {
  const f = fixture();
  f.ask();
  for (let n = 0; n < 500; n++) f.send('Stop', { session: 'other-' + n });
  assert.ok(f.find());
});

test('two requests in the same millisecond are never told apart', () => {
  for (const order of [
    [0, 1],
    [1, 0],
  ]) {
    const f = fixture();
    const sent = [f.ask({ unproven: true }), f.ask({ unproven: true })];
    for (const index of order) sent[index].prove();
    assert.equal(f.find(), undefined);
    assert.deepEqual(sent[0].answers, passed, 'the older one is let go');
  }
});
