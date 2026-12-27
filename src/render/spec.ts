import type { AttentionKind } from '../domain/navigation';
import type { CueKind } from '../domain/motion-cues';
import type { ShepScene } from './shep';

/** What one key shows. A pure value: equal specs always draw equal images. */
export type AgentFaceState =
  | 'ready'
  | 'working'
  | 'background'
  | 'question'
  | 'approval'
  | 'done'
  | 'error'
  | 'unknown'
  | 'closed'
  | 'empty'
  | 'offline';

export const statusColors: Record<string, string> = {
  ready: '#167348',
  working: '#145ba0',
  done: '#1c8b5c',
  blocked: '#a7660c',
  error: '#a32f46',
  unknown: '#42475a',
};
export const attentionFaces: Record<
  AttentionKind,
  { heading: string; palette: string; accent: string }
> = {
  waiting: { heading: 'Waiting', palette: 'blocked', accent: '#d19c30' },
  error: { heading: 'Error', palette: 'error', accent: '#d34263' },
  done: { heading: 'Done', palette: 'done', accent: '#28ad82' },
};

/** The key styles of ADR 0011, which Mac and Omarchy offer. */
export const themeNames = {
  band: 'Status band',
  quiet: 'Quiet mark',
} as const;
export type ThemeStyle = keyof typeof themeNames;
/**
 * How long a press has waited for its result (ADR 0011): received, still waiting, or
 * waiting for so long that the key says for what. Each mark replaces the one before.
 */
export type PressMark = 'received' | 'waiting' | 'Checking' | 'Pending';
/** Every style a window profile can have. Other profiles keep Signal. */
export type KeyStyle = 'signal' | ThemeStyle;
export const isTheme = (style: string | undefined): style is ThemeStyle =>
  style !== undefined && Object.hasOwn(themeNames, style);

export interface KeySpec {
  /** Lucide glyph id, 'codex' | 'claude-code', 'blank' or 'empty'. */
  icon: string;
  /** At most three caption lines. */
  lines: string[];
  /** The first two lines are one title, so both use the heading style. */
  longTitle?: boolean;
  /** #rrggbb surface/state colour. */
  color: string;
  /** 0..0.22 highlight over the surface. */
  pulse: number;
  badge: '' | 'selected';
  /** #rrggbb rail/icon tint. */
  accent: string;
  /** config.appearance.style ('signal' by default). */
  style: string;
  textOnly: boolean;
  agent: boolean;
  /** App navigation needs the same legible layout for classic and Signal surfaces. */
  appNavigation?: boolean;
  /** Mode caption above the destination when all three main lines are occupied. */
  modeCaption?: 'Deck only';
  /** Wave 2: agent keys show a shape-coded state glyph. */
  state?: AgentFaceState;
  /** Wave 2: unavailable control, drawn with dimmed text and rail. */
  dim?: boolean;
  /** Wave 2: key has a long-press action and shows a corner tick. */
  hold?: boolean;
  /** Themes only: which of a working agent's three dots is up. Without it, none is. */
  workFrame?: number;
  /** Themes only: the app an agent runs in, such as Rex, beside the provider's mark. */
  app?: string;
  /** Themes only: the agent's project, below its title. */
  project?: string;
  /** Themes only: where Attention goes. Without it the key draws `lines`. */
  attention?: { to: string; kind: AttentionKind; total: number };
  /** Themes only: what a press shows until its result. */
  press?: PressMark;
  /** Themes only: one frame of the key's own move, for news or a finished jump. */
  cue?: { kind: CueKind; frame: number };
  /** Themes only: one pose of a visit, in front of a working agent's text. */
  shep?: { scene: ShepScene; pose: number };
  /** Quarter turn of the ring while a button press is pending. Themes use `press`. */
  busyFrame?: number;
}
