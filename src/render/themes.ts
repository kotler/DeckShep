import { esc, fitLine, MIN_TEXT, wrapCaptions } from './fit';
import { glyphs } from './glyphs';
import type { AttentionKind } from '../domain/navigation';
import type { AgentFaceState, KeySpec, ThemeStyle } from './spec';

/**
 * The two themes of ADR 0011. Both are still: they ignore `pulse`. They share
 * every key except an agent's, which is dark with a coloured band in Status
 * band, and coloured with a faint provider mark in Quiet mark.
 */
export type ThemeInput = Pick<KeySpec, 'icon' | 'lines'> &
  Partial<Omit<KeySpec, 'style'>> & { style: ThemeStyle };
/** Provider marks on a 24x24 canvas, by icon. */
export type Marks = Readonly<Record<string, string>>;

const WHITE = '#f9fbff';
const DETAIL = '#ccd7e7';
const LABEL = '#c7d4e3';

/** Status band's strip and glyph colours, and Quiet mark's surface. */
const palette: Record<
  AgentFaceState,
  { band: string; glyph: string; surface: string }
> = {
  ready: { band: '#2f3e54', glyph: '#c7d4e3', surface: '#344155' },
  working: { band: '#113d68', glyph: '#88d4ff', surface: '#12508d' },
  background: { band: '#0f4a55', glyph: '#8ce3ee', surface: '#105e6a' },
  question: { band: '#6b4007', glyph: '#ffde81', surface: '#794804' },
  approval: { band: '#6b4007', glyph: '#ffde81', surface: '#794804' },
  done: { band: '#0e4b39', glyph: '#8ff5ce', surface: '#146342' },
  error: { band: '#71273a', glyph: '#ffb2bc', surface: '#8f293e' },
  unknown: { band: '#3a3f52', glyph: '#d3d8e6', surface: '#3a3f4f' },
  // Slots without an agent have no strip.
  closed: { band: '', glyph: '#c7d4e3', surface: '' },
  empty: { band: '', glyph: '#9babc0', surface: '' },
  offline: { band: '', glyph: '#ffb2bc', surface: '' },
};
interface Tone {
  top: string;
  low: string;
  accent: string;
  name: string;
  detail: string;
}
const plain: Tone = {
  top: '#1b2635',
  low: '#101822',
  accent: '#71c7ff',
  name: WHITE,
  detail: DETAIL,
};
const go: Tone = {
  top: '#12352c',
  low: '#0c211c',
  accent: '#8ff5ce',
  name: WHITE,
  detail: '#cfefe4',
};
const stop: Tone = {
  top: '#471a28',
  low: '#2c101a',
  accent: '#ff8fa3',
  name: WHITE,
  detail: '#f1cfd6',
};
const wait: Tone = {
  top: '#4a2c06',
  low: '#352004',
  accent: '#ffc862',
  name: WHITE,
  detail: '#f3e2c2',
};
const dimmed: Tone = {
  top: '#181f2a',
  low: '#121821',
  accent: '#6f7e93',
  name: '#9babc0',
  detail: '#9babc0',
};
/** The accents that Signal's controls already use to say what a key does. */
const tones: Record<string, Tone> = {
  '#28ad82': go,
  '#d34263': stop,
  '#d19c30': wait,
};
const attentionTones: Record<
  AttentionKind,
  { word: string; tone: Tone; state?: AgentFaceState }
> = {
  waiting: { word: 'Waiting', tone: wait },
  error: { word: 'Error', tone: stop, state: 'error' },
  done: { word: 'Done', tone: go, state: 'done' },
};

const square = (color: string) =>
  `<rect x="4" y="4" width="16" height="16" rx="2.5" fill="${color}"/>`;
/** Glyphs that differ from Signal's. Its bent arrow for Steer is Attention's here. */
const ownGlyphs: Record<string, string> = {
  steer: glyphs.send,
  banknext:
    '<rect x="8" y="8" width="13" height="13" rx="2"/><path d="M4 16V5a2 2 0 0 1 2-2h10"/>',
};
const GO_TO = '<path d="M4 21v-9a4 4 0 0 1 4-4h12M15 3l5 5-5 5"/>';

