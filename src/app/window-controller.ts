import {
  isWindowReply,
  type RexAction,
  type ReplyAction,
} from '../domain/chat-replies';
import type { TypedHostPort } from './host-frame';
import { deliver } from './delivery';
import {
  createPressGestures,
  HOLD_MS,
  type GestureKind,
} from './press-gesture';
import {
  GuardPipeline,
  type GuardContext,
  type WindowScope,
} from '../guards/pipeline';
import { setTimeout as delay } from 'node:timers/promises';
import {
  WindowRoster,
  appOf,
  windowControls,
  windowRef,
  namesAgent,
  selectionId,
  type SortOrder,
  type WindowActivity,
  type WindowAgent,
  type WindowApp,
  type WindowProvider,
  type WindowRef,
  type WindowObservation,
} from '../domain/window-roster';
import { MotionCues, outranks, type CueKind } from '../domain/motion-cues';
import { ShepVisits } from '../domain/shep-visits';
import { cueFrames, CUE_FRAME_MS } from '../render/cues';
import {
  SHEP_POSES,
  SHEP_POSE_MS,
  sheepScenes,
  shepScenes,
  type ShepScene,
} from '../render/shep';
import { textWidth } from '../render/metrics';
import { titleLines } from '../render/title';
import { createFrameCache } from '../render/frame';
import { CompletionDisplay } from '../render/completion';
import {
  attentionFaces,
  isTheme,
  statusColors,
  type KeySpec,
  type KeyStyle,
  type PressMark,
} from '../render/spec';
import { fitLine } from '../render/fit';
const { svg, pulse } = require('../render/visuals');
const { controlAccent } = require('../render/signal');

/** Matches the Rex profile's animation frame. */
export const FRAME_MS = 250;
/** A theme's working dots move twice a second, so five keys send ten images at most. */
const WORK_FRAME_MS = 500;
const LOADING_DELAY_MS = 200;
/** After this long, a themed key says what its press is waiting for. */
const LONG_WAIT_MS = 1000;
/** Covers the two seconds a finished reply stays, at one reading per 1.5 s. */
const REQUESTED_MS = 6000;
const CONTROL = '#233a50';
const DIMMED = '#38414b';

/** One row three key: what it answers, and how it looks. */
export interface ReplyKey<A = ReplyAction> {
  /** Without an action the key is dimmed and does nothing. */
  action?: A;
  /** The one request or turn the key belongs to. */
  key: string;
  icon: string;
  lines: string[];
  tone?: 'go' | 'stop' | 'plain';
}
/** Answers to a desktop chat, for platforms that support them. */
export interface ReplyPort<A = ReplyAction> {
  /** Row three for the chat with the dot, by position. `front` means that the
   * chat is on screen in the app that is in front. */
  keys(
    chat: WindowRef,
    state: WindowActivity['state'],
    front: boolean,
  ): (ReplyKey<A> | undefined)[];
  /** Sends one answer. Returns what to show when it may not have arrived. */
  press(
    chat: WindowRef,
    action: A,
    key: string,
    beforeWrite: () => void,
    press: GuardContext,
    check: () => void,
  ): Promise<string | undefined>;
  /** What the user has to do before a refused press can work, when that is known. */
  needs?(chat: WindowRef): string | undefined;
  /** Called when the keys or a chat's status changed between readings. */
  listen(changed: () => void): void;
}
/** One press of the microphone key, from key-down until its dictation began. */
export interface Talk {
  at: number;
  began?: boolean;
  /** Let go or pressed again before it began, so it must not begin. */
  over?: boolean;
}
export interface DictationSetup {
  shortcut: 'set' | 'none' | 'unknown';
  /** Undefined until the helper has looked at the running app. */
  allowed?: boolean;
}
/** Whether the agent in front can take dictated words. If not: it waits for an answer,
 * its status is unknown, no agent is in front, or the desktop cannot be read. */
export type DictationPlace = 'ready' | 'asking' | 'unknown' | 'away' | 'lost';
export interface DictationFace {
  /** Without it the key is dimmed and a press does nothing. `return` opens the agent
   * that the dictation began in. */
  does?: 'start' | 'stop' | 'help' | 'return' | 'discard';
  /** The app launch or window that the key belongs to. */
  key: string;
  icon: string;
  lines: string[];
  tone?: ReplyKey['tone'];
}
/** Dictation for the agent in front, for platforms that support it. `app` is the
 * stable ID of its window: on Mac the desktop app, on Omarchy any agent's window. */
export interface DictationPort {
  /** The app or agent that listens, from the start until it has stopped. */
  readonly active: string | undefined;
  /** Whether the key works for this agent. */
  takes(agent: WindowAgent): boolean;
  face(app: string, front: boolean): DictationFace;
  start(
    app: string,
    chat: string | null,
    talk: Talk,
    beforeWrite: () => void,
  ): void;
  /** Stopping is never refused, so it needs no permit. `pressed` is the user's own
   * press, which may try again after a stop has failed. */
  stop(pressed?: boolean): void;
  /** Ends listening without typing the words. */
  discard?(): void;
  /** The key left the deck, so nobody could stop it there any more. */
  gone(): void;
  /** Words are on their way to the window in front, which has to stay there. */
  readonly typing?: boolean;
  /** The deck begins or ends to open an agent. */
  jumping(on: boolean): void;
  /** Called with what is on screen after every reading and focus event. */
  shown(id: string | null, place: DictationPlace): void;
  /** Setup for the panel: the app's shortcut, and what macOS allows. */
  setup?(provider: WindowProvider): DictationSetup;
  /** No key is left. Whatever listens is stopped. */
  close(): void;
  listen(changed: () => void): void;
}
const MICROPHONE = 12;
const ATTENTION = 5 + windowControls.indexOf('attention');
const dictationActions = {
  start: 'dictate',
  stop: 'stopDictation',
  help: 'dictationHelp',
  return: 'tile',
  discard: 'discardDictation',
};
const tones = {
  go: { color: '#2b654c', accent: '#28ad82' },
  stop: { color: '#893748', accent: '#d34263' },
  plain: { color: '#24394b', accent: '#389ed7' },
};
/** One platform's desktop: what is open, and how to focus it. */
export interface WindowPort {
  readonly scope: WindowScope;
  snapshot(): Promise<WindowObservation>;
  /** Independent observations and source-local press checks for a combined port. */
  listen?(publish: (view: WindowObservation) => void): void;
  readonly recheck?: (
    target: WindowRef,
    press?: GuardContext,
  ) => Promise<boolean>;
  toggleGroups(expected: boolean, check: () => void): void;
  /** Saves whether an app is grouped by its sessions or spaces. With it, Back
   * takes the Next key inside a group, and the Group key keeps its own. */
  groupInside?(app: WindowApp, on: boolean, check: () => void): void;
  focus(
    target: WindowRef,
    /** `active` is what the last check found in front, when it looked. */
    beforeWrite: (active?: string | null) => void,
    press: GuardContext,
    check: () => void,
  ): Promise<void | 'requested'>;
  readonly generation: number;
  readonly revision: number;
  /** Window IDs by the address in a focus event. Empty without such events. */
  readonly addresses: ReadonlyMap<string, string>;
  /** How long an app may take to report a jump, when longer than usual. */
  readonly confirmWithin?: number;
  /** The same for a jump to a chat, where only those take longer. */
  readonly confirmChatWithin?: number;
  /** The active chat is the app's last report, which another of its views may
   * cover, so a press opens that chat again. With `chats`, only a chat's own key
   * does, and a window in front stays as it is. */
  readonly reopens?: boolean | 'chats';
  /** One dot, on the chat shown or opened last, whatever is in front now. */
  readonly keepsDot?: boolean;
  /** A long chat title takes the app's line too: the logo names the app. */
  readonly longTitles?: boolean;
  /** The Collapse key offers to sort the row while there are no gaps. */
  readonly sorts?: boolean;
  /** A press that only changes the layout uses the slots on the keys, without a read. */
  readonly localLayout?: boolean;
  /** Row three. Without it the row stays blank. */
  readonly replies?: ReplyPort<ReplyAction | RexAction>;
  /** The microphone key in row three. */
  readonly dictation?: DictationPort;
}
interface Intent {
  action: string;
  target: WindowRef | null;
  verificationKey?: string;
}
type Face = Intent & {
  hold?: Intent;
  stamp: string;
  /** What the mark of a press belongs to. Unlike the stamp, it leaves out which app is
   * in front, because that changes on the way to an agent. The dot is part of it. */
  subject: string;
  spec: KeySpec;
};
type Display = Face & { armedAt: number; revision: number };
/** What a themed key shows of its press until the result (ADR 0011). */
interface Receipt {
  /** The `subject` of the face that was pressed. */
  subject: string;
  /** When the tap or hold was known. Before that, the key only marks the press. */
  since?: number;
  /** DeckShep is reading, and has sent nothing yet. */
  checking?: boolean;
  timers: NodeJS.Timeout[];
}
interface Key {
  id: string;
  position: number;
  appearance: number;
  display?: Display;
  down?: boolean;
  loadingAt?: number;
  receipt?: Receipt;
  image?: string;
  feedback?: { text: string; until: number };
  talk?: Talk;
}
/** Shep on one working agent's key (ADR 0011). */
interface Visit {
  key: Key;
  id: string;
  scene: ShepScene;
  /** Any change to this ends the visit. */
  around: string;
  at: number;
  timer?: NodeJS.Timeout;
}
/** One key moves once, for news or a finished jump (ADR 0011). */
interface Cue {
  key: Key;
  id: string;
  kind: CueKind;
  /** The agent's process and state, which end the cue when they change. */
  about: string;
  frame: number;
  at: number;
  timer?: NodeJS.Timeout;
}
interface Jump {
  to: string;
  window: string;
  via?: string;
  /** Reaching the window is all that can be observed. */
  anyChat: boolean;
  observed: boolean;
  /** Another app may come forward until the jump is sent. */
  anyFront: boolean;
  interrupted: boolean;
  passed?: string;
  sent: boolean;
}
const statusLabels: Record<WindowActivity['state'], string> = {
  ready: 'Ready',
  working: 'Working',
  done: 'Done',
  error: 'Error',
  question: 'Asking',
  approval: 'Approve',
  unknown: 'Unknown',
};
const appNames: Record<WindowApp, string> = {
  codex: 'Codex',
  claude: 'Claude',
  rex: 'Rex',
  herdr: 'Herdr',
};
const sortNames: Record<SortOrder, string> = {
  app: 'App',
  project: 'Project',
  session: 'Session',
  space: 'Space',
  status: 'Status',
  oldest: 'Oldest',
  youngest: 'Youngest',
  done: 'Time in Done',
};
const providerIcons: Record<WindowProvider, string> = {
  codex: 'codex',
  claude: 'claude-code',
};
/** The Rex pulse and palette treat a question and an approval alike. */
const paletteState = (state: WindowActivity['state']) =>
  state === 'question' || state === 'approval' ? 'blocked' : state;
