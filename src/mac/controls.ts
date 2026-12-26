import { randomUUID } from 'node:crypto';
import type { ReplyKey, ReplyPort } from '../app/window-controller';
import type { DesktopReport } from '../agents/shared/desktop-status';
import type { ReplyAction } from '../domain/chat-replies';
import type { WindowProvider } from '../domain/window-roster';
import { parse } from '../schemas';
import type {
  ControlEvent,
  ControlPorts,
  ControlRequest,
  ControlSocket,
} from './control-socket';
import type { RunningApp } from './system';

/** Each control works in an app only after a trial in that app (ADR 0003 and
 * 0010). ChatGPT hides a request while its hook waits, so nobody could read it
 * before approving, and DeckShep never holds one there. */
const proven: Record<WindowProvider, ReadonlySet<ReplyAction>> = {
  claude: new Set([
    'approve',
    'deny',
    'denyAndStop',
    'option1',
    'option2',
    'option3',
    'option4',
    'queue',
    'stopNextStep',
  ]),
  codex: new Set(['queue', 'stopNextStep']),
};
/** After a request ends, a second press meant for Deny must not queue. */
const QUIET_MS = 1500;
/** A status hook gets 5 seconds to store the event that was answered here. */
const STORED_MS = 5000;
/** Later than the status hook of a refused tool, which says Working. */
const SETTLE_MS = 1500;
const MAX_CHATS = 200;
/** Why a working chat has no Queue or Stop next step: the second line of both. */
const REASONS = {
  /** ChatGPT reads its hooks only when it starts. */
  restart: 'Restart ChatGPT',
  /** The next message or tool may bring the keys, if the hooks are trusted. */
  silent: 'No signal yet',
  /** DeckShep cannot listen for any chat's hooks. */
  closed: 'Not connected',
};
const optionActions = ['option1', 'option2', 'option3', 'option4'] as const;
const STOP =
  'The user pressed Stop on their Stream Deck. Do not use any more tools or try another way. End your turn now.';

type Question = { question: string; labels: string[] };
/** One question with one choice of two to four options, or nothing. */
export function oneQuestion(input: unknown): Question | undefined {
  const { questions } = (input ?? {}) as { questions?: unknown };
  if (!Array.isArray(questions) || questions.length !== 1) return;
  const asked = questions[0] as Record<string, unknown> | null;
  const options = asked?.options;
  if (!asked || typeof asked.question !== 'string' || !Array.isArray(options))
    return;
  const labels = options.map(
    (option) => (option as { label?: unknown } | null)?.label,
  );
  return asked.question &&
    // A flag such as multiSelect means more than one plain choice.
    !Object.values(asked).includes(true) &&
    labels.length >= 2 &&
    labels.length <= 4 &&
    labels.every((label) => typeof label === 'string' && label) &&
    new Set(labels).size === labels.length
    ? { question: asked.question, labels: labels as string[] }
    : undefined;
}
type Ask =
  { kind: 'approval' } | ({ kind: 'question'; input: object } & Question);
