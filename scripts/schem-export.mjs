/**
 * Convert a decoded litematic into a Sponge schematic v3 (`.schem`) NBT payload.
 *
 * WebSchematics only understands `.schem`, so this bridges our data model when we
 * want to render the same build with it.
 */
import { gzipSync } from 'node:zlib';
import { writeNbt } from '../src/shared/litematic.js';

/** Minimal varint writer for Sponge's BlockData array. */
function writeVarInts(values) {
  const out = [];
  for (const value of values) {
    let v = value >>> 0;
    while (v >= 0x80) {
      out.push((v & 0x7f) | 0x80);
      v >>>= 7;
    }
    out.push(v);
  }
  return new Uint8Array(out);
}

/**
 * @param {{ size: {x:number,y:number,z:number}, palette: Array<{name:string, props: Record<string,string>}>, regions: Array<{ pos: {x:number,y:number,z:number}, size: {x:number,y:number,z:number}, indices: Uint32Array }>, dataVersion?: number }} doc
 */
export function toSpongeSchematic(doc, options = {}) {
  // WebSchematics reads Width/Height/Length straight from the root, i.e. it
  // expects the old Sponge v2 layout. `flat: true` writes that shape.
  const flat = options.flat === true;
  const { size } = doc;
  const W = size.x;
  const H = size.y;
  const L = size.z;
  const total = W * H * L;

  // Palette: "minecraft:name[props]" -> id, starting from air.
  const keyOf = (entry) => {
    if (!entry) return 'minecraft:air';
    const name = entry.name ?? entry.short;
    const props = entry.props ?? {};
    const keys = Object.keys(props).sort();
    if (keys.length === 0) return name;
    return `${name}[${keys.map((k) => `${k}=${props[k]}`).join(',')}]`;
  };

  const palette = new Map([['minecraft:air', 0]]);
  const blockData = new Uint32Array(total);
  for (const region of doc.regions) {
    const { pos, size: rs, indices } = region;
    if (!indices) continue;
    for (let y = 0; y < rs.y; y += 1) {
      for (let z = 0; z < rs.z; z += 1) {
        for (let x = 0; x < rs.x; x += 1) {
          const local = indices[(y * rs.z + z) * rs.x + x];
          const entry = doc.palette[local];
          if (!entry || entry.air) continue;
          const key = keyOf(entry);
          let id = palette.get(key);
          if (id === undefined) {
            id = palette.size;
            palette.set(key, id);
          }
          const wx = pos.x + x;
          const wy = pos.y + y;
          const wz = pos.z + z;
          if (wx < 0 || wy < 0 || wz < 0 || wx >= W || wy >= H || wz >= L) continue;
          blockData[(wy * L + wz) * W + wx] = id;
        }
      }
    }
  }

  const payload = {
    Version: 3,
    DataVersion: doc.dataVersion ?? 3953,
    Width: W,
    Height: H,
    Length: L,
    Offset: [0, 0, 0],
    PaletteMax: palette.size,
    Palette: Object.fromEntries(palette),
    BlockData: writeVarInts(blockData),
    BlockEntities: [],
  };
  const nbt = writeNbt(flat ? { ...payload, BlockData: Uint8Array.from(blockData) } : { Schematic: payload });

  return gzipSync(Buffer.from(nbt.buffer ?? nbt, nbt.byteOffset ?? 0, nbt.byteLength ?? nbt.length));
}
