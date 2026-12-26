// The real chat readers, and what they skip without saying so.
const fs = require('node:fs');
const path = require('node:path');
const { ClaudeChats } = require('../../../src/agents/claude/desktop-chats');
const { CodexChats } = require('../../../src/agents/codex/desktop-chats');
const { readOwned } = require('../../../src/platform/owned-files');
const { parse } = require('../../../src/schemas');

const DAY = 24 * 60 * 60 * 1000;
const folders = (parent) =>
  fs
    .readdirSync(parent, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => path.join(parent, entry.name));

/** The reader skips a Claude record that it cannot parse. After an app update
 * only the new records may be unreadable, so count them here. */
function claudeRecords(root) {
  const found = { read: 0, unreadable: 0, recent: 0, focused: 0 };
  const titles = new Map();
  for (const folder of folders(root).flatMap(folders))
    for (const name of fs.readdirSync(folder)) {
      const id = /^(local_.+)\.json$/.exec(name)?.[1];
      if (!id) continue;
      const file = path.join(folder, name);
      try {
        const session = parse(
          'desktopClaudeSession',
          readOwned(file, false, 4e6),
        );
        if (session.sessionId !== id) throw Error('Session mismatch');
        found.read++;
        if (session.lastFocusedAt) found.focused++;
        titles.set(id, session.title);
      } catch {
        const info = fs.lstatSync(file, { throwIfNoEntry: false });
        if (!info) continue;
        found.unreadable++;
        if (Date.now() - info.mtimeMs < DAY) found.recent++;
      }
    }
  return { ...found, titles };
}
/** One app's real reader. `titles` gives exact titles, without the folder name
 * that a key shows for an untitled chat. */
function chatReader(machine, provider) {
  if (provider === 'claude') {
    const reader = new ClaudeChats(machine.claudeRoot);
    return {
      list: () => reader.list(),
      titles: () => claudeRecords(machine.claudeRoot).titles,
    };
  }
  let output = '[]';
  const reader = new CodexChats(
    machine.codexHome,
    async (file, args, options) => {
      const text = await machine.run(file, args, options);
      if (
        /^state_\d+\.sqlite(\?immutable=1)?$/.test(
          path.basename(args.at(-2) ?? ''),
        )
      )
        output = text.trim() || '[]';
      return text;
    },
  );
  return {
    list: () => reader.list(),
    titles: () =>
      new Map(
        parse('desktopCodexThreads', output).map(({ id, name }) => [id, name]),
      ),
  };
}
module.exports = { chatReader, claudeRecords };
