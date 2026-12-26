'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { codexRequest } = require('../../src/agents/codex/request-screen');

const root = path.join(__dirname, '../fixtures/requests/codex');
const screen = (name) =>
  fs.readFileSync(path.join(root, name + '.txt'), 'utf8');
const codexApproval = { approve: 'y', denyAndStop: 'escape' };
const three = { option1: '1', option2: '2', option3: '3' };

const expected = {
  command: codexApproval,
  'command-wide': codexApproval,
  'command-narrow': codexApproval,
  moved: codexApproval,
  question: three,
  'question-narrow': three,
  'command-long': undefined,
  // The command holds the start of another request.
  'command-nested': undefined,
  // The edited lines are above the request and can be collapsed.
  edits: undefined,
  'question-notes': undefined,
  'questions-two': undefined,
  stopped: undefined,
};

test('every recorded request gives exactly the keys that answer it', () => {
  const files = fs.readdirSync(root).map((file) => path.basename(file, '.txt'));
  assert.deepEqual(files.toSorted(), Object.keys(expected).toSorted());
  for (const [name, keys] of Object.entries(expected)) {
    assert.deepEqual(codexRequest(screen(name))?.keys, keys, name);
    // Rex pads the rows.
    const padded = screen(name).replace(/\n/g, '   \n') + '\n'.repeat(9);
    assert.deepEqual(codexRequest(padded)?.keys, keys, name);
  }
});

test('the highlight does not change a request, and any other text does', () => {
  const { text } = codexRequest(screen('command'));
  const moved = screen('command')
    .replace(/^› 1\./m, '  1.')
    .replace(/^ {2}2\./m, '› 2.');
  assert.notEqual(moved, screen('command'));
  assert.equal(codexRequest(moved).text, text);
  const other = screen('command').replaceAll('touch /sample/', 'touch /other/');
  assert.notEqual(codexRequest(other).text, text);
});

test('Approve needs a choice that approves this one request only', () => {
  const codex = screen('command');
  for (const [from, to] of [
    ['Yes, proceed (y)', 'Yes, proceed (ctrl+y)'],
    ['Yes, proceed (y)', 'Yes, grant these permissions for this turn (y)'],
    ['Would you like to run the following command?', 'Trust this folder?'],
    ['Press enter to confirm', 'Press space to confirm'],
  ]) {
    assert.ok(codex.includes(from), from);
    assert.equal(codexRequest(codex.replace(from, to)), undefined, to);
  }
});

test('Codex offers Deny only where it can go on without the command', () => {
  const both = screen('command').replace(
    /2\. Yes, and don't.*$/m,
    '2. No, continue without running it (d)',
  );
  assert.deepEqual(codexRequest(both).keys, { ...codexApproval, deny: 'd' });
});

test('Codex choices count when they wrap, and an unknown one leaves the row blank', () => {
  const codex = screen('command');
  const deny = '3. No, and tell Codex what to do differently (esc)';
  assert.ok(codex.includes(deny));
  const wrapped = codex.replace(deny, deny.replace('to do ', 'to\n     do '));
  assert.deepEqual(codexRequest(wrapped).keys, codexApproval);
  for (const label of [
    'Something new (z)',
    'Yes, and allow everything (z)',
    'Yes, and allow these permissions for this session (a)',
    'No, and block this host in the future (d)',
  ])
    assert.equal(codexRequest(codex.replace(deny, '3. ' + label)), undefined);
});

test('a question inside a Codex command never passes for the start of the request', () => {
  const codex = screen('command');
  const start = '  Would you like to run the following command?\n';
  const command = /^ {2}\$ touch .*$/m;
  for (const inner of [
    '  Do you want to continue?',
    start.trimEnd(),
    start + '\n  Environment: local\n\n  $ touch other',
  ]) {
    const nested = codex.replace(command, (line) => line + '\n' + inner);
    assert.notEqual(nested, codex);
    assert.equal(codexRequest(nested), undefined, inner);
  }
  // More access than the command, or no command at all.
  for (const [from, to] of [
    [/^ {2}Reason: .*$/m, '$&\n\n  Permission rule: network'],
    [command, ''],
    [command, '  touch other'],
  ])
    assert.equal(codexRequest(codex.replace(from, to)), undefined, to);
  // The real start is out of view.
  assert.equal(
    codexRequest(
      codex
        .slice(codex.indexOf(start) + start.length)
        .replace(command, (line) => line + '\n' + start.trimEnd()),
    ),
    undefined,
  );
  assert.equal(
    codexRequest(codex.replace(start + '\n', start + '  More text\n')),
    undefined,
  );
});

test('a list inside a reply is never taken for the choices of a request', () => {
  for (const name of ['command', 'question'])
    // The same request as text, with the message box under it.
    assert.equal(
      codexRequest(
        screen(name) + '\n────────────\n❯ \n────────────\n  ? for help',
      ),
      undefined,
    );
  for (const count of [5, 1]) {
    const options = Array.from(
      { length: count },
      (_, i) => `  ${i ? ' ' : '›'} ${i + 1}. Choice ${i + 1}`,
    );
    const text = [
      '  Question 1/1 (1 unanswered)',
      '  Which?',
      '',
      ...options,
      `    ${count + 1}. None of the above`,
      '',
      '  tab to add notes | enter to submit answer | esc to interrupt',
    ];
    assert.equal(codexRequest(text.join('\n')), undefined, String(count));
  }
});
