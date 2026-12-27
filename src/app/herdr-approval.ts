import { createHash } from 'node:crypto';
import { appProvider } from '../domain/app-navigation';
import {
  LOCAL_TERMINAL,
  type AppPaneStatus,
  type AppSelectionSnapshot,
} from '../domain/app-selection';
import type { Config } from '../domain/types';
import type { AppSourceStamp } from './herdr-app-source';
import {
  CORE_READ_MS,
  type CoreListingPort,
  type CoreStatus,
} from '../terminals/herdr-app/core-status';

export type CoreFactory = (config: Config) => CoreListingPort | null;

function uniqueByAddress<T>(rows: T[], address: (row: T) => string) {
  const unique = new Map<string, T | null>();
  for (const row of rows) {
    const key = address(row);
    unique.set(key, unique.has(key) ? null : row);
  }
  return unique;
}

function approvalLabels(
  snapshot: AppSelectionSnapshot,
  terminals: CoreStatus[],
) {
  const approved = new Map<string, ReturnType<typeof appProvider>>();
  const panes = uniqueByAddress(snapshot.panes, (pane) => pane.target.terminal);
  for (const [address, row] of uniqueByAddress(
    terminals,
    (row) => row.address,
  )) {
    const pane = panes.get(address);
    if (!row || !pane || !LOCAL_TERMINAL.test(address)) continue;
    const provider = appProvider(pane.reportedApp);
    if (
      provider &&
      pane.reportedStatus?.toLowerCase() === 'blocked' &&
      row.state === 'blocked' &&
      row.kind === 'permission' &&
      appProvider(row.app) === provider
    )
      approved.set(address, provider);
  }
  return approved;
}

/** ADR 0008. A label belongs to one observation, never to a press or a roster. */
export class HerdrApproval {
  #reader?: CoreListingPort;
  #pending?: symbol;
  #revision = 0;
  #observation = '';
  #proof?: {
    approved: ReturnType<typeof approvalLabels>;
    until: number;
    dispose(): void;
  };
  count?: number;

  // An identical poll may keep completed evidence, never a pending result.
  // Include the entire ordered App view and source, including the selection.
  observe(snapshot: AppSelectionSnapshot, stamp: AppSourceStamp) {
    this.#revision++;
    const key = createHash('sha256')
      .update(JSON.stringify([stamp, snapshot]))
      .digest('hex');
    if (key !== this.#observation || !this.#reader?.connected) this.#clear();
    this.#observation = key;
  }

  #clear() {
    this.#proof?.dispose();
    this.#proof = undefined;
  }

  invalidate() {
    this.#revision++;
    this.#clear();
  }

  retire() {
    this.invalidate();
    this.#reader?.close();
    this.#reader = undefined;
    this.#pending = undefined;
    this.count = undefined;
  }

  shows(pane: AppPaneStatus | undefined) {
    return (
      !!pane &&
      pane.reportedStatus?.toLowerCase() === 'blocked' &&
      !!this.#proof &&
      performance.now() < this.#proof.until &&
      this.#proof.approved.get(pane.target.terminal) ===
        appProvider(pane.reportedApp) &&
      this.#reader?.connected === true
    );
  }

  #replace(
    approved: ReturnType<typeof approvalLabels>,
    until: number,
    disconnected: AbortSignal | undefined,
    redraw: () => void,
  ) {
    this.#clear();
    const remaining = until - performance.now();
    if (approved.size && remaining > 0) {
      const expire = () => {
        this.#clear();
        redraw();
      };
      const timer = setTimeout(expire, Math.ceil(remaining));
      timer.unref();
      disconnected?.addEventListener('abort', expire, { once: true });
      this.#proof = {
        approved,
        until,
        dispose() {
          clearTimeout(timer);
          disconnected?.removeEventListener('abort', expire);
        },
      };
    }
  }

  async refresh(
    config: Config,
    factory: CoreFactory | undefined,
    snapshot: AppSelectionSnapshot,
    current: () => boolean,
    redraw: () => void,
  ) {
    if (
      !factory ||
      !config.herdrApp?.readbackEnabled ||
      !config.herdrApp.coreSocketPath ||
      this.#pending
    )
      return;
    const revision = this.#revision;
    // Bound the age from the start of this read. App polls never renew it.
    const until = performance.now() + CORE_READ_MS;
    const pending = (this.#pending = Symbol());
    try {
      const reader = (this.#reader ??= factory(config) ?? undefined);
      if (!reader) return;
      const terminals = await reader.listing();
      if (pending !== this.#pending || revision !== this.#revision) return;
      const previous = !!this.#proof;
      if (!reader.connected || !current() || performance.now() >= until) {
        this.#clear();
        if (previous) redraw();
        return;
      }
      this.count = terminals.length;
      this.#replace(
        approvalLabels(snapshot, terminals),
        until,
        reader.disconnected,
        redraw,
      );
      if (previous || this.#proof) redraw();
    } catch {
      if (pending === this.#pending) {
        const previous = !!this.#proof;
        this.retire();
        if (previous) redraw();
      }
    } finally {
      if (pending === this.#pending) this.#pending = undefined;
    }
  }
}
