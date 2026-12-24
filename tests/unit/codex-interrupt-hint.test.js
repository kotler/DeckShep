const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  hasInterruptHint,
  interruptObstacle,
  cycleCodexSetting,
} = require('../../src/agents/codex/keyboard-settings');

// Rows as Codex 0.180 draws them: tui/src/bottom_pane/chat_composer/passive_hints.rs
// (hints), status_line.rs (wrapping) and composer_layout.rs (row order).
const status = '  GPT-6.3 Astra medium · ~/project · Write a story';
const hint = '  ← for agents · esc to interrupt';
const idle = '  ← for agents · ? for shortcuts';
const header = '• Working (12s • esc to interrupt)';
function view({
  above = ['  Reply text', ''],
  draft = 'Ask Codex to do anything',
  footer = [status, hint],
  column = 3,
} = {}) {
  const rows = [...above, '› ' + draft, '', ...footer];
  return {
    text: rows.join('\n'),
    cursor: { row: above.length + 1, column },
    hash: 'x',
  };
}

test('Codex Interrupt recognises each native footer of a streaming turn', () => {
  for (const [name, footer] of Object.entries({
    'the line seen live': [
      status + '     ',
      hint + ' '.repeat(60) + '⚠ 1 warning · f2 to view',
    ],
    'no agents shortcut': [status, '  esc to interrupt'],
    'model only': ['  GPT-6.3 Astra medium', hint],
    'plan mode': [status, hint + '    Plan mode · ⚠ 2 warnings · f2 to view'],
    'IDE context': [status, hint + '    IDE context'],
    'a narrow pane': [status, '  esc to interrupt  IDE · ⚠ 1 · f2'],
    'a narrower pane': [status, '  esc to interrupt ⚠ 1'],
    'a cut status line': ['  GPT-6.3 Astra medium · ~/proj…', hint],
    'a wrapped status line': [
      '  GPT-6.3 Astra medium · ~/project ·',
      '  Write a long',
      '  story',
      hint,
    ],
    'no status line': [hint + '      97% context left'],
  })) {
    const v = view({ footer });
    assert.equal(hasInterruptHint(v), true, name);
  }
  // Codex keeps these rows above the prompt, away from its hint.
  for (const above of [
    ['  Reply', '', '• Queued follow-up inputs', '  ↳ Say queued', ''],
    ['  Reply', '', '  1 background terminal running · /ps to view', ''],
  ])
    assert.equal(hasInterruptHint(view({ above })), true);
});

test('Codex Interrupt keeps the activity header, also with a wrapped status line', () => {
  for (const above of [
    [header, ''],
    [header + ' · 1 background terminal running · /ps to view', ''],
  ])
    for (const footer of [
      [status, idle],
      ['  GPT-6.3 Astra medium · ~/project ·', '  Write a story', idle],
    ])
      assert.equal(hasInterruptHint(view({ above, footer })), true);
  // A queued message sits between the header and the prompt. Not proven.
  assert.equal(
    hasInterruptHint(
      view({
        above: [header, '', '• Queued follow-up inputs', '  ↳ Say queued', ''],
        footer: [status, idle],
      }),
    ),
    false,
  );
});

test('the same words anywhere else never count as a native hint', () => {
  const cases = {
    'a reply': [
      { above: ['  Reply', status, hint, ''], footer: [status, idle] },
      'no-activity',
    ],
    'a reply ending in the header words': [
      { above: ['  esc to interrupt', ''], footer: [status, idle] },
      'no-activity',
    ],
    'a draft': [{ draft: hint.trim() }, 'composer-text'],
    'a draft with the cursor at its end': [
      { draft: 'more', column: 7 },
      'composer-text',
    ],
    'a draft under an empty first line': [
      {
        draft: '',
        footer: [
          status,
          hint,
          status,
          '  tab to queue message · esc to interrupt',
        ],
      },
      'unknown-footer',
    ],
    'the native draft footer': [
      { footer: [status, '  tab to queue message · esc to interrupt'] },
      'unknown-footer',
    ],
    'a chat title': [
      { footer: ['  GPT-6.3 Astra medium · esc to interrupt'] },
      'no-activity',
    ],
    'a title that is the only row': [{ footer: [hint] }, 'unknown-footer'],
    'a title wrapped above the hint row': [
      { footer: ['  GPT-6.3 Astra medium ·', '  esc to interrupt', idle] },
      'no-activity',
    ],
    'a status line without the model': [
      { footer: ['  ~/project · main', hint] },
      'unknown-footer',
    ],
    'text beside the hint': [
      { footer: [status, hint + '    agent name'] },
      'unknown-footer',
    ],
    'text before the hint': [
      { footer: [status, '  press esc to interrupt'] },
      'unknown-footer',
    ],
    'another indent': [
      { footer: [status, '    esc to interrupt'] },
      'unknown-footer',
    ],
    'another key': [
      { footer: [status, '  f12 to interrupt'] },
      'unknown-footer',
    ],
    'Vim insert mode, which needs two': [
      { footer: [status, '  esc twice to interrupt     INSERT'] },
      'unknown-footer',
    ],
    'Vim normal mode': [
      { footer: [status, hint + '     NORMAL'] },
      'unknown-footer',
    ],
    'more rows than Codex draws': [
      { footer: [status, '  one', '  two', '  three', hint] },
      'unknown-footer',
    ],
    'text below the hint': [
      { footer: [status, hint, '  Press enter to confirm'] },
      'unknown-footer',
    ],
  };
  for (const [name, [options, obstacle]] of Object.entries(cases)) {
    const v = view(options);
    assert.equal(hasInterruptHint(v), false, name);
    assert.equal(interruptObstacle(v), obstacle, name);
  }
  // Codex always leaves a blank row under the prompt.
  const tight = view();
  tight.text = tight.text.replace('\n\n' + status, '\n' + status);
  assert.equal(hasInterruptHint(tight), false);
  // A menu or question replaces the prompt.
  for (const row of ['› 1. Yes, proceed', '  Tell Codex what to do'])
    assert.equal(
      hasInterruptHint({
        text: ['  Run this?', row, '', status, hint].join('\n'),
        cursor: { row: 2, column: 3 },
      }),
      false,
    );
  assert.equal(
    interruptObstacle({ text: status + '\n' + hint, cursor: null }),
    'no-composer',
  );
});

test('a working hint never counts as an idle prompt for a setting', async () => {
  const keys = [];
  const send = async (_, key) => keys.push(key);
  await assert.rejects(
    cycleCodexSetting(
      { read: async () => view(), key: send, paste: send },
      'model',
    ),
    { keyLabel: 'Check Codex' },
  );
  assert.deepEqual(keys, []);
});
