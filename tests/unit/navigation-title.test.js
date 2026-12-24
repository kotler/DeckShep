const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  navigationSnapshot,
  settledTitle,
} = require('../../src/domain/navigation');

test('only the leading Codex spinner frame is left out of a title', () => {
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
  assert.equal(settledTitle('codex', '⠿ Fix it'), '⠿ Fix it');
  assert.equal(settledTitle('codex', '⠋ ⠙ Fix it'), '⠙ Fix it');
  assert.equal(settledTitle('codex', undefined), undefined);
  const terminalTitle = settledTitle('codex', '⠋');
  const { chatName } = navigationSnapshot({ app: 'codex', terminalTitle });
  assert.equal(chatName, 'Codex');
});
