/**
 * Shep, an Australian Shepherd who now and then visits a working agent's key, and the
 * sheep that sometimes wanders in first (ADR 0011). DeckShep's own artwork. A visit says
 * nothing about the work: no prop, direction or character stands for progress.
 */
export const shepScenes = ['wave', 'peek', 'fetch', 'flyby'] as const;
export type ShepScene = (typeof shepScenes)[number] | 'sheep';
/** One visit is 1.75 seconds: 14 poses, eight a second. */
export const SHEP_POSES = 14;
export const SHEP_POSE_MS = 125;

const EDGE = '#0b1017';
const COAT = '#9fb3c8';
const DARK = '#4b5a70';
const FUR = '#f1f5f9';
const TAN = '#cf8648';
const WOOL = '#f6f0e2';

const move = (x: number, y: number, body: string, turn = 0, scale = 1) =>
  `<g transform="translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${turn.toFixed(1)}) scale(${scale})">${body}</g>`;
/** Shapes with a dark edge around all of them, so that they stand out on any key. */
const edged = (shapes: string, width = 5) =>
  `<g fill="${EDGE}" stroke="${EDGE}" stroke-width="${width}" stroke-linejoin="round">${shapes.replace(/ fill="[^"]*"/g, '')}</g>${shapes}`;
const shape = (d: string, fill: string) => `<path d="${d}" fill="${fill}"/>`;
const line = (d: string, color: string, width: number) =>
  `<path d="${d}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"/>`;
const dot = (x: number, y: number, r: number, fill: string) =>
  `<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}"/>`;

interface Look {
  blink?: boolean;
  /** Raises the ear on the right, in degrees. */
  ear?: number;
  /** Something in the mouth instead of a smile. */
  holds?: string;
  /** Without the white chest, for a head that hangs or flies. */
  chest?: boolean;
}
/** Shep's face, about 76 wide and 80 high around its middle. */
function shep({ blink, ear = 0, holds, chest = true }: Look = {}): string {
  const EAR =
    'M-15 -28C-30 -38 -43 -24 -39 -4C-38 3 -32 3 -29 -3C-26 -10 -20 -13 -15 -20Z';
  const eye = (x: number) =>
    blink
      ? line(`M${x - 5} -8Q${x} -4 ${x + 5} -8`, EDGE, 3)
      : dot(x, -8, 6, EDGE) +
        dot(x, -8, 4.4, '#8fd4ff') +
        dot(x, -8, 2.6, EDGE) +
        dot(x + 1.6, -10, 1.5, '#fff');
  return (
    edged(
      (chest
        ? shape(
            'M-27 6C-38 14 -36 24 -31 27C-34 38 -24 42 -17 40C-11 48 -3 48 0 45C3 48 11 48 17 40C24 42 34 38 31 27C36 24 38 14 27 6Z',
            FUR,
          )
        : '') +
        shape(
          'M-25 -12C-25 -30 -13 -34 0 -34C13 -34 25 -30 25 -12C29 4 20 14 11 20C5 27 -5 27 -11 20C-20 14 -29 4 -25 -12Z',
          COAT,
        ) +
        shape(EAR, DARK) +
        `<g transform="rotate(${-ear} 18 -24)">${shape(mirrored(EAR), DARK)}</g>`,
    ) +
    // A darker patch over one eye, tan cheeks and a white blaze.
    shape(
      'M6 -33C18 -33 25 -28 25 -12C25 -4 14 2 8 -2C4 -10 4 -22 6 -33Z',
      '#6d7f96',
    ) +
    shape('M-26 -4C-21 -2 -14 4 -12 16L-13 19C-22 13 -28 4 -26 -4Z', TAN) +
    shape('M26 -4C21 -2 14 4 12 16L13 19C22 13 28 4 26 -4Z', TAN) +
    shape(
      'M-5 -34C-3 -22 -4 -12 -8 -4C-17 4 -14 21 0 25C14 21 17 4 8 -4C4 -12 3 -22 5 -34Z',
      FUR,
    ) +
    dot(-13, -19, 3, TAN) +
    dot(13, -19, 3, TAN) +
    eye(-13) +
    eye(13) +
    (holds ??
      shape('M-5 14C-5 26 5 26 5 14Z', '#ff8fa8') +
        line('M-9 11C-7 16 -2 16 0 12C2 16 7 16 9 11', EDGE, 2.6)) +
    `<ellipse cx="0" cy="5" rx="6.5" ry="5" fill="${EDGE}"/>`
  );
}
/** The same outline on the other side of the face. */
const mirrored = (d: string) =>
  d.replace(
    /(-?[\d.]+) (-?[\d.]+)/g,
    (_, x: string, y: string) => `${-Number(x)} ${y}`,
  );
/** A front paw on its arm. The elbow is at 0,0 and the paw above it. */
const paw = () =>
  edged(
    shape('M-7 2L-7 -22L7 -22L7 2Z', COAT) +
      shape('M-10 -26C-10 -40 10 -40 10 -26C10 -16 -10 -16 -10 -26Z', FUR),
  ) + line('M-3.5 -35V-29M3.5 -35V-29', DARK, 2.2);
