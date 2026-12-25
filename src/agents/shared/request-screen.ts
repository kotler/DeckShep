import type { RexAnswer } from '../../domain/chat-replies';

/** One request that a CLI shows, and the key that gives each answer. */
export interface ScreenRequest {
  kind: 'approval' | 'question';
  /** What the user can read, without the highlight. Private: only hash it. */
  text: string;
  keys: Partial<Record<RexAnswer, string>>;
}
interface Option {
  row: number;
  /** On one line, however narrow the pane is. */
  label: string;
}
const blank = (line: string | undefined) => !line?.trim();

/** The list that ends the screen, and the hints under it. The CLI prints the
 * whole request above it or says how many lines are missing, which leaves a
 * hint that no caller knows. */
export function requestScreen(screen: string, mark: '❯' | '›') {
  const lines = screen
    .replaceAll('\u00a0', ' ')
    .split('\n')
    .map((line) => line.trimEnd());
  while (lines.length && blank(lines.at(-1))) lines.pop();
  let row = lines.length;
  while (row > 0 && !blank(lines[row - 1])) row--;
  const hints = lines
    .slice(row)
    .flatMap((line) => line.split(/[·|]/))
    .map((hint) => hint.trim().toLowerCase())
    .filter(Boolean);
  while (row > 0 && blank(lines[row - 1])) row--;

  // Read upwards to option 1, so that a list inside the request cannot count.
  const option = new RegExp(`^( *)(${mark} )?([1-9])\\. (\\S.*)$`);
  const options: Option[] = [];
  let marked = 0;
  let column: number | undefined;
  let more: string[] = [];
  for (row--; row >= 0; row--) {
    const line = lines[row];
    if (blank(line)) return;
    const found = option.exec(line);
    const at = found && found[1].length + (found[2]?.length ?? 0);
    if (!found || (column !== undefined && at !== column)) {
      // Only text that belongs to a choice is indented further than its number.
      if (column !== undefined && line.search(/\S/) <= column) return;
      more.unshift(line.trim());
      continue;
    }
    column = at!;
    const number = Number(found[3]);
    if (options.length && number !== options[0].row - 1) return;
    if (found[2]) marked++;
    // `row` holds the number until the list is complete.
    options.unshift({ row: number, label: [found[4], ...more].join(' ') });
    more = [];
    if (number === 1) break;
  }
  if (row < 0 || marked !== 1 || options.length < 2) return;
  return {
    lines,
    /** Where option 1 is. */
    first: row,
    labels: options.map(({ label }) => label),
    hints,
    /** The readable part from one line on, without the highlight. */
    text: (from: number) =>
      lines
        .slice(from)
        .map((line, i) =>
          from + i >= row ? line.replace(`${mark} `, '  ') : line,
        )
        .join('\n'),
  };
}
/** Exactly these hints, in any order. */
export const hintsAre = (hints: string[], ...wanted: string[]) =>
  hints.length === wanted.length &&
  wanted.every((hint) => hints.includes(hint));

export function optionKeys(count: number): ScreenRequest['keys'] | undefined {
  const names = ['option1', 'option2', 'option3', 'option4'] as const;
  return count >= 2 && count <= names.length
    ? Object.fromEntries(
        names.slice(0, count).map((name, i) => [name, String(i + 1)]),
      )
    : undefined;
}
