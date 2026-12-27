import { createHash } from 'node:crypto';
import * as path from 'node:path';
import {
  appProvider,
  appRoster,
  appViewKey,
  destinationName,
  paneKey,
} from '../domain/app-navigation';
import type {
  AppFocusContext,
  AppFocusState,
} from '../domain/app-focus-request';
import type { AppPaneStatus } from '../domain/app-selection';
import type { Config } from '../domain/types';
import {
  selectionId,
  type WindowActivity,
  type WindowAgent,
  type WindowObservation,
  type WindowRef,
} from '../domain/window-roster';
import { AppFocusAuthority } from '../guards/app-focus-request';
import type { GuardContext } from '../guards/pipeline';
import type { AppFocusBackendFactory } from './herdr-app-backend';
import { HerdrAppSource, type AppSourceStamp } from './herdr-app-source';
import type { MacPanelPreferences } from './mac-inspector';
import { appSocket } from '../terminals/herdr-app/endpoint';
import { HerdrApproval, type CoreFactory } from './herdr-approval';
import type { TerminalSource } from './mac-window-port';

const opaque = (key: string) =>
  createHash('sha256').update(key).digest('base64url');
const states = new Map<string, WindowActivity['state']>([
  ['idle', 'ready'],
  ['ready', 'ready'],
  ['working', 'working'],
  ['blocked', 'question'],
  ['done', 'done'],
  ['error', 'error'],
]);

/** The Mac profile owns this connection and authority. No fallback reader can
 * supply a pane or a process identity when publisher verification fails. */
export class MacHerdr implements TerminalSource {
  readonly terminal = 'herdr';
  readonly #authority: AppFocusAuthority;
  readonly #source: HerdrAppSource;
  #settings = '';
  readonly #core = new HerdrApproval();
  #socket = '';
  epoch = 0;
  get reportsFront() {
    return !!this.front;
  }
  get busy() {
    return !!this.#request;
  }
  #stamp?: AppSourceStamp;
  #panes = new Map<string, AppPaneStatus>();
  #activity = new Map<string, WindowActivity>();
  /** When each finished reply was first seen, as Herdr gives no time. Outlives
   * `retire`, because a look at another profile does not restart the wait. */
  #finished = new Map<string, number>();
  #sequence = 0;
  #request?: { current(): AppFocusState; consume(): void };

  constructor(
    base: Config,
    backend: AppFocusBackendFactory,
    private readonly preferences: () => MacPanelPreferences,
    private readonly now: () => number,
    private readonly front?: (pid: number) => Promise<boolean>,
    private readonly raise?: (app: string) => Promise<void>,
    private readonly wallClock: () => number = Date.now,
    private readonly labels?: {
      config(): Config;
      factory: CoreFactory;
      redraw(): void;
    },
  ) {
    this.#authority = new AppFocusAuthority(
      () => {
        if (!this.#request) throw Error('Request stale');
        return this.#request.current();
      },
      now,
      () => {
        if (!this.#request) throw Error('Request stale');
        this.#request.consume();
      },
    );
    this.#source = new HerdrAppSource({
      backend,
      authority: this.#authority,
      config: () => ({
        ...base,
        backend: 'herdr-app',
        allowClipboardFocus: false,
        bringToFront: false,
        claude: { ...base.claude, enabled: false },
        herdrApp: {
          home: this.#home(),
          focusRequestEnabled: preferences().macHerdrFocusRequestEnabled,
          coreSocketPath: '',
          readbackEnabled: false,
          inputEnabled: false,
        },
      }),
      changed: (change) => {
        if (change.kind === 'observed') {
          if (this.#socket)
            this.#core.observe(change.snapshot, this.#source.stamp);
        } else {
          this.#stamp = undefined;
          this.#core.retire();
        }
      },
    });
  }

  retire() {
    this.epoch++;
    this.#source.retire();
    this.#panes.clear();
    this.#activity.clear();
  }

