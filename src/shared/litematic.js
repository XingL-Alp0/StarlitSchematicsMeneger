import { parseNbt, TAG, num, str } from './nbt.js';
import {
  isAirBlock,
  isOpaqueBlock,
  isTransparentBlock,
  blockShape,
  shortName,
} from './blocks.js';
import { hashColor } from './colors.js';

export const LITEMATIC_SIGNATURE = 'litematica';

/** Bits required for `paletteLen` entries, minimum 2 (Litematica's invariant). */
export function bitsPerEntry(paletteLen) {
  if (paletteLen <= 1) return 2;
  return Math.max(2, 32 - Math.clz32(paletteLen - 1));
}

/**
 * Unpack `count` bit-packed entries, little-endian bit order, entries may span
 * two longs (Litematica's "compact" layout).
 * @param {BigInt64Array} longs
 * @param {number} bits
 * @param {number} count
 * @param {Uint32Array} [out]
 */
export function unpackLongs(longs, bits, count, out) {
  const res = out ?? new Uint32Array(count);
  const mask = (1n << BigInt(bits)) - 1n;
  const need = Math.ceil((count * bits) / 64);
  if (longs.length < need && need > 0) {
    throw new Error(`BlockStates 长度不足：需要 ${need} 个 long，实际 ${longs.length}`);
  }
  let word = 0;
  let offset = 0;
  for (let i = 0; i < count; i += 1) {
    const value = (BigInt.asUintN(64, longs[word]) >> BigInt(offset)) | (offset + bits > 64 ? BigInt.asUintN(64, longs[word + 1]) << BigInt(64 - offset) : 0n);
    res[i] = Number(value & mask);
    offset += bits;
    while (offset >= 64) {
      offset -= 64;
      word += 1;
    }
  }
  return res;
}

/** Pack values the same way `unpackLongs` expects (used by tests and exporters). */
export function packLongs(values, bits) {
  const out = new BigInt64Array(Math.max(1, Math.ceil((values.length * bits) / 64)));
  let word = 0;
  let offset = 0;
  for (let i = 0; i < values.length; i += 1) {
    const v = BigInt(values[i] >>> 0);
    out[word] |= BigInt.asIntN(64, v << BigInt(offset));
    if (offset + bits > 64) {
      out[word + 1] |= BigInt.asIntN(64, v >> BigInt(64 - offset));
    }
    offset += bits;
    while (offset >= 64) {
      offset -= 64;
      word += 1;
    }
  }
  return out;
}

const MAX_PREVIEW_BLOCKS = 1_400_000;
const MAX_DOC_BLOCKS = 12_000_000;

/**
 * Decode a `.litematic` byte buffer.
 * @param {Uint8Array} bytes inflated NBT payload
 * @param {{ maxBlocks?: number, includeBlocks?: boolean, colorHints?: boolean }} [options]
 */
