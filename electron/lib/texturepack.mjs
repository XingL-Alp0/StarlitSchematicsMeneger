/**
 * Minecraft block model → renderable quads.
 *
 * Every rule here follows the vanilla model format (FaceBakery) so textures land
 * exactly where the game puts them. The tricky parts, and why they are commented:
 *
 *   1. A face without `uv` gets a **derived** rectangle from the element bounds.
 *      Using 0..16 blindly makes every partial cube (slabs, stairs, torches…)
 *      sample the wrong part of the texture.
 *   2. A face's `rotation` rotates the **corner order**, not the UV rectangle.
 *      Rotating the rect around its centre moves piston arms onto other sprites.
 *   3. blockstate `x` / `y` rotate with Minecraft's sign convention, which is
 *      *not* plain right-handed rotation: `y: 90` maps east → **south**.
 *   4. Rotating the model rotates its cull directions too, otherwise rotated
 *      stairs/fences cull the wrong neighbour and show holes.
 */
import { PNG } from 'pngjs';

export const TILE = 32; // atlas tile (2x native 16px)
export const PAD = 2; // transparent gutter, stops bleeding between tiles
export const CELL = TILE + PAD * 2;

/** Face order is also the index order used by the game. */
export const FACE_NAMES = ['down', 'up', 'north', 'south', 'west', 'east'];

/** Per-face brightness from vanilla's block shading. */
export const FACE_SHADE = Object.freeze({
  down: 0.55,
  up: 1.0,
  north: 0.82,
  south: 0.72,
  west: 0.88,
  east: 0.68,
});

const FACE_INDEX = Object.fromEntries(FACE_NAMES.map((n, i) => [n, i]));

/** Neighbour offset per face (used for culling). */
const FACE_OFFSET = {
  down: [0, -1, 0],
  up: [0, 1, 0],
  north: [0, 0, -1],
  south: [0, 0, 1],
  west: [-1, 0, 0],
  east: [1, 0, 0],
};

/**
 * Vanilla's default UV for a face that omits `uv` (0..16 model space).
 * Down/up derive from x/z; the four sides derive from their own plane.
 */
export function defaultUv(face, from, to) {
  const [x1, y1, z1] = from;
  const [x2, y2, z2] = to;
  switch (face) {
    case 'down':
      return [x1, 16 - z2, x2, 16 - z1];
    case 'up':
      return [x1, z1, x2, z2];
    case 'north':
      return [16 - x2, 16 - y2, 16 - x1, 16 - y1];
    case 'south':
      return [x1, 16 - y2, x2, 16 - y1];
    case 'west':
      return [z1, 16 - y2, z2, 16 - y1];
    case 'east':
    default:
      return [16 - z2, 16 - y2, 16 - z1, 16 - y1];
  }
}

/**
 * Corner positions in vanilla's order (v0..v3). The order fixes which UV corner
 * belongs to which vertex, and it also fixes the winding: these corners are
 * clockwise when seen from outside, so triangles must be emitted reversed
 * (0-2-1 / 0-3-2) or three.js culls the front faces.
 */
function faceCorners(face, from, to) {
  const [x1, y1, z1] = from;
  const [x2, y2, z2] = to;
  switch (face) {
    case 'down':
      return [
        [x1, y1, z2],
        [x2, y1, z2],
        [x2, y1, z1],
        [x1, y1, z1],
      ];
    case 'up':
      return [
        [x1, y2, z1],
        [x2, y2, z1],
        [x2, y2, z2],
        [x1, y2, z2],
      ];
    case 'north':
      return [
        [x2, y2, z1],
        [x1, y2, z1],
        [x1, y1, z1],
        [x2, y1, z1],
      ];
    case 'south':
      return [
        [x1, y2, z2],
        [x2, y2, z2],
        [x2, y1, z2],
        [x1, y1, z2],
      ];
    case 'west':
      return [
        [x1, y2, z1],
        [x1, y2, z2],
        [x1, y1, z2],
        [x1, y1, z1],
      ];
    case 'east':
    default:
      return [
        [x2, y2, z2],
        [x2, y2, z1],
        [x2, y1, z1],
        [x2, y1, z2],
      ];
  }
}

