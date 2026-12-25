import {
  hintsAre,
  optionKeys,
  requestScreen,
  type ScreenRequest,
} from '../shared/request-screen';

/** Each choice names its own key, so a changed key map is not recognised. */
const answers = {
  'Yes, proceed (y)': { approve: 'y' },
  'Yes, just this once (y)': { approve: 'y' },
  'No, continue without running it (d)': { deny: 'd' },
  'No, and tell Codex what to do differently (esc)': { denyAndStop: 'escape' },
} as const;

/** The request that Codex shows, if DeckShep knows its layout exactly. Other
 * requests, such as extra permissions for a whole turn, have no **Approve**. */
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
    const free = /^None of the above(?: {2,}|\n|$)/.test(labels.at(-1)!);
    const keys = optionKeys(labels.length - (free ? 1 : 0));
    return top < 0 || !keys
      ? undefined
      : { kind: 'question', text: found.text(top), keys };
  }
  const top = above.findLastIndex((line) =>
    /^ {2}(?:Would you like to|Do you want to) .*\?$/.test(line),
  );
  if (
    top < 0 ||
    !hintsAre(hints, 'press enter to confirm or esc to cancel') ||
    // A long command is cut, and only another view shows all of it.
    above.slice(top).some((line) => /\[… \d+ lines\]/.test(line))
  )
    return;
  const keys: ScreenRequest['keys'] = {};
  for (const [label, key] of Object.entries(answers))
    if (labels.includes(label)) Object.assign(keys, key);
  return keys.approve
    ? { kind: 'approval', text: found.text(top), keys }
    : undefined;
}
