import * as THREE from 'three';
import type { LitematicDoc, PaletteEntry, Vec3 } from '../types';
import { resolveColor } from '@shared/colors.js';
import { isOpaqueBlock, shortName } from '@shared/blocks.js';

/* ------------------------------------------------------------------ */
/* Texture pack types (produced by the main process from the user's jar) */
/* ------------------------------------------------------------------ */

export interface PackQuad {
  f: string;
  v: Array<[number, number, number]>;
  /** Absolute texture-space UVs (0..1), already face-rotated. */
  uv: Array<[number, number]>;
  t: number;
  cull?: string;
  ao?: number;
  shade?: string;
  tint?: [number, number, number];
}

export interface PackVariant {
  k?: string;
  c?: unknown[];
  q: PackQuad[];
  ao?: number;
  /** 1 = model declares force_translucent (glass etc.) */
  tr?: number;
}

export interface PackBlock {
  v: PackVariant[];
}

export interface PackIndex {
  tile: number;
  /** Blocks whose geometry came from codemodels.mjs (block entities). */
  codeBlocks?: string[];
  atlas: { width: number; height: number; cols: number; rows: number };
  textures: string[];
  blocks: Record<string, PackBlock>;
  blockColors: Record<string, [number, number, number]>;
}

export interface ActivePack {
  id: string;
  name: string;
  minecraftVersion: string;
  atlasDataUrl: string;
  pack: PackIndex;
}

/* ------------------------------------------------------------------ */
/* Pack -> three.js                                                     */
/* ------------------------------------------------------------------ */

export function createAtlasTexture(dataUrl: string): Promise<THREE.Texture> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => {
      const texture = new THREE.Texture(image);
      texture.flipY = false; // UVs are measured from the top of the texture, like the PNG rows
      texture.magFilter = THREE.NearestFilter;
      // Mipmaps keep distant builds smooth; the atlas pads each tile by
      // replicating its own edge texels so mip levels never bleed across tiles.
      texture.minFilter = THREE.LinearMipmapLinearFilter;
      texture.generateMipmaps = true;
      texture.wrapS = THREE.ClampToEdgeWrapping;
      texture.wrapT = THREE.ClampToEdgeWrapping;
      texture.colorSpace = THREE.NoColorSpace;
      texture.anisotropy = 8;
      texture.needsUpdate = true;
      resolve(texture);
    };
    image.onerror = () => reject(new Error('无法解码资源包图集'));
    image.src = dataUrl;
  });
}

/** UV rect of an atlas tile, in 0..1 space. */
export function tileUv(pack: PackIndex, tile: number): [number, number, number, number] {
  const { cols, width, height } = pack.atlas;
  const cell = pack.tile + 4; // PAD = 2 on each side (see packbuilder)
  const col = tile % cols;
  const row = Math.floor(tile / cols);
  const x0 = (col * cell + 2) / width;
  const x1 = (col * cell + 2 + pack.tile) / width;
  const y0 = (row * cell + 2) / height;
  const y1 = (row * cell + 2 + pack.tile) / height;
  return [x0, y0, x1, y1];
}

/* ------------------------------------------------------------------ */
/* Volume preparation                                                   */
/* ------------------------------------------------------------------ */

export interface BuildStats {
  visible: number;
  total: number;
  resolution: number;
  dims: Vec3;
  min: Vec3;
  truncated: boolean;
  textured: boolean;
}

export interface BuiltVolume {
  object: THREE.Group;
  count: number;
  stats: BuildStats;
  /** Full geometry extent (used for the ground grid). */
  size: THREE.Vector3;
  /** Centre of the full geometry extent. */
  center: THREE.Vector3;
  /**
   * Camera framing target. Derived from position percentiles so a handful of
   * stray blocks far from the build do not zoom the whole model out.
   */
  frame: { center: THREE.Vector3; radius: number };
  dispose(): void;
}

const MAX_BLOCKS = 400_000;

export function chooseResolution(doc: LitematicDoc): number {
  const vol = doc.totalBlocks || 0;
  if (vol <= 150_000) return 1;
  if (vol <= 1_000_000) return 2;
  if (vol <= 3_500_000) return 3;
  return 4;
}

/** Full-cube block names, derived from the active pack's geometry. */
/** Plain fluids: drawn by the fluid pass, never as a block model. */
const FLUID_NAMES = new Set([
  'water',
  'lava',
  'flowing_water',
  'flowing_lava',
  // Bubble columns are water-filled; vanilla renders them with the fluid
  // renderer plus bubbles, so they belong to the water layer.
  'bubble_column',
]);
/** Block entities: their geometry comes from codemodels.mjs. */
let ENTITY_NAMES = new Set<string>();
export function setEntityNames(names: Iterable<string> | null) {
  ENTITY_NAMES = new Set(names ?? []);
}

let fullCubeNames: Set<string> | null = null;
/** Derive the full-cube set from the pack's block geometry (null = unknown). */
function setFullCubeNamesFromPack(blocks: Record<string, PackBlock> | null) {
  if (!blocks) return;
  const names: string[] = [];
  for (const [name, def] of Object.entries(blocks)) {
    const variants = def.v ?? [];
    if (variants.length === 0) continue;
    const allFull = variants.every(
      (variant) =>
        variant.q.length >= 6 &&
        variant.q.every((quad) => {
          const xs = quad.v.map((v) => v[0]);
          const ys = quad.v.map((v) => v[1]);
          const zs = quad.v.map((v) => v[2]);
          const span = (arr: number[]) => Math.max(...arr) - Math.min(...arr);
          const spans = [span(xs), span(ys), span(zs)].sort((a, b) => b - a);
          return spans[0] > 0.98 && spans[1] > 0.98;
        }),
    );
    if (allFull) names.push(name);
  }
  fullCubeNames = new Set(names);
}
/** Until the pack is known, fall back to the name-based shape table. */
function isFullCubeName(short: string): boolean {
  if (fullCubeNames && fullCubeNames.size > 0) return fullCubeNames.has(short);
  return true;
}

