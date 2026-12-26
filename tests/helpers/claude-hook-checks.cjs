'use strict';
// Answers a sandboxed Claude through DeckShep's own hook code: the settings it
// writes, its socket, the search for the Claude that ran the hook, and the request
// that belongs to what Claude shows. Only the hook program and the check of the
// program itself are made up, because both need macOS.
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const {
  claudeAnswer,
  claudeAskFits,
} = require('../../src/agents/claude/permission-request');
const { controlPlan } = require('../../src/app/control-setup');
const { openControlSocket } = require('../../src/mac/control-socket');
const { TerminalRequests } = require('../../src/mac/terminal-requests');
const { processes, terminalWorker } = require('../../src/mac/workers');

/** What the plugin does for Claude in Rex, without Rex and the deck. */
async function openHook() {
  const folder = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-hook-')),
  );
  const file = path.join(folder, 'controls/hook.sock');
  const terminal = new TerminalRequests(() => true);
  const requests = terminal.profile();
  const found = [];
  let asked = 0;
  requests.allow(true);
  const server = await openControlSocket(file, {
    wants(event) {
      if (event.name === 'PermissionRequest') asked++;
      return terminal.wants(event);
    },
    check: async () => {
      // The newest stand-in belongs to the event that is being checked.
      const facts = await processes();
      const [program] = running(file).toSorted((a, b) => b - a);
      const sender = terminalWorker('claude', program, facts);
      if (!sender) throw Error('No Claude above the hook');
      found.push(sender.worker);
      requests.follow([sender.worker.pid]);
      return sender;
    },
    request: (request) => terminal.request(request),
  });
  const command = [
    process.execPath,
    path.join(__dirname, '../fixtures/claude-hook.cjs'),
    'claude',
    file,
  ]
    .map((part) => `'${part}'`)
    .join(' ');
  const now = (claude) => {
    const { pid, status, statusUpdatedAt, sessionId } =
      claude.registration() ?? {};
    const since = status === 'waiting' ? statusUpdatedAt : undefined;
    const start = found.at(-1)?.start;
    return {
      since,
      held: since && requests.find({ pid, start, session: sessionId, since }),
    };
  };
  return {
    asked: () => asked,
    now,
    settings: controlPlan('claude', {}, { add: command, remove: [] }),
    /** The request that Claude shows now, once its own record says so. */
    async shown(claude) {
      for (let n = 0; n < 200; n++) {
        const { held } = now(claude);
        if (held) return held;
        await delay(25);
      }
      throw Error('The hook brought no request');
    },
    async close() {
      await server.close();
      fs.rmSync(folder, { recursive: true, force: true });
    },
  };
}
/** The processes that were started with this path. macOS has no /proc. */
const running = (file) =>
  execFileSync('/bin/ps', ['-x', '-ww', '-o', 'pid=,args='], {
    encoding: 'utf8',
  })
    .split('\n')
    .filter((line) => line.includes(file))
    .map((line) => Number.parseInt(line, 10));

const bash = (command) => ({
  tool: 'Bash',
  input: { command, description: 'Create a file' },
});
const lines = (count) =>
  Array.from({ length: count }, (_, n) => 'touch file-' + n).join('\n');
const question = (description) => ({
  tool: 'AskUserQuestion',
  input: {
    questions: [
      {
        question: 'Which colour?',
        header: 'Colour',
        multiSelect: false,
        options: ['Red', 'Blue', 'Green', 'Grey'].map((label) => ({
          label,
          description,
        })),
      },
    ],
  },
});
const shows = (text) => (view) => view.text.includes(text);
async function go(claude) {
  claude.paste('Go');
  await claude.until(({ text }) => /^❯\sGo\s*$/m.test(text), 'typed message');
  claude.press('enter');
}
/** One answer from the deck, and what Claude then did. */
const answered = (turns, action, after) => ({
  hook: true,
  turns,
  async press(claude, _step, hook) {
    await go(claude);
    const held = await hook.shown(claude);
    assert.equal(await held.answer(claudeAnswer(held.ask, action)), 'printed');
    await after(claude);
  },
});
const result = (claude) => JSON.stringify(claude.api.results[0]);
const said = (text) => (claude) => claude.until(shows(text), text);

