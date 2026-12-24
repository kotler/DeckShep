import { createHash } from 'node:crypto';
import path from 'node:path';
import { clean } from '../domain/labels';
import { navigationSnapshot, sameNavigationTarget } from '../domain/navigation';
import type { AgentSnapshot, Config, PressContext } from '../domain/types';
import {
  selectionId,
  type WindowActivity,
  type WindowAgent,
  type WindowObservation,
  type WindowRef,
} from '../domain/window-roster';
import { GuardPipeline, type GuardContext } from '../guards/pipeline';
import { attachBridge } from './bridge-runtime';
import type { MacPanelPreferences } from './mac-inspector';
import type { TerminalSource } from './mac-window-port';
import type { Bridge } from './session';

const digest = (...fields: unknown[]) =>
  createHash('sha256').update(JSON.stringify(fields)).digest('base64url');
const paneId = (a: { session?: string; block?: string }) =>
  'rex/' + digest(a.session, a.block);

function activity(a: AgentSnapshot): WindowActivity {
  const attentionId = a.statusAt ?? null;
  switch (a.state) {
    case 'blocked':
      return {
        state: a.kind === 'permission' ? 'approval' : 'question',
        attentionId,
      };
    case 'done':
    case 'error':
      return { state: a.state, attentionId };
    case 'idle':
    case 'working':
    case 'unknown':
      return {
        state: a.state === 'idle' ? 'ready' : a.state,
        attentionId: null,
      };
  }
}

