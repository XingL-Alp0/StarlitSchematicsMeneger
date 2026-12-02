import { readFileSync, writeFileSync } from 'node:fs';

const path = 'src/renderer/src/viewer/volume.ts';
let s = readFileSync(path, 'utf8');

// Layer name sets used by rasterise.
const anchor = `/** Full-cube block names, derived from the active pack's geometry. */`;
if (!s.includes(anchor)) throw new Error('anchor missing');
s = s.replace(
  anchor,
  `/** Plain fluids: rendered by the fluid pass, never as a block model. */
const FLUID_NAMES = new Set(['water', 'lava', 'flowing_water', 'flowing_lava']);
/** Block entities: their shape comes from codemodels, not from the block model. */
const ENTITY_NAMES = new Set([
  'chest',
  'trapped_chest',
  'ender_chest',
  'shulker_box',
  'banner',
  'wall_banner',
  'conduit',
  'bell',
]);

${anchor}`,
);

writeFileSync(path, s);
console.log('layer name sets added');
