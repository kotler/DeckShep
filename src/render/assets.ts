import path from 'node:path';
/** Rollup places each installed entry in its own plugin's bin directory. */
const bundle = path.dirname(__dirname);
export const assetDirectory: string =
  path.basename(bundle) === 'com.kotl3r.deckshep.omarchy.sdPlugin'
    ? bundle
    : require('../platform/paths').pluginDirectory;
