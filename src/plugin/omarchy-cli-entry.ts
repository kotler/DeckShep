import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import {
  configDir,
  configFile,
  withSettingsLock,
  readConfig,
  readOwned,
  writeOwned,
  ownedDirectory,
} from '../omarchy/files';
import {
  configure,
  microphoneKey,
  openDeckProfile,
  pluginId,
  replaceProfile,
} from '../omarchy/setup';
import { recordHook } from '../omarchy/providers';
import { Hyprland } from '../omarchy/hyprland';
import { clean } from '../domain/labels';
import { isTheme, themeNames } from '../render/spec';

async function main() {
  const [action, arg, ...rest] = process.argv.slice(2);
  if (action === 'theme') {
    if (rest.length || (arg !== undefined && !isTheme(arg)))
      throw Error('Use theme quiet or band');
    if (arg === undefined) {
      process.stdout.write(themeNames[readConfig().theme ?? 'quiet'] + '\n');
      return;
    }
    withSettingsLock(() => {
      const config = readConfig();
      if (config.theme !== arg) {
        config.theme = arg;
        writeOwned(configFile(), config);
      }
    });
    return;
  }
  if (action === 'desktop') {
    const [provider] = rest;
    if (
      !['enable', 'disable'].includes(arg) ||
      rest.length !== 1 ||
      (provider !== 'codex' && provider !== 'claude')
    )
      throw Error('Use desktop enable or disable with a provider');
    withSettingsLock(() => {
      const config = readConfig();
      (config.desktopChats ??= {})[provider] = arg === 'enable';
      writeOwned(configFile(), config);
    });
    return;
  }
  if (action === 'microphone') {
    if (!['enable', 'disable'].includes(arg) || rest.length)
      throw Error('Use microphone enable or disable');
    withSettingsLock(() => {
      const config = readConfig();
      config.microphone = arg === 'enable';
      writeOwned(configFile(), config);
    });
    return;
  }
  if (action === 'footclient') {
    const tag = 'deckshep-' + randomBytes(16).toString('hex');
    const result = spawnSync(
      '/usr/bin/footclient',
      [
        '--toplevel-tag=' + tag,
        '--override=environment.DECKSHEP_FOOT_TAG=' + tag,
        ...process.argv.slice(3),
      ],
      { stdio: 'inherit' },
    );
    process.exitCode = result.status ?? 1;
    return;
  }
  if (action === 'profile') {
    const root = path.join(
      process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'),
      'opendeck',
      'profiles',
    );
    ownedDirectory(root, false);
    const devices = fs
      .readdirSync(root, { withFileTypes: true })
      .filter((f) => f.isDirectory())
      .map((f) => f.name);
    const device = arg ?? (devices.length === 1 ? devices[0] : '');
    const { microphone = false } = readConfig();
    const profile = openDeckProfile(device, microphone);
    if (!devices.includes(device))
      throw Error('Select an existing OpenDeck device');
    const dir = path.join(root, device);
    ownedDirectory(dir, false);
    const file = path.join(dir, 'Omarchy.json');
    if (fs.existsSync(file)) {
      const bytes = readOwned(file, false, 1 << 20);
      const { old, profile } = replaceProfile(bytes, device, microphone);
      const backup = path.join(
        configDir(),
        'profile-backups',
        `${device}-Omarchy-${Date.now()}.json`,
      );
      writeOwned(backup, old);
      writeOwned(file, profile, false);
      process.stdout.write(
        'Replaced the Omarchy profile. Backup: ' + backup + '\n',
      );
      if (
        microphone &&
        profile.keys[microphoneKey]?.action.uuid !== pluginId + '.key'
      )
        process.stdout.write(
          'Row three, key three has your own action, so the microphone key was not added.\n',
        );
      return;
    }
    fs.writeFileSync(file, JSON.stringify(profile, null, 2) + '\n', {
      flag: 'wx',
      mode: 0o600,
    });
    return;
  }
  if (action === 'name') {
    const name = clean([arg, ...rest].filter(Boolean).join(' ')).trim();
    if (name.length > 64) throw Error('Name too long');
    const desktop = new Hyprland(() => {});
    try {
      const { active, instance } = await desktop.read();
      if (!active) throw Error('Select a window');
      withSettingsLock(() => {
        const config = readConfig(),
          key = instance + '/' + active;
        if (name) config.names[key] = name;
        else delete config.names[key];
        writeOwned(configFile(), config);
      });
    } finally {
      desktop.close();
    }
    return;
  }
  if (action === 'init' && arg === 'codex') {
    const [shell = 'bash', executable] = rest;
    if (!['bash', 'zsh', 'fish'].includes(shell))
      throw Error('Unsupported shell');
    withSettingsLock(() =>
      configure('codex', true, path.resolve(process.argv[1]), executable),
    );
    // Existing shell snippets evaluate stdout. A title override on the command
    // line makes Codex skip its shared daemon. The native /title picker persists it.
    return;
  }
  if (
    !['hook', 'enable', 'disable'].includes(action) ||
    (arg !== 'codex' && arg !== 'claude')
  )
    throw Error('Use enable or disable with codex or claude');
  if (action === 'hook') {
    const parts: Buffer[] = [];
    let size = 0;
    for await (const part of process.stdin) {
      size += part.length;
      if (size > 256 * 1024) return;
      parts.push(Buffer.from(part));
    }
    recordHook(arg, Buffer.concat(parts));
    return;
  }
  withSettingsLock(() =>
    configure(arg, action === 'enable', path.resolve(process.argv[1]), rest[0]),
  );
}
void main().catch(() => {
  if (process.argv[2] === 'hook') return; // Provider hooks are observational.
  process.stderr.write(
    'DeckShep setup unavailable. Check the command, file permissions and native executable.\n',
  );
  process.exitCode = 1;
});
