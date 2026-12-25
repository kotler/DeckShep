import { sameNavigationTarget } from '../domain/navigation';
import type { AgentSnapshot } from '../domain/types';
import { setTimeout as pause } from 'node:timers/promises';

type Settings = NonNullable<AgentSnapshot['rexSettings']>;
interface Focus {
  source: object;
  visibility: number;
  agent: AgentSnapshot;
}
interface Options {
  currentFocus(): Focus | undefined;
  read(source: object, agent: AgentSnapshot): Promise<Settings>;
  published(agent: AgentSnapshot, values: Settings): void;
  clock(): number;
}
interface Observation extends Focus {
  entry: AgentSnapshot;
  values: Settings;
  readAt: number;
  pending?: { promise: Promise<void>; retire(): void };
}

function eligible(agent: AgentSnapshot) {
  if (!agent.rexSettings || !['codex', 'claude-code'].includes(agent.app))
    return false;
  return (
    ['idle', 'done', 'error', 'working'].includes(agent.state) ||
    (agent.app === 'claude-code' && agent.state === 'unknown' && !agent.chatId)
  );
}

function matches(record: Observation, focus: Focus) {
  const start = record.agent,
    live = focus.agent;
  return (
    record.source === focus.source &&
    record.visibility === focus.visibility &&
    sameNavigationTarget(start, live) &&
    start.cwd === live.cwd &&
    start.state === live.state &&
    (start.app !== 'codex' ||
      (start.chatId === live.chatId &&
        (start.state !== 'working' || start.statusAt === live.statusAt)))
  );
}

function retainMode(record: Observation, values: Settings, now: number) {
  // Only the caption survives a torn read of the same process. A press
  // requires its own fresh view evidence (ADR 0002).
  if (values.viewHash) record.readAt = now;
  else if (
    values.process &&
    values.process === record.values.process &&
    now - record.readAt < 4500
  )
    values.plan = record.values.plan;
}

export class RexSettingsObservations {
  #record?: Observation;

  constructor(private readonly options: Options) {}

  clear() {
    const record = this.#record;
    if (!record) return;
    this.#record = undefined;
    if (record.entry.rexSettings === record.values)
      record.entry.rexSettings = {};
    record.pending?.retire();
  }

  observe(focus: Focus | undefined): Promise<void> {
    if (!focus || !eligible(focus.agent)) {
      this.clear();
      return Promise.resolve();
    }
    if (!this.#record || !matches(this.#record, focus)) {
      this.clear();
      // Roster entries can change in place while a native read is pending.
      this.#record = {
        ...focus,
        agent: { ...focus.agent },
        entry: focus.agent,
        values: {},
        readAt: 0,
      };
    }
    const record = this.#record;
    record.entry = focus.agent;
    focus.agent.rexSettings = record.values;
    if (record.pending) return record.pending.promise;

    let retire!: () => void;
    const retired = new Promise<void>((resolve) => {
      retire = resolve;
    });
    const promise = Promise.race([
      retired,
      this.#read(record, { ...focus.agent }),
    ]);
    record.pending = { promise, retire };
    return promise;
  }

  async #read(record: Observation, agent: AgentSnapshot) {
    try {
      let values = await this.options.read(record.source, agent);
      let focus = this.#currentFocus(record);
      if (!focus) return;
      if (
        agent.app === 'codex' &&
        record.readAt === 0 &&
        values.process &&
        !values.viewHash &&
        values.why === 'view-unreadable'
      ) {
        // The first prompt can repaint during Rex's snapshot reads. Recover
        // one passive observation; never reuse a digest or repeat an input.
        await pause(50);
        focus = this.#currentFocus(record);
        if (!focus) return;
        values = await this.options.read(record.source, { ...focus.agent });
        focus = this.#currentFocus(record);
        if (!focus) return;
      }
      retainMode(record, values, this.options.clock());
      record.values = values;
      record.entry = focus.agent;
      this.options.published(focus.agent, values);
    } finally {
      record.pending = undefined;
    }
  }

  #currentFocus(record: Observation) {
    if (this.#record !== record) return;
    const focus = this.options.currentFocus();
    if (!focus || !eligible(focus.agent) || !matches(record, focus)) {
      this.clear();
      return;
    }
    return focus;
  }

  /** Codex's Mode key changed the footer, so read it again at once. */
  modeChanged(target: AgentSnapshot | undefined, action: string): boolean {
    const record = this.#record;
    if (
      !record ||
      !target ||
      action !== 'plan' ||
      !sameNavigationTarget(record.agent, target) ||
      record.agent.chatId !== target.chatId
    )
      return false;
    this.clear();
    this.#record = { ...record, pending: undefined, values: {}, readAt: 0 };
    // Stop exposing the pre-press digest before rediscovery can repaint.
    const focus = this.options.currentFocus();
    if (focus && matches(record, focus)) {
      this.#record.entry = focus.agent;
      focus.agent.rexSettings = this.#record.values;
    }
    return true;
  }
}
