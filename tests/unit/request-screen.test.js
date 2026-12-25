'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { claudeRequest } = require('../../src/agents/claude/request-screen');
const { codexRequest } = require('../../src/agents/codex/request-screen');

const root = path.join(__dirname, '../fixtures/requests');
const screen = (name) =>
  fs.readFileSync(path.join(root, name + '.txt'), 'utf8');
const read = { claude: claudeRequest, codex: codexRequest };
const claudeApproval = { approve: '1', denyAndStop: 'escape' };
const codexApproval = { approve: 'y', denyAndStop: 'escape' };
const three = { option1: '1', option2: '2', option3: '3' };

const expected = {
  'claude/command': claudeApproval,
  'claude/command-wide': claudeApproval,
  'claude/command-narrow': claudeApproval,
  'claude/write': claudeApproval,
  'claude/fetch': claudeApproval,
  'claude/moved': claudeApproval,
  'claude/question': three,
  'claude/question-narrow': three,
  // Part of the request is out of view.
  'claude/command-long': undefined,
  'claude/write-long': undefined,
  // A digit would be typed into the reason.
  'claude/reason-yes': undefined,
  'claude/reason-no': undefined,
  'claude/reason-no-typed': undefined,
  'claude/question-typed': undefined,
  // One key cannot answer these.
  'claude/questions-two': undefined,
  'claude/question-multi': undefined,
  'claude/stopped': undefined,
  'codex/command': codexApproval,
  'codex/command-wide': codexApproval,
  'codex/command-narrow': codexApproval,
  'codex/moved': codexApproval,
  'codex/question': three,
  'codex/question-narrow': three,
  'codex/command-long': undefined,
  // The command holds the start of another request.
  'codex/command-nested': undefined,
  // The edited lines are above the request and can be collapsed.
  'codex/edits': undefined,
  'codex/question-notes': undefined,
  'codex/questions-two': undefined,
  'codex/stopped': undefined,
};

test('every recorded request gives exactly the keys that answer it', () => {
  const files = ['claude', 'codex'].flatMap((name) =>
    fs
      .readdirSync(path.join(root, name))
      .map((file) => name + '/' + path.basename(file, '.txt')),
  );
  assert.deepEqual(files.toSorted(), Object.keys(expected).toSorted());
  for (const [name, keys] of Object.entries(expected)) {
    const [app] = name.split('/');
    const other = app === 'claude' ? 'codex' : 'claude';
    assert.deepEqual(read[app](screen(name))?.keys, keys, name);
    assert.equal(read[other](screen(name)), undefined, name);
    // Rex pads the rows and can return Claude's no-break spaces.
    const padded = screen(name).replace(/\n/g, '   \n') + '\n'.repeat(9);
    assert.deepEqual(read[app](padded)?.keys, keys, name);
    const { text } = read[app](screen(name)) ?? {};
    assert.equal(read[app](padded.replaceAll('❯ ', '❯\u00a0'))?.text, text);
  }
});

test('the highlight does not change a request, and any other text does', () => {
  for (const [app, from, to] of [
    ['claude', 'touch made-', 'touch other-'],
    ['codex', 'touch /sample/', 'touch /other/'],
  ]) {
    const { text } = read[app](screen(app + '/command'));
    const moved = screen(app + '/command')
      .replace(/^( ?)[❯›] 1\./m, '$1  1.')
      .replace(/^( ?) {2}2\./m, `$1${app === 'claude' ? '❯' : '›'} 2.`);
    assert.notEqual(moved, screen(app + '/command'));
    assert.equal(read[app](moved).text, text);
    const other = screen(app + '/command').replaceAll(from, to);
    assert.notEqual(read[app](other).text, text);
  }
});

test('Approve needs a choice that approves this one request only', () => {
  const claude = screen('claude/command');
  for (const [from, to] of [
    ['1. Yes\n', '1. Yes, and use auto mode\n'],
    ['1. Yes\n', '1. Allow\n'],
    ['4. No\n', '4. No, keep planning\n'],
    ['4. No\n', '4. Yes, and stop asking\n'],
    ['2. Yes, and always', '2. Always'],
    ['Do you want to proceed?', 'Ready to code?'],
    ['tab to amend', 'shift+tab to approve all'],
    ['   3. Yes', '   5. Yes'],
    [' ❯ 1.', '   1.'],
    ['   2. Yes', ' ❯ 2. Yes'],
  ]) {
    assert.ok(claude.includes(from), from);
    assert.equal(claudeRequest(claude.replace(from, to)), undefined, to);
  }
  const codex = screen('codex/command');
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

test('a signed-in Claude adds a hint for reporting a prompt', () => {
  const hints = ' tab to amend · esc to cancel';
  const claude = screen('claude/command');
  const [before, after] = hints.split('·');
  assert.ok(claude.includes(hints));
  const add = (hint) =>
    claudeRequest(claude.replace(hints, `${before}· ${hint} ·${after}`));
  // This line is as it was in the live trial in Rex.
  assert.deepEqual(
    add('ctrl+x r to report unwanted prompt')?.keys,
    claudeApproval,
  );
  assert.equal(add('ctrl+x r to approve every prompt'), undefined);
});

test('Codex offers Deny only where it can go on without the command', () => {
  const both = screen('codex/command').replace(
    /2\. Yes, and don't.*$/m,
    '2. No, continue without running it (d)',
  );
  assert.deepEqual(codexRequest(both).keys, { ...codexApproval, deny: 'd' });
});

test('Codex choices count when they wrap, and an unknown one leaves the row blank', () => {
  const codex = screen('codex/command');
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
  // Claude's labels wrap too.
  const claude = screen('claude/command');
  assert.equal(
    claudeRequest(
      claude.replace(/2\. Yes, and always.*/, '2. Yes, and\n      tell Claude'),
    ),
    undefined,
  );
});

test('a question inside a Codex command never passes for the start of the request', () => {
  const codex = screen('codex/command');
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

test('a list inside a request or a reply is never taken for its choices', () => {
  const claude = screen('claude/command').replace(
    / touch made-\d+\n╌/,
    ' ❯ 1. Yes\n   2. No\n╌',
  );
  assert.deepEqual(claudeRequest(claude).keys, claudeApproval);
  for (const [app, name] of [
    ['claude', 'claude/command'],
    ['claude', 'claude/question'],
    ['codex', 'codex/command'],
    ['codex', 'codex/question'],
  ])
    // The same request as text, with the message box under it.
    assert.equal(
      read[app](
        screen(name) + '\n────────────\n❯ \n────────────\n  ? for help',
      ),
      undefined,
    );
  for (const [app, count] of [
    ['claude', 5],
    ['claude', 1],
    ['codex', 5],
    ['codex', 1],
  ]) {
    const mark = app === 'claude' ? '❯' : '›';
    const options = Array.from(
      { length: count },
      (_, i) => `  ${i ? ' ' : mark} ${i + 1}. Choice ${i + 1}`,
    );
    const text =
      app === 'claude'
        ? [
            '────────────',
            '  Ask · One',
            '',
            '  Which?',
            ...options,
            `    ${count + 1}. Type something else`,
            '',
            '  ↑/↓ to navigate · enter to select · esc to cancel',
          ]
        : [
            '  Question 1/1 (1 unanswered)',
            '  Which?',
            '',
            ...options,
            `    ${count + 1}. None of the above`,
            '',
            '  tab to add notes | enter to submit answer | esc to interrupt',
          ];
    assert.equal(read[app](text.join('\n')), undefined, app + count);
  }
});
