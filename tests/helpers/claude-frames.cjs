'use strict';
// What DeckShep's own readers must find on a Claude screen. Recorded frames and
// a Claude running in the sandbox are held to the same expectations.
const assert = require('node:assert/strict');
const { highlightedEffort } = require('../../src/agents/claude/effort-slider');
const {
  readClaudeSettings,
  requireClaudeReady,
} = require('../../src/agents/claude/keyboard-settings');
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
  ready: (view) => readable(() => requireClaudeReady(view, target)),
  draft: (view) => !composer(view.text, view.cursor, target).empty,
  settings: (view, wanted) => {
    const read = readClaudeSettings(view);
    return Object.fromEntries(Object.keys(wanted).map((k) => [k, read[k]]));
  },
  effortSlider: highlightedEffort,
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
      found = readers[key](view, wanted);
    } catch (error) {
      assert.fail(`${name} ${key}: ${error.message}`);
    }
    assert.deepEqual(found, wanted, `${name} ${key}`);
  }
}

module.exports = { checkFrame };