/**
 * Apply a face's `rotation` (0/90/180/270) to the four corner UVs.
 * Vanilla rotates the texture clockwise; the down face is counter-clockwise.
 * The sampled rectangle never moves — only which corner gets which texel.
 */
export function rotateUvCorners(face, uv, rotation) {
  const k = (((Math.round((rotation ?? 0) / 90) % 4) + 4) % 4) | 0;
  if (k === 0) return uv;
  return face === 'down'
    ? uv.map((_, i) => uv[(i + k) % 4])
    : uv.map((_, i) => uv[(i + 4 - k) % 4]);
}

/* ------------------------------------------------------------------ */
/* Variant rotation (Minecraft sign convention, 0..1 space)            */
/* ------------------------------------------------------------------ */

/** One 90° step around X: +Y → −Z (north), matching blockstate `x`. */
function rotX90Steps(p, steps) {
  let [x, y, z] = p;
  const n = ((steps % 4) + 4) % 4;
  for (let i = 0; i < n; i += 1) [y, z] = [z, 1 - y];
  return [x, y, z];
}

/** One 90° step around Y: +X (east) → +Z (south), matching blockstate `y`. */
function rotY90Steps(p, steps) {
  let [x, y, z] = p;
  const n = ((steps % 4) + 4) % 4;
  for (let i = 0; i < n; i += 1) [x, z] = [1 - z, x];
  return [x, y, z];
}

/** Rotate a point by the blockstate variant rotation (x first, then y). */
export function rotateVariant(p, { x = 0, y = 0 } = {}) {
  const byX = rotX90Steps(p, Math.round((x ?? 0) / 90));
  return rotY90Steps(byX, Math.round((y ?? 0) / 90));
}

/** Rotate a cull direction along with the variant. */
export function rotateCullFace(face, rotation) {
  if (!face) return undefined;
  const stepsX = (((Math.round((rotation?.x ?? 0) / 90) % 4) + 4) % 4);
  const stepsY = (((Math.round((rotation?.y ?? 0) / 90) % 4) + 4) % 4);
  if (stepsX === 0 && stepsY === 0) return face;
  // Direction vectors rotate in a -1..1 space: (dx,dz) -> (-dz, dx) per Y step,
  // (dy,dz) -> (dz, -dy) per X step. Using block offsets directly avoids the
  // 0..1 origin shift that point rotation needs.
  let [dx, dy, dz] = FACE_OFFSET[face];
  for (let i = 0; i < stepsX; i += 1) [dy, dz] = [dz, -dy];
  for (let i = 0; i < stepsY; i += 1) [dx, dz] = [-dz, dx];
  const found = Object.entries(FACE_OFFSET).find(
    ([, o]) => o[0] === dx && o[1] === dy && o[2] === dz,
  );
  return found ? found[0] : undefined;
}

/** Right-handed rotation about one axis, used by element `rotation`. */
function rotateAxis(p, axis, deg) {
  if (!deg) return p;
  const rad = (deg * Math.PI) / 180;
  const s = Math.sin(rad);
  const c = Math.cos(rad);
  const [x, y, z] = p;
  if (axis === 0) return [x, y * c - z * s, y * s + z * c];
  // Minecraft's element Y rotation is the negative of the right-hand rule.
  if (axis === 1) return [x * c + z * s, y, -x * s + z * c];
  return [x * c - y * s, x * s + y * c, z];
}

/* ------------------------------------------------------------------ */
/* Quads                                                               */
/* ------------------------------------------------------------------ */

const round5 = (n) => Math.round(n * 100000) / 100000;

/**
 * Turn a model's elements into world-normalised quads.
 *
 * @param {object[]} elements   resolved model elements (0..16 space)
 * @param {(ref: string) => string | undefined} resolveTexture
 * @param {object} [options]
 * @param {{x?: number, y?: number}} [options.rotation] blockstate rotation (deg)
 * @param {(face: string, tintindex: number, texture: string) => number[] | undefined} [options.tintOf]
 */
