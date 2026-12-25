import { esc, fitLine, MIN_TEXT, wrapCaptions } from './fit';
import { glyphs } from './glyphs';
import type { AttentionKind } from '../domain/navigation';
import { cueMark } from './cues';
import { shepPose } from './shep';
import type { AgentFaceState, KeySpec, ThemeStyle } from './spec';

/**
 * The two themes of ADR 0011. They ignore `pulse`: only the dots of a working agent
 * move, one step for each `workFrame`. They share
 * every key except an agent's. The selected agent's key has a dot, and is lit in
 * its state's colour: all of it in Quiet mark, its band in Status band. Every other
 * agent's key is dark.
 */
export type ThemeInput = Pick<KeySpec, 'icon' | 'lines'> &
  Partial<Omit<KeySpec, 'style'>> & { style: ThemeStyle };
/** Provider marks on a 24x24 canvas, by icon. */
export type Marks = Readonly<Record<string, string>>;

const WHITE = '#f9fbff';
const DETAIL = '#ccd7e7';
const LABEL = '#c7d4e3';

/**
 * A state's colours. `lit` is as bright as white text allows, `dark` is almost
 * black, and `band` lies between them for an agent that needs the user. Quiet mark's
 * background logo is `mark` on a dark key, as bright as the text over it allows, and
 * `litMark` on the selected key.
 */
const palette: Record<
  AgentFaceState,
  {
    glyph: string;
    lit: string;
    dark: string;
    band: string;
    mark: string;
    litMark: string;
  }