function rasterise(doc: LitematicDoc, resolution: number) {
  const palette = doc.palette;
  const res = Math.max(1, Math.floor(resolution));
  let gmin: Vec3 | null = null;
  let gmax: Vec3 | null = null;
  for (const r of doc.regions) {
    const lo = r.pos;
    const hi = { x: r.pos.x + r.size.x - 1, y: r.pos.y + r.size.y - 1, z: r.pos.z + r.size.z - 1 };
    if (!gmin) {
      gmin = { ...lo };
      gmax = { ...hi };
    } else {
      gmin = { x: Math.min(gmin.x, lo.x), y: Math.min(gmin.y, lo.y), z: Math.min(gmin.z, lo.z) };
      gmax = { x: Math.max(gmax!.x, hi.x), y: Math.max(gmax!.y, hi.y), z: Math.max(gmax!.z, hi.z) };
    }
  }
  if (!gmin || !gmax) {
    gmin = { ...doc.bounds.min };
    gmax = {
      x: doc.bounds.min.x + Math.max(0, doc.bounds.size.x - 1),
      y: doc.bounds.min.y + Math.max(0, doc.bounds.size.y - 1),
      z: doc.bounds.min.z + Math.max(0, doc.bounds.size.z - 1),
    };
  }
  const W = Math.max(1, Math.floor((gmax.x - gmin.x + 1) / res));
  const H = Math.max(1, Math.floor((gmax.y - gmin.y + 1) / res));
  const D = Math.max(1, Math.floor((gmax.z - gmin.z + 1) / res));
  // One grid per render layer. Keeping them apart means a partial block never
  // hides a neighbour, is never replaced by a full cube when downsampling, and
  // every layer can be drawn in its own pass.
  const grid = new Uint32Array(W * H * D); // 1. full cubes
  const partialGrid = new Uint32Array(W * H * D); // 2. slabs, stairs, fences…
  const entityGrid = new Uint32Array(W * H * D); // 3. chests, shulkers, signs…
  const waterGrid = new Uint32Array(W * H * D); // 4. plain water / lava
  const layerOf = (entry: PaletteEntry): 0 | 1 | 2 | 3 => {
    if (FLUID_NAMES.has(entry.short)) return 3;
    if (ENTITY_NAMES.has(entry.short)) return 2;
    return isFullCubeName(entry.short) ? 0 : 1;
  };
  const gridFor = (layer: number) =>
    layer === 0 ? grid : layer === 1 ? partialGrid : layer === 2 ? entityGrid : waterGrid;

  for (const region of doc.regions) {
    const { pos, size, indices } = region;
    if (!indices) continue;
    const sx = size.x;
    const sz = size.z;
    for (let y = 0; y < size.y; y += 1) {
      const wy = Math.floor((pos.y + y - gmin.y) / res);
      if (wy < 0 || wy >= H) continue;
      for (let z = 0; z < size.z; z += 1) {
        const wz = Math.floor((pos.z + z - gmin.z) / res);
        if (wz < 0 || wz >= D) continue;
        const rowBase = (y * sz + z) * sx;
        const colBase = (wy * D + wz) * W;
        for (let x = 0; x < size.x; x += 1) {
          const local = indices[rowBase + x];
          const entry = palette[local];
          if (!entry || entry.air) continue;
          const wx = Math.floor((pos.x + x - gmin.x) / res);
          if (wx < 0 || wx >= W) continue;
          const target = gridFor(layerOf(entry));
          const idx = colBase + wx;
          if (target[idx] === 0) target[idx] = local + 1;
        }
      }
    }
  }
  // Litematica regions include empty space, so crop to the tight content box.
  // Without this the camera frames a mostly-empty region and the build looks
  // tiny in the viewport / thumbnail.
  let minX = W;
  let minY = H;
  let minZ = D;
  let maxX = -1;
  let maxY = -1;
  let maxZ = -1;
  for (let y = 0; y < H; y += 1) {
    for (let z = 0; z < D; z += 1) {
      const rowBase = (y * D + z) * W;
      for (let x = 0; x < W; x += 1) {
        if (
          grid[rowBase + x] === 0 &&
          partialGrid[rowBase + x] === 0 &&
          entityGrid[rowBase + x] === 0 &&
          waterGrid[rowBase + x] === 0
        ) {
          continue;
        }
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        if (z < minZ) minZ = z;
        if (z > maxZ) maxZ = z;
      }
    }
  }
  if (maxX >= 0 && (maxX - minX + 1 < W || maxY - minY + 1 < H || maxZ - minZ + 1 < D)) {
    const cw = maxX - minX + 1;
    const ch = maxY - minY + 1;
    const cd = maxZ - minZ + 1;
    const cropped = new Uint32Array(cw * ch * cd);
    const croppedPartial = new Uint32Array(cw * ch * cd);
    const croppedEntity = new Uint32Array(cw * ch * cd);
    const croppedWater = new Uint32Array(cw * ch * cd);
    for (let y = 0; y < ch; y += 1) {
      for (let z = 0; z < cd; z += 1) {
        const srcRow = ((y + minY) * D + (z + minZ)) * W + minX;
        const dstRow = (y * cd + z) * cw;
        for (let x = 0; x < cw; x += 1) {
          cropped[dstRow + x] = grid[srcRow + x];
          croppedPartial[dstRow + x] = partialGrid[srcRow + x];
          croppedEntity[dstRow + x] = entityGrid[srcRow + x];
          croppedWater[dstRow + x] = waterGrid[srcRow + x];
        }
      }
    }
    return {
      grid: cropped,
      partialGrid: croppedPartial,
      entityGrid: croppedEntity,
      waterGrid: croppedWater,
      W: cw,
      H: ch,
      D: cd,
      gmin,
      res,
      palette,
    };
  }
  return { grid, partialGrid, entityGrid, waterGrid, W, H, D, gmin, res, palette };
}

/* ------------------------------------------------------------------ */
/* Renderer                                                             */
/* ------------------------------------------------------------------ */

interface Cell {
  entry: PaletteEntry;
  x: number;
  y: number;
  z: number;
}

const FACE_NEIGHBOUR: Record<string, [number, number, number]> = {
  up: [0, 1, 0],
  down: [0, -1, 0],
  north: [0, 0, -1],
  south: [0, 0, 1],
  west: [-1, 0, 0],
  east: [1, 0, 0],
};

/**
 * Per-face light multipliers tuned for display space.
 *
 * Minecraft uses (top 1.0, sides .8/.6) but those factors act on gamma-encoded
 * light in the game's pipeline; applying them raw to sRGB texels looks much
 * darker than players see. These preserve the same ordering at a perceptually
 * matching level.
 */
/** Vanilla per-face brightness (south/east are deliberately darker). */
const FACE_BRIGHTNESS: Record<string, number> = {
  down: 0.55,
  up: 1.0,
  north: 0.82,
  south: 0.72,
  west: 0.88,
  east: 0.68,
};

