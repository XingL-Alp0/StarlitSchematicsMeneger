/**
 * Glass fixture: a row of glass blocks (adjacent faces must not be drawn), a
 * glass block embedded in a stone wall, and a 3x3 window of glass panes.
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
  'minecraft:glass',
  'minecraft:white_stained_glass',
  'minecraft:glass_pane',
  'minecraft:oak_planks',
];
const index = new Map(palette.map((p, i) => [p, i]));

const cells = new Map();
const set = (x, y, z, block) => {
  if (x < 0 || y < 0 || z < 0 || x >= SX || y >= SY || z >= SZ) return;
  cells.set(`${x},${y},${z}`, index.get(block));
};

for (let x = 0; x < SX; x += 1) {
  for (let z = 0; z < SZ; z += 1) set(x, 0, z, 'minecraft:stone');
}

// Row of four touching glass blocks: only the outer shell may render.
for (let x = 1; x <= 4; x += 1) set(x, 1, 1, 'minecraft:glass');

// Glass embedded in a stone wall (its side faces are buried in stone).
for (let y = 1; y <= 3; y += 1) {
  set(7, y, 3, 'minecraft:glass');
  set(6, y, 3, 'minecraft:stone');
  set(8, y, 3, 'minecraft:stone');
}

// A 3x3 pane window in a plank wall.
for (let x = 10; x <= 12; x += 1) {
  for (let y = 1; y <= 3; y += 1) {
    set(x, y, 5, 'minecraft:glass_pane');
    set(x, 1, 6, 'minecraft:oak_planks');
    set(x, 4, 6, 'minecraft:oak_planks');
  }
  set(x, 1, 6, 'minecraft:oak_planks');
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
  name: '玻璃遮挡测试',
  author: 'verify',
  regions: [{ name: 'main', pos: { x: 0, y: 0, z: 0 }, size: { x: SX, y: SY, z: SZ } }],
});

const dir = join(process.cwd(), 'assess', 'water-fixture');
mkdirSync(dir, { recursive: true });
writeFileSync(join(dir, '玻璃遮挡测试.litematic'), bytes);
console.log('wrote', bytes.length, 'bytes');