> = {
  ready: {
    glyph: '#c7d4e3',
    lit: '#66758c',
    dark: '#10151d',
    band: '#10151d',
    mark: '#49505a',
    litMark: '#38404d',
  },
  working: {
    glyph: '#88d4ff',
    lit: '#1a72cc',
    dark: '#081a2e',
    band: '#081a2e',
    mark: '#30546f',
    litMark: '#0e3f70',
  },
  background: {
    glyph: '#8ce3ee',
    lit: '#0d7f8f',
    dark: '#062021',
    band: '#062021',
    mark: '#2c575a',
    litMark: '#07464f',
  },
  question: {
    glyph: '#ffd060',
    lit: '#a56200',
    dark: '#291a02',
    band: '#794804',
    mark: '#654d1c',
    litMark: '#5b3600',
  },
  approval: {
    glyph: '#ffd060',
    lit: '#a56200',
    dark: '#291a02',
    band: '#794804',
    mark: '#654d1c',
    litMark: '#5b3600',
  },
  done: {
    glyph: '#7df0c2',
    lit: '#16804f',
    dark: '#06231a',
    band: '#146342',
    mark: '#255846',
    litMark: '#0c462b',
  },
  error: {
    glyph: '#ffa0ae',
    lit: '#c93a55',
    dark: '#2e0c14',
    band: '#8f293e',
    mark: '#6f3a44',
    litMark: '#6f202f',
  },
  unknown: {
    glyph: '#d3d8e6',
    lit: '#6d7188',
    dark: '#14161d',
    band: '#14161d',
    mark: '#4d5059',
    litMark: '#3c3e4b',
  },
  // Slots without an agent are never selected and have no band.
  closed: {
    glyph: '#c7d4e3',
    lit: '',
    dark: '',
    band: '',
    mark: '',
    litMark: '',
  },
  empty: {
    glyph: '#9babc0',
    lit: '',
    dark: '',
    band: '',
    mark: '',
    litMark: '',
  },
  offline: {
    glyph: '#ffb2bc',
    lit: '',
    dark: '',
    band: '',
    mark: '',
    litMark: '',
  },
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
function stateShape(
  state: AgentFaceState,
  color: string,
  inner: string,
  workFrame?: number,
) {
  const ring = `fill="none" stroke="${color}" stroke-width="3"`;
  const stroke = `fill="none" stroke="${color}" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"`;
  switch (state) {
    case 'ready':
      // A coffee cup on its saucer.
      return `<path d="M1.5 4H17.5V13.5a5.5 5.5 0 0 1-5.5 5.5H7a5.5 5.5 0 0 1-5.5-5.5Z" fill="${color}"/><path d="M17.5 7h1.2a3.2 3.2 0 0 1 0 6.4h-1.2" fill="none" stroke="${color}" stroke-width="2.8"/><path d="M1.5 22H20" fill="none" stroke="${color}" stroke-width="2.6" stroke-linecap="round"/>`;
    case 'working':
      return [3.6, 12, 20.4]
        .map(
          (x, i) =>
            `<circle cx="${x}" cy="${i === workFrame ? 6 : 12}" r="3.6" fill="${color}"/>`,
        )
        .join('');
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
  workFrame?: number,
) =>
  `<g id="state-${state}" transform="translate(${x} ${y}) scale(${scale})">${stateShape(state, color, inner, workFrame)}</g>`;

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
/** A key that was just pressed looks pressed in. The owner did not like a white edge. */
const pressedIn = (drawn: string) =>
  `<g id="press-in" transform="translate(7.2 7.2) scale(.9)">${drawn}</g>`;
/** An open arc, for a press that still waits. It stands still, so it promises nothing. */
const arc = (x: number, y: number, r: number, color: string) =>
  `<path id="press-arc" d="M${x} ${y - r}a${r} ${r} 0 1 1 ${-r} ${r}" fill="none" stroke="${color}" stroke-width="3" stroke-linecap="round"/>`;
/** What a press waits for, once it has waited for long. */
const waitsFor = ({ press }: ThemeInput) =>
  press === 'Checking' || press === 'Pending' ? press : undefined;
/**
 * The selected agent's dot, 10 pixels wide. The deck rounds a key's corner more than the
 * artwork does, so the dot is 4 pixels from each edge. No text reaches it.
 */
const DOT = `<circle id="selected-agent" cx="124" cy="20" r="10" fill="${WHITE}"/>`;
/** The arc in the top corner. It goes around the dot. */
const cornerArc = (selected: boolean) =>
  selected ? arc(124, 20, 14, WHITE) : arc(121, 23, 10, WHITE);
/**
 * The middle of each mark's ink on its 24-unit grid. Claude's rays are longer to the
 * left and the bottom, so centering its outline would put its hub off center.
 */
const middles: Record<string, [number, number]> = {
  'claude-code': [12.4, 11.6],
  codex: [12.1, 11.9],
};
/** Quiet mark's large mark, centered on the key. */
function backdrop(icon: string): string {
  const scale = 4.4;
  const [x, y] = (middles[icon] ?? [12, 12]).map((middle) =>
    (72 - middle * scale).toFixed(1),
  );
  return `translate(${x} ${y}) scale(${scale})`;
}
/** States that need nothing from the user. Their text is quieter. */
const calm: AgentFaceState[] = ['ready', 'working', 'background', 'unknown'];
/**
 * An agent key shows the title, the project, and the state's shape and word. Status band
 * has the provider's mark and the app at the top. Quiet mark has the project there, and
 * the mark large behind the text.
 */
function agentFace(spec: ThemeInput, marks: Marks): Face {
  const { lines, style, longTitle, modeCaption, app, project } = spec;
  const state = spec.state ?? 'unknown';
  const colors = palette[state];
  const [name, second, status] = lines;
  // The key only opens the agent, so it must not read as an order to approve.
  const word =
    state === 'approval' ? 'Approval' : state === 'ready' ? 'Idle' : status;
  const banded = style === 'band';
  const selected = spec.badge === 'selected';
  const quiet = !selected && calm.includes(state);
  const surface = selected
    ? banded
      ? '#1f2c3d'
      : colors.lit
    : banded
      ? '#0b1017'
      : colors.dark;
  const band = selected ? colors.lit : banded ? colors.band : surface;
  const soft = quiet ? '#b9c6d8' : WHITE;
  const main = quiet ? '#c9d4e2' : WHITE;
  // Quiet mark names the project at the top, or the app when there is no project to name.
  const heading = banded ? app : app && (project || app);
  // The wait takes the top line, so that the title, state and dot stay.
  const wait = waitsFor(spec);
  const markless = banded && !wait;
  // That a press moves no focus matters more than the project.
  const below = modeCaption ?? (banded || !app ? (project ?? second) : '');
  const mark = Object.hasOwn(marks, spec.icon) ? marks[spec.icon] : '';
  const logo = (place: string, color: string) =>
    mark
      ? `<g id="agent-mark-${spec.icon}" transform="${place}">${mark.replaceAll('fill="white"', `fill="${color}"`)}</g>`
      : '';
  const title = { x: 13, size: MIN_TEXT, width: 122, color: main, bold: true };
  return {
    surface: fill(surface),
    clipped:
      (banded
        ? `<rect id="state-band" x="2" y="97" width="140" height="45" fill="${band}"/>`
        : logo(backdrop(spec.icon), selected ? colors.litMark : colors.mark)) +
      (selected ? DOT : ''),
    body:
      (markless ? logo('translate(6 15) scale(1.333333)', WHITE) : '') +
      // "Desktop" just fits between Status band's logo and the dot, with its end below it.
      `<g id="agent-app">${text(wait ?? heading, { x: markless ? 41 : 13, y: banded ? 40 : 31, size: markless ? MIN_TEXT : 22, width: markless ? 75 : 95, color: wait ? WHITE : soft })}</g>` +
      (longTitle
        ? text(name, { ...title, y: 69 }) + text(second, { ...title, y: 91 })
        : text(name, { ...title, y: below ? 71 : 77, size: 26, width: 120 }) +
          text(below, {
            x: 13,
            y: 91,
            size: MIN_TEXT,
            width: 120,
            color: quiet ? '#b9c6d8' : selected && !banded ? WHITE : DETAIL,
          })) +
      stateGlyph(
        state,
        12,
        107,
        selected ? WHITE : colors.glyph,
        band,
        1,
        spec.workFrame,
      ) +
      text(word, {
        x: 40,
        y: 127,
        size: 24,
        width: 96,
        // Status band names the state on its own colour, Quiet mark in it.
        color: selected || banded ? main : colors.glyph,
        bold: true,
      }) +
      // Status band has the app's name in the corner, and the arc goes around its mark.
      (spec.press !== 'waiting'
        ? ''
        : banded
          ? arc(22, 31, 17, WHITE)
          : cornerArc(selected)),
  };
}
/** Attention names its destination, why it needs the user, and how many do. */
function attentionFace(
  { to, kind, total }: NonNullable<KeySpec['attention']>,
  wait?: string,
): Face {
  const { word, tone, state } = attentionTones[kind];
  const color = tone.accent;
  const reason = state
    ? stateShape(state, color, tone.top)
    : `<circle cx="12" cy="12" r="10" fill="none" stroke="${color}" stroke-width="3"/><path d="M12 6.5V13" fill="none" stroke="${color}" stroke-width="3.2" stroke-linecap="round"/><circle cx="12" cy="17.6" r="1.9" fill="${color}"/>`;
  return {
    surface: fill(tone.top, tone.low),
    body:
      (wait
        ? text(wait, { x: 13, y: 31, size: 21, width: 118, color, bold: true })
        : at(12, 9, 1.15, GO_TO, strokes(color, 2.8)) +
          text('Go to', {
            x: 46,
            y: 31,
            size: 21,
            width: 84,
            color,
            bold: true,
          })) +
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
  // A message in the selected agent's place keeps its dot and colour.
  const lit = spec.badge === 'selected' && palette[spec.state ?? 'unknown'].lit;
  const tone = lit
    ? { ...plain, top: lit, low: lit, accent: WHITE, detail: WHITE }
    : spec.dim
      ? dimmed
      : (spec.accent && tones[spec.accent]) || plain;
  const glyph = ['interrupt', 'stopTerminals'].includes(spec.icon)
    ? square(tone.accent)
    : (ownGlyphs[spec.icon] ?? glyphs[spec.icon]);
  const three = captions.length === 3;
  const ys = three ? [62, 86, 109] : [79, 107];
  const wait = waitsFor(spec);
  return {
    surface: fill(tone.top, tone.low),
    clipped:
      (lit ? DOT : '') +
      (spec.hold && spec.press !== 'waiting'
        ? `<g id="hold-hint"><path d="M122 2H142V22Z" fill="${tone.accent}"/></g>`
        : ''),
    body:
      (wait
        ? text(wait, {
            x: 13,
            y: three ? 31 : 40,
            size: 22,
            width: 105,
            color: WHITE,
          })
        : glyph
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
/** News about the agent that a key shows or goes to. A press mark replaces it. */
function cueLayer(spec: ThemeInput): string {
  const { agent, attention, badge, cue, icon, press, state } = spec;
  if (!cue || press || !(attention || (agent && icon !== 'empty'))) return '';
  const color =
    cue.kind === 'arrived'
      ? WHITE
      : attention
        ? attentionTones[attention.kind].tone.accent
        : badge === 'selected' && state === 'error'
          ? '#ffd5dc' // The usual pink is too close to the lit key.
          : palette[state ?? 'unknown'].glyph;
  // Attention has its reason in the middle, an agent has its state at the bottom.
  const under = agent ? 135 : 91;
  return `<g id="cue-${cue.kind}" clip-path="url(#key)">${cueMark(cue.kind, cue.frame, color, under)}</g>`;
}
/** One key in a theme. */
export function themeSvg(spec: ThemeInput, marks: Marks): string {
  const { press, shep } = spec;
  const slot = spec.agent && spec.icon !== 'empty';
  const face = slot
    ? agentFace(spec, marks)
    : spec.agent
      ? emptyFace(spec.lines, spec.state ?? 'empty')
      : spec.attention
        ? attentionFace(spec.attention, waitsFor(spec))
        : controlFace(spec);
  const mark =
    slot || press !== 'waiting' ? '' : cornerArc(spec.badge === 'selected');
  // Shep never covers the dot, and never shares a key with the mark of a press.
  const visitor =
    slot && shep && !press
      ? `<g id="shep" clip-path="url(#key)">${shepPose(shep.scene, shep.pose)}${spec.badge === 'selected' ? DOT : ''}</g>`
      : '';
  const cue = cueLayer(spec);
  const drawn = `<g clip-path="url(#key)">${face.surface.rect}${face.clipped ?? ''}</g>${face.body}${mark}${cue}${visitor}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="144" height="144" viewBox="0 0 144 144"><defs>${face.surface.defs}<clipPath id="key"><rect x="2" y="2" width="140" height="140" rx="14"/></clipPath></defs>${press === 'received' ? pressedIn(drawn) : drawn}</svg>`;
}
