/** Bubble columns (drag=true upward, drag=false downward) inside water. */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { encodeTestLitematic } from '../src/shared/litematic.js';

const SX = 10;
const SY = 8;
const SZ = 6;

const palette = [
  'minecraft:air',
  'minecraft:stone',
  { Name: 'minecraft:water', Properties: { level: '0' } },
  { Name: 'minecraft:bubble_column', Properties: { drag: 'true' } },
  { Name: 'minecraft:bubble_column', Properties: { drag: 'false' } },
];
const key = (p) =>
  typeof p === 'string' ? p : `${p.Name}[${Object.entries(p.Properties).map(([k, v]) => `${k}=${v}`).join(',')}]`;
const index = new Map(palette.map((p, i) => [key(p), i]));

const cells = new Map();
const set = (x, y, z, block) => {
  if (x < 0 || y < 0 || z < 0 || x >= SX || y >= SY || z >= SZ) return;
  cells.set(`${x},${y},${z}`, index.get(block));
};

for (let x = 0; x < SX; x += 1) for (let z = 0; z < SZ; z += 1) set(x, 0, z, 'minecraft:stone');

// A pool, then two bubble columns inside it.
for (let x = 2; x <= 6; x += 1) {
  for (let z = 1; z <= 4; z += 1) {
    for (let y = 1; y <= 4; y += 1) set(x, y, z, 'minecraft:water[level=0]');
  }
}
set(3, 1, 2, 'minecraft:bubble_column[drag=true]');
set(3, 2, 2, 'minecraft:bubble_column[drag=true]');
set(3, 3, 2, 'minecraft:bubble_column[drag=true]');
set(5, 1, 2, 'minecraft:bubble_column[drag=false]');
set(5, 2, 2, 'minecraft:bubble_column[drag=false]');
set(5, 3, 2, 'minecraft:bubble_column[drag=false]');

const indices = new Array(SX * SY * SZ).fill(0);
for (const [k, v] of cells) {
  const [x, y, z] = k.split(',').map(Number);
  indices[(y * SZ + z) * SX + x] = v;
}

const bytes = encodeTestLitematic({
  size: { x: SX, y: SY, z: SZ },
  palette,
  indices,
  name: '气泡柱测试',
  author: 'verify',
  regions: [{ name: 'main', pos: { x: 0, y: 0, z: 0 }, size: { x: SX, y: SY, z: SZ } }],
});

const dir = join(process.cwd(), 'assess', 'water-fixture');
mkdirSync(dir, { recursive: true });
writeFileSync(join(dir, '气泡柱测试.litematic'), bytes);
console.log('wrote', bytes.length, 'bytes');
