import fs from 'node:fs';
import path from 'node:path';
import { assetDirectory } from './assets';

const icons = {
  steer: 'corner-up-right',
  queue: 'list-plus',
  reviewer: 'user-cog',
  permissions: 'corner-down-left',
  model: 'cpu',
  effort: 'brain',
  collapse: 'fold-horizontal',
  next: 'arrow-right',
  previous: 'arrow-left',
  interrupt: 'square',
  stopTerminals: 'square',
  zoom: 'maximize',
  more: 'ellipsis',
  review: 'scan-search',
  tests: 'check-check',
  continue: 'play',
  send: 'send',
  up: 'arrow-up',
  down: 'arrow-down',
  left: 'arrow-left',
  right: 'arrow-right',
  escape: 'undo-2',
  bankprev: 'chevrons-left',
  banknext: 'panels-top-left',
};
/** 24x24 stroke glyphs by icon name: Lucide's, and a few drawn here. */
export const glyphs: Record<string, string> = Object.fromEntries(
  Object.entries(icons).map(([name, file]: [string, string]) => [
    name,
    (
      fs
        .readFileSync(
          path.join(assetDirectory, 'assets', 'lucide', file + '.svg'),
          'utf8',
        )
        .match(/<svg[^>]*>([\s\S]*?)<\/svg>/) as RegExpMatchArray
    )[1],
  ]),
);
// Own-drawn 24x24 stroke glyph (circle with an exclamation mark).
glyphs.attention =
  '<circle cx="12" cy="12" r="10"/><path d="M12 7v6"/><path d="M12 16.8v.2"/>';
// Own-drawn: two stacked rows for grouping, and a grid for the flat row.
glyphs.groupSessions =
  '<rect x="3" y="4" width="18" height="6" rx="2"/><rect x="3" y="14" width="18" height="6" rx="2"/>';
glyphs.flatAgents =
  '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>';
// Own-drawn: lines from long to short.
glyphs.sort = '<path d="M4 6h16M4 12h11M4 18h6"/>';
// Own-drawn microphones: ready, listening with sound beside it, and crossed out.
const microphone =
  '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0"/><path d="M12 18v3"/>';
glyphs.mic = microphone;
glyphs.micLive =
  '<rect x="9" y="3" width="6" height="11" rx="3" fill="white"/><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0"/><path d="M12 18v3"/><path d="M4 4.5a6 6 0 0 0 0 5"/><path d="M20 4.5a6 6 0 0 1 0 5"/>';
glyphs.micOff = microphone + '<path d="m4 4 16 16"/>';
