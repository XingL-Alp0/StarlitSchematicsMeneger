import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { decodeLitematic, encodeTestLitematic } from '../src/shared/litematic.js';
import { parseNbt, TAG } from '../src/shared/nbt.js';
import { inflateIfNeeded } from '../src/shared/nbt-node.js';

/**
 * Regression suite for the on-disk NBT byte order.
 *
 * Real `.litematic` files are **big-endian**. Reading them as little-endian
 * still "works" against fixtures produced by our own writer, which is exactly
 * how a byte-order bug can hide — so this file pins the format with raw bytes
 * and, when available, with actual game files from `assess/test`.
 */

/** Hand-assembled big-endian NBT: { name: "测试", Value: 5023, Ratio: 1.5 } */
function bigEndianFixture() {
  const writeString = (parts, s) => {
    const bytes = Buffer.from(s, 'utf8');
    const len = Buffer.alloc(2);
    len.writeUInt16BE(bytes.length);
    parts.push(len, bytes);
  };
  const parts = [];
  parts.push(Buffer.from([TAG.COMPOUND, 0x00, 0x00])); // root compound, empty name
  parts.push(Buffer.from([TAG.STRING]));
  writeString(parts, 'name');
  writeString(parts, '测试');
  parts.push(Buffer.from([TAG.INT]));
  writeString(parts, 'Value');
  const int = Buffer.alloc(4);
  int.writeInt32BE(5023);
  parts.push(int);
  parts.push(Buffer.from([TAG.DOUBLE]));
  writeString(parts, 'Ratio');
  const dbl = Buffer.alloc(8);
  dbl.writeDoubleBE(1.5);
  parts.push(dbl);
  parts.push(Buffer.from([TAG.END]));
  return new Uint8Array(Buffer.concat(parts));
}

test('NBT reader decodes big-endian strings, ints and doubles', () => {
  const root = parseNbt(bigEndianFixture());
  assert.equal(root.value.name, '测试');
  assert.equal(root.value.Value, 5023);
  assert.equal(root.value.Ratio, 1.5);
});

test('writer emits big-endian bytes (matches the on-disk format)', () => {
  const bytes = encodeTestLitematic({
    size: { x: 1, y: 1, z: 1 },
    palette: ['minecraft:stone'],
    indices: [0],
    dataVersion: 5023,
  });
  // Root: TAG_Compound + empty name.
  assert.equal(bytes[0], TAG.COMPOUND);
  assert.equal(bytes[1], 0);
  assert.equal(bytes[2], 0);
  // First named tag: TAG_Int, name length 0x0014 = "MinecraftDataVersion".
  assert.equal(bytes[3], TAG.INT);
  assert.equal(bytes.readUInt16BE ? 0 : 0, 0); // keep Buffer polyfill out of the assert path
  assert.equal((bytes[4] << 8) | bytes[5], 20);
  assert.equal(Buffer.from(bytes.slice(6, 26)).toString('utf8'), 'MinecraftDataVersion');
  const value = ((bytes[26] << 24) | (bytes[27] << 16) | (bytes[28] << 8) | bytes[29]) >>> 0;
  assert.equal(value, 5023);
});

test('decodeLitematic round-trips through the big-endian writer', () => {
  const palette = ['minecraft:air', 'minecraft:stone', 'minecraft:oak_stairs'];
  const nbt = encodeTestLitematic({
    size: { x: 2, y: 1, z: 2 },
    palette,
    indices: [0, 1, 1, 2],
    name: '字节序测试',
  });
  const doc = decodeLitematic(nbt, { includeBlocks: false });
  assert.equal(doc.totalBlocks, 3);
  assert.deepEqual(doc.size, { x: 2, y: 1, z: 2 });
});

/**
 * Decode every real projection in `assess/test` when the developer has them.
 * These files are produced by Litematica itself, so they are the ground truth
 * for field order, string encoding and compression.
 */
const REAL_DIR = join(import.meta.dirname, '..', 'assess', 'test');
const realFiles = existsSync(REAL_DIR)
  ? readdirSync(REAL_DIR).filter((f) => f.endsWith('.litematic'))
  : [];

test('decodes real Litematica files from assess/test', { skip: realFiles.length === 0 }, () => {
  assert.ok(realFiles.length > 0);
  const failures = [];
  for (const file of realFiles) {
    try {
      const bytes = inflateIfNeeded(readFileSync(join(REAL_DIR, file)));
      const doc = decodeLitematic(bytes, { includeBlocks: false });
      assert.ok(doc.size.x > 0 && doc.size.y > 0 && doc.size.z > 0, `${file}: empty bounds`);
      assert.ok(doc.totalBlocks > 0, `${file}: no blocks`);
      assert.ok(doc.palette.length > 1, `${file}: palette too small`);
      assert.ok(doc.regions.length >= 1, `${file}: no regions`);
    } catch (err) {
      failures.push(`${file}: ${err.message}`);
    }
  }
  assert.deepEqual(failures, [], `failed to decode:\n${failures.join('\n')}`);
});

test('real files expose block states with properties', { skip: realFiles.length === 0 }, () => {
  const file = join(REAL_DIR, realFiles[0]);
  const doc = decodeLitematic(inflateIfNeeded(readFileSync(file)));
  assert.ok(doc.palette.some((entry) => Object.keys(entry.props).length > 0), 'expected at least one stateful block');
  assert.ok(doc.regions[0].indices, 'expected decoded block indices');
});