export function decodeLitematic(bytes, options = {}) {
  const { maxBlocks = MAX_DOC_BLOCKS, includeBlocks = true, colorHints = false } = options;
  const root = parseNbt(bytes);
  const value = root.value ?? {};

  if (!value.Regions || typeof value.Regions !== 'object') {
    throw new Error('不是有效的 litematic 文件：缺少 Regions 标签');
  }

  const meta = value.Metadata ?? {};
  const bounding = pickVec(meta.EnclosingSize) ?? { x: 0, y: 0, z: 0 };
  const offset = pickVec(meta.Offset) ?? { x: 0, y: 0, z: 0 };

  /** @type {Map<string, number>} canonical key -> global palette index */
  const paletteIndex = new Map();
  /** @type {Array<object>} */
  const palette = [];

  const internState = (state) => {
    const name = str(state?.Name, 'minecraft:air');
    const props = new Map();
    const rawProps = state?.Properties;
    if (rawProps && typeof rawProps === 'object') {
      for (const [k, v] of Object.entries(rawProps)) props.set(String(k), String(v));
    }
    const propObj = Object.fromEntries([...props.entries()].sort(([a], [b]) => a.localeCompare(b)));
    const key = `${name}[${Object.entries(propObj).map(([k, v]) => `${k}=${v}`).join(',')}]`;
    const existing = paletteIndex.get(key);
    if (existing !== undefined) return existing;
    const id = palette.length;
    const short = shortName(name);
    const air = isAirBlock(name);
    palette.push({
      id,
      name,
      short,
      props: propObj,
      air,
      opaque: !air && isOpaqueBlock(name, { ...propObj, name }),
      transparent: !air && isTransparentBlock(name),
      shape: air ? 'air' : blockShape(name, propObj),
      color: hashColor(short),
    });
    paletteIndex.set(key, id);
    return id;
  };

  const regionList = Object.entries(value.Regions);
  if (regionList.length === 0) throw new Error('litematic 文件中没有任何区域');

  const regions = [];
  const totals = new Map(); // short name -> count
  // When asked, also keep per-height block counts so the importer can read the
  // build's colour scheme (floor band vs. wall band).
  const yCounts = colorHints ? new Map() : null;
  let totalBlocks = 0;
  let totalVolume = 0;
  let min = null;
  let max = null;
  let grandVolume = 0;

  for (const [regionName, raw] of regionList) {
    if (!raw || typeof raw !== 'object') continue;
    const rawSize = pickVec(raw.Size) ?? { x: 0, y: 0, z: 0 };
    const rawPos = pickVec(raw.Position) ?? { x: 0, y: 0, z: 0 };
    const size = { x: Math.abs(rawSize.x), y: Math.abs(rawSize.y), z: Math.abs(rawSize.z) };
    const pos = {
      x: rawSize.x < 0 ? rawPos.x + rawSize.x + 1 : rawPos.x,
      y: rawSize.y < 0 ? rawPos.y + rawSize.y + 1 : rawPos.y,
      z: rawSize.z < 0 ? rawPos.z + rawSize.z + 1 : rawPos.z,
    };
    const volume = size.x * size.y * size.z;
    if (volume <= 0) continue;
    grandVolume += volume;
    if (grandVolume > maxBlocks) {
      throw new Error(`文件过大（${grandVolume.toLocaleString()} 方块），超出预览上限`);
    }

    const rawPalette = Array.isArray(raw.BlockStatePalette) ? raw.BlockStatePalette : [];
    if (rawPalette.length === 0) continue;
    const localToGlobal = rawPalette.map((s) => internState(s));
    const bits = bitsPerEntry(localToGlobal.length);
    const longs = raw.BlockStates;
    if (!longs) throw new Error(`区域 ${regionName} 缺少 BlockStates`);
    const rawIndices = unpackLongs(longs, bits, volume);

    // Remap region-local palette indices to the document-global palette.
    const indices = new Uint32Array(volume);
    for (let i = 0; i < volume; i += 1) {
      const local = rawIndices[i];
      const global = localToGlobal[local];
      indices[i] = global === undefined ? 0 : global;
    }

    // Count blocks and compute the tight bounding box of non-air blocks.
    let regionNonAir = 0;
    const sx = size.x;
    const sz = size.z;
    for (let i = 0; i < volume; i += 1) {
      const entry = palette[indices[i]];
      if (!entry || entry.air) continue;
      regionNonAir += 1;
      totals.set(entry.short, (totals.get(entry.short) ?? 0) + 1);
      const x = i % sx;
      const z = Math.floor(i / sx) % sz;
      const y = Math.floor(i / (sx * sz));
      const wx = pos.x + x;
      const wy = pos.y + y;
      const wz = pos.z + z;
      if (yCounts) {
        let band = yCounts.get(wy);
        if (!band) {
          band = new Map();
          yCounts.set(wy, band);
        }
        band.set(entry.short, (band.get(entry.short) ?? 0) + 1);
      }
      if (!min) {
        min = { x: wx, y: wy, z: wz };
        max = { x: wx, y: wy, z: wz };
      } else {
        if (wx < min.x) min.x = wx;
        if (wy < min.y) min.y = wy;
        if (wz < min.z) min.z = wz;
        if (wx > max.x) max.x = wx;
        if (wy > max.y) max.y = wy;
        if (wz > max.z) max.z = wz;
      }
    }

    totalBlocks += regionNonAir;
    const volume3 = size.x * size.y * size.z;
    totalVolume += volume3;
    regions.push({
      name: String(regionName),
      pos,
      size,
      volume: volume3,
      nonAir: regionNonAir,
      bits,
      palette: localToGlobal,
      indices: includeBlocks ? indices : undefined,
    });
  }

  // Bounding box: prefer the real content bbox (tight), fall back to metadata.
  let box = { min: { x: 0, y: 0, z: 0 }, size: { x: 1, y: 1, z: 1 } };
  if (min && max) {
    box = {
      min,
      size: { x: Math.max(1, max.x - min.x + 1), y: Math.max(1, max.y - min.y + 1), z: Math.max(1, max.z - min.z + 1) },
    };
  } else if (bounding.x || bounding.y || bounding.z) {
    box = {
      min: { x: offset.x, y: offset.y, z: offset.z },
      size: { x: Math.abs(bounding.x), y: Math.abs(bounding.y), z: Math.abs(bounding.z) },
    };
  }

  // Apply stable colours once the palette is complete.
  const colors = new Map();
  for (const entry of palette) {
    if (!colors.has(entry.short)) colors.set(entry.short, entry.color);
  }

  const topBlocks = [...totals.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 24)
    .map(([short, count]) => ({ short, count, ratio: totalBlocks > 0 ? count / totalBlocks : 0 }));

  const blockCount = totalBlocks;
  const decimation =
    blockCount <= MAX_PREVIEW_BLOCKS ? 1 : blockCount <= MAX_PREVIEW_BLOCKS * 3.4 ? 2 : blockCount <= MAX_PREVIEW_BLOCKS * 8 ? 3 : 4;

  // Colour scheme hints: dominant blocks of the ground band and of the wall
  // band (roof and trim excluded), collected only when the caller asked for it.
  let colorBands;
  if (yCounts && min && max) {
    const top = (counts) =>
      [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 16);
    const height = Math.max(1, max.y - min.y + 1);
    const floorCeiling = min.y + 1;
    const wallFrom = min.y + Math.floor(height * 0.2);
    const wallTo = min.y + Math.floor(height * 0.8);
    const floor = new Map();
    const wall = new Map();
    for (const [y, counts] of yCounts) {
      const target = y <= floorCeiling ? floor : y >= wallFrom && y <= wallTo ? wall : null;
      if (!target) continue;
      for (const [short, n] of counts) target.set(short, (target.get(short) ?? 0) + n);
    }
    colorBands = { floor: top(floor), wall: top(wall) };
  }

  return {
    format: LITEMATIC_SIGNATURE,
    nbtVersion: num(value.Version, 0),
    dataVersion: num(value.MinecraftDataVersion, 0),
    meta: {
      name: str(meta.Name, ''),
      author: str(meta.Author, ''),
      description: str(meta.Description, ''),
      timeCreated: num(meta.TimeCreated, 0),
      timeModified: num(meta.TimeModified, 0),
      regionCount: num(meta.RegionCount, regions.length),
      totalBlocks: num(meta.TotalBlocks, blockCount),
      totalVolume: num(meta.TotalVolume, totalVolume),
      enclosingSize: { x: Math.abs(bounding.x), y: Math.abs(bounding.y), z: Math.abs(bounding.z) },
    },
    bounds: box,
    size: box.size,
    totalBlocks: blockCount,
    totalVolume,
    palette,
    regions,
    stats: { topBlocks, distinctBlocks: totals.size },
    ...(colorBands ? { colorBands } : {}),
    render: {
      decimation,
      pixelBudgetNote: decimation > 1 ? `方块数 ${blockCount.toLocaleString()}，预览按 1/${decimation} 采样` : '',
    },
  };
}

