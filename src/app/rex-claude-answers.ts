import { isRexAnswer, type RexAnswer } from '../domain/chat-replies';
import { sameNavigationTarget } from '../domain/navigation';
import type {
  AgentSnapshot,
  Config,
  PressContext,
  TargetRef,
} from '../domain/types';
import { sessionFocus } from '../terminals/rex/display-focus';
import type { ClaudeRequests } from './claude-requests';
import { MacRexAnswers, provenAnswers } from './mac-rex-answers';
import type { Bridge } from './session';
import type { ReplyKey } from './window-controller';

/** Codex keeps its own keys in the Rex profile. */
const proven = { ...provenAnswers, codex: new Set<RexAnswer>() };
const asks = (a: AgentSnapshot | undefined) =>
  a?.app === 'claude-code' &&
  a.state === 'blocked' &&
  (a.kind === 'permission' || a.kind === 'question');

/**
 * Row three of the Rex profile while Claude waits: the answer keys of the Mac
 * profile, through Claude's own hook (ADR 0012). DeckShep types nothing for them
 * and never reads Claude's menus, whose wording changes with its updates.
 */
export class RexClaudeAnswers {
  #bridge?: Bridge;
  #answers?: MacRexAnswers;
  constructor(
    private readonly changed: () => void,
    private readonly now: () => number,
    private readonly requests?: ClaudeRequests,
  ) {}

  /** Follows this profile's consent, also while none of its keys is visible. */
  allow({ allowClipboardFocus, claude }: Config): void {
    this.requests?.allow(allowClipboardFocus === true && !!claude?.enabled);
  }
  /** Whether Claude's hook brings its requests here. */
  get on(): boolean {
    return !!this.requests?.enabled;
  }
  /** Row three is blank for a moment after an answer, whatever comes next. */
  get quiet(): boolean {
    return !!this.#answers?.quiet;
  }

  #pane(bridge: Bridge, target?: TargetRef | null): AgentSnapshot | undefined {
    return (bridge.navigationAgents ?? bridge.agents)?.find(
      (a: AgentSnapshot) => sameNavigationTarget(target, a),
    );
  }
  /** Part of every reading of Rex. */
  look(bridge: Bridge): void {
    if (bridge !== this.#bridge) {
      this.#bridge = bridge;
      this.#answers = new MacRexAnswers(
        bridge,
        proven,
        this.changed,
        this.now,
        this.requests,
      );
    }
    this.requests?.follow(
      (bridge.navigationAgents ?? [])
        .filter(({ app }) => app === 'claude-code')
        .map(({ pid }) => pid),
    );
    const pane = this.#pane(bridge, bridge.lastTarget);
    if (pane && this.#answers?.handles(pane)) void this.#answers.observe(pane);
    else this.clear();
  }
  clear(): void {
    this.#answers?.clear();
  }

  /** Whether the selected Claude waits for an answer. Rex reports it, and its
   * metadata hooks only fill in for a Rex that does not. */
  waits(bridge: Bridge, selected?: AgentSnapshot): boolean {
    if (
      selected?.state === 'blocked' &&
      ['auth', 'form'].includes(selected.kind ?? '')
    )
      return false;
    const pane = this.#pane(bridge, selected);
    return asks(pane && pane.state !== 'unknown' ? pane : selected);
  }
  #keys(bridge: Bridge, selected?: AgentSnapshot) {
    return bridge === this.#bridge && this.waits(bridge, selected)
      ? (this.#answers?.keys() ?? [])
      : [];
  }
  /** Row three's actions, or nothing while Claude does not wait. */
  row(bridge: Bridge, selected?: AgentSnapshot): string[] | undefined {
    if (this.quiet) return ['none', 'none', 'none', 'none', 'none'];
    if (!this.waits(bridge, selected)) return undefined;
    const keys = this.#keys(bridge, selected);
    return keys.length
      ? keys.map((key) => key?.action ?? 'none')
      : ['status', 'none', 'none', 'none', 'none'];
  }
  key(
    action: string,
    bridge: Bridge,
    selected?: AgentSnapshot,
  ): ReplyKey<RexAnswer> | undefined {
    return isRexAnswer(action)
      ? this.#keys(bridge, selected).find((key) => key?.action === action)
      : undefined;
  }
  /** Changes with the request, so keys that appear are armed anew and a press
   * cannot reach the next request. */
  stamp(bridge: Bridge, selected?: AgentSnapshot): string {
    if (this.quiet) return '|answered';
    const key = this.#keys(bridge, selected).find(Boolean)?.key;
    return key ? '|' + key : '';
  }

  /** Answers the one request that its key showed, once. */
  async press(bridge: Bridge, press: PressContext): Promise<void> {
    const answers = this.#answers;
    const { action, verificationKey: key } = press;
    if (bridge !== this.#bridge || !answers || !isRexAnswer(action) || !key)
      throw Error('Request changed; press again');
    let sent = false;
    let verified = false;
    try {
      const pane = answers.target(action, key);
      const { session } = pane;
      const client: string = bridge.lastClient.client_id;
      bridge.verifyFocus = async (id, focused) => {
        if (
          id !== client ||
          !sameNavigationTarget(pane, focused) ||
          focused.window !== pane.window ||
          focused.cwd !== pane.cwd ||
          focused.state !== pane.state ||
          focused.kind !== pane.kind
        )
          throw Error('Rex pane changed');
        // Claude's own record, its process, the hook and the size of the pane.
        await answers.verify(press);
        const [fresh, view] = await Promise.all([
          bridge.client(),
          bridge.run(['session', 'inspect', session, '--json']),
        ]);
        const shown = sessionFocus(session, view);
        if (
          fresh.client_id !== client ||
          shown.window !== pane.window ||
          shown.block !== pane.block
        )
          throw Error('Rex pane changed');
        verified = true;
      };
      await answers.observe(pane, true);
      answers.target(action, key);
      const said = await answers.dispatch(press, pane, (send) =>
        bridge.deliverMutation(pane, action, (beforeIO) => {
          // Consent can end while the pane is checked.
          if (!verified || sent || !this.on) throw Error('Rex target changed');
          beforeIO();
          sent = true;
          return send();
        }),
      );
      if (said) throw Error(said);
    } catch (error) {
      // Claude may have the answer, so nothing may suggest another press.
      if (sent) throw Error('Check Rex');
      const { message } = error as Error;
      throw message.startsWith('Rex ')
        ? Error('Request changed; press again')
        : error;
    } finally {
      bridge.verifyFocus = undefined;
      if (sent) answers.answered();
    }
  }
}
