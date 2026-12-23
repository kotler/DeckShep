import fs from 'node:fs';
import path from 'node:path';
import { pluginDirectory } from '../platform/paths';
import { parse } from '../schemas';
import { macDesktop } from './mac';

/** The Mac profile stays in source builds until its MK.2 check (ADR 0009). */
function macEnabled(): boolean {
  try {
    return (
      parse(
        'config',
        fs.readFileSync(path.join(pluginDirectory, 'config.json')),
      ).experimental?.mac === true
    );
  } catch {
    return false;
  }
}
/** Production composition. Tests replace this module at bundle time; shipped
 * code has no environment variable or message that enables fixture delivery. */
export function applicationDependencies(): Record<string, unknown> {
  // Retain the internal codec switch and persisted v3 shape used by previews.
  // The released App profile needs no experimental config or fixture factory.
  return {
    experimentalHerdrApp: true,
    ...(macEnabled() ? { mac: macDesktop() } : {}),
  };
}
