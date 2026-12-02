/**
 * Redstone/overlay fixture: dust on the ground, dust under a slab (must be
 * hidden), and dust next to a wall.
 * Not shipped; used only by the local verification run.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { encodeTestLitematic } from '../src/shared/litematic.js';

const SX = 12;
const SY = 6;
const SZ = 10;

const palette = [
  'minecraft:air',
  'minecraft:stone',
  'minecraft:smooth_quartz_slab',
  {
    Name: 'minecraft:redstone_wire',
    Properties: { east: 'side', north: 'side', power: '15', south: 'side', west: 'side' },
  },
  {
    Name: 'minecraft:redstone_wire',
    Properties: { east: 'none', north: 'none', power: '0', south: 'none', west: 'none' },
  },
];
const index = new Map(
  palette.map((p, i) => [
    typeof p === 'string' ? p : `${p.Name}[${Object.entries(p.Properties).map(([k, v]) => `${k}=${v}`).join(',')}]`,
    i,
  ]),
);
const wireAll = 'minecraft:redstone_wire[east=side,north=side,power=15,south=side,west=side]';
const wireDot = 'minecraft:redstone_wire[east=none,north=none,power=0,south=none,west=none]';

const cells = new Map();
const set = (x, y, z, block) => {
  if (x < 0 || y < 0 || z < 0 || x >= SX || y >= SY || z >= SZ) return;
  if (!index.has(block)) throw new Error(`palette missing ${block}`);
  cells.set(`${x},${y},${z}`, index.get(block));
};

for (let x = 0; x < SX; x += 1) {
  for (let z = 0; z < SZ; z += 1) set(x, 0, z, 'minecraft:stone');
}

// Open dust lines on top of the floor.
for (let x = 0; x < SX; x += 1) set(x, 1, 1, wireAll);
for (let z = 0; z < SZ; z += 1) set(6, 1, z, wireAll);

// Dust with a full block directly above: vanilla hides it completely.
set(2, 1, 5, wireDot);
set(2, 2, 5, 'minecraft:stone');
set(3, 1, 5, wireDot);
set(3, 2, 5, 'minecraft:stone');
// Dust under a stair (partial block): the dust must still be visible beside it.
set(4, 1, 5, wireDot);
set(4, 2, 5, 'minecraft:smooth_quartz_slab');

// Dust next to a wall (visible up to the wall face).
for (let z = 5; z < 8; z += 1) {
  set(9, 1, z, wireDot);
  set(10, 1, z, 'minecraft:stone');
  set(10, 2, z, 'minecraft:stone');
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
  name: '红石遮挡测试',
  author: 'verify',
  regions: [{ name: 'main', pos: { x: 0, y: 0, z: 0 }, size: { x: SX, y: SY, z: SZ } }],
});

const dir = join(process.cwd(), 'assess', 'water-fixture');
mkdirSync(dir, { recursive: true });
writeFileSync(join(dir, '红石遮挡测试.litematic'), bytes);
console.log('wrote', bytes.length, 'bytes');
