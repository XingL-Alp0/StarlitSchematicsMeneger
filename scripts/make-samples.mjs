/**
 * Generate realistic .litematic fixtures for development and manual QA.
 * Usage: node scripts/make-samples.mjs [outDir]
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { bitsPerEntry, packLongs, writeNbt } from '../src/shared/litematic.js';

const outDir = resolve(process.argv[2] ?? join(import.meta.dirname, '..', 'samples'));
mkdirSync(outDir, { recursive: true });

/* ------------------------------------------------------------------ */
/* Palettes                                                            */
/* ------------------------------------------------------------------ */

const STONE = ['minecraft:stone', 'minecraft:stone_bricks', 'minecraft:polished_andesite', 'minecraft:deepslate_bricks'];
const WOOD = ['minecraft:oak_planks', 'minecraft:spruce_planks', 'minecraft:dark_oak_planks'];
const GLASS = ['minecraft:glass', 'minecraft:light_blue_stained_glass'];
const LEAVES = ['minecraft:oak_leaves', 'minecraft:azalea_leaves'];
const LIGHTS = ['minecraft:lantern', 'minecraft:sea_lantern', 'minecraft:glowstone', 'minecraft:shroomlight'];
const REDSTONE = ['minecraft:redstone_block', 'minecraft:repeater', 'minecraft:observer', 'minecraft:piston', 'minecraft:redstone_lamp', 'minecraft:redstone_wire', 'minecraft:stone'];

const state = (name, properties) => (properties ? { Name: name, Properties: properties } : { Name: name });

/* ------------------------------------------------------------------ */
/* Volume helpers                                                      */
/* ------------------------------------------------------------------ */

class Volume {
  constructor(size) {
    this.size = size;
    this.data = new Map(); // "x,y,z" -> state object
  }
  set(x, y, z, block) {
    if (x < 0 || y < 0 || z < 0 || x >= this.size.x || y >= this.size.y || z >= this.size.z) return;
    if (block === null) this.data.delete(`${x},${y},${z}`);
    else this.data.set(`${x},${y},${z}`, typeof block === 'string' ? state(block) : block);
  }
  box(x0, y0, z0, x1, y1, z1, block) {
    for (let y = y0; y <= y1; y += 1)
      for (let z = z0; z <= z1; z += 1)
        for (let x = x0; x <= x1; x += 1) this.set(x, y, z, typeof block === 'function' ? block(x, y, z) : block);
  }
  fill(block) {
    this.box(0, 0, 0, this.size.x - 1, this.size.y - 1, this.size.z - 1, block);
  }
}

function toLitematic(name, author, vol, regionName = 'Main', offset = { x: 0, y: 0, z: 0 }) {
  const { x: sx, y: sy, z: sz } = vol.size;
  const palette = [];
  const paletteIndex = new Map();
  const indexOf = (st) => {
    const key = st.Name + (st.Properties ? JSON.stringify(st.Properties) : '');
    if (!paletteIndex.has(key)) {
      paletteIndex.set(key, palette.length);
      palette.push(st);
    }
    return paletteIndex.get(key);
  };
  // Reserve index 0 for air so empty cells pack cheaply.
  if (!paletteIndex.has('minecraft:air')) {
    paletteIndex.set('minecraft:air', 0);
    palette.push({ Name: 'minecraft:air' });
  }
  const indices = new Array(sx * sy * sz).fill(0);
  for (let y = 0; y < sy; y += 1) {
    for (let z = 0; z < sz; z += 1) {
      for (let x = 0; x < sx; x += 1) {
        const st = vol.data.get(`${x},${y},${z}`);
        const i = (y * sz + z) * sx + x;
        if (st) indices[i] = indexOf(st);
      }
    }
  }
  const bits = bitsPerEntry(palette.length);
  const longs = packLongs(indices, bits);
  const volume = sx * sy * sz;
  const nonAir = indices.filter((i) => i !== 0).length;
  return {
    name,
    bytes: gzipSync(
      writeNbt({
        MinecraftDataVersion: 3953, // 1.21
        Version: 6,
        Metadata: {
          Name: name,
          Author: author,
          Description: '由 Starlit 示例生成器创建的测试投影',
          RegionCount: 1,
          TotalBlocks: nonAir,
          TotalVolume: volume,
          EnclosingSize: { x: sx, y: sy, z: sz },
          TimeCreated: BigInt(Date.now()),
          TimeModified: BigInt(Date.now()),
        },
        Regions: {
          [regionName]: {
            Position: offset,
            Size: { x: sx, y: sy, z: sz },
            BlockStatePalette: palette,
            BlockStates: longs,
            TileEntities: [],
          },
        },
      }),
    ),
  };
}

