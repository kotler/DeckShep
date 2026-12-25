'use strict';
// Presses every Claude control DeckShep offers in Rex on a sandboxed Claude.
// `press` compares what DeckShep read with what Claude then did, so a reader
// and a check cannot share the same wrong guess. `step` checks one screen and
// keeps it for the recorded corpus.
const assert = require('node:assert/strict');
const { runningKeys } = require('../../src/agents/claude/controls');
const {
  cycleClaudeKeyboard,
} = require('../../src/agents/claude/keyboard-settings');

const colour = {
    question: 'Which colour?',
    header: 'Colour',
    multiSelect: false,
    options: [
      { label: 'Red', description: 'Warm' },
      { label: 'Blue', description: 'Cool' },
    ],
  },
  fruit = {
    question: 'Which fruits?',
    header: 'Fruit',
    multiSelect: true,
    options: [
      { label: 'Apple', description: 'Crisp' },
      { label: 'Pear', description: 'Soft' },
    ],
  };
const ask = (...questions) => [
  { tool: 'AskUserQuestion', input: { questions } },
];
const command = [
  {
    tool: 'Bash',
    input: { command: 'touch made-by-claude', description: 'Create a file' },
  },
];
const endless = [{ text: 'Working on it.', hold: true }];

// What a person would look for. These stay independent of DeckShep's readers.
const shows = (text) => (view) => view.text.includes(text);
const highlights = (label) => (view) =>
  new RegExp(`^\\s*❯\\s+(?:\\d+\\. )?(?:\\[.\\] )?${label}`, 'm').test(
    view.text,
  );
const typed = (text) => (view) =>
  new RegExp(`^❯\\s${text}\\s*$`, 'm').test(view.text);
