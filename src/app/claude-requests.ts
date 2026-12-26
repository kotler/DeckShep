import type { ClaudeAsk } from '../agents/claude/permission-request';
import type { ClaudeWait } from '../agents/claude/keyboard-identity';

/** A request of Claude in a terminal. Its hook waits for one answer. */
export interface ClaudeRequest {
  id: string;
  ask: ClaudeAsk;
  /** Aborted once an answer cannot count. */
  ended: AbortSignal;
  /** `unknown` means that Claude may not have it. Never answer again. */
  answer(output: object): Promise<'printed' | 'passed' | 'ended' | 'unknown'>;
}
/** Requests that DeckShep's Claude hook brought from terminals. */
export interface ClaudeRequests {
  /** Whether the hook is on and may be answered here. */
  readonly enabled: boolean;
  /** Follows consent. Without it every request goes straight to Claude. */
  allow(on: boolean): void;
  /** The agents that have a key. Nobody could answer another one here. */
  follow(pids: Iterable<number>): void;
  /** The request that this Claude shows now, or nothing if that is unsure. */
  find(waiting: ClaudeWait): ClaudeRequest | undefined;
  listen(changed: (event: 'came' | 'ended', pid: number) => void): void;
}
