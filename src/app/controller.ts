const boundary = require('../schemas');
type GuardPipeline = import('../guards/pipeline').GuardPipeline;
type CompletionDisplay = import('../render/completion').CompletionDisplay;
type AgentSnapshot = import('../domain/types').AgentSnapshot;
type Config = import('../domain/types').Config;
type PressContext = import('../domain/types').PressContext;
('use strict');
const { pluginDirectory } = require('../platform/paths.ts');
const defaultFs = require('fs'),
  path = require('path'),
  unused: null = null;
const { Bridge } = require('./session'),
  { svg: defaultSvg, pulse: defaultPulse } = require('../render/visuals');
const {
    agentLines,
    modelLines,
    modeLines,
    effortLines,
    reviewerLines,
    footerMissing,
    sameTarget,
    keyMessage,
    clean: cleanLabel,
  } = require('../domain/labels'),
  { AgentMetadata } = require('../agents/codex/metadata');
const C = require('../guards/context');
const { GuardPipeline } = require('../guards/pipeline.ts');
import { attachBridge, backendKey } from './bridge-runtime';
const {
  controlIdForAction,
  verifiedAction,
} = require('../domain/capabilities');
const { assertVerifiedControl } = require('../guards/verified-control');
const { controlAccent } = require('../render/signal');
const { CompletionDisplay } = require('../render/completion');
const {
  preferenceCodec,
  macPreferences,
  openMacChoices,
  acceptMacChoices,
} = require('./experimental-preferences');
import { MacController, type MacDesktop } from './mac-controller';
const { HerdrAppPreview } = require('./herdr-app-preview');
const { HerdrAppController } = require('./herdr-app-controller');
const { AppCoreStatusReader } = require('../terminals/herdr-app/core-status');
const { HerdrAppClient } = require('../terminals/herdr-app/transport');
const { AppSelectionReader } = require('../terminals/herdr-app/selection');
const {
  attentionCandidates,
  navigationSnapshot,
  sameNavigationTarget,
} = require('../domain/navigation');
const {
  observeSettings,
  performRexKeyboard,
} = require('./rex-keyboard-settings');
const {
  refreshRexClaudeMetadata,
  rexDisplayAgent,
} = require('./rex-provider-metadata');
const { appFocusBackend } = require('./herdr-app-backend');
const {
  IntegrationSetup,
  diagnostics,
  sessionChoices,
  sessionChecks,
} = require('./setup');
const { Controller } = require('./profile-controller');
const { CodexProvider } = require('../agents/codex/provider.ts');
const { ClaudeProvider } = require('../agents/claude/provider.ts');
import { keyFace } from './key-face';
import type { RexEvents } from '../terminals/rex/events';
import { RexSettingsObservations } from './rex-settings-observations';
import { holdActionOf } from '../domain/layout';
import { controlBlocker } from '../domain/blockers';
import { isRexAnswer } from '../domain/chat-replies';
import { RexClaudeAnswers } from './rex-claude-answers';
import {
  BANK_SIZE,
  rowSlots as groupedRowSlots,
  sessionSlots,
  summarizeSession,
} from '../domain/session-groups';
import type { RowSlot } from '../domain/session-groups';
import { createPressGestures } from './press-gesture';
import type { HostFrame } from './host-frame';
import type { FaceAgent, FaceMode } from './key-face';
import { createFrameCache } from '../render/frame';
import type { KeySpec } from '../render/spec';
/** Shown on every key while the Herdr App backend cannot discover agents. */
const HERDR_APP_UNAVAILABLE: KeySpec = {
  icon: 'blank',
  lines: ['Herdr App', 'Unavailable'],
  color: '#38414b',
  pulse: 0,
  badge: '',
  accent: '#389ed7',
  style: 'signal',
  textOnly: false,
  agent: false,
};
/** A press that waited longer than this behind earlier work is refused. */
const QUEUE_STALE_MS = 2000;
const LOADING_DELAY_MS = 200;
/** The grouping toggle ignores a press this soon after the row changed. */
const VIEW_SETTLE_MS = 350;
const informationalActions = new Set([
  'none',
  'status',
  'inputInfo',
  'claudeInfo',
  'claudeModeInfo',
]);
const PROFILE_SETUP_ERROR: KeySpec = {
  ...HERDR_APP_UNAVAILABLE,
  lines: ['Profile', 'setup error'],
  color: '#893748',
};
function createApplication(dependencies: Record<string, any>) {
  const core: import('./herdr-approval').CoreFactory =
    dependencies.appCoreStatus ||
    ((config: Config) =>
      config.herdrApp?.coreSocketPath
        ? AppCoreStatusReader.forSocket(config.herdrApp.coreSocketPath)
        : null);
  /** The plugin entry leaves this out until the check that ADR 0008 asks for. */
  const approvalLabels = dependencies.herdrApprovalLabels === true;
  const preferences = preferenceCodec(
    dependencies.experimentalHerdrApp === true,
  );
  /** Supplied by the plugin entry. Tests may leave it out. */
  const mac: MacDesktop | undefined = dependencies.mac;
  const scopeOf = (settings: any) =>
    mac && settings?.profileScope === 'mac'
      ? 'mac'
      : preferences.scopeOf(settings);
  const ws: any = dependencies.socket;
  const arg: (key: string) => any = (key: string) => dependencies.args?.[key];
  const fs: any = dependencies.fs || defaultFs;
  const clock: any = dependencies.clock || (() => Date.now());
  const focusClock = dependencies.clock || (() => performance.now());
  const { svg, pulse } = dependencies.renderer || {
    svg: defaultSvg,
    pulse: defaultPulse,
  };
  const frames = createFrameCache(svg);
  const gestures = createPressGestures({
    setTimeout: (fn: () => void, ms: number) => {
      const handle: any = (dependencies.setTimeout || setTimeout)(fn, ms);
      handle?.unref?.();
      return handle;
    },
    clearTimeout: (handle: unknown) =>
      (dependencies.clearTimeout || clearTimeout)(handle),
  });
  /** The clock that stamps `pressedAt`; the staleness check must use the same. */
  const pressClock = (scope: string): number =>
    scope === 'herdr-app' ? focusClock() : clock();
  const backendFactory: any =
    dependencies.backendFactory ||
    ((c: import('../domain/types').Config) =>
      c.backend === 'herdr'
        ? new (require('./herdr-session').HerdrBridge)(c)
        : new Bridge(c));
  const metadataFactory: any =
    dependencies.metadataFactory || ((b: any) => new AgentMetadata(b));
  const schedule: any = dependencies.setInterval || setInterval;
  const integrationSetup =
    dependencies.integrationSetup || new IntegrationSetup();
  const providers: any = dependencies.providers || [
    new CodexProvider(),
    new ClaudeProvider(),
  ];
  const emit: (event: any, context: any, payload: any) => void = (
    event: any,
    context: any,
    payload: any,
  ) => {
    if (ws.readyState !== 1) return;
    const frame = { event, context, payload } as HostFrame;
    // A typed port skips the JSON round trip; string sockets keep working.
    if (typeof ws.deliver === 'function') ws.deliver(frame);
    else ws.send(JSON.stringify(frame));
  };
  let saved:
      | {
          version: number;
          revision: number;
          shared: {};
          profiles: {
            rex: {};
            herdr: {};
          };
        }
      | {
          version: number;
          revision: any;
          shared: {};
          profiles: {
            [k: string]: {};
          };
        } = preferences.store(),
    storeError: string = '',
    loadedV2: boolean = false,
    queue: Promise<void> = Promise.resolve(),
    sequence: number = 0,
    appearanceSequence: number = 0;
  const controllers: Map<any, any> = new Map(),
    owners: Map<any, any> = new Map();
  /** Supplied by the plugin entry. Without it, only the regular checks run. */
  const rexEvents: RexEvents | undefined = dependencies.rexEvents?.(() =>
    Promise.all([
      controllers.get('rex')?.rexChanged(),
      controllers.get('mac')?.rexChanged(),
    ]),
  );
  /** Listens to Rex only while a key can show one of its agents. */
  function followRex() {
    if (!rexEvents) return;
    const path: string | undefined =
      controllers.get('rex')?.followedRex ??
      controllers.get('mac')?.followedRex;
    if (path === undefined) rexEvents.stop();
    else rexEvents.follow(path);
  }
  async function settled() {
    let pending: any;
    do {
      pending = queue;
      await pending;
    } while (pending !== queue);
  }
  function persist() {
    loadedV2 = true;
    emit('setGlobalSettings', arg('-pluginUUID'), preferences.serialize(saved));
  }
  function getController(scope: any) {
    if (
      !['rex', 'herdr'].includes(scope) &&
      !(scope === 'herdr-app' && dependencies.experimentalHerdrApp === true) &&
      !(scope === 'mac' && mac)
    )
      throw Error('Unknown controller profile');
    if (!controllers.has(scope))
      controllers.set(
        scope,
        new Controller(
          scope,
          scope === 'herdr-app'
            ? new HerdrAppController({
                config: () =>
                  preferences.profileConfig(
                    boundary.parse(
                      'config',
                      fs.readFileSync(
                        path.join(pluginDirectory, 'config.json'),
                      ),
                    ),
                    saved,
                    'herdr-app',
                  ),
                view: (config: Config) => preferences.view(config),
                save: (patch: unknown) => {
                  saved = preferences.update(saved, 'herdr-app', patch);
                  persist();
                  applyAllSettings();
                },
                emit,
                frames,
                pulse,
                queueStaleMs: QUEUE_STALE_MS,
                clock: focusClock,
                nextGeneration: () => ++sequence,
                enqueue: (work: () => Promise<void>) => {
                  queue = queue.then(work).catch(() => {});
                },
                settled,
                backend: dependencies.appFocusBackend || appFocusBackend,
                reader:
                  dependencies.appSelectionReader ||
                  ((config: Config) => {
                    const client = new HerdrAppClient({
                      appHome: config.herdrApp?.home,
                    });
                    const reader = new AppSelectionReader(client);
                    return {
                      observe: (signal?: AbortSignal) => reader.read(signal),
                      dispose: () => client.dispose(),
                    };
                  }),
                core,
                approvalLabels,
              })
            : scope === 'mac'
              ? createMac(mac!)
              : createRuntime(scope),
        ),
      );
    return controllers.get(scope);
  }
  function createMac(desktop: MacDesktop) {
    const base: Config = boundary.parse(
      'config',
      fs.readFileSync(path.join(pluginDirectory, 'config.json')),
    );
    const { animation } = base;
    const controller = new MacController({
      base,
      core: approvalLabels ? core : undefined,
      coreConfig: () => preferences.profileConfig(base, saved, 'herdr-app'),
      rex: backendFactory,
      controls: { providers, metadataFactory },
      backend: dependencies.appFocusBackend || appFocusBackend,
      desktop,
      preferences: () => ({
        ...macPreferences(saved),
        animationEnabled:
          (saved.shared as { animationEnabled?: boolean }).animationEnabled ??
          animation?.enabled !== false,
      }),
      save: (patch) => {
        saved = preferences.update(saved, 'mac', patch);
        persist();
        applyAllSettings();
      },
      choices: {
        open: () => Object.keys(openMacChoices(saved)).length,
        accept: () => {
          saved = acceptMacChoices(saved);
          persist();
          applyAllSettings();
        },
      },
      emit,
      clock: focusClock,
    });
    schedule(() => controller.refreshTerminals('herdr'), 750);
    schedule(() => controller.refreshTerminals('rex'), 2000);
    return controller;
  }
  function applyAllSettings() {
    for (const runtime of controllers.values()) runtime.applySettings();
    // Turning Rex agents off ends the stream now, not at the next check.
    followRex();
  }
  function createRuntime(scope: any) {
    const configPath: string = path.join(pluginDirectory, 'config.json');
    let diskConfig: any = boundary.parse('config', fs.readFileSync(configPath)),
      config: any = preferences.profileConfig(diskConfig, saved, scope);
    let activePress: any = null,
      visibility: number = 0,
      actionBusy: boolean = false,
      settingsError: string = '',
      setupBusy: boolean = false,
      inspectorMessage: string = '';
    const claudeAnswers =
      scope === 'rex'
        ? new RexClaudeAnswers(
            () => render(),
            () => clock(),
            mac?.claudeRequests?.rex,
          )
        : undefined;
    /** What the controls belong to: the agent, and the request they answer. */
    const currentStamp = (target: AgentSnapshot | undefined): string =>
      C.stamp(target, page) + (claudeAnswers?.stamp(bridge, target) ?? '');
    const guards: GuardPipeline = new GuardPipeline(
      () => ({
        scope,
        visible: !!activePress && keys.has(activePress.ctx),
        appearance: activePress
          ? keys.get(activePress.ctx)?.appearance
          : undefined,
        visibility,
        generation: (bridge as any).generation,
        backendKey: (bridge as any).backendKey,
        page,
        stamp: currentStamp(selected()),
      }),
      () => clock(),
    );
    function makeBridge(c: any) {
      const b: any =
        c.backend === 'herdr-app' ? new HerdrAppPreview(c) : backendFactory(c);
      attachBridge(
        b,
        c,
        ++sequence,
        guards,
        () => activePress?.display || null,
      );
      return b;
    }
    function makeMetadata(b: any) {
      return b.config.backend === 'herdr-app'
        ? {
            hydrate() {},
            async refresh(agents: any[]) {
              return agents;
            },
          }
        : metadataFactory(b);
    }
    let bridge: any = makeBridge(config),
      metadata: any = makeMetadata(bridge);
    const completion: CompletionDisplay = new CompletionDisplay(),
      keys: Map<any, any> = new Map(),
      transitions: Map<any, any> = new Map();
    let page: number = 0,
      bank: number = 0,
      /** Grouped Rex row only: the session whose agents show, or the list. */
      openSession: string | null = null,
      viewChangedAt: number = -Infinity,
      busy: boolean = false,
      pressWaiting: boolean = false,
      refreshDone: Promise<void> = Promise.resolve(),
      offline: boolean = true,
      metadataBusy: boolean = false,
      metadataAgain: boolean = false,
      startupSelectionRead: boolean = false,
      contextState: {
        stamp: string | null;
        armedAt: number;
      } = {
        stamp: null,
        armedAt: 0,
      } as {
        stamp: string | null;
        armedAt: number;
      };
    function loadConfig() {
      try {
        diskConfig = boundary.parse('config', fs.readFileSync(configPath));
        settingsError = '';
      } catch {
        settingsError = 'Settings file invalid; using the last valid defaults';
      }
      const next: any = preferences.profileConfig(diskConfig, saved, scope);
      // Withdrawn consent must not wait for a press that is under way.
      claudeAnswers?.allow(next);
      if (backendKey(next) !== (bridge as any).backendKey) {
        if (actionBusy || setupBusy) return;
        observations?.clear();
        bridge = makeBridge(next);
        metadata = makeMetadata(bridge);
        if (metadataBusy) metadataAgain = true;
        startupSelectionRead = false;
        bank = 0;
        openSession = null;
        page = 0;
        transitions.clear();
        contextState = {
          stamp: null,
          armedAt: 0,
        } as {
          stamp: string | null;
          armedAt: number;
        };
        for (const k of keys.values()) {
          k.notice = null;
          k.feedback = null;
        }
      }
      if (config.allowClipboardFocus && !next.allowClipboardFocus)
        observations?.clear();
      if ((next.groupBySession === true) !== (config.groupBySession === true)) {
        bank = 0;
        openSession = null;
      }
      config = next;
      bridge.config = config;
    }
    const backendName: () => string = () =>
      scope === 'herdr-app' ? 'Herdr App' : scope === 'herdr' ? 'Herdr' : 'Rex';
    function selected() {
      const agent = bridge.agents?.find((a: any) =>
        sameTarget(bridge.lastTarget, a),
      );
      return scope === 'rex' && agent ? rexDisplayAgent(agent) : agent;
    }
    /** The Rex agent row lists sessions first (opt-in). */
    function grouped(): boolean {
      return scope === 'rex' && config.groupBySession === true;
    }
    /** What row 1 pages through in the current view. */
    function rowSlots(): readonly RowSlot[] {
      return groupedRowSlots(bridge.slots, grouped(), openSession);
    }
    function bankCount(): number {
      return Math.max(1, Math.ceil(rowSlots().length / BANK_SIZE));
    }
    /**
     * Show the bank holding an agent. In the session list this is its session's
     * key, unless `open` asks for the agent itself. An open session follows the
     * agent into another session.
     */
    function reveal(
      target: { session: string; block: string } | null | undefined,
      open: boolean,
    ) {
      const present = (bridge.slots as RowSlot[]).some(
        (slot) =>
          slot.session === target?.session && slot.block === target?.block,
      );
      if (!target || !present) return;
      if (grouped() && (open || openSession !== null))
        openSession = target.session;
      const listing = grouped() && openSession === null;
      const index = rowSlots().findIndex(
        (slot) =>
          slot.session === target.session &&
          (listing || slot.block === target.block),
      );
      if (index >= 0) bank = Math.floor(index / BANK_SIZE);
    }
    /** Rex's session label, or the session's place in the list without one. */
    function sessionLabel(session: string, agents: AgentSnapshot[]): string {
      const label = cleanLabel(
        agents.find((agent) => agent.session === session)?.sessionLabel,
      ).trim();
      return (
        label ||
        `Session ${sessionSlots(bridge.slots).findIndex((slot) => slot.session === session) + 1}`
      );
    }
    function navigationAgents() {
      return scope === 'rex'
        ? (bridge.navigationAgents || bridge.agents || []).map(
            (raw: AgentSnapshot) => {
              const live = bridge.agents?.find((agent: AgentSnapshot) =>
                sameNavigationTarget(raw, agent),
              );
              const observed = live && rexDisplayAgent(live);
              if (
                observed &&
                (observed !== live ||
                  (live.app === 'claude-code' &&
                    live.nativeVerified &&
                    (live.state === 'error' ||
                      (live.state === 'blocked' &&
                        ['auth', 'form'].includes(live.kind)))))
              ) {
                return navigationSnapshot({
                  ...raw,
                  state: observed.state,
                  kind: observed.kind,
                });
              }
              return navigationSnapshot(raw);
            },
          )
        : bridge.agents || [];
    }
    function navigationTarget() {
      return bridge.lastNavigationTarget === undefined
        ? bridge.lastTarget
        : bridge.lastNavigationTarget;
    }
    function rawMapping(k: any) {
      const action = assignedAction(k);
      if (scope !== 'rex') return action;
      // A second press on an answer must not reach whatever comes next.
      if (claudeAnswers?.quiet && C.needsContext(action)) return 'none';
      return C.rexProfileAction(action, selected());
    }
    function assignedAction(k: any) {
      const override: any = k.settings.action;
      if (override) {
        if (
          [
            'planPrompt',
            'modelPicker',
            'effortPicker',
            'previous',
            'bankprev',
            'zoom',
            'tools',
            'more',
            'questions',
            'prompts',
            'back',
          ].includes(override)
        )
          return 'none';
        return override;
      }
      const { column: c, row: r } = k.coordinates;
      // The key row 2 otherwise leaves blank: Back inside a session, and the
      // grouping toggle everywhere else.
      if (scope === 'rex' && r === 1 && c === 3)
        return grouped() && openSession !== null ? 'sessions' : 'groupSessions';
      if (scope === 'rex' && !offline && r === 2 && !selected()) return 'none';
      if (r === 2) {
        const waiting = claudeAnswers?.row(bridge, selected());
        if (waiting) return waiting[c];
      }
      return r === 0
        ? 'agent:' + c
        : C.layout(
            page,
            selected(),
            bridge.delivery?.backend.capabilities,
            bridge.delivery?.backend.id === 'herdr-app'
              ? bridge.delivery.backend.verifiedControls
              : undefined,
          )[(r - 1) * 5 + c];
    }
    /** For a waiting Claude, whether its hook brings the request here. */
    function claudeWaits(target: AgentSnapshot | undefined) {
      return claudeAnswers?.waits(bridge, target)
        ? { answers: claudeAnswers.on }
        : undefined;
    }
    /** The agent the controls act on, compared by pane (navigation copies lack proof fields). */
    function isControlTarget(a: AgentSnapshot): boolean {
      return sameNavigationTarget(bridge.lastTarget, a);
    }
    function isSelectedAgent(a: AgentSnapshot): boolean {
      return scope === 'rex'
        ? sameNavigationTarget(navigationTarget(), a)
        : sameTarget(bridge.lastTarget, a);
    }
    /** Every slot's live agent as the keys show it, in slot order. */
    function slotEntries(): (
      { agent: AgentSnapshot; shown: AgentSnapshot } | undefined
    )[] {
      const nav: AgentSnapshot[] = navigationAgents();
      return (bridge.slots as RowSlot[]).map((slot) => {
        const agent = nav.find(
          (a) => a.block === slot.block && a.session === slot.session,
        );
        return agent && { agent, shown: completion.agent(agent) };
      });
    }
    /** Ranked agents needing the user: the same list and states the agent keys show. */
    function attentionList(): {
      agent: AgentSnapshot;
      kind: import('../domain/navigation').AttentionKind;
      slot: number;
    }[] {
      return attentionCandidates(
        slotEntries().map(
          (entry) =>
            entry && {
              agent: entry.agent,
              state: entry.shown.state,
              selected:
                isSelectedAgent(entry.agent) || isControlTarget(entry.agent),
            },
        ),
      );
    }
    /** The Page key counts sessions in the list and agents in a session. */
    function pagedView(row: readonly RowSlot[], agents: AgentSnapshot[]) {
      return {
        slots: [...row],
        agents:
          openSession === null
            ? sessionSlots(agents)
            : agents.filter((agent) => agent.session === openSession),
      };
    }
    function mapping(k: any) {
      const action = rawMapping(k),
        backend = bridge.delivery?.backend;
      // Session keys exist only as the grouped form of the agent keys.
      if (action.startsWith('session:')) return 'none';
      if (action === 'sessions')
        return grouped() && openSession !== null ? action : 'none';
      // Offered only when there is something to group; always there to undo it.
      if (action === 'groupSessions')
        return scope === 'rex' &&
          !offline &&
          (grouped() || sessionSlots(bridge.slots).length > 1)
          ? action
          : 'none';
      if (action.startsWith('agent:') && grouped() && openSession === null)
        return action.replace('agent:', 'session:');
      // Group controls are useful only when topology offers work to do.
      if (action === 'next' && (bridge.agents?.length || 0) <= 1) return 'none';
      if (action === 'collapse' && (offline || !bridge.slotGaps()))
        return 'none';
      if (action === 'banknext' && bankCount() <= 1) return 'none';
      if (
        action === 'attention' &&
        (scope === 'herdr-app' ||
          backend?.id === 'herdr-app' ||
          offline ||
          !attentionList().length)
      )
        return 'none';
      return backend?.id === 'herdr-app' &&
        !verifiedAction(action, backend.capabilities, backend.verifiedControls)
        ? 'none'
        : action;
    }
    function capture(k: any) {
      const target: any = selected(),
        action: any = mapping(k),
        contextStamp: string = currentStamp(target),
        answer = claudeAnswers?.key(action, bridge, target);
      return {
        setupBusy,
        scope,
        appearance: k.appearance,
        visibility,
        generation: (bridge as any).generation,
        action,
        ...(bridge.delivery?.backend.id === 'herdr-app'
          ? {
              controlId: controlIdForAction(action),
              verificationKey: bridge.delivery.backend.verificationKey,
            }
          : answer
            ? { verificationKey: answer.key }
            : {}),
        page,
        backendKey: (bridge as any).backendKey,
        stamp: contextStamp,
        target: C.snapshot(
          action.startsWith('agent:') || action === 'attention'
            ? k.target
            : target,
        ),
        armedAt: contextState.armedAt,
        verifyChat: C.needsChat(action, target),
        ...(grouped() ? { openSession } : {}),
        ...(action.startsWith('session:') ? { session: k.session } : {}),
      };
    }
    function present(ctx: string, k: any, spec: KeySpec) {
      const id = frames.key(spec);
      if (id === k.lastSpecKey && k.lastImage === k.lastSpecImage) return;
      const first = !k.lastImage;
      const image = frames.image(spec);
      k.lastSpecKey = id;
      k.lastSpecImage = image;
      k.lastImage = image;
      emit('setImage', ctx, { image, target: 0 });
      if (first) emit('setTitle', ctx, { title: '', target: 0 });
    }
    function hydrateMetadata(agents: AgentSnapshot[]) {
      try {
        metadata.hydrate(agents);
      } catch {
        /* Provider captions cannot interrupt Rex navigation rendering. */
      }
    }
    function render() {
      if (scope === 'rex' && busy) return; // Publish discovery and display selection together.
      if (
        scope === 'herdr-app' &&
        !bridge.delivery.backend.capabilities.has('discover')
      ) {
        for (const [context, key] of keys) {
          key.presented = capture(key);
          present(context, key, HERDR_APP_UNAVAILABLE);
        }
        return;
      }
      hydrateMetadata(bridge.agents || []);
      const now: number = clock(),
        target: AgentSnapshot | undefined = selected(),
        mode: FaceMode = C.modeOf(target),
        contextStamp: string = currentStamp(target);
      const navigation = navigationAgents();
      completion.update(
        navigation,
        scope === 'rex'
          ? navigation.find((agent: any) =>
              sameNavigationTarget(navigationTarget(), agent),
            )
          : target,
        now,
      );
      if (contextState.stamp !== contextStamp)
        contextState = { stamp: contextStamp, armedAt: now + 350 };
      const row = rowSlots(),
        paged = grouped() ? pagedView(row, navigation) : undefined,
        entries = grouped() ? slotEntries() : [];
      /** Milliseconds since this key began to show this state of this agent. */
      const stateElapsed = (id: string, shown: AgentSnapshot): number => {
        const prior: any = transitions.get(id);
        if (
          !prior ||
          prior.state !== shown.state ||
          prior.pid !== shown.pid ||
          prior.statusAt !== shown.statusAt
        )
          transitions.set(id, {
            state: shown.state,
            pid: shown.pid,
            statusAt: shown.statusAt,
            at: now,
          });
        return now - transitions.get(id).at;
      };
      for (const [ctx, k] of keys) {
        const action: string = mapping(k);
        let agentView: FaceAgent | undefined;
        let sessionView: { label: string; count: number } | undefined;
        k.session = undefined;
        if (action.startsWith('session:')) {
          const slot = row[bank * BANK_SIZE + Number(action.split(':')[1])];
          const summary =
            slot &&
            summarizeSession(
              entries.flatMap((entry) =>
                entry?.agent.session === slot.session
                  ? [
                      {
                        shown: entry.shown,
                        selected: isSelectedAgent(entry.agent),
                      },
                    ]
                  : [],
              ),
            );
          k.session = slot?.session;
          agentView = { slotPresent: !!slot, selected: false, elapsedMs: 0 };
          if (slot && summary) {
            agentView = {
              slotPresent: true,
              agent: summary.shown,
              shown: summary.shown,
              elapsedMs: stateElapsed('session:' + slot.session, summary.shown),
              selected: summary.selected,
            };
            sessionView = {
              label: sessionLabel(slot.session, navigation),
              count: summary.count,
            };
          }
        }
        let attention: { kind: any; count: number } | undefined;
        if (action === 'attention') {
          const ranked = attentionList();
          k.target = ranked[0]?.agent;
          if (ranked[0])
            attention = { kind: ranked[0].kind, count: ranked.length };
        }
        if (action.startsWith('agent:')) {
          const slot: any =
              row[bank * BANK_SIZE + Number(action.split(':')[1])],
            a: AgentSnapshot | undefined = navigationAgents().find(
              (a: any) =>
                a.block === slot?.block && a.session === slot?.session,
            );
          k.target = a;
          agentView = { slotPresent: !!slot, selected: false, elapsedMs: 0 };
          if (a) {
            const shown: AgentSnapshot = completion.agent(a);
            agentView = {
              slotPresent: !!slot,
              agent: a,
              shown,
              elapsedMs: stateElapsed(a.block, shown),
              selected: isSelectedAgent(a),
            };
          }
        }
        const spec = keyFace({
          action,
          scope,
          backendName: backendName(),
          offline,
          now,
          contextStamp,
          mode,
          target,
          bridge,
          bank,
          gaps: agentView ? 0 : bridge.slotGaps(),
          config,
          agentView,
          sessionView,
          openLabel:
            action === 'sessions' && openSession !== null
              ? sessionLabel(openSession, navigation)
              : undefined,
          grouped: grouped(),
          paged,
          feedback: k.feedback,
          notice: k.notice,
          pulse,
          attention,
          reply: claudeAnswers?.key(action, bridge, target),
          claudeWaits: action === 'status' ? claudeWaits(target) : undefined,
          hold: scope !== 'herdr-app' && holdActionOf(action) !== null,
        });
        k.presented = capture(k);
        present(
          ctx,
          k,
          k.loadingAt !== undefined && now >= k.loadingAt
            ? {
                ...spec,
                busyFrame: config.animation?.enabled
                  ? Math.floor(now / 250) % 4
                  : 0,
                hold: false,
              }
            : spec,
        );
      }
    }
    async function refreshMetadata(force: any = false) {
      if (metadataBusy) {
        metadataAgain = metadataAgain || force;
        return;
      }
      metadataBusy = true;
      try {
        const source: any = bridge,
          reader: any = metadata;
        if (scope === 'rex')
          await refreshRexClaudeMetadata(source, () => source === bridge);
        const agents: any = await reader.refresh(source.agents || [], force);
        if (source !== bridge) return;
        for (const agent of agents) {
          if (agent.app !== 'codex') continue;
          const live: any = bridge.agents?.find((a: any) =>
            sameTarget(a, agent),
          );
          if (
            live &&
            live.cwd === agent.cwd &&
            (config.backend !== 'herdr' ||
              (live.chatId === agent.chatId &&
                live.nativeIdentity === agent.nativeIdentity)) &&
            !(live.metadataAt > (agent.metadataAt as number))
          )
            for (const field of [
              'chatId',
              'codexHookEpoch',
              'codexBindingEpoch',
              'codexHookNotice',
              'chatName',
              'project',
              'model',
              'effort',
              'collaborationMode',
              'reviewer',
              'runId',
              'backgroundOnly',
              'backgroundIds',
              'backgroundTurnId',
              'activityStatusAt',
              'codexDisplayState',
              'metadataAt',
            ])
              if (
                !(
                  config.backend === 'herdr' &&
                  [
                    'runId',
                    'backgroundOnly',
                    'backgroundIds',
                    'backgroundTurnId',
                    'codexDisplayState',
                    'activityStatusAt',
                  ].includes(field)
                ) &&
                Object.hasOwn(agent, field) &&
                (![
                  'backgroundOnly',
                  'backgroundIds',
                  'backgroundTurnId',
                  'codexDisplayState',
                  'activityStatusAt',
                ].includes(field) ||
                  live.statusAt === agent.statusAt)
              )
                live[field] = (agent as Record<string, any>)[field];
        }
        render();
      } catch {
        // Optional provider availability must never take Rex navigation offline.
      } finally {
        metadataBusy = false;
        if (metadataAgain) {
          metadataAgain = false;
          void refreshMetadata(true);
        }
      }
    }
    function currentSettingsFocus() {
      if (!keys.size || !config.allowClipboardFocus) return;
      const agent: AgentSnapshot | undefined = bridge.agents?.find(
        (item: AgentSnapshot) =>
          sameNavigationTarget(bridge.lastNavigationTarget, item),
      );
      // Metadata can finish against an older roster. Hydrate the current entry
      // before either read capture or publication (ADR 0002).
      if (agent?.app === 'codex') hydrateMetadata([agent]);
      if (agent) return { source: bridge as object, visibility, agent };
    }
    const observations =
      scope === 'rex'
        ? new RexSettingsObservations({
            currentFocus: currentSettingsFocus,
            read: observeSettings,
            clock,
            published(agent, values) {
              agent.rexSettings = values;
              render();
            },
          })
        : undefined;
    async function followRexSelection(waitForSettings: boolean) {
      if (!observations) return;
      if (!config.allowClipboardFocus) {
        observations.clear();
        bridge.resetDisplayFocus?.();
        bridge.lastNavigationTarget = null;
        return;
      }
      const source = bridge,
        startedVisibility = visibility,
        previous = navigationTarget(),
        previousProof = source.lastTarget;
      try {
        const agent = await source.displayedAgent();
        if (
          source !== bridge ||
          startedVisibility !== visibility ||
          !config.allowClipboardFocus ||
          !keys.size
        )
          return;
        bridge.lastTarget = sameNavigationTarget(previousProof, agent)
          ? previousProof
          : C.snapshot(agent);
        bridge.lastNavigationTarget = navigationSnapshot(agent);
        bridge.selectionNotice = false;
        if (!sameNavigationTarget(previous, agent)) {
          bridge.draft = null;
          bridge.picker = null;
          if (bridge.claude) bridge.claude.picker = null;
          reveal(agent, false);
        }
        const observation = observations.observe(currentSettingsFocus());
        if (waitForSettings) await observation;
      } catch {
        if (source !== bridge || startedVisibility !== visibility) return;
        observations.clear();
        // Shells, closed panes and unavailable native focus never retain a dot.
        bridge.lastNavigationTarget = null;
        bridge.lastTarget = null;
        bridge.draft = null;
        bridge.picker = null;
        if (bridge.claude) bridge.claude.picker = null;
      }
    }
    /** Rex reported a change. A read under way can have missed it, so another
     * follows. A press ends with its own refresh, so it never waits for one
     * more read here. */
    async function rexChanged() {
      while (busy) await refreshDone;
      if (keys.size && !pressWaiting) await refresh(false, false, true);
    }
    let discoveryMisses = 0;
    async function refresh(
      forceMetadata: any = false,
      waitForSettings = false,
      /** Started by a Rex event, between two regular checks. */
      early = false,
    ) {
      if (busy || actionBusy || setupBusy) return;
      busy = true;
      let finish!: () => void;
      refreshDone = new Promise((resolve) => {
        finish = resolve;
      });
      try {
        loadConfig();
        await bridge.discover({ allowMissingForeground: scope === 'rex' });
        discoveryMisses = 0;
        await followRexSelection(waitForSettings);
        claudeAnswers?.look(bridge);
        offline =
          scope === 'herdr-app' &&
          !bridge.delivery.backend.capabilities.has('discover');
        const metadataUpdate = refreshMetadata(forceMetadata);
        // Rex settings already awaited their pane observation. Optional Codex
        // metadata must not hold the press queue or its completed frame.
        // Discovery publishes a provider-free pane. For an already hook-bound
        // selection, finish verifying its identity before repainting row three.
        if (
          (waitForSettings && scope !== 'rex') ||
          (bridge.lastTarget?.app === 'claude-code' &&
            bridge.lastTarget.nativeIdentity)
        )
          await metadataUpdate;
      } catch (error: unknown) {
        // One timed-out Rex read must not blank the agent row. Keep the last
        // discovery for a single cycle. Nothing is trusted from it: every
        // press still makes its own fresh reads and is refused if Rex does
        // not answer. A second miss in a row, or any other failure (refused,
        // missing, malformed), shows offline at once. An early read is no
        // cycle of its own, so its miss leaves the count to the next check.
        if (
          scope === 'rex' &&
          !offline &&
          (error as { code?: unknown })?.code === 'REX_TIMEOUT' &&
          (early || discoveryMisses++ === 0) &&
          bridge.agents?.length
        )
          return;
        offline = true;
        bridge.agents = [];
        if (scope === 'rex') {
          observations?.clear();
          claudeAnswers?.clear();
          bridge.resetDisplayFocus?.();
          bridge.navigationAgents = [];
          bridge.lastNavigationTarget = null;
          bridge.lastTarget = null;
        }
        bridge.draft = null;
        bridge.picker = null;
      } finally {
        busy = false;
        finish();
        render();
      }
    }
    /** Moves the row between views; nothing is sent to Rex. */
    function changesView(a: string): boolean {
      return (
        a === 'sessions' || a === 'groupSessions' || a.startsWith('session:')
      );
    }
    async function performLegacy(a: any, display: any) {
      // A queued press belongs to the view it was made in: after another key
      // opened or closed a session, the same position means something else.
      if (
        (changesView(a) || a === 'banknext' || a === 'bankprev') &&
        display.openSession !== (grouped() ? openSession : undefined)
      )
        throw Error('Agent row changed; press again');
      if (changesView(a)) {
        // The toggle takes over the key Back was on. The second tap of a
        // double-tap must not also change a saved setting.
        if (
          a === 'groupSessions' &&
          (display.pressedAt ?? clock()) < viewChangedAt + VIEW_SETTLE_MS
        )
          return;
        viewChangedAt = clock();
      }
      if (a === 'collapse') {
        const result: any = await bridge.collapse();
        // Collapse can remove the open session's last slot.
        if (openSession !== null && !rowSlots().length) openSession = null;
        bank = Math.min(bank, bankCount() - 1);
        return result.removed ? result : undefined;
      } else if (a === 'banknext') bank = (bank + 1) % bankCount();
      else if (a === 'bankprev') {
        const banks: number = bankCount();
        bank = (bank + banks - 1) % banks;
      } else if (a === 'groupSessions') {
        // Saving before the host's settings arrive would replace the user's
        // stored preferences, consent included, with defaults.
        if (!loadedV2) throw Error('Not ready; press again');
        saved = preferences.update(saved, scope, {
          groupBySession: !grouped(),
        });
        persist();
        applyAllSettings();
        reveal(navigationTarget(), false);
      } else if (a === 'sessions') {
        const left = openSession;
        openSession = null;
        bank = Math.floor(
          Math.max(
            0,
            rowSlots().findIndex((slot) => slot.session === left),
          ) / BANK_SIZE,
        );
      } else if (a.startsWith('session:')) {
        if (
          offline ||
          !display.session ||
          !bridge.agents?.some(
            (agent: AgentSnapshot) => agent.session === display.session,
          )
        )
          throw Error('No live session');
        openSession = display.session;
        bank = 0;
      } else if (a.startsWith('agent:') || a === 'attention') {
        if (!display.target || offline) throw Error('No live agent');
        await bridge.focus(display.target);
        if (a === 'attention') reveal(display.target, true);
      } else if (a === 'next' || a === 'previous') {
        await bridge.navigate(a === 'next' ? 1 : -1);
        reveal(bridge.lastTarget, true);
      } else if (['effortIncrease', 'effortDecrease'].includes(a))
        return bridge.adjustEffort(
          a === 'effortDecrease' ? 'decrease' : 'increase',
        );
      else if (['model', 'effort', 'permissions'].includes(a))
        return bridge.cycleControl(a);
      else if (a === 'plan') return bridge.togglePlan();
      else if (a === 'zoom') await bridge.zoom();
      else if (a === 'interrupt') await bridge.interrupt();
      else if (a === 'stopTerminals') return bridge.stopTerminals();
      else if (a === 'steer' || a === 'queue') return bridge.submitRunning(a);
      else if (a === 'claudeToggle') await bridge.questionKey('space');
      else if (a === 'send') await bridge.send();
      else if (a.startsWith('approval'))
        await bridge.approvalKey(
          (
            {
              approvalUp: 'up',
              approvalDown: 'down',
              approvalConfirm: 'enter',
              approvalEscape: 'escape',
            } as Record<string, any>
          )[a],
        );
      else if (
        [
          'up',
          'down',
          'left',
          'right',
          'escape',
          'questionPrev',
          'questionNext',
          'answer',
        ].includes(a)
      )
        await bridge.questionKey(
          (
            {
              questionPrev: 'shift+tab',
              questionNext: 'tab',
              answer: display.target?.claudeCheckboxList ? 'tab' : 'enter',
            } as Record<string, any>
          )[a] || a,
        );
      else await bridge.stage(a);
    }
    async function perform(action: string, display: any) {
      const provider: any = providers.find(
        (provider: import('../domain/backend').AgentProvider) =>
          provider.matches(display.target || {}),
      );
      if (C.needsContext(action) && provider && bridge.delivery) {
        return provider.perform(action, {
          press: display,
          backend: bridge.delivery.backend,
          operations: { execute: performLegacy },
        });
      }
      return performLegacy(action, display);
    }
    async function press(ctx: any, display: any) {
      const k: any = keys.get(ctx);
      if (!k) return;
      if (
        scope === 'herdr-app' &&
        !bridge.delivery.backend.capabilities.has('discover')
      )
        return;
      display = display || k.presented || capture(k);
      pressWaiting = true;
      while (busy) await refreshDone;
      pressWaiting = false;
      const a: any = display.action;
      if (informationalActions.has(a)) return;
      let completed: boolean = false;
      let refreshSettings = false;
      actionBusy = true;
      activePress = { ctx, display };
      try {
        let result: any;
        // A press that sat behind slow work no longer matches the user's intent.
        if (
          typeof display.pressedAt === 'number' &&
          pressClock(scope) - display.pressedAt > QUEUE_STALE_MS
        )
          throw Object.assign(Error('Press expired; press again'), {
            keyLabel: 'Press again',
          });
        guards.preflight(display, C.needsContext(a));
        if (
          bridge.delivery?.backend.id === 'herdr-app' &&
          ![
            'collapse',
            'banknext',
            'more',
            'questions',
            'prompts',
            'back',
          ].includes(a)
        )
          assertVerifiedControl(bridge.delivery.backend, display);
        if (
          a === 'interrupt' &&
          display.target?.app === 'claude-code' &&
          C.modeOf(display.target) === 'ready'
        )
          return;
        if (
          display.target?.rexSettings &&
          scope === 'rex' &&
          (a === 'plan' ||
            (a === 'interrupt' &&
              display.target.state === 'working' &&
              !display.target.chatId)) &&
          (display.target.app === 'codex' ||
            (display.target.app === 'claude-code' &&
              display.target.rexSettings.process))
        ) {
          result = await performRexKeyboard(bridge, display);
        } else if (claudeAnswers && isRexAnswer(a)) {
          await claudeAnswers.press(bridge, display);
        } else if (C.needsContext(a)) {
          result = await bridge.withContext(display, () => perform(a, display));
        } else result = await perform(a, display);
        guards.postflight(display);
        refreshSettings = observations?.modeChanged(display.target, a) ?? false;
        completed = true;
        k.feedback = null;
        if (result)
          k.notice = {
            until: clock() + 2500,
            label: result.label,
            action: a,
            stamp: display.stamp,
          };
      } catch (error: unknown) {
        k.notice = null;
        k.feedback = {
          until: clock() + 10000,
          message: keyMessage(
            (error as Error & { keyLabel?: string }).keyLabel ??
              (error as Error).message,
          ),
          action: a,
          stamp: display.stamp,
        };
        inspectorMessage = String(
          (
            error as Error & {
              code?: string;
            }
          ).message,
        )
          .replace(/[\x00-\x1f\x7f]/g, '')
          .slice(0, 160);
        render();
        emit('showAlert', ctx, {});
      } finally {
        actionBusy = false;
        activePress = null;
      }
      // Nothing native changed, so show the view now instead of after a full
      // discovery, which is slow with many panes.
      if (completed && changesView(a)) {
        render();
        return;
      }
      if (
        completed &&
        display.target?.app === 'claude-code' &&
        !display.target.claudePicker &&
        // Here the highlighted row decides what Confirm does, so read it again.
        !display.target.claudeMultiSelect &&
        !display.target.claudeCheckboxList &&
        !display.target.claudeQuestionReview &&
        ['up', 'down', 'approvalUp', 'approvalDown'].includes(a)
      ) {
        render();
        return;
      }
      const waitingAction: boolean = [
        'up',
        'down',
        'left',
        'right',
        'escape',
        'questionPrev',
        'questionNext',
        'answer',
        'claudeToggle',
        'approvalUp',
        'approvalDown',
        'approvalConfirm',
        'approvalEscape',
      ].includes(a);
      if (waitingAction && display.target?.app === 'claude-code') {
        const source: any = bridge;
        try {
          const live: any = await source.agent(display.target);
          if (source === bridge) {
            const index: number = (source.agents as any[]).findIndex(
              (item: any) => sameTarget(item, display.target),
            );
            if (index >= 0) {
              if (live && sameTarget(live, display.target))
                (source.agents as any[])[index] = live;
              else (source.agents as any[]).splice(index, 1);
            }
          }
        } catch {
          void refresh();
        }
        render();
      } else await refresh(true, refreshSettings);
      render();
    }
    async function initialize() {
      if (!keys.size) return;
      await refresh();
      if (!startupSelectionRead && config.backend === 'herdr') {
        startupSelectionRead = true;
        try {
          await bridge.focused();
        } catch {}
      }
      render();
    }
    function inspectorStatus(context: any, message?: string | undefined) {
      if (message !== undefined) inspectorMessage = message;
      const a: any = selected(),
        agents: any = bridge.agents || [];
      emit('sendToPropertyInspector', context, {
        kind: 'status',
        profileScope: scope,
        profileName: backendName(),
        backend: config.backend || 'rex',
        preferences: preferences.view(config),
        offline,
        agents: agents.length,
        codex: agents.filter((a: any) => a.app === 'codex').length,
        claude: agents.filter((a: any) => a.app === 'claude-code').length,
        claudeIdentified: agents.filter(
          (a: any) => a.app === 'claude-code' && a.nativeVerified,
        ).length,
        metadata: agents.filter((a: any) => a.app === 'codex' && a.chatId)
          .length,
        selected: a
          ? {
              app: a.app,
              state: a.state,
              mode:
                a.app === 'claude-code' ? null : a.collaborationMode || null,
              ...(a.codexHookEpoch ? { identitySource: 'hook' } : {}),
              ...(a.codexHookNotice
                ? { identityMessage: a.codexHookNotice }
                : {}),
              ...(a.app === 'claude-code'
                ? {
                    identityMessage: a.claudeError || '',
                    nativeVerified: a.nativeVerified === true,
                  }
                : {}),
              ...(config.backend === 'herdr' && a.app !== 'claude-code'
                ? {
                    identityMessage: a.nativeError || '',
                    nativeVerified: a.nativeVerified === true,
                  }
                : {}),
            }
          : null,
        ...(scope === 'rex' && mac
          ? { claudeAnswers: mac.controls.claude.enabled() }
          : {}),
        selectionNotice: !!bridge.selectionNotice,
        setupBusy,
        message: inspectorMessage || settingsError || storeError,
      });
    }
    /** Previews or applies the hook that brings Claude's requests. */
    function claudeAnswerSetup(
      { controls: { claude } }: MacDesktop,
      context: string,
      kind: string,
    ): string {
      try {
        const on = claude.enabled();
        if (kind === 'desktopAnswersPreview') {
          const change = claude.preview(!on);
          const payload = { kind, provider: 'claude', ...change };
          emit('sendToPropertyInspector', context, payload);
          return `Review the exact change below, then click Apply to turn Claude answers ${on ? 'off' : 'on'}`;
        }
        claude.apply();
        return claude.enabled()
          ? 'Claude answers are on. They work from the next message in each Claude.'
          : 'Claude answers are off, and so are its controls in the Mac profile.';
      } catch {
        return 'Claude hooks changed or unavailable; preview again';
      }
    }
    async function inspectorRequest(e: any) {
      if (!keys.has(e.context)) return;
      if (
        scope === 'herdr-app' &&
        !['status', 'preferences'].includes(e.payload?.kind)
      ) {
        inspectorStatus(
          e.context,
          'Herdr App preview; native setup unavailable',
        );
        return;
      }
      if (e.payload?.kind === 'doctor') {
        const checks = await (dependencies.diagnostics || diagnostics)({
          selected: selected(),
          blocker:
            scope === 'rex'
              ? controlBlocker(selected(), {
                  visibleChecks: config.allowClipboardFocus === true,
                  claudeEnabled: config.claude?.enabled === true,
                  claudeWaits: claudeWaits(selected()),
                })
              : null,
          online: !offline,
          model: e.payload.model,
          herdr: scope === 'herdr',
          rexPath: config.rexPath,
        });
        // Only the Herdr profile probes Herdr session sockets.
        const sessions =
          scope === 'herdr'
            ? await (dependencies.herdrSessions || sessionChoices)()
            : [];
        emit('sendToPropertyInspector', e.context, {
          kind: 'doctor',
          checks: [...checks, ...sessionChecks(sessions)],
          sessions,
        });
        return;
      }
      if (
        scope === 'rex' &&
        mac &&
        ['desktopAnswersPreview', 'desktopAnswersApply'].includes(
          e.payload?.kind,
        )
      ) {
        inspectorStatus(
          e.context,
          claudeAnswerSetup(mac, e.context, e.payload.kind),
        );
        return;
      }
      if (
        [
          'claudePreview',
          'claudeApply',
          'claudeUndo',
          'removeIntegrations',
          'claudeRestoreStatusLine',
        ].includes(e.payload?.kind)
      ) {
        const previewing = [
          'claudePreview',
          'removeIntegrations',
          'claudeRestoreStatusLine',
        ].includes(e.payload.kind);
        try {
          if (previewing) {
            const diff = integrationSetup.preview(
              e.payload.kind === 'removeIntegrations',
              e.payload.kind === 'claudeRestoreStatusLine',
            );
            emit('sendToPropertyInspector', e.context, {
              kind: 'claudePreview',
              ...diff,
            });
          } else if (e.payload.kind === 'claudeApply') integrationSetup.apply();
          else integrationSetup.undo();
          inspectorStatus(
            e.context,
            previewing
              ? 'Review the exact changes below, then click Apply'
              : 'Integration updated; no agents restarted',
          );
        } catch {
          inspectorStatus(
            e.context,
            'Integration settings changed or unavailable; preview again. See docs/CLAUDE.md for recovery.',
          );
        }
        return;
      }
      if (e.payload?.kind === 'preferences') {
        try {
          saved = preferences.update(saved, scope, e.payload.preferences);
          persist();
          applyAllSettings();
          inspectorStatus(e.context, 'Preferences saved');
        } catch (error: unknown) {
          inspectorStatus(
            e.context,
            (
              error as Error & {
                code?: string;
              }
            ).message,
          );
        }
        return;
      }
      if (e.payload?.kind === 'status') {
        inspectorStatus(e.context);
        return;
      }
      if (e.payload?.kind !== 'setupFooter') return;
      if (setupBusy) {
        inspectorStatus(e.context, 'Setup already running');
        return;
      }
      const a: any = selected();
      setupBusy = true;
      // The explicit setup owns this busy interval; captured ordinary key presses
      // still carry setupBusy=true and refuse after the interval ends.
      activePress = {
        ctx: e.context,
        display: { ...capture(keys.get(e.context)), setupBusy: false },
      };
      inspectorStatus(e.context, 'Checking the selected Codex identity…');
      try {
        if (config.backend === 'herdr')
          throw Error(
            'Run /title thread-id in Codex and enable title matching in preferences',
          );
        if (!config.allowClipboardFocus)
          throw Error('Enable visible-pane checks first');
        if (a?.app !== 'codex' || !['idle', 'done'].includes(a.state))
          throw Error('Select a ready Codex agent on the deck');
        const display: {
          target: {
            [k: string]: any;
          } | null;
          verifyChat: boolean;
        } = { target: C.snapshot(a), verifyChat: false };
        await bridge.withContext(display, () =>
          (
            dependencies.setupCodex ||
            require('../agents/codex/setup-daemon').check
          )(bridge, a),
        );
        await refresh(true);
        inspectorStatus(
          e.context,
          'Codex session identity verified. Nothing was changed.',
        );
      } catch (error: unknown) {
        inspectorStatus(
          e.context,
          String(
            (
              error as Error & {
                code?: string;
              }
            ).message,
          )
            .replace(/[\x00-\x1f\x7f]/g, '')
            .slice(0, 160),
        );
      } finally {
        setupBusy = false;
        activePress = null;
        inspectorStatus(e.context);
      }
    }
    function applySettings() {
      const hadConsent: any = config.allowClipboardFocus;
      loadConfig();
      if (scope === 'rex' && hadConsent && !config.allowClipboardFocus) {
        bridge.lastTarget = null;
        bridge.lastNavigationTarget = null;
        bridge.draft = null;
        bridge.picker = null;
      } else if (
        keys.size &&
        !startupSelectionRead &&
        (scope === 'herdr' || (!hadConsent && config.allowClipboardFocus))
      )
        queue = queue.then(initialize).catch(() => {});
      render();
    }
    function detach(context: any) {
      keys.delete(context);
      if (!keys.size) {
        observations?.clear();
        claudeAnswers?.clear();
        visibility++;
        bridge.draft = null;
        bridge.picker = null;
        if (bridge.claude) bridge.claude.picker = null;
        completion.update(navigationAgents(), null, clock());
      }
    }
    function attach(context: any, payload: any) {
      const first: boolean = !keys.size;
      if (first) visibility++;
      keys.set(context, {
        settings: payload.settings || {},
        coordinates: payload.coordinates,
        appearance: ++appearanceSequence,
      });
      render();
      if (first) queue = queue.then(initialize).catch(() => {});
    }
    return {
      get setupBusy() {
        return setupBusy;
      },
      get bridge() {
        return bridge;
      },
      get metadata() {
        return metadata;
      },
      keys,
      mapping,
      render,
      refresh,
      rexChanged,
      get followedRex() {
        return keys.size ? (config.rexPath ?? '') : undefined;
      },
      refreshMetadata,
      press,
      selected,
      inspectorRequest,
      initialize,
      applySettings,
      attach,
      detach,
      settled,
      ready: settled,
      getPage: () => page,
      getBank: () => bank,
      setBank: (value: any) => (bank = value),
    };
  }
  ws.on('open', () => {
    ws.send(
      JSON.stringify({
        event: arg('-registerEvent'),
        uuid: arg('-pluginUUID'),
      }),
    );
    ws.send(
      JSON.stringify({
        event: 'getGlobalSettings',
        context: arg('-pluginUUID'),
      }),
    );
    for (const runtime of controllers.values())
      if (runtime.keys.size)
        queue = queue.then(runtime.initialize).catch(() => {});
  });
  function dispatch(e: any) {
    try {
      if (e.event === 'willDisappear') gestures.cancel(e.context);
      if (e.event === 'didReceiveGlobalSettings') {
        try {
          const input: any = boundary.validate(
            'globalSettings',
            e.payload?.settings || {},
          );
          if (![2, 3].includes(input.version) && loadedV2) return;
          const incoming:
            | {
                version: number;
                revision: number;
                shared: {};
                profiles: {
                  rex: {};
                  herdr: {};
                };
              }
            | {
                version: number;
                revision: any;
                shared: {};
                profiles: {
                  [k: string]: {};
                };
              } = preferences.store(input);
          if (
            [2, 3].includes(input.version) &&
            incoming.revision < saved.revision
          )
            return;
          // DeckShep saves its settings when it first starts, so only a new user
          // has none. An upgrade never turns anything on (docs/IDENTITY.md).
          const newUser = !Object.keys(input).length;
          saved = mac && newUser ? acceptMacChoices(incoming) : incoming;
          storeError = '';
          if ([2, 3].includes(input.version)) loadedV2 = true;
          else persist();
          applyAllSettings();
        } catch {
          storeError =
            'Saved profile preferences invalid; keeping the last valid settings';
          for (const runtime of controllers.values()) runtime.render();
        }
        return;
      }
      if (e.event === 'willAppear' || e.event === 'didReceiveSettings') {
        if (e.event === 'didReceiveSettings' && !owners.has(e.context)) return;
        const scope: any = scopeOf(e.payload?.settings),
          prior: any = owners.get(e.context);
        if (prior && prior !== scope) {
          gestures.cancel(e.context);
          getController(prior).detach(e.context);
        }
        if (!scope) {
          owners.delete(e.context);
          emit('setImage', e.context, {
            image: frames.image(PROFILE_SETUP_ERROR),
            target: 0,
          });
          if (e.event === 'willAppear')
            emit('setTitle', e.context, { title: '', target: 0 });
          return;
        }
        const runtime: any = getController(scope);
        owners.set(e.context, scope);
        if (e.event === 'didReceiveSettings' && prior === scope) {
          const k: any = runtime.keys.get(e.context);
          if (k) k.settings = e.payload.settings || {};
          runtime.render();
        } else {
          runtime.attach(e.context, e.payload);
          followRex();
        }
        return;
      }
      const scope: any = owners.get(e.context);
      if (!scope) return;
      const runtime: any = getController(scope);
      if (e.event === 'willDisappear') {
        runtime.detach(e.context);
        owners.delete(e.context);
        followRex();
        return;
      }
      if (scope === 'mac') {
        // Its presses have their own queue, so a slow Rex press cannot delay
        // them or a withdrawn consent.
        if (e.event === 'sendToPlugin') runtime.inspectorRequest(e);
        if (e.event === 'keyDown') runtime.keyDown(e.context);
        if (e.event === 'keyUp') runtime.keyUp(e.context);
        return;
      }
      if (e.event === 'sendToPlugin') {
        // Revocation must invalidate an in-flight App request or Claude answer
        // before its final write; it cannot wait behind that request in the
        // ordinary event queue.
        const consent = {
          'herdr-app': ['preferences'],
          rex: ['preferences', 'desktopAnswersPreview', 'desktopAnswersApply'],
        }[scope as string];
        if (consent?.includes(e.payload?.kind)) {
          void runtime.inspectorRequest(e).catch(() => {});
          return;
        }
        const appearance: any = runtime.keys.get(e.context)?.appearance;
        queue = queue
          .then(() =>
            owners.get(e.context) === scope &&
            runtime.keys.get(e.context)?.appearance === appearance
              ? runtime.inspectorRequest(e)
              : undefined,
          )
          .catch(() => {});
        return;
      }
      if (e.event === 'keyUp') gestures.up(e.context);
      if (e.event === 'keyDown') {
        const k: any = runtime.keys.get(e.context),
          shown: any = k?.presented,
          display: any = shown
            ? {
                ...shown,
                pressedAt: pressClock(scope),
                setupBusy: runtime.setupBusy,
              }
            : undefined;
        if (k?.loadingAt !== undefined) {
          k.loadingAt = clock();
          runtime.render();
          return;
        }
        if (!shown || informationalActions.has(shown.action)) {
          gestures.cancel(e.context);
          return;
        }
        // Herdr App captures the hold's own target with the face it presented.
        const holdAction: string | null = holdActionOf(shown.action);
        const hold: { action: string } | null =
          scope === 'herdr-app'
            ? (shown.hold ?? null)
            : holdAction && { action: holdAction };
        gestures.down(e.context, hold !== null, (kind) => {
          // Both gestures act on the context presented at key down.
          const pressed: any =
            kind === 'hold' && display ? { ...display, ...hold } : display;
          // Reserve this key appearance before queueing so a second keyDown
          // cannot replay the action after the first one changes the screen.
          k.loadingAt = clock() + LOADING_DELAY_MS;
          queue = queue
            .then(async () => {
              try {
                if (
                  runtime.keys.get(e.context) === k &&
                  owners.get(e.context) === scope
                )
                  await runtime.press(e.context, pressed);
              } finally {
                delete k.loadingAt;
                if (runtime.keys.get(e.context) === k) runtime.render();
              }
            })
            .catch(() => {});
        });
      }
    } catch {}
  }
  ws.on('message', (raw: any) => {
    try {
      dispatch(boundary.parse('hostEvent', raw));
    } catch {}
  });
  ws.on('close', () => dependencies.onClose?.());
  ws.on('error', () => dependencies.onError?.());
  schedule(() => {
    for (const runtime of controllers.values())
      if (!['herdr-app', 'mac'].includes(runtime.scope) && runtime.keys.size)
        void runtime.refresh();
    followRex();
  }, 2000);
  if (dependencies.experimentalHerdrApp === true)
    schedule(() => {
      const app = controllers.get('herdr-app');
      if (app?.keys.size) void app.refresh();
    }, 750);
  if (mac) schedule(() => void controllers.get('mac')?.refresh(), 1500);
  schedule(() => {
    for (const runtime of controllers.values())
      if (runtime.keys.size) runtime.render();
  }, 250);
  return {
    controllers,
    getController,
    settled,
    receive: (event: any) => {
      try {
        dispatch(boundary.validate('hostEvent', event));
      } catch {}
    },
  };
}
module.exports = { createApplication };

export { createApplication };
