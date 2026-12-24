import { textWidth } from './metrics';

/** Text for an SVG element, without control or direction characters. */
export const esc = (s: unknown): string =>
  String(s ?? '')
    .replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
export const MIN_TEXT = 20;
export const TEXT_WIDTH = 120;
const ELLIPSIS = '…';
/** Size and text for one line: shrink to MIN_TEXT, then shorten with an ellipsis. */
export function fitLine(
  raw: string,
  nominal: number,
  maxWidth: number,
  bold: boolean,
  floor: number = MIN_TEXT,
): { size: number; text: string; squeeze: boolean } {
  const chars = Array.from(raw);
  const width = textWidth(chars, nominal, bold);
  if (width <= maxWidth) return { size: nominal, text: raw, squeeze: false };
  const shrunk = Math.floor((nominal * maxWidth) / width);
  if (shrunk >= floor) return { size: shrunk, text: raw, squeeze: true };
  const size = Math.min(nominal, floor);
  if (textWidth(chars, size, bold) <= maxWidth)
    return { size, text: raw, squeeze: false };
  let kept = chars.slice();
  while (kept.length && textWidth([...kept, ELLIPSIS], size, bold) > maxWidth)
    kept = kept.slice(0, -1);
  return { size, text: kept.join('').trimEnd() + ELLIPSIS, squeeze: false };
}
export interface Caption {
  text: string;
  /** Lines from the key's first caption are drawn bold at the heading size. */
  lead: boolean;
}
/**
 * A control caption that would have to be cut is broken at a space instead,
 * while the key still has a free line: "Approve for me" becomes two whole
 * lines rather than "Approve fo…".
 */
export function wrapCaptions(lines: string[]): Caption[] {
  const captions: Caption[] = lines
    .slice(0, 3)
    .map((text: string, i: number) => ({ text, lead: i === 0 }));
  const fits = (text: string, bold: boolean) =>
    textWidth(Array.from(text), MIN_TEXT, bold) <= TEXT_WIDTH;
  for (let i = 0; i < captions.length && captions.length < 3; i++) {
    const { text, lead } = captions[i];
    if (fits(text, lead)) continue;
    const words = text.split(' ');
    let best: [string, string] | undefined,
      bestWidth = Infinity;
    for (let cut = 1; cut < words.length; cut++) {
      const head = words.slice(0, cut).join(' '),
        tail = words.slice(cut).join(' ');
      const width = Math.max(
        textWidth(Array.from(head), MIN_TEXT, lead),
        textWidth(Array.from(tail), MIN_TEXT, lead),
      );
      if (head && tail && width < bestWidth) {
        best = [head, tail];
        bestWidth = width;
      }
    }
    if (!best) continue;
    captions.splice(i, 1, { text: best[0], lead }, { text: best[1], lead });
    i++;
  }
  return captions;
}