/** One bridge per visible Mac source. The Rex profile never supplies its state. */
export class MacRex implements TerminalSource {
  readonly terminal = 'rex';
  epoch = 0;
  #bridge?: Bridge;
  #panes = new Map<string, AgentSnapshot>();
  #press?: {
    context: PressContext;
    check(): void;
    consume(): void;
    writes: number;
  };
  get busy() {
    return !!this.#press;
  }
  constructor(
    private readonly base: Config,
    private readonly create: (config: Config) => Bridge,
    private readonly preferences: () => MacPanelPreferences,
    private readonly now: () => number,
    private readonly front?: () => Promise<boolean>,
  ) {}

  retire() {
    this.epoch++;
    if (this.#bridge) this.#bridge.config.allowClipboardFocus = false;
    this.#bridge = undefined;
    this.#press = undefined;
    this.#panes.clear();
  }

  configure() {
    const { macShowRexAgents, macRexVisiblePane } = this.preferences();
    if (
      this.#bridge &&
      (!macShowRexAgents ||
        this.#bridge.config.allowClipboardFocus !== macRexVisiblePane)
    )
      this.retire();
    return macShowRexAgents;
  }

  #connect() {
    const config: Config = {
      ...this.base,
      backend: 'rex',
      bringToFront: true,
      allowClipboardFocus: this.preferences().macRexVisiblePane,
      claude: { ...this.base.claude, enabled: false },
      daemonControls: { enabled: false, permissionsEnabled: false },
    };
    const bridge = this.create(config);
    const generation = this.epoch + 1;
    const current = () => {
      if (
        !this.configure() ||
        bridge !== this.#bridge ||
        bridge.generation !== generation
      )
        throw Error('Rex changed');
    };
    bridge.checkSource = current;
    const guards = new GuardPipeline(() => {
      current();
      const press = this.#press;
      if (!press) throw Error('No Rex press');
      press.check();
      return {
        ...press.context,
        visible: true,
        generation: bridge.generation,
        backendKey: bridge.backendKey,
      };
    }, this.now);
    attachBridge(
      bridge,
      config,
      generation,
      guards,
      () => this.#press?.context ?? null,
      (target, input) => {
        current();
        if (!input) return;
        const press = this.#press;
        if (
          !press ||
          !sameNavigationTarget(target, press.context.target) ||
          press.writes >= 3 ||
          input.kind !== (press.writes ? 'focus' : 'selectWindow')
        )
          throw Error('Rex target changed');
        // One Mac permit covers the request. Each command has already consumed
        // its own Rex permit and rechecked the live Mac key via the pipeline.
        if (!press.writes) press.consume();
        press.writes++;
      },
    );
    this.#bridge = bridge;
    return bridge;
  }

  async snapshot(
    press?: GuardContext,
    target?: WindowRef,
  ): Promise<WindowObservation> {
    if (!this.configure() || this.busy) throw Error('Rex unavailable');
    const bridge = this.#bridge ?? this.#connect();
    // A tile and its postflight have no cross-pane ranking to rebuild.
    const tile =
      target && (!press || press.action === 'tile')
        ? selectionId(target)
        : undefined;
    let discovered: AgentSnapshot[];
    if (tile) {
      const old = this.#panes.get(tile);
      if (!old) throw Error('Rex pane changed');
      const client = await bridge.client();
      if (client.client_id !== bridge.lastClient.client_id)
        throw Error('Rex client changed');
      const fresh = await bridge.navigationPane(old);
      discovered = Array.from(this.#panes, ([id, a]) =>
        id === tile ? fresh : a,
      );
      bridge.agents = discovered;
    } else discovered = await bridge.discover({ allowMissingForeground: true });
    bridge.checkSource?.();
    const client: unknown = bridge.lastClient?.client_id;
    if (typeof client !== 'string' || !client) throw Error('Rex unavailable');
    const shown: AgentSnapshot | undefined = bridge.config.allowClipboardFocus
      ? await bridge.displayedAgent(!!tile).catch(() => undefined)
      : undefined;
    bridge.checkSource?.();
    let active: string | null = null;
    if (shown && (await this.front?.().catch(() => false))) {
      bridge.checkSource?.();
      const confirmed: AgentSnapshot | undefined = await bridge
        .displayedAgent('confirm')
        .catch(() => undefined);
      bridge.checkSource?.();
      if (sameNavigationTarget(shown, confirmed)) active = paneId(shown);
    }
    const panes = new Map<string, AgentSnapshot>();
    const agents = discovered.map((raw): WindowAgent => {
      const a = navigationSnapshot(raw);
      const id = paneId(a);
      if (
        panes.has(id) ||
        !a.session ||
        !a.block ||
        !a.window ||
        !a.name ||
        !Number.isSafeInteger(a.pid) ||
        a.pid <= 0 ||
        (a.app !== 'codex' && a.app !== 'claude-code')
      )
        throw Error('Invalid Rex pane');
      panes.set(id, a);
      return {
        ...activity(a),
        provider: a.app === 'codex' ? 'codex' : 'claude',
        terminal: this.terminal,
        surface: 'chat',
        members: [id],
        id,
        project: a.chatName!,
        folder: clean(path.basename(a.cwd || '')).slice(0, 64),
        binding: digest(a.pid, a.app, a.name),
        pressStamp: digest(
          this.epoch,
          client,
          a.window,
          a.chatName,
          shown && paneId(shown),
        ),
      };
    });
    this.#panes = panes;
    const ids = new Set(panes.keys());
    return {
      instance: 'mac',
      groupByApp: false,
      agents,
      windows: ids,
      focusable: ids,
      live: ids,
      active,
      // A listed pane without a process report has not closed. Its key stays
      // unavailable, and the native focus still needs complete proof.
      uncertain: new Set(bridge.unreported.map(paneId)),
      cached: tile ? new Set([...ids].filter((id) => id !== tile)) : undefined,
      unmatched: 0,
    };
  }

  async focus(
    target: WindowRef,
    beforeWrite: () => void,
    press: GuardContext,
    check: () => void,
  ) {
    const bridge = this.#bridge;
    const pane = this.#panes.get(selectionId(target));
    if (!bridge || !pane || this.busy || target.instance !== 'mac')
      throw Error('Rex changed');
    const context: PressContext = {
      ...press,
      scope: 'rex',
      target: pane,
      generation: bridge.generation,
      backendKey: bridge.backendKey,
    };
    const request = { context, check, consume: beforeWrite, writes: 0 };
    this.#press = request;
    try {
      check();
      await bridge.focus(pane, bridge.lastClient.client_id);
      bridge.checkSource?.();
      check();
      if (request.writes !== 3) throw Error('Focus unknown');
      return 'requested' as const;
    } finally {
      if (this.#press === request) this.#press = undefined;
    }
  }
}
