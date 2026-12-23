// Explicit CLI bootstrap: Rollup's CommonJS wrapper is not Node's main module.
import { runDesktopHook } from '../mac/hook';
const { main } = require('../agents/claude/hook');
const { EVENTS } = require('../agents/claude/configure');

void (
  process.argv.includes('--statusline')
    ? main()
    : runDesktopHook('claude', process.stdin, EVENTS, main)
).catch(() => {});
