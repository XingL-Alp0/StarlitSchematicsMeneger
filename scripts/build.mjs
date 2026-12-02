import { build } from 'esbuild';
import { rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { syncLodestonePack } from './sync-lodestone-pack.mjs';
import { syncWasmEngine } from './sync-wasm-engine.mjs';

const root = import.meta.dirname ? resolve(import.meta.dirname, '..') : process.cwd();
const outdir = resolve(root, 'out');

rmSync(outdir, { recursive: true, force: true });

// Packages that must stay external so electron-builder can ship them inside the
// asar (they are runtime `dependencies`, not dev-only build tooling).
const externalPackages = ['electron', 'pngjs'];

const common = {
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  sourcemap: false,
  minify: false,
  legalComments: 'none',
  external: externalPackages,
  logLevel: 'info',
  define: { 'process.env.NODE_ENV': '"production"' },
  banner: {
    // CJS packages (pngjs) call `require`; provide one for the ESM main bundle.
    js: "import { createRequire as __dshCreateRequire } from 'node:module'; const require = __dshCreateRequire(import.meta.url);",
  },
};

await build({
  ...common,
  entryPoints: [resolve(root, 'electron/main.mjs')],
  outfile: resolve(outdir, 'main/index.mjs'),
});

await build({
  ...common,
  entryPoints: [resolve(root, 'electron/preload.mjs')],
  outfile: resolve(outdir, 'preload/index.mjs'),
});

const { build: viteBuild } = await import('vite');
// The Lodestone default pack is gitignored; refresh it from node_modules first.
syncLodestonePack();
// The WASM engine ships its own runtime files (worker + wasm); copy them as-is.
syncWasmEngine();
await viteBuild({
  configFile: resolve(root, 'vite.config.ts'),
  mode: 'production',
});

console.log('build complete -> out/');