  /** Without a saved folder, the one that Herdr App itself uses by default. */
  #home() {
    return this.preferences().macHerdrAppHome || path.dirname(appSocket());
  }

  showsApproval(agent: WindowAgent) {
    return (
      this.#core.shows(this.#panes.get(agent.id)) &&
      !!this.#stamp &&
      this.#source.matches(this.#stamp) &&
      // A request that has been seen keeps its word but loses its alert.
      [null, this.#activity.get(agent.id)?.attentionId].includes(
        agent.attentionId,
      )
    );
  }

  // Compare the socket paths the App clients actually use. The same folder
  // can be saved with a trailing slash in just one profile.
  #coreConfig() {
    const config = this.labels?.config();
    const app = config?.herdrApp;
    return app?.readbackEnabled &&
      app.coreSocketPath &&
      app.home &&
      appSocket({ appHome: app.home }) === appSocket({ appHome: this.#home() })
      ? config
      : undefined;
  }

  configure() {
    const { macShowHerdrAgents, macHerdrFocusRequestEnabled } =
      this.preferences();
    const socket = macShowHerdrAgents
      ? (this.#coreConfig()?.herdrApp?.coreSocketPath ?? '')
      : '';
    if (socket !== this.#socket) {
      this.#socket = socket;
      this.#core.retire();
    }
    const settings = macShowHerdrAgents
      ? JSON.stringify([this.#home(), macHerdrFocusRequestEnabled])
      : '';
    if (settings !== this.#settings) {
      this.#settings = settings;
      this.retire();
    }
    return !!settings;
  }

  #status(id: string, pane: AppPaneStatus): WindowActivity {
    const state =
      states.get(pane.reportedStatus?.toLowerCase() ?? '') ?? 'unknown';
    const last = this.#activity.get(id);
    if (last?.state === state) return last;
    return state === 'question' || state === 'done' || state === 'error'
      ? { state, attentionId: String(++this.#sequence) }
      : { state, attentionId: null };
  }

  async snapshot(press?: GuardContext): Promise<WindowObservation> {
    if (!this.configure() || this.#request) throw Error('App unavailable');
    const source = this.#source;
    if (press) {
      const stamp = this.#stamp;
      if (!stamp || !source.matches(stamp)) throw Error('App changed');
      const remaining = Math.floor(1000 - (this.now() - press.pressedAt!));
      if (remaining <= 0) throw Error('Request expired');
      const fresh = await source.readForPress(
        stamp.sourceId,
        AbortSignal.timeout(remaining),
      );
      if (
        !source.matches(stamp) ||
        fresh.endpointGeneration !== stamp.endpointGeneration
      )
        throw Error('App changed');
      this.#core.invalidate();
      source.accept(stamp.sourceId, fresh);
    } else await source.poll();
    const snapshot = source.snapshot,
      stamp = source.stamp;
    if (!snapshot || !source.verified) throw Error('App unavailable');
    const pid = source.portForPress(stamp.sourceId).peerPid;
    const front =
      pid && this.front ? await this.front(pid).catch(() => false) : false;
    if (!source.matches(stamp) || snapshot !== source.snapshot)
      throw Error('App changed');
    this.#stamp = stamp;
    const panes = new Map<string, AppPaneStatus>();
    const activity = new Map<string, WindowActivity>();
    const finished = new Map<string, number>();
    const selected = paneKey(snapshot.selected);
    const requestDisabled = !this.preferences().macHerdrFocusRequestEnabled;
    let shown: string | undefined;
    const agents = appRoster([], snapshot, snapshot.selected).occupied.map(
      (pane): WindowAgent => {
        const key = paneKey(pane.target);
        const id = 'herdr/' + opaque(key);
        if (key === selected) shown = id;
        panes.set(id, pane);
        const status = this.#status(id, pane);
        activity.set(id, status);
        const doneAt =
          status.state === 'done'
            ? (this.#finished.get(id) ?? this.wallClock())
            : undefined;
        if (doneAt !== undefined) finished.set(id, doneAt);
        const provider =
          appProvider(pane.reportedApp) === 'codex' ? 'codex' : 'claude';
        return {
          ...status,
          doneAt,
          provider,
          id,
          terminal: this.terminal,
          surface: 'chat',
          binding: opaque(JSON.stringify([stamp, provider])),
          // A rename invalidates a displayed destination, not a seen reply.
          pressStamp: opaque(destinationName(pane)),
          viewStamp: opaque(selected),
          project: pane.name || pane.folderName || destinationName(pane),
          folder: pane.folderName,
          place: {
            id: 'herdr/' + opaque(pane.target.space),
            name: pane.spaceName?.trim() || pane.folderName,
          },
          members: [id],
          requestDisabled,
        };
      },
    );
    this.#panes = panes;
    this.#activity = activity;
    this.#finished = finished;
    const config = !press && this.#socket && this.#coreConfig();
    if (
      config &&
      this.labels &&
      agents.some((agent) => agent.state === 'question')
    )
      void this.#core.refresh(
        config,
        this.labels.factory,
        snapshot,
        () =>
          source.matches(stamp) &&
          snapshot === source.snapshot &&
          this.#coreConfig()?.herdrApp?.coreSocketPath === this.#socket,
        this.labels.redraw,
      );
    const ids = new Set(panes.keys());
    return {
      instance: 'mac',
      groupByApp: false,
      agents,
      windows: ids,
      focusable: ids,
      live: ids,
      active: front ? (shown ?? null) : null,
      displayed: new Map(shown ? [['herdr', shown]] : []),
      unmatched: 0,
    };
  }

  async focus(
    target: WindowRef,
    beforeWrite: () => void,
    press: GuardContext,
    check: () => void,
  ) {
    const pane = this.#panes.get(selectionId(target)),
      stamp = this.#stamp,
      snapshot = this.#source.snapshot;
    if (
      this.#request ||
      !pane ||
      !stamp ||
      !snapshot ||
      target.instance !== 'mac'
    )
      throw Error('Request stale');
    const context: AppFocusContext = {
      ...stamp,
      scope: 'herdr-app',
      control: 'requestFocus',
      generation: stamp.sourceId,
      backendKey: 'mac/herdr',
      appearance: press.appearance!,
      visibility: press.visibility,
      page: press.page,
      stamp: press.stamp,
      armedAt: press.armedAt,
      pressedAt: press.pressedAt!,
      target: pane.target,
      // Next and Attention have already resolved across apps in WindowController.
      // The native sender must see the same selection and entire App ranking.
      conditions: {
        action: 'tile',
        provider: appProvider(pane.reportedApp),
        name: destinationName(pane),
        reason: null,
        appSelection: paneKey(snapshot.selected),
        effectiveSelection: paneKey(snapshot.selected),
        macView: appViewKey(snapshot),
      },
    };
    let writes = 0;
    this.#request = {
      // One Mac permit covers the request. Each effect has its own App lease.
      consume: () => {
        if (!writes++) beforeWrite();
      },
      current: () => {
        check();
        if (
          !this.configure() ||
          !this.#source.matches(stamp) ||
          snapshot !== this.#source.snapshot
        )
          throw Error('Request stale');
        return {
          ...context,
          visible: true,
          setupBusy: false,
          focusRequestEnabled: this.preferences().macHerdrFocusRequestEnabled,
        };
      },
    };
    try {
      const port = this.#source.portForPress(stamp.sourceId);
      const permit = this.#authority.issue(context);
      const remaining = Math.ceil(1000 - (this.now() - context.pressedAt));
      if (remaining <= 0) throw Error('Request expired');
      await port.deliver(
        { kind: 'requestFocus' },
        permit,
        AbortSignal.timeout(remaining),
      );
      // Herdr accepted the pane. The same press may now show that same app.
      const app = port.peerApp;
      if (this.raise && app) {
        const lease = this.#authority.begin(this.#authority.issue(context));
        lease.consume(port.peerKey, port.recordKey, port.generation);
        await this.raise(app);
      }
      return 'requested' as const;
    } finally {
      this.#request = undefined;
    }
  }
}
