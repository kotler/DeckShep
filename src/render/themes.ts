import { esc, fitLine, MIN_TEXT, wrapCaptions } from './fit';
import { glyphs } from './glyphs';
import type { AttentionKind } from '../domain/navigation';
import type { AgentFaceState, KeySpec, ThemeStyle } from './spec';

/**
 * The two themes of ADR 0011. Both are still: they ignore `pulse`. They share
 * every key except an agent's, which is dark with a coloured band in Status
 * band, and coloured all over in Quiet mark.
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
/** A ring with a turning arc, for a press that is still under way. */
const pending = (
  x: number,
  y: number,
  r: number,
  turn: number,
  color: string,
) =>
  `<g id="busy-ring" transform="rotate(${turn * 90} ${x} ${y})" fill="none" stroke="${color}" stroke-width="3"><circle cx="${x}" cy="${y}" r="${r}" opacity=".3"/><path d="M${x} ${y - r}a${r} ${r} 0 0 1 ${r} ${r}" stroke-linecap="round"/></g>`;
/**
 * The selected agent's key has a white top. It is far larger than a dot, and no
 * state's shape looks like it.
 */
const selectedTop = (low: number) =>
  `<rect id="selected-agent" x="2" y="2" width="140" height="${low - 2}" fill="${WHITE}"/>`;
/** States that need nothing from the user. Only these may dim. */
const calm: AgentFaceState[] = ['ready', 'working', 'background', 'unknown'];
/** A colour at 64%, the darkest that keeps every line of text at 4.5 to 1. */
const darker = (color: string) =>
  '#' +
  [1, 3, 5]
    .map((i) => Math.round(parseInt(color.slice(i, i + 2), 16) * 0.64))
    .map((value) => value.toString(16).padStart(2, '0'))
    .join('');
/**
 * Agent keys keep the same places in both themes: the provider's mark and the app,
 * the title, the project, and the state's shape and word.
 */
function agentFace(spec: ThemeInput, marks: Marks): Face {
  const { lines, style, longTitle, modeCaption, app, project } = spec;
  const state = spec.state ?? 'unknown';
  const colors = palette[state];
  const [name, second, status] = lines;
  // The key only opens the agent, so it must not read as an order to approve.
  const word = state === 'approval' ? 'Approval' : status;
  const banded = style === 'band';
  const selected = spec.badge === 'selected';
  const shade = (color: string) =>
    spec.muted && !selected && calm.includes(state) ? darker(color) : color;
  const white = shade(WHITE);
  const surface = shade(colors.surface);
  const band = shade(colors.band);
  const top = selected ? (banded ? plain.low : surface) : white;
  const mark = Object.hasOwn(marks, spec.icon) ? marks[spec.icon] : '';
  const title = { x: 13, size: MIN_TEXT, width: 122, color: white, bold: true };
  return {
    surface: banded ? fill(shade(plain.top), shade(plain.low)) : fill(surface),
    clipped:
      (selected ? selectedTop(46) : '') +
      (banded
        ? `<rect id="state-band" x="2" y="97" width="140" height="45" fill="${band}"/>`
        : ''),
    body:
      (mark
        ? `<g id="agent-mark-${spec.icon}" transform="translate(13 7) scale(1.416667)">${mark.replaceAll('fill="white"', `fill="${top}"`)}</g>`
        : '') +
      // "Desktop" just fits beside the mark.
      `<g id="agent-app">${text(app, { x: 59, y: 31, size: MIN_TEXT, width: 76, color: top })}</g>` +
      (longTitle
        ? text(name, { ...title, y: 69 }) + text(second, { ...title, y: 91 })
        : text(name, { ...title, y: 71, size: 26, width: 120 }) +
          // That a press moves no focus matters more than the project.
          text(modeCaption ?? project ?? second, {
            x: 13,
            y: 91,
            size: MIN_TEXT,
            width: 120,
            color: banded ? shade(DETAIL) : white,
          })) +
      stateGlyph(
        state,
        12,
        107,
        banded ? shade(colors.glyph) : white,
        banded ? band : surface,
      ) +
      text(word, {
        x: 40,
        y: 127,
        size: 24,
        width: 96,
        color: white,
        bold: true,
      }) +
      (spec.busyFrame === undefined
        ? ''
        : pending(30, 24, 20, spec.busyFrame, top)),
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
/** One key in a theme. */
export function themeSvg(spec: ThemeInput, marks: Marks): string {
  const { busyFrame } = spec;
  const slot = spec.agent && spec.icon !== 'empty';
  const face = slot
    ? agentFace(spec, marks)
    : spec.agent
      ? emptyFace(spec.lines, spec.state ?? 'empty')
      : spec.attention
        ? attentionFace(spec.attention)
        : controlFace(spec);
  // A message in an agent's place still shows which key is selected.
  const selected = !slot && spec.badge === 'selected';
  const top = selected ? selectedTop(38) : '';
  const ring =
    slot || busyFrame === undefined
      ? ''
      : pending(123, 19, 10, busyFrame, selected ? plain.low : WHITE);
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="144" height="144" viewBox="0 0 144 144"><defs>${face.surface.defs}<clipPath id="key"><rect x="2" y="2" width="140" height="140" rx="14"/></clipPath></defs><g clip-path="url(#key)">${face.surface.rect}${top}${face.clipped ?? ''}</g>${face.body}${ring}</svg>`;
}
