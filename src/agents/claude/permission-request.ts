import type { RexAnswer } from '../../domain/chat-replies';
import { parse } from '../../schemas';

export const claudeOptions = [
  'option1',
  'option2',
  'option3',
  'option4',
] as const;
export const CLAUDE_STOP =
  'The user pressed Stop on their Stream Deck. Do not use any more tools or try another way. End your turn now.';

type Question = { question: string; labels: string[] };
/** One question with one choice of two to four options, or nothing. */
export function oneQuestion(input: unknown): Question | undefined {
  const { questions } = (input ?? {}) as { questions?: unknown };
  if (!Array.isArray(questions) || questions.length !== 1) return;
  const asked = questions[0] as Record<string, unknown> | null;
  const options = asked?.options;
  if (!asked || typeof asked.question !== 'string' || !Array.isArray(options))
    return;
  const labels = options.map(
    (option) => (option as { label?: unknown } | null)?.label,
  );
  return asked.question &&
    // A flag such as multiSelect means more than one plain choice.
    !Object.values(asked).includes(true) &&
    labels.length >= 2 &&
    labels.length <= 4 &&
    labels.every((label) => typeof label === 'string' && label) &&
    new Set(labels).size === labels.length
    ? { question: asked.question, labels: labels as string[] }
    : undefined;
}
export type ClaudeAsk = { tool: string; input: Record<string, unknown> } & (
  | {
      kind: 'approval';
      /** Rules and folders that the dialog's other choices name. */
      suggestions?: unknown;
    }
  | ({ kind: 'question' } & Question)
);
/** What a permission hook's event asks, or nothing when only Claude's own
 * dialog should answer. */
export function readClaudeAsk(event: Buffer): ClaudeAsk | undefined {
  const {
    tool_name: tool,
    tool_input: input,
    permission_suggestions: suggestions,
  } = parse('macPermission', event);
  if (tool === 'AskUserQuestion') {
    const question = oneQuestion(input);
    return question && { kind: 'question', tool, input, ...question };
  }
  // Approving a plan also changes the permission mode.
  return tool.endsWith('PlanMode')
    ? undefined
    : { kind: 'approval', tool, input, suggestions };
}
/** The documented hook output for one press. */
export function claudeAnswer(
  ask: ClaudeAsk,
  action: RexAnswer,
): object | undefined {
  const decide = (decision: object) => ({
    hookSpecificOutput: { hookEventName: 'PermissionRequest', decision },
  });
  if (ask.kind === 'question') {
    const label =
      ask.labels[claudeOptions.findIndex((name) => name === action)];
    return label
      ? decide({
          behavior: 'allow',
          updatedInput: { ...ask.input, answers: { [ask.question]: label } },
        })
      : undefined;
  }
  if (action === 'approve') return decide({ behavior: 'allow' });
  if (action === 'deny')
    return decide({
      behavior: 'deny',
      message: 'The user denied this request on their Stream Deck.',
    });
  return action === 'denyAndStop'
    ? decide({ behavior: 'deny', message: CLAUDE_STOP, interrupt: true })
    : undefined;
}

/** What each tool's dialog was seen to show in full. Another field could hold
 * something that the dialog leaves out. Write and Edit are not here: their dialog
 * also shows lines of the file on disk, and the hook does not say how many. */
const shownFields: Record<string, readonly string[]> = {
  Bash: ['command', 'description', 'timeout', 'run_in_background'],
  Read: ['file_path', 'offset', 'limit'],
  WebFetch: ['url', 'prompt'],
};
/** Rows of the dialog around the request. Measured: 14 to 16 for approvals. */
const FRAME_ROWS = 20;
const QUESTION_FRAME_ROWS = 12;

/** The rows of the text in columns that are narrower than the dialog's, so it never
 * needs more. A line breaks before a word that no longer fits, and a word longer
 * than a whole row breaks anywhere. */
function rowsOf(value: unknown, columns: number): number {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  let rows = 0;
  for (const line of text.split(/\r\n|[\r\n]/)) {
    rows++;
    let column = -1;
    for (const word of line.replaceAll('\t', ' '.repeat(8)).split(' ')) {
      // A wide character needs two columns.
      const width = word.length + word.replace(/[\x20-\x7e]/g, '').length;
      if (column + 1 + width <= columns) {
        column += 1 + width;
        continue;
      }
      if (column >= 0) rows++;
      const full = Math.max(0, Math.ceil(width / columns) - 1);
      rows += full;
      column = width - full * columns;
    }
  }
  return rows;
}
/**
 * Whether Claude's dialog can show the whole request in a terminal of this size.
 * It cuts a taller one and says "N more lines", and the hook is not told. So this
 * counts more rows than the dialog needs, and refuses what it does not know.
 */
export function claudeAskFits(
  ask: ClaudeAsk,
  { rows, cols }: { rows?: unknown; cols?: unknown },
): boolean {
  const { tool, input } = ask;
  if (!Number.isSafeInteger(rows) || !Number.isSafeInteger(cols)) return false;
  const columns = Math.floor(((cols as number) - 10) * 0.75);
  if (columns < 40) return false;
  const count = (value: unknown) => rowsOf(value, columns);
  if (ask.kind === 'question') {
    const [asked] = input.questions as Record<string, unknown>[];
    const options = asked.options as Record<string, unknown>[];
    // A preview is drawn beside the options, in a layout that nobody measured.
    if (options.some((option) => 'preview' in option)) return false;
    const texts = options.flatMap(({ label, description }) => [
      label,
      description ?? '',
    ]);
    const needed = [asked.question, ...texts].reduce<number>(
      (sum, value) => sum + count(value),
      QUESTION_FRAME_ROWS,
    );
    return needed <= (rows as number);
  }
  const shown = Object.hasOwn(shownFields, tool) && shownFields[tool];
  if (!shown || Object.keys(input).some((name) => !shown.includes(name)))
    return false;
  let needed = FRAME_ROWS;
  for (const value of Object.values(input)) needed += count(value);
  // The other choices name folders and rules, so they can wrap too.
  if (ask.suggestions) needed += count(ask.suggestions) - 1;
  return needed <= (rows as number);
}