/* ------------------------------------------------------------------ */
/* Sample 1: a two-storey house                                        */
/* ------------------------------------------------------------------ */

function buildHouse() {
  const size = { x: 19, y: 15, z: 15 };
  const v = new Volume(size);
  const pick = (arr, x, y, z) => arr[(x * 3 + y * 5 + z * 7) % arr.length];

  // foundation + floor
  v.box(0, 0, 0, 18, 0, 14, (x, y, z) => pick(STONE, x, y, z));
  // walls with windows
  for (let y = 1; y <= 12; y += 1) {
    for (let z = 0; z <= 14; z += 1) {
      for (let x = 0; x <= 18; x += 1) {
        const onEdge = x === 0 || x === 18 || z === 0 || z === 14;
        if (!onEdge) continue;
        if (y === 6 || y === 7) {
          const isWindow = (x + z) % 3 !== 0 && x !== 0 && x !== 18 && z !== 0 && z !== 14;
          v.set(x, y, z, isWindow ? pick(GLASS, x, y, z) : pick(WOOD, x, y, z));
        } else {
          v.set(x, y, z, pick(WOOD, x, y, z));
        }
      }
    }
  }
  // corner logs
  for (const [x, z] of [[0, 0], [18, 0], [0, 14], [18, 14]]) {
    for (let y = 0; y <= 13; y += 1) v.set(x, y, z, 'minecraft:stripped_oak_log');
  }
  // interior floor divider
  v.box(1, 6, 1, 17, 6, 13, 'minecraft:spruce_planks');
  // roof: stepped pyramid above the walls
  for (let layer = 0; layer < 4; layer += 1) {
    const inset = layer;
    v.box(inset, 13 + layer, inset, 18 - inset, 13 + layer, 14 - inset, 'minecraft:dark_oak_planks');
  }
  // door
  v.set(9, 1, 14, null);
  v.set(9, 2, 14, null);
  v.set(9, 1, 14, state('minecraft:oak_door', { facing: 'north', half: 'lower' }));
  v.set(9, 2, 14, state('minecraft:oak_door', { facing: 'north', half: 'upper' }));
  // balcony
  v.box(14, 7, 0, 18, 7, 2, 'minecraft:oak_fence');
  // lights
  for (const [x, z] of [[4, 4], [14, 4], [4, 10], [14, 10], [9, 7]]) {
    v.set(x, 12, z, pick(LIGHTS, x, 1, z));
  }
  v.set(9, 5, 7, 'minecraft:lantern');
  // garden
  v.box(1, 0, 1, 4, 1, 4, () => pick(LEAVES, 1, 2, 3));
  return toLitematic('森林小屋 · 双层木屋', 'Starlit', v);
}

/* ------------------------------------------------------------------ */
/* Sample 2: a redstone clock tower                                    */
/* ------------------------------------------------------------------ */

function buildRedstone() {
  const size = { x: 13, y: 11, z: 13 };
  const v = new Volume(size);
  const pick = (arr, x, y, z) => arr[(x * 7 + y * 3 + z * 11) % arr.length];
  v.box(0, 0, 0, 12, 0, 12, (x, y, z) => pick(STONE, x, y, z));
  // pillars
  for (const [x, z] of [[1, 1], [11, 1], [1, 11], [11, 11]]) {
    for (let y = 1; y <= 9; y += 1) v.set(x, y, z, 'minecraft:polished_deepslate');
  }
  // ring of redstone
  for (let y = 1; y <= 3; y += 1) {
    for (let x = 2; x <= 10; x += 1) {
      v.set(x, y, 2, pick(REDSTONE, x, y, 2));
      v.set(x, y, 10, pick(REDSTONE, x, y, 10));
    }
    for (let z = 2; z <= 10; z += 1) {
      v.set(2, y, z, pick(REDSTONE, 2, y, z));
      v.set(10, y, z, pick(REDSTONE, 10, y, z));
    }
  }
  // clock face
  for (let y = 5; y <= 8; y += 1) {
    for (let z = 5; z <= 7; z += 1) v.set(6, y, z, y === 7 ? 'minecraft:redstone_lamp' : 'minecraft:target');
  }
  // roof
  v.box(0, 10, 0, 12, 10, 12, 'minecraft:smooth_stone');
  v.box(3, 10, 3, 9, 10, 9, 'minecraft:redstone_block');
  return toLitematic('红石钟楼 · 可堆叠时钟', 'Starlit', v);
}

