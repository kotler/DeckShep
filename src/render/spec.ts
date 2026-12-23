import type { AttentionKind } from '../domain/navigation';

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
  /** Quarter turn of the ring while a button press is pending. */
  busyFrame?: number;
}
