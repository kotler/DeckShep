import type { ReplyAction, RexAction } from '../domain/chat-replies';
import { selectionId } from '../domain/window-roster';
import type {
  TerminalApp,
  WindowApp,
  WindowObservation,
  WindowRef,
} from '../domain/window-roster';
import type { GuardContext } from '../guards/pipeline';
import type { ReplyPort, WindowPort } from './window-controller';

export interface TerminalSource {
  terminal: TerminalApp;
  readonly replies?: ReplyPort<ReplyAction | RexAction>;
  readonly busy: boolean;
  /** It can say which agent is in front, so a request is worth following. */
  readonly reportsFront?: boolean;
  /** Asks for one read before the next timer. */
  due?(): boolean;
  readonly epoch: number;
  /** This build of the app cannot be looked up, so it never counts as quit. */
  readonly untraceable?: boolean;
  /** A press's snapshot ends this source's older reads, so it need not wait. */
  readonly replacesReads?: true;
  /** Retire the old endpoint immediately when consent or home changes. */
  configure(): boolean;
  retire(): void;
  snapshot(
    press?: GuardContext,
    target?: WindowRef,
  ): Promise<WindowObservation>;
  focus(
    target: WindowRef,
    beforeWrite: (active?: string | null) => void,
    press: GuardContext,
    check: () => void,
  ): Promise<void | 'requested'>;
}

interface Reading {
  epoch?: number;
  view?: WindowObservation;
  pending?: Promise<boolean>;
  /** Only the newest read may publish. */
  latest?: Promise<boolean>;
  started?: number;
  /** How long the read may take before its slots count as unavailable. */
  grace?: number;
  order?: number;
}

function unavailable(view?: WindowObservation): WindowObservation {
  return {
    instance: 'mac',
    groupByApp: view?.groupByApp ?? false,
    active: null,
    agents: [],
    windows: new Set(),
    live: new Set(),
    focusable: new Set(),
    unmatched: 0,
    uncertain: new Set([...(view?.windows ?? []), ...(view?.uncertain ?? [])]),
  };
}

/** Each reader publishes independently. A press replaces its own reader's
 * background read where it can, and otherwise waits for it. */
