const { test } = require('node:test');
const assert = require('node:assert/strict');
const { titleLines } = require('../../src/render/title');
const { textWidth } = require('../../src/render/metrics');

const lines = (...titles) => {
  const all = titleLines(titles);
  for (const face of all.values()) {
    assert.ok(face.length <= 2);
    for (const line of face)
      assert.ok(textWidth([...line], 19, true) <= 120, line);
  }
  return titles.map((title) => all.get(title).join(' / '));
};
test('a title that fits stays on one line, and a longer one gets two', () => {
  assert.deepEqual(lines('Refactor', 'DeckShep trial A', 'DeckShep trial B'), [
    'Refactor',
    'DeckShep / trial A',
    'DeckShep / trial B',
  ]);
  assert.deepEqual(lines('Fix login redirect loop'), [
    'Fix login / redirect loop',
  ]);
});
test('a title that is still too long ends at a whole word', () => {
  assert.deepEqual(lines('Update the billing webhook tests'), [
    'Update the / billing…',
  ]);
});
test('titles that would look the same show where they differ', () => {
  assert.deepEqual(
    lines(
      'Update the billing webhook tests',
      'Update the billing webhook docs for the new API',
      'Update the billing webhook',
      'Another chat about something',
    ),
    [
      'Update the / …tests',
      'Update the / …docs for…',
      'Update the / …webhook',
      'Another chat / about…',
    ],
  );
});
test('numbers that tell equal titles apart stay visible', () => {
  assert.deepEqual(
    lines('Investigate slow queries 1', 'Investigate slow queries 2'),
    ['Investigate / …1', 'Investigate / …2'],
  );
});
test('long words are cut, and still told apart', () => {
  const long = 'a'.repeat(40);
  const [first, second] = lines(long + 'x', long + 'y');
  assert.match(first, /^a+ \/ …a+x$/);
  assert.match(second, /^a+ \/ …a+y$/);
  assert.equal(new Set(lines('界'.repeat(30), '界'.repeat(31))).size, 1);
});
