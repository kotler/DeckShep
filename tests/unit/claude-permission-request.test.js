const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  claudeAnswer,
  claudeAskFits,
  readClaudeAsk,
} = require('../../src/agents/claude/permission-request');
const { rexAnswers } = require('../../src/domain/chat-replies');

const event = (tool_name, tool_input, fields) =>
  Buffer.from(JSON.stringify({ tool_name, tool_input, ...fields }));
const bash = (command, fields) =>
  readClaudeAsk(event('Bash', { command }, fields));
const question = (option = {}, count = 2) => ({
  questions: [
    {
      question: 'Which one?',
      header: 'Pick',
      multiSelect: false,
      options: ['One', 'Two', 'Three', 'Four']
        .slice(0, count)
        .map((label) => ({ label, description: 'About it', ...option })),
    },
  ],
});
const lines = (count) =>
  Array.from({ length: count }, (_, n) => 'touch file-' + n).join('\n');
const pane = { rows: 40, columns: 100 };

test('each answer is the documented decision for that one request', () => {
  const decision = (ask, action) =>
    claudeAnswer(ask, action)?.hookSpecificOutput.decision;
  const ask = bash('touch a');
  assert.deepEqual(decision(ask, 'approve'), { behavior: 'allow' });
  const { behavior, interrupt } = decision(ask, 'deny');
  assert.deepEqual([behavior, interrupt], ['deny', undefined]);
  assert.equal(decision(ask, 'denyAndStop').interrupt, true);
  const input = question();
  const asked = readClaudeAsk(event('AskUserQuestion', input));
  assert.deepEqual(decision(asked, 'option2'), {
    behavior: 'allow',
    updatedInput: { ...input, answers: { 'Which one?': 'Two' } },
  });
  // Nothing in an answer can add a rule or change the mode.
  for (const action of rexAnswers)
    for (const each of [ask, asked])
      assert.doesNotMatch(
        JSON.stringify(claudeAnswer(each, action) ?? ''),
        /updatedPermissions|setMode|addRules/,
      );
  assert.equal(claudeAnswer(ask, 'option1'), undefined);
  assert.equal(claudeAnswer(asked, 'approve'), undefined);
  assert.equal(claudeAnswer(asked, 'option3'), undefined);
  assert.equal(readClaudeAsk(event('ExitPlanMode', {})), undefined);
});

test('a request that the pane may cut off does not fit', () => {
  assert.equal(claudeAskFits(bash(lines(20)), pane), true);
  assert.equal(claudeAskFits(bash(lines(21)), pane), false);
  assert.equal(claudeAskFits(bash(lines(4)), { rows: 24, columns: 100 }), true);
  assert.equal(
    claudeAskFits(bash(lines(5)), { rows: 24, columns: 100 }),
    false,
  );
  // One long line wraps, and wide characters wrap sooner.
  assert.equal(claudeAskFits(bash('x'.repeat(67 * 20)), pane), true);
  assert.equal(claudeAskFits(bash('x'.repeat(67 * 20 + 1)), pane), false);
  assert.equal(claudeAskFits(bash('字'.repeat(67 * 10 + 1)), pane), false);
  assert.equal(claudeAskFits(bash('\t'.repeat(200)), pane), false);
  // Words just over half a row leave the rest of it empty.
  const words = (count) => bash(Array(count).fill('x'.repeat(40)).join(' '));
  assert.equal(claudeAskFits(words(20), pane), true);
  assert.equal(claudeAskFits(words(21), pane), false);
  // A longer word starts on a row of its own and fills the next ones.
  const long = 'a ' + 'x'.repeat(67 * 19);
  assert.equal(claudeAskFits(bash(long), pane), true);
  assert.equal(claudeAskFits(bash(long + 'x'), pane), false);
  assert.equal(claudeAskFits(bash('a\r'.repeat(21)), pane), false);
  // The other choices can wrap as well.
  const suggested = { permission_suggestions: ['x'.repeat(600)] };
  assert.equal(claudeAskFits(bash(lines(12), suggested), pane), false);
  for (const size of [
    { rows: 40, columns: 60 },
    { rows: NaN, columns: 100 },
    { rows: 40, columns: NaN },
  ])
    assert.equal(claudeAskFits(bash('touch a'), size), false);
});

test('only requests whose dialog shows all of it are answered', () => {
  const fits = (tool, input) =>
    claudeAskFits(readClaudeAsk(event(tool, input)), pane);
  // Their dialog also shows lines of the file, which can be many or long.
  const edit = { file_path: '/a', old_string: 'a', new_string: 'b' };
  assert.equal(fits('Edit', edit), false);
  assert.equal(fits('Write', { file_path: '/a', content: 'a' }), false);
  assert.equal(fits('Read', { file_path: '/a' }), true);
  const url = 'https://example.test/';
  assert.equal(fits('WebFetch', { url, prompt: 'Sum it up' }), true);
  assert.equal(
    fits('Bash', { command: 'a', dangerouslyDisableSandbox: true }),
    false,
  );
  for (const tool of ['mcp__demo__send', 'NotebookEdit', 'toString', 'Later'])
    assert.equal(fits(tool, {}), false, tool);
  const ask = (option, count) =>
    readClaudeAsk(event('AskUserQuestion', question(option, count)));
  assert.equal(claudeAskFits(ask({}, 4), { rows: 24, columns: 100 }), true);
  assert.equal(claudeAskFits(ask({}, 4), { rows: 20, columns: 100 }), false);
  assert.equal(claudeAskFits(ask({ preview: 'a' }), pane), false);
  assert.equal(
    claudeAskFits(ask({ description: 'word '.repeat(300) }), pane),
    false,
  );
});