/** A 24x24 shape per state, told apart without colour at 12 pixels. */
function stateShape(state: AgentFaceState, color: string, inner: string) {
  const ring = `fill="none" stroke="${color}" stroke-width="3"`;
  const stroke = `fill="none" stroke="${color}" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"`;
  switch (state) {
    case 'ready':
      return `<circle cx="12" cy="12" r="10" fill="${color}"/>`;
    case 'working':
      return `<path d="M5 2.5 22 12 5 21.5Z" fill="${color}" stroke="${color}" stroke-width="2" stroke-linejoin="round"/>`;
    case 'background':
      return `<circle cx="12" cy="12" r="9.5" ${ring}/><path d="M12 2.5a9.5 9.5 0 0 0 0 19Z" fill="${color}"/>`;
    case 'question':
      return `<path d="M6.6 8.2a5.4 5.4 0 1 1 8.2 4.6c-2 1.2-2.8 2-2.8 4" fill="none" stroke="${color}" stroke-width="3.8" stroke-linecap="round"/><circle cx="12" cy="21.4" r="2.4" fill="${color}"/>`;
    case 'approval':
      return `<path d="M12 2.5 22 21H2Z" fill="${color}" stroke="${color}" stroke-width="3" stroke-linejoin="round"/><path d="M12 8.6v6" fill="none" stroke="${inner}" stroke-width="3.2" stroke-linecap="round"/><circle cx="12" cy="18.9" r="1.8" fill="${inner}"/>`;
    case 'done':
      return `<path d="M3 12.8 9.3 19 21 5.6" ${stroke}/>`;
    case 'error':
      return `<path d="M4.5 4.5 19.5 19.5M19.5 4.5 4.5 19.5" ${stroke}/>`;
    case 'closed':
      return `<circle cx="12" cy="12" r="9.5" ${ring}/>`;
    case 'unknown':
      return `<circle cx="12" cy="12" r="9.5" ${ring}/><circle cx="12" cy="12" r="4.6" fill="${color}"/>`;
    case 'empty':
      return `<circle cx="12" cy="12" r="9.5" ${ring} stroke-dasharray="6 5.94"/>`;
    case 'offline':
      return `<circle cx="12" cy="12" r="9.5" ${ring}/><path d="M2 22 22 2" fill="none" stroke="${color}" stroke-width="3.4" stroke-linecap="round"/>`;
  }
}
const at = (x: number, y: number, scale: number, body: string, rest = '') =>
  `<g transform="translate(${x} ${y}) scale(${scale})"${rest}>${body}</g>`;
const strokes = (color: string, width: number) =>
  ` fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"`;
const stateGlyph = (
  state: AgentFaceState,
  x: number,
  y: number,
  color: string,
  inner: string,
  scale = 1,
) =>
  `<g id="state-${state}" transform="translate(${x} ${y}) scale(${scale})">${stateShape(state, color, inner)}</g>`;

interface Line {
  x: number;
  y: number;
  size: number;
  width: number;
  color: string;
  bold?: boolean;
  centered?: boolean;
}
function text(value: string | undefined, line: Line): string {
  if (!value) return '';
  const bold = line.bold === true;
  const fit = fitLine(value, line.size, line.width, bold, MIN_TEXT);
  return `<text x="${line.x}" y="${line.y}" fill="${line.color}" text-anchor="${line.centered ? 'middle' : 'start'}" font-family="Arial" font-size="${fit.size}" font-weight="${bold ? 'bold' : 'normal'}">${esc(fit.text)}</text>`;
}
const fill = (top: string, low = top) => ({
  defs: `<linearGradient id="surface" x2="0" y2="1"><stop stop-color="${top}"/><stop offset="1" stop-color="${low}"/></linearGradient>`,
  rect: '<rect x="2" y="2" width="140" height="140" fill="url(#surface)"/>',
});
const rail = (color: string, y = 121) =>
  `<rect id="control-rail" x="13" y="${y}" width="118" height="9" rx="4.5" fill="${color}"/>`;

