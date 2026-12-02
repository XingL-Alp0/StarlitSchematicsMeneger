import assert from 'node:assert/strict';
import test from 'node:test';
import { deflateRawSync } from 'node:zlib';
import { PNG } from 'pngjs';

import { ZipArchive } from '../electron/lib/zip.mjs';
import {
  AtlasBuilder,
  ModelRegistry,
  buildQuads,
  matchesCondition,
  parseCondition,
  tintColor,
  variantsFor,
} from '../electron/lib/texturepack.mjs';

/* ------------------------------------------------------------------ */
/* Tiny zip writer (store/deflate) for fixtures                        */
/* ------------------------------------------------------------------ */

function buildZip(files) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const nameBuf = Buffer.from(name, 'utf8');
    const raw = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8');
    const deflated = deflateRawSync(raw);
    const useDeflate = deflated.length < raw.length;
    const body = useDeflate ? deflated : raw;
    const method = useDeflate ? 8 : 0;
    const crc = crc32(raw);

    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    nameBuf.copy(local, 30);
    locals.push(local, body);

    const central = Buffer.alloc(46 + nameBuf.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    nameBuf.copy(central, 46);
    centrals.push(central);

    offset += local.length + body.length;
  }
  const centralBuf = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(Object.keys(files).length, 8);
  eocd.writeUInt16LE(Object.keys(files).length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, centralBuf, eocd]);
}

const crcTable = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function makePng(size, rgba) {
  const png = new PNG({ width: size, height: size });
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const i = (y * size + x) << 2;
      png.data[i] = rgba[0];
      png.data[i + 1] = rgba[1];
      png.data[i + 2] = rgba[2];
      png.data[i + 3] = 255;
    }
  }
  return PNG.sync.write(png);
}

/* ------------------------------------------------------------------ */
/* Zip                                                                 */
/* ------------------------------------------------------------------ */

test('zip reader reads stored and deflated entries', async () => {
  const bigText = 'x'.repeat(5000);
  const zipBuf = buildZip({
    'a.txt': 'hello',
    'nested/b.json': JSON.stringify({ ok: true }),
    'big.txt': bigText,
  });
  const zip = new ZipArchive(zipBuf);
  assert.equal(zip.read('a.txt').toString('utf8'), 'hello');
  assert.deepEqual(zip.readJson('nested/b.json'), { ok: true });
  assert.equal(zip.read('big.txt').toString('utf8'), bigText);
  assert.deepEqual(zip.names('nested/'), ['nested/b.json']);
  assert.equal(zip.read('missing'), undefined);
});

test('zip reader rejects non-zip data', () => {
  assert.throws(() => new ZipArchive(Buffer.from('not a zip file at all')), /zip|jar/i);
});

/* ------------------------------------------------------------------ */
/* Blockstate conditions                                               */
/* ------------------------------------------------------------------ */

test('parseCondition handles equality, ranges, sets and logic', () => {
  const cond = parseCondition({ facing: 'north', half: 'top', level: '>=3', mode: 'a|b' });
  assert.equal(cond.length, 4);
  assert.deepEqual(cond[2], { key: 'level', op: 'gte', value: '3' });
  assert.deepEqual(cond[3], { key: 'mode', op: 'in', values: ['a', 'b'] });
  assert.equal(
    matchesCondition(cond, { facing: 'north', half: 'top', level: '4', mode: 'b' }),
    true,
  );
  assert.equal(
    matchesCondition(cond, { facing: 'north', half: 'top', level: '2', mode: 'b' }),
    false,
  );
});

test('parseCondition supports OR groups', () => {
  const cond = parseCondition({ OR: [{ facing: 'north' }, { facing: 'south' }] });
  assert.equal(matchesCondition(cond, { facing: 'south' }), true);
  assert.equal(matchesCondition(cond, { facing: 'east' }), false);
});

test('variantsFor picks the most specific matching variant', () => {
  const def = {
    variants: {
      '': { model: 'fallback' },
      'facing=east,half=bottom': { model: 'specific' },
      'facing=east,half=top': { model: 'other' },
    },
  };
  assert.deepEqual(variantsFor(def, { facing: 'east', half: 'bottom' }).map((v) => v.model), ['specific']);
  assert.deepEqual(variantsFor(def, { facing: 'west', half: 'top' }).map((v) => v.model), ['fallback']);
});

/* ------------------------------------------------------------------ */
/* Model resolution and quads                                          */
/* ------------------------------------------------------------------ */

