/**
 * Build a texture pack from a Minecraft client jar (supplied by the user).
 *
 * Pipeline: blockstates → variants/multipart → model parent chain → elements
 * → per-face quads (positions, absolute texture-space UVs, tint, cull) → atlas.
 *
 * No Minecraft asset is bundled with the app; everything here comes from the
 * jar the user picks.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { ZipArchive } from './zip.mjs';
import { codeModelVariants } from './codemodels.mjs';
import {
  AtlasBuilder,
  CELL,
  ModelRegistry,
  PAD,
  TILE,
  buildQuads,
  loadTexture,
  multipartFor,
  parseCondition,
  tintColor,
  variantsFor,
} from './texturepack.mjs';

const BLOCKSTATE_PREFIX = 'assets/minecraft/blockstates/';
const TEXTURE_PREFIX = 'assets/minecraft/textures/';

const isBlockstate = (name) => name.startsWith(BLOCKSTATE_PREFIX) && name.endsWith('.json');
const blockNameFromPath = (name) => name.slice(BLOCKSTATE_PREFIX.length, -'.json'.length);

/**
 * @param {string} jarPath
 * @param {{ onProgress?: (p: { step: string, done: number, total: number }) => void, outDir?: string }} [options]
 */
export async function buildTexturePack(jarPath, options = {}) {
  const progress = options.onProgress ?? (() => {});
  const started = Date.now();

  progress({ step: '读取 jar', done: 0, total: 1 });
  const zip = await ZipArchive.open(jarPath);

  let version = null;
  try {
    version = zip.readJson('version.json') ?? null;
  } catch {
    version = null;
  }

  const blockstateNames = zip.names(BLOCKSTATE_PREFIX).filter(isBlockstate);
  if (blockstateNames.length === 0) {
    throw new Error('这个 jar 里没有 assets/minecraft/blockstates —— 请选择原版客户端 jar（不是 server.jar 或整合包）');
  }

  const blockDefs = [];
  for (const [i, name] of blockstateNames.entries()) {
    let def;
    try {
      def = zip.readJson(name);
    } catch {
      continue;
    }
    if (def) blockDefs.push({ block: blockNameFromPath(name), def });
    if (i % 200 === 0) progress({ step: '解析 blockstate', done: i, total: blockstateNames.length });
  }
  progress({ step: '解析 blockstate', done: blockstateNames.length, total: blockstateNames.length });

  const registry = new ModelRegistry(zip);
  const atlas = new AtlasBuilder(TILE, PAD);
  const texturePathToTile = new Map();
  /** Normalized tile rect per texture path (letterboxed non-square images). */
  const textureContent = new Map();
  const texturePathToImage = new Map();
  const texturePaths = []; // tile id -> path

  const ensureTexture = (texturePath) => {
    if (!texturePath) return undefined;
    if (texturePathToTile.has(texturePath)) return texturePathToTile.get(texturePath);
    const pngPath = `${TEXTURE_PREFIX}${texturePath}.png`;
    const image = zip.has(pngPath) ? loadTexture(zip.read(pngPath), TILE) : null;
    if (!image) {
      texturePathToTile.set(texturePath, undefined);
      return undefined;
    }
    const tile = atlas.add(texturePath, image);
    texturePathToTile.set(texturePath, tile);
    texturePathToImage.set(texturePath, image);
    textureContent.set(texturePath, image.content ?? [0, 0, 1, 1]);
    texturePaths[tile] = texturePath;
    return tile;
  };

  /** Scale element UVs (0..16) into the letterboxed content rect of a texture. */
  const remapUv = (elements, texture) => {
    const content = textureContent.get(texture);
    if (!content) return elements;
    const [cx0, cy0, cx1, cy1] = content;
    if (cx0 === 0 && cy0 === 0 && cx1 === 1 && cy1 === 1) return elements;
    return elements.map((element) => ({
      ...element,
      faces: Object.fromEntries(
        Object.entries(element.faces).map(([face, def]) => [
          face,
          {
            ...def,
            uv: def.uv
              ? [
                  16 * (cx0 + (def.uv[0] / 16) * (cx1 - cx0)),
                  16 * (cy0 + (def.uv[1] / 16) * (cy1 - cy0)),
                  16 * (cx0 + (def.uv[2] / 16) * (cx1 - cx0)),
                  16 * (cy0 + (def.uv[3] / 16) * (cy1 - cy0)),
                ]
              : undefined,
          },
        ]),
      ),
    }));
  };

  /** Variants described by `codemodels.mjs` (chest, bed, sign, banner, head…). */
  const codeVariantsFor = (block) => {
    const code = codeModelVariants(block);
    if (!code) return null;
    const out = [];
    for (const variant of code) {
      const quads = [];
      const seenQuads = new Set();
      for (const element of variant.elements) {
        const texture = element.faces.up?.texture ?? element.faces.down?.texture;
        if (!texture) continue;
        const tile = ensureTexture(texture);
        if (tile === undefined) continue;
        const elements = remapUv([element], texture);
        const built = buildQuads(elements, (ref) => (ref.startsWith('#') ? undefined : ref), {
          rotation: { x: (variant.rotX ?? 0) * 90, y: (variant.rotY ?? 0) * 90 },
        });
        for (const quad of built) {
          const entry = { f: quad.f, v: quad.v, uv: quad.uv, t: tile };
          if (quad.cull) entry.cull = quad.cull;
          const key = `${entry.f}|${entry.t}|${JSON.stringify(entry.v)}|${JSON.stringify(entry.uv)}`;
          if (seenQuads.has(key)) continue;
          seenQuads.add(key);
          quads.push(entry);
        }
      }
      if (quads.length === 0) continue;
      const condition = Object.entries(variant.when ?? {}).map(([k, v]) => ({
        key: k,
        op: 'eq',
        value: String(v),
      }));
      out.push({
        ...(condition.length > 0 ? { c: condition } : {}),
        q: quads,
      });
    }
    return out.length > 0 ? out : null;
  };

  /** Build the compact variant list for one block. */
  const buildVariants = (block, def) => {
    const code = codeVariantsFor(block);
    if (code) {
      // Tagged so the caller can register the block as a block entity.
      code.codeModel = true;
      return code;
    }
    const variants = [];
    const seen = new Set();

    const push = (key, condition, applications, rotation) => {
      if (applications.length === 0) return;
      const quads = [];
      const quadSeen = new Set();
      let translucent = false;
      let ao = true;

      for (const app of applications) {
        const resolved = registry.resolve(app.model);
        if (resolved.ao === false) ao = false;
        if (resolved.translucent) translucent = true;
        const modelQuads = modelQuadsFor(resolved, app, block, rotation, key);
        for (const quad of modelQuads) {
          const tile = ensureTexture(quad.t);
          if (tile === undefined) continue;
          if (quad.ao === 0) ao = false;
          const entry = { f: quad.f, v: quad.v, uv: quad.uv, t: tile };
          if (quad.cull) entry.cull = quad.cull;
          if (quad.ao === 0) entry.ao = 0;
          if (quad.tint) entry.tint = quad.tint;
          const entryKey = `${entry.f}|${entry.t}|${JSON.stringify(entry.v)}|${JSON.stringify(entry.uv)}`;
          if (quadSeen.has(entryKey)) continue;
          quadSeen.add(entryKey);
          quads.push(entry);
        }
      }
      if (quads.length === 0) return;
      const signature = JSON.stringify(quads);
      if (seen.has(signature)) return;
      seen.add(signature);
      variants.push({
        ...(key !== undefined ? { k: key } : {}),
        ...(condition ? { c: condition } : {}),
        q: quads,
        ...(ao ? {} : { ao: 0 }),
        ...(translucent ? { tr: 1 } : {}),
      });
    };

    if (def.variants) {
      for (const key of Object.keys(def.variants)) {
        const raw = Array.isArray(def.variants[key]) ? def.variants[key] : [def.variants[key]];
        const apps = raw.filter((a) => a && a.model);
        // `variantsFor` already picked per-state rotation; for the pack we emit
        // every blockstate key with its own rotation so the renderer can match.
        for (const app of apps) {
          push(
            key,
            undefined,
            [app],
            { x: Number(app.x) || 0, y: Number(app.y) || 0 },
          );
        }
      }
    }
    if (def.multipart) {
      for (const part of def.multipart) {
        if (!part?.apply) continue;
        const applies = Array.isArray(part.apply) ? part.apply : [part.apply];
        const condition = part.when ? parseCondition(part.when) : [];
        for (const app of applies) {
          if (!app?.model) continue;
          push(undefined, condition, [app], { x: Number(app.x) || 0, y: Number(app.y) || 0 });
        }
      }
    }
    return variants;
  };

  /**
   * Models with no elements (fluids and a few dynamically rendered blocks) fall
   * back to a cube. Fluids are special-cased:
   *   - their surface sits at 14/16, not at the top of the cell
   *   - the faces declare cullface so a submerged block emits nothing
   *   - water is tinted (the sprite itself is grey/blue-ish)
   */
  const modelQuadsFor = (resolved, app, block, rotation, key) => {
    const resolve = (ref) => ModelRegistry.resolveTextureRef(resolved.textures, ref);
    const tintOf = (face, tintindex, texture) =>
      tintColor(block, blockPropsOf(key), tintindex, texture);

    if (resolved.elements && resolved.elements.length > 0) {
      return buildQuads(resolved.elements, resolve, { rotation, tintOf });
    }

    const sprite = resolve('#particle');
    if (!sprite) return [];

    const fluid = /(^|_)(water|lava)$/.test(block);
    const isWater = /water/.test(block);
    if (!fluid) {
      // Unknown block-entity shell: a slightly inset cube is closer than a
      // full-size one and never collides with the neighbours' faces.
      const facesSmall = {};
      for (const f of ['down', 'up', 'north', 'south', 'west', 'east']) {
        facesSmall[f] = { texture: sprite, uv: [0, 0, 16, 16] };
      }
      return buildQuads([{ from: [2, 0, 2], to: [14, 12, 14], faces: facesSmall }], () => sprite, {
        rotation,
        tintOf,
      });
    }
    const height = fluid ? 14 : 16;
    const faces = {};
    for (const f of ['down', 'up', 'north', 'south', 'west', 'east']) {
      faces[f] = {
        texture: sprite,
        uv: [0, 0, 16, 16],
        cullface: f,
        ...(isWater ? { tintindex: 2 } : {}),
      };
    }
    return buildQuads([{ from: [0, 0, 0], to: [16, height, 16], faces }], () => sprite, {
      rotation,
      tintOf,
    });
  };

  /** Props are only needed for redstone power; parse them from the variant key. */
  const blockPropsOf = (key) => {
    const props = {};
    if (typeof key === 'string' && key) {
      for (const part of key.split(',')) {
        const idx = part.indexOf('=');
        if (idx > 0) props[part.slice(0, idx)] = part.slice(idx + 1);
      }
    }
    return props;
  };

  const blocks = {};
  /** Blocks whose geometry came from codemodels.mjs (block entities). */
  const codeBlocks = [];
  const blockColors = {};
  let done = 0;
  for (const { block, def } of blockDefs) {
    const variants = buildVariants(block, def);
    if (variants.length === 0) continue;
    if (variants.codeModel) codeBlocks.push(block);
    blocks[block] = { v: variants };

    // Average colour of every face texture, used for list swatches / fallbacks.
    const totals = [0, 0, 0];
    let n = 0;
    for (const variant of variants) {
      for (const quad of variant.q) {
        const image = texturePathToImage.get(texturePaths[quad.t]);
        if (!image) continue;
        const tint = quad.tint ?? [1, 1, 1];
        totals[0] += image.average[0] * tint[0];
        totals[1] += image.average[1] * tint[1];
        totals[2] += image.average[2] * tint[2];
        n += 1;
      }
    }
    if (n > 0) {
      blockColors[block] = [Math.round(totals[0] / n), Math.round(totals[1] / n), Math.round(totals[2] / n)];
    }
    done += 1;
    if (done % 100 === 0) progress({ step: '解析模型', done, total: blockDefs.length });
  }
  progress({ step: '解析模型', done: blockDefs.length, total: blockDefs.length });

  if (Object.keys(blocks).length === 0) throw new Error('未能从 jar 中解析出任何方块模型');

  // Fluids are rendered procedurally (slanted surface), so their sprites must be
  // in the atlas even when no blockstate model references them directly.
  // `particle/bubble` is used for bubble columns.
  for (const fluidTexture of [
    'block/water_still',
    'block/water_flow',
    'block/lava_still',
    'block/lava_flow',
    'particle/bubble',
  ]) {
    ensureTexture(fluidTexture);
  }

  const built = atlas.build();
  const packJson = {
    format: 'starlit-texture-pack',
    formatVersion: 3,
    minecraftVersion: version?.id ?? 'unknown',
    minecraftDataVersion: version?.world_version ?? null,
    builtAt: new Date().toISOString(),
    tile: TILE,
    cell: CELL,
    atlas: { width: built.width, height: built.height, cols: built.cols, rows: built.rows },
    textures: texturePaths,
    blocks,
    codeBlocks,
    blockColors,
  };

  if (options.outDir) {
    await mkdir(options.outDir, { recursive: true });
    await writeFile(join(options.outDir, 'atlas.png'), PNG.sync.write(built.png, { colorType: 6 }));
    await writeFile(join(options.outDir, 'pack.json'), JSON.stringify(packJson));
  }

  return {
    pack: packJson,
    atlasPng: PNG.sync.write(built.png, { colorType: 6 }),
    stats: {
      blockstates: blockstateNames.length,
      blocks: Object.keys(blocks).length,
      textures: texturePaths.length,
      atlasWidth: built.width,
      atlasHeight: built.height,
      ms: Date.now() - started,
    },
  };
}
