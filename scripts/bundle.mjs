import { rollup } from 'rollup';
import commonjs from '@rollup/plugin-commonjs';
import { nodeResolve } from '@rollup/plugin-node-resolve';
import json from '@rollup/plugin-json';
import ts from 'typescript';
import fs from 'node:fs';
import path from 'node:path';
import { builtinModules } from 'node:module';

/** Settings written before the rename still start these names. */
export function writeOldHookNames(directory) {
  for (const provider of ['claude', 'codex'])
    fs.writeFileSync(
      path.join(directory, provider + '-hook.js'),
      `// For hook entries from before DeckShep was in this name.\nrequire('./deckshep-${provider}-hook.js');\n`,
    );
}

export async function bundle(input, file, options = {}) {
  const builtins = new Set(
    builtinModules.flatMap((name) => [name, 'node:' + name]),
  );
  const build = await rollup({
    input,
    external: (name) => builtins.has(name) || name.startsWith('node:'),
    plugins: [
      {
        name: 'composition-and-privacy',
        resolveId(source, importer) {
          if (
            source === 'ws' &&
            importer?.endsWith('/@elgato/streamdeck/dist/plugin/connection.js')
          )
            return path.resolve('src/plugin/host-socket.mts');
          if (
            options.fixture &&
            /(?:^|\/)dependencies(?:\.ts)?$/.test(source) &&
            importer?.endsWith('/src/plugin/entry.mts')
          )
            return path.resolve(options.fixture);
          if (
            source.endsWith('logging/index.js') &&
            importer?.includes('@elgato/streamdeck/')
          )
            return path.resolve('src/plugin/private-logger.ts');
          return null;
        },
      },
      {
        name: 'typed-source',
        transform(code, id) {
          // This UMD helper supplies its own browser global. Its type-only
          // module marker otherwise emits an unbound CommonJS `exports` in
          // the browser wrapper, stopping the preferences script at startup.
          if (options.browser && id.endsWith('/src/app/preferences.ts'))
            code = code.replace(/export \{\};?\s*$/, '');
          if (
            id.endsWith('/src/platform/peer-helper-pin.ts') &&
            options.peerHelperSha256
          )
            code = `export const packagedPeerHelperSha256 = ${JSON.stringify(options.peerHelperSha256)};`;
          if (
            id.endsWith('/src/mac/control-hook-pin.ts') &&
            options.controlHookSha256
          )
            code = `export const packagedControlHookSha256 = ${JSON.stringify(options.controlHookSha256)};`;
          if (
            id.endsWith('/src/mac/dictation-pin.ts') &&
            options.dictationSha256
          )
            code = `export const packagedDictationSha256 = ${JSON.stringify(options.dictationSha256)};`;
          if (
            id.includes('node_modules') ||
            id.startsWith('\0') ||
            !/\.[cm]?ts$/.test(id)
          )
            return null;
          const result = ts.transpileModule(code, {
            fileName: id,
            compilerOptions: {
              module:
                /(?:entry\.mts|dependencies\.ts|private-logger\.ts)$/.test(
                  id,
                ) && id.includes('/src/plugin/')
                  ? ts.ModuleKind.ESNext
                  : ts.ModuleKind.CommonJS,
              target: ts.ScriptTarget.ES2022,
              sourceMap: false,
              removeComments: true,
              esModuleInterop: true,
            },
          });
          return { code: result.outputText, map: null };
        },
      },
      commonjs({ extensions: ['.js', '.ts', '.cjs'] }),
      nodeResolve({
        preferBuiltins: true,
        extensions: ['.mjs', '.js', '.json', '.node', '.ts'],
      }),
      json(),
    ],
    onwarn(warning, warn) {
      if (warning.code === 'CIRCULAR_DEPENDENCY') return;
      warn(warning);
    },
  });
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    await build.write({
      file,
      format: options.browser ? 'iife' : 'cjs',
      name: options.name ?? (options.browser ? 'AgentInspector' : undefined),
      sourcemap: false,
      exports: 'auto',
      inlineDynamicImports: true,
    });
  } finally {
    await build.close();
  }
}
