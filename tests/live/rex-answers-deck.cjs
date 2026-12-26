const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { openControlSocket } = require('../../src/mac/control-socket');
const { MacControls } = require('../../src/mac/controls');
const { TerminalRequests } = require('../../src/mac/terminal-requests');
const { at, senderCheck, setup } = require('./mac-desktop/controls.cjs');

const APPROVE = 0,
  DENY = 1,
  OPTION_2 = 1,
  LAST = 4;

/** The Rex profile's part of the plugin, with the hook built for this run. */
function answers(control) {
  const machine = { controls: control };
  const said = [],
    asked = [];
  let hook;
  const terminal = new TerminalRequests(
    () => !!hook?.enabled(),
    () => controls.follow(),
  );
  const controls = new MacControls({
    enabled: () => false,
    since: () => undefined,
    message: () => '',
    settle() {},
    terminal,
    open: (ports) =>
      openControlSocket(at(machine).socket, {
        ...ports,
        check: senderCheck(machine),
        request: (request) => {
          asked.push(1);
          return ports.request({
            ...request,
            async answer(output) {
              const result = await request.answer(output);
              if (output) said.push(result);
              return result;
            },
          });
        },
      }),
  });
  return {
    mac: {
      claudeRequests: { rex: terminal.profile() },
      controls: { claude: { enabled: () => !!hook?.enabled() } },
    },
    async check(options) {
      // Only this disposable folder's settings run the hook.
      const settings = path.join(options.repo, '.claude/settings.local.json');
      const target = setup(
        { ...machine, hookFiles: { claude: settings } },
        'claude',
      );
      target.preview(true);
      target.apply();
      hook = target;
      try {
        await steps({ ...options, said, asked, settings });
      } finally {
        target.preview(false);
        target.apply();
        await controls.close();
      }
    },
  };
}