/* ------------------------------------------------------------------ */
/* Sample 3: a small lamp post (tiny)                                  */
/* ------------------------------------------------------------------ */

function buildLamp() {
  const size = { x: 3, y: 7, z: 3 };
  const v = new Volume(size);
  v.box(1, 0, 1, 1, 5, 1, 'minecraft:stripped_spruce_log');
  v.box(0, 6, 0, 2, 6, 2, 'minecraft:spruce_slab');
  v.set(1, 6, 1, 'minecraft:lantern');
  v.box(0, 0, 0, 2, 0, 2, 'minecraft:stone_bricks');
  return toLitematic('街灯 · 小品', 'Starlit', v);
}

/* ------------------------------------------------------------------ */
/* Sample 4: a statue-ish figure (medium)                              */
/* ------------------------------------------------------------------ */

function buildStatue() {
  const size = { x: 9, y: 14, z: 9 };
  const v = new Volume(size);
  v.box(0, 0, 0, 8, 1, 8, 'minecraft:polished_diorite');
  v.box(2, 2, 2, 6, 3, 6, 'minecraft:quartz_block');
  v.box(3, 4, 3, 5, 9, 5, 'minecraft:quartz_pillar');
  v.box(2, 10, 2, 6, 12, 6, 'minecraft:white_concrete');
  v.box(3, 11, 1, 5, 11, 1, 'minecraft:white_concrete');
  v.box(1, 13, 1, 7, 13, 7, 'minecraft:white_stained_glass');
  v.set(4, 13, 4, 'minecraft:sea_lantern');
  return toLitematic('白石雕像 · 广场中心件', 'Starlit', v);
}

/* ------------------------------------------------------------------ */
/* Sample 5: multi-region test                                         */
/* ------------------------------------------------------------------ */

function buildMultiRegion() {
  const a = new Volume({ x: 5, y: 5, z: 5 });
  a.fill('minecraft:oak_planks');
  const b = new Volume({ x: 4, y: 4, z: 4 });
  b.fill('minecraft:glass');
  const files = [a, b];
  const regions = {};
  let offsetX = 0;
  for (const [i, vol] of files.entries()) {
    const { x: sx, y: sy, z: sz } = vol.size;
    const palette = [{ Name: 'minecraft:air' }];
    const map = new Map([['minecraft:air', 0]]);
    const indices = new Array(sx * sy * sz).fill(0);
    for (let y = 0; y < sy; y += 1)
      for (let z = 0; z < sz; z += 1)
        for (let x = 0; x < sx; x += 1) {
          const st = vol.data.get(`${x},${y},${z}`);
          if (!st) continue;
          if (!map.has(st.Name)) {
            map.set(st.Name, palette.length);
            palette.push(st);
          }
          indices[(y * sz + z) * sx + x] = map.get(st.Name);
        }
    regions[`Part${i + 1}`] = {
      Position: { x: offsetX, y: 0, z: 0 },
      Size: { x: sx, y: sy, z: sz },
      BlockStatePalette: palette,
      BlockStates: packLongs(indices, bitsPerEntry(palette.length)),
      TileEntities: [],
    };
    offsetX += sx + 2;
  }
  const bytes = gzipSync(
    writeNbt({
      MinecraftDataVersion: 3953,
      Version: 6,
      Metadata: {
        Name: '多区域组合测试',
        Author: 'Starlit',
        Description: '两个独立区域的组合投影',
        RegionCount: 2,
        TotalBlocks: 254,
        TotalVolume: 378,
        EnclosingSize: { x: 11, y: 5, z: 5 },
        TimeCreated: 0n,
        TimeModified: 0n,
      },
      Regions: regions,
    }),
  );
  return { name: '多区域组合测试', bytes };
}

/* ------------------------------------------------------------------ */

const samples = [buildHouse(), buildRedstone(), buildLamp(), buildStatue(), buildMultiRegion()];
for (const sample of samples) {
  const file = join(outDir, `${sample.name.replace(/[\\/:*?"<>|·\s]/g, '_')}.litematic`);
  writeFileSync(file, sample.bytes);
  console.log(`${file} (${sample.bytes.length} B)`);
}