test('ModelRegistry flattens parent chains and texture refs', () => {
  const zipBuf = buildZip({
    'assets/minecraft/models/block/child.json': JSON.stringify({
      parent: 'block/parent',
      textures: { side: 'block/child_side' },
    }),
    'assets/minecraft/models/block/parent.json': JSON.stringify({
      parent: 'block/root',
      textures: { top: 'block/parent_top' },
    }),
    'assets/minecraft/models/block/root.json': JSON.stringify({
      textures: { particle: '#top', all: { sprite: 'block/root_all' } },
    }),
  });
  const zip = new ZipArchive(zipBuf);
  const registry = new ModelRegistry(zip);
  const resolved = registry.resolve('minecraft:block/child');
  assert.equal(resolved.textures.side, 'block/child_side');
  assert.equal(resolved.textures.top, 'block/parent_top');
  assert.equal(resolved.textures.particle, '#top');
  assert.equal(ModelRegistry.resolveTextureRef(resolved.textures, '#particle'), 'block/parent_top');
  assert.equal(ModelRegistry.resolveTextureRef(resolved.textures, '#all'), 'block/root_all');
  assert.equal(ModelRegistry.resolveTextureRef(resolved.textures, 'block/direct'), 'block/direct');
});

test('buildQuads keeps every UV inside the texture and on the right plane', () => {
  const elements = [
    {
      from: [0, 0, 0],
      to: [16, 16, 16],
      faces: {
        up: { texture: '#all', uv: [0, 0, 16, 16] },
        down: { texture: '#all', uv: [0, 0, 16, 16] },
        north: { texture: '#all', uv: [0, 0, 16, 16] },
      },
    },
  ];
  const quads = buildQuads(elements, () => 'block/test');
  assert.equal(quads.length, 3);

  const up = quads.find((q) => q.f === 'up');
  assert.ok(up);
  for (const v of up.v) assert.equal(v[1], 1, 'up face must sit at y=1');
  for (const q of quads) {
    for (const [u, v] of q.uv) {
      assert.ok(u >= 0 && u <= 1, `u out of range: ${u}`);
      assert.ok(v >= 0 && v <= 1, `v out of range: ${v}`);
    }
  }
});

test('winding is clockwise from outside, so the renderer must reverse it', () => {
  // The renderer emits (0,2,1) / (0,3,2); that triangle must point outward.
  const elements = [
    { from: [0, 0, 0], to: [16, 16, 16], faces: { up: { texture: '#all' }, north: { texture: '#all' }, east: { texture: '#all' } } },
  ];
  const quads = buildQuads(elements, () => 'block/test');
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const expected = { up: [0, 1, 0], north: [0, 0, -1], east: [1, 0, 0] };
  for (const q of quads) {
    const n = cross(sub(q.v[2], q.v[0]), sub(q.v[1], q.v[0]));
    const len = Math.hypot(...n) || 1;
    // `+ 0` normalises -0, which deepEqual treats as different from 0.
    const unit = n.map((c) => Math.round((c / len) * 1000) / 1000 + 0);
    assert.deepEqual(unit, expected[q.f], `${q.f} normal ${unit} should be ${expected[q.f]}`);
  }
});

test('faces without uv use the vanilla derived rectangle', () => {
  // Half-height block: the north face may only use the bottom half of the sprite.
  const slab = [{ from: [0, 0, 0], to: [16, 8, 16], faces: { north: { texture: '#all' }, up: { texture: '#all' } } }];
  const quads = buildQuads(slab, () => 'block/test');
  const north = quads.find((q) => q.f === 'north');
  const up = quads.find((q) => q.f === 'up');
  // north: [16-x2, 16-y2, 16-x1, 16-y1] = [0, 8, 16, 16] -> v in 0.5..1
  const vs = north.uv.map(([, v]) => v);
  assert.deepEqual(vs, [0.5, 0.5, 1, 1]);
  // up: [x1, z1, x2, z2] = full sprite
  assert.deepEqual(up.uv, [
    [0, 0],
    [1, 0],
    [1, 1],
    [0, 1],
  ]);
});

test('face rotation permutes corners without moving the sampled rectangle', () => {
  const flat = [{ from: [0, 0, 0], to: [16, 16, 16], faces: { up: { texture: '#all', uv: [2, 3, 10, 11], rotation: 90 } } }];
  const quads = buildQuads(flat, () => 'block/test');
  const uv = quads[0].uv;
  const us = uv.map(([u]) => u);
  const vs = uv.map(([, v]) => v);
  // Same footprint as [2,3,10,11] / 16, just re-ordered.
  assert.equal(Math.min(...us), 2 / 16);
  assert.equal(Math.max(...us), 10 / 16);
  assert.equal(Math.min(...vs), 3 / 16);
  assert.equal(Math.max(...vs), 11 / 16);
  // ...and it is actually a permutation, not the identity.
  assert.notDeepEqual(uv, [
    [2 / 16, 3 / 16],
    [10 / 16, 3 / 16],
    [10 / 16, 11 / 16],
    [2 / 16, 11 / 16],
  ]);
});