/** What a Claude request asks, or nothing when only the app should answer. */
function readAsk(event: ControlEvent): Ask | undefined {
  const { tool_name: tool, tool_input: input } = parse(
    'macPermission',
    event.raw,
  );
  if (tool === 'AskUserQuestion') {
    const question = oneQuestion(input);
    return question && { kind: 'question', input, ...question };
  }
  // Approving a plan also changes the permission mode.
  return tool.endsWith('PlanMode') ? undefined : { kind: 'approval' };
}
/** The documented hook output for one press. */
function answerTo(ask: Ask, action: ReplyAction): object | undefined {
  const decide = (decision: object) => ({
    hookSpecificOutput: { hookEventName: 'PermissionRequest', decision },
  });
  if (ask.kind === 'question') {
    const label =
      ask.labels[optionActions.findIndex((name) => name === action)];
    return label
      ? decide({
          behavior: 'allow',
          updatedInput: { ...ask.input, answers: { [ask.question]: label } },
        })
      : undefined;
  }
  if (action === 'approve') return decide({ behavior: 'allow' });
  if (action === 'deny')
    return decide({
      behavior: 'deny',
      message: 'The user denied this request on their Stream Deck.',
    });
  return action === 'denyAndStop'
    ? decide({ behavior: 'deny', message: STOP, interrupt: true })
    : undefined;
}
const refuseTool = (provider: WindowProvider) => ({
  hookSpecificOutput: {
    hookEventName: 'PreToolUse',
    permissionDecision: 'deny',
    permissionDecisionReason: STOP,
  },
  // Codex cannot end the turn here, so its later tools are refused too.
  ...(provider === 'claude'
    ? { continue: false, stopReason: 'Stopped from the Stream Deck.' }
    : {}),
});

interface Held {
  id: string;
  ask: Ask;
  request: ControlRequest;
  /** No other request came while this one waited. */
  alone: boolean;
}
interface Turn {
  /** Changes with every turn, so a press cannot act on the next one. */
  id: string;
  session: string;
  held?: Held;
  queued?: string;
  /** Queued text whose turn has ended, until its hook is proven. */
  sending?: string;
  stopping: boolean;
  /** Claude ended the turn for a press, and sends no event that says so. */
  ended: boolean;
  quietUntil: number;
  /** A stored status that an answer from here has overtaken. */
  overtaken?: {
    states: string[];
    id?: string;
    until: number;
    /** Set when the turn ends, until the slower status hook has stored that. */
    over?: boolean;
  };
  /** The request that the chat's status last named. */
  asked?: string;
}
export interface MacControlPorts {
  /** The current Allow controls consent. */
  enabled(provider: WindowProvider): boolean;
  /** An app started before this time, in epoch milliseconds, cannot have loaded
   * the control hooks. Undefined when that is not known. */
  since(provider: WindowProvider): number | undefined;
  /** The saved Queue message, or nothing. */
  message(): string;
  open(ports: Pick<ControlPorts, 'wants' | 'request'>): Promise<ControlSocket>;
  /** Stores that a chat's turn is over. */
  settle(provider: WindowProvider, session: string): void;
}

/** Row three for desktop chats: which request each key answers, and once. */
export class MacControls implements ReplyPort {
  readonly #turns = new Map<string, Turn>();
  #on = new Set<WindowProvider>();
  #apps = new Map<WindowProvider, number>();
  #socket?: ControlSocket;
  #opening?: Promise<void>;
  /** The last attempt to listen failed. */
  #failed = false;
  /** Chats whose app was started before their controls were turned on. */
  readonly #outdated = new Set<string>();
  #changed = () => {};
  constructor(
    private readonly ports: MacControlPorts,
    private readonly now: () => number = Date.now,
  ) {}

