import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { parse, validate } from '../schemas';
import {
  configFile,
  heardFile,
  readConfig,
  readOwned,
  writeOwned,
} from './files';
import { hookEvents } from '../agents/shared/desktop-status';
import { providerHome } from './providers';
import { currentExecutable, nativeImage } from './executables';
import { windowControls, type WindowProvider } from '../domain/window-roster';

export const pluginId = 'com.kotl3r.deckshep.omarchy';
export const pluginFolder = pluginId + '.sdPlugin';
const quote = (s: string) => "'" + s.replace(/'/g, "'\\''") + "'";
function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
export function updateHooks(
  original: Record<string, unknown>,
  provider: WindowProvider,
  remove: string[],
  install: string | null,
) {
  if (original.hooks !== undefined && !object(original.hooks))
    throw Error('Invalid hook settings');
  const hooks = { ...(original.hooks as Record<string, unknown>) };
  for (const event of hookEvents[provider]) {
    const groups = hooks[event] ?? [];
    if (!Array.isArray(groups)) throw Error('Invalid hook settings');
    const kept = groups.flatMap((group) => {
      if (!object(group) || !Array.isArray(group.hooks))
        throw Error('Invalid hook settings');
      const rest = group.hooks.filter(
        (h) =>
          !(
            object(h) &&
            h.type === 'command' &&
            typeof h.command === 'string' &&
            remove.includes(h.command)
          ),
      );
      return rest.length === group.hooks.length
        ? [group]
        : rest.length
          ? [{ ...group, hooks: rest }]
          : [];
    });
    if (install) kept.push({ hooks: [{ type: 'command', command: install }] });
    if (kept.length) hooks[event] = kept;
    else delete hooks[event];
  }
  return { ...original, hooks };
}
export function nativeExecutable(
  provider: WindowProvider,
  explicit?: string,
): string {
  const paths = (process.env.PATH ?? '')
    .split(path.delimiter)
    .filter(path.isAbsolute)
    // Match omarchy-agent-account-exec's lookup without running a dispatcher.
    .filter(
      (dir) =>
        !path.join(dir, provider).includes('/omarchy/agent-accounts/bin/'),
    );
  let file =
    explicit ??
    paths.map((dir) => path.join(dir, provider)).find((f) => fs.existsSync(f));
  if (!explicit && file && /\/mise\/(?:shims|command-wrappers)\//.test(file)) {
    const mise = paths
      .map((dir) => path.join(dir, 'mise'))
      .find((f) => fs.existsSync(f));
    if (!mise) throw Error('Supply the native executable path');
    file = execFileSync(mise, ['which', provider], {
      encoding: 'utf8',
      timeout: 1500,
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  }
  if (!file || !path.isAbsolute(file))
    throw Error('Supply the native executable path');
  if (!explicit || file === '/usr/bin/' + provider)
    file = currentExecutable(provider, file);
  if (!nativeImage(file)) throw Error('Supply the native executable path');
  return file;
}
export function configure(
  provider: WindowProvider,
  enable: boolean,
  entry: string,
  explicit?: string,
): void {
  const config = readConfig(),
    before = JSON.stringify(config),
    previous = config[provider];
  if (!enable && !previous) return;
  const file =
    previous?.hooks ??
    path.join(
      providerHome(provider),
      provider === 'codex' ? 'hooks.json' : 'settings.json',
    );
  const command = [process.execPath, entry, 'hook', provider]
    .map(quote)
    .join(' ');
  let bytes: Buffer | undefined;
  try {
    bytes = readOwned(file);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
  }
  const original = bytes ? parse('omarchySettings', bytes) : {};
  const next = updateHooks(
    original,
    provider,
    [command, ...(previous ? [previous.command] : [])],
    enable ? command : null,
  );
  if (enable) {
    const executable = nativeExecutable(
      provider,
      explicit ??
        (previous && currentExecutable(provider, previous.executable)),
    );
    config[provider] = {
      executable,
      hooks: file,
      command,
      epoch:
        previous?.executable === executable ? previous.epoch : randomUUID(),
    };
  } else delete config[provider];
  validate('omarchyConfig', config);
  const unchanged = () =>
    bytes ? readOwned(file).equals(bytes) : !fs.existsSync(file);
  if (!unchanged()) throw Error('Provider settings changed');
  if (JSON.stringify(original) !== JSON.stringify(next))
    writeOwned(file, next, false);
  if (JSON.stringify(config) !== before) writeOwned(configFile(), config);
  // The provider may not trust changed hooks until the user approves them.
  if (JSON.stringify(original) !== JSON.stringify(next))
    fs.rmSync(heardFile(provider), { force: true });
}
/** Row three, column three, as on Mac. Only the microphone key uses it. */
export const microphoneKey = 12;
export function openDeckProfile(device: string, microphone = false) {
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(device)) throw Error('Invalid device ID');
  const states = [{ image: '', show: false }];
  const action = {
    name: 'DeckShep Key',
    uuid: pluginId + '.key',
    plugin: pluginFolder,
    controllers: ['Keypad'],
    states,
    supported_in_multi_actions: false,
  };
  return {
    id: 'Omarchy',
    keys: Array.from({ length: 15 }, (_, index) =>
      index < 5 + windowControls.length ||
      (microphone && index === microphoneKey)
        ? {
            action,
            context: [device, 'Omarchy', 'Keypad', index, 0].join('.'),
            states,
            current_state: 0,
            settings: {},
            children: null,
          }
        : null,
    ),
    sliders: [],
    infobars: [],
  };
}

/**
 * The current layout for an existing profile. Rows one and two are DeckShep's
 * and are replaced. The user's own actions on row three stay, also in the place of
 * the microphone key.
 */
export function replaceProfile(
  bytes: Buffer,
  device: string,
  microphone = false,
) {
  const old = parse('omarchyProfile', bytes);
  const fresh = openDeckProfile(device, microphone);
  const keys = fresh.keys.map((key, index) => {
    const own =
      index >= 10 && old.keys[index]?.action.uuid !== pluginId + '.key'
        ? old.keys[index]
        : null;
    return own ?? key;
  });
  return { old, profile: { ...fresh, ...old, keys } };
}
