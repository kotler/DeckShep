import { createHash } from 'node:crypto';
import type { AgentProvider, InputAction } from '../domain/backend';
import { BLOCKER_TEXT, type ControlBlocker } from '../domain/blockers';
import { verifiedAction } from '../domain/capabilities';
import { rexRow, type RexAction } from '../domain/chat-replies';
import { modeOf } from '../domain/layout';
import { sameNavigationTarget } from '../domain/navigation';
import type { AgentSnapshot, PressContext } from '../domain/types';
import { snapshot } from '../guards/context';
import { together } from './mac-rex-reads';
import { observeSettings, performRexKeyboard } from './rex-keyboard-settings';
import {
  refreshRexClaudeMetadata,
  rexDisplayAgent,
} from './rex-provider-metadata';
import type { Bridge } from './session';
import type { ReplyKey } from './window-controller';

export interface ControlDependencies {
  providers: AgentProvider[];
  metadataFactory(bridge: Bridge): {
    refresh(agents: AgentSnapshot[], force: boolean): Promise<AgentSnapshot[]>;
  };
  /** The live trial page names the check that refused a press. */
  refused?(error: unknown): void;
}

const headings = { queue: 'Queue', interrupt: 'Interrupt' };

export function blockedKeys(reason: ControlBlocker) {
  return rexRow.map(
    (action) =>
      action && {
        key: reason,
        icon: action,
        lines: [headings[action], BLOCKER_TEXT[reason].caption],
      },
  );
}

// Rex can refresh a working Claude report mid-turn. The busy registration
// in rexSettings.process changes when the next turn starts.
function proof(a: AgentSnapshot, raw: AgentSnapshot) {
  const fields = snapshot(a)!;
  const claude = raw.app === 'claude-code';
  if (claude) {
    delete fields.statusAt;
    delete fields.activityStatusAt;
  }
  return createHash('sha256')
    .update(
      JSON.stringify([
        fields,
        raw.state,
        claude ? null : raw.statusAt,
        raw.kind,
      ]),
    )
    .digest('base64url');
}

export function permitsRexWrite(
  press: PressContext,
  input: InputAction,
  writes: number,
) {
  if (writes !== 0 || input.kind !== 'keys') return false;
  const matches = (...keys: string[]) =>
    keys.length === input.keys.length &&
    keys.every((key, i) => key === input.keys[i]);
  if (press.action === 'interrupt') return matches('escape');
  if (press.action !== 'queue') return false;
  return press.target?.app === 'claude-code'
    ? matches('ctrl+x', 'enter')
    : press.target?.app === 'codex' && matches('tab');
}

function sameStatus(raw: AgentSnapshot, other?: AgentSnapshot) {
  return (
    sameNavigationTarget(raw, other) &&
    raw.window === other?.window &&
    raw.cwd === other?.cwd &&
    raw.state === other?.state &&
    !!raw.statusAt &&
    !!other.statusAt &&
    (raw.app === 'claude-code' || raw.statusAt === other.statusAt) &&
    raw.kind === other.kind
  );
}

export class MacRexControls {
  readonly #reader;
  #focus?: AgentSnapshot;
  #shown?: AgentSnapshot;
  #pending = false;
  readonly #passive = new Set<Promise<unknown>>();
  constructor(
    private readonly bridge: Bridge,
    private readonly deps: ControlDependencies,
    private readonly changed: () => void,
  ) {
    this.#reader = deps.metadataFactory(bridge);
  }

  clear() {
    this.#pending = false;
    this.#focus = this.#shown = undefined;
  }