const working = (view) => /^\S \S+… \(/m.test(view.text);
const idle = (view) =>
  /^❯/m.test(view.text) && /\? for shortcuts/.test(view.text);

/** Press one settings key the way the Rex profile does. */
async function setting(claude, action) {
  const seen = [];
  const { label } = await cycleClaudeKeyboard(
    claude.view(),
    async (view, key, paste) => {
      if (paste) claude.paste(key);
      else claude.press(key);
      const next = await claude.until(
        (now) => now.hash !== view.hash,
        `change after ${key}`,
      );
      seen.push(next);
      return next;
    },
    action,
    { app: 'claude-code', state: 'idle' },
  );
  return { label, seen };
}

/** Send a message and wait for the screen a person would recognise. */
async function prompt(claude, ready, what) {
  claude.paste('Go');
  await claude.until(typed('Go'), 'typed message');
  claude.press('enter');
  return claude.until(ready, what);
}
const press = (claude, key, ready, what) => {
  claude.press(key);
  return claude.until(ready, `${what} after ${key}`);
};
async function answers(claude, text) {
  await press(claude, 'enter', () => claude.api.results.length, 'answer');
  assert.match(JSON.stringify(claude.api.results), new RegExp(text));
}

const checks = {
  model: {
    async press(claude, step) {
      step('idle', claude.view(), {
        ready: true,
        settings: { effort: 'medium', permissions: 'manual mode' },
      });
      const { label, seen } = await setting(claude, 'model');
      step('highlighted', seen.at(-2), {
        picker: { selected: label, effort: 'medium' },
      });
      const applied = `Model set to ${label.toLowerCase()} (`;
      step('applied', await claude.until(shows(applied), applied), {
        ready: true,
      });
      assert(shows('for this session only')(claude.view()));
    },
  },
  effort: {
    async press(claude, step) {
      const { label, seen } = await setting(claude, 'effort');
      assert.equal(label, 'high');
      step('open', seen[1], { effortSlider: 'medium' });
      step('moved', seen[2], { effortSlider: 'high' });
      step('applied', seen.at(-1), {
        ready: true,
        settings: { effort: 'high' },
      });
      assert(
        shows('Set effort level to high (this session only)')(seen.at(-1)),
      );
    },
  },
  permissions: {
    async press(claude, step) {
      const modes = [];
      do {
        assert(modes.length < 7, `the modes never repeat: ${modes.join()}`);
        const { label, seen } = await setting(claude, 'permissions');
        step(label, seen[0], { ready: true, settings: { permissions: label } });
        assert(shows(`${label} on`)(seen[0]));
        modes.push(label);
      } while (modes.at(-1) !== 'manual mode');
      assert(modes.includes('accept edits') && modes.includes('plan mode'));
    },
  },
  interrupt: {
    turns: endless,
    async press(claude, step) {
      step('working', await prompt(claude, working, 'activity'), {
        interruptCue: true,
      });
      step(
        'stopped',
        await press(claude, 'escape', shows('Interrupted'), 'stopped turn'),
        { interruptCue: false },
      );
    },
  },
  queue: {
    turns: endless,
    async press(claude, step) {
      await prompt(claude, working, 'activity');
      claude.paste('Later');
      step('typed', await claude.until(typed('Later'), 'typed message'), {
        draft: true,
        interruptCue: false,
      });
      claude.press(...runningKeys('queue'));
      await claude.until(shows('edit queued messages'), 'queued message');
    },
  },
  steer: {
    turns: endless,
    async press(claude) {
      await prompt(claude, working, 'activity');
      claude.paste('Now');
      await claude.until(typed('Now'), 'typed message');
      claude.press(...runningKeys('steer'));
      const sent = await claude.until(typed(''), 'sent message');
      assert(!shows('edit queued messages')(sent));
    },
  },
  approve: {
    turns: command,
    async press(claude, step) {
      const asked = await prompt(claude, highlights('Yes'), 'approval');
      step('asked', asked, { approval: true, ready: false });
      const next = highlights('Yes, and');
      step('moved', await press(claude, 'down', next, 'second choice'), {
        approval: true,
      });
      await press(claude, 'up', highlights('Yes\\s*$'), 'first choice');
      await answers(claude, 'tool_result');
      assert(!claude.api.results[0].is_error, 'Confirm did not approve');
    },
  },
  deny: {
    turns: command,
    async press(claude) {
      await prompt(claude, highlights('Yes'), 'approval');
      await press(claude, 'escape', shows('Interrupted'), 'denied command');
      assert.equal(claude.api.results.length, 0, 'Esc did not deny');
    },
  },
  choice: {
    turns: ask(colour),
    async press(claude, step) {
      const asked = await prompt(claude, highlights('Red'), 'question');
      step('asked', asked, { question: 'choice', ready: false });
      const blue = highlights('Blue');
      step('moved', await press(claude, 'down', blue, 'second choice'), {
        question: 'choice',
      });
      await answers(claude, 'Blue');
    },
  },
  checkboxes: {
    turns: ask(fruit),
    async press(claude, step) {
      const asked = await prompt(claude, highlights('Apple'), 'question');
      step('asked', asked, { question: 'checkboxes', ready: false });
      const ticked = shows('[✔] Apple');
      step('ticked', await press(claude, 'space', ticked, 'tick'), {
        question: 'checkboxes',
      });
      // The deck's Review key, then its Submit key.
      const submit = highlights('Submit');
      step('review', await press(claude, 'tab', submit, 'Submit'), {
        question: 'review',
      });
      await answers(claude, 'Apple');
    },
  },
  questions: {
    turns: ask(colour, fruit),
    async press(claude, step) {
      const first = await prompt(claude, highlights('Red'), 'question');
      step('first', first, { question: 'choice' });
      const second = highlights('Apple');
      step('second', await press(claude, 'enter', second, 'next question'), {
        question: 'checkboxes',
      });
      await press(claude, 'space', shows('[✔] Apple'), 'tick');
      const submit = highlights('Submit answers');
      step('review', await press(claude, 'tab', submit, 'Submit'), {
        question: 'review',
      });
      await answers(claude, 'Red.*Apple');
    },
  },
};

module.exports = { checks, idle };
