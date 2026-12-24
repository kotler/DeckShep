const { test } = require('node:test');
const assert = require('node:assert/strict');
const { MacRexReads } = require('../../src/app/mac-rex-reads');
const { readFooter } = require('../../src/agents/codex/daemon');

const chat = 'aaaaaaaa-bbbb-4000-8000-000000000000';
const footer = chat + ' · GPT-5';
const agent = { session: 's', block: 'b', app: 'codex' };
const frame = (text, row = 2, column = 5) => ({
  content: text + '\x1b[' + row + ';' + column + 'H',
});

test('Mac reads the ID and composer from a single cursor-bound VT reply', async () => {
  const text = 'history\n› 界面\n\n' + footer;
  let reply = frame(text, 2, 7);
  let calls = 0;
  let rows = 24;
  const bridge = {
    method: async () => ({ rows }),
    async run(args) {
      calls++;
      assert.deepEqual(args.slice(2, 7), ['-s', 's', '-b', 'b', 'format']);
      assert.equal(JSON.parse(args[7]).extra_cursor, true);
      return reply;
    },
  };
  bridge.workingReads = new MacRexReads(bridge);
  const result = await bridge.workingReads.composer(agent);
  assert.equal(calls, 1);
  assert.equal(result.chatId, chat);
  assert.equal(result.empty, false);
  assert.deepEqual(result.cursor, { row: 2, column: 7 });
  assert.ok(!JSON.stringify(result).includes('界面'));
  reply = frame('› first\n  next\n\n' + footer);
  assert.equal(await readFooter(bridge, agent), chat);
  reply = frame('history\n› \n\n' + footer, 2, 3);
  assert.equal(await readFooter(bridge, agent), chat);
  await assert.rejects(bridge.workingReads.composer(agent), /Type a message/);
  // A capture can hold scrollback, even with controls the decoder refuses.
  const history = ('\x1b[2Jold › line\n' + footer + '\n').repeat(30);
  for (const end of ['', '\n']) {
    rows = 4;
    reply = frame(history + text + end, 2, 7);
    assert.deepEqual(await bridge.workingReads.composer(agent), result);
    rows = 5;
    await assert.rejects(bridge.workingReads.composer(agent));
  }
  rows = undefined;
  await assert.rejects(readFooter(bridge, agent), /cursor unavailable/);
  rows = 24;
  // Interrupt needs only the ID, whatever the draft is.
  reply = frame('history\n› /model\n\n' + footer, 2, 9);
  assert.equal(await readFooter(bridge, agent), chat);
  await assert.rejects(bridge.workingReads.composer(agent), /plain message/);
  for (reply of [
    { id: 'partial', ...frame(text) },
    { content: text },
    frame(text, 2, 0),
    frame(text, 99),
    frame('old\n' + text),
    frame('› other\n› ab\n\n' + footer),
    frame('› previous\n\ncontinued\n\n' + footer, 3),
    frame('› previous\n' + 'line\n'.repeat(16) + '\n' + footer, 17),
    frame(footer + '\n› draft\n\nno footer'),
    frame(text + '\n' + footer),
    frame(text.replace('界面', '\x1b[2J')),
    frame(text + '\x1b[2;5H'),
  ]) {
    await assert.rejects(readFooter(bridge, agent));
    await assert.rejects(bridge.workingReads.composer(agent));
  }
});

test('clipboard copies take turns, and a replaced one never starts', async () => {
  const { MacRexReads } = require('../../src/app/mac-rex-reads');
  let replaced = false;
  const reads = new MacRexReads({
    checkSource() {
      if (replaced) throw Error('Rex read replaced');
    },
  });
  const first = Promise.withResolvers();
  const seen = [];
  const copy = (name, wait) =>
    reads.copy(async () => {
      seen.push(name);
      return wait;
    });
  const one = copy('one', first.promise);
  const two = copy('two');
  await new Promise(setImmediate);
  assert.deepEqual(seen, ['one']);
  replaced = true;
  first.reject(Error('raw error'));
  await assert.rejects(one, /raw error/);
  await assert.rejects(two, /replaced/);
  replaced = false;
  await copy('three');
  assert.deepEqual(seen, ['one', 'three']);
});