test('blockstate rotation follows Minecraft sign conventions', () => {
  // A marker hugging the east side (+X) must move to +Z (south) with y=90.
  const east = [{ from: [14, 0, 7], to: [16, 16, 9], faces: { up: { texture: '#all' } } }];
  const rotatedY = buildQuads(east, () => 'block/test', { rotation: { y: 90 } });
  const zs = rotatedY[0].v.map((p) => p[2]);
  assert.ok(Math.min(...zs) >= 0.4, `expected the marker near +Z, z=${zs}`);

  // x=90 tips +Y towards −Z (north): a marker lying on top ends up on the north
  // face, so its z collapses towards 0 while its y keeps the old z spread.
  const top = [{ from: [6, 14, 6], to: [10, 16, 10], faces: { up: { texture: '#all' } } }];
  const rotatedX = buildQuads(top, () => 'block/test', { rotation: { x: 90 } });
  const ys = rotatedX[0].v.map((p) => p[1]);
  const zsX = rotatedX[0].v.map((p) => p[2]);
  assert.ok(Math.max(...zsX) < 0.2, `expected the marker against the north face, z=${zsX}`);
  assert.ok(Math.min(...ys) > 0.3 && Math.max(...ys) < 0.7, `expected y to keep the old z spread, y=${ys}`);
});

test('cullface is rotated together with the variant', () => {
  const stairs = [
    {
      from: [0, 0, 0],
      to: [16, 8, 16],
      faces: { up: { texture: '#all', cullface: 'up' }, north: { texture: '#all', cullface: 'north' } },
    },
  ];
  const rotated = buildQuads(stairs, () => 'block/test', { rotation: { y: 90 } });
  const upFace = rotated.find((q) => q.f === 'up');
  // A y-rotation keeps up as up; it must still cull against the block above.
  assert.equal(upFace.cull, 'up');
  const northFace = rotated.find((q) => q.f === 'north');
  // north (−Z) turns into east (+X) after +90° around Y (Minecraft convention).
  assert.equal(northFace.cull, 'east', `north should rotate to east, got ${northFace.cull}`);
});

test('buildQuads applies element rotation for angled models', () => {
  const crossed = [
    {
      from: [0.8, 0, 8],
      to: [15.2, 16, 8],
      rotation: { origin: [8, 8, 8], axis: 'y', angle: 45 },
      faces: { north: { texture: '#all' }, south: { texture: '#all' } },
    },
  ];
  const quads = buildQuads(crossed, () => 'block/test');
  assert.equal(quads.length, 2);
  const zs = quads.flatMap((q) => q.v.map((p) => p[2]));
  assert.ok(Math.max(...zs) - Math.min(...zs) > 0.3, 'a 45° element rotation must spread vertices in z');
});

test('tint only applies when the model asks for it', () => {
  assert.equal(tintColor('grass_block', {}, -1, 'block/grass_block_top'), undefined);
  const grass = tintColor('grass_block', {}, 0, 'block/grass_block_top');
  assert.ok(grass && grass[1] > grass[0], 'grass should tint green');
  const water = tintColor('water', {}, 2, 'block/water_still');
  assert.ok(water && water[2] > water[0], 'water should tint blue');
  const leaves = tintColor('oak_leaves', {}, 1, 'block/oak_leaves');
  assert.ok(leaves && leaves[1] > leaves[0]);
  assert.equal(tintColor('cherry_leaves', {}, 1, 'block/cherry_leaves'), undefined);
  // Redstone wire brightness follows signal strength.
  const off = tintColor('redstone_wire', { power: '0' }, 0, 'block/redstone_wire_dot');
  const on = tintColor('redstone_wire', { power: '15' }, 0, 'block/redstone_wire_dot');
  assert.ok(on[0] > off[0]);
});

/* ------------------------------------------------------------------ */
/* Atlas                                                               */
/* ------------------------------------------------------------------ */

test('atlas packs every tile into its own UV rect', () => {
  const atlas = new AtlasBuilder(32, 2);
  const png = makePng(32, [200, 100, 50, 255]);
  const tileA = atlas.add('block/a', { data: Buffer.alloc(32 * 32 * 4, 200), size: 32 });
  const tileB = atlas.add('block/b', { data: Buffer.alloc(32 * 32 * 4, 100), size: 32 });
  assert.notEqual(tileA, tileB);
  assert.equal(atlas.add('block/a', { data: Buffer.alloc(0), size: 32 }), tileA);

  const built = atlas.build();
  assert.equal(built.png.width, built.width);
  assert.equal(built.height % 36, 0);
  const rect = built.uv(tileA);
  assert.ok(rect[0] > 0 && rect[0] < 1);
  assert.ok(rect[2] > rect[0]);
  assert.ok(rect[3] > rect[1]);
  // Pixels inside the first tile must carry the source colour.
  const px = built.png.data;
  const x = Math.floor(rect[0] * built.width);
  const y = Math.floor(rect[1] * built.height);
  const i = (y * built.width + x) * 4;
  assert.ok(px[i] >= 190, `expected ~200, got ${px[i]}`);
  void png;
});
