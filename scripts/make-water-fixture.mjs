/**
 * Build a fixture that exercises the fluid renderer:
 *   - a sloping channel (source + levels 1..7)
 *   - a vertical waterfall column (level 8 = falling)
 *   - a still pool with a stone basin
 * Not shipped; used only by the local verification run.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { encodeTestLitematic } from '../src/shared/litematic.js';

const SX = 10;
const SY = 8;
const SZ = 10;

const palette = [
  'minecraft:air',
  'minecraft:stone',
  { Name: 'minecraft:water', Properties: { level: '0' } },
];
for (let level = 1; level <= 8; level += 1) {
  palette.push({ Name: 'minecraft:water', Properties: { level: String(level) } });
}
const index = new Map(
  palette.map((p, i) => [typeof p === 'string' ? p : `${p.Name}[level=${p.Properties.level}]`, i]),
);

const cells = new Map(); // "x,y,z" -> palette index
const key = (x, y, z) => `${x},${y},${z}`;

const set = (x, y, z, block) => {
  if (x < 0 || y < 0 || z < 0 || x >= SX || y >= SY || z >= SZ) return;
  if (!index.has(block)) throw new Error(`palette missing ${block}`);
  cells.set(key(x, y, z), index.get(block));
};

for (let x = 0; x < SX; x += 1) {
  for (let z = 0; z < SZ; z += 1) set(x, 0, z, 'minecraft:stone');
}

// Sloping channel along +x at z = 2: source then decreasing levels.
for (let i = 0; i < 7; i += 1) {
  set(i, 1, 2, i === 0 ? 'minecraft:water[level=0]' : `minecraft:water[level=${i}]`);
}

// Waterfall: source at the top of a 4-high column, falling blocks below.
for (let y = 1; y <= 5; y += 1) set(4, y, 6, y === 5 ? 'minecraft:water[level=0]' : 'minecraft:water[level=8]');

// Still pool in a stone basin at z = 8.
for (let x = 1; x <= 4; x += 1) {
  for (let z = 7; z <= 9; z += 1) set(x, 1, z, 'minecraft:water[level=0]');
}

const indices = new Array(SX * SY * SZ).fill(0);
for (const [k, v] of cells) {
  const [x, y, z] = k.split(',').map(Number);
  indices[(y * SZ + z) * SX + x] = v;
}

const bytes = encodeTestLitematic({
  size: { x: SX, y: SY, z: SZ },
  palette,
  indices,
  name: '流体渲染测试',
  author: 'verify',
  regions: [{ name: 'main', pos: { x: 0, y: 0, z: 0 }, size: { x: SX, y: SY, z: SZ } }],
});

const dir = join(process.cwd(), 'assess', 'water-fixture');
mkdirSync(dir, { recursive: true });
writeFileSync(join(dir, '流体渲染测试.litematic'), bytes);
console.log('wrote', join(dir, '流体渲染测试.litematic'), bytes.length, 'bytes');
