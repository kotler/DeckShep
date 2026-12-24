import os from 'node:os';
import path from 'node:path';
import type { WindowProvider } from '../domain/window-roster';
import { readOwned } from '../platform/owned-files';
import { parse } from '../schemas';

/** A key and its modifiers, as the dictation helper names them. */
export interface Shortcut {
  key: string;
  modifiers: string;
}
/** `none` means that the user has to set one that DeckShep can press. `unknown`
 * means that the app's settings cannot be read. */
export type DictationShortcut = Shortcut | 'none' | 'unknown';

const MAX_FILE = 2_000_000;
const defaults: Record<WindowProvider, Shortcut> = {
  claude: { key: 'D', modifiers: 'command' },
  codex: { key: 'D', modifiers: 'command+shift' },
};
const modifierNames = new Map([
  ['command', 'command'],
  ['cmd', 'command'],
  ['commandorcontrol', 'command'],
  ['cmdorctrl', 'command'],
  ['meta', 'command'],
  ['super', 'command'],
  ['control', 'control'],
  ['ctrl', 'control'],
  ['alt', 'option'],
  ['option', 'option'],
  ['shift', 'shift'],
]);
const order = ['command', 'control', 'option', 'shift'];

/** A letter, digit or function key with Command or Control. Nothing else is
 * pressed: Return would send a message. */
export function readShortcut(text: string): Shortcut | undefined {
  const parts = text.toLowerCase().split('+');
  const key = parts.pop()!.toUpperCase();
  const modifiers = parts.map((part) => modifierNames.get(part));
  return /^(?:[A-Z0-9]|F(?:[1-9]|1\d|20))$/.test(key) &&
    modifiers.every(Boolean) &&
    modifiers.some((name) => name === 'command' || name === 'control')
    ? {
        key,
        modifiers: order.filter((name) => modifiers.includes(name)).join('+'),
      }
    : undefined;
}
/** A shortcut of several steps takes the keys of its first step too. */
const same = (a: Shortcut, text: string) => {
  const b = readShortcut(text.split(' ')[0]);
  return a.key === b?.key && a.modifiers === b.modifiers;
};
function strings(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  return value && typeof value === 'object'
    ? Object.values(value).flatMap(strings)
    : [];
}
function claude(raw: Buffer): DictationShortcut {
  const { preferences } = parse('claudeShortcuts', raw);
  const chosen = preferences?.dictationShortcut ?? 'default';
  if (chosen === 'off') return 'none';
  if (chosen !== 'default') {
    const own = readShortcut(chosen.accelerator);
    // Claude leaves these to editing, so Command+X would cut the user's text.
    return own && !['A', 'X', 'Y', 'Z'].includes(own.key) ? own : 'none';
  }
  // Another command on the same keys takes them away from dictation.
  const taken = strings(preferences?.epitaxyPrefs?.customShortcuts);
  return taken.some((text) => same(defaults.claude, text))
    ? 'none'
    : defaults.claude;
}
function codex(raw: Buffer): DictationShortcut {
  const entries = parse('codexShortcuts', raw);
  const own = entries.filter(
    ({ command }) => command === 'composer.toggleDictation',
  );
  if (own.length)
    return (
      own
        .map(({ key }) => (key === null ? undefined : readShortcut(key)))
        .find(Boolean) ?? 'none'
    );
  const taken = entries.some(
    ({ command, key }) =>
      key !== null &&
      !['globalDictationHold', 'globalDictationSingleTap'].includes(command) &&
      same(defaults.codex, key),
  );
  return taken ? 'none' : defaults.codex;
}

/** The app's own dictation shortcut, read from its settings and never stored. */
export function dictationShortcut(
  provider: WindowProvider,
  home = os.homedir(),
  codexHome = process.env.CODEX_HOME || path.join(home, '.codex'),
): DictationShortcut {
  const file =
    provider === 'claude'
      ? path.join(
          home,
          'Library/Application Support/Claude/claude_desktop_config.json',
        )
      : path.join(codexHome, 'keybindings.json');
  try {
    const raw = readOwned(file, false, MAX_FILE);
    return provider === 'claude' ? claude(raw) : codex(raw);
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT'
      ? defaults[provider]
      : 'unknown';
  }
}
