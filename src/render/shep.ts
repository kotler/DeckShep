/**
 * Shep, an Australian Shepherd who now and then visits a working agent's key, and the
 * sheep that sometimes comes instead (ADR 0011). A visit says nothing about the work: no
 * prop, direction or character stands for progress.
 */
import { shepArt, shepPalette } from './shep-art';

export type ShepScene = keyof typeof shepArt;
export const shepScenes = ['wave', 'peek', 'fetch', 'flyby'] as const;
export const sheepScenes = ['graze', 'hop', 'look'] as const;
/** One visit is 1.75 seconds: 14 poses, eight a second. */
export const SHEP_POSES = 14;
export const SHEP_POSE_MS = 125;
/** A pixel of the art is two of the deck's, so its edges stay sharp there. */
const GRID = 36;
const PIXEL = 4;

/** One pose of a visit, on the key's 144 x 144 canvas. */
export function shepPose(scene: ShepScene, pose: number): string {
  const paths = new Map<string, string>();
  let at = 0;
  for (const [, count, letter] of (shepArt[scene][pose] ?? '').matchAll(
    /(\d*)([A-Za-z.])/g,
  )) {
    let left = Number(count || 1);
    while (left) {
      const x = at % GRID,
        run = Math.min(left, GRID - x);
      if (letter !== '.')
        paths.set(
          letter,
          (paths.get(letter) ?? '') +
            `M${x * PIXEL} ${Math.floor(at / GRID) * PIXEL}h${run * PIXEL}v${PIXEL}h${-run * PIXEL}z`,
        );
      at += run;
      left -= run;
    }
  }
  return [...paths]
    .map(([letter, d]) => `<path d="${d}" fill="${shepPalette[letter]}"/>`)
    .join('');
}
