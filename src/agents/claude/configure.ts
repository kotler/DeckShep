#!/usr/bin/env node
const boundary = require('../../schemas');
type AgentSnapshot = import('../../domain/types').AgentSnapshot;
type Config = import('../../domain/types').Config;
type PressContext = import('../../domain/types').PressContext;
('use strict');
const { pluginDirectory } = require('../../platform/paths.ts');
const { hookEvents } = require('../shared/desktop-status.ts');
const { hookFile, quote } = require('../shared/hook-file.ts');
const fs = require('node:fs'),
  path = require('node:path'),
  crypto = require('node:crypto'),
  os = require('node:os');
const STATUSLINE_REFUSED: string =
  'DeckShep no longer installs a Claude status line. To put yours back, use --restore-statusline (keeps hooks) or --remove.';
/** Lifecycle events every DeckShep Claude install needs (doctor checks these). */
const REQUIRED_EVENTS: string[] = [
  'SessionStart',
  'SessionEnd',
  'UserPromptSubmit',
  'Stop',
  'PreToolUse',
  'PostToolUse',
  'PostToolUseFailure',
  'PermissionRequest',
  'Notification',
];
/** Owned hook set. PostModelSwitch (Claude Code 2.1.251+) only refreshes the
 * Model caption; installs made before it was added keep working without it.
 * Removal deletes the owned command from every listed event. */