function sheep(blink = false): string {
  const eye = (x: number) =>
    blink
      ? line(`M${x - 4} -2H${x + 4}`, '#fff', 2.6)
      : dot(x, -2, 5, '#fff') + dot(x + 1.4, -1.4, 2.6, EDGE);
  return (
    edged(
      [
        [-20, 6, 15],
        [20, 6, 15],
        [-15, -16, 15],
        [15, -16, 15],
        [0, -24, 15],
        [-14, 26, 15],
        [14, 26, 15],
        [0, 4, 24],
      ]
        .map(([x, y, r]) => dot(x, y, r, WOOL))
        .join('') +
        shape('M-14 -4C-26 -14 -38 -8 -40 0C-32 8 -22 6 -14 4Z', '#5a5263') +
        shape('M14 -4C26 -14 38 -8 40 0C32 8 22 6 14 4Z', '#5a5263'),
    ) +
    shape(
      'M-15 -8C-15 -18 15 -18 15 -8C17 8 10 26 0 26C-10 26 -17 8 -15 -8Z',
      '#5a5263',
    ) +
    [
      [-9, -18, 8],
      [0, -20, 9],
      [9, -18, 8],
    ]
      .map(([x, y, r]) => dot(x, y, r, WOOL))
      .join('') +
    eye(-7) +
    eye(7) +
    line('M-3 15L0 18L3 15', '#d9cfe0', 2.4)
  );
}
const ball =
  dot(0, 0, 9, '#d8f04a') +
  line('M-7 -5C-2 -2 -2 2 -7 5M7 -5C2 -2 2 2 7 5', '#fff', 2);

/** From 0 to 1 and back: in over the first poses, out over the last. */
const visit = (pose: number, into = 3, out = 3) => {
  const t = Math.min(1, (pose + 1) / into, (SHEP_POSES - pose - 0.5) / out);
  return 1 - (1 - t) ** 2;
};
const between = (from: number, to: number, t: number) => from + (to - from) * t;

/** One pose of a visit, on the key's 144 x 144 canvas. */
export function shepPose(scene: ShepScene, pose: number): string {
  const here = visit(pose);
  switch (scene) {
    case 'wave': {
      const x = between(190, 110, here);
      const wave = pose > 2 && pose < 11 ? [0, 15, 0, -15][pose % 4] : 0;
      return (
        move(x, 112, shep({ blink: pose === 9 }), -7, 0.78) +
        move(x - 32, 138, paw(), wave - 6, 0.85)
      );
    }
    case 'peek':
      return move(
        66,
        between(-40, 16, here),
        shep({ blink: pose === 6, chest: false }),
        180 + (pose % 4 < 2 ? 5 : -5),
        0.8,
      );
    case 'fetch': {
      const caught = pose >= 6;
      const t = Math.min(1, (pose + 1) / 7);
      const x =
        pose < 6
          ? between(-40, 38, 1 - (1 - t) ** 2)
          : between(38, -24, Math.max(0, pose - 9) / 4);
      const roll = move(
        between(150, 46, t),
        126 - Math.abs(Math.sin(t * Math.PI * 2)) * 22,
        edged(ball, 4),
        -t * 300,
      );
      return (
        (caught ? '' : roll) +
        move(
          x,
          112,
          shep({ holds: caught ? move(0, 17, edged(ball, 4)) : undefined }),
          caught && pose < 10 ? [8, -8, 8, -8][pose - 6] : 6,
          0.78,
        )
      );
    }
    case 'flyby': {
      const t = pose / (SHEP_POSES - 1);
      const flap = pose % 2 ? 6 : -6;
      const body =
        edged(
          shape(
            `M-14 -8C-40 ${-22 + flap} -56 ${-8 - flap} -78 ${-16 + flap}C-72 ${2 - flap} -60 ${18 + flap} -14 16Z`,
            '#a987f0',
          ),
        ) +
        edged(
          shape(
            'M-58 6C-58 -4 -30 -8 -10 -6L-8 20C-30 24 -58 20 -58 6Z',
            COAT,
          ) + shape('M14 14L50 2C60 0 62 12 54 15L18 30Z', FUR),
        ) +
        shep({ chest: false });
      return move(between(-14, 176, t), between(140, 30, t), body, -20, 0.62);
    }
    case 'sheep': {
      const wool = visit(pose, 3, 5);
      const lean =
        pose < 4
          ? 0
          : Math.min(1, (pose - 3) / 2.5, (SHEP_POSES - pose - 0.5) / 2);
      return (
        move(
          between(-40, 32, wool),
          112,
          sheep(pose === 5),
          pose % 4 < 2 ? 4 : -4,
          0.74,
        ) +
        move(
          between(190, 112, 1 - (1 - lean) ** 2),
          112,
          shep({ ear: pose > 5 ? 28 : 0, blink: pose === 10 }),
          pose > 5 ? -14 : -6,
          0.74,
        )
      );
    }
  }
}
