/**
 * The marks of ADR 0011 that move once and then leave the key as it was. They stay at
 * the key's edges, below the state or around the dot, so they never cross any text.
 */
import type { CueKind } from '../domain/motion-cues';

/** Eight images a second, like Shep. */
export const CUE_FRAME_MS = 125;
/** Opacity or size per frame. Their number is how long the cue takes. */
const arms = [16, 28, 40, 40, 40, 40, 40, 40];
const edges = [112, 86, 60, 34];
const fade = [1, 1, 0.8, 0.6, 0.4, 0.2];
const rings = [12.5, 14, 15.5, 15.5];
export const cueFrames: Record<CueKind, number> = {
  waiting: arms.length,
  error: edges.length,
  done: fade.length,
  arrived: rings.length,
};
const line = (d: string, color: string, width: number, opacity = 1) =>
  `<path d="${d}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"${opacity < 1 ? ` opacity="${opacity}"` : ''}/>`;

/** One frame on the key's 144 x 144 canvas. `under` is where the state's line may go. */
export function cueMark(
  kind: CueKind,
  frame: number,
  color: string,
  under: number,
): string {
  switch (kind) {
    case 'waiting': {
      const arm = arms[frame];
      const corners = [
        `M4.5 ${8 + arm}V15a10.5 10.5 0 0 1 10.5-10.5H${8 + arm}`,
        `M${136 - arm} 4.5H129a10.5 10.5 0 0 1 10.5 10.5V${8 + arm}`,
        `M139.5 ${136 - arm}V129a10.5 10.5 0 0 1-10.5 10.5H${136 - arm}`,
        `M${8 + arm} 139.5H15a10.5 10.5 0 0 1-10.5-10.5V${136 - arm}`,
      ];
      const left = arms.length - frame;
      return line(corners.join(''), color, 4, left > 2 ? 1 : left / 3);
    }
    case 'error': {
      const half = edges[frame] / 2;
      const [from, to] = [72 - half, 72 + half];
      return line(
        `M${from} 4.5H${to}M${from} 139.5H${to}M4.5 ${from}V${to}M139.5 ${from}V${to}`,
        color,
        4,
      );
    }
    case 'done':
      return line(`M14 ${under}H130`, color, 4, fade[frame]);
    case 'arrived': {
      // Over the dot only: Status band has text below it.
      const r = rings[frame];
      return line(
        `M${124 - r} 20a${r} ${r} 0 0 1 ${2 * r} 0`,
        color,
        3,
        frame === rings.length - 1 ? 0.5 : 1,
      );
    }
  }
}
