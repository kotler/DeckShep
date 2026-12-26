import { createHash } from 'node:crypto';
import type { InputAction } from '../domain/backend';
import { verifiedAction } from '../domain/capabilities';
import { isRexAnswer, type RexAnswer } from '../domain/chat-replies';
import { sameNavigationTarget } from '../domain/navigation';
import type { AgentSnapshot, PressContext, ProviderId } from '../domain/types';
import {
  claudeAnswer,
  claudeAskFits,
  claudeOptions,
} from '../agents/claude/permission-request';
import { codexRequest } from '../agents/codex/request-screen';
import type { ScreenRequest } from '../agents/shared/request-screen';
import { validate } from '../schemas';
import type { ClaudeRequest, ClaudeRequests } from './claude-requests';
import { together } from './mac-rex-reads';
import { processKey } from './rex-keyboard-settings';
import type { Bridge } from './session';
import type { ReplyKey } from './window-controller';

/** The answers that a live trial in Rex has shown to work (ADR 0003 and 0012). */
export type ProvenAnswers = Readonly<
  Record<ProviderId, ReadonlySet<RexAnswer>>
>;
/** Codex: docs/validation/2026-12-25-rex-answer-keys-trial.md. Claude's hook:
 * docs/validation/2026-12-26-rex-claude-hook-trial.md. While a provider has no
 * answers, DeckShep neither reads nor holds its requests in Rex. */
export const provenAnswers: ProvenAnswers = {
  codex: new Set(['approve', 'denyAndStop']),
  'claude-code': new Set(['approve', 'deny', 'denyAndStop', ...claudeOptions]),
};
/** A second press meant for Deny must not become Queue or Interrupt, and Rex
 * needs a moment to show that the request is gone. */
const QUIET_MS = 1500;

const faces: Record<
  RexAnswer,
  Pick<ReplyKey<RexAnswer>, 'icon' | 'lines' | 'tone'>
> = {
  approve: { icon: 'permissions', lines: ['Approve'], tone: 'go' },
  deny: { icon: 'escape', lines: ['Deny'], tone: 'stop' },
  denyAndStop: { icon: 'interrupt', lines: ['Deny and', 'stop'], tone: 'stop' },
  option1: { icon: 'blank', lines: ['Option', '1'], tone: 'plain' },
  option2: { icon: 'blank', lines: ['Option', '2'], tone: 'plain' },
  option3: { icon: 'blank', lines: ['Option', '3'], tone: 'plain' },
  option4: { icon: 'blank', lines: ['Option', '4'], tone: 'plain' },
};
const rows = {
  approval: ['approve', 'deny', undefined, undefined, 'denyAndStop'],
  question: [...claudeOptions, undefined],
} as const;

interface Shown {
  agent: AgentSnapshot;
  kind: keyof typeof rows;
  /** Names this one request, in this one process. */
  key: string;
  /** Codex: what the screen shows, and the terminal key for each answer. */
  screen?: ScreenRequest;
  /** Claude: the request that its permission hook waits with. */
  hook?: ClaudeRequest;
}
/** Whether this request can take the answer. */
const takes = ({ screen, hook }: Shown, action: RexAnswer) =>
  screen
    ? !!screen.keys[action]
    : !!hook && !hook.ended.aborted && !!claudeAnswer(hook.ask, action);
const provider = (a: AgentSnapshot) => a.app as ProviderId;

/** Rex can report a waiting Claude again without a new request. */
const sameRequest = (raw: AgentSnapshot, other?: AgentSnapshot) =>
  sameNavigationTarget(raw, other) &&
  raw.window === other?.window &&
  raw.cwd === other?.cwd &&
  raw.state === other?.state &&
  raw.kind === other?.kind &&
  !!other?.statusAt &&
  (raw.app === 'claude-code' || raw.statusAt === other.statusAt);

/** Row three while a Rex agent waits: one answer to the one request that is on
 * screen. Codex gets one key in its terminal, and Claude's hook brings it one. */