  listen(changed: () => void): void {
    this.#changed = changed;
  }
  /** Follows consent and the running apps. Part of every reading. */
  look(apps: RunningApp[]): void {
    this.#apps = new Map(apps.map(({ provider, pid }) => [provider, pid]));
    const on = new Set(
      (['claude', 'codex'] as const).filter((provider) =>
        this.allows(provider),
      ),
    );
    for (const provider of this.#on)
      if (!on.has(provider)) this.forget(provider);
    this.#on = on;
    if (on.size) this.open();
    else void this.close();
  }
  /** Ends every waiting request, so the apps decide. */
  async close(): Promise<void> {
    const socket = this.#socket;
    this.#socket = undefined;
    await socket?.close();
  }
  private open(): void {
    if (this.#socket || this.#opening) return;
    this.#opening = this.ports
      .open({
        wants: (event) => this.wants(event),
        request: (request) => this.received(request),
      })
      .then((socket) => {
        this.#socket = socket;
        this.#failed = false;
        if (!this.#on.size) void this.close();
      })
      // Its keys say so. The next reading tries again.
      .catch(() => {
        this.#failed = true;
      })
      .finally(() => {
        this.#opening = undefined;
      });
  }
  private allows(provider: WindowProvider): boolean {
    try {
      return this.ports.enabled(provider);
    } catch {
      return false;
    }
  }
  private forget(provider: WindowProvider): void {
    for (const [key, turn] of this.#turns)
      if (key.startsWith(provider + '/')) {
        this.over(turn);
        this.#turns.delete(key);
      }
  }
  /** Ends everything that belonged to one turn. */
  private over(turn: Turn): void {
    this.release(turn);
    const { overtaken } = turn;
    Object.assign(turn, {
      id: randomUUID(),
      queued: undefined,
      sending: undefined,
      stopping: false,
      ended: false,
      // Its ID names one stored status, so a new request is never hidden.
      overtaken:
        overtaken?.id && !overtaken.over
          ? { ...overtaken, until: this.now() + STORED_MS, over: true }
          : overtaken?.over
            ? overtaken
            : undefined,
    });
  }
  private release(turn: Turn): void {
    const { held } = turn;
    if (!held) return;
    turn.held = undefined;
    turn.quietUntil = this.now() + QUIET_MS;
    void held.request.answer();
  }
  private chatOf({ provider, chat, session }: ControlEvent) {
    return provider === 'claude' ? chat : session;
  }
  private find(provider: WindowProvider, chat: string | undefined) {
    return chat ? this.#turns.get(provider + '/' + chat) : undefined;
  }
  /** A chat has row three keys only once its own hooks have been heard. */
  private turnFor(event: ControlEvent): Turn | undefined {
    const chat = this.chatOf(event);
    if (!chat) return;
    const known = this.find(event.provider, chat);
    if (known) return known;
    if (this.#turns.size >= MAX_CHATS)
      for (const [key, turn] of this.#turns)
        if (!turn.held && !turn.queued && !turn.stopping) {
          this.#turns.delete(key);
          break;
        }
    const turn: Turn = {
      id: randomUUID(),
      session: event.session,
      stopping: false,
      ended: false,
      quietUntil: 0,
    };
    this.#turns.set(event.provider + '/' + chat, turn);
    return turn;
  }

  /** Runs before the sender is checked, so it may only withdraw things. */
  private wants(event: ControlEvent): boolean {
    if (!this.allows(event.provider)) return false;
    const turn = this.turnFor(event);
    if (!turn) return false;
    turn.session = event.session;
    switch (event.name) {
      case 'PreToolUse':
        return turn.stopping;
      case 'PermissionRequest': {
        // A new request has its own status.
        turn.overtaken = undefined;
        if (turn.held) turn.held.alone = false;
        return (
          proven[event.provider].has('approve') &&
          !turn.held &&
          !turn.stopping &&
          !!readAsk(event)
        );
      }
      case 'Stop':
        if (turn.queued && !turn.stopping) {
          turn.sending = turn.queued;
          turn.queued = undefined;
          this.release(turn);
          return true;
        }
    }
    this.over(turn);
    this.#changed();
    return false;
  }
  private received(request: ControlRequest): void {
    const turn = this.find(request.provider, this.chatOf(request));
    if (!turn || !this.allows(request.provider)) return void request.answer();
    switch (request.name) {
      case 'PermissionRequest':
        return this.hold(turn, request);
      case 'PreToolUse':
        return void this.refuse(turn, request);
      case 'Stop':
        return void this.sendQueued(turn, request);
      default:
        return void request.answer();
    }
  }
  private hold(turn: Turn, request: ControlRequest): void {
    const ask = readAsk(request);
    if (turn.held) turn.held.alone = false;
    if (!ask || turn.held || turn.stopping) return void request.answer();
    const held: Held = { id: randomUUID(), ask, request, alone: true };
    turn.held = held;
    request.ended.addEventListener('abort', () => {
      if (turn.held !== held) return;
      turn.held = undefined;
      turn.quietUntil = this.now() + QUIET_MS;
      this.#changed();
    });
    this.#changed();
  }
  private async refuse(turn: Turn, request: ControlRequest): Promise<void> {
    const { id } = turn;
    if (!turn.stopping) return void request.answer();
    const result = await this.send(request, refuseTool(request.provider));
    if (result === 'printed' && request.provider === 'claude' && turn.id === id)
      this.end(turn, request);
  }
  private async sendQueued(turn: Turn, request: ControlRequest): Promise<void> {
    const { sending: reason, id } = turn;
    turn.sending = undefined;
    if (!reason) return void request.answer();
    // The status hook of this event says Done, but the turn goes on.
    turn.overtaken = { states: ['done'], until: this.now() + STORED_MS };
    this.#changed();
    const result = await this.send(request, { decision: 'block', reason });
    if (result !== 'printed' && turn.id === id) turn.overtaken = undefined;
    this.#changed();
  }
  /** Claude stops without an event, so the stored status would stay Working. */
  private end(turn: Turn, { provider, session }: ControlRequest): void {
    turn.ended = true;
    turn.queued = undefined;
    const { id } = turn;
    setTimeout(() => {
      if (!turn.ended || turn.id !== id || !this.allows(provider)) return;
      try {
        this.ports.settle(provider, session);
      } catch {
        // The key says Ready until a restart. The next prompt corrects it.
      }
    }, SETTLE_MS).unref();
    this.#changed();
  }
  /** One answer, never repeated. */
  private async send(request: ControlRequest, output: object) {
    try {
      return await request.answer(output);
    } catch {
      return request.answer();
    }
  }

  /** Notes whether the chat's app can have loaded its control hooks. Claude
   * loads new hooks while it is open. */
  private date(
    provider: WindowProvider,
    { chat, appStartedAt }: DesktopReport,
  ): void {
    if (provider !== 'codex' || !chat) return;
    let since: number | undefined;
    try {
      since = this.ports.since(provider);
    } catch {
      // The status is still good. Only the reason is less exact.
    }
    if (since && appStartedAt && appStartedAt < since) this.#outdated.add(chat);
    else this.#outdated.delete(chat);
  }
  /** What a stored status means after the answers given here. */
  current(provider: WindowProvider, report: DesktopReport): DesktopReport {
    const turn = this.find(provider, report.chat);
    if (!turn) {
      this.date(provider, report);
      return report;
    }
    const { state, attentionId } = report.activity;
    const asks = state === 'approval' || state === 'question';
    turn.asked = asks ? attentionId : undefined;
    if (turn.ended && (asks || state === 'working'))
      return { ...report, activity: { state: 'ready', attentionId: null } };
    const { overtaken } = turn;
    if (!attentionId || !overtaken?.states.includes(state)) return report;
    const recent = this.now() < overtaken.until;
    if (overtaken.over && !recent) return report;
    if (!overtaken.id && recent) overtaken.id = attentionId;
    return overtaken.id === attentionId
      ? { ...report, activity: { state: 'working', attentionId: null } }
      : report;
  }

  keys: ReplyPort['keys'] = (target, state, front) => {
    const provider = target.stableId as WindowProvider;
    const turn = this.find(provider, target.conversation);
    if (!this.#on.has(provider)) return [];
    if (!turn || !this.#socket)
      return state === 'working'
        ? this.unavailable(target.conversation, !!turn)
        : [];
    const { held } = turn;
    if (held)
      return front && held.request.sender.app.pid === this.#apps.get(provider)
        ? this.heldKeys(held)
        : [];
    if (state !== 'working' || turn.ended) return [];
    const keys: (ReplyKey | undefined)[] = Array(5).fill(undefined);
    const key = turn.id + (turn.queued ? '/queued' : '');
    if (!turn.stopping && this.now() >= turn.quietUntil)
      keys[1] =
        turn.queued || this.ports.message()
          ? {
              action: 'queue',
              key,
              icon: 'queue',
              lines: turn.queued ? ['Queue', 'On'] : ['Queue'],
              tone: turn.queued ? 'go' : 'plain',
            }
          : { key, icon: 'queue', lines: ['Queue', 'No message'] };
    keys[4] = turn.stopping
      ? { key, icon: 'interrupt', lines: ['Stopping'] }
      : {
          action: 'stopNextStep',
          key,
          icon: 'interrupt',
          lines: ['Stop', 'next step'],
          tone: 'stop',
        };
    return keys.map((shown) =>
      shown?.action && !proven[provider].has(shown.action) ? undefined : shown,
    );
  };
  /** Dimmed keys that say why a working chat cannot be stopped from here. */
  private unavailable(
    chat: string | undefined,
    heard: boolean,
  ): (ReplyKey | undefined)[] {
    const reason = !this.#socket
      ? this.#failed && 'closed'
      : !heard && chat && (this.#outdated.has(chat) ? 'restart' : 'silent');
    if (!reason) return [];
    const say = (icon: string, name: string) => ({
      key: reason,
      icon,
      lines: [name, REASONS[reason]],
    });
    return [
      undefined,
      say('queue', 'Queue'),
      undefined,
      undefined,
      say('interrupt', 'Stop'),
    ];
  }
  private heldKeys({ id: key, ask }: Held): (ReplyKey | undefined)[] {
    if (ask.kind === 'question')
      return ask.labels.map((_, index) => ({
        action: optionActions[index],
        key,
        icon: 'blank',
        lines: ['Option', String(index + 1)],
        tone: 'plain',
      }));
    return [
      {
        action: 'approve',
        key,
        icon: 'permissions',
        lines: ['Approve'],
        tone: 'go',
      },
      { action: 'deny', key, icon: 'escape', lines: ['Deny'], tone: 'stop' },
      undefined,
      undefined,
      {
        action: 'denyAndStop',
        key,
        icon: 'interrupt',
        lines: ['Deny and', 'stop'],
        tone: 'stop',
      },
    ];
  }

  press: ReplyPort['press'] = async (target, action, key, beforeWrite) => {
    const provider = target.stableId as WindowProvider;
    const turn = this.find(provider, target.conversation);
    if (!turn || !this.allows(provider) || !proven[provider].has(action))
      throw Error('Control unavailable');
    if (action === 'queue' || action === 'stopNextStep') {
      if (
        turn.held ||
        turn.stopping ||
        turn.ended ||
        key !== turn.id + (turn.queued ? '/queued' : '')
      )
        throw Error('Turn changed');
      const message = this.ports.message();
      if (action === 'queue' && !turn.queued && !message)
        throw Error('No message');
      beforeWrite();
      if (action === 'queue') turn.queued = turn.queued ? undefined : message;
      else {
        turn.stopping = true;
        turn.queued = undefined;
      }
      this.#changed();
      return undefined;
    }
    const { held } = turn;
    const output = held && answerTo(held.ask, action);
    if (!output || held.id !== key || held.request.ended.aborted)
      throw Error('Request changed');
    beforeWrite();
    turn.held = undefined;
    turn.quietUntil = this.now() + QUIET_MS;
    const { id } = turn;
    const { asked } = turn;
    const result = await this.send(held.request, output);
    if (result === 'printed' && turn.id === id) {
      if (action === 'denyAndStop') this.end(turn, held.request);
      else if (held.alone)
        turn.overtaken = {
          states: ['approval', 'question'],
          id: asked,
          until: this.now() + STORED_MS,
        };
    }
    this.#changed();
    if (result === 'unknown') return 'Check the app';
    return result === 'printed' ? undefined : 'Request gone';
  };
}