function pickVec(node) {
  if (!node || typeof node !== 'object') return undefined;
  const x = num(node.x ?? node.X, NaN);
  const y = num(node.y ?? node.Y, NaN);
  const z = num(node.z ?? node.Z, NaN);
  if (Number.isNaN(x) || Number.isNaN(y) || Number.isNaN(z)) return undefined;
  return { x, y, z };
}

/** Serialise a document back to a minimal NBT payload (used by tests/exporters). */
export function encodeTestLitematic({ size, position = { x: 0, y: 0, z: 0 }, palette, indices, name = 'test', author = 'tester', dataVersion = 3953 }) {
  const volume = Math.abs(size.x) * Math.abs(size.y) * Math.abs(size.z);
  const bits = bitsPerEntry(palette.length);
  const longs = packLongs(indices ?? new Array(volume).fill(0), bits);
  return writeNbt({
    MinecraftDataVersion: dataVersion,
    Version: 6,
    Metadata: {
      Name: name,
      Author: author,
      Description: '',
      RegionCount: 1,
      TotalBlocks: 0,
      TotalVolume: volume,
      EnclosingSize: { x: size.x, y: size.y, z: size.z },
      TimeCreated: 0n,
      TimeModified: 0n,
    },
    Regions: {
      Main: {
        Position: { x: position.x, y: position.y, z: position.z },
        Size: { x: size.x, y: size.y, z: size.z },
        BlockStatePalette: palette.map((p) => (typeof p === 'string' ? { Name: p } : p)),
        BlockStates: longs,
        TileEntities: [],
      },
    },
  });
}