async function steps({
  app,
  runtime,
  snapshot,
  alerts,
  companion,
  pane,
  repo,
  command,
  resize,
  metadata,
  show,
  sent,
  said,
  asked,
  settings,
}) {
  const route = ['-s', pane.topology.session_id, '-b', pane.block];
  const rules = fs.readFileSync(settings, 'utf8');
  const row = () =>
    snapshot()
      .keys.slice(10)
      .map(({ labels }) => labels.join(' '));
  const state = () =>
    runtime.bridge.navigationAgents?.find(({ app }) => app === 'claude-code')
      ?.state;
  /** How far the run came, in counts and names only: never Claude's text. */
  function progress() {
    const files = fs.readdirSync(repo).filter((name) => /^trial-/.test(name));
    const tools = transcript()
      .flatMap(({ message }) =>
        Array.isArray(message?.content) ? message.content : [],
      )
      .filter(({ type }) => type === 'tool_use').length;
    return `hook requests: ${asked.length}, tool calls: ${tools}, files: ${JSON.stringify(files)}`;
  }
  async function until(check, what, timeout = 60_000) {
    const end = Date.now() + timeout;
    for (;;) {
      await runtime.refresh(true, true);
      if (await check()) return;
      if (Date.now() > end)
        throw Error(
          `${what} was not seen. Row: ${JSON.stringify(row())}, state: ${state()}, ${progress()}`,
        );
      await delay(250);
    }
  }
  const shows = (...heads) => {
    const now = row();
    return heads.every((head, column) =>
      head ? now[column].startsWith(head) : !now[column],
    );
  };
  const approval = () => shows('Approve', 'Deny', '', '', 'Deny and stop');
  const inRex = () => shows('Answer in Rex', '', '', '', '');
  const idle = () => ['idle', 'done'].includes(state());
  const made = (name) => fs.existsSync(path.join(repo, name));
  /** What this test types itself, as a person would in Rex. */
  function type(verb, value) {
    pane.assertOwnedPane();
    command([verb, ...route, value]);
  }
  async function ask(text) {
    await until(idle, 'A ready Claude');
    await delay(1000);
    type('send', text);
    await delay(700);
    type('send-key', 'enter');
  }
  const bash = (script) =>
    ask(
      `Run exactly this with the Bash tool, once: ${script} . If it is refused, do not try again and reply only with REFUSED.`,
    );
  /** One tap. Returns whether the deck refused it. */
  async function press(column, during) {
    const context = String(10 + column);
    const armed = runtime.keys.get(context).presented?.armedAt ?? 0;
    await delay(Math.max(0, armed - Date.now()) + 20);
    alerts.length = 0;
    app.receive({ event: 'keyDown', context });
    app.receive({ event: 'keyUp', context });
    during?.();
    await app.settled();
    return alerts.length > 0;
  }
  async function answer(column) {
    const before = said.length;
    assert.equal(await press(column), false, 'The press was refused');
    assert.deepEqual(said.slice(before), ['printed']);
    assert.deepEqual(row(), ['', '', '', '', ''], 'Row three clears');
  }
  async function refuse(column, during) {
    const before = said.length;
    assert.equal(
      await press(column, during),
      true,
      'The press was not refused',
    );
    assert.equal(said.length, before);
  }
  /** Claude's own transcript in the disposable home. */
  function transcript() {
    const root = path.join(repo, '../home/.claude/projects');
    if (!fs.existsSync(root)) return [];
    return fs
      .readdirSync(root, { recursive: true })
      .filter((name) => String(name).endsWith('.jsonl'))
      .flatMap((name) =>
        fs.readFileSync(path.join(root, String(name)), 'utf8').split('\n'),
      )
      .filter(Boolean)
      .map((line) => JSON.parse(line));
  }
  const replied = (word) =>
    transcript().some(
      ({ type, message }) =>
        type === 'assistant' &&
        Array.isArray(message?.content) &&
        message.content.some((part) => part.text?.trim().startsWith(word)),
    );
  const passed = (step) => console.log('# pass ' + step);

  await bash('touch trial-1');
  await until(approval, 'Approval keys');
  await answer(APPROVE);
  await until(() => made('trial-1') && idle(), 'The approved command');
  passed('Approve');

  await bash('touch trial-2');
  await until(approval, 'A second request, so no rule was added');
  assert.equal(fs.readFileSync(settings, 'utf8'), rules);
  await answer(DENY);
  await until(() => idle() && replied('REFUSED'), 'The rest of the turn');
  assert(!made('trial-2'));
  passed('No new rule, and Deny lets Claude go on');

  if (!metadata) {
    await bash('touch trial-3');
    await until(approval, 'Approval keys');
    await answer(LAST);
    await until(idle, 'The end of the turn');
    assert(!made('trial-3'));
    passed('Deny and stop');

    await ask(
      'Use AskUserQuestion once for one single-choice question with exactly these options: Red, Blue, Green. No previews. Then reply only with the chosen colour.',
    );
    await until(
      () => shows('Option 1', 'Option 2', 'Option 3', '', ''),
      'Option keys',
    );
    const question = transcript()
      .flatMap(({ message }) =>
        Array.isArray(message?.content) ? message.content : [],
      )
      .findLast(({ name }) => name === 'AskUserQuestion');
    const second = question.input.questions[0].options[1].label;
    await answer(OPTION_2);
    await until(() => idle() && replied(second), 'The second option');
    passed('Option 2');

    await bash('touch trial-4');
    await until(approval, 'Approval keys');
    type('send-key', 'enter');
    await delay(150);
    // The key is refused, or it has already cleared and does nothing.
    const before = said.length;
    if (!(await press(DENY))) assert.equal(row()[DENY], '');
    assert.equal(said.length, before);
    await until(() => made('trial-4') && idle(), 'The answer given in Rex');
    passed('A press after an answer in Rex sends nothing');

    await bash('touch trial-5');
    await until(approval, 'Approval keys');
    await refuse(APPROVE, () => show(companion));
    show(pane);
    app.receive({ event: 'keyDown', context: '0' });
    app.receive({ event: 'keyUp', context: '0' });
    await app.settled();
    await until(approval, 'Approval keys after the pane came back');
    passed('A press is refused once another pane shows');
    resize({ columns: 132, rows: 14 });
    await until(inRex, 'No answer keys in a small pane');
    resize({ columns: 132, rows: 48 });
    await until(approval, 'Approval keys in the large pane');
    await answer(LAST);
    await until(idle, 'The end of the turn');
    assert(!made('trial-5'));
    passed('A small pane has no answer keys');

    await ask(
      'Use the Write tool once to create trial-6.txt with the word hello.',
    );
    await until(inRex, 'Answer in Rex for a new file');
    await press(APPROVE);
    type('send-key', 'escape');
    await until(idle, 'The end of the turn');
    assert(!made('trial-6.txt'));
    passed('A new file is answered in Rex');
  }

  await bash('sleep 25 && touch trial-7');
  await until(approval, 'Approval keys');
  assert.deepEqual(sent(), { writes: 0, escapes: 0 });
  await answer(APPROVE);
  const since = Date.now();
  await until(
    () => row()[LAST] === 'Interrupt running',
    'Interrupt after the answer',
    15_000,
  );
  console.log(`# Interrupt came back after ${Date.now() - since} ms`);
  assert.equal(await press(LAST), false, 'Interrupt was refused');
  assert.deepEqual(sent(), { writes: 1, escapes: 1 });
  await until(idle, 'The interrupted turn');
  assert(!made('trial-7'));
  passed('Interrupt comes back after an answer');

  await bash('touch trial-8');
  await until(approval, 'Approval keys');
  const before = said.length;
  app.receive({
    event: 'sendToPlugin',
    context: '10',
    payload: { kind: 'preferences', preferences: { claudeEnabled: false } },
  });
  await until(() => row()[0] === 'Check Rex Enable Claude', 'Consent off');
  assert.equal(state(), 'blocked', 'Claude still asks in Rex');
  assert.equal(said.length, before);
  type('send-key', 'escape');
  await until(idle, 'The end of the turn');
  assert(!made('trial-8'));
  assert.deepEqual(sent(), { writes: 1, escapes: 1 });
  assert.equal(fs.readFileSync(settings, 'utf8'), rules);
  passed('Without consent Claude is answered in Rex');
}
module.exports = { answers };