export class MacWindowPort implements WindowPort {
  readonly scope = 'mac';
  readonly keepsDot = true;
  readonly longTitles = true;
  readonly sorts = true;
  readonly localLayout = true;
  readonly reopens = true;
  readonly #desktop: Reading = {};
  readonly #sources = new Map<TerminalSource, Reading>();
  #publish?: (view: WindowObservation) => void;
  #sequence = 0;
  #following?: NodeJS.Timeout;
  #front = 0;
  constructor(
    private readonly desktop: WindowPort,
    private readonly terminals: TerminalSource[],
    private readonly grouped: () => boolean,
    private readonly now: () => number,
    private readonly hasQuit?: (app: TerminalApp) => Promise<boolean>,
    private readonly inside: Record<
      TerminalApp,
      { on(): boolean; save(on: boolean): void }
    > = {
      rex: { on: () => false, save() {} },
      herdr: { on: () => false, save() {} },
    },
  ) {}
  get addresses() {
    return this.desktop.addresses;
  }
  get generation() {
    return this.desktop.generation;
  }
  get revision() {
    return this.desktop.revision;
  }
  get confirmWithin() {
    return this.desktop.confirmWithin;
  }
  #repliesFor(target: WindowRef) {
    const owner = this.#owner(target);
    if (owner) return this.#sources.has(owner) ? owner.replies : undefined;
    if (target.stableId === 'rex' || target.stableId === 'herdr') return;
    return this.desktop.replies;
  }
  get dictation() {
    return this.desktop.dictation;
  }
  readonly replies: ReplyPort<ReplyAction | RexAction> = {
    keys: (target, state, front) =>
      this.#repliesFor(target)?.keys(target, state, front) ?? [],
    press: async (...args) => {
      const port = this.#repliesFor(args[0]);
      if (!port) throw Error('Source disabled');
      const result = await port.press(...args);
      const owner = this.#owner(args[0]);
      if (owner && this.#sources.has(owner)) this.pollTerminals(owner.terminal);
      return result;
    },
    needs: (target) => this.#repliesFor(target)?.needs?.(target),
    listen: (changed) => {
      this.desktop.replies?.listen(changed);
      for (const source of this.terminals)
        source.replies?.listen(() => this.#publish?.(this.#combined()));
    },
  };
  toggleGroups(expected: boolean, check: () => void) {
    this.desktop.toggleGroups(expected, check);
  }
  groupInside(app: WindowApp, on: boolean, check: () => void) {
    if (app !== 'rex' && app !== 'herdr') throw Error('Nothing to group');
    check();
    // A row opened before its second session can already have it saved.
    if (this.inside[app].on() !== on) this.inside[app].save(on);
  }

  retireTerminals() {
    clearTimeout(this.#following);
    for (const source of this.#sources.keys()) source.retire();
    // Replace pending readings and retain their slots as unavailable.
    this.configure();
  }

  configure() {
    let changed = false;
    for (const source of this.terminals) {
      const previous = this.#sources.get(source);
      if (!source.configure()) {
        if (this.#sources.delete(source)) changed = true;
      } else if (previous?.epoch !== source.epoch) {
        this.#sources.set(source, {
          epoch: source.epoch,
          view: previous && unavailable(previous.view),
        });
        changed = true;
      }
    }
    if (changed) this.#publish?.(this.#combined());
  }
  #combined(updated?: Reading): WindowObservation {
    const desktop = this.#desktop.view ?? unavailable();
    const views = [this.#desktop, ...this.#sources.values()];
    const current = views.find((r) => r.order === this.#front)?.view;
    const all = views.flatMap((r) => r.view ?? []);
    const union = (
      key: 'windows' | 'focusable' | 'live' | 'uncertain' | 'seen',
    ) => new Set(all.flatMap((v) => [...(v[key] ?? [])]));
    return {
      ...desktop,
      groupByApp: this.grouped(),
      nestedApps: new Set(
        (['rex', 'herdr'] as const).filter((app) => this.inside[app].on()),
      ),
      active: current?.active ?? null,
      shown: current?.shown,
      agents: all.flatMap((v) => v.agents),
      displayed: new Map(all.flatMap((v) => [...(v.displayed ?? [])])),
      windows: union('windows'),
      focusable: union('focusable'),
      live: union('live'),
      uncertain: union('uncertain'),
      seen: union('seen'),
      // Another source's poll cannot prove two seconds of uninterrupted viewing.
      cached: new Set(
        views.flatMap((r) => [
          ...((r === updated ? r.view?.cached : r.view?.windows) ?? []),
        ]),
      ),
    };
  }

  listen(publish: (view: WindowObservation) => void) {
    this.#publish = publish;
  }

  /** A failed read alone can be a slow or restarting app. */
  async #quit({ view }: Reading, source?: TerminalSource) {
    if (!source || source.untraceable) return false;
    if (!view?.windows.size && !view?.uncertain?.size) return false;
    return (await this.hasQuit?.(source.terminal).catch(() => false)) ?? false;
  }

  #read(
    r: Reading,
    source?: TerminalSource,
    press?: GuardContext,
    target?: WindowRef,
  ) {
    if (r.pending && !(press && source?.replacesReads)) return r.pending;
    r.started = this.now();
    r.grace = 1500;
    const order = ++this.#sequence;
    const work = source
      ? source.snapshot(press, target)
      : this.desktop.snapshot();
    const reading: Promise<boolean> = work
      .then(
        (view) => {
          if (r.latest !== reading) return false;
          if (source && this.#sources.get(source) !== r) return false;
          r.view = view;
          r.order = order;
          // A slow older foreground observation cannot steal the dot back.
          if (view.active || view.shown)
            this.#front = Math.max(this.#front, order);
          return true;
        },
        async () => {
          const quit = await this.#quit(r, source);
          // Nothing is left to wait for, so the keys become gaps.
          if (r.latest === reading)
            r.view = unavailable(quit ? undefined : r.view);
          return false;
        },
      )
      .finally(() => {
        if (r.latest === reading) r.pending = undefined;
      });
    r.pending = r.latest = reading;
    return reading;
  }

  pollDue() {
    for (const [source, { pending }] of this.#sources)
      if (!pending && source.due?.()) this.pollTerminals(source.terminal);
  }

  pollTerminals(terminal?: TerminalApp) {
    this.configure();
    if (!this.#sources.size) return;
    // Check each terminal on its own tick. Two missed Herdr ticks or one
    // missed Rex tick exceed the 1.5 s grace period for an outstanding read.
    const scheduled = [...this.#sources].filter(
      ([source]) => !terminal || terminal === source.terminal,
    );
    for (const reading of [
      this.#desktop,
      ...scheduled.map(([, reading]) => reading),
    ]) {
      if (
        reading.pending &&
        this.now() - reading.started! >= reading.grace! &&
        reading.view?.agents.length
      ) {
        reading.view = unavailable(reading.view);
        this.#publish?.(this.#combined());
      }
    }
    for (const [source, reading] of scheduled) this.#poll(source, reading);
  }

  #poll(source: TerminalSource, reading: Reading) {
    if (source.busy || reading.pending) return;
    const read = this.#read(reading, source);
    void read.then(() => {
      if (this.#sources.get(source) === reading && reading.latest === read)
        this.#publish?.(this.#combined(reading));
    });
  }

  /** The terminal reported a change. A read under way can have missed it, so
   * another follows. It starts between two ticks, so it gets a whole one. */
  async terminalChanged(terminal: TerminalApp) {
    this.configure();
    const source = this.terminals.find((s) => s.terminal === terminal);
    const reading = source && this.#sources.get(source);
    if (!reading) return;
    await reading.pending;
    if (this.#sources.get(source) !== reading) return;
    if (source.busy || reading.pending) return;
    this.#poll(source, reading);
    reading.grace = 2000;
    await reading.pending;
  }

  async snapshot() {
    const ok = await this.#read(this.#desktop);
    if (!this.#sources.size && !ok) throw Error('Desktop unavailable');
    return this.#combined(this.#desktop);
  }

  #owner(target: WindowRef) {
    return this.terminals.find((s) => s.terminal === target.stableId);
  }

  /** Bypass the desktop read queue only while composing independent sources. */
  get recheck() {
    return this.#sources.size ? this.#recheck.bind(this) : undefined;
  }

  async #recheck(target: WindowRef, press?: GuardContext) {
    const owner = this.#owner(target);
    const r = owner ? this.#sources.get(owner) : this.#desktop;
    if (!r) return false;
    const deadline = (press?.pressedAt ?? this.now()) + 2000;
    const read = async () => {
      // A passive observation is never the press's fresh evidence.
      while (r.pending && !(press && owner?.replacesReads)) await r.pending;
      if (this.now() > deadline || (owner && this.#sources.get(owner) !== r))
        return false;
      const ok = await this.#read(r, owner, press, target);
      if (owner && this.#sources.get(owner) !== r) return false;
      this.#publish?.(this.#combined(r));
      return ok && !!r.view?.focusable.has(selectionId(target));
    };
    let timer: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([
        read(),
        new Promise<false>((resolve) => {
          timer = setTimeout(
            () => resolve(false),
            Math.max(0, deadline - this.now()),
          );
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }
  #terminalInFront(): string | null {
    const views = [...this.#sources.values()];
    return views.find((r) => r.order === this.#front)?.view?.active ?? null;
  }
  async focus(
    target: WindowRef,
    beforeWrite: (active?: string | null) => void,
    press: GuardContext,
    check: () => void,
  ) {
    const source = this.#owner(target);
    if (!source)
      return this.desktop.focus(
        target,
        // The desktop reader cannot name a terminal that is in front.
        (active) => beforeWrite(active ?? this.#terminalInFront()),
        press,
        check,
      );
    const reading = this.#sources.get(source);
    if (!reading) throw Error('Source disabled');
    const outcome = await source.focus(target, beforeWrite, press, check);
    if (outcome === 'requested' && source.reportsFront)
      this.#follow(source, reading, selectionId(target));
    return outcome;
  }

  /** The app comes forward a moment after it accepts a request. Read again until
   * it reports the agent in front, so the dot need not wait for the next tick. */
  #follow(source: TerminalSource, reading: Reading, id: string) {
    clearTimeout(this.#following);
    const waits = [150, 250, 400];
    const next = () => {
      const wait = waits.shift();
      if (wait === undefined) return;
      this.#following = setTimeout(() => {
        // A hidden profile or changed settings end the reading.
        if (this.#sources.get(source) !== reading) return;
        const { view, pending } = reading;
        if (view?.active === id || view?.shown === id) return;
        this.#poll(source, reading);
        // This read starts between two ticks, so it gets a whole one.
        if (!pending) reading.grace = 2000;
        next();
      }, wait);
      this.#following.unref();
    };
    next();
  }
}
