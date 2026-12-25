import { createHash } from 'node:crypto';
import type { InputAction } from '../domain/backend';
import { verifiedAction } from '../domain/capabilities';
import { isRexAnswer, type RexAnswer } from '../domain/chat-replies';
import { sameNavigationTarget } from '../domain/navigation';
import type { AgentSnapshot, PressContext, ProviderId } from '../domain/types';
import { claudeRequest } from '../agents/claude/request-screen';
import { codexRequest } from '../agents/codex/request-screen';
import type { ScreenRequest } from '../agents/shared/request-screen';
import { together } from './mac-rex-reads';
import { processKey } from './rex-keyboard-settings';
import type { Bridge } from './session';
import type { ReplyKey } from './window-controller';

/** The answers that a live trial in Rex has shown to work (ADR 0003 and 0012). */
export type ProvenAnswers = Readonly<
  Record<ProviderId, ReadonlySet<RexAnswer>>
>;
/** See docs/validation/2026-12-25-rex-answer-keys-trial.md. While a provider has
 * none, DeckShep does not read its requests in Rex. */
export const provenAnswers: ProvenAnswers = {
  codex: new Set(['approve', 'denyAndStop']),
  'claude-code': new Set(),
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
  question: ['option1', 'option2', 'option3', 'option4', undefined],
} as const;

interface Shown {
  agent: AgentSnapshot;
  request: ScreenRequest;
  /** Names this one request, in this one process. */
  key: string;
}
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

/** Row three while a Rex agent waits: one key, sent to the one request that is
 * on screen. */
export class MacRexAnswers {
  #focus?: AgentSnapshot;
  #shown?: Shown;
  #pending = false;
  #quiet = 0;
  constructor(
    private readonly bridge: Bridge,
    private readonly proven: ProvenAnswers,
    private readonly changed: () => void,
    private readonly now: () => number,
  ) {}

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
    this.#pending = false;
    this.#focus = this.#shown = undefined;
  }
  answered() {
    this.#quiet = this.now() + QUIET_MS;
    this.clear();
  }

  async #screen(raw: AgentSnapshot): Promise<ScreenRequest | undefined> {
    // The screen says what is asked. Rex may call Claude's question a permission.
    const screen = await this.bridge.readKeyboardText(raw);
    return raw.app === 'codex' ? codexRequest(screen) : claudeRequest(screen);
  }
  async #process(raw: AgentSnapshot): Promise<string> {
    return raw.app === 'codex'
      ? processKey(await this.bridge.inspectKeyboardProcess(raw.pid), raw.pid)
      : this.bridge.inspectClaudeKeyboard(raw, undefined, undefined, 'request');
  }
  #key(raw: AgentSnapshot, process: string, { kind, text }: ScreenRequest) {
    return createHash('sha256')
      .update(
        JSON.stringify([
          [raw.session, raw.window, raw.block, raw.pid, raw.name, raw.cwd],
          raw.app === 'codex' ? raw.statusAt : null,
          process,
          kind,
          text,
        ]),
      )
      .digest('base64url');
  }
  async #read(raw: AgentSnapshot): Promise<Shown | undefined> {
    const [process, request] = await together(
      this.#process(raw),
      this.#screen(raw),
    );
    this.bridge.checkSource?.();
    return (
      request && {
        agent: { ...raw },
        request,
        key: this.#key(raw, process, request),
      }
    );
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
  }

  keys(): (ReplyKey<RexAnswer> | undefined)[] {
    const shown = this.#shown,
      backend = this.bridge.delivery?.backend;
    if (!shown || !backend || this.quiet) return [];
    const { agent, request, key } = shown;
    if (
      !verifiedAction('answer', backend.capabilities, backend.verifiedControls)
    )
      return [];
    return rows[request.kind].map((action) =>
      action && request.keys[action] && this.proven[provider(agent)].has(action)
        ? { action, key, ...faces[action] }
        : undefined,
    );
  }
  target(action: string, key: string): AgentSnapshot {
    if (!this.keys().some((k) => k?.key === key && k.action === action))
      throw Error('Rex request changed');
    return structuredClone(this.#shown!.agent);
  }
  /** The one key for this answer, as the request on screen names it. */
  permits({ action }: PressContext, input: InputAction, writes: number) {
    return (
      writes === 0 &&
      input.kind === 'keys' &&
      input.keys.length === 1 &&
      isRexAnswer(action) &&
      input.keys[0] === this.#shown?.request.keys[action]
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

  async dispatch(press: PressContext) {
    const { bridge } = this;
    // Checks the client, the pane, the process and this request.
    const agent: AgentSnapshot = await bridge.focused(true, true);
    const { action } = press;
    const shown = this.#shown;
    const key = shown && isRexAnswer(action) && shown.request.keys[action];
    if (!key || shown.key !== press.verificationKey)
      throw Error('Rex request changed');
    // An answer in Rex during those checks cancels the press.
    const last = await this.#screen(agent);
    if (last?.text !== shown.request.text || last.keys[action] !== key)
      throw Error('Rex request changed');
    await bridge.run(
      ['send-key', '-s', agent.session, '-b', agent.block, key],
      undefined,
      agent,
    );
  }
}
