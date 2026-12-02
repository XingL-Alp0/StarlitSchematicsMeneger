/** Close-up block-entity fixture (chest / shulkers / sign / bed / skull). */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { encodeTestLitematic } from '../src/shared/litematic.js';

const SX = 9;
const SY = 5;
const SZ = 6;

const palette = [
  'minecraft:air',
  'minecraft:stone',
  { Name: 'minecraft:chest', Properties: { facing: 'south', type: 'single', waterlogged: 'false' } },
  { Name: 'minecraft:shulker_box', Properties: { facing: 'up' } },
  { Name: 'minecraft:light_blue_shulker_box', Properties: { facing: 'north' } },
  { Name: 'minecraft:oak_sign', Properties: { rotation: '8', waterlogged: 'false' } },
  { Name: 'minecraft:red_bed', Properties: { facing: 'south', occupied: 'false', part: 'head' } },
  { Name: 'minecraft:red_bed', Properties: { facing: 'south', occupied: 'false', part: 'foot' } },
  { Name: 'minecraft:skeleton_skull', Properties: { rotation: '0' } },
];
const key = (p) =>
  typeof p === 'string' ? p : `${p.Name}[${Object.entries(p.Properties).map(([k, v]) => `${k}=${v}`).join(',')}]`;
const index = new Map(palette.map((p, i) => [key(p), i]));

const cells = new Map();
const set = (x, y, z, block) => {
  if (x < 0 || y < 0 || z < 0 || x >= SX || y >= SY || z >= SZ) return;
  cells.set(`${x},${y},${z}`, index.get(block));
};

for (let x = 0; x < SX; x += 1) {
  for (let z = 0; z < SZ; z += 1) set(x, 0, z, 'minecraft:stone');
}

set(1, 1, 1, 'minecraft:chest[facing=south,type=single,waterlogged=false]');
set(3, 1, 1, 'minecraft:shulker_box[facing=up]');
set(5, 1, 1, 'minecraft:light_blue_shulker_box[facing=north]');
set(1, 1, 4, 'minecraft:oak_sign[rotation=8,waterlogged=false]');
set(3, 1, 4, 'minecraft:red_bed[facing=south,occupied=false,part=foot]');
set(3, 1, 5, 'minecraft:red_bed[facing=south,occupied=false,part=head]');
set(6, 1, 4, 'minecraft:skeleton_skull[rotation=0]');

const indices = new Array(SX * SY * SZ).fill(0);
for (const [k, v] of cells) {
  const [x, y, z] = k.split(',').map(Number);
  indices[(y * SZ + z) * SX + x] = v;
}

const bytes = encodeTestLitematic({
  size: { x: SX, y: SY, z: SZ },
  palette,
  indices,
  name: '方块实体特写',
  author: 'verify',
  regions: [{ name: 'main', pos: { x: 0, y: 0, z: 0 }, size: { x: SX, y: SY, z: SZ } }],
});

const dir = join(process.cwd(), 'assess', 'water-fixture');
mkdirSync(dir, { recursive: true });
writeFileSync(join(dir, '方块实体特写.litematic'), bytes);
console.log('wrote', bytes.length, 'bytes');