/** The tallest request of each kind that DeckShep answers in this pane. */
function fits(rows, columns, tool, make) {
  return {
    hook: true,
    rows,
    columns,
    turns: [make(tallest(rows, columns, tool, make))],
    async press(claude, _step, hook) {
      await go(claude);
      const held = await hook.shown(claude);
      assert.equal(claudeAskFits(held.ask, { rows, columns }), true);
      const { text } = await claude.until(shows('esc to cancel'), 'request');
      assert.doesNotMatch(text, /more lines?\b/, 'Claude cut the request');
    },
  };
}
const suggestions = [
  { type: 'addDirectories', directories: ['x'.repeat(60)], destination: 's' },
  { type: 'setMode', mode: 'acceptEdits', destination: 'session' },
];
function tallest(rows, columns, tool, make) {
  let size = 0;
  const kind = tool === 'AskUserQuestion' ? 'question' : 'approval';
  for (let next = 1; next < 2000; next++) {
    const { input } = make(next);
    if (claudeAskFits({ kind, tool, input, suggestions }, { rows, columns }))
      size = next;
    else break;
  }
  assert.ok(size, 'Nothing fits');
  return size;
}
const fetch = (count) => ({
  tool: 'WebFetch',
  input: { url: 'https://example.test/', prompt: 'word '.repeat(count) },
});
const note = (count) => bash(`cat > note <<'END'\n${lines(count)}\nEND`);
const wide = (count) => bash('touch ' + 'long-name '.repeat(count));
const paths = (count) => bash('touch ' + `${'p'.repeat(50)} `.repeat(count));

const hookChecks = {
  'hook approve': answered([bash('touch a')], 'approve', async (claude) => {
    await claude.until(() => claude.api.results.length, 'result');
    assert.doesNotMatch(result(claude), /"is_error":true/);
  }),
  'hook deny': answered(
    [bash('touch a'), { text: 'Going on without it.' }],
    'deny',
    said('Going on without it.'),
  ),
  'hook deny and stop': answered(
    [bash('touch a'), { text: 'This must not appear.' }],
    'denyAndStop',
    async (claude) => {
      await claude.until(shows('? for shortcuts'), 'prompt', { quiet: 1000 });
      assert.equal(claude.api.results.length, 0, 'The turn went on');
    },
  ),
  'hook option': answered([question('A colour')], 'option2', async (claude) => {
    await claude.until(() => claude.api.results.length, 'answer');
    assert.match(result(claude), /Blue/);
  }),
  // An answer in the terminal does not end the hook that waits.
  'hook after terminal': {
    hook: true,
    turns: [bash('touch a'), bash('touch b')],
    async press(claude, _step, hook) {
      await go(claude);
      const first = await hook.shown(claude);
      await claude.until(shows('esc to cancel'), 'request');
      // Requests that come within a moment of each other are left to Claude.
      await delay(1500);
      claude.press('enter');
      await claude.until(() => claude.api.results.length, 'result');
      let second;
      do second = await hook.shown(claude);
      while (second.id === first.id);
      assert.equal(first.ended.aborted, true);
      assert.equal(second.ask.input.command, 'touch b');
      const answer = claudeAnswer(second.ask, 'approve');
      assert.equal(await second.answer(answer), 'printed');
      await claude.until(() => claude.api.results.length === 2, 'result');
    },
  },
  // A helper agent and the main one ask at once. Nothing says whose request is on
  // screen, and Claude keeps one time until both are answered.
  'hook helper': {
    hook: true,
    turns: [
      {
        tool: 'Agent',
        input: {
          description: 'Help',
          prompt: 'Help',
          subagent_type: 'general-purpose',
          run_in_background: true,
        },
      },
      bash('touch a'),
      bash('touch b'),
    ],
    async press(claude, _step, hook) {
      await go(claude);
      const dialog = ({ text }) => /^ touch [ab]\s*$/m.exec(text)?.[0].trim();
      const blank = async () => {
        for (let n = 0; n < 20; n++) {
          assert.equal(hook.now(claude).held, undefined);
          await delay(25);
        }
        return hook.now(claude).since;
      };
      await claude.until(
        (view) => hook.asked() > 1 && dialog(view),
        'requests',
      );
      const first = dialog(claude.view());
      const since = await blank();
      assert.ok(since, 'Claude does not say that it waits');
      claude.press('enter');
      await claude.until((view) => {
        const next = dialog(view);
        return next && next !== first;
      }, 'second request');
      assert.equal(await blank(), since, 'Claude noted a new time');
    },
  },
  'hook fits 32': fits(32, 100, 'Bash', note),
  'hook fits 60': fits(60, 140, 'Bash', note),
  'hook fits narrow': fits(40, 70, 'Bash', note),
  'hook fits wide': fits(40, 100, 'Bash', wide),
  // Each path takes more than half a row, so most rows end early.
  'hook fits paths': fits(40, 100, 'Bash', paths),
  'hook fits fetch': fits(40, 100, 'WebFetch', fetch),
  'hook fits question': fits(26, 100, 'AskUserQuestion', (n) =>
    question('word '.repeat(n)),
  ),
};
module.exports = { hookChecks, openHook };
