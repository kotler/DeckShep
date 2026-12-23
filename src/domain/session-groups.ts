import type { AgentSnapshot } from './types';

/** Agent keys in one bank (row 1 of the deck). */
export const BANK_SIZE = 5;

/** A key position on the agent row. Session keys leave `block` empty. */
export interface RowSlot {
  session: string;
  block: string;
}

/** One session key: the agent whose state it shows, and how many are live. */
export interface SessionSummary {
  /** The agent that needs the user most; its state is the session's state. */
  shown: AgentSnapshot;
  count: number;
  selected: boolean;
}

/** Most urgent first; `unknown` never hides a state that was read. */
export const STATE_RANK: Readonly<Record<AgentSnapshot['state'], number>> = {
  blocked: 0,
  error: 1,
  done: 2,
  working: 3,
  idle: 4,
  unknown: 5,
};

/**
 * One slot per session, ordered by the session's first agent slot. Agent slots
 * are sticky, so session keys keep their places until Collapse.
 */
export function sessionSlots(slots: readonly RowSlot[]): RowSlot[] {
  return [...new Set(slots.map((slot) => slot.session))].map((session) => ({
    session,
    block: '',
  }));
}

/**
 * The slots the agent row pages through: every agent slot without grouping,
 * one slot per session in the session list, or the open session's agents.
 */
export function rowSlots(
  slots: readonly RowSlot[],
  grouped: boolean,
  openSession: string | null,
): readonly RowSlot[] {
  if (!grouped) return slots;
  return openSession === null
    ? sessionSlots(slots)
    : slots.filter((slot) => slot.session === openSession);
}

/**
 * The aggregate state of a session's live agents, or null when none is left.
 * Ties go to the first entry, so callers pass entries in slot order.
 */
export function summarizeSession(
  entries: readonly { shown: AgentSnapshot; selected: boolean }[],
): SessionSummary | null {
  if (!entries.length) return null;
  const top = entries.reduce((best, entry) =>
    STATE_RANK[entry.shown.state] < STATE_RANK[best.shown.state] ? entry : best,
  );
  return {
    shown: top.shown,
    count: entries.length,
    selected: entries.some((entry) => entry.selected),
  };
}
