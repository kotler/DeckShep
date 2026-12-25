import {
  hintsAre,
  optionKeys,
  requestScreen,
  type ScreenRequest,
} from '../shared/request-screen';

const NO = 'No';
const NO_AND_TELL = 'No, and tell Claude what to do differently';
/** Shown with an account only. It answers nothing. */
const REPORT = 'ctrl+x r to report unwanted prompt';
const border = /^[─━]{12,}$/;

/**
 * The request that Claude Code shows, if DeckShep knows its layout exactly.
 *
 * A digit answers at once, whatever is highlighted. It would only be typed while
 * a reason is being written, which changes the label or the hints. **Yes** has
 * to stand alone, because the other choices add a rule or change the mode, and
 * their numbers differ between requests. Claude has no key for a plain Deny: its
 * **No** also ends the turn.
 */
export function claudeRequest(screen: string): ScreenRequest | undefined {
  // On a row of its own, with or without a space above it.
  const rows = screen.trimEnd().split('\n');
  if (rows.at(-1)!.replaceAll('\u00a0', ' ').trim().toLowerCase() === REPORT)
    rows.pop();
  const found = requestScreen(rows.join('\n'), '❯');
  if (!found) return;
  const { lines, first, labels } = found;
  const hints = found.hints.filter((hint) => hint !== REPORT);
  const top = lines.slice(0, first).findLastIndex((line) => border.test(line));
  if (top < 0) return;
  const text = found.text(top + 1);
  if (
    hintsAre(hints, '↑/↓ to navigate', 'enter to select', 'esc to cancel') &&
    /^Type something(?: else|\.)?$/.test(labels.at(-1)!)
  ) {
    const keys = optionKeys(labels.length - 1);
    return keys && { kind: 'question', text, keys };
  }
  let above = first;
  while (above > 0 && lines[above - 1].trim()) above--;
  const no = hintsAre(hints, 'enter to confirm', 'esc to cancel')
    ? NO_AND_TELL
    : hintsAre(hints, 'esc to cancel') ||
        hintsAre(hints, 'tab to amend', 'esc to cancel')
      ? NO
      : undefined;
  if (
    !no ||
    !/^ Do you want to /.test(lines[above]) ||
    labels.at(-1) !== no ||
    labels[0] !== 'Yes' ||
    !labels
      .slice(1, -1)
      .every((label) => /^Yes, and (?!tell Claude)/.test(label))
  )
    return;
  return {
    kind: 'approval',
    text,
    keys: { approve: '1', denyAndStop: 'escape' },
  };
}
