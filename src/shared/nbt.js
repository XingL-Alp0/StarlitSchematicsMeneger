/**
 * Minimal, dependency-free NBT (Named Binary Tag) reader.
 *
 * - Big-endian only, as used by Minecraft / Litematica.
 * - Longs are returned as `bigint` so 64-bit values never lose precision.
 * - Compressed payloads are NOT inflated here: the caller inflates first
 *   (see `src/shared/nbt-node.js`), which keeps this module bundle-safe for the
 *   renderer.
 */

export const TAG = Object.freeze({
  END: 0,
  BYTE: 1,
  SHORT: 2,
  INT: 3,
  LONG: 4,
  FLOAT: 5,
  DOUBLE: 6,
  BYTE_ARRAY: 7,
  STRING: 8,
  LIST: 9,
  COMPOUND: 10,
  INT_ARRAY: 11,
  LONG_ARRAY: 12,
});

// Minecraft NBT is big-endian on disk. DataView's second arg is littleEndian,
// so every read passes false.
const BE = false;

class Cursor {
  constructor(bytes) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    this.bytes = bytes;
    this.pos = 0;
  }
  need(n) {
    if (this.pos + n > this.view.byteLength) {
      throw new Error(`NBT 数据被截断：偏移 ${this.pos} 处还需要 ${n} 字节`);
    }
  }
  u8() {
    this.need(1);
    return this.view.getUint8(this.pos++);
  }
  i8() {
    this.need(1);
    return this.view.getInt8(this.pos++);
  }
  i16() {
    this.need(2);
    const v = this.view.getInt16(this.pos, BE);
    this.pos += 2;
    return v;
  }
  u16() {
    this.need(2);
    const v = this.view.getUint16(this.pos, BE);
    this.pos += 2;
    return v;
  }
  i32() {
    this.need(4);
    const v = this.view.getInt32(this.pos, BE);
    this.pos += 4;
    return v;
  }
  i64() {
    this.need(8);
    const v = this.view.getBigInt64(this.pos, BE);
    this.pos += 8;
    return v;
  }
  f32() {
    this.need(4);
    const v = this.view.getFloat32(this.pos, BE);
    this.pos += 4;
    return v;
  }
  f64() {
    this.need(8);
    const v = this.view.getFloat64(this.pos, BE);
    this.pos += 8;
    return v;
  }
  str() {
    const len = this.u16();
    this.need(len);
    const slice = this.bytes.subarray(this.pos, this.pos + len);
    this.pos += len;
    return utf8.decode(slice);
  }
}

const utf8 = new TextDecoder('utf-8', { fatal: false });

function readPayload(cur, type) {
  switch (type) {
    case TAG.BYTE:
      return cur.i8();
    case TAG.SHORT:
      return cur.i16();
    case TAG.INT:
      return cur.i32();
    case TAG.LONG:
      return cur.i64();
    case TAG.FLOAT:
      return cur.f32();
    case TAG.DOUBLE:
      return cur.f64();
    case TAG.BYTE_ARRAY: {
      const n = cur.i32();
      if (n < 0) throw new Error(`非法的 byte 数组长度 ${n}`);
      cur.need(n);
      const out = new Int8Array(n);
      for (let i = 0; i < n; i += 1) out[i] = cur.i8();
      return out;
    }
    case TAG.STRING:
      return cur.str();
    case TAG.LIST: {
      const itemType = cur.u8();
      const n = cur.i32();
      if (n < 0) throw new Error(`非法的列表长度 ${n}`);
      if (n > 0 && itemType === TAG.END) throw new Error('NBT 列表元素类型为 TAG_End 但长度大于 0');
      if (n > 64_000_000) throw new Error(`拒绝为 ${n} 个元素分配列表`);
      const out = new Array(n);
      for (let i = 0; i < n; i += 1) out[i] = readPayload(cur, itemType);
      return out;
    }
    case TAG.COMPOUND: {
      const out = {};
      for (;;) {
        const t = cur.u8();
        if (t === TAG.END) break;
        const name = cur.str();
        out[name] = readPayload(cur, t);
      }
      return out;
    }
    case TAG.INT_ARRAY: {
      const n = cur.i32();
      if (n < 0) throw new Error(`非法的 int 数组长度 ${n}`);
      cur.need(n * 4);
      const out = new Int32Array(n);
      for (let i = 0; i < n; i += 1) out[i] = cur.i32();
      return out;
    }
    case TAG.LONG_ARRAY: {
      const n = cur.i32();
      if (n < 0) throw new Error(`非法的 long 数组长度 ${n}`);
      cur.need(n * 8);
      const out = new BigInt64Array(n);
      for (let i = 0; i < n; i += 1) out[i] = cur.i64();
      return out;
    }
    default:
      throw new Error(`未知的 NBT 标签类型 ${type}`);
  }
}

/**
 * Parse an uncompressed NBT payload.
 * @param {Uint8Array} bytes
 * @returns {{ name: string, value: Record<string, any>, type: number }}
 */
export function parseNbt(bytes) {
  if (!(bytes instanceof Uint8Array)) throw new TypeError('parseNbt 需要 Uint8Array');
  const cur = new Cursor(bytes);
  const type = cur.u8();
  if (type === TAG.END) return { name: '', value: {}, type: TAG.END };
  const name = cur.str();
  const value = readPayload(cur, type);
  return { name, value, type };
}

/* ------------------------------------------------------------------ */
/* Convenience accessors                                               */
/* ------------------------------------------------------------------ */

export const num = (v, fallback = 0) => {
  if (typeof v === 'number') return v;
  if (typeof v === 'bigint') return Number(v);
  return fallback;
};

export const str = (v, fallback = '') => (typeof v === 'string' ? v : fallback);

export function getPath(root, ...path) {
  let node = root;
  for (const key of path) {
    if (node == null || typeof node !== 'object') return undefined;
    node = node[key];
  }
  return node;
}

export const isResourceLocation = (s) =>
  typeof s === 'string' && /^[a-z0-9_.-]+:[a-z0-9_./-]+$/i.test(s);
