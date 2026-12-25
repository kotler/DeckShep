/** The question panel Claude Code draws since 2.1.340, headed "Ask". */
export interface AskPanel {
  /** `checkboxes`: ticking choices. `end`: on the Submit or Next row below
   * them, where Enter goes on. `review`: the answers, before they are sent. */
  page: 'checkboxes' | 'end' | 'review';
  /** Space ticks the highlighted choice. In the free-text row it types. */
  toggle: boolean;
  /** Enter would send the answers rather than show the next question. */
  submits: boolean;
  /** Enter would discard the answers: Cancel is highlighted on the review. */
  cancels: boolean;
  text: string;
}

const border = /^[─━]{12,}(?:[ \u00a0]+[^\r\n]*[ \u00a0]+[─━]+)?\s*$/;
// One question shows its name; several show one tab each and a Submit tab.
const heading = /^\s*Ask(?: · \S.*|\s{2,}\S.*\sSubmit\s*)$/;
// 2.1.340 wrote the key names with a capital, later releases without.
const hint = /^\s*↑\/↓ to navigate · (?:[^·]+ · )*esc to cancel\s*$/i;
const checkbox = /^\s*(?:❯\s+)?\d+\. \[[ ✔✓xX]\] \S/;
const endRow = /^\s*(?:❯\s+)?(Submit|Next)\s*$/;

/** Read a multiple-choice or review page. Anything else is not claimed here. */
export function askPanel(lines: string[]): AskPanel | undefined {
  const filled = lines.findLastIndex(
    (line) => line.trim() && !border.test(line),
  );
  const start = lines.findLastIndex(
    (line, i) => i > 0 && heading.test(line) && border.test(lines[i - 1]),
  );
  if (start < 0 || filled <= start || !hint.test(lines[filled])) return;
  const rows = lines.slice(start + 1, filled).filter((line) => line.trim());
  const marked = rows.filter((row) => /^\s*❯/.test(row));
  if (marked.length !== 1) return;
  const text = lines.slice(start, filled + 1).join('\n');
  const offers = (action: string) =>
    lines[filled].toLowerCase().includes(` · ${action} · `);

  if (
    offers('enter to select') &&
    /^\s*(?:❯\s+)?1\. Submit answers\s*$/.test(rows.at(-2) ?? '') &&
    /^\s*(?:❯\s+)?2\. Cancel\s*$/.test(rows.at(-1) ?? '')
  )
    return {
      page: 'review',
      toggle: false,
      submits: true,
      cancels: marked[0] === rows.at(-1),
      text,
    };

  const end = endRow.exec(rows.at(-1) ?? '')?.[1];
  if (!end || rows.filter((row) => checkbox.test(row)).length < 2) return;
  if (marked[0] === rows.at(-1))
    return offers('enter to confirm')
      ? {
          page: 'end',
          toggle: false,
          submits: end === 'Submit',
          cancels: false,
          text,
        }
      : undefined;
  const toggle = offers('space to toggle');
  // The free-text row is the only one that offers Enter instead of Space.
  if (!checkbox.test(marked[0]) || !(toggle || offers('enter to confirm')))
    return;
  return { page: 'checkboxes', toggle, submits: false, cancels: false, text };
}