interface Face {
  surface: ReturnType<typeof fill>;
  /** Drawn inside the key's rounded corners. */
  clipped?: string;
  body: string;
}
/** A slot with no agent to show: what it is, and why. */
function emptyFace(lines: string[], state: AgentFaceState): Face {
  const [first, second] = lines;
  const line = { x: 72, size: 24, width: 126, color: LABEL, centered: true };
  return {
    surface: fill(dimmed.top, dimmed.low),
    body:
      stateGlyph(state, 56, second ? 18 : 30, palette[state].glyph, '', 1.35) +
      text(first, { ...line, y: second ? 84 : 98 }) +
      text(second, { ...line, y: 112 }),
  };
}
/** Agent keys keep the state's word and shape in one place in both themes. */
function agentFace(spec: ThemeInput, marks: Marks): Face {
  const { lines, style, longTitle, modeCaption, app, project } = spec;
  const state = spec.state ?? 'unknown';
  const colors = palette[state];
  const [name, second, status] = lines;
  // The key only opens the agent, so it must not read as an order to approve.
  const word = state === 'approval' ? 'Approval' : status;
  const mark = Object.hasOwn(marks, spec.icon) ? marks[spec.icon] : '';
  const title = { size: MIN_TEXT, width: 122, color: WHITE, bold: true };
  if (style === 'quiet')
    return {
      surface: fill(colors.surface),
      clipped: mark
        ? `<g id="agent-watermark" transform="translate(20 20) scale(4.333333)" fill="white" opacity=".08">${mark}</g>`
        : '',
      body:
        (longTitle
          ? text(name, { ...title, x: 12, y: 48 }) +
            text(second, { ...title, x: 12, y: 80 })
          : text(name, { ...title, x: 12, y: 48, size: 26, width: 120 }) +
            text(second, {
              x: 12,
              y: 86,
              size: 22,
              width: 120,
              color: WHITE,
            })) +
        text(modeCaption, {
          x: 12,
          y: 22,
          size: MIN_TEXT,
          width: 94,
          color: WHITE,
        }) +
        stateGlyph(state, 12, 104, WHITE, colors.surface) +
        text(word, {
          x: 40,
          y: 124,
          size: 24,
          width: 92,
          color: WHITE,
          bold: true,
        }),
    };
  return {
    surface: fill(plain.top, plain.low),
    clipped: `<rect id="state-band" x="2" y="96" width="140" height="46" fill="${colors.band}"/>`,
    body:
      (mark
        ? `<g id="agent-mark" transform="translate(12 10) scale(.95)" fill="white" opacity=".82">${mark}</g>`
        : '') +
      text(app, {
        x: mark ? 36 : 13,
        y: 28,
        size: MIN_TEXT,
        // "Desktop" just fits between the mark and the selection dot.
        width: mark ? 75 : 100,
        color: LABEL,
      }) +
      (longTitle
        ? text(name, { ...title, x: 13, y: 57 }) +
          text(second, { ...title, x: 13, y: 82 })
        : text(name, { ...title, x: 13, y: 60, size: 26, width: 120 }) +
          // That a press moves no focus matters more than the project.
          text(modeCaption ?? project ?? second, {
            x: 13,
            y: 85,
            size: MIN_TEXT,
            width: 120,
            color: DETAIL,
          })) +
      stateGlyph(state, 12, 107, colors.glyph, colors.band) +
      text(word, {
        x: 40,
        y: 127,
        size: 22,
        width: 92,
        color: WHITE,
        bold: true,
      }),
  };
}
/** Attention names its destination, why it needs the user, and how many do. */
function attentionFace({
  to,
  kind,
  total,
}: NonNullable<KeySpec['attention']>): Face {
  const { word, tone, state } = attentionTones[kind];
  const color = tone.accent;
  const reason = state
    ? stateShape(state, color, tone.top)
    : `<circle cx="12" cy="12" r="10" fill="none" stroke="${color}" stroke-width="3"/><path d="M12 6.5V13" fill="none" stroke="${color}" stroke-width="3.2" stroke-linecap="round"/><circle cx="12" cy="17.6" r="1.9" fill="${color}"/>`;
  return {
    surface: fill(tone.top, tone.low),
    body:
      at(12, 9, 1.15, GO_TO, strokes(color, 2.8)) +
      text('Go to', { x: 46, y: 31, size: 21, width: 84, color, bold: true }) +
      text(to, {
        x: 13,
        y: 60,
        size: 26,
        width: 120,
        color: WHITE,
        bold: true,
      }) +
      `<g id="attention-${kind}" transform="translate(12 69) scale(.83)">${reason}</g>` +
      text(word, {
        x: 37,
        y: 86,
        size: MIN_TEXT,
        width: 95,
        color,
        bold: true,
      }) +
      text(`${total} total`, {
        x: 13,
        y: 111,
        size: MIN_TEXT,
        width: 120,
        color: tone.detail,
      }) +
      rail(color, 124),
  };
}
function controlFace(spec: ThemeInput): Face {
  const captions = wrapCaptions(spec.lines);
  if (!captions.length) return { surface: fill('#10151e'), body: '' };
  const tone = spec.dim ? dimmed : (spec.accent && tones[spec.accent]) || plain;
  const glyph = ['interrupt', 'stopTerminals'].includes(spec.icon)
    ? square(tone.accent)
    : (ownGlyphs[spec.icon] ?? glyphs[spec.icon]);
  const three = captions.length === 3;
  const ys = three ? [62, 86, 109] : [79, 107];
  return {
    surface: fill(tone.top, tone.low),
    clipped: spec.hold
      ? `<g id="hold-hint"><path d="M122 2H142V22Z" fill="${tone.accent}"/></g>`
      : '',
    body:
      (glyph
        ? at(
            three ? 13 : 14,
            three ? 8 : 13,
            three ? 1.15 : 1.7,
            glyph,
            strokes(tone.accent, 2.2),
          )
        : '') +
      captions
        .map(({ text: caption, lead }, i) =>
          text(caption, {
            x: 13,
            y: ys[i],
            size: lead ? 24 : 21,
            width: 120,
            color: lead ? tone.name : tone.detail,
            bold: lead,
          }),
        )
        .join('') +
      rail(tone.accent),
  };
}
/** One key in a theme. `busyRing` is the pending mark every style shares. */
export function themeSvg(
  spec: ThemeInput,
  marks: Marks,
  busyRing = '',
): string {
  const face = spec.agent
    ? spec.icon === 'empty'
      ? emptyFace(spec.lines, spec.state ?? 'empty')
      : agentFace(spec, marks)
    : spec.attention
      ? attentionFace(spec.attention)
      : controlFace(spec);
  const dot =
    spec.badge === 'selected'
      ? '<g id="selected-agent"><circle cx="123" cy="19" r="6" fill="white"/></g>'
      : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="144" height="144" viewBox="0 0 144 144"><defs>${face.surface.defs}<clipPath id="key"><rect x="2" y="2" width="140" height="140" rx="14"/></clipPath></defs><g clip-path="url(#key)">${face.surface.rect}${face.clipped ?? ''}</g>${face.body}${dot}${busyRing}</svg>`;
}
