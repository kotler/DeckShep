import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { WindowProvider } from '../domain/window-roster';
import { readOwned, writeOwned } from '../platform/owned-files';
import { parse } from '../schemas';
import { atomic, content } from './setup';

/** The events row three needs, with the seconds each may take. A desktop
 * chat waits up to 30 seconds for a press and Claude in a terminal up to 10
 * minutes. The hook ends both itself. Codex requests are never held, and Codex allows an
 * interrupt 3 seconds. */
const events: Record<WindowProvider, Record<string, number>> = {
  claude: {
    UserPromptSubmit: 5,
    PreToolUse: 5,
    PermissionRequest: 610,
    Stop: 5,
    StopFailure: 5,
    Interrupt: 5,
    SessionEnd: 5,
  },
  codex: {
    UserPromptSubmit: 5,
    PreToolUse: 5,
    Stop: 5,
    Interrupt: 3,
    SessionEnd: 3,
  },
};
const quote = (value: string) => "'" + value.replace(/'/g, "'\\''") + "'";
interface Entry {
  hooks: { type?: string; command?: string }[];
}
type Settings = Record<string, unknown> & { hooks?: Record<string, Entry[]> };

/** The app's settings with DeckShep's control entries added or removed. Every
 * other entry, DeckShep's status entries included, stays as it is. */
export function controlPlan(
  provider: WindowProvider,
  settings: Settings,
  { add, remove }: { add?: string; remove: string[] },
): Settings {
  const result = structuredClone(settings);
  const hooks = result.hooks ?? {};
  if (typeof hooks !== 'object' || Array.isArray(hooks))
    throw Error('Invalid hooks');
  for (const [event, entries] of Object.entries(hooks)) {
    if (
      !Array.isArray(entries) ||
      entries.some((entry) => !Array.isArray(entry?.hooks))
    )
      throw Error('Invalid hook entry; no changes made');
    hooks[event] = entries.flatMap((entry) => {
      const kept = entry.hooks.filter(
        ({ type, command }) =>
          !(type === 'command' && command && remove.includes(command)),
      );
      if (kept.length === entry.hooks.length) return [entry];
      return kept.length ? [{ ...entry, hooks: kept }] : [];
    });
    if (!hooks[event].length && entries.length) delete hooks[event];
  }
  if (add)
    for (const [event, timeout] of Object.entries(events[provider]))
      (hooks[event] ??= []).push({
        hooks: [
          { type: 'command', command: add, timeout } as Entry['hooks'][0],
        ],
      });
  if (Object.keys(hooks).length) result.hooks = hooks;
  else delete result.hooks;
  return result;
}

interface Paths {
  /** The app's file with its hooks. */
  settings: string;
  state: string;
  hook: string;
  socket: string;
}
/** Previews and applies Allow controls for one app. */
export class ControlSetup {
  #pending?: { original: string | null; enable: boolean; after: Settings };
  constructor(
    private readonly provider: WindowProvider,
    private readonly paths: Paths,
  ) {}
  private get record() {
    return path.join(this.paths.state, this.provider + '-controls.json');
  }
  private get command() {
    const { hook, socket } = this.paths;
    return [quote(hook), this.provider, quote(socket)].join(' ');
  }
  private get backups() {
    return path.join(this.paths.state, 'control-backups');
  }
  private saved() {
    try {
      return parse('macControlSetup', readOwned(this.record));
    } catch {
      return undefined;
    }
  }
  private installed(): string | undefined {
    return this.saved()?.command;
  }
  /** Whether the user turned controls on, for this copy of the hook. */
  enabled(): boolean {
    return this.installed() === this.command;
  }
  /** When these hooks were first installed, in epoch milliseconds. An app started
   * earlier cannot have loaded them. Undefined when an app may have loaded them
   * before: after controls were turned off and on, or in an older record. */
  since(): number | undefined {
    return this.saved()?.at;
  }
  /** A copy of the app's file from before a change already had these hooks. */
  private installedBefore(): boolean {
    const command = JSON.stringify(this.command);
    return (
      fs.existsSync(this.backups) &&
      fs
        .readdirSync(this.backups)
        .some(
          (name) =>
            name.startsWith(this.provider + '-') &&
            fs
              .readFileSync(path.join(this.backups, name), 'utf8')
              .includes(command),
        )
    );
  }
  private plan(settings: Settings, enable: boolean): Settings {
    if (enable && !fs.lstatSync(this.paths.hook).isFile())
      throw Error('Control hook unavailable');
    return controlPlan(this.provider, settings, {
      add: enable ? this.command : undefined,
      remove: [this.command, this.installed() ?? this.command],
    });
  }
  /** What the change makes of settings that are not written yet. */
  over(settings: string, enable: boolean): string {
    const parsed = parse('registry', settings) as Settings;
    return JSON.stringify(this.plan(parsed, enable), null, 2);
  }
  preview(enable: boolean): { before: string; after: string } {
    const { settings } = this.paths;
    const original = content(settings);
    const before = (
      original === null ? {} : parse('registry', original)
    ) as Settings;
    const after = this.plan(before, enable);
    this.#pending = { original, enable, after };
    return {
      before: JSON.stringify(before, null, 2),
      after: JSON.stringify(after, null, 2),
    };
  }
  apply(): void {
    const pending = this.#pending;
    if (!pending) throw Error('Preview the hook changes first');
    this.#pending = undefined;
    const { original, enable, after } = pending;
    const { settings } = this.paths;
    // Share the settings mutex with the status setup.
    const lock = settings + '.switchboard-lock';
    fs.mkdirSync(path.dirname(settings), { recursive: true, mode: 0o700 });
    const fd = fs.openSync(lock, 'wx', 0o600);
    try {
      if (content(settings) !== original)
        throw Error('Settings changed; preview again');
      if (original !== null)
        atomic(
          path.join(this.backups, `${this.provider}-${randomUUID()}.json`),
          original,
        );
      // Consent ends before the hooks go, and starts after they are in place.
      if (!enable) fs.rmSync(this.record, { force: true });
      atomic(settings, JSON.stringify(after, null, 2) + '\n');
      if (enable)
        writeOwned(
          this.record,
          {
            schema: 1,
            command: this.command,
            ...(this.installedBefore() ? {} : { at: Date.now() }),
          },
          false,
        );
    } finally {
      fs.closeSync(fd);
      fs.unlinkSync(lock);
    }
  }
}
