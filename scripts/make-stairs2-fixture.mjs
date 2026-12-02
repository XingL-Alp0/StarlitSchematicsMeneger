/** Upside-down stairs, including a legacy state without `shape`. */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { encodeTestLitematic } from '../src/shared/litematic.js';

const SX = 10;
const SY = 5;
const SZ = 6;

const palette = [
  'minecraft:air',
  'minecraft:stone',
  { Name: 'minecraft:stone_brick_stairs', Properties: { facing: 'north', half: 'bottom', shape: 'straight' } },
  { Name: 'minecraft:stone_brick_stairs', Properties: { facing: 'north', half: 'top', shape: 'straight' } },
  // Legacy / partial state: no `shape`, no `waterlogged`.
  { Name: 'minecraft:stone_brick_stairs', Properties: { facing: 'north', half: 'top' } },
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

for (let x = 1; x <= 3; x += 1) {
  set(x, 1, 2, 'minecraft:stone_brick_stairs[facing=north,half=bottom,shape=straight]');
  set(x + 4, 1, 2, 'minecraft:stone_brick_stairs[facing=north,half=top,shape=straight]');
  // Same stair, but the state only carries facing/half.
  set(x + 1, 3, 4, 'minecraft:stone_brick_stairs[facing=north,half=top]');
  set(x + 1, 4, 4, 'minecraft:stone');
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
  name: '倒置楼梯测试2',
  author: 'verify',
  regions: [{ name: 'main', pos: { x: 0, y: 0, z: 0 }, size: { x: SX, y: SY, z: SZ } }],
});

const dir = join(process.cwd(), 'assess', 'water-fixture');
mkdirSync(dir, { recursive: true });
writeFileSync(join(dir, '倒置楼梯测试2.litematic'), bytes);
console.log('wrote', bytes.length, 'bytes');