export function buildQuads(elements, resolveTexture, options = {}) {
  const rotation = { x: options.rotation?.x ?? 0, y: options.rotation?.y ?? 0 };
  const quads = [];

  for (const element of elements ?? []) {
    if (!element?.from || !element?.to || !element?.faces) continue;
    const from = element.from.map((v) => v / 16);
    const to = element.to.map((v) => v / 16);
    const elemRot = element.rotation
      ? {
          axis: element.rotation.axis === 'x' ? 0 : element.rotation.axis === 'z' ? 2 : 1,
          angle: element.rotation.angle ?? 0,
          origin: (element.rotation.origin ?? [8, 8, 8]).map((v) => v / 16),
        }
      : null;

    for (const face of FACE_NAMES) {
      const faceDef = element.faces[face];
      if (!faceDef) continue;
      const texture = resolveTexture(faceDef.texture);
      if (!texture) continue;
      // `redstone_dust_overlay` is a vanilla *additive* glow layer sitting on the
      // exact same plane as the dust line. Without the additive blend it turns
      // into an opaque dark plate and z-fights with the line, so drop it.
      if (texture === 'block/redstone_dust_overlay') continue;

      const uvRect = Array.isArray(faceDef.uv) ? faceDef.uv : defaultUv(face, element.from, element.to);
      const [u1, v1, u2, v2] = uvRect;
      const corners = faceCorners(face, from, to);
      const baseUv = [
        [u1 / 16, v1 / 16],
        [u2 / 16, v1 / 16],
        [u2 / 16, v2 / 16],
        [u1 / 16, v2 / 16],
      ];
      const uvs = rotateUvCorners(face, baseUv, faceDef.rotation);

      const verts = corners.map(([x, y, z]) => {
        let p = [x, y, z];
        if (elemRot) {
          const o = elemRot.origin;
          const d = [p[0] - o[0], p[1] - o[1], p[2] - o[2]];
          const r = rotateAxis(d, elemRot.axis, elemRot.angle);
          p = [r[0] + o[0], r[1] + o[1], r[2] + o[2]];
        }
        return rotateVariant(p, rotation);
      });

      const tint = options.tintOf
        ? options.tintOf(face, Number(faceDef.tintindex ?? -1), texture)
        : undefined;

      quads.push({
        f: face,
        v: verts.map((p) => p.map(round5)),
        uv: uvs.map(([u, v]) => [round5(u), round5(v)]),
        t: texture,
        ...(faceDef.cullface ? { cull: rotateCullFace(faceDef.cullface, rotation) ?? faceDef.cullface } : {}),
        ...(element.ambientocclusion === false ? { ao: 0 } : {}),
        ...(tint ? { tint: tint.map((c) => Math.round(c * 100) / 100) } : {}),
      });
    }
  }
  return quads;
}

/* ------------------------------------------------------------------ */
/* Blockstate conditions                                                */
/* ------------------------------------------------------------------ */

export function parseCondition(cond) {
  if (!cond || typeof cond !== 'object') return [];
  const clauses = [];
  for (const [key, value] of Object.entries(cond)) {
    if (key === 'OR' || key === 'AND') {
      const parts = Array.isArray(value) ? value : [value];
      clauses.push({ logic: key.toLowerCase(), parts: parts.map(parseCondition) });
      continue;
    }
    const text = String(value);
    let op = 'eq';
    let expected = text;
    for (const symbol of ['>=', '<=', '!=', '>', '<']) {
      if (text.startsWith(symbol)) {
        op = symbol === '>' ? 'gt' : symbol === '<' ? 'lt' : symbol === '>=' ? 'gte' : symbol === '<=' ? 'lte' : 'ne';
        expected = text.slice(symbol.length);
        break;
      }
    }
    if (op === 'eq' && text.includes('|')) {
      clauses.push({ key, op: 'in', values: text.split('|') });
    } else {
      clauses.push({ key, op, value: expected });
    }
  }
  return clauses;
}

const toNumber = (v) => {
  const n = Number(v);
  return Number.isNaN(n) ? undefined : n;
};

function compareValues(actual, expected) {
  const na = toNumber(actual);
  const nb = toNumber(expected);
  if (na !== undefined && nb !== undefined) return na - nb;
  return String(actual).localeCompare(String(expected));
}

