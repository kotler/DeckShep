const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  navigationSnapshot,
  settledTitle,
} = require('../../src/domain/navigation');

test('only the animation that Codex puts before a title is left out', () => {
  for (const frame of '⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏') {
    assert.equal(settledTitle('codex', frame + ' Fix it'), 'Fix it');
    assert.equal(settledTitle('codex', frame), '');
    for (const title of [
      frame + 'Fix it',
      'Fix ' + frame + ' it',
      ' ' + frame + ' Fix it',
    ])
      assert.equal(settledTitle('codex', title), title);
    const own = frame + ' Fix it';
    assert.equal(settledTitle('claude-code', own), own);
  }
  for (const mark of ['[ ! ]', '[ . ]']) {
    const waiting = mark + ' Action Required';
    assert.equal(settledTitle('codex', waiting + ' | Fix it'), 'Fix it');
    assert.equal(settledTitle('codex', waiting), '');
    for (const title of [
      mark + ' Fix it',
      waiting + ' Fix it',
      'Fix it | ' + waiting,
    ])
      assert.equal(settledTitle('codex', title), title);
    const own = waiting + ' | Fix it';
    assert.equal(settledTitle('claude-code', own), own);
  }
  assert.equal(settledTitle('codex', '⠿ Fix it'), '⠿ Fix it');
  assert.equal(settledTitle('codex', '⠋ ⠙ Fix it'), '⠙ Fix it');
  assert.equal(settledTitle('codex', undefined), undefined);
  const terminalTitle = settledTitle('codex', '⠋');
  const { chatName } = navigationSnapshot({ app: 'codex', terminalTitle });
  assert.equal(chatName, 'Codex');
});