const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`;
// Keep duplicate numbers legible when a long project name is ellipsized.
function keyCaption(value: string, size = 22, bold = false): string {
  const match = /^(.*)( [0-9]+)$/.exec(value);
  if (!match || textWidth([...value], size, bold) <= 120) return value;
  const base = [...match[1]],
    suffix = '…' + match[2];
  while (base.length && textWidth([...base, ...suffix], size, bold) > 120)
    base.pop();
  return base.join('') + suffix;
}
/** A terminal app goes by its own name, a desktop app by its provider's. */
const appName = (agent: WindowAgent) =>
  agent.terminal ? appNames[agent.terminal] : appNames[agent.provider] + ' app';
/** Title, folder and status, as on a Rex agent key. */
function agentLines(agent: WindowAgent, caption: string): string[] {
  const name = appNames[agent.provider],
    app = appName(agent);
  if (agent.surface === 'work')
    return [keyCaption(caption, 26, true), 'ChatGPT', 'Open'];
  const unknown = agent.surface === 'app' ? 'Window' : 'Focus only';
  const [title, detail] =
    agent.surface === 'app'
      ? [agent.nickname || app, agent.nickname ? app : caption]
      : agent.surface
        ? [caption, app]
        : [caption, (agent.nickname && agent.project) || name];
  return [
    keyCaption(title, 26, true),
    keyCaption(detail),
    !agent.terminal && agent.surface && agent.state === 'unknown'
      ? unknown
      : statusLabels[agent.state],
  ];
}
export class WindowController {
  readonly roster = new WindowRoster();
  readonly #keys = new Map<string, Key>();
  readonly #frames = createFrameCache(svg);
  readonly #completion = new CompletionDisplay();
  readonly #gestures = createPressGestures({
    setTimeout: (fire, ms) => setTimeout(fire, ms),
    clearTimeout: (handle) => clearTimeout(handle as NodeJS.Timeout),
  });
  #titles = { key: '', lines: new Map<string, string[]>() };
  #appearance = 0;
  #generation = -1;
  #online = false;
  #active: string | null = null;
  #jump?: Jump;
  /** Continue stepping after a Rex request without treating it as a visit. */
  #stepFrom?: string;
  /** The chat last asked of an app that never reports what it shows. */
  #requested?: { id: string; until: number };
  /** The agent the row last turned to, so later Page presses are kept. */
  #followed: string | null = null;
  /** When each agent or app key began to show its current state. */
  readonly #phases = new Map<string, { stamp: string; at: number }>();
  readonly #visits = new ShepVisits();
  #visit?: Visit;
  readonly #cues = new MotionCues();
  #cue?: Cue;
  /** Where Attention went, until the dot is there. `from` is what was shown before. */
  #heading?: { id: string; from?: string | null; until: number };
  #reading?: Promise<boolean>;
  #queue: Promise<void> = Promise.resolve();
  constructor(
    readonly source: WindowPort,
    private readonly host: TypedHostPort,
    private readonly now = () => performance.now(),
    private readonly animated = () => true,
    private readonly style: () => KeyStyle = () => 'signal',
    private readonly shep = () => false,
    private readonly showsApproval?: (agent: WindowAgent) => boolean,
  ) {
    source.listen?.((next) => {
      if (!this.visible) return;
      this.#generation = source.generation;
      this.observeWindows(next);
      this.#online = true;
      this.drawAll();
    });
    source.replies?.listen(() => {
      this.drawAll();
      void this.refresh(true);
    });
    source.dictation?.listen(() => this.drawAll());
  }
  get visible(): boolean {
    return this.#keys.size > 0;
  }
  appear(id: string, position: number): void {
    if (!Number.isInteger(position) || position < 0 || position > 14) return;
    this.endVisit();
    this.#gestures.cancel(id);
    const replaced = this.#keys.get(id);
    if (replaced) this.clearReceipt(replaced);
    if (replaced && this.#cue?.key === replaced) this.endCue();
    const key = { id, position, appearance: ++this.#appearance };
    this.#keys.set(id, key);
    this.host.deliver({
      event: 'setTitle',
      context: id,
      payload: { title: '', target: 0 },
    });
    this.draw(key);
  }
  disappear(id: string): void {
    this.endVisit();
    this.#gestures.cancel(id);
    const key = this.#keys.get(id);
    this.#keys.delete(id);
    if (key) this.clearReceipt(key);
    if (key && this.#cue?.key === key) this.endCue();
    if (key?.talk) key.talk.over = true;
    // Another deck may still have the key.
    if (
      key?.position === MICROPHONE &&
      ![...this.#keys.values()].some((k) => k.position === MICROPHONE)
    )
      this.source.dictation?.gone();
    if (!this.visible) {
      this.source.dictation?.close();
      this.#online = false;
      this.#stepFrom = undefined;
      this.#completion.interruptDwell();
      this.unwatched();
      if (this.#jump) this.#jump.interrupted = true;
    }
  }
  private observed(id: string | null): void {
    if (this.#active === id) return;
    this.#completion.interruptDwell();
    const jump = this.#jump;
    if (
      jump?.sent &&
      !jump.interrupted &&
      (id === jump.to || (jump.anyChat && id?.split('/')[0] === jump.window))
    )
      jump.observed = true;
    else if (jump?.sent && !jump.observed && id === jump.via) {
      // A deep link may raise the window before its router changes chats.
    } else if (jump?.sent && this.settling(jump, id)) {
      // Not a choice of the user's. The jump keeps waiting for its chat.
    } else if (jump && (jump.sent || !jump.anyFront)) jump.interrupted = true;
    if (id) this.#stepFrom = undefined;
    this.#active = id;
  }
  /** Apps that are read in turn may briefly name no app or chat on the way. */
  private settling(jump: Jump, id: string | null): boolean {
    const { confirmWithin, confirmChatWithin } = this.source;
    const patient =
      confirmWithin ??
      (jump.to === jump.window ? undefined : confirmChatWithin);
    return !!patient && (id === null || id === jump.window);
  }
  private arrived(jump: Jump): boolean {
    return jump.anyChat
      ? this.#active?.split('/')[0] === jump.window
      : this.#active === jump.to;
  }
  private observeWindows(next: WindowObservation): void {
    this.observed(next.active);
    // Next continues from the dot once it follows the user to another pane.
    if (next.shown && next.shown !== this.roster.snapshot?.shown)
      this.#stepFrom = undefined;
    if (
      this.#requested &&
      (this.now() > this.#requested.until ||
        next.active !== this.#requested.id.split('/')[0])
    )
      this.#requested = undefined;
    this.#completion.updateFinished(
      [...next.agents, ...(next.appAlerts ?? [])].flatMap((agent) =>
        (agent.state === 'done' ||
          (agent.surface &&
            (agent.state === 'question' || agent.state === 'approval'))) &&
        agent.attentionId
          ? [
              {
                key: agent.id,
                statusAt: JSON.stringify([
                  next.instance,
                  agent.binding,
                  agent.attentionId,
                ]),
                cached: next.cached?.has(agent.id),
                seen: next.seen?.has(agent.id),
                selected:
                  agent.id === this.#requested?.id ||
                  (agent.surface === 'app'
                    ? next.active?.split('/')[0]
                    : next.active) === agent.id,
              },
            ]
          : [],
      ),
      this.now(),
      next.windows,
    );
    // A later reply in the same chat has not been seen.
    if (this.#requested && this.#completion.acknowledged(this.#requested.id))
      this.#requested = undefined;
    const displayed = (agent: WindowAgent): WindowAgent => {
      if (!this.#completion.acknowledged(agent.id) || !agent.attentionId)
        return agent;
      if (agent.state === 'done')
        return { ...agent, state: 'ready', attentionId: null };
      if (
        agent.surface &&
        (agent.state === 'approval' || agent.state === 'question')
      )
        return { ...agent, attentionId: null };
      return agent;
    };
    const r = this.roster;
    if (this.#stepFrom && !next.focusable.has(this.#stepFrom))
      this.#stepFrom = undefined;
    const regrouped = r.snapshot?.groupByApp !== next.groupByApp;
    r.observe({
      ...next,
      agents: next.agents.map(displayed),
      appAlerts: next.appAlerts?.map(displayed),
    });
    this.placeDictation(true);
    // Before the first foreground report, keep the initial dot across
    // background pane changes. Only next.active supplies dwell evidence.
    if (
      !r.lastAgent &&
      this.source.keepsDot &&
      next.agents.some((a) => a.terminal)
    )
      r.lastAgent = this.dot?.id ?? null;
    this.#visits.observe(r.slots, this.now());
    // Like Rex: focusing an agent turns the row to it once.
    const focused = r.focused?.id ?? null;
    if (focused && (regrouped || focused !== this.#followed))
      r.reveal(focused, false);
    this.#followed = focused;
    const live = new Set<string>([
      ...r.slots.flatMap((slot) => [slot.id, slot.place]),
      ...r.apps,
    ]);
    for (const id of this.#phases.keys())
      if (!live.has(id)) this.#phases.delete(id);
    const alerts = r.snapshot?.appAlerts ?? [];
    const news = this.#cues.observe(
      [...r.slots, ...alerts.map((agent) => ({ id: agent.id, agent }))],
      next.cached,
    );
    // One key at most. News that no key shows is dropped, and so is the rest.
    const first = news.find(({ id }) => this.keyOf(id));
    if (first) this.startCue(first.id, first.kind);
  }
  /** The agent whose window is in front. An app that shows a chat without a key, or
   * does not say which one it shows, stands for itself. */
  private get inFront(): WindowAgent | undefined {
    const active = this.#active,
      front = this.roster.snapshot?.front;
    return (
      this.roster.at(active) ??
      (front && active?.split('/')[0] === front.id ? front : undefined)
    );
  }
  private dictationPlace(): DictationPlace {
    const active = this.#active,
      agent = this.inFront;
    if (!agent || !this.source.dictation?.takes(agent)) return 'away';
    // Without a known chat, the one on screen may be any chat of the window.
    const alerts = (this.roster.snapshot?.appAlerts ?? []).filter(
      ({ id }) => id === active || id.split('/')[0] === active,
    );
    if (
      [agent, ...alerts].some(
        ({ state }) => state === 'approval' || state === 'question',
      )
    )
      return 'asking';
    return agent.state === 'unknown' ? 'unknown' : 'ready';
  }
  private placeDictation(online = this.#online): void {
    this.source.dictation?.shown(
      this.#active,
      online ? this.dictationPlace() : 'lost',
    );
  }
  /** Hyprland switches workspaces by focusing the window last used there, then
   * the requested one. Allow one such stop on the way to the target. The read
   * that follows every jump still refuses if focus never leaves it. */
  private passesThrough(window: string | null): boolean {
    const jump = this.#jump;
    if (
      !window ||
      !jump?.sent ||
      jump.observed ||
      jump.interrupted ||
      window === jump.window ||
      window === this.#active?.split('/')[0]
    )
      return false;
    jump.passed ??= window;
    return jump.passed === window;
  }
  desktopEvent(address?: string): void {
    if (this.source.generation !== this.#generation) {
      this.#online = false;
      this.#completion.interruptDwell();
      this.unwatched();
      if (this.#jump) this.#jump.interrupted = true;
    }
    if (address !== undefined) {
      const window =
        this.source.addresses.get(address.replace(/^0x/, '')) ?? null;
      if (this.passesThrough(window)) return;
      if (
        window !== this.#active?.split('/')[0] &&
        !(
          this.#jump?.sent &&
          this.#jump.to !== this.#jump.window &&
          window === this.#jump.window
        )
      )
        this.observed(window);
    }
    this.placeDictation();
    this.drawAll();
  }
  async refresh(
    fresh = false,
    target?: WindowRef,
    press?: GuardContext,
  ): Promise<boolean> {
    if (press && !target && this.source.localLayout)
      return this.visible && this.#online;
    if (target && this.source.recheck)
      return this.visible && this.source.recheck(target, press);
    if (this.#reading) {
      const previous = await this.#reading;
      if (!fresh) return previous;
    }
    if (!this.visible) return false;
    if (this.#reading) return this.refresh(fresh);
    this.#reading = this.source
      .snapshot()
      .then((next) => {
        if (!this.visible) return false;
        this.#generation = this.source.generation;
        this.observeWindows(next);
        this.#online = true;
        return true;
      })
      .catch(() => {
        this.#online = false;
        this.placeDictation();
        this.#completion.interruptDwell();
        this.unwatched();
        return false;
      })
      .finally(() => {
        this.#reading = undefined;
        this.drawAll();
      });
    return this.#reading;
  }
  /** What happens now goes unseen, so it is no news afterwards. */
  private unwatched(): void {
    this.#visits.interrupt();
    this.#cues.interrupt();
    this.#heading = undefined;
  }
  /** Redraws pulsing states and the busy ring between desktop reads. */
  animate(): void {
    if (this.visible) this.drawAll();
  }
  private pulse(id: string, agent: WindowAgent): number {
    const stamp = JSON.stringify([agent.id, agent.state, agent.attentionId]);
    let phase = this.#phases.get(id);
    if (phase?.stamp !== stamp) {
      phase = { stamp, at: this.now() };
      this.#phases.set(id, phase);
    }
    return pulse(paletteState(agent.state), this.now() - phase.at, {
      enabled: this.animated(),
    });
  }
  /** The chat that has the selection dot. */
  private get dot() {
    const r = this.roster;
    const active = r.at(this.#active);
    if (active) return active;
    // The app in front does not say which chat it shows, so this is a guess.
    if (!this.source.keepsDot)
      return r.at(r.snapshot?.used?.get(this.#active ?? '') ?? null);
    const slot = (id: string | null) => r.slots.find((s) => s.id === id);
    const [reported = null] = r.snapshot?.displayed?.values() ?? [];
    return slot(r.lastAgent) ?? slot(reported);
  }
  /** One key of row 1: an agent, or a group of them while the row lists groups. */
  private tile(position: number) {
    const r = this.roster,
      index = r.page * 5 + position;
    const id = r.groups[index];
    const slot = r.listing ? undefined : r.row[index];
    const group = id ? r.group(id) : undefined;
    const inside = r.open !== null;
    const agent = group ? group.shown : slot?.agent;
    if (!this.#online || !agent) {
      const present = group ?? slot;
      const state = !this.#online
        ? 'offline'
        : !present
          ? 'empty'
          : present.gap
            ? 'closed'
            : 'offline';
      const caption = !this.#online
        ? 'Offline'
        : !present
          ? 'No agent'
          : present.gap
            ? 'Closed'
            : 'Unmatched';
      return {
        action: 'blank',
        face: { icon: 'empty', lines: [caption], state } as Partial<KeySpec>,
      };
    }
    const title =
      !group &&
      this.source.longTitles &&
      !agent.terminal &&
      agent.surface === 'chat'
        ? this.chatLines(agent)
        : undefined;
    const dotted = r.slots.find(({ id }) => id === this.dot?.id);
    const selected = !group
      ? this.dot?.id === agent.id
      : inside
        ? dotted?.place === group.id
        : group.selected ||
          (this.#active?.split('/')[0] ?? dotted?.app) === group.app;
    const face: Partial<KeySpec> = {
      // A terminal app holds agents of both providers, so its key has no logo.
      icon: group && agent.terminal ? 'blank' : providerIcons[agent.provider],
      lines: group
        ? [
            inside ? r.placeName(group.id) : appNames[group.app],
            count(group.count, 'agent'),
            statusLabels[agent.state],
          ]
        : (title ?? agentLines(agent, r.caption(agent.id))),
      modeCaption: !group && agent.requestDisabled ? 'Deck only' : undefined,
      longTitle: !!title && title[1] !== appName(agent),
      color: statusColors[paletteState(agent.state)],
      state: agent.state,
      pulse: this.themed ? 0 : this.pulse(group ? group.id : agent.id, agent),
      // One clock for every key, so the dots move together. They rest during a visit or cue.
      ...(this.themed && agent.state === 'working' && this.animated()
        ? {
            workFrame:
              Math.floor(
                ((this.#visit ?? this.#cue)?.at ?? this.now()) / WORK_FRAME_MS,
              ) % 3,
          }
        : {}),
      ...(this.themed && !group ? this.place(agent) : {}),
      badge: selected ? 'selected' : '',
    };
    return group
      ? { action: (inside ? 'place:' : 'app:') + group.id, face }
      : { action: 'tile', agent, face };
  }
  private get themed(): boolean {
    return isTheme(this.style());
  }
  /** A themed key's own lines: the app, and the folder unless it is the title. */
  private place(agent: WindowAgent): Pick<KeySpec, 'app' | 'project'> {
    const { terminal } = agent;
    // Omarchy's terminal discovery has a project rather than a chat folder.
    const nativeTerminal = this.source.scope === 'omarchy' && !agent.surface;
    const folder = agent.folder ?? (nativeTerminal ? agent.project : '');
    return {
      app: terminal ? appNames[terminal] : nativeTerminal ? 'CLI' : 'Desktop',
      project: folder === this.name(agent) ? '' : folder,
    };
  }
  private name(agent: WindowAgent): string {
    return agent.surface === 'app'
      ? agent.nickname || appName(agent)
      : this.roster.caption(agent.id) || appName(agent);
  }
  /** Where Attention goes: a name no other key could be read as, or a place. */
  private destination(agent: WindowAgent): string {
    const r = this.roster;
    const short = (a: WindowAgent) =>
      fitLine(keyCaption(this.name(a), 20, true), 26, 120, true).text;
    const name = short(agent);
    const others = r.slots.flatMap((slot) =>
      slot.agent && slot.id !== agent.id ? short(slot.agent) : [],
    );
    if (!others.includes(name)) return name;
    const index = r.row.findIndex(({ id }) => id === agent.id);
    if (r.listing || (r.grouped && index < 0)) return 'Other group';
    const page = Math.floor(index / 5);
    return page >= 0 && page !== r.page ? `Page ${page + 1}` : 'Other agent';
  }
  /** The chat's title over up to two lines, told apart from the other chats. */
  private chatLines(agent: WindowAgent): string[] {
    const r = this.roster;
    const titles = r.slots
      .filter((slot) => slot.agent?.surface === 'chat')
      .map((slot) => r.caption(slot.id));
    const key = JSON.stringify(titles);
    if (this.#titles.key !== key)
      this.#titles = { key, lines: titleLines(titles) };
    const caption = r.caption(agent.id);
    const [first, second = appName(agent)] = this.#titles.lines.get(
      caption,
    ) ?? [caption];
    return [
      first,
      second,
      agent.state === 'unknown' ? 'No status' : statusLabels[agent.state],
    ];
  }
  private back(open: WindowApp) {
    const { place } = this.roster;
    const from = place === null ? appNames[open] : this.roster.placeName(place);
    return { action: 'apps', face: { icon: 'left', lines: ['Back', from] } };
  }
  /** One key of row 2. Like Rex, a key with nothing to do stays blank. */
  private control(position: number): {
    action: string;
    agent?: WindowAgent;
    hold?: { action: string; agent?: WindowAgent };
    face?: Partial<KeySpec>;
    context?: unknown;
    verificationKey?: string;
  } {
    const r = this.roster,
      s = r.snapshot,
      name = windowControls[position - 5],
      blank = { action: 'blank' };
    if (!s) return blank;
    if (name === 'page') {
      const many = r.pages > 1;
      if (!many && (!this.#online || !s.unmatched)) return blank;
      const outside = r.offPage;
      const lines = [
        'Page',
        ...(many ? [`${r.page + 1}/${r.pages}`] : []),
        ...(!this.#online
          ? ['Offline']
          : s.unmatched
            ? [s.unmatched + ' unmatched']
            : outside
              ? [outside + ' off-page']
              : []),
      ];
      const face = { icon: 'banknext', lines };
      if (!many || !this.#online)
        return { ...blank, face: { ...face, dim: true } };
      return {
        action: 'page',
        hold: { action: 'pageBack' },
        face,
        context: r.slots.map((slot) => [slot.id, slot.gap]),
      };
    }
    if (!this.#online) return blank;
    switch (name) {
      case 'next': {
        // Inside a group the owner prefers Back here, and keeps the Group key.
        if (this.source.groupInside && r.grouped && r.open)
          return this.back(r.open);
        const start = r.at(this.#stepFrom ?? null)?.id ?? this.#active;
        const agent = r.step(1, start);
        return agent
          ? {
              action: 'next',
              agent,
              hold: { action: 'previous', agent: r.step(-1, start) },
              face: { icon: 'next', lines: ['Next agent'] },
            }
          : blank;
      }
      case 'collapse': {
        const context = r.slots.map((slot) => [slot.id, slot.gap]);
        if (r.hasGaps)
          return {
            action: 'collapse',
            face: {
              icon: 'collapse',
              lines: ['Collapse', count(r.gaps, 'gap')],
            },
            context,
          };
        const order = this.source.sorts ? r.nextSort : undefined;
        return order
          ? {
              // The order is part of the press, which refuses if it changes.
              action: 'sort:' + order,
              face: { icon: 'sort', lines: ['Sort by', sortNames[order]] },
              context,
            }
          : blank;
      }
      case 'group':
        if (r.grouped && r.open) {
          if (!this.source.groupInside) return this.back(r.open);
          if (!r.nested && !r.nestable) return blank;
          return r.nested
            ? {
                action: 'flatten',
                face: {
                  icon: 'flatAgents',
                  lines: ['Show all', appNames[r.open] + ' agents'],
                },
              }
            : {
                action: 'nest',
                face: {
                  icon: 'groupSessions',
                  lines: ['Group', 'by ' + r.placeKind],
                },
              };
        }
        if (!r.grouped && !r.canGroup) return blank;
        return {
          action: 'groupApps',
          face: r.grouped
            ? { icon: 'flatAgents', lines: ['Show all', 'agents'] }
            : { icon: 'groupSessions', lines: ['Group', 'by app'] },
        };
      case 'attention': {
        const candidate = r.attention(this.#active);
        if (!candidate) return blank;
        const { agent, kind, here } = candidate;
        const { heading, accent } = attentionFaces[kind];
        return {
          action: here ? 'blank' : 'attention',
          agent: here ? undefined : agent,
          face: {
            icon: 'attention',
            lines: [
              heading,
              here ? 'In focus' : count(candidate.count, 'agent'),
            ],
            accent,
            ...(this.themed && !here
              ? {
                  attention: {
                    to: this.destination(agent),
                    kind,
                    total: candidate.count,
                  },
                }
              : {}),
          },
          context: [kind, agent.attentionId],
        };
      }
      default:
        return blank;
    }
  }
  /** One key of row 3: an answer to the chat with the dot. While row 1 lists apps,
   * sessions or spaces, the dot is on a group and does not say which chat. */
  private reply(position: number): ReturnType<WindowController['control']> {
    const id = this.roster.listing ? undefined : this.dot?.id;
    const agent = this.roster.slots.find((slot) => slot.id === id)?.agent;
    const instance = this.roster.snapshot?.instance;
    const keys =
      this.#online &&
      instance &&
      agent?.surface === 'chat' &&
      (!agent.terminal || agent.terminal === 'rex')
        ? (this.source.replies?.keys(
            windowRef(instance, agent.id),
            agent.state,
            (this.roster.snapshot?.shown ?? this.#active) === agent.id,
          ) ?? [])
        : [];
    if (position === MICROPHONE) {
      const answers = keys.some(
        (key) => key?.action && !['queue', 'stopNextStep'].includes(key.action),
      );
      const microphone = this.microphone(agent, answers);
      if (microphone) return microphone;
    }
    const shown = keys[position - 10];
    if (!shown) return { action: 'blank' };
    const { action, key, icon, lines, tone } = shown;
    return action
      ? {
          action,
          agent,
          verificationKey: key,
          face: { icon, lines, ...tones[tone ?? 'plain'] },
          context: key,
        }
      : { action: 'blank', face: { icon, lines, dim: true } };
  }
  /** Column 3, except while a chat waits for an approval or an answer. A key that
   * can stop stays, whatever else has changed. */
  private microphone(dotted: WindowAgent | undefined, answers: boolean) {
    // On Omarchy it belongs to the window in front, whichever chat has the dot.
    const { keepsDot } = this.source;
    const agent = keepsDot || this.roster.listing ? dotted : this.inFront;
    const { dictation } = this.source;
    const active = dictation?.active;
    if (!dictation) return;
    if (
      !active &&
      (!this.#online ||
        !agent ||
        agent.surface === 'work' ||
        !dictation.takes(agent) ||
        answers ||
        agent.state === 'approval' ||
        agent.state === 'question' ||
        ((!keepsDot || this.#active === agent.id) &&
          this.dictationPlace() === 'asking'))
    )
      return;
    const app = active ?? agent!.id.split('/')[0];
    const { does, key, icon, lines, tone } = dictation.face(
      app,
      keepsDot
        ? this.#active === agent?.id ||
            // ChatGPT does not always say which chat it shows (ADR 0010).
            (app === 'codex' &&
              this.#active === app &&
              !!this.roster.snapshot?.unconfirmed?.has(app))
        : !!agent,
    );
    // Where no chat was known, only the window is opened again.
    const chat = this.roster.slots.find(
      (slot) => slot.agent && slot.id.split('/')[0] === app,
    )?.agent;
    const began = this.roster.at(app) ?? (chat && { ...chat, id: app });
    return {
      action: does ? dictationActions[does] : 'blank',
      agent: does === 'start' ? agent : does === 'return' ? began : undefined,
      verificationKey: key,
      face:
        does && does !== 'help'
          ? { icon, lines, ...tones[tone ?? 'plain'] }
          : { icon, lines, dim: true },
      context: key,
    };
  }
  private face(key: Key): Face {
    const r = this.roster,
      { position } = key;
    const isAgent = position < 5;
    const shown: ReturnType<WindowController['control']> = isAgent
      ? this.tile(position)
      : position < 10
        ? this.control(position)
        : this.reply(position);
    const { action, agent, hold, face = {} } = shown;
    const target = (agent?: WindowAgent) =>
      agent && r.snapshot ? windowRef(r.snapshot.instance, agent.id) : null;
    // An agent's own key does the same whatever is in view, and in every state.
    const own = isAgent && action === 'tile' && !!agent?.viewStamp;
    const anyFront = !!agent?.viewStamp && namesAgent(action);
    const stamp = JSON.stringify([
      this.#online,
      this.#generation,
      r.page,
      r.grouped,
      r.open,
      r.place,
      position,
      action,
      [agent, hold?.agent].map(
        (a) =>
          a && [
            a.id,
            a.binding,
            a.pressStamp,
            // A desktop chat's row three key checks the chat in view by itself.
            own || (shown.verificationKey && !a.terminal) ? null : a.viewStamp,
            a.requestDisabled,
            shown.verificationKey ? null : a.navigationStamp,
          ],
      ),
      shown.context,
      // A reply names its own request, whose status can arrive after it.
      agent && !shown.verificationKey
        ? [anyFront ? null : this.#active, own ? null : agent.attentionId]
        : null,
      // The status is the last line.
      action === 'tile' ? (own ? face.lines?.slice(0, -1) : face.lines) : null,
      // A theme shows these too, so a press on an older face must refuse.
      this.source.scope === 'omarchy' ? this.style() : null,
      face.app,
      face.project,
      face.attention?.to,
    ]);
    const subject = JSON.stringify([
      this.#online,
      this.#generation,
      r.page,
      r.grouped,
      r.open,
      r.place,
      action,
      isAgent
        ? agent && [
            agent.id,
            agent.binding,
            agent.state,
            agent.attentionId,
            face.badge,
          ]
        : [face.lines, face.attention?.to],
      shown.context,
    ]);
    const now = this.now();
    const dim = face.dim ?? false;
    const color = face.color ?? (dim ? DIMMED : CONTROL);
    const busy =
      !this.themed && key.loadingAt !== undefined && now >= key.loadingAt;
    const spec: KeySpec = {
      icon: 'blank',
      lines: [],
      pulse: 0,
      badge: '',
      agent: isAgent,
      style: this.style(),
      textOnly: false,
      accent: controlAccent(face.lines ? action : 'none', color),
      ...face,
      color,
      dim,
      hold: !!hold && !busy,
      ...(busy ? { busyFrame: Math.floor(now / FRAME_MS) % 4 } : {}),
    };
    if (key.feedback && key.feedback.until > now) {
      spec.lines = key.feedback.text.split(' ');
      spec.longTitle = false;
      // A theme's agent key has no free lines, so the message takes the key.
      if (this.themed)
        Object.assign(spec, {
          agent: false,
          icon: 'blank',
          accent: attentionFaces.waiting.accent,
          attention: undefined,
          workFrame: undefined,
          dim: false,
          hold: false,
        });
    }
    return {
      action,
      target: target(agent),
      verificationKey: shown.verificationKey,
      hold: hold && { action: hold.action, target: target(hold.agent) },
      stamp,
      subject,
      spec,
    };
  }
  private draw(key: Key): void {
    const face = this.face(key);
    key.display = {
      ...face,
      revision:
        (key.display?.revision ?? 0) +
        (key.display?.stamp === face.stamp ? 0 : 1),
      armedAt:
        key.display?.stamp === face.stamp
          ? key.display.armedAt
          : this.now() + 350,
    };
    // The result, or a newer state, replaces the mark instead of following it.
    if (key.receipt?.subject !== face.subject) this.clearReceipt(key);
    if (this.#cue?.key === key && !this.fits(this.#cue)) this.endCue();
    this.publish(key);
  }
  /** Core can refresh the image without revisiting the roster or press stamp. */
  refreshApprovalLabels() {
    for (const key of this.#keys.values())
      if (
        key.display?.target?.stableId === 'herdr' &&
        key.display.action === 'tile'
      )
        this.publish(key);
  }
  /** Sends the key's face with the mark of its press, without reading it again. */
  private publish(key: Key): void {
    if (!key.display) return;
    const press = this.pressMark(key);
    let { spec } = key.display;
    const { action, target } = key.display;
    if (
      action === 'tile' &&
      target?.stableId === 'herdr' &&
      spec.state === 'question' &&
      spec.lines[2] === statusLabels.question
    ) {
      const agent = this.roster.at(selectionId(target));
      if (agent?.terminal === 'herdr' && this.showsApproval?.(agent))
        spec = { ...spec, lines: [spec.lines[0], spec.lines[1], 'Approve'] };
    }
    const shep = this.#visit?.key === key && this.pose(this.#visit);
    const cue = this.#cue?.key === key ? this.#cue : undefined;
    const image = this.#frames.image(
      press
        ? { ...spec, press }
        : cue
          ? { ...spec, cue: { kind: cue.kind, frame: cue.frame } }
          : shep
            ? { ...spec, shep }
            : spec,
    );
    if (image !== key.image) {
      key.image = image;
      this.host.deliver({
        event: 'setImage',
        context: key.id,
        payload: { image, target: 0 },
      });
    }
  }
  private pressMark({ receipt }: Key): PressMark | undefined {
    if (!receipt || !this.themed) return;
    const { since, checking } = receipt;
    const waited = since === undefined ? 0 : this.now() - since;
    if (waited < LOADING_DELAY_MS) return 'received';
    if (waited < LONG_WAIT_MS) return 'waiting';
    return checking ? 'Checking' : 'Pending';
  }
  private clearReceipt(key: Key): void {
    key.receipt?.timers.forEach(clearTimeout);
    key.receipt = undefined;
  }
  /** Marks a press at once, on the face that was pressed. */
  private receive(key: Key, subject: string): void {
    this.clearReceipt(key);
    if (this.#cue?.key === key) this.endCue();
    key.receipt = { subject, timers: [] };
    this.publish(key);
  }
  private pose({ scene, at }: Visit): KeySpec['shep'] {
    const pose = Math.floor((this.now() - at) / SHEP_POSE_MS);
    return pose < SHEP_POSES ? { scene, pose } : undefined;
  }
  /** What a visit must not outlast or cover: who is where, what else needs the user,
   * which reply is new, and the dot. Undefined while no visit may start. */
  private around(): string | undefined {
    if (!this.shep() || !this.animated() || !this.themed || this.#cue) return;
    const r = this.roster;
    if (!this.#online || r.listing) return;
    const now = this.now();
    for (const key of this.#keys.values())
      if (
        key.down ||
        key.receipt ||
        key.loadingAt !== undefined ||
        (key.feedback && key.feedback.until > now)
      )
        return;
    const agents = [
      ...r.slots.map(({ agent }) => agent),
      ...(r.snapshot?.appAlerts ?? []),
    ];
    if (
      agents.some(
        (a) => a && ['question', 'approval', 'error'].includes(a.state),
      )
    )
      return;
    return JSON.stringify([
      this.#generation,
      this.dot?.id,
      r.page,
      r.row
        .slice(r.page * 5, r.page * 5 + 5)
        .map(({ id, agent }) => [id, agent?.binding]),
      agents.map((a) => a?.state === 'done' && [a.id, a.attentionId]),
    ]);
  }
  private visited(key: Key): WindowAgent | undefined {
    const { agent } = this.tile(key.position);
    return agent?.state === 'working' ? agent : undefined;
  }
  /** Ends a visit that no longer fits, or starts one. The caller draws every key. */
  private receiveShep(): void {
    const visit = this.#visit;
    if (visit) {
      if (
        this.visited(visit.key)?.id !== visit.id ||
        this.around() !== visit.around
      )
        this.endVisit(false);
      return;
    }
    const now = this.now();
    if (!this.#visits.due(now)) return;
    const around = this.around();
    if (around === undefined) return;
    const keys = new Map<string, Key>();
    for (const key of this.#keys.values()) {
      const agent = key.position < 5 ? this.visited(key) : undefined;
      if (agent) keys.set(agent.id, key);
    }
    const row = this.roster.row.flatMap(({ id }) => (keys.has(id) ? [id] : []));
    const id = this.#visits.pick(row, now);
    if (!id) return;
    const scene = this.#visits.start<ShepScene>(
      id,
      now,
      shepScenes,
      sheepScenes,
    );
    this.#visit = { key: keys.get(id)!, id, scene, around, at: now };
    this.nextPose(this.#visit);
  }
  private nextPose(visit: Visit): void {
    const shown = this.now() - visit.at;
    visit.timer = setTimeout(
      () => {
        if (this.#visit !== visit) return;
        if (!this.pose(visit) || this.around() !== visit.around)
          return this.endVisit();
        this.publish(visit.key);
        this.nextPose(visit);
      },
      Math.ceil(SHEP_POSE_MS - (shown % SHEP_POSE_MS)),
    );
  }
  /** The key is itself again at once. There is no exit and no second try. */
  private endVisit(redraw = true): void {
    const visit = this.#visit;
    if (!visit) return;
    clearTimeout(visit.timer);
    this.#visit = undefined;
    if (redraw && this.#keys.get(visit.key.id) === visit.key)
      this.publish(visit.key);
  }
  /** The key that stands for an agent now: its own, its group's, or Attention. */
  private keyOf(id: string): Key | undefined {
    const r = this.roster;
    const index = r.listing
      ? r.groups.findIndex((group) => r.group(group).shown?.id === id)
      : r.row.findIndex((slot) => slot.id === id);
    const position = index - r.page * 5;
    const at = (wanted: number) =>
      [...this.#keys.values()].find((key) => key.position === wanted);
    const own = index >= 0 && position < 5 ? at(position) : undefined;
    if (own) return own;
    const next = r.attention(this.#active);
    return next && !next.here && next.agent.id === id
      ? at(ATTENTION)
      : undefined;
  }
  private about(id: string): string | undefined {
    const { slots, snapshot } = this.roster;
    const agent =
      slots.find((slot) => slot.id === id)?.agent ??
      snapshot?.appAlerts?.find((alert) => alert.id === id);
    return agent && JSON.stringify([agent.binding, agent.state]);
  }
  /** The key still stands for the agent, which is as it was. */
  private fits({ key, id, kind, about }: Cue): boolean {
    return (
      this.#online &&
      this.animated() &&
      this.themed &&
      this.keyOf(id) === key &&
      this.about(id) === about &&
      (kind !== 'arrived' || this.dot?.id === id)
    );
  }
  /** Moves the agent's key for its news, or drops it. The caller draws every key. */
  private startCue(id: string, kind: CueKind): void {
    if (!this.animated() || !this.themed) return;
    if (this.#cue && !this.fits(this.#cue)) this.endCue();
    if (this.#cue && !outranks(kind, this.#cue.kind)) return;
    const key = this.keyOf(id);
    // A press and its answer matter more to whoever pressed.
    if (
      !key ||
      key.down ||
      key.receipt ||
      (key.feedback?.until ?? 0) > this.now()
    )
      return;
    this.endCue();
    const about = this.about(id)!;
    this.#cue = { key, id, kind, about, frame: 0, at: this.now() };
    this.nextFrame(this.#cue);
  }
  private nextFrame(cue: Cue): void {
    cue.timer = setTimeout(() => {
      if (this.#cue !== cue) return;
      if (++cue.frame < cueFrames[cue.kind]) this.nextFrame(cue);
      else this.endCue();
      this.publish(cue.key);
    }, CUE_FRAME_MS);
  }
  /** Drops the remaining frames. The caller draws the key. */
  private endCue(): void {
    clearTimeout(this.#cue?.timer);
    this.#cue = undefined;
  }
  /** Only the dot itself confirms where Attention went. */
  private receiveArrival(): void {
    const heading = this.#heading;
    if (!heading) return;
    const { id, from, until } = heading;
    const { shown } = this.roster.snapshot ?? {};
    if (this.now() > until) this.#heading = undefined;
    // Rex with several sessions reports only the pane that is shown. If that was the
    // same before the press, it proves nothing.
    else if (
      this.roster.at(this.#active)?.id === id ||
      (shown === id && from !== id)
    ) {
      this.#heading = undefined;
      this.startCue(id, 'arrived');
    }
  }
  private drawAll(): void {
    this.receiveArrival();
    this.receiveShep();
    for (const key of this.#keys.values()) this.draw(key);
  }
  keyDown(id: string): void {
    this.endVisit();
    const key = this.#keys.get(id),
      face = key?.display;
    if (!key || !face || key.down || face.action === 'blank') return;
    key.down = true;
    // Neither waits for anything that is still under way.
    if (face.action === 'stopDictation') {
      key.talk = undefined;
      this.receive(key, face.subject);
      return this.source.dictation?.stop(true);
    }
    if (face.action === 'discardDictation') {
      key.talk = undefined;
      this.receive(key, face.subject);
      return this.source.dictation?.discard?.();
    }
    if (face.action === 'dictationHelp')
      return this.notice(key, 'See key setup');
    if (key.talk && !key.talk.began) key.talk.over = true;
    // A second press waits until the first one has finished.
    if (key.loadingAt !== undefined) return;
    const press = ({
      action,
      target,
      verificationKey,
    }: Intent): GuardContext => ({
      scope: this.source.scope,
      appearance: key.appearance,
      visibility: 0,
      generation: this.#generation,
      backendKey: this.source.scope,
      page: this.roster.page,
      stamp: String(face.revision),
      action,
      target,
      verificationKey,
      armedAt: face.armedAt,
      pressedAt,
      setupBusy: false,
      verifyChat: false,
    });
    const pressedAt = this.now();
    // Both gestures act on what the key showed when it went down.
    const tap = press(face),
      hold = face.hold && press(face.hold);
    key.talk = face.action === 'dictate' ? { at: pressedAt } : undefined;
    const { talk } = key;
    this.receive(key, face.subject);
    this.#gestures.down(id, !!hold, (kind: GestureKind) =>
      this.enqueue(key, kind === 'hold' && hold ? hold : tap, talk),
    );
  }
  keyUp(id: string): Promise<void> {
    const key = this.#keys.get(id);
    if (key?.down) {
      key.down = false;
      this.#gestures.up(id);
      this.letGo(key);
      // Stopping dictation waits for nothing, so its mark ends with the press.
      if (key.loadingAt === undefined && key.receipt) {
        this.clearReceipt(key);
        this.draw(key);
      }
    }
    return this.#queue;
  }
  /** The end of a hold stops what the key-down began. A tap leaves it on. */
  private letGo({ talk }: Key): void {
    if (!talk || this.now() - talk.at < HOLD_MS) return;
    if (talk.began) this.source.dictation?.stop();
    talk.over = true;
  }
  private enqueue(key: Key, press: GuardContext, talk?: Talk): void {
    key.loadingAt = this.now() + LOADING_DELAY_MS;
    const { receipt } = key;
    if (receipt) {
      receipt.since = this.now();
      // Not on the animation's tick, which could be a quarter of a second late.
      receipt.timers = [LOADING_DELAY_MS, LONG_WAIT_MS].map((ms) =>
        setTimeout(() => {
          if (this.#keys.get(key.id) === key && key.receipt === receipt)
            this.publish(key);
        }, ms + 1),
      );
    }
    this.#queue = this.#queue
      .then(() => this.act(key, press, talk))
      .catch(() => {
        this.notice(key, this.refusal(press));
      })
      .finally(() => {
        key.loadingAt = undefined;
        this.clearReceipt(key);
        if (this.#keys.get(key.id) === key) this.draw(key);
      });
  }
  /** Pressing again does not help while something else has to happen first. */
  private refusal({ action, target }: GuardContext): string {
    const needs =
      target &&
      'stableId' in target &&
      isWindowReply(target.stableId, action) &&
      this.source.replies?.needs?.(target);
    return needs || 'Press again';
  }
  private notice(key: Key, message: string): void {
    if (this.#keys.get(key.id) !== key) return;
    this.clearReceipt(key);
    if (this.#cue?.key === key) this.endCue();
    key.feedback = { text: message, until: this.now() + 1200 };
    this.draw(key);
  }
  /** Next leaves the app list, as the owner asked. Opening the agent's app instead
   * would put Back under a finger that steps with Next. */
  private async leaveList({ action }: GuardContext): Promise<void> {
    const { grouped, open } = this.roster;
    if (!this.source.groupInside || !grouped || open) return;
    if (action !== 'next' && action !== 'previous') return;
    try {
      // The jump has changed the key's face, so its stamp no longer matches.
      this.source.toggleGroups(true, () => {});
    } catch {
      return; // The jump itself succeeded.
    }
    await this.refresh(true);
  }
  private async act(key: Key, press: GuardContext, talk?: Talk): Promise<void> {
    const guards = new GuardPipeline(
      () => ({
        visible: this.#online && this.#keys.get(key.id) === key,
        scope: this.source.scope,
        appearance: key.appearance,
        visibility: 0,
        generation: this.source.generation,
        backendKey: this.source.scope,
        page: this.roster.page,
        stamp: String(key.display?.revision),
      }),
      this.now,
    );
    const target =
      press.target && 'stableId' in press.target ? press.target : null;
    const check = () => {
      guards.preflight(press, !!target);
      if (
        !this.#online ||
        this.now() - press.pressedAt! > 2000 ||
        press.pressedAt! < press.armedAt ||
        String(key.display?.revision) !== press.stamp ||
        this.face(key).stamp !== key.display?.stamp
      )
        throw Error('Press changed');
    };
    check();
    const checking = (on: boolean) => {
      if (!key.receipt) return;
      key.receipt.checking = on;
      this.publish(key);
    };
    checking(true);
    if (target && this.roster.at(selectionId(target))?.requestDisabled)
      return this.notice(key, 'Focus off');
    if (!(await this.refresh(true, target ?? undefined, press)))
      throw Error('Desktop unavailable');
    check();
    const r = this.roster;
    switch (press.action) {
      case 'page':
      case 'pageBack':
        r.page =
          (r.page + (press.action === 'page' ? 1 : r.pages - 1)) % r.pages;
        return this.drawAll();
      case 'collapse':
        if (!r.collapse()) this.notice(key, 'Check windows');
        return this.drawAll();
      case 'groupApps':
        this.source.toggleGroups(r.grouped, check);
        await this.refresh(true);
        return;
      case 'apps':
        r.back();
        return this.drawAll();
      case 'nest':
      case 'flatten': {
        const on = press.action === 'nest';
        if (!r.open || !this.source.groupInside) return;
        this.source.groupInside(r.open, on, check);
        r.nest(on);
        this.drawAll();
        await this.refresh(true);
        return;
      }
    }
    const order = r.nextSort;
    if (order && press.action === 'sort:' + order) {
      r.sort(order, (app) => appNames[app]);
      return this.drawAll();
    }
    const opened = r.apps.find((app) => press.action === 'app:' + app);
    if (opened) {
      r.enter(opened);
      return this.drawAll();
    }
    const place = r.groups.find((id) => press.action === 'place:' + id);
    if (place) {
      r.place = place;
      r.page = 0;
      return this.drawAll();
    }
    if (!target || !r.snapshot?.focusable.has(selectionId(target))) return;
    const { action, verificationKey } = press;
    const { dictation } = this.source;
    if (dictation && talk && verificationKey && action === 'dictate')
      return deliver(
        guards,
        press,
        target,
        this.source.generation,
        async (permit) =>
          dictation.start(target.stableId, this.#active, talk, () => {
            check();
            guards.consume(permit, target, this.source.generation, {
              kind: 'providerMutation',
              method: action,
              verificationKey,
            });
            checking(false);
          }),
      );
    const { replies } = this.source;
    if (replies && verificationKey && isWindowReply(target.stableId, action)) {
      const { generation } = this.source;
      const said = await deliver(guards, press, target, generation, (permit) =>
        replies.press(
          target,
          action,
          verificationKey,
          () => {
            check();
            guards.consume(permit, target, this.source.generation, {
              kind: 'providerMutation',
              method: action,
              verificationKey,
            });
            checking(false);
          },
          press,
          check,
        ),
      );
      if (said) this.notice(key, said);
      return;
    }
    const to = selectionId(target);
    // The app cannot say which chat it opened, so only its window is checked.
    const requested =
      !!target.conversation && !!r.snapshot.unconfirmed?.has(target.stableId);
    const anyChat = requested || !target.conversation;
    // Where the jump starts from: what is in front now.
    const start = () => {
      const front = this.#active?.split('/')[0] === target.stableId;
      return {
        via:
          target.conversation && !front
            ? (r.snapshot?.displayed?.get(target.stableId) ?? target.stableId)
            : undefined,
        observed: anyChat ? front : this.#active === to,
      };
    };
    const jump: Jump = {
      to,
      window: target.stableId,
      ...start(),
      anyChat,
      anyFront:
        namesAgent(press.action) &&
        !!r.slots.find(({ id }) => id === to)?.agent?.viewStamp,
      sent: false,
      interrupted: false,
    };
    this.#jump = jump;
    this.#heading = undefined;
    const from = r.snapshot.shown;
    const revision = this.source.revision;
    const binding = target.conversation
      ? r.slots.find((slot) => slot.id === jump.to)?.agent?.binding
      : undefined;
    let requestOnly = false;
    try {
      const { reopens } = this.source;
      if (
        jump.to !== this.#active ||
        (reopens === 'chats' ? target.conversation : reopens)
      ) {
        // The words, or the rest of them, would end up in the other chat.
        if (dictation?.typing) return this.notice(key, 'Still typing');
        dictation?.jumping(true);
        const outcome = await deliver(
          guards,
          press,
          target,
          this.source.generation,
          (permit) =>
            this.source.focus(
              target,
              (active) => {
                check();
                if (
                  jump.interrupted ||
                  this.source.revision !== revision ||
                  dictation?.typing
                )
                  throw Error('Desktop changed');
                guards.consume(permit, target, this.source.generation, {
                  kind: 'focus',
                  verificationKey: press.action,
                });
                if (jump.anyFront) {
                  if (active !== undefined) this.observed(active);
                  Object.assign(jump, start());
                }
                jump.sent = true;
                checking(false);
              },
              press,
              check,
            ),
        );
        if (!jump.sent) throw Error('Focus unknown');
        if (outcome === 'requested') {
          guards.postflight(press);
          // Accepted, not confirmed. The key says nothing, because only a
          // foreground observation can move the dot or clear Done.
          key.feedback = undefined;
          requestOnly = true;
        }
      }
      let fresh = await this.refresh(true, target);
      // An unavailable observation cannot undo an acknowledged request.
      if (requestOnly && !fresh) return await this.leaveList(press);
      const confirmWithin =
        this.source.confirmWithin ??
        (target.conversation ? this.source.confirmChatWithin : undefined);
      const deadline = performance.now() + (confirmWithin ?? 1000);
      while (
        !requestOnly &&
        (target.conversation || confirmWithin) &&
        (fresh || confirmWithin) &&
        jump.sent &&
        !jump.interrupted &&
        !(fresh && jump.observed && this.arrived(jump)) &&
        this.#keys.get(key.id) === key &&
        this.source.generation === press.generation &&
        performance.now() < deadline
      ) {
        await delay(60);
        fresh = await this.refresh(true, target);
      }
      if (
        !fresh ||
        (!requestOnly &&
          (!this.arrived(jump) || (jump.sent && !jump.observed))) ||
        (target.conversation &&
          (!binding ||
            r.slots.find((slot) => slot.id === jump.to)?.agent?.binding !==
              binding)) ||
        jump.interrupted ||
        this.#keys.get(key.id) !== key ||
        this.source.generation !== press.generation
      )
        throw Error('Focus unknown');
      this.#stepFrom =
        requestOnly && target.stableId === 'rex' ? jump.to : undefined;
      if (press.action === 'attention') {
        r.lastAttention = jump.to;
        this.#heading = {
          id: jump.to,
          from,
          until: this.now() + REQUESTED_MS,
        };
      }
      await this.leaveList(press);
      if (press.action !== 'tile' && (!requestOnly || this.arrived(jump))) {
        const shown = r.slots.find(
          (slot) =>
            slot.id === jump.to ||
            (!target.conversation &&
              slot.agent?.surface &&
              slot.id.split('/')[0] === jump.window),
        );
        if (shown) r.reveal(shown.id, true);
      }
      if (requested && !requestOnly)
        this.#requested = { id: jump.to, until: this.now() + REQUESTED_MS };
    } catch {
      this.notice(key, jump.sent ? 'Focus unknown' : 'Press again');
    } finally {
      this.#jump = undefined;
      this.placeDictation();
      dictation?.jumping(false);
      this.drawAll();
    }
  }
}
