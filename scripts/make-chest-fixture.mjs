/** Chest close-up: single (all facings) + double chest. */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { encodeTestLitematic } from '../src/shared/litematic.js';

const SX = 10;
const SY = 4;
const SZ = 6;

const mk = (facing, type) => ({
  Name: 'minecraft:chest',
  Properties: { facing, type, waterlogged: 'false' },
});

const palette = [
  'minecraft:air',
  'minecraft:stone',
  mk('north', 'single'),
  mk('east', 'single'),
  mk('south', 'single'),
  mk('south', 'left'),
  mk('south', 'right'),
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

set(1, 1, 1, 'minecraft:chest[facing=north,type=single,waterlogged=false]');
set(3, 1, 1, 'minecraft:chest[facing=east,type=single,waterlogged=false]');
set(5, 1, 1, 'minecraft:chest[facing=south,type=single,waterlogged=false]');
// A double chest facing south: the right half sits at the lower x, the left half
// next to it, so the two 15-wide halves join into one 30-wide chest.
set(3, 1, 4, 'minecraft:chest[facing=south,type=left,waterlogged=false]');
set(2, 1, 4, 'minecraft:chest[facing=south,type=right,waterlogged=false]');

const indices = new Array(SX * SY * SZ).fill(0);
for (const [k, v] of cells) {
  const [x, y, z] = k.split(',').map(Number);
  indices[(y * SZ + z) * SX + x] = v;
}

const bytes = encodeTestLitematic({
  size: { x: SX, y: SY, z: SZ },
  palette,
  indices,
  name: '箱子测试',
  author: 'verify',
  regions: [{ name: 'main', pos: { x: 0, y: 0, z: 0 }, size: { x: SX, y: SY, z: SZ } }],
});

const dir = join(process.cwd(), 'assess', 'water-fixture');
mkdirSync(dir, { recursive: true });
writeFileSync(join(dir, '箱子测试.litematic'), bytes);
console.log('wrote', bytes.length, 'bytes');
