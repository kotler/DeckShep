/** What a row three key can send to a desktop chat (ADR 0010). */
export const replyActions = [
  'approve',
  'deny',
  'denyAndStop',
  'option1',
  'option2',
  'option3',
  'option4',
  'queue',
  'stopNextStep',
] as const;
export type ReplyAction = (typeof replyActions)[number];
export const isReplyAction = (action: string): action is ReplyAction =>
  replyActions.some((name) => name === action);

/** The Mac row grants only these existing Rex controls (ADR 0012). */
export const rexRow = [
  undefined,
  'queue',
  undefined,
  undefined,
  'interrupt',
] as const;
/** Answers to the request that a Rex agent shows in its terminal (ADR 0012). */
export const rexAnswers = [
  'approve',
  'deny',
  'denyAndStop',
  'option1',
  'option2',
  'option3',
  'option4',
] as const;
export type RexAnswer = (typeof rexAnswers)[number];
export const isRexAnswer = (action: string): action is RexAnswer =>
  rexAnswers.some((name) => name === action);
export type RexAction = NonNullable<(typeof rexRow)[number]> | RexAnswer;
export function isWindowReply(
  app: string,
  action: string,
): action is ReplyAction | RexAction {
  if (app === 'rex')
    return action === 'queue' || action === 'interrupt' || isRexAnswer(action);
  return app !== 'herdr' && isReplyAction(action);
}
/** On Mac only the desktop apps have dictation that DeckShep may start (ADR 0010).
 * On Omarchy it goes to the window in front, which has a Hyprland window ID. */
export const isDictation = (scope: string, app: string, action: string) =>
  action === 'dictate' &&
  ((scope === 'omarchy' && /^[a-f0-9]{1,16}$/.test(app)) ||
    (scope === 'mac' && (app === 'claude' || app === 'codex')));
