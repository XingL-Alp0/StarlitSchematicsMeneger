/**
 * Large fixture (>150k blocks) so the renderer picks 1/2 resolution.
 * Used to check that downsampled meshes stay watertight (no 1-unit gaps).
 * Not shipped; used only by the local verification run.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { encodeTestLitematic } from '../src/shared/litematic.js';

const SX = 60;
const SY = 60;
const SZ = 60;

const palette = ['minecraft:air', 'minecraft:stone_bricks', 'minecraft:water', 'minecraft:oak_planks'];
const index = new Map(palette.map((p, i) => [p, i]));

const indices = new Array(SX * SY * SZ).fill(0);
const put = (x, y, z, block) => {
  if (x >= 0 && y >= 0 && z >= 0 && x < SX && y < SY && z < SZ) {
    indices[(y * SZ + z) * SX + x] = index.get(block);
  }
};

// Solid block + walls.
for (let x = 0; x < SX; x += 1) {
  for (let z = 0; z < SZ; z += 1) {
    put(x, 0, z, 'minecraft:stone_bricks');
    if (x === 0 || z === 0 || x === SX - 1 || z === SZ - 1) {
      for (let y = 1; y < 12; y += 1) put(x, y, z, 'minecraft:stone_bricks');
    }
  }
}

// Water basin.
for (let x = 5; x < 30; x += 1) {
  for (let z = 5; z < 30; z += 1) put(x, 1, z, 'minecraft:water');
}

// A hollow plank house inside.
for (let x = 35; x < 50; x += 1) {
  for (let z = 35; z < 50; z += 1) {
    for (let y = 1; y <= 8; y += 1) {
      const edge = x === 35 || x === 49 || z === 35 || z === 49 || y === 8;
      if (edge) put(x, y, z, 'minecraft:oak_planks');
    }
  }
}

const bytes = encodeTestLitematic({
  size: { x: SX, y: SY, z: SZ },
  palette,
  indices,
  name: '低精度渲染测试',
  author: 'verify',
  regions: [{ name: 'main', pos: { x: 0, y: 0, z: 0 }, size: { x: SX, y: SY, z: SZ } }],
});

const dir = join(process.cwd(), 'assess', 'water-fixture');
mkdirSync(dir, { recursive: true });
writeFileSync(join(dir, '低精度渲染测试.litematic'), bytes);
console.log('wrote', bytes.length, 'bytes');
