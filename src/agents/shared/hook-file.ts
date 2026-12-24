import path from 'node:path';

export const quote = (value: string): string =>
  "'" + value.replace(/'/g, "'\\''") + "'";

/** The hook that a provider's settings start. Entries made before the hooks had
 * DeckShep in their name keep the old one: Codex trusts an exact command, so
 * changing it would turn those hooks off until the user trusts them again. */
export function hookFile(
  directory: string,
  provider: 'claude' | 'codex',
  installed?: string,
): string {
  const old = path.join(directory, provider + '-hook.js');
  return installed?.endsWith(' ' + quote(old))
    ? old
    : path.join(directory, `deckshep-${provider}-hook.js`);
}
