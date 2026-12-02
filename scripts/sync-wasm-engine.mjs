/**
 * Copy the WASM engine's own runtime files into the renderer's `public/` folder.
 *
 * `schematic-renderer` ships a pre-bundled ESM entry with its own chunk graph,
 * worker script and `nucleation_bg.wasm`. Re-bundling that through Vite breaks
 * the relative URLs the worker/wasm loader relies on, so the engine is loaded at
 * runtime from `public/wasm-engine/` instead (see `index.html`'s import map).
 */
import { cpSync, existsSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const target = join(root, 'src/renderer/public/wasm-engine');
const rendererDist = join(root, 'node_modules/schematic-renderer/dist');
const nucleation = join(root, 'node_modules/nucleation');
const threeBuild = join(root, 'node_modules/three/build');

const REQUIRED = [
  join(rendererDist, 'schematic-renderer.es.js'),
  join(nucleation, 'nucleation.js'),
  join(nucleation, 'nucleation_bg.wasm'),
  join(threeBuild, 'three.module.js'),
];

export function syncWasmEngine() {
  for (const file of REQUIRED) {
    if (!existsSync(file)) {
      throw new Error(`[wasm-engine] missing ${file} — run "npm install" before building.`);
    }
  }
  mkdirSync(target, { recursive: true });
  cpSync(rendererDist, join(target, 'schematic-renderer'), { recursive: true });
  mkdirSync(join(target, 'nucleation'), { recursive: true });
  for (const file of ['nucleation.js', 'nucleation-original.js', 'nucleation_bg.wasm', 'api.js']) {
    cpSync(join(nucleation, file), join(target, 'nucleation', file));
  }
  mkdirSync(join(target, 'three'), { recursive: true });
  for (const file of ['three.module.js', 'three.core.js']) {
    cpSync(join(threeBuild, file), join(target, 'three', file));
  }
}
