/**
 * Copy lodestone's bundled default resource pack into the renderer's `public/`
 * folder before Vite runs.
 *
 * The pack is Mojang-derived, so it is not committed (`src/renderer/public/
 * lodestone/` is gitignored). `src/renderer/src/viewer/lodestoneViewer.ts`
 * imports it with `?raw` / `?inline`, which means a fresh checkout cannot build
 * until this copy has run.
 */
import { cpSync, existsSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const source = join(root, 'node_modules/@mattzh72/lodestone/assets/default-pack');
const target = join(root, 'src/renderer/public/lodestone/default-pack');

export function syncLodestonePack() {
  if (!existsSync(source)) {
    throw new Error(
      `[lodestone] missing ${source} — run "npm install" before building.`,
    );
  }
  mkdirSync(join(root, 'src/renderer/public/lodestone'), { recursive: true });
  cpSync(source, target, { recursive: true });
}