  async #read(raw: AgentSnapshot, force: boolean) {
    if (raw.state !== 'working' || !raw.statusAt)
      throw Error('Rex status changed');
    // Both readers enrich this private copy. Navigation keeps its raw status.
    const agent = { ...raw };
    const source = {
      claude: this.bridge.claude,
      agents: [agent],
      navigationAgents: [raw],
    };
    const focus = this.#focus;
    const current = () => this.#focus === focus;
    const metadata = async () => {
      await refreshRexClaudeMetadata(source, current);
      this.bridge.checkSource?.();
      if (!current()) throw Error('Rex changed');
      await this.#reader.refresh(source.agents, force);
    };
    // Working settings read only the native process or busy registration.
    const [, settings] = force
      ? await together(metadata(), observeSettings(this.bridge, raw))
      : [await metadata()];
    this.bridge.checkSource?.();
    if (!current()) throw Error('Rex changed');
    if (rexDisplayAgent(agent).state !== 'working' || agent.backgroundOnly)
      return;
    agent.rexSettings = settings ?? (await observeSettings(this.bridge, raw));
    this.bridge.checkSource?.();
    return agent;
  }

  /** Passive observations must never hold up navigation or outlive a press. */
  async observe(raw: AgentSnapshot, fresh = false) {
    if (!sameStatus(raw, this.#focus)) this.clear();
    if (!fresh && this.#pending) return;
    this.#pending = true;
    const focus = { ...raw };
    this.#focus = focus;
    try {
      // A passive read can still be updating the same metadata cache.
      if (fresh && this.#passive.size) {
        await Promise.allSettled(this.#passive);
        this.bridge.checkSource?.();
        if (this.#focus !== focus) throw Error('Rex changed');
      }
      const reading = this.#read(focus, fresh);
      if (!fresh) this.#passive.add(reading);
      const agent = await reading.finally(() => this.#passive.delete(reading));
      if (this.#focus !== focus) throw Error('Rex changed');
      this.#shown = agent;
      this.changed();
    } catch {
      if (fresh) throw Error('Rex unavailable');
    } finally {
      if (this.#focus === focus) this.#pending = false;
    }
  }

  keys(): (ReplyKey<RexAction> | undefined)[] {
    const a = this.#shown,
      backend = this.bridge.delivery?.backend;
    if (!this.#focus || !a?.statusAt || !backend) return [];
    if (
      a.app === 'claude-code' &&
      a.chatId &&
      (!a.nativeVerified || !a.claudeControlsEnabled)
    )
      return [];
    if (a.rexSettings?.why) return blockedKeys(a.rexSettings.why);
    if (
      !a.rexSettings?.process ||
      modeOf(a) !== 'working' ||
      (a.chatId && !a.runId) ||
      (a.app === 'codex'
        ? !this.bridge.config.controlVerified.codex
        : !this.bridge.config.claude?.enabled)
    )
      return [];
    const key = proof(a, this.#focus);
    const { capabilities, verifiedControls } = backend;
    return rexRow.map((action) => {
      if (!action || !verifiedAction(action, capabilities, verifiedControls))
        return;
      if (action === 'queue' && (!a.chatId || a.composerSupported === false))
        return;
      return {
        action,
        key,
        icon: action,
        lines:
          action === 'queue'
            ? [headings.queue, 'Typed in Rex']
            : [headings.interrupt],
        tone: action === 'interrupt' ? 'stop' : 'plain',
      };
    });
  }

  target(action: RexAction, key: string) {
    if (!this.keys().some((k) => k?.key === key && k.action === action))
      throw Error('Rex control changed');
    return structuredClone(this.#shown!);
  }

  async verify(context: PressContext) {
    const raw = this.#focus;
    if (!raw) throw Error('Rex changed');
    const live: AgentSnapshot | null = await this.bridge.agent(
      { session: raw.session, block: raw.block, window: raw.window },
      true,
    );
    if (!live || !sameStatus(raw, live)) throw Error('Rex status changed');
    const agent = await this.#read(live, true);
    if (
      !agent?.statusAt ||
      !agent.rexSettings?.process ||
      this.#focus !== raw ||
      proof(agent, live) !== context.verificationKey
    )
      throw Error('Rex agent changed');
  }

  async dispatch(press: PressContext, observed: AgentSnapshot) {
    const { bridge } = this;
    if (press.action === 'interrupt' && !press.target?.chatId)
      return performRexKeyboard(
        bridge,
        press,
        observed.app === 'claude-code' ? observed : undefined,
      );
    const provider = this.deps.providers.find((p) =>
      p.matches(press.target ?? {}),
    );
    const backend = bridge.delivery?.backend;
    if (!provider || !backend) throw Error('Rex unavailable');
    return bridge.withContext(
      press,
      () =>
        provider.perform(press.action, {
          press,
          backend,
          operations: {
            execute: async (action) => {
              if (action !== press.action) throw Error('Rex control changed');
              if (action === 'queue') return bridge.submitRunning('queue');
              if (action === 'interrupt') return bridge.interrupt();
              throw Error('Unsupported Rex control');
            },
          },
        }),
      observed,
    );
  }
}