/**
 * Pick the geometry variants for one block state.
 * `variants` keys are the raw blockstate property strings (e.g.
 * `facing=north,half=bottom,shape=straight`); multipart parts carry a parsed
 * condition in `c` instead.
 */
function selectVariants(block: PackBlock | undefined, props: Record<string, string>): PackVariant[] {
  if (!block) return [];
  const out: PackVariant[] = [];
  const parts: PackVariant[] = [];
  for (const variant of block.v) {
    if (variant.c) {
      if (matchesParsed(variant.c, props)) parts.push(variant);
      continue;
    }
    if (matchesKey(variant.k, props)) out.push(variant);
  }
  if (parts.length > 0) return parts;
  if (out.length > 0) return out;
  // No exact key: keep the most specific variant whose properties are all
  // present and equal (a missing property is ignored, not a mismatch).
  let best = -1;
  const loose: PackVariant[] = [];
  for (const variant of block.v) {
    if (variant.c) continue;
    const score = matchScore(variant.k, props);
    if (score < 0) continue;
    if (score > best) {
      best = score;
      loose.length = 0;
      loose.push(variant);
    } else if (score === best) {
      loose.push(variant);
    }
  }
  return loose;
}

/** How many key properties this state satisfies (used to rank loose matches). */
function matchScore(key: string | undefined, props: Record<string, string>): number {
  if (!key) return 0;
  let matched = 0;
  for (const pair of key.split(',')) {
    const idx = pair.indexOf('=');
    if (idx < 0) continue;
    const actual = props[pair.slice(0, idx)];
    if (actual === undefined) continue;
    if (actual !== pair.slice(idx + 1)) return -1;
    matched += 1;
  }
  return matched;
}

function matchesKey(key: string | undefined, props: Record<string, string>, partial = false) {
  if (!key) return true;
  if (partial) return matchScore(key, props) >= 0;
  const score = matchScore(key, props);
  return score >= 0 && score === key.split(',').filter(Boolean).length;
}

function matchesParsed(condition: unknown, props: Record<string, string>): boolean {
  if (!Array.isArray(condition) || condition.length === 0) return true;
  for (const raw of condition) {
    const clause = raw as { logic?: string; parts?: unknown[]; key?: string; op?: string; value?: string; values?: string[] };
    if (clause.logic) {
      const results = (clause.parts ?? []).map((p) => matchesParsed(p as unknown[], props));
      const ok = clause.logic === 'or' ? results.some(Boolean) : results.every(Boolean);
      if (!ok) return false;
      continue;
    }
    const actual = props[clause.key ?? ''];
    if (actual === undefined) return false;
    switch (clause.op) {
      case 'in':
        if (!(clause.values ?? []).includes(actual)) return false;
        break;
      case 'gt':
        if (Number(actual) <= Number(clause.value)) return false;
        break;
      case 'lt':
        if (Number(actual) >= Number(clause.value)) return false;
        break;
      case 'gte':
        if (Number(actual) < Number(clause.value)) return false;
        break;
      case 'lte':
        if (Number(actual) > Number(clause.value)) return false;
        break;
      case 'ne':
        if (actual === clause.value) return false;
        break;
      default:
        if (actual !== clause.value) return false;
    }
  }
  return true;
}

function createMaterial(atlas: THREE.Texture, transparent: boolean) {
  return new THREE.ShaderMaterial({
    uniforms: {
      map: { value: atlas },
      uLight: { value: 1 },
    },
    side: THREE.FrontSide,
    transparent,
    depthWrite: !transparent,
    depthTest: true,
    alphaTest: transparent ? 0 : 0.02,
    vertexShader: /* glsl */ `
      attribute vec3 tint;
      attribute vec3 light;
      attribute float alphaTest;
      varying vec2 vUv;
      varying vec3 vTint;
      varying vec3 vLight;
      varying float vAlphaTest;
      void main() {
        vUv = uv;
        vTint = tint;
        vLight = light;
        vAlphaTest = alphaTest;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;
      uniform sampler2D map;
      varying vec2 vUv;
      varying vec3 vTint;
      varying vec3 vLight;
      varying float vAlphaTest;
      // Textures and tints are authored in sRGB and the shader writes sRGB, so
      // multiply them directly with the per-face light factor.
      void main() {
        vec4 tex = texture2D(map, vUv);
        if (tex.a < 0.06) discard;
        vec3 color = tex.rgb * vTint * vLight;
        gl_FragColor = vec4(color, tex.a);
      }
    `,
  });
}

