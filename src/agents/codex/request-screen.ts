import {
  hintsAre,
  optionKeys,
  requestScreen,
  type ScreenRequest,
} from '../shared/request-screen';

/** Each choice names its own key, so a changed key map is not recognised. */
const answers = {
  'Yes, proceed (y)': { approve: 'y' },
  'No, continue without running it (d)': { deny: 'd' },
  'No, and tell Codex what to do differently (esc)': { denyAndStop: 'escape' },
} as const;
/** The other choices that Codex adds to a command. They have no key here. */
const wider =
  /^Yes, and (?:don't ask again for|allow these permissions for this session) ?.*\([a-z]\)$/;
const question = /^ {2}(?:Would you like to|Do you want to) /;
const COMMAND = '  Would you like to run the following command?';
const details =
  /^ {2}(?:(?:Thread|Environment|Reason|Permission rule): |\$ )\S/;

/** The request that Codex shows, if DeckShep knows its layout exactly. Of the
 * approvals, only a command is known. Edits, network access and permissions for
 * a whole turn are answered in Rex. */
export function codexRequest(screen: string): ScreenRequest | undefined {
  const found = requestScreen(screen, '›');
  if (!found) return;
  const { lines, first, labels, hints } = found;
  const above = lines.slice(0, first);
  if (
    hintsAre(
      hints,
      'tab to add notes',
      'enter to submit answer',
      'esc to interrupt',
    )
  ) {
    const top = above.findLastIndex((line) =>
      /^ {2}Question 1\/1 \(1 unanswered\)$/.test(line),
    );
    const free = /^None of the above(?: |$)/.test(labels.at(-1)!);
    const keys = optionKeys(labels.length - (free ? 1 : 0));
    return top < 0 || !keys
      ? undefined
      : { kind: 'question', text: found.text(top), keys };
  }
  // A command can hold a line like this one, so a second one is never settled.
  const top = above.findIndex((line) => question.test(line));
  if (
    above[top] !== COMMAND ||
    above.slice(top + 1).some((line) => question.test(line)) ||
    above[top + 1] ||
    !details.test(above[top + 2] ?? '') ||
    !hintsAre(hints, 'press enter to confirm or esc to cancel') ||
    // A long command is cut, and only another view shows all of it.
    above.slice(top).some((line) => /\[… \d+ lines\]/.test(line))
  )
    return;
  const keys: ScreenRequest['keys'] = {};
  for (const label of labels) {
    if (Object.hasOwn(answers, label))
      Object.assign(keys, answers[label as keyof typeof answers]);
    else if (!wider.test(label)) return;
  }
  return keys.approve
    ? { kind: 'approval', text: found.text(top), keys }
    : undefined;
}
