import path from 'node:path';
import { checked } from './process.mjs';

export const helperNames = [
  'visible-pane',
  'herdr-app-peer',
  'deckshep-codex-hook-process',
  'deckshep-mac-control-hook',
];

/** An app, so that macOS can allow it without allowing Stream Deck. */
export const dictationApp = 'DeckShep Dictation.app';
export const dictationProgram =
  dictationApp + '/Contents/MacOS/deckshep-dictation';

/** Verify each slice separately: lipo accepts only one -verify_arch per call. */
export function verifyNativeHelpers(directory, run = checked) {
  for (const name of [...helperNames, dictationProgram]) {
    const file = path.join(directory, name);
    for (const architecture of ['arm64', 'x86_64'])
      run('lipo', [file, '-verify_arch', architecture], {
        capture: true,
        message: 'Universal helper verification failed',
      });
    const signed =
      name === dictationProgram ? path.join(directory, dictationApp) : file;
    run('codesign', ['--verify', '--strict', signed], {
      capture: true,
      message: 'Helper signature verification failed',
    });
  }
}