export async function buildVolumeMesh(
  doc: LitematicDoc,
  opts: {
    resolution?: number;
    atlas?: THREE.Texture;
    pack?: PackIndex | null;
    maxBlocks?: number;
  } = {},
): Promise<BuiltVolume> {
  const resolution = opts.resolution ?? chooseResolution(doc);
  const pack = opts.pack ?? null;
  // Block-entity names come from the pack: codemodels built their geometry.
  setEntityNames(pack?.codeBlocks ?? null);
  const { grid, partialGrid, entityGrid, waterGrid, W, H, D, gmin, res, palette } = rasterise(
    doc,
    resolution,
  );
  const atlas = opts.atlas;

  /**
   * Neighbour lookup across **all** layers. Faces are culled against whatever
   * occupies the cell, so a water cell must see water above it (otherwise every
   * cell thinks it is the surface and the pool turns into stacked slabs).
   */
  const at = (x: number, y: number, z: number): PaletteEntry | undefined => {
    if (x < 0 || y < 0 || z < 0 || x >= W || y >= H || z >= D) return undefined;
    const idx = (y * D + z) * W + x;
    const v = grid[idx] || partialGrid[idx] || entityGrid[idx] || waterGrid[idx];
    return v === 0 ? undefined : palette[v - 1];
  };

  /**
   * Does this block hide the neighbour's face?
   *
   * Only a full, opaque cube does. Treating slabs / stairs / fences / torches as
   * solid culls faces of the block next to them, which punches holes in roofs and
   * walls — the model then looks like it is missing its outer shell.
   */
  const isSolid = (entry: PaletteEntry | undefined) =>
    !!entry &&
    !entry.air &&
    !entry.transparent &&
    entry.opaque &&
    entry.shape === 'cube' &&
    (fullCubeBlocks.size === 0 || fullCubeBlocks.has(entry.short));

  /**
   * Block names whose *every* variant is a full cube. Derived from the pack so
   * redstone dust / torches / plates can never hide a neighbour's face.
   */
  const fullCubeBlocks = new Set<string>();
  setFullCubeNamesFromPack((pack?.blocks as Record<string, PackBlock> | undefined) ?? null);
  for (const [name, def] of Object.entries(pack?.blocks ?? {})) {
    const variants = def.v ?? [];
    if (variants.length === 0) continue;
    const allFull = variants.every((variant) =>
      variant.q.length >= 6 &&
      variant.q.every((quad) => {
        const ys = quad.v.map((v) => v[1]);
        const xs = quad.v.map((v) => v[0]);
        const zs = quad.v.map((v) => v[2]);
        const span = (arr: number[]) => Math.max(...arr) - Math.min(...arr);
        // Each face must span the cell in both in-plane axes.
        const spans = [span(xs), span(ys), span(zs)].sort((a, b) => b - a);
        return spans[0] > 0.98 && spans[1] > 0.98;
      }),
    );
    if (allFull) fullCubeBlocks.add(name);
  }

  const FLUIDS = new Set(['water', 'lava', 'flowing_water', 'flowing_lava']);

  /** `waterlogged=true` blocks contain a water source even though they are solid. */
  const isWaterlogged = (entry: PaletteEntry | undefined) =>
    (entry?.props as Record<string, string> | undefined)?.waterlogged === 'true';

  const isWaterCell = (entry: PaletteEntry | undefined) =>
    !!entry && (FLUIDS.has(entry.short) || isWaterlogged(entry))
      ? (FLUIDS.has(entry.short) ? entry.short.includes('water') : true)
      : false;

  /** Fluid surface height in block units (vanilla: 8/9 for a source). */
  const fluidHeightOf = (entry: PaletteEntry | undefined, above: PaletteEntry | undefined, isSourceHeight = false): number => {
    if (!entry || !FLUIDS.has(entry.short)) return 0;
    if (above && above.short === entry.short) return 1;
    const level = Number((entry.props as Record<string, string> | undefined)?.level ?? 0);
    if (isSourceHeight && level === 0) return 8 / 9;
    return level <= 0 ? 8 / 9 : Math.max(1 / 9, (8 - level) / 9);
  };

  /** Water tint (plains biome), matching the pack's tint table. */
  const WATER_TINT: [number, number, number] = [0.247, 0.463, 0.894];
  /**
   * Transparent blocks that hide the face they share with an identical block.
   * Vanilla does this for glass (`skipRendering`), so a window built from many
   * glass blocks shows one surface instead of a stack of inner panes. Leaves and
   * other cutout blocks are deliberately excluded: culling them makes canopies
   * look hollow.
   */
  const GLASSY = /(^|_)(glass|glass_pane)$/;

  /**
   * Is the face between `self` and `other` invisible from outside?
   *  - a solid cube always hides it
   *  - the same fluid on both sides hides it
   *  - the same glass-type block hides it
   */
  /** Two halves of the same double chest hide the face between them. */
  const isChestSeam = (self: PaletteEntry, other: PaletteEntry) => {
    if (self.short !== other.short) return false;
    if (self.short !== 'chest' && self.short !== 'trapped_chest') return false;
    const a = self.props as Record<string, string> | undefined;
    const b = other.props as Record<string, string> | undefined;
    if (!a || !b) return false;
    if (a.facing !== b.facing) return false;
    const pair =
      (a.type === 'left' && b.type === 'right') || (a.type === 'right' && b.type === 'left');
    return pair;
  };

  const hidesFace = (self: PaletteEntry, other: PaletteEntry | undefined) => {
    if (!other) return false;
    if (isSolid(other)) return true;
    if (isChestSeam(self, other)) return true;
    // Water sees no face where the neighbour is water or holds a water source.
    if (isWaterCell(self) && isWaterCell(other)) return true;
    if (other.short !== self.short) return false;
    return GLASSY.test(self.short);
  };

  // Partition into opaque / translucent / fallback (no pack) meshes.
  const opaque = { pos: [] as number[], uv: [] as number[], tint: [] as number[], light: [] as number[], idx: [] as number[] };
  const translucent = { pos: [] as number[], uv: [] as number[], tint: [] as number[], light: [] as number[], idx: [] as number[] };
  const fallback = { pos: [] as number[], color: [] as number[], light: [] as number[], idx: [] as number[] };


  /**
   * Redstone dust brightness follows the signal strength, which is per block
   * state rather than per model, so it is applied here instead of being baked
   * into the pack.
   */
  const redstoneTint = (props: Record<string, string> | undefined): [number, number, number] => {
    const power = Number(props?.power ?? 0);
    const f = Math.max(0, Math.min(15, Number.isFinite(power) ? power : 0)) / 15;
    return [
      f * 0.6 + (f > 0 ? 0.4 : 0.3),
      Math.max(0, Math.min(1, f * f * 0.7 - 0.5)),
      Math.max(0, Math.min(1, f * f * 0.6 - 0.7)),
    ];
  };

  const pushQuad = (target: typeof opaque, block: Cell, quad: PackQuad) => {
    const { x, y, z } = block;
    const brightness = FACE_BRIGHTNESS[quad.f] ?? 1;
    const tint =
      block.entry.short === 'redstone_wire'
        ? redstoneTint(block.entry.props as Record<string, string> | undefined)
        : (quad.tint ?? [1, 1, 1]);
    const base = target.pos.length / 3;
    // Quad UVs are absolute texture-space (0..1); remap into this texture's
    // atlas tile so the shader samples the right sprite.
    const [tu0, tv0, tu1, tv1] = tileUv(pack!, quad.t);
    const du = tu1 - tu0;
    const dv = tv1 - tv0;

    for (let i = 0; i < 4; i += 1) {
      const v = quad.v[i];
      target.pos.push(x + v[0] * res, y + v[1] * res, z + v[2] * res);
      const [lu, lv] = quad.uv[i];
      target.uv.push(tu0 + lu * du, tv0 + lv * dv);
      target.tint.push(tint[0], tint[1], tint[2]);
      target.light.push(brightness, brightness, brightness);
    }
    // Model corners run clockwise when seen from outside, so emit reversed
    // triangles (0-2-1 / 0-3-2). With 0-1-2 every face becomes back-facing and
    // three.js culls it, making the build look inside-out.
    target.idx.push(base, base + 2, base + 1, base, base + 3, base + 2);
  };

  const pushFallbackCube = (block: Cell, visibleFaces: string[]) => {
    const { entry, x, y, z } = block;
    const hex = resolveColor(entry.short);
    const r = ((hex >> 16) & 0xff) / 255;
    const g = ((hex >> 8) & 0xff) / 255;
    const b = (hex & 0xff) / 255;
    for (const face of visibleFaces) {
      const corners = FALLBACK_FACES[face];
      if (!corners) continue;
      const base = fallback.pos.length / 3;
      const brightness = FACE_BRIGHTNESS[face] ?? 1;
      for (const [ox, oy, oz] of corners) {
        fallback.pos.push(x + ox * res, y + oy * res, z + oz * res);
        fallback.color.push(r, g, b);
        fallback.light.push(brightness, brightness, brightness);
      }
      fallback.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
  };

  /* ---------------------------------------------------------------- */
  /* Fluids: vanilla slants the surface towards lower neighbours        */
  /* ---------------------------------------------------------------- */

  /** Tile index for a fluid sprite, looked up in the pack's texture table. */
  const fluidTile = (() => {
    const cache = new Map<string, number>();
    return (path: string): number => {
      if (cache.has(path)) return cache.get(path)!;
      const index = pack?.textures ? pack.textures.indexOf(path) : -1;
      cache.set(path, index);
      return index;
    };
  })();

  const isWaterLike = (entry: PaletteEntry) =>
    entry.short.includes('water') || entry.short === 'bubble_column';
  /** Two cells belong to the same body of water (plain water or waterlogged). */
  const sameFluid = (a: PaletteEntry | undefined, b: PaletteEntry | undefined) => {
    if (!a || !b) return false;
    if (isWaterCell(a) && isWaterCell(b)) return true;
    return a.short === b.short;
  };

  /** Height (0..1 in block units) of one corner, averaged like vanilla does. */
  const cornerHeight = (cx: number, cz: number, self: PaletteEntry, ownHeight: number) => {
    let sum = 0;
    let n = 0;
    for (const ox of [0, cx]) {
      for (const oz of [0, cz]) {
        const other = ox === 0 && oz === 0 ? self : at(cellX + ox, cellY, cellZ + oz);
        if (!other) {
          // Outside the region: treat as air, which keeps the edge level.
          continue;
        }
        if (sameFluid(other, self)) {
          const h = fluidHeightOf(other, at(cellX + ox, cellY + 1, cellZ + oz));
          sum += Math.min(h, ownHeight);
          n += 1;
        } else if (hidesFace(self, other)) {
          // A wall holds the surface at the block's own height.
          sum += ownHeight;
          n += 1;
        }
      }
    }
    return n > 0 ? sum / n : ownHeight;
  };

  let cellX = 0;
  let cellY = 0;
  let cellZ = 0;

  /**
   * Emit one fluid cell: a (possibly slanted) top face, four side faces with a
   * slanted top edge, and a bottom face — all culled against solid/equal
   * neighbours exactly like the vanilla fluid renderer.
   */
  const pushFluid = (cell: { entry: PaletteEntry; x: number; y: number; z: number; gx: number; gy: number; gz: number }) => {
    cellX = cell.gx;
    cellY = cell.gy;
    cellZ = cell.gz;
    const { entry, x, y, z } = cell;
    const above = at(cellX, cellY + 1, cellZ);
    const water = isWaterLike(entry);
    const ownHeight = fluidHeightOf(entry, above);
    if (ownHeight <= 0) return;

    const flowing = Number((entry.props as Record<string, string> | undefined)?.level ?? 0) > 0;
    const sprite = water
      ? flowing
        ? 'block/water_flow'
        : 'block/water_still'
      : flowing
        ? 'block/lava_flow'
        : 'block/lava_still';
    let tile = fluidTile(sprite);
    if (tile < 0) tile = fluidTile(water ? 'block/water_still' : 'block/lava_still');
    if (tile < 0) return;

    const target = water ? translucent : opaque;
    const tint = water ? WATER_TINT : undefined;
    const r = res;
    const h00 = cornerHeight(-1, -1, entry, ownHeight) * r;
    const h10 = cornerHeight(1, -1, entry, ownHeight) * r;
    const h11 = cornerHeight(1, 1, entry, ownHeight) * r;
    const h01 = cornerHeight(-1, 1, entry, ownHeight) * r;

    // The renderer reverses the triangle order, so corners stay CW from outside.
    const quad = (face: string, verts: [number, number, number][], uv: [number, number][]) => {
      const base = target.pos.length / 3;
      const brightness = FACE_BRIGHTNESS[face] ?? 1;
      const [tu0, tv0, tu1, tv1] = tileUv(pack!, tile);
      const du = tu1 - tu0;
      const dv = tv1 - tv0;
      for (let i = 0; i < 4; i += 1) {
        target.pos.push(x + verts[i][0] * r, y + verts[i][1] * r, z + verts[i][2] * r);
        target.uv.push(tu0 + uv[i][0] * du, tv0 + uv[i][1] * dv);
        target.tint.push(tint?.[0] ?? 1, tint?.[1] ?? 1, tint?.[2] ?? 1);
        target.light.push(brightness, brightness, brightness);
      }
      target.idx.push(base, base + 2, base + 1, base, base + 3, base + 2);
    };

    // Top: only when the block above is neither the same fluid nor solid.
    if (!above || (!sameFluid(above, entry) && !hidesFace(entry, above))) {
      quad(
        'up',
        [
          [0, h00, 0],
          [1, h10, 0],
          [1, h11, 1],
          [0, h01, 1],
        ],
        [
          [0, 0],
          [1, 0],
          [1, 1],
          [0, 1],
        ],
      );
    }

    /**
     * Bottom of a side face. Against another fluid it is that fluid's surface,
     * so a column pouring into a pool stops at the pool surface instead of
     * drawing a wall straight through the water.
     * Returns null when the neighbour is level and the face is fully hidden.
     */
    const sideBottom = (nx: number, nz: number): number | null => {
      const other = at(nx, cellY, nz);
      if (other && sameFluid(other, entry)) {
        const h = fluidHeightOf(other, at(nx, cellY + 1, nz));
        if (h >= ownHeight - 1e-4) return null;
        return h;
      }
      return 0;
    };

    const drawSide = (
      face: string,
      nx: number,
      nz: number,
      topLeft: number,
      topRight: number,
      verts: (bottom: number) => [number, number, number][],
    ) => {
      const other = at(nx, cellY, nz);
      if (hidesFace(entry, other)) return;
      const bottom = sideBottom(nx, nz);
      if (bottom === null) return;
      const top = Math.max(topLeft, topRight);
      if (top <= bottom + 1e-4) return;
      const vTop = 1 - top;
      quad(face, verts(bottom), [
        [0, vTop],
        [1, vTop],
        [1, 1],
        [0, 1],
      ]);
    };

    drawSide('north', cellX, cellZ - 1, h00, h10, (b) => [
      [1, h10, 0],
      [0, h00, 0],
      [0, b, 0],
      [1, b, 0],
    ]);
    drawSide('south', cellX, cellZ + 1, h01, h11, (b) => [
      [0, h01, 1],
      [1, h11, 1],
      [1, b, 1],
      [0, b, 1],
    ]);
    drawSide('west', cellX - 1, cellZ, h00, h01, (b) => [
      [0, h00, 0],
      [0, h01, 1],
      [0, b, 1],
      [0, b, 0],
    ]);
    drawSide('east', cellX + 1, cellZ, h10, h11, (b) => [
      [1, h11, 1],
      [1, h10, 0],
      [1, b, 0],
      [1, b, 1],
    ]);
    // The bottom of a pool is never visible from outside, so it is skipped.
    if (false && !hidesFace(entry, at(cellX, cellY - 1, cellZ))) {
      quad(
        'down',
        [
          [0, 0, 1],
          [1, 0, 1],
          [1, 0, 0],
          [0, 0, 0],
        ],
        [
          [0, 0],
          [1, 0],
          [1, 1],
          [0, 1],
        ],
      );
    }
    // Bubble columns: a few bubble sprites so the column reads as bubbles.
    if (entry.short === 'bubble_column') {
      const bubbleTile = fluidTile('particle/bubble');
      if (bubbleTile >= 0 && (!above || !above.air === false)) {
        const [bu0, bv0, bu1, bv1] = tileUv(pack!, bubbleTile);
        const seed = cellX * 31 + cellZ * 17 + cellY * 7;
        for (let i = 0; i < 3; i += 1) {
          const ox = (((seed + i * 37) % 9) + 3) / 16;
          const oz = (((seed + i * 53) % 9) + 3) / 16;
          const oy = 0.15 + i * 0.25;
          const size = 3 / 16;
          const base = translucent.pos.length / 3;
          const verts = [
            [ox, oy, oz],
            [ox + size, oy, oz],
            [ox + size, oy, oz + size],
            [ox, oy, oz + size],
          ];
          const uvs = [
            [0, 0],
            [1, 0],
            [1, 1],
            [0, 1],
          ];
          for (let v = 0; v < 4; v += 1) {
            translucent.pos.push(x + verts[v][0] * r, y + verts[v][1] * r, z + verts[v][2] * r);
            translucent.uv.push(bu0 + uvs[v][0] * (bu1 - bu0), bv0 + uvs[v][1] * (bv1 - bv0));
            translucent.tint.push(1, 1, 1);
            translucent.light.push(1, 1, 1);
          }
          translucent.idx.push(base, base + 2, base + 1, base, base + 3, base + 2);
        }
      }
    }

    visibleCount += 1;
  };

  /**
   * Vertical extent of a variant in block units. Cached per variant object: a
   * large build can contain tens of thousands of dust blocks and recomputing the
   * box per instance would dominate the build time.
   */
  const variantBox = new WeakMap<PackVariant, { minY: number; maxY: number }>();
  const boxOf = (variant: PackVariant) => {
    const cached = variantBox.get(variant);
    if (cached) return cached;
    let minY = 1;
    let maxY = 0;
    for (const quad of variant.q) {
      for (const v of quad.v) {
        if (v[1] < minY) minY = v[1];
        if (v[1] > maxY) maxY = v[1];
      }
    }
    const box = { minY, maxY };
    variantBox.set(variant, box);
    return box;
  };

  /**
   * Water inside a waterlogged block: a 14/16 surface plus sides, drawn *in
   * addition* to the block's own model. Opaque parts of the model occlude it via
   * the depth buffer, so a waterlogged slab shows water above the slab and a
   * waterlogged fence shows water between the posts — like vanilla.
   */
  const pushWaterloggedWater = (cell: {
    entry: PaletteEntry;
    x: number;
    y: number;
    z: number;
    gx: number;
    gy: number;
    gz: number;
    modelTop: number;
  }) => {
    const { entry, x, y, z } = cell;
    const gx = cell.gx;
    const gy = cell.gy;
    const gz = cell.gz;
    const above = at(gx, gy + 1, gz);
    if (above && (isWaterCell(above) || isSolid(above))) return;
    // A top slab / stair / chest already occupies the upper part of the cell;
    // a water plane there would cut through the block.
    if (cell.modelTop >= 0.9) return;

    let tile = pack!.textures ? pack!.textures.indexOf('block/water_still') : -1;
    if (tile < 0) return;

    const [tu0, tv0, tu1, tv1] = tileUv(pack!, tile);
    const du = tu1 - tu0;
    const dv = tv1 - tv0;
    const surface = 0.875;

    const emit = (face: string, verts: [number, number, number][], uv: [number, number][]) => {
      const base = translucent.pos.length / 3;
      const brightness = FACE_BRIGHTNESS[face] ?? 1;
      for (let i = 0; i < 4; i += 1) {
        translucent.pos.push(x + verts[i][0] * res, y + verts[i][1] * res, z + verts[i][2] * res);
        translucent.uv.push(tu0 + uv[i][0] * du, tv0 + uv[i][1] * dv);
        translucent.tint.push(WATER_TINT[0], WATER_TINT[1], WATER_TINT[2]);
        translucent.light.push(brightness, brightness, brightness);
      }
      translucent.idx.push(base, base + 2, base + 1, base, base + 3, base + 2);
    };

    emit('up', [[0, surface, 0], [1, surface, 0], [1, surface, 1], [0, surface, 1]], [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ]);

    const vTop = 1 - surface;
    const sideUv: [number, number][] = [
      [0, vTop],
      [1, vTop],
      [1, 1],
      [0, 1],
    ];
    const sideAllowed = (nx: number, nz: number) => {
      const other = at(nx, gy, nz);
      return !other || (!isWaterCell(other) && !isSolid(other));
    };
    if (sideAllowed(gx, gz - 1)) emit('north', [[1, surface, 0], [0, surface, 0], [0, 0, 0], [1, 0, 0]], sideUv);
    if (sideAllowed(gx, gz + 1)) emit('south', [[0, surface, 1], [1, surface, 1], [1, 0, 1], [0, 0, 1]], sideUv);
    if (sideAllowed(gx - 1, gz)) emit('west', [[0, surface, 0], [0, surface, 1], [0, 0, 1], [0, 0, 0]], sideUv);
    if (sideAllowed(gx + 1, gz)) emit('east', [[1, surface, 1], [1, surface, 0], [1, 0, 0], [1, 0, 1]], sideUv);
    void entry;
  };

  const textured = !!(pack && atlas);
  let visibleCount = 0;
  const maxBlocks = opts.maxBlocks ?? MAX_BLOCKS;
  const cells: number[] = [];
  for (let i = 0; i < grid.length; i += 1) if (grid[i] !== 0) cells.push(i);
  const truncated = cells.length > maxBlocks;
  const step = truncated ? cells.length / maxBlocks : 1;
  const count = truncated ? maxBlocks : cells.length;

  for (let n = 0; n < count; n += 1) {
    const cell = cells[Math.min(cells.length - 1, Math.floor(n * step))];
    const x = cell % W;
    const z = Math.floor(cell / W) % D;
    const y = Math.floor(cell / (W * D));
    const entry = palette[grid[cell] - 1];
    if (!entry) continue;

    if (textured && FLUIDS.has(entry.short)) {
      pushFluid({ entry, x: x * res, y: y * res, z: z * res, gx: x, gy: y, gz: z });
      continue;
    }

    const variants = textured ? selectVariants(pack!.blocks[entry.short], entry.props) : [];
    if (textured && variants.length > 0) {
      // Precompute which faces can be seen at all, then keep only quads that
      // either have no cullface or point at a visible direction.
      const visibleFaces = new Set<string>();
      for (const [face, [dx, dy, dz]] of Object.entries(FACE_NEIGHBOUR)) {
        const outside = x + dx < 0 || y + dy < 0 || z + dz < 0 || x + dx >= W || y + dy >= H || z + dz >= D;
        if (outside || !hidesFace(entry, at(x + dx, y + dy, z + dz))) visibleFaces.add(face);
      }
      // A flat model (redstone dust, carpet, pressure plate, torch base…) is
      // completely covered by a solid block on the matching side. Vanilla does
      // not draw it at all; without this the dust pokes through the seams.
      const above = at(x, y + 1, z);
      const below = at(x, y - 1, z);
      const hiddenUnderBlock =
        !!above && hidesFace(entry, above) && variants.every((v) => boxOf(v).maxY < 0.999);
      const hiddenAboveBlock =
        !!below && hidesFace(entry, below) && variants.every((v) => boxOf(v).minY > 0.5);
      if (hiddenUnderBlock || hiddenAboveBlock) continue;

      let emitted = 0;
      const translucentModel = variants.some((v) => v.tr === 1);
      const target = entry.transparent || translucentModel ? translucent : opaque;
      for (const variant of variants) {
        for (const quad of variant.q) {
          if (quad.cull && !visibleFaces.has(quad.cull)) continue;
          pushQuad(target, { entry, x: x * res, y: y * res, z: z * res }, quad);
          emitted += 1;
        }
      }
      if (isWaterlogged(entry)) {
        const modelTop = Math.max(0, ...variants.map((v) => boxOf(v).maxY));
        pushWaterloggedWater({
          entry,
          x: x * res,
          y: y * res,
          z: z * res,
          gx: x,
          gy: y,
          gz: z,
          modelTop,
        });
      }
      if (emitted > 0) visibleCount += 1;
      continue;
    }

    const visibleFaces: string[] = [];
    for (const [face, [dx, dy, dz]] of Object.entries(FACE_NEIGHBOUR)) {
      const nx = x + dx;
      const ny = y + dy;
      const nz = z + dz;
      const outside = nx < 0 || ny < 0 || nz < 0 || nx >= W || ny >= H || nz >= D;
      if (outside || !hidesFace(entry, at(nx, ny, nz))) visibleFaces.push(face);
    }
    if (visibleFaces.length === 0) continue;
    visibleCount += 1;
    pushFallbackCube({ entry, x: x * res, y: y * res, z: z * res }, visibleFaces);
  }

  const group = new THREE.Group();

  /*
   * Layer 2: partial blocks (slabs, stairs, fences, plants...).
   * Layer 3: block entities (chests, shulkers, signs, beds, heads).
   * Layer 4: water, both plain fluid cells and waterlogged blocks.
   *
   * None of them may act as an occluder, and each gets its own mesh so the
   * draw order stays: cubes -> partial -> entities -> water.
   */
  const partialBucket = { pos: [] as number[], uv: [] as number[], tint: [] as number[], light: [] as number[], idx: [] as number[] };
  const entityBucket = { pos: [] as number[], uv: [] as number[], tint: [] as number[], light: [] as number[], idx: [] as number[] };

  const cellsOf = (source: Uint32Array) => {
    const out: number[] = [];
    for (let i = 0; i < source.length; i += 1) if (source[i] !== 0) out.push(i);
    return out;
  };

  const emitBlock = (
    target: typeof partialBucket,
    entry: PaletteEntry,
    x: number,
    y: number,
    z: number,
  ): number => {
    const variants = selectVariants(pack!.blocks[entry.short], entry.props);
    if (variants.length === 0) return 0;
    const visibleFaces = new Set<string>();
    for (const [face, [dx, dy, dz]] of Object.entries(FACE_NEIGHBOUR)) {
      const outside =
        x + dx < 0 || y + dy < 0 || z + dz < 0 || x + dx >= W || y + dy >= H || z + dz >= D;
      if (outside || !hidesFace(entry, at(x + dx, y + dy, z + dz))) visibleFaces.add(face);
    }
    let emitted = 0;
    for (const variant of variants) {
      for (const quad of variant.q) {
        if (quad.cull && !visibleFaces.has(quad.cull)) continue;
        pushQuad(target, { entry, x: x * res, y: y * res, z: z * res }, quad);
        emitted += 1;
      }
    }
    return emitted;
  };

  const renderDetailLayer = (source: Uint32Array, target: typeof partialBucket) => {
    if (!textured) return;
    for (const cell of cellsOf(source)) {
      const entry = palette[source[cell] - 1];
      if (!entry || entry.air) continue;
      const x = cell % W;
      const z = Math.floor(cell / W) % D;
      const y = Math.floor(cell / (W * D));
      if (emitBlock(target, entry, x, y, z) > 0) visibleCount += 1;
      if (isWaterlogged(entry)) {
        const variants = selectVariants(pack!.blocks[entry.short], entry.props);
        const modelTop = Math.max(0, ...variants.map((v) => boxOf(v).maxY));
        pushWaterloggedWater({
          entry,
          x: x * res,
          y: y * res,
          z: z * res,
          gx: x,
          gy: y,
          gz: z,
          modelTop,
        });
      }
      if (isWaterlogged(entry)) visibleCount += 1;
    }
  };
  renderDetailLayer(partialGrid, partialBucket);
  renderDetailLayer(entityGrid, entityBucket);

  // Layer 4: plain fluids.
  if (textured) {
    for (const cell of cellsOf(waterGrid)) {
      const entry = palette[waterGrid[cell] - 1];
      if (!entry || entry.air) continue;
      const x = cell % W;
      const z = Math.floor(cell / W) % D;
      const y = Math.floor(cell / (W * D));
      pushFluid({ entry, x: x * res, y: y * res, z: z * res, gx: x, gy: y, gz: z });
    }
  }
  /* ---- meshes, added in draw order ---- */
  const addMesh = (
    data: typeof opaque,
    name: string,
    order: number,
    transparent: boolean,
  ) => {
    const geom = buildIndexedGeometry(data);
    if (!geom) return;
    const mesh = new THREE.Mesh(
      geom.geometry,
      textured ? createMaterial(atlas!, transparent) : createFallbackMaterial(),
    );
    mesh.renderOrder = order;
    mesh.name = name;
    group.add(mesh);
  };

  addMesh(opaque, "cubes", 0, false);
  addMesh(partialBucket, "partial", 1, false);
  addMesh(entityBucket, "entities", 2, false);
  addMesh(translucent, "water", 3, true);

  const fallbackGeom = buildFallbackGeometry(fallback);
  if (fallbackGeom) {
    const mesh = new THREE.Mesh(fallbackGeom.geometry, createFallbackMaterial());
    group.add(mesh);
  }
  const size = new THREE.Vector3(W * res, H * res, D * res);
  const center = new THREE.Vector3(size.x / 2, size.y / 2, size.z / 2);
  const frame = framingBox(cells, W, H, D, res);

  return {
    object: group,
    count: visibleCount,
    stats: {
      visible: visibleCount,
      total: cells.length,
      resolution: res,
      dims: { x: W, y: H, z: D },
      min: gmin,
      truncated,
      textured,
    },
    size,
    center,
    frame,
    dispose() {
      group.traverse((child) => {
        if (child instanceof THREE.Mesh) {
          child.geometry.dispose();
          const mat = child.material as THREE.Material;
          mat.dispose();
        }
      });
    },
  };
}

/* ------------------------------------------------------------------ */
/* Framing                                                              */
/* ------------------------------------------------------------------ */

/**
 * Robust camera box: trim the most distant 0.5% of blocks on each axis, then
 * use that box for framing. Builds often contain a few blocks left far away
 * from the main structure; including them makes the actual build tiny on screen.
 */
function framingBox(cells: number[], W: number, H: number, D: number, res: number) {
  const size = new THREE.Vector3(W * res, H * res, D * res);
  const fallback = {
    center: new THREE.Vector3(size.x / 2, size.y / 2, size.z / 2),
    radius: Math.max(1, Math.hypot(size.x, size.y, size.z) / 2),
  };
  if (cells.length < 32) return fallback;

  const xs = new Float64Array(cells.length);
  const ys = new Float64Array(cells.length);
  const zs = new Float64Array(cells.length);
  for (let i = 0; i < cells.length; i += 1) {
    const cell = cells[i];
    xs[i] = cell % W;
    zs[i] = Math.floor(cell / W) % D;
    ys[i] = Math.floor(cell / (W * D));
  }
  const trim = (arr: Float64Array) => {
    arr.sort();
    const lo = arr[Math.floor(arr.length * 0.005)];
    const hi = arr[Math.floor(arr.length * 0.995)];
    return [lo, hi];
  };
  const [x0, x1] = trim(xs);
  const [y0, y1] = trim(ys);
  const [z0, z1] = trim(zs);
  const w = (x1 - x0 + 1) * res;
  const h = (y1 - y0 + 1) * res;
  const d = (z1 - z0 + 1) * res;
  return {
    center: new THREE.Vector3((x0 + (x1 - x0 + 1) / 2) * res, (y0 + (y1 - y0 + 1) / 2) * res, (z0 + (z1 - z0 + 1) / 2) * res),
    radius: Math.max(1, Math.hypot(w, h, d) / 2),
  };
}

/* ------------------------------------------------------------------ */
/* Geometry assembly                                                    */
/* ------------------------------------------------------------------ */

function buildIndexedGeometry(data: { pos: number[]; uv: number[]; tint: number[]; light: number[]; idx: number[] }) {
  if (data.pos.length === 0) return null;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(data.pos, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(data.uv, 2));
  geometry.setAttribute('tint', new THREE.Float32BufferAttribute(data.tint, 3));
  geometry.setAttribute('light', new THREE.Float32BufferAttribute(data.light, 3));
  geometry.setIndex(data.idx);
  geometry.computeBoundingSphere();
  geometry.computeBoundingBox();
  return { geometry };
}

function buildFallbackGeometry(data: { pos: number[]; color: number[]; light: number[]; idx: number[] }) {
  if (data.pos.length === 0) return null;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(data.pos, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(data.color, 3));
  geometry.setAttribute('light', new THREE.Float32BufferAttribute(data.light, 3));
  geometry.setIndex(data.idx);
  geometry.computeBoundingSphere();
  geometry.computeBoundingBox();
  return { geometry };
}

function createFallbackMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: {},
    vertexShader: /* glsl */ `
      attribute vec3 color;
      attribute vec3 light;
      varying vec3 vColor;
      varying vec3 vLight;
      void main() {
        vColor = color;
        vLight = light;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;
      varying vec3 vColor;
      varying vec3 vLight;
      vec3 srgbToLinear(vec3 c) {
        return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), c));
      }
      void main() {
        gl_FragColor = vec4(vColor * vLight, 1.0);
      }
    `,
  });
}

/** Unit cube corners (CCW, outward) for the no-pack fallback. */
const FALLBACK_FACES: Record<string, Array<[number, number, number]>> = {
  up: [[0, 1, 0], [1, 1, 0], [1, 1, 1], [0, 1, 1]],
  down: [[0, 0, 1], [1, 0, 1], [1, 0, 0], [0, 0, 0]],
  north: [[1, 0, 0], [0, 0, 0], [0, 1, 0], [1, 1, 0]],
  south: [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]],
  west: [[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]],
  east: [[1, 0, 1], [1, 0, 0], [1, 1, 0], [1, 1, 1]],
};

export function paletteSummary(doc: LitematicDoc, limit = 8) {
  return doc.stats.topBlocks.slice(0, limit).map((b) => ({ ...b, label: shortName(b.short) }));
}

export { isOpaqueBlock };
