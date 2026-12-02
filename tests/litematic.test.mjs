import assert from 'node:assert/strict';
import test from 'node:test';
import { gzipSync } from 'node:zlib';

import { bitsPerEntry, decodeLitematic, encodeTestLitematic, packLongs, unpackLongs } from '../src/shared/litematic.js';
import { parseNbt } from '../src/shared/nbt.js';
import { inflateIfNeeded } from '../src/shared/nbt-node.js';

test('bitsPerEntry matches Litematica width rules', () => {
  assert.equal(bitsPerEntry(1), 2);
  assert.equal(bitsPerEntry(2), 2);
  assert.equal(bitsPerEntry(4), 2);
  assert.equal(bitsPerEntry(5), 3);
  assert.equal(bitsPerEntry(30), 5);
  assert.equal(bitsPerEntry(256), 8);
  assert.equal(bitsPerEntry(257), 9);
});

test('packed longs round-trip across word boundaries', () => {
  const values = Array.from({ length: 200 }, (_, i) => (i * 13) % 30);
  const packed = packLongs(values, 5);
  const unpacked = unpackLongs(packed, 5, values.length);
  assert.deepEqual([...unpacked], values);
});

test('unpack matches the documented Litematica example', () => {
  const longs = new BigInt64Array([0x1084_4210_8410_8400n, 0x4210_8420_8400_0842n]);
  const values = unpackLongs(longs, 5, 12);
  assert.deepEqual([...values], [0, 0, 1, 1, 1, 2, 2, 2, 2, 2, 1, 1]);
});

test('decode a tiny litematic (gzip + uncompressed)', () => {
  const size = { x: 2, y: 2, z: 2 };
  const palette = ['minecraft:air', 'minecraft:stone', { Name: 'minecraft:oak_stairs', Properties: { facing: 'east' } }];
  // air, stone, stairs, ... in y-major, z, x order
  const indices = [0, 1, 2, 0, 1, 2, 1, 1];
  const nbt = encodeTestLitematic({ size, palette, indices, name: '2x2 demo' });

  const doc = decodeLitematic(nbt);
  assert.equal(doc.format, 'litematica');
  assert.equal(doc.meta.name, '2x2 demo');
  assert.equal(doc.totalBlocks, 6);
  assert.deepEqual(doc.size, { x: 2, y: 2, z: 2 });
  assert.equal(doc.stats.distinctBlocks, 2);
  assert.equal(doc.regions.length, 1);
  assert.equal(doc.regions[0].indices.length, 8);

  const stoneEntry = doc.palette.find((p) => p.short === 'stone');
  assert.ok(stoneEntry);
  assert.equal(stoneEntry.opaque, true);
  const stairs = doc.palette.find((p) => p.short === 'oak_stairs');
  assert.equal(stairs.shape, 'stairs');
  assert.equal(stairs.props.facing, 'east');

  const gz = new Uint8Array(gzipSync(nbt));
  const doc2 = decodeLitematic(inflateIfNeeded(gz));
  assert.equal(doc2.totalBlocks, doc.totalBlocks);
});

test('negative region size normalises origin', () => {
  const size = { x: -3, y: 1, z: 1 };
  const palette = ['minecraft:stone'];
  const indices = [0, 0, 0];
  const nbt = encodeTestLitematic({ size, position: { x: 5, y: 0, z: 0 }, palette, indices });
  const doc = decodeLitematic(nbt);
  assert.equal(doc.bounds.min.x, 3);
  assert.equal(doc.totalBlocks, 3);
});

test('parseNbt reads every primitive tag type', () => {
  const nbt = encodeTestLitematic({
    size: { x: 1, y: 1, z: 1 },
    palette: ['minecraft:stone'],
    indices: [0],
  });
  const root = parseNbt(nbt);
  assert.equal(typeof root.value.Version, 'number');
  assert.equal(typeof root.value.MinecraftDataVersion, 'number');
  assert.equal(typeof root.value.Regions.Main.Position.x, 'number');
  assert.ok(root.value.Regions.Main.BlockStates instanceof BigInt64Array);
});