const EVENTS: string[] = [
  ...REQUIRED_EVENTS,
  'PostModelSwitch',
  'StopFailure',
  'Elicitation',
  'ElicitationResult',
];
function commands(
  dir: string,
  node: any = process.execPath,
  file: string = hookFile(dir, 'claude'),
) {
  const hook: string = quote(node) + ' ' + quote(file);
  return { hook, status: hook + ' --statusline' };
}
function hasPreviousPluginSetup(settings: any): boolean {
  const hooks = Object.values(settings.hooks ?? {}).flatMap((entries: any) =>
    Array.isArray(entries)
      ? entries.flatMap((entry: any) =>
          Array.isArray(entry?.hooks) ? entry.hooks : [],
        )
      : [],
  );
  return [settings.statusLine, ...hooks].some(
    (hook: any) =>
      hook?.type === 'command' &&
      typeof hook.command === 'string' &&
      hook.command.includes('com.local.rexagents.sdPlugin/claude-hook.js'),
  );
}
function plan(
  settings: any,
  saved: any,
  {
    dir,
    node = process.execPath,
    remove = false,
    statusline = false,
    restoreStatusLine = false,
    /** Set to turn desktop status on or off and leave the Rex controls alone. */
    desktop,
  }: Record<string, any> | undefined = {},
) {
  const before = {
    rex: !!saved && saved.active !== false,
    desktop: !!saved?.desktop,
  };
  const after =
    desktop === undefined
      ? { rex: !remove, desktop: before.desktop }
      : { rex: before.rex, desktop: desktop === true };
  const installed: boolean = before.rex || before.desktop,
    enabling: boolean = desktop ?? !remove;
  // Owner rule (2026-11-08): DeckShep never installs or changes a Claude
  // status line. It may only restore the recorded original (remove/restore).
  if (statusline && !remove) throw Error(STATUSLINE_REFUSED);
  if (remove && restoreStatusLine)
    throw Error('Choose either removal or status-line restore');
  if (
    !settings ||
    typeof settings !== 'object' ||
    Array.isArray(settings) ||
    (settings.hooks &&
      (typeof settings.hooks !== 'object' || Array.isArray(settings.hooks)))
  )
    throw Error('Invalid Claude settings');
  if (enabling && hasPreviousPluginSetup(settings))
    throw Error(
      'Remove Claude setup from the previous plugin before setting up DeckShep',
    );
  const entry: string = hookFile(
    dir,
    'claude',
    installed ? saved.commands.hook : undefined,
  );
  const result: any = structuredClone(settings),
    c: {
      hook: string;
      status: string;
    } =
      // The panel and the command line can run on different copies of Node.
      // Adding a purpose reuses the command that is already installed.
      installed &&
      (desktop !== undefined || before.desktop) &&
      saved.commands.hook.endsWith(' ' + quote(entry))
        ? saved.commands
        : commands(dir, node, entry),
    owned: any = saved?.commands || c;
  if (
    enabling &&
    installed &&
    (owned.hook !== c.hook || owned.status !== c.status)
  )
    throw Error(
      'Integration location/runtime changed; remove the previous setup using its original path first',
    );
  result.hooks ??= {};
  const desktopEvents: string[] = hookEvents.claude;
  const wanted = new Set([
    ...(after.rex ? EVENTS : []),
    ...(after.desktop ? desktopEvents : []),
  ]);
  for (const event of new Set([
    ...EVENTS,
    ...(before.desktop || after.desktop ? desktopEvents : []),
  ])) {
    const list: any = result.hooks[event] || [];
    if (!Array.isArray(list)) throw Error('Invalid Claude hooks');
    if (
      list.some(
        (entry: any) =>
          !entry || typeof entry !== 'object' || !Array.isArray(entry.hooks),
      )
    )
      throw Error('Invalid existing hook entry; no changes made');
    const clean: any[] = list.flatMap((entry: any) => {
      const hooks: any = entry.hooks.filter(
        (h: any) => !(h.type === 'command' && h.command === owned.hook),
      );
      return hooks.length === entry.hooks.length
        ? [entry]
        : hooks.length
          ? [{ ...entry, hooks }]
          : [];
    });
    if (wanted.has(event))
      clean.push({
        hooks: [
          {
            type: 'command',
            command: installed ? owned.hook : c.hook,
            timeout: 5,
          },
        ],
      });
    if (clean.length) result.hooks[event] = clean;
    else delete result.hooks[event];
  }
  const ours: boolean =
    settings.statusLine?.type === 'command' &&
    settings.statusLine.command === owned.status;
  if (restoreStatusLine && saved?.active !== true)
    throw Error('No active DeckShep setup to restore');
  // Restore only DeckShep's own wrapper; a status line the user changed since
  // setup is theirs and is left exactly as it is.
  if ((remove || restoreStatusLine) && ours) {
    if (saved?.originalStatusLine)
      result.statusLine = structuredClone(saved.originalStatusLine);
    else delete result.statusLine;
  }
  if (
    !wanted.size &&
    !Object.keys(result.hooks).length &&
    saved?.originalHadHooks === false
  )
    delete result.hooks;
  const registry: any =
    saved && installed
      ? saved
      : {
          schema: 1,
          commands: c,
          originalHadHooks: Object.hasOwn(settings, 'hooks'),
          originalStatusLine: settings.statusLine
            ? structuredClone(settings.statusLine)
            : null,
        };
  return {
    settings: result,
    registry: {
      ...registry,
      active: after.rex,
      statusline:
        after.rex && !restoreStatusLine && registry.statusline === true,
      // A new epoch disowns every status recorded under an earlier consent.
      desktop: after.desktop
        ? (registry.desktop ?? { epoch: crypto.randomUUID() })
        : undefined,
    },
  };
}
function secure(file: string, optional: any = false) {
  try {
    const s: import('node:fs').Stats = fs.lstatSync(file);
    if (
      !s.isFile() ||
      s.isSymbolicLink() ||
      s.uid !== (process.getuid as () => number)() ||
      s.mode & 0o022
    )
      throw Error('Unsafe settings or setup record');
  } catch (error: unknown) {
    if (
      !optional ||
      (
        error as Error & {
          code?: string;
        }
      ).code !== 'ENOENT'
    )
      throw error;
  }
}
function main(args: string[] | undefined = process.argv.slice(2)) {
  const flags: Set<string> = new Set([
      '--apply',
      '--remove',
      '--statusline',
      '--restore-statusline',
      '--desktop',
      '--remove-desktop',
    ]),
    values: Set<string> = new Set(['--settings', '--plugin-dir']);
  for (let i: number = 0; i < args.length; i++) {
    if (values.has(args[i])) {
      if (!args[++i] || args[i].startsWith('--'))
        throw Error('Missing option value');
    } else if (!flags.has(args[i])) throw Error('Unknown option');
  }
  const option: (name: any, fallback: any) => any = (
    name: any,
    fallback: any,
  ) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
  const dir: string = path.resolve(option('--plugin-dir', pluginDirectory)),
    file: string = path.resolve(
      option(
        '--settings',
        path.join(
          process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'),
          'settings.json',
        ),
      ),
    ),
    registry: string = path.join(dir, 'state', 'claude-setup.json');
  if (!fs.existsSync(hookFile(dir, 'claude')))
    throw Error('Choose the installed plugin directory');
  secure(file, true);
  secure(registry, true);
  const original: string | null = fs.existsSync(file)
    ? fs.readFileSync(file, 'utf8')
    : null;
  let settings: any, saved: any;
  try {
    settings =
      original === null ? {} : boundary.parse('claudeSettings', original);
    saved = fs.existsSync(registry)
      ? boundary.parse('setupRecord', fs.readFileSync(registry, 'utf8'))
      : null;
  } catch {
    throw Error('Invalid Claude settings/setup record JSON');
  }
  const desktop = args.includes('--desktop')
    ? true
    : args.includes('--remove-desktop')
      ? false
      : undefined;
  const changes = args.filter((arg) => flags.has(arg) && arg !== '--apply');
  if (desktop !== undefined && changes.length > 1)
    throw Error('Change desktop status on its own');
  if ((args.includes('--remove') || desktop === false) && !saved)
    throw Error(
      'Setup record unavailable; remove only the exact DeckShep hook commands manually',
    );
  const result: {
    settings: any;
    registry: any;
  } = plan(settings, saved, {
    dir,
    remove: args.includes('--remove'),
    statusline: args.includes('--statusline'),
    restoreStatusLine: args.includes('--restore-statusline'),
    desktop,
  });
  console.log(
    (args.includes('--remove') || desktop === false ? 'Remove' : 'Install') +
      (desktop === undefined
        ? ' DeckShep Claude hooks'
        : ' DeckShep Claude desktop status hooks') +
      (args.includes('--restore-statusline')
        ? ' and restore your original status line'
        : '') +
      '.',
  );
  if (!args.includes('--apply')) {
    console.log('Preview only. Add --apply to write with a backup.');
    return;
  }
  const parent: string = path.dirname(file);
  fs.mkdirSync(parent, { recursive: true, mode: 0o700 });
  const ps: import('node:fs').Stats = fs.lstatSync(parent);
  if (
    ps.isSymbolicLink() ||
    ps.uid !== (process.getuid as () => number)() ||
    ps.mode & 0o022
  )
    throw Error('Unsafe Claude settings directory');
  fs.mkdirSync(path.dirname(registry), { recursive: true, mode: 0o700 });
  const rs: import('node:fs').Stats = fs.lstatSync(path.dirname(registry));
  if (
    rs.isSymbolicLink() ||
    rs.uid !== (process.getuid as () => number)() ||
    rs.mode & 0o022
  )
    throw Error('Unsafe integration state directory');
  // Share the existing mutex with old preview tools; different locks could race.
  const lock: string = file + '.switchboard-lock',
    lockFd: number = fs.openSync(lock, 'wx', 0o600);
  try {
    const unchanged: () => void = () => {
      secure(file, true);
      if (
        (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null) !==
        original
      )
        throw Error(
          'Claude settings changed during setup; no settings overwritten',
        );
    };
    unchanged();
    const backup: string = file + '.deckshep-backup-' + crypto.randomUUID();
    if (fs.existsSync(file))
      fs.copyFileSync(file, backup, fs.constants.COPYFILE_EXCL);
    if (fs.existsSync(backup)) fs.chmodSync(backup, 0o600);
    const registryTmp: string = registry + '.' + crypto.randomUUID();
    fs.writeFileSync(
      registryTmp,
      JSON.stringify(result.registry, null, 2) + '\n',
      { mode: 0o600, flag: 'wx' },
    );
    fs.renameSync(registryTmp, registry);
    unchanged();
    const tmp: string = file + '.' + crypto.randomUUID();
    fs.writeFileSync(tmp, JSON.stringify(result.settings, null, 2) + '\n', {
      mode: 0o600,
      flag: 'wx',
    });
    try {
      unchanged();
      fs.renameSync(tmp, file);
    } finally {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    }
    console.log(
      'Applied. Existing unrelated hooks, settings and permission rules preserved. No agents restarted.',
    );
  } finally {
    fs.closeSync(lockFd);
    fs.unlinkSync(lock);
  }
}
if (require.main === module)
  try {
    main();
  } catch (error: unknown) {
    console.error(
      (
        error as Error & {
          code?: string;
        }
      ).message,
    );
    process.exitCode = 1;
  }
module.exports = {
  EVENTS,
  REQUIRED_EVENTS,
  STATUSLINE_REFUSED,
  commands,
  plan,
  main,
};

export {};
