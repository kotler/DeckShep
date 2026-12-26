import { appProvider } from '../domain/app-navigation';
import type {
  AppPaneStatus,
  AppSelectionSnapshot,
} from '../domain/app-selection';
import type { Config } from '../domain/types';
import type { CoreListingPort } from '../terminals/herdr-app/core-status';

export type CoreFactory = (config: Config) => CoreListingPort | null;

function uniqueByAddress<T>(rows: T[], address: (row: T) => string) {
  const unique = new Map<string, T | null>();
  for (const row of rows) {
    const key = address(row);
    unique.set(key, unique.has(key) ? null : row);
  }
  return unique;
}

/** ADR 0008. A label belongs to one observation, never to a press or a roster. */
export class HerdrApproval {
  #reader?: CoreListingPort;
  #pending?: symbol;
  #revision = 0;
  #approved = new Map<string, ReturnType<typeof appProvider>>();
  count?: number;

  invalidate() {
    this.#revision++;
    this.#approved.clear();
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
      this.#approved.get(pane.target.terminal) ===
        appProvider(pane.reportedApp) &&
      this.#reader?.connected === true
    );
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
    const pending = (this.#pending = Symbol());
    try {
      const reader = (this.#reader ??= factory(config) ?? undefined);
      if (!reader) return;
      const terminals = await reader.listing();
      if (
        pending !== this.#pending ||
        revision !== this.#revision ||
        !reader.connected ||
        !current()
      )
        return;
      this.count = terminals.length;
      const panes = uniqueByAddress(
        snapshot.panes,
        (pane) => pane.target.terminal,
      );
      for (const [address, row] of uniqueByAddress(
        terminals,
        (row) => row.address,
      )) {
        const pane = panes.get(address);
        if (!row || !pane || !/^t[1-9][0-9]*$/.test(address)) continue;
        const provider = appProvider(pane.reportedApp);
        if (
          provider &&
          pane.reportedStatus?.toLowerCase() === 'blocked' &&
          row.state === 'blocked' &&
          row.kind === 'permission' &&
          appProvider(row.app) === provider
        )
          this.#approved.set(address, provider);
      }
      if (this.#approved.size) redraw();
    } catch {
      if (pending === this.#pending) this.retire();
    } finally {
      if (pending === this.#pending) this.#pending = undefined;
    }
  }
}
