import os from 'node:os';
import path from 'node:path';
import { configureHooks } from '../agents/codex/configure-hooks';
import { pluginDirectory } from '../platform/paths';
import { UndoStore } from './setup';

const pretty = (text: string | null) =>
  JSON.stringify(text === null ? {} : JSON.parse(text), null, 2);

/** Previews, applies and undoes desktop chat status in Codex's hooks file. */
export class CodexDesktopSetup {
  #pending?: ReturnType<UndoStore['read']> & { enable: boolean };
  readonly #undo: UndoStore;
  constructor(
    private readonly paths = {
      directory: pluginDirectory,
      home: process.env.CODEX_HOME || path.join(os.homedir(), '.codex'),
    },
  ) {
    const state = path.join(paths.directory, 'state');
    this.#undo = new UndoStore({
      settings: path.join(paths.home, 'hooks.json'),
      record: path.join(state, 'codex-setup.json'),
      backup: path.join(state, 'codex-undo.json'),
    });
  }
  preview(enable: boolean): { before: string; after: string } {
    const source = this.#undo.read();
    const plan = configureHooks({ ...this.paths, desktop: enable });
    this.#pending = { ...source, enable };
    return {
      before: pretty(source.original),
      after: JSON.stringify(plan.settings, null, 2),
    };
  }
  apply(): void {
    const pending = this.#pending;
    if (!pending) throw Error('Preview the integration changes first');
    this.#pending = undefined;
    const source = this.#undo.read();
    if (
      source.original !== pending.original ||
      source.record !== pending.record
    )
      throw Error('Settings changed; preview again');
    configureHooks({ ...this.paths, desktop: pending.enable, apply: true });
    this.#undo.save(pending);
  }
  undo(): void {
    this.#undo.restore();
  }
}