export function matchesCondition(condition, props) {
  for (const clause of condition) {
    if (clause.logic) {
      const results = clause.parts.map((p) => matchesCondition(p, props));
      if (clause.logic === 'or' ? !results.some(Boolean) : !results.every(Boolean)) return false;
      continue;
    }
    if (!(clause.key in props)) return false;
    const actual = props[clause.key];
    switch (clause.op) {
      case 'in':
        if (!clause.values.includes(String(actual))) return false;
        break;
      case 'gt':
        if (compareValues(actual, clause.value) <= 0) return false;
        break;
      case 'lt':
        if (compareValues(actual, clause.value) >= 0) return false;
        break;
      case 'gte':
        if (compareValues(actual, clause.value) < 0) return false;
        break;
      case 'lte':
        if (compareValues(actual, clause.value) > 0) return false;
        break;
      case 'ne':
        if (String(actual) === clause.value) return false;
        break;
      default:
        if (String(actual) !== clause.value) return false;
    }
  }
  return true;
}

const conditionCount = (key) => (key === '' ? 0 : key.split(',').length);

export function variantsFor(blockdef, props) {
  const variants = blockdef?.variants;
  if (!variants) return [];
  let bestKey;
  let bestScore = -1;
  for (const key of Object.keys(variants)) {
    let ok;
    if (key === '') ok = true;
    else {
      const entries = key.split(',').map((p) => {
        const idx = p.indexOf('=');
        return [p.slice(0, idx), p.slice(idx + 1)];
      });
      ok = matchesCondition(parseCondition(Object.fromEntries(entries)), props);
    }
    if (!ok) continue;
    const score = conditionCount(key);
    if (score > bestScore) {
      bestScore = score;
      bestKey = key;
    }
  }
  if (bestKey === undefined) return [];
  const value = variants[bestKey];
  const list = Array.isArray(value) ? value : [value];
  return list.filter((v) => v && v.model);
}

