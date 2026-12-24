const fs = require('node:fs');
const path = require('node:path');
const { Refusal } = require('../mac-desktop/machine.cjs');
const { identify } = require('../../../src/app/session');
const { candidate } = require('../../../src/platform/rex-process');
const { isRexRead } = require('../../../src/domain/transport');

function trial(home) {
  const folder = path.join(fs.realpathSync(home), 'deckshep-rex-trial');
  function valid() {
    try {
      const stat = fs.lstatSync(folder);
      return stat.isDirectory() && stat.uid === process.getuid();
    } catch {
      return false;
    }
  }
  if (!valid())
    throw new Refusal(
      'Create deckshep-rex-trial in your home folder. You must own it. It cannot be a link.',
    );
  return (cwd) => {
    try {
      return valid() && path.isAbsolute(cwd) && fs.realpathSync(cwd) === folder;
    } catch {
      return false;
    }
  };
}

const id = (value) =>
  typeof value === 'string' && /^[a-zA-Z0-9][\w:./-]*$/.test(value);
const formats = [
  JSON.stringify({ format: 'vt', extra_cursor: true, max_bytes: 960000 }),
  JSON.stringify({
    format: 'text',
    trim: false,
    unwrap: false,
    max_bytes: 960000,
  }),
];
function read(args) {
  if (!isRexRead(args)) return false;
  if (args[0] === 'session') return id(args[2]);
  if (args[0] !== 'block') return true;
  if (args[2] !== '-s' || args[4] !== '-b' || !id(args[3]) || !id(args[5]))
    return false;
  return args[6] === 'format'
    ? args.length === 8 && formats.includes(args[7])
    : args.length === 7 &&
        ['process', 'program_status', 'title', 'size', 'modes'].includes(
          args[6],
        );
}

function processArgs(session, block) {
  return ['block', 'call', '-s', session, '-b', block, 'process'];
}

// Rex can omit the executable for a native Codex pane. The bridge has
// already resolved it with ps and lsof and checked the foreground again.
function sameAgent(answer, t) {
  const f = answer?.foreground;
  if (!f || f.pid !== t.pid || f.name !== t.name || f.cwd !== t.cwd)
    return false;
  return candidate(f) ? t.app === 'codex' : identify(answer)?.app === t.app;
}

function inWindow(view, target) {
  const windows = view.windows.flatMap((w) =>
    w.layers.flatMap((l) =>
      l.blocks
        .filter(
          (b) =>
            b.block_id === target.block &&
            b.creator_name === 'com.superlogical.terminal',
        )
        .map(() => w.window_id),
    ),
  );
  return windows.length === 1 && windows[0] === target.window;
}

module.exports = { trial, read, processArgs, sameAgent, inWindow, id };
