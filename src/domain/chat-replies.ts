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
export type RexAction = NonNullable<(typeof rexRow)[number]>;
export function isWindowReply(
  app: string,
  action: string,
): action is ReplyAction | RexAction {
  if (app === 'rex') return action === 'queue' || action === 'interrupt';
  return app !== 'herdr' && isReplyAction(action);
}
/** Only the desktop apps have dictation that DeckShep may start (ADR 0010). */
export const isDictation = (app: string, action: string) =>
  action === 'dictate' && (app === 'claude' || app === 'codex');
