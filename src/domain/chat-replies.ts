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
