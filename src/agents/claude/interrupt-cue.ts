const spinner =
  /^[✢✳✶✻✽·]\s+([\p{L}][\p{L} '-]{0,48})…(?:\s+\([^()\n]{1,100}\))?$/u;
const shortcut =
  /^(?:[◐◑◒◓]\s+\S+\s*·\s*\/[\w-]+|●\s+(?:low|medium|high|xhigh|max)\s*·\s*\/effort)$/u;

// A named chat can put its name in the upper border.
const border = /^[─━]{12,}(?:\s+\S.*\s+[─━]+)?$/;
const badge =
  /^(?:⏵⏵|⏸|◯|○|●)\s*(?:accept edits|plan mode|bypass permissions|auto mode|manual mode|default mode)(?: on)?(?:\s*\(shift\+tab to cycle\))?$/i;
const hint = /^(?:esc to interrupt|← for agents|\? for shortcuts)$/i;
const parts = (row: string) => row.split(/\s*·\s*/).filter(Boolean);
const native = (row: string) =>
  parts(row).every((part) => badge.test(part) || hint.test(part));
// Vim's mode, a selected option, or a key that does something else. Escape
// could close that surface instead of stopping the turn.
const obstruction =
  /^(?:--\s*\w|[❯›]|\d+\.\s)|(?:\b(?:enter|return|tab|space|esc|escape|ctrl\+\w|shift\+\w+)|[↑↓←→])[^|]*?\s+to\s+(?!interrupt\b)\w/i;

/** Claude's live activity row, looking up from the composer. Only its own
 * shortcut row, or a tip row directly under the spinner, may come between.
 * An earlier activity line in the transcript never counts. */
function activityRow(rows: string[], upper: number) {
  const filled = (from: number) =>
    rows.slice(0, Math.max(from, 0)).findLastIndex((row) => row.trim());
  let i = filled(upper);
  if (shortcut.test(rows[i]?.trim() ?? '')) i = filled(i);
  if (/^\s+⎿\s/.test(rows[i] ?? '')) i--;
  const label = spinner.exec(rows[i]?.trim() ?? '')?.[1];
  return label ? { i, label } : undefined;
}

/** The structural check that failed. It never carries screen text. */
export type InterruptObstacle =
  'no-composer' | 'composer-text' | 'unknown-footer' | 'no-activity';

/** Look for the native working cues around Claude's empty composer. */
export function claudeInterruptObstacle(
  text: string,
  evidence?: 'verified-busy-registration',
): InterruptObstacle | undefined {
  const rows = text.trimEnd().split('\n');
  const lines = rows.map((line) => line.trim());
  const lower = lines.findLastIndex((line) => border.test(line));
  const upper = lines
    .slice(0, lower)
    .findLastIndex((line) => border.test(line));
  if (upper < 0 || !lines[upper + 1].startsWith('❯')) return 'no-composer';
  if (lower !== upper + 2 || lines[upper + 1] !== '❯') return 'composer-text';

  // A custom status line can hold any text, so it proves nothing. Claude draws
  // it above its own mode and shortcut row, which a menu or dialog replaces.
  // Without that row, accept only one row that has fields split by "|".
  const footer = lines.slice(lower + 1).filter(Boolean);
  const own = native(footer.at(-1) ?? '') ? (footer.pop() ?? '') : undefined;
  if (
    footer.some(
      (row) =>
        !native(row) &&
        (obstruction.test(row) ||
          (own === undefined && (footer.length > 1 || !/\s\|\s/.test(row)))),
    ) ||
    (own === undefined && footer.every(native))
  )
    return 'unknown-footer';
  const hints = parts(own ?? '');
  if (hints.some((part) => /^esc to interrupt$/i.test(part))) return;

  // During streaming the spinner can disappear. Only the Rex caller that
  // revalidates the rendered busy registration may use the normal mode footer.
  if (
    evidence === 'verified-busy-registration' &&
    hints.some((part) => badge.test(part))
  )
    return;

  // Claude may hide shortcut hints. Its spinner then has to prove the turn.
  return activityRow(rows, upper) ? undefined : 'no-activity';
}

export const hasClaudeInterruptCue = (
  text: string,
  evidence?: 'verified-busy-registration',
) => !claudeInterruptObstacle(text, evidence);

/** Compare repaints only on the native activity row above an empty composer. */
export function interruptFrameIdentity(vt: string, text: string) {
  if (!hasClaudeInterruptCue(text)) return vt;
  const rows = vt.split('\n');
  const plain = rows.map((row) =>
    row.replace(/\x1b\[[\d;]*m/g, '').replace(/\x1b\[\d+C/g, ' '),
  );
  const prompt = plain.findLastIndex((row) => /^\s*❯\s*$/.test(row));
  if (prompt < 2 || !border.test(plain[prompt - 1].trim())) return vt;
  const activity = activityRow(plain, prompt - 1);
  if (!activity) return vt;
  const { i, label } = activity;
  rows[i] = '✻ ' + label + '…';
  // Tool progress above the native spinner repaints independently. Compare
  // the verified cue, its screen position, the complete composer and footer.
  return i + ':' + rows.slice(i).join('\n');
}
