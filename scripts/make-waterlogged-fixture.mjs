/**
 * Waterlogged fixture: waterlogged stairs / slab / fence next to plain water and
 * air. Vanilla fills the block with water up to 14/16 and the neighbouring water
 * does not draw a wall against it.
 * Not shipped; used only by the local verification run.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { encodeTestLitematic } from '../src/shared/litematic.js';

const SX = 14;
const SY = 6;
const SZ = 8;

const palette = [
  'minecraft:air',
  'minecraft:stone',
  { Name: 'minecraft:water', Properties: { level: '0' } },
  {
    Name: 'minecraft:oak_stairs',
    Properties: { facing: 'east', half: 'bottom', shape: 'straight', waterlogged: 'true' },
  },
  {
    Name: 'minecraft:smooth_stone_slab',
    Properties: { type: 'bottom', waterlogged: 'true' },
  },
  {
    Name: 'minecraft:oak_fence',
    Properties: { east: 'false', north: 'false', south: 'false', waterlogged: 'true', west: 'false' },
  },
  {
    Name: 'minecraft:oak_leaves',
    Properties: { distance: '1', persistent: 'true', waterlogged: 'true' },
  },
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

const stairs = 'minecraft:oak_stairs[facing=east,half=bottom,shape=straight,waterlogged=true]';
const slab = 'minecraft:smooth_stone_slab[type=bottom,waterlogged=true]';
const fence = 'minecraft:oak_fence[east=false,north=false,south=false,waterlogged=true,west=false]';
const leaves = 'minecraft:oak_leaves[distance=1,persistent=true,waterlogged=true]';
const water = 'minecraft:water[level=0]';

// A pool: plain water surrounded by waterlogged blocks.
for (let x = 4; x <= 8; x += 1) {
  for (let z = 3; z <= 6; z += 1) set(x, 1, z, water);
}
set(3, 1, 4, stairs);
set(3, 1, 5, slab);
set(3, 1, 6, fence);
set(9, 1, 4, leaves);
set(4, 2, 3, stairs); // waterlogged stair under nothing (surface must show)
set(5, 2, 3, slab);

const indices = new Array(SX * SY * SZ).fill(0);
for (const [k, v] of cells) {
  const [x, y, z] = k.split(',').map(Number);
  indices[(y * SZ + z) * SX + x] = v;
}

const bytes = encodeTestLitematic({
  size: { x: SX, y: SY, z: SZ },
  palette,
  indices,
  name: '含水方块测试',
  author: 'verify',
  regions: [{ name: 'main', pos: { x: 0, y: 0, z: 0 }, size: { x: SX, y: SY, z: SZ } }],
});

const dir = join(process.cwd(), 'assess', 'water-fixture');
mkdirSync(dir, { recursive: true });
writeFileSync(join(dir, '含水方块测试.litematic'), bytes);
console.log('wrote', bytes.length, 'bytes');
