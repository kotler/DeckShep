import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { isRexAnswer, type RexAction } from '../domain/chat-replies';
import { clean } from '../domain/labels';
import {
  navigationSnapshot,
  sameNavigationTarget,
  settledTitle,
} from '../domain/navigation';
import type { AgentSnapshot, Config, PressContext } from '../domain/types';
import {
  selectionId,
  type WindowActivity,
  type WindowAgent,
  type WindowObservation,
  type WindowRef,
} from '../domain/window-roster';
import { GuardPipeline, type GuardContext } from '../guards/pipeline';
import { sessionFocus } from '../terminals/rex/display-focus';
import { attachBridge } from './bridge-runtime';
import type { MacPanelPreferences } from './mac-inspector';
import type { TerminalSource } from './mac-window-port';
import {
  MacRexControls,
  blockedKeys,
  type ControlDependencies,
} from './mac-rex-controls';
import { MacRexAnswers, provenAnswers } from './mac-rex-answers';
import type { ClaudeRequests } from './claude-requests';
import type { ReplyPort } from './window-controller';
import type { Bridge } from './session';
import { MacRexReads, together } from './mac-rex-reads';
import { MacRexSight } from './mac-rex-sight';

const digest = (...fields: unknown[]) =>
  createHash('sha256').update(JSON.stringify(fields)).digest('base64url');
const paneId = (a: { session?: string; block?: string }) =>
  'rex/' + digest(a.session, a.block);

/** Claude's hooks replace a status time with an ID, which counts from now. */
const finishedAt = (statusAt: string) => {
  const at = /^\d{4}-\d\d-\d\dT/.test(statusAt) ? Date.parse(statusAt) : NaN;
  return Number.isNaN(at) ? Date.now() : at;
};

