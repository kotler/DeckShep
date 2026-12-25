'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { frames } = require('../helpers/screen-corpus.cjs');
const { dialog } = require('../../src/agents/claude/controls');
const { askPanel } = require('../../src/agents/claude/ask-panel');
const { picker } = require('../../src/agents/claude/cycle');
const { highlightedEffort } = require('../../src/agents/claude/effort-slider');

// Every case starts from a screen that Claude really drew.
const recorded = frames('claude').filter(
  (frame) => frame.version === '2.1.358',
);
const screen = (scenario, step) =>
  recorded.find((f) => f.scenario === scenario && f.after === step).text;
const page = (text) => askPanel(text.split('\n'))?.page;
function change(text, from, to) {
  assert(text.includes(from), `the screen has no ${JSON.stringify(from)}`);
  return text.replace(from, to);
}

test('Toggle, Review and Submit follow the highlighted row', () => {
  const asked = screen('checkboxes', 'asked'),
    submit = screen('checkboxes', 'review');
  const first = dialog(asked, 'question');
  assert(first.multiSelect && first.checkboxList && !first.review);
  const last = dialog(submit, 'question');
  assert(last.review && !last.multiSelect && !last.checkboxList);
  assert.notEqual(
    first.semantic,
    last.semantic,
    'a Review press cannot become Submit after the row moved',
  );
  // Space types a space in the free-text row.
  const words = dialog(
    change(
      asked,
      'space to toggle',
      'enter to confirm · ctrl+g to edit in Vim',
    ),
    'question',
  );
  assert(words.checkboxList && !words.multiSelect);
  // With another question to come, Enter goes on and sends nothing.
  const next = dialog(change(submit, '❯    Submit', '❯    Next'), 'question');
  assert(!next.review && !next.checkboxList && !next.multiSelect);
});

test('the review names the row that Enter acts on', () => {
  for (const { version, text } of frames('claude').filter(
    (f) => f.scenario === 'questions' && f.after === 'review',
  )) {
    const submit = dialog(text, 'question');
    const cancel = dialog(
      change(
        change(text, '❯ 1. Submit', '  1. Submit'),
        '  2. Cancel',
        '❯ 2. Cancel',
      ),
      'question',
    );
    assert.deepEqual([submit.review, submit.cancels], [true, false], version);
    assert.deepEqual([cancel.review, cancel.cancels], [true, true], version);
    assert.notEqual(
      submit.semantic,
      cancel.semantic,
      'a Submit press cannot become Cancel after the row moved',
    );
  }
});

test('an unfamiliar question panel offers no checkbox or submit key', () => {
  const asked = screen('checkboxes', 'asked'),
    review = screen('questions', 'review');
  assert.equal(page(asked), 'checkboxes');
  assert.equal(page(review), 'review');
  for (const [text, from, to] of [
    [asked, '  Ask · Fruit', '  Fruit'],
    [asked, 'esc to cancel', 'esc to cancel\n\nAuthentication required'],
    [asked, 'space to toggle', 'space to send'],
    [asked, '    2. [ ] Pear', '  ❯ 2. [ ] Pear'],
    [asked, '[ ] Apple', 'Apple'],
    [asked, '       Submit', '       Delete'],
    [review, '    2. Cancel', '    2. Always allow'],
    [review, 'enter to select', 'enter to delete'],
  ])
    assert.equal(page(change(text, from, to)), undefined, `${from} → ${to}`);
  for (const text of [
    change(asked, 'esc to cancel', 'esc to cancel\n\nAuthentication required'),
    change(asked, 'space to toggle', 'space to send'),
  ])
    assert.throws(() => dialog(text, 'question'));
});

test('settings are never applied where "s" may not mean this session', () => {
  const menu = screen('model', 'highlighted'),
    slider = screen('effort', 'open'),
    hint = 's to use this session only';
  const read = (text) => picker({ text, hash: 'recorded' }, true);
  assert(read(menu).selected);
  assert.equal(highlightedEffort({ text: slider }), 'medium');
  for (const other of ['s to save for all sessions', 'enter to use']) {
    assert.throws(() => read(change(menu, hint, other)));
    assert.equal(
      highlightedEffort({ text: change(slider, hint, other) }),
      undefined,
    );
  }
});