export function multipartFor(blockdef, props) {
  const out = [];
  for (const part of blockdef?.multipart ?? []) {
    if (!part || !part.apply) continue;
    if (part.when && !matchesCondition(parseCondition(part.when), props)) continue;
    const applies = Array.isArray(part.apply) ? part.apply : [part.apply];
    for (const a of applies) if (a?.model) out.push(a);
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Tint (biome / block colouring)                                       */
/* ------------------------------------------------------------------ */

const GRASS = [0.568, 0.741, 0.349]; // #91BD59 (plains)
const FOLIAGE = [0.466, 0.67, 0.184]; // #77AB2F
const SPRUCE = [0.38, 0.6, 0.38];
const BIRCH = [0.502, 0.655, 0.333];
const LILY_PAD = [0.125, 0.502, 0.188];
const WATER = [0.247, 0.463, 0.894];

const nameIs = (name, want) => name === want || name.endsWith(`:${want}`);
const nameHas = (name, frag) => name.includes(frag);

/** Vanilla redstone wire colour ramp (0..15 power). */
export function redstoneColor(power) {
  const f = Math.max(0, Math.min(15, power)) / 15;
  return [
    f * 0.6 + (f > 0 ? 0.4 : 0.3),
    Math.max(0, Math.min(1, f * f * 0.7 - 0.5)),
    Math.max(0, Math.min(1, f * f * 0.6 - 0.7)),
  ];
}

function leavesColor(name) {
  if (nameHas(name, 'cherry_leaves')) return undefined;
  if (nameHas(name, 'spruce_leaves')) return SPRUCE;
  if (nameHas(name, 'birch_leaves')) return BIRCH;
  return FOLIAGE;
}

/**
 * Colour to multiply a face by. `tintindex < 0` means "no tint" — the model is
 * authoritative here, so a block that merely looks like grass is not tinted.
 */
export function tintColor(blockName, props, tintindex, texturePath) {
  if (tintindex < 0) return undefined;
  const name = String(blockName);
  if (nameIs(name, 'redstone_wire')) {
    const power = Number(props?.power ?? 0);
    return redstoneColor(Number.isFinite(power) ? power : 0);
  }
  if (nameIs(name, 'water') || nameIs(name, 'flowing_water')) return WATER;
  const textureName = String(texturePath ?? '');
  switch (tintindex) {
    case 1:
      return leavesColor(name);
    case 0:
      if (nameHas(name, 'leaves') || nameHas(name, 'vine')) return leavesColor(name);
      if (nameIs(name, 'lily_pad')) return LILY_PAD;
      if (nameIs(name, 'water')) return WATER;
      // Grass block top / side overlay, tall grass, ferns, sugar cane…
      if (
        nameIs(name, 'grass_block') ||
        nameHas(name, 'grass') ||
        nameHas(name, 'fern') ||
        nameIs(name, 'sugar_cane') ||
        nameHas(textureName, 'grass') ||
        nameHas(textureName, 'overlay')
      ) {
        return GRASS;
      }
      return undefined;
    case 2:
      return WATER;
    default:
      return undefined;
  }
}

/* ------------------------------------------------------------------ */
/* Model registry                                                       */
/* ------------------------------------------------------------------ */

const stripNs = (id) => (typeof id === 'string' ? id.replace(/^minecraft:/, '') : '');

export class ModelRegistry {
  constructor(zip) {
    this.zip = zip;
    this.cache = new Map();
  }

  modelJson(id) {
    if (this.cache.has(id)) return this.cache.get(id);
    const path = `assets/minecraft/models/${stripNs(id)}.json`;
    let json;
    try {
      json = this.zip.readJson(path);
    } catch {
      json = undefined;
    }
    this.cache.set(id, json);
    return json;
  }

  /** Flatten the parent chain into `{ elements, textures, ao, translucent }`. */
  resolve(id, depth = 0) {
    if (depth > 10) return { elements: [], textures: {}, ao: true, translucent: false };
    const json = this.modelJson(id);
    if (!json) return { elements: [], textures: {}, ao: true, translucent: false };
    const parent = json.parent
      ? this.resolve(json.parent, depth + 1)
      : { elements: [], textures: {}, ao: true, translucent: false };
    const textures = { ...parent.textures, ...(json.textures ?? {}) };
    const translucent =
      parent.translucent ||
      Object.values(json.textures ?? {}).some((t) => t && typeof t === 'object' && t.force_translucent === true);
    return {
      elements: Array.isArray(json.elements) ? json.elements : parent.elements,
      textures,
      ao: json.ambientocclusion === false ? false : parent.ao,
      translucent,
    };
  }

  /** Follow `#ref` chains; values may be strings or `{ sprite }` objects. */
  static resolveTextureRef(textures, ref) {
    let current = ref;
    const seen = new Set();
    for (let depth = 0; depth < 8; depth += 1) {
      if (typeof current === 'object' && current !== null) {
        current = current.sprite ?? current.texture ?? undefined;
        continue;
      }
      if (typeof current !== 'string' || !current.startsWith('#')) break;
      const key = current.slice(1);
      if (seen.has(key)) return undefined;
      seen.add(key);
      current = textures[key];
    }
    if (typeof current === 'object' && current !== null) current = current.sprite;
    return typeof current === 'string' ? stripNs(current) : undefined;
  }
}

/* ------------------------------------------------------------------ */
/* PNG / atlas                                                          */
/* ------------------------------------------------------------------ */

export function loadTexture(buffer, size = TILE) {
  let png;
  try {
    png = PNG.sync.read(buffer);
  } catch {
    return null;
  }
  const { width, height, data } = png;
  const frameHeight = width > 0 && height > width && height % width === 0 ? width : height;
  // Keep the aspect ratio: entity textures (signs 64x32, heads 64x32) would
  // otherwise be squashed into a square tile.
  const scale = size / Math.max(width, frameHeight);
  const drawW = Math.max(1, Math.round(width * scale));
  const drawH = Math.max(1, Math.round(frameHeight * scale));
  const offX = Math.floor((size - drawW) / 2);
  const offY = Math.floor((size - drawH) / 2);
  const out = Buffer.alloc(size * size * 4);
  let r = 0;
  let g = 0;
  let b = 0;
  let n = 0;
  for (let y = 0; y < drawH; y += 1) {
    for (let x = 0; x < drawW; x += 1) {
      const sx = Math.min(width - 1, Math.floor(((x + 0.5) / drawW) * width));
      const sy = Math.min(frameHeight - 1, Math.floor(((y + 0.5) / drawH) * frameHeight));
      const src = (sy * width + sx) * 4;
      const dst = ((y + offY) * size + (x + offX)) * 4;
      out[dst] = data[src];
      out[dst + 1] = data[src + 1];
      out[dst + 2] = data[src + 2];
      out[dst + 3] = data[src + 3];
      if (data[src + 3] > 8) {
        r += data[src];
        g += data[src + 1];
        b += data[src + 2];
        n += 1;
      }
    }
  }
  return {
    data: out,
    size,
    /** Normalised tile rect the sprite actually occupies (letterboxed). */
    content: [offX / size, offY / size, (offX + drawW) / size, (offY + drawH) / size],
    average: n > 0 ? [Math.round(r / n), Math.round(g / n), Math.round(b / n)] : [128, 128, 128],
    opaque: n === drawW * drawH && drawW === size && drawH === size,
  };
}

export class AtlasBuilder {
  constructor(tileSize = TILE, pad = PAD) {
    this.tile = tileSize;
    this.pad = pad;
    this.cell = tileSize + pad * 2;
    this.tiles = [];
    this.index = new Map();
  }

  add(texturePath, image) {
    if (this.index.has(texturePath)) return this.index.get(texturePath);
    const id = this.tiles.length;
    this.tiles.push({ path: texturePath, image });
    this.index.set(texturePath, id);
    return id;
  }

  idOf(texturePath) {
    return this.index.get(texturePath);
  }

  build() {
    const count = Math.max(1, this.tiles.length);
    const maxCols = 64;
    const cols = Math.min(maxCols, Math.ceil(Math.sqrt(count)));
    const rows = Math.ceil(count / cols);
    // Unpadded on purpose: UVs below use this exact grid.
    const width = cols * this.cell;
    const height = rows * this.cell;
    if (width > 8192 || height > 8192) {
      throw new Error(`纹理图集过大（${width}×${height}），请使用原版客户端 jar`);
    }
    const png = new PNG({ width, height, colorType: 6 });
    png.data.fill(0);
    for (let i = 0; i < this.tiles.length; i += 1) {
      const tile = this.tiles[i];
      const col = i % cols;
      const row = Math.floor(i / cols);
      const ox = col * this.cell + this.pad;
      const oy = row * this.cell + this.pad;
      const src = tile.image.data;
      const size = tile.image.size;

      // Copy the sprite itself.
      for (let y = 0; y < size; y += 1) {
        for (let x = 0; x < size; x += 1) {
          const s = (y * size + x) * 4;
          const d = ((oy + y) * width + (ox + x)) * 4;
          png.data[d] = src[s];
          png.data[d + 1] = src[s + 1];
          png.data[d + 2] = src[s + 2];
          png.data[d + 3] = src[s + 3];
        }
      }

      // Extend the edge texels into the gutter (instead of leaving it
      // transparent). Mipmapping then averages each tile with copies of its own
      // border, so distant blocks stay smooth and no neighbouring sprite bleeds
      // in — transparent padding would instead punch a dotted/dark grid.
      const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
      for (let gy = -this.pad; gy < size + this.pad; gy += 1) {
        for (let gx = -this.pad; gx < size + this.pad; gx += 1) {
          if (gx >= 0 && gx < size && gy >= 0 && gy < size) continue;
          const sx = clamp(gx, 0, size - 1);
          const sy = clamp(gy, 0, size - 1);
          const s = (sy * size + sx) * 4;
          const d = ((oy + gy) * width + (ox + gx)) * 4;
          png.data[d] = src[s];
          png.data[d + 1] = src[s + 1];
          png.data[d + 2] = src[s + 2];
          png.data[d + 3] = src[s + 3];
        }
      }
    }
    return {
      png,
      width,
      height,
      cols,
      rows,
      uv: (id) => {
        const col = id % cols;
        const row = Math.floor(id / cols);
        const insetX = 0.5 / width;
        const insetY = 0.5 / height;
        return [
          (col * this.cell + this.pad) / width + insetX,
          (row * this.cell + this.pad) / height + insetY,
          (col * this.cell + this.pad + this.tile) / width - insetX,
          (row * this.cell + this.pad + this.tile) / height - insetY,
        ];
      },
    };
  }
}

export { FACE_INDEX };
