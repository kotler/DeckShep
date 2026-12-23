import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { parse } from '../schemas';
import { exec } from '../platform/exec';
import { discoverRex, pluginDirectory } from '../platform/paths';
import { readRexApi } from '../terminals/rex/diagnostics';
import { blockerHelp, type ControlBlocker } from '../domain/blockers';
import {
  claudeVersionNote,
  claudeVersionStatus,
} from '../agents/claude/tested-range';
const configure = require('../agents/claude/configure');
export interface Check {
  id: string;
  ok: boolean;
  reason: string;
}
export interface SetupPaths {
  plugin: string;
  settings: string;
  home: string;
}
export function setupPaths(): SetupPaths {
  return {
    plugin: pluginDirectory,
    home: os.homedir(),
    settings: path.join(
      process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'),
      'settings.json',
    ),
  };
}
function secure(file: string, optional = false): void {
  try {
    const stat = fs.lstatSync(file);
    if (
      !stat.isFile() ||
      stat.isSymbolicLink() ||
      stat.uid !== process.getuid!() ||
      stat.mode & 0o022 ||
      stat.size > 4e6
    )
      throw Error();
  } catch (error) {
    if (!optional || (error as NodeJS.ErrnoException).code !== 'ENOENT')
      throw Error('Unsafe settings or setup record');
  }
}
function content(file: string): string | null {
  secure(file, true);
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
}
function digest(value: string | null): string {
  return crypto
    .createHash('sha256')
    .update(value === null ? '<absent>' : value)
    .digest('hex');
}
function readSetup(paths: SetupPaths) {
  const original = content(paths.settings),
    record = content(path.join(paths.plugin, 'state/claude-setup.json'));
  return {
    original,
    record,
    settings: original === null ? {} : parse('claudeSettings', original),
    saved: record === null ? null : parse('setupRecord', record),
  };
}
function atomic(file: string, data: string | null): void {
  const parent = path.dirname(file);
  if (fs.existsSync(parent)) {
    const stat = fs.lstatSync(parent);
    if (
      !stat.isDirectory() ||
      stat.isSymbolicLink() ||
      stat.uid !== process.getuid!() ||
      stat.mode & 0o022
    )
      throw Error('Unsafe integration directory');
  }
  if (data === null) {
    fs.rmSync(file, { force: true });
    return;
  }
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const temp = file + '.' + crypto.randomUUID();
  try {
    fs.writeFileSync(temp, data, { flag: 'wx', mode: 0o600 });
    fs.renameSync(temp, file);
  } finally {
    fs.rmSync(temp, { force: true });
  }
}
interface Original {
  original: string | null;
  record: string | null;
}
/** The last hook change to one provider, kept on disk until it is undone. */
export class UndoStore {
  #undo?: Original & { after: string; afterRecord: string };
  constructor(
    private readonly files: {
      settings: string;
      record: string;
      backup: string;
    },
  ) {}
  read(): Original {
    return {
      original: content(this.files.settings),
      record: content(this.files.record),
    };
  }
  /** Call after the change, with what the files held before it. */
  save({ original, record }: Original): void {
    const after = this.read();
    const undo = {
      original,
      record,
      after: digest(after.original),
      afterRecord: digest(after.record),
    };
    atomic(this.files.backup, JSON.stringify({ schema: 1, ...undo }));
    this.#undo = undo;
  }
  restore(): void {
    if (!this.#undo) {
      const raw = content(this.files.backup);
      if (!raw) throw Error('No integration change to undo');
      const saved = parse('registry', raw);
      if (
        saved.schema !== 1 ||
        ![saved.original, saved.record].every(
          (item) => item === null || typeof item === 'string',
        ) ||
        ![saved.after, saved.afterRecord].every(
          (item) => typeof item === 'string' && /^[a-f0-9]{64}$/.test(item),
        )
      )
        throw Error('Invalid undo record');
      this.#undo = {
        original: saved.original as string | null,
        record: saved.record as string | null,
        after: saved.after as string,
        afterRecord: saved.afterRecord as string,
      };
    }
    const source = this.read(),
      undo = this.#undo;
    if (
      digest(source.original) !== undo.after ||
      digest(source.record) !== undo.afterRecord
    )
      throw Error(
        'Settings changed after setup; preserve and reconcile them manually',
      );
    // Share the settings mutex with the standalone and old preview helpers.
    const lock = this.files.settings + '.switchboard-lock',
      fd = fs.openSync(lock, 'wx', 0o600);
    try {
      const current = this.read();
      if (
        current.original !== source.original ||
        current.record !== source.record
      )
        throw Error('Settings changed during undo');
      // Restore the settings first; a failed record restoration cannot execute
      // an obsolete hook. The on-disk undo record remains available on failure.
      atomic(this.files.settings, undo.original);
      atomic(this.files.record, undo.record);
      fs.rmSync(this.files.backup, { force: true });
      this.#undo = undefined;
    } finally {
      fs.closeSync(fd);
      fs.unlinkSync(lock);
    }
  }
}
export class IntegrationSetup {
  #pending?: {
    original: string | null;
    record: string | null;
    remove: boolean;
    restoreStatusLine: boolean;
    desktop?: boolean;
  };
  readonly #undo: UndoStore;
  constructor(private readonly paths = setupPaths()) {
    this.#undo = new UndoStore({
      settings: paths.settings,
      record: path.join(paths.plugin, 'state/claude-setup.json'),
      backup: path.join(paths.plugin, 'state/claude-undo.json'),
    });
  }
  preview(
    remove = false,
    restoreStatusLine = false,
    /** Turns desktop chat status on or off, apart from the Rex controls. */
    desktop?: boolean,
  ): { before: string; after: string } {
    const source = readSetup(this.paths);
    if ((remove || desktop === false) && !source.saved)
      throw Error(
        'Setup record unavailable; use the documented manual removal',
      );
    const result = configure.plan(source.settings, source.saved, {
      dir: this.paths.plugin,
      remove,
      restoreStatusLine,
      desktop,
    });
    this.#pending = {
      original: source.original,
      record: source.record,
      remove,
      restoreStatusLine,
      desktop,
    };
    // Only the interactive panel receives the exact diff. Never log it, include
    // it in doctor output, or cache it in Stream Deck global settings.
    return {
      before: JSON.stringify(source.settings, null, 2),
      after: JSON.stringify(result.settings, null, 2),
    };
  }
  apply(): void {
    const pending = this.#pending;
    if (!pending) throw Error('Preview the integration changes first');
    this.#pending = undefined;
    const source = readSetup(this.paths);
    if (
      source.original !== pending.original ||
      source.record !== pending.record
    )
      throw Error('Settings changed; preview again');
    configure.main([
      '--settings',
      this.paths.settings,
      '--plugin-dir',
      this.paths.plugin,
      '--apply',
      ...(pending.remove ? ['--remove'] : []),
      ...(pending.restoreStatusLine ? ['--restore-statusline'] : []),
      ...(pending.desktop === undefined
        ? []
        : [pending.desktop ? '--desktop' : '--remove-desktop']),
    ]);
    this.#undo.save(pending);
    if (pending.remove) this.removeMetadata();
  }
  private removeMetadata(): void {
    const directory = path.join(this.paths.plugin, 'state/claude');
    if (!fs.existsSync(directory)) return;
    const stat = fs.lstatSync(directory);
    if (
      !stat.isDirectory() ||
      stat.isSymbolicLink() ||
      stat.uid !== process.getuid!() ||
      stat.mode & 0o077
    )
      throw Error('Unsafe Claude metadata directory');
    const files = fs.readdirSync(directory).map((name) => {
      if (!/^[1-9][0-9]*\.(?:json|invalid)$/.test(name))
        throw Error(
          'Metadata busy or unrecognized; remove it after hooks finish',
        );
      const file = path.join(directory, name),
        stat = fs.lstatSync(file);
      if (
        !stat.isFile() ||
        stat.isSymbolicLink() ||
        stat.nlink !== 1 ||
        stat.uid !== process.getuid!() ||
        stat.mode & 0o077
      )
        throw Error('Unsafe Claude metadata record');
      return file;
    });
    for (const file of files) fs.unlinkSync(file);
  }
  undo(): void {
    this.#undo.restore();
  }
}
export function herdrSessions(
  home = os.homedir(),
): { path: string; label: string }[] {
  const directory = path.join(home, '.config/herdr/sessions'),
    sessions: { path: string; label: string }[] = [];
  try {
    const parent = fs.lstatSync(directory);
    if (
      !parent.isDirectory() ||
      parent.isSymbolicLink() ||
      parent.uid !== process.getuid!() ||
      parent.mode & 0o022
    )
      return [];
    for (const name of fs.readdirSync(directory)) {
      if (!/^[A-Za-z0-9._-]{1,128}$/.test(name)) continue;
      const dir = path.join(directory, name),
        file = path.join(dir, 'herdr.sock');
      try {
        const d = fs.lstatSync(dir),
          s = fs.lstatSync(file);
        if (
          d.isDirectory() &&
          !d.isSymbolicLink() &&
          d.uid === process.getuid!() &&
          !(d.mode & 0o022) &&
          s.isSocket() &&
          s.uid === process.getuid!() &&
          !(s.mode & 0o077)
        )
          sessions.push({
            path: file,
            label: 'Session ' + (sessions.length + 1),
          });
      } catch {}
    }
  } catch {}
  return sessions;
}
export async function sessionChoices(
  home = os.homedir(),
  ports: {
    list?: typeof herdrSessions;
    open?: (socket: string) => Promise<any>;
  } = {},
) {
  const open =
    ports.open ||
    (async (socket: string) =>
      new (require('../terminals/herdr-tui/rpc').HerdrRpc)(socket, {
        timeout: 700,
      }).connect());
  return Promise.all(
    (ports.list || herdrSessions)(home)
      .slice(0, 32)
      .map(async (session) => {
        let rpc: any;
        try {
          rpc = await open(session.path);
          return {
            ...session,
            label:
              session.label +
              ' · ' +
              rpc.info.version +
              ' / protocol ' +
              rpc.info.protocol,
            verified:
              rpc.info.protocol === 22 &&
              /^0\.9\.5(?:[-+].*)?$/.test(rpc.info.version),
          };
        } catch {
          return {
            ...session,
            label: session.label + ' · unverified (0.9.5 / 22 required)',
            verified: false,
          };
        } finally {
          rpc?.close();
        }
      }),
  );
}
export function sessionChecks(
  sessions: { label: string; verified?: boolean }[],
): Check[] {
  return sessions.map((session, index) => ({
    id: 'herdr-session-' + (index + 1),
    ok: session.verified === true,
    reason: session.label,
  }));
}
async function rexVersion(application: string): Promise<string> {
  const version = (
    await exec(
      '/usr/libexec/PlistBuddy',
      [
        '-c',
        'Print :CFBundleShortVersionString',
        path.join(application, 'Contents/Info.plist'),
      ],
      { timeout: 1500, maxBuffer: 256 },
    )
  ).trim();
  return /^\d+(?:\.\d+){1,3}(?:[-+][A-Za-z0-9.-]+)?$/.test(version)
    ? version
    : 'unknown version';
}
export async function diagnostics({
  home = os.homedir(),
  selected,
  model,
  rex = discoverRex,
  version = rexVersion,
  api = readRexApi,
  blocker = null,
  rexPath,
  paths = setupPaths(),
  online = false,
  herdr = false,
}: {
  home?: string;
  selected?: Record<string, unknown> | null;
  model?: number;
  rex?: typeof discoverRex;
  version?: (application: string) => Promise<string>;
  api?: typeof readRexApi;
  rexPath?: string;
  paths?: SetupPaths;
  online?: boolean;
  /** Herdr is outside the Rex-only release; only its own profile probes it. */
  herdr?: boolean;
  /** Why the selected agent's row 3 keys are unavailable, when known. */
  blocker?: ControlBlocker | null;
} = {}): Promise<Check[]> {
  const checks: Check[] = [
    {
      id: 'device',
      ok: model === 0,
      reason:
        model === 0 ? '15-key Stream Deck' : 'Use a 15-key Stream Deck profile',
    },
  ];
  try {
    const installation = await rex(rexPath);
    let foundVersion = 'version unavailable';
    try {
      foundVersion = await version(installation.application);
    } catch {}
    checks.push({
      id: 'rex',
      ok: true,
      reason: 'Rex installation found · ' + foundVersion,
    });
    if (!herdr) {
      try {
        const report = await api(installation.binary);
        checks.push({
          id: 'rex-api',
          ok: true,
          reason: `Rex server API ${report.revision} (minimum ${report.minimum}${report.legacy ? '; legacy fields omitted' : ''})`,
        });
      } catch {
        checks.push({
          id: 'rex-api',
          ok: false,
          reason: 'Rex server API unavailable; no server started',
        });
      }
    }
  } catch {
    checks.push({
      id: 'rex',
      ok: false,
      reason: 'Install Rex or set rexPath in config.json',
    });
  }
  checks.push({
    id: 'connection',
    ok: online,
    reason: online
      ? 'Selected backend reachable'
      : 'Open the terminal and enable its remote control',
  });
  if (herdr) {
    const sessions = herdrSessions(home);
    checks.push({
      id: 'herdr',
      ok: !!sessions.length,
      reason: sessions.length
        ? `${sessions.length} private session socket(s); versions listed below (22 required)`
        : 'Start Herdr TUI and choose its private session socket',
    });
  }
  checks.push({
    id: 'codex',
    ok: selected?.app === 'codex' && !!selected.chatId,
    reason:
      selected?.app === 'codex' && selected.chatId
        ? 'Selected Codex metadata available'
        : 'Select Codex and check its hook binding or session-ID footer',
  });
  checks.push({
    id: 'claude',
    ok: selected?.app === 'claude-code' && selected.nativeVerified === true,
    reason:
      selected?.app === 'claude-code' && selected.nativeVerified === true
        ? 'Claude identity and native version verified'
        : 'Native Claude Code required; preview the optional hooks below',
  });
  if (blocker)
    checks.push({
      id: 'controls',
      ok: false,
      reason: blockerHelp(blocker, herdr ? 'Herdr' : 'Rex'),
    });
  if (selected?.app === 'claude-code' && selected.cliVersion !== undefined)
    checks.push({
      id: 'claude-version',
      ok: claudeVersionStatus(selected.cliVersion) === 'tested',
      reason: claudeVersionNote(selected.cliVersion),
    });
  let hooks = false,
    wrapper = false;
  try {
    const source = readSetup(paths),
      saved = source.saved;
    const status = source.settings.statusLine as any;
    wrapper =
      saved?.active === true &&
      status?.type === 'command' &&
      status.command === saved.commands.status;
    hooks =
      saved?.active === true &&
      configure.REQUIRED_EVENTS.every(
        (event: string) =>
          Array.isArray(source.settings.hooks?.[event]) &&
          (source.settings.hooks![event] as any[]).some(
            (entry) =>
              Array.isArray(entry?.hooks) &&
              entry.hooks.some(
                (hook: any) =>
                  hook?.type === 'command' &&
                  hook.command === saved.commands.hook,
              ),
          ),
      );
  } catch {}
  checks.push({
    id: 'hooks',
    ok: hooks,
    reason: hooks
      ? 'Owned Claude hooks installed'
      : 'Preview and apply optional Claude hooks',
  });
  // Older setups chained DeckShep's wrapper as the status line. Offer only a
  // restore of the recorded original; DeckShep never installs one again.
  if (wrapper)
    checks.push({
      id: 'legacyStatusLine',
      ok: false,
      reason:
        'DeckShep status line from an older setup; preview restoring your original below',
    });
  return checks;
}