function attachments(ids?: string[]): string[] {
  return Array.isArray(ids) &&
    ids.every((id) => typeof id === 'string' && id) &&
    new Set(ids).size === ids.length
    ? ids.toSorted()
    : [];
}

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
  #controls?: MacRexControls;
  #answers?: MacRexAnswers;
  #active?: string;
  /** Rex Beta was read last. Its bundle ID is not known here. */
  untraceable = false;
  #sight = new MacRexSight();
  #changed = () => {};
  /** The last look found another app in front of Rex. */
  #behind = false;
  readonly replies: ReplyPort<RexAction> = {
    listen: (changed) => {
      this.#changed = changed;
    },
    keys: (target, state, front) => {
      const id = selectionId(target);
      const raw = this.#panes.get(id);
      if (!front || id !== this.#active || !raw || this.#answers?.quiet)
        return [];
      if (this.#answers?.handles(raw)) return this.#answers.keys();
      if (state !== 'working' || raw.state !== 'working' || !this.#controls)
        return [];
      if (raw.app === 'claude-code' && !this.#bridge?.config.claude?.enabled)
        return blockedKeys('claude-off');
      return this.#controls.keys();
    },
    needs: () => (this.#behind ? 'Open Rex first' : undefined),
    press: async (target, action, key, consume, press, check) => {
      const bridge = this.#bridge,
        answers = this.#answers,
        raw = this.#panes.get(selectionId(target)),
        answering = isRexAnswer(action),
        controls = answering ? answers : this.#controls;
      if (
        !bridge ||
        !controls ||
        this.busy ||
        target.instance !== 'mac' ||
        selectionId(target) !== this.#active ||
        action !== press.action ||
        key !== press.verificationKey
      )
        throw Error('Rex changed');
      if (
        !raw ||
        (answering ? !answers?.handles(raw) : raw.state !== 'working')
      )
        throw Error('Pane changed');
      const pane = controls.target(action, key);
      const context: PressContext = {
        ...press,
        scope: 'rex',
        target: pane,
        generation: bridge.generation,
        backendKey: bridge.backendKey,
        verifyChat: !answering,
      };
      const request = {
        context,
        controls,
        check,
        consume,
        writes: 0,
        verified: -1,
      };
      const client: string = bridge.lastClient.client_id;
      const sessions = attachments(bridge.lastClient.session_ids);
      if (!pane.session || !sessions.includes(pane.session))
        throw Error('Rex session changed');
      const session = pane.session;
      const sameClient = (id: string, ids?: string[]) =>
        id === client &&
        JSON.stringify(attachments(ids)) === JSON.stringify(sessions);
      this.#press = request;
      bridge.verifyFocus = async (id, focused, ids) => {
        if (!sameClient(id, ids)) throw Error('Rex client changed');
        check();
        if (
          !sameNavigationTarget(pane, focused) ||
          focused.window !== pane.window ||
          focused.cwd !== pane.cwd ||
          focused.state !== raw.state ||
          !focused.statusAt ||
          ((answering || pane.app === 'codex') && focused.kind !== raw.kind) ||
          (pane.app === 'codex' && focused.statusAt !== raw.statusAt)
        )
          throw Error('Rex pane changed');
        await controls.verify(context);
        const [front, fresh, view] = await together(
          this.front?.(),
          bridge.client(),
          bridge.run(['session', 'inspect', session, '--json']),
        );
        this.#behind = !front;
        if (!front || !sameClient(fresh.client_id, fresh.session_ids))
          throw Error('Rex client changed');
        const focus = sessionFocus(session, view);
        if (focus.window !== pane.window || focus.block !== pane.block)
          throw Error('Rex pane changed');
        check();
        request.verified = request.writes;
      };
      try {
        check();
        await controls.observe(raw, true);
        check();
        const refreshed = controls.target(action, key);
        bridge.agents = bridge.agents?.map((a: AgentSnapshot) =>
          sameNavigationTarget(a, pane) ? refreshed : a,
        );
        const said = await controls.dispatch(context, refreshed, (send) => {
          bridge.checkSource?.();
          check();
          if (
            this.#press !== request ||
            !answering ||
            request.writes ||
            request.verified !== 0 ||
            bridge.delivery?.backend.generation !== context.generation
          )
            throw Error('Rex target changed');
          consume();
          request.writes++;
          return send();
        });
        if (answering && said) return said;
        bridge.checkSource?.();
        if (!request.writes) throw Error('No Rex input');
      } catch (error) {
        if (request.writes) return 'Check Rex';
        this.dependencies.refused?.(error);
        const { obstacle } = error as { obstacle?: string };
        if (obstacle)
          return obstacle === 'composer-text' || obstacle === 'no-composer'
            ? 'Check input box'
            : pane.app === 'codex'
              ? 'Check Codex'
              : 'Check Claude';
        throw error;
      } finally {
        bridge.verifyFocus = undefined;
        if (this.#press === request) {
          this.#press = undefined;
          if (request.writes) {
            if (answering) answers?.answered();
            controls.clear();
            this.#changed();
          }
        }
      }
    },
  };
  #panes = new Map<string, AgentSnapshot>();
  /** When each finished reply arrived. Outlives `retire`, because a look at
   * another profile does not restart the wait. */
  #finished = new Map<string, { statusAt: string; at: number }>();
  readonly replacesReads = true;
  /** Marks the calls of each snapshot and of the chat read it starts. */
  readonly #reads = new AsyncLocalStorage<number>();
  #latest = 0;
  #press?: {
    context: PressContext;
    controls?: MacRexControls | MacRexAnswers;
    check(): void;
    consume(): void;
    writes: number;
    /** Navigation has no row-three focus proof. A control starts at -1. */
    verified?: number;
  };
  get reportsFront() {
    return !!(this.front && this.#consent().visible);
  }
  get busy() {
    return !!this.#press;
  }
  constructor(
    private readonly base: Config,
    private readonly create: (config: Config) => Bridge,
    private readonly preferences: () => MacPanelPreferences,
    private readonly now: () => number,
    private readonly front: (() => Promise<boolean>) | undefined,
    private readonly dependencies: ControlDependencies,
    /** Brings Claude's requests. Without it Claude is answered in Rex. */
    private readonly requests?: ClaudeRequests,
  ) {}

  retire() {
    this.epoch++;
    this.#controls?.clear();
    this.#answers?.clear();
    this.#controls = this.#answers = undefined;
    this.#active = undefined;
    this.#behind = false;
    this.#sight = new MacRexSight();
    if (this.#bridge) {
      const { config } = this.#bridge;
      config.allowClipboardFocus = false;
      if (config.claude) config.claude.enabled = false;
    }
    this.#bridge = undefined;
    this.#press = undefined;
    this.#panes.clear();
  }

  get #proven() {
    return this.dependencies.answers ?? provenAnswers;
  }
  #consent() {
    const p = this.preferences();
    const controls = !!(
      p.macShowRexAgents &&
      p.macRexVisiblePane &&
      p.macRexControls
    );
    return {
      show: p.macShowRexAgents,
      visible: p.macRexVisiblePane,
      controls,
      claude: controls && !!p.macRexClaudeControls,
      answers: controls && !!p.macRexAnswers,
    };
  }

  configure() {
    const { show, visible, controls, claude, answers } = this.#consent();
    this.requests?.allow(
      !!show && answers && claude && !!this.#proven['claude-code'].size,
    );
    if (
      this.#bridge &&
      (!show ||
        this.#bridge.config.allowClipboardFocus !== visible ||
        !!this.#controls !== controls ||
        !!this.#answers !== answers ||
        this.#bridge.config.claude?.enabled !== claude)
    )
      this.retire();
    return show;
  }

  #connect() {
    const { visible: copy, controls, claude, answers } = this.#consent();
    const config: Config = {
      ...this.base,
      backend: 'rex',
      bringToFront: true,
      restsIdle: true,
      allowClipboardFocus: copy,
      claude: { ...this.base.claude, enabled: claude },
      daemonControls: { enabled: false, permissionsEnabled: false },
    };
    const bridge = this.create(config);
    const reads = new MacRexReads(bridge);
    bridge.workingReads = reads;
    const visible = bridge.readVisible;
    bridge.readVisible = (client: string) => reads.copy(() => visible(client));
    if (controls) {
      this.#controls = new MacRexControls(
        bridge,
        this.dependencies,
        this.#changed,
      );
    }
    if (answers)
      this.#answers = new MacRexAnswers(
        bridge,
        this.#proven,
        this.#changed,
        this.now,
        this.requests,
      );
    const generation = this.epoch + 1;
    const current = () => {
      if ((this.#reads.getStore() ?? this.#latest) !== this.#latest)
        throw Error('Rex read replaced');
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
          (press.verified !== undefined
            ? press.verified !== press.writes ||
              target?.window !== press.context.target?.window ||
              target?.chatId !== press.context.target?.chatId ||
              target?.nativeIdentity !== press.context.target?.nativeIdentity ||
              !press.controls?.permits(press.context, input, press.writes)
            : press.writes >= 3 ||
              input.kind !== (press.writes ? 'focus' : 'selectWindow'))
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

  /** A look at a finished reply can be due before the next timer. */
  due() {
    return this.#sight.due(this.now());
  }

  /** A press ends the background reads that started before it. */
  snapshot(press?: GuardContext, target?: WindowRef) {
    if (press) this.#latest++;
    return this.#reads.run(this.#latest, () => this.#snapshot(press, target));
  }

  async #snapshot(
    press?: GuardContext,
    target?: WindowRef,
  ): Promise<WindowObservation> {
    if (!this.configure() || this.busy) throw Error('Rex unavailable');
    const bridge = this.#bridge ?? this.#connect();
    // Tiles and row three have no cross-pane ranking to rebuild.
    const tile =
      target && (!press || press.action === 'tile' || press.verificationKey)
        ? selectionId(target)
        : undefined;
    let discovered: AgentSnapshot[];
    if (tile) {
      const old = this.#panes.get(tile);
      if (!old) throw Error('Rex pane changed');
      const client = await bridge.client();
      if (
        client.client_id !== bridge.lastClient.client_id ||
        (press?.verificationKey &&
          JSON.stringify(attachments(client.session_ids)) !==
            JSON.stringify(attachments(bridge.lastClient.session_ids)))
      )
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
    this.untraceable = bridge.lastClient.info?.name !== 'Rex';
    let shown: AgentSnapshot | undefined = bridge.config.allowClipboardFocus
      ? await bridge.displayedAgent(!!tile).catch(() => undefined)
      : undefined;
    bridge.checkSource?.();
    let active: string | null = null;
    let selected: string | null = null;
    const sessions = attachments(bridge.lastClient.session_ids);
    const looked =
      bridge.config.allowClipboardFocus && sessions.length > 0 && !!this.front;
    const front = looked && (await this.front?.().catch(() => false));
    this.#behind = looked && !front;
    bridge.checkSource?.();
    const attached = (a?: AgentSnapshot) =>
      !!a?.session && sessions.includes(a.session);
    if (!front) this.#sight.away();
    if (tile && !press) this.#sight.again(this.now());
    if (front && sessions.length > 1) {
      const inView = discovered.filter(
        (a) =>
          attached(a) && (tile ? paneId(a) === tile : bridge.sessionShows(a)),
      );
      let still = true;
      if (!press && this.#sight.wants(discovered, inView, this.now())) {
        const copied = await bridge.copiedAgent().catch(() => undefined);
        still = !!(await this.front?.().catch(() => false));
        bridge.checkSource?.();
        if (copied) shown = copied;
        this.#sight.saw(still ? copied : undefined, this.now());
      }
      if (still && shown && attached(shown)) selected = paneId(shown);
    } else if (front && shown && attached(shown)) {
      if (
        press?.verificationKey &&
        (await bridge.readVisible(client)) !== shown.block
      )
        throw Error('Rex pane changed');
      const confirmed: AgentSnapshot | undefined = await bridge
        .displayedAgent('confirm')
        .catch(() => undefined);
      bridge.checkSource?.();
      if (
        sameNavigationTarget(shown, confirmed) &&
        bridge.lastClient.session_ids?.length === 1
      )
        selected = active = paneId(shown);
    }
    bridge.checkSource?.();
    const panes = new Map<string, AgentSnapshot>();
    const replies = new Map<string, { statusAt: string; at: number }>();
    const agents = discovered.map((raw): WindowAgent => {
      const a = navigationSnapshot({
        ...raw,
        terminalTitle: settledTitle(raw.app, raw.terminalTitle),
      });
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
      const { statusAt = '' } = a;
      const known = this.#finished.get(id);
      const finished =
        a.state !== 'done'
          ? undefined
          : known?.statusAt === statusAt
            ? known
            : { statusAt, at: finishedAt(statusAt) };
      if (finished) replies.set(id, finished);
      return {
        ...activity(a),
        provider: a.app === 'codex' ? 'codex' : 'claude',
        terminal: this.terminal,
        surface: 'chat',
        members: [id],
        id,
        project: a.chatName!,
        folder: clean(path.basename(a.cwd || '')).slice(0, 64),
        place: {
          id: 'rex/' + digest(a.session),
          name: clean(a.sessionLabel).trim().slice(0, 64),
        },
        doneAt: finished?.at,
        binding: digest(a.pid, a.app, a.name),
        pressStamp: digest(this.epoch, client, sessions, a.window),
        viewStamp: digest(shown && paneId(shown)),
        navigationStamp: a.chatName,
      };
    });
    this.#panes = panes;
    this.requests?.follow(
      [...panes.values()]
        .filter(({ app }) => app === 'claude-code')
        .map(({ pid }) => pid),
    );
    this.#finished = replies;
    if (this.#active !== selected) {
      this.#controls?.clear();
      this.#answers?.clear();
    }
    this.#active = selected ?? undefined;
    const raw = selected ? panes.get(selected) : undefined;
    if (
      raw?.state === 'working' &&
      raw.statusAt &&
      (raw.app === 'codex'
        ? bridge.config.controlVerified.codex
        : bridge.config.claude?.enabled)
    ) {
      // The press forces its own read before dispatch.
      if (!press?.verificationKey) void this.#controls?.observe(raw);
    } else this.#controls?.clear();
    if (raw && this.#answers?.handles(raw)) {
      if (!press?.verificationKey) void this.#answers.observe(raw);
    } else this.#answers?.clear();
    const ids = new Set(panes.keys());
    return {
      instance: 'mac',
      groupByApp: false,
      agents,
      windows: ids,
      focusable: ids,
      live: ids,
      active,
      shown: selected,
      // A listed pane without a process report has not closed. Its key stays
      // unavailable, and the native focus still needs complete proof.
      uncertain: new Set(bridge.unreported.map(paneId)),
      cached: tile ? new Set([...ids].filter((id) => id !== tile)) : undefined,
      seen: new Set(
        discovered.filter((a) => this.#sight.seen(a)).map((a) => paneId(a)),
      ),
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
    if (
      !bridge ||
      !pane ||
      this.busy ||
      target.instance !== 'mac' ||
      !['tile', 'next', 'previous', 'attention'].includes(press.action)
    )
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
