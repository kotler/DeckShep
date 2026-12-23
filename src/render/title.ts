import { textWidth } from './metrics';

/** The smallest text of a title on two lines, a little below other captions. */
export const TITLE_TEXT = 19;
const fits = (text: string, size = TITLE_TEXT) =>
  textWidth([...text], size, true) <= 120;
const BREAK = /[\s\-_/.:]/;

/** The start of `text` that fits, ending at a word where one fits. */
function shorten(text: string): string {
  if (fits(text)) return text;
  const chars = [...text];
  while (chars.length && !fits(chars.join('') + '…')) chars.pop();
  const cut = chars.join('');
  const words = BREAK.test(text[cut.length])
    ? cut
    : cut.replace(/[\s\-_/.:][^\s\-_/.:]*$/, '');
  return (/[^\s…]/.test(words) ? words : cut).trimEnd() + '…';
}
/** One line if the title fits, or else two, broken at a space if possible. */
function wrap(title: string): string[] {
  if (fits(title, 20)) return [title];
  const words = title.split(' ');
  let count = words.length - 1;
  while (count && !fits(words.slice(0, count).join(' '))) count--;
  if (count)
    return [
      words.slice(0, count).join(' '),
      shorten(words.slice(count).join(' ')),
    ];
  const first = [...title];
  while (!fits(first.join(''))) first.pop();
  const head = first.join('');
  return [head, shorten(title.slice(head.length))];
}
/** The end of the title, from the first word that `others` do not share. */
function ending(title: string, others: string[]): string {
  let shared = 0;
  for (const other of others) {
    let n = 0;
    while (n < title.length && title[n] === other[n]) n++;
    shared = Math.max(shared, n);
  }
  while (shared && !BREAK.test(title[shared - 1])) shared--;
  return title.slice(shared);
}
/**
 * Titles for keys, on one or two lines each. Titles that would look the same
 * once shortened show the part where they differ on the second line.
 */
export function titleLines(titles: readonly string[]): Map<string, string[]> {
  const lines = new Map(titles.map((title) => [title, wrap(title)]));
  const alike = () => {
    const faces = new Map<string, string[]>();
    for (const [title, face] of lines) {
      const key = face.join('\n');
      faces.set(key, [...(faces.get(key) ?? []), title]);
    }
    return [...faces.values()].filter((same) => same.length > 1);
  };
  for (const same of alike())
    for (const title of same) {
      const end = ending(
        title,
        same.filter((other) => other !== title),
      );
      if (end) lines.set(title, [lines.get(title)![0], shorten('…' + end)]);
    }
  // Very long words can still look the same, so show how each one ends.
  for (const same of alike())
    for (const title of same) {
      const end = [...title];
      while (!fits('…' + end.join(''))) end.shift();
      lines.set(title, [lines.get(title)![0], '…' + end.join('')]);
    }
  return lines;
}
