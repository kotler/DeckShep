/**
 * How a whole key moves once, and then stands still again (ADR 0011). Nothing is drawn
 * on top: the deck's keys are recessed, so marks at their edges are hard to see.
 */
import type { CueKind } from '../domain/motion-cues';

/** Elgato asks for at most ten images a second. Only one key moves at a time. */
export const CUE_FRAME_MS = 100;
interface Pose {
  /** At most 1.08, or the longest text would leave the key. */
  scale: number;
  x?: number;
  y?: number;
}
/** A smaller key has room to move without losing its text. */
const LOOSE = 0.92;
const beat: Pose[] = [{ scale: 1.08 }, { scale: 0.84 }, { scale: 1.08 }];
const rest: Pose = { scale: 1 };
const shift = (axis: 'x' | 'y', ...steps: number[]) =>
  steps.map((step) => ({ scale: LOOSE, [axis]: step }));
const poses: Record<CueKind, Pose[]> = {
  /** Two heartbeats. */
  waiting: [...beat, rest, rest, ...beat],
  /** A head that shakes no. */
  error: shift('x', -10, 10, -10, 10, -5),
  /** A hop and a small one after it. */
  done: shift('y', -6, -10, -4, 2, -4),
  /** The key pops up where the jump ended. */
  arrived: [{ scale: 0.86 }, { scale: 0.96 }, { scale: 1.06 }],
};
export const cueFrames: Record<CueKind, number> = {
  waiting: poses.waiting.length,
  error: poses.error.length,
  done: poses.done.length,
  arrived: poses.arrived.length,
};

/** One frame of the move, around the middle of the 144 x 144 canvas. */
export function cueTransform(kind: CueKind, frame: number): string {
  const { scale, x = 0, y = 0 } = poses[kind][frame] ?? rest;
  const at = (by: number) => Number((72 - 72 * scale + by).toFixed(2));
  return `translate(${at(x)} ${at(y)}) scale(${scale})`;
}
