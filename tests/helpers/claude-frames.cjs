'use strict';
// What DeckShep's own readers must find on a Claude screen. Recorded frames and
// a Claude running in the sandbox are held to the same expectations.
const assert = require('node:assert/strict');
const {
  hasClaudeInterruptCue,
} = require('../../src/agents/claude/interrupt-cue');
const { picker } = require('../../src/agents/claude/cycle');
const { composer, dialog } = require('../../src/agents/claude/controls');

const target = { app: 'claude-code' };
const readable = (read) => {
  try {
    read();
    return true;
  } catch {
    return false;
  }
};

/** Each reader answers for itself, whatever the scenario meant to show. */
const readers = {
  composer: (view) =>
    readable(() =>
      composer(view.text, view.cursor, target, { allowEmpty: true }),
    ),
  draft: (view) => !composer(view.text, view.cursor, target).empty,
  picker: (view) => {
    const { selected, effort } = picker(view, true);
    return { selected: selected.name, effort };
  },
  interruptCue: (view) => hasClaudeInterruptCue(view.text),
  approval: (view) => readable(() => dialog(view.text, 'permission')),
  question: (view) => {
    const read = dialog(view.text, 'question');
    return read.review ? 'review' : read.checkboxList ? 'checkboxes' : 'choice';
  },
};

function checkFrame(view, expect, name) {
  for (const [key, wanted] of Object.entries(expect)) {
    assert(readers[key], `${name} has an unknown expectation: ${key}`);
    let found;
    try {
      found = readers[key](view);
    } catch (error) {
      assert.fail(`${name} ${key}: ${error.message}`);
    }
    assert.deepEqual(found, wanted, `${name} ${key}`);
  }
}

module.exports = { checkFrame };
