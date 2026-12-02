/**
 * Block-entity fixture: chests (single/double), ender chest, shulker box, signs,
 * bed and a skull. These blocks have no usable model JSON, so they exercise the
 * code-model table.
 * Not shipped; used only by the local verification run.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { encodeTestLitematic } from '../src/shared/litematic.js';

const SX = 16;
const SY = 6;
const SZ = 10;

const palette = [
  'minecraft:air',
  'minecraft:stone',
  { Name: 'minecraft:chest', Properties: { facing: 'south', type: 'single', waterlogged: 'false' } },
  { Name: 'minecraft:chest', Properties: { facing: 'south', type: 'left', waterlogged: 'false' } },
  { Name: 'minecraft:chest', Properties: { facing: 'south', type: 'right', waterlogged: 'false' } },
  { Name: 'minecraft:ender_chest', Properties: { facing: 'north', waterlogged: 'false' } },
  { Name: 'minecraft:shulker_box', Properties: { facing: 'up' } },
  { Name: 'minecraft:oak_sign', Properties: { rotation: '8', waterlogged: 'false' } },
  { Name: 'minecraft:red_bed', Properties: { facing: 'south', occupied: 'false', part: 'head' } },
  { Name: 'minecraft:red_bed', Properties: { facing: 'south', occupied: 'false', part: 'foot' } },
  { Name: 'minecraft:skeleton_skull', Properties: { rotation: '0' } },
  { Name: 'minecraft:oak_wall_sign', Properties: { facing: 'north', waterlogged: 'false' } },
  { Name: 'minecraft:light_blue_shulker_box', Properties: { facing: 'north' } },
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

const chest = 'minecraft:chest[facing=south,type=single,waterlogged=false]';
const chestLeft = 'minecraft:chest[facing=south,type=left,waterlogged=false]';
const chestRight = 'minecraft:chest[facing=south,type=right,waterlogged=false]';
const sign = 'minecraft:oak_sign[rotation=8,waterlogged=false]';
const wallSign = 'minecraft:oak_wall_sign[facing=north,waterlogged=false]';
const bedHead = 'minecraft:red_bed[facing=south,occupied=false,part=head]';
const bedFoot = 'minecraft:red_bed[facing=south,occupied=false,part=foot]';

set(2, 1, 2, chest);
set(4, 1, 2, chestRight);
set(5, 1, 2, chestLeft);
set(8, 1, 2, 'minecraft:ender_chest[facing=north,waterlogged=false]');
set(10, 1, 2, 'minecraft:shulker_box[facing=up]');
set(12, 1, 2, 'minecraft:light_blue_shulker_box[facing=north]');
set(2, 1, 6, sign);
set(4, 1, 6, wallSign);
set(6, 1, 6, bedFoot);
set(6, 1, 7, bedHead);
set(10, 1, 6, 'minecraft:skeleton_skull[rotation=0]');

const indices = new Array(SX * SY * SZ).fill(0);
for (const [k, v] of cells) {
  const [x, y, z] = k.split(',').map(Number);
  indices[(y * SZ + z) * SX + x] = v;
}

const bytes = encodeTestLitematic({
  size: { x: SX, y: SY, z: SZ },
  palette,
  indices,
  name: '方块实体测试',
  author: 'verify',
  regions: [{ name: 'main', pos: { x: 0, y: 0, z: 0 }, size: { x: SX, y: SY, z: SZ } }],
});

const dir = join(process.cwd(), 'assess', 'water-fixture');
mkdirSync(dir, { recursive: true });
writeFileSync(join(dir, '方块实体测试.litematic'), bytes);
console.log('wrote', bytes.length, 'bytes');