/* ------------------------------------------------------------------ */
/* Tiny NBT writer (test fixtures + future export features)            */
/* ------------------------------------------------------------------ */

class Writer {
  constructor() {
    this.chunks = [];
    this.length = 0;
  }
  push(bytes) {
    this.chunks.push(bytes);
    this.length += bytes.length;
  }
  u8(v) {
    this.push(new Uint8Array([v & 0xff]));
  }
  u16(v) {
    const b = new Uint8Array(2);
    new DataView(b.buffer).setUint16(0, v & 0xffff, false);
    this.push(b);
  }
  i32(v) {
    const b = new Uint8Array(4);
    new DataView(b.buffer).setInt32(0, v | 0, false);
    this.push(b);
  }
  i64(v) {
    const b = new Uint8Array(8);
    new DataView(b.buffer).setBigInt64(0, BigInt(v), false);
    this.push(b);
  }
  f32(v) {
    const b = new Uint8Array(4);
    new DataView(b.buffer).setFloat32(0, v, false);
    this.push(b);
  }
  f64(v) {
    const b = new Uint8Array(8);
    new DataView(b.buffer).setFloat64(0, v, false);
    this.push(b);
  }
  str(s) {
    const bytes = new TextEncoder().encode(s);
    this.u16(bytes.length);
    this.push(bytes);
  }
  toBytes() {
    const out = new Uint8Array(this.length);
    let offset = 0;
    for (const c of this.chunks) {
      out.set(c, offset);
      offset += c.length;
    }
    return out;
  }
}

function tagTypeOf(v) {
  if (typeof v === 'string') return TAG.STRING;
  if (typeof v === 'bigint') return TAG.LONG;
  if (typeof v === 'boolean') return TAG.BYTE;
  if (typeof v === 'number') return Number.isInteger(v) ? TAG.INT : TAG.DOUBLE;
  if (typeof v === 'object') {
    if (v instanceof BigInt64Array) return TAG.LONG_ARRAY;
    if (v instanceof Int32Array) return TAG.INT_ARRAY;
    if (v instanceof Int8Array) return TAG.BYTE_ARRAY;
    if (Array.isArray(v)) return TAG.LIST;
    return TAG.COMPOUND;
  }
  throw new Error(`无法写出类型 ${typeof v}`);
}

function writePayload(w, v, type = tagTypeOf(v)) {
  switch (type) {
    case TAG.BYTE:
      w.u8(v ? 1 : 0);
      break;
    case TAG.SHORT:
      w.u16(v);
      break;
    case TAG.INT:
      w.i32(v);
      break;
    case TAG.LONG:
      w.i64(v);
      break;
    case TAG.FLOAT:
      w.f32(v);
      break;
    case TAG.DOUBLE:
      w.f64(v);
      break;
    case TAG.STRING:
      w.str(v);
      break;
    case TAG.BYTE_ARRAY: {
      w.i32(v.length);
      for (const b of v) w.u8(b);
      break;
    }
    case TAG.LIST: {
      const itemType = v.length > 0 ? tagTypeOf(v[0]) : TAG.END;
      w.u8(itemType);
      w.i32(v.length);
      for (const item of v) writePayload(w, item, itemType);
      break;
    }
    case TAG.COMPOUND:
      for (const [k, val] of Object.entries(v)) {
        const t = tagTypeOf(val);
        w.u8(t);
        w.str(k);
        writePayload(w, val, t);
      }
      w.u8(TAG.END);
      break;
    case TAG.INT_ARRAY: {
      w.i32(v.length);
      for (const n of v) w.i32(n);
      break;
    }
    case TAG.LONG_ARRAY: {
      w.i32(v.length);
      for (const n of v) w.i64(n);
      break;
    }
    default:
      throw new Error(`无法写出标签类型 ${type}`);
  }
}

export function writeNbt(value, name = '') {
  const w = new Writer();
  w.u8(TAG.COMPOUND);
  w.str(name);
  writePayload(w, value, TAG.COMPOUND);
  return w.toBytes();
}