export class MacRexAnswers {
  #focus?: AgentSnapshot;
  #shown?: Shown;
  #pending = false;
  #quiet = 0;
  #again = false;
  constructor(
    private readonly bridge: Bridge,
    private readonly proven: ProvenAnswers,
    private readonly changed: () => void,
    private readonly now: () => number,
    private readonly requests?: ClaudeRequests,
  ) {
    requests?.listen((event, pid) => this.#followed(event, pid));
  }

  /** Claude's hook can be slower than the status in Rex. Another Claude's request
   * must not disturb a press on this one. */
  #followed(event: 'came' | 'ended', pid: number) {
    if (this.#focus?.app !== 'claude-code' || this.#focus.pid !== pid) return;
    if (event === 'ended') this.changed();
    else if (this.#pending) this.#again = true;
    else void this.observe(this.#focus);
  }
  /** Without consent or a proven answer, the request is not read either. */
  handles(raw: AgentSnapshot): boolean {
    const { config } = this.bridge;
    return (
      raw.state === 'blocked' &&
      !!raw.statusAt &&
      (raw.kind === 'permission' || raw.kind === 'question') &&
      !!this.proven[provider(raw)]?.size &&
      (raw.app === 'codex'
        ? !!config.controlVerified.codex
        : !!config.claude?.enabled)
    );
  }
  /** Row three stays blank for a moment after an answer, whatever comes next. */
  get quiet(): boolean {
    return this.now() < this.#quiet;
  }
  clear() {
    this.#pending = this.#again = false;
    this.#focus = this.#shown = undefined;
  }
  answered() {
    this.#quiet = this.now() + QUIET_MS;
    this.clear();
  }

  async #screen(raw: AgentSnapshot): Promise<ScreenRequest | undefined> {
    return codexRequest(await this.bridge.readKeyboardText(raw));
  }
  #key(raw: AgentSnapshot, ...request: unknown[]) {
    return createHash('sha256')
      .update(
        JSON.stringify([
          [raw.session, raw.window, raw.block, raw.pid, raw.name, raw.cwd],
          ...request,
        ]),
      )
      .digest('base64url');
  }
  async #read(raw: AgentSnapshot): Promise<Shown | undefined> {
    return raw.app === 'codex' ? this.#codex(raw) : this.#claude(raw);
  }
  async #codex(raw: AgentSnapshot): Promise<Shown | undefined> {
    const [process, screen] = await together(
      this.bridge
        .inspectKeyboardProcess(raw.pid)
        .then((fact) => processKey(fact, raw.pid)),
      // The screen says what is asked.
      this.#screen(raw),
    );
    this.bridge.checkSource?.();
    return (
      screen && {
        agent: { ...raw },
        kind: screen.kind,
        screen,
        key: this.#key(raw, raw.statusAt, process, screen.kind, screen.text),
      }
    );
  }
  async #claude(raw: AgentSnapshot): Promise<Shown | undefined> {
    const { requests } = this;
    if (!requests?.enabled) return undefined;
    const [waiting, size] = await together(
      this.bridge.inspectClaudeWait(raw),
      this.bridge.method(raw, 'size'),
    );
    this.bridge.checkSource?.();
    const hook = requests.find(waiting);
    return hook && claudeAskFits(hook.ask, validate('rexPaneSize', size))
      ? {
          agent: { ...raw },
          kind: hook.ask.kind,
          hook,
          key: this.#key(raw, waiting, hook.id),
        }
      : undefined;
  }

  /** Passive observations never hold up a press. Its snapshot ended them. */
  async observe(raw: AgentSnapshot, fresh = false) {
    if (!sameRequest(raw, this.#focus)) this.clear();
    if (!fresh && (this.#pending || this.quiet)) return;
    this.#pending = true;
    const focus = { ...raw };
    this.#focus = focus;
    let shown: Shown | undefined;
    try {
      shown = await this.#read(focus);
    } catch {
      if (fresh) throw Error('Rex unavailable');
      try {
        this.bridge.checkSource?.();
      } catch {
        // A press or a newer reading ended this one. That says nothing about
        // the request, so the key being pressed must not go blank.
        return;
      }
    } finally {
      if (this.#focus === focus) this.#pending = false;
    }
    if (this.#focus !== focus) {
      if (fresh) throw Error('Rex changed');
      return;
    }
    this.#shown = shown;
    this.changed();
    if (!this.#again) return;
    this.#again = false;
    if (!fresh) await this.observe(focus);
  }

  keys(): (ReplyKey<RexAnswer> | undefined)[] {
    const shown = this.#shown,
      backend = this.bridge.delivery?.backend;
    if (!shown || !backend || this.quiet) return [];
    const { agent, kind, screen, key } = shown;
    // Only a key needs the terminal's own proof.
    if (
      screen &&
      !verifiedAction('answer', backend.capabilities, backend.verifiedControls)
    )
      return [];
    return rows[kind].map((action) =>
      action && takes(shown, action) && this.proven[provider(agent)].has(action)
        ? { action, key, ...faces[action] }
        : undefined,
    );
  }
  target(action: string, key: string): AgentSnapshot {
    if (!this.keys().some((k) => k?.key === key && k.action === action))
      throw Error('Rex request changed');
    return structuredClone(this.#shown!.agent);
  }
  /** The one key for this answer, as the request on screen names it. Nothing is
   * ever typed for Claude. */
  permits({ action }: PressContext, input: InputAction, writes: number) {
    return (
      writes === 0 &&
      input.kind === 'keys' &&
      input.keys.length === 1 &&
      isRexAnswer(action) &&
      input.keys[0] === this.#shown?.screen?.keys[action]
    );
  }

  async verify(context: PressContext) {
    const raw = this.#focus;
    if (!raw) throw Error('Rex changed');
    const live: AgentSnapshot | null = await this.bridge.agent(
      { session: raw.session, block: raw.block, window: raw.window },
      true,
    );
    if (!live || !sameRequest(raw, live)) throw Error('Rex request changed');
    const found = await this.#read(live);
    if (this.#focus !== raw || found?.key !== context.verificationKey)
      throw Error('Rex request changed');
  }

  /** `deliver` consumes the press just before an answer that no key carries. */
  async dispatch(
    press: PressContext,
    _agent: AgentSnapshot,
    deliver: <T>(send: () => Promise<T>) => Promise<T>,
  ): Promise<string | undefined> {
    const { bridge } = this;
    // Checks the client, the pane, the process and this request.
    const agent: AgentSnapshot = await bridge.focused(true, true);
    const { action } = press;
    const shown = this.#shown;
    if (
      !shown ||
      !isRexAnswer(action) ||
      !takes(shown, action) ||
      shown.key !== press.verificationKey
    )
      throw Error('Rex request changed');
    const { screen, hook } = shown;
    if (hook) {
      const answer = claudeAnswer(hook.ask, action)!;
      // The hook belongs to this one request. Claude ignores a late answer.
      return (await deliver(() => hook.answer(answer))) === 'printed'
        ? undefined
        : 'Check Rex';
    }
    const key = screen!.keys[action]!;
    // An answer in Rex during those checks cancels the press.
    const last = await this.#screen(agent);
    if (last?.text !== screen!.text || last.keys[action] !== key)
      throw Error('Rex request changed');
    await bridge.run(
      ['send-key', '-s', agent.session, '-b', agent.block, key],
      undefined,
      agent,
    );
  }
}
