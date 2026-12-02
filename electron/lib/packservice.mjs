import { app } from 'electron';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { buildTexturePack } from './packbuilder.mjs';
import { readJson, statSafe, writeJson } from './util.mjs';

/**
 * Texture packs are produced only from a client jar the user selects.
 * The app never ships Minecraft textures.
 *
 * Layout: <userData>/texturepacks/<id>/{pack.json, atlas.png, meta.json}
 */
export class TexturePackService {
  constructor(config) {
    this.config = config;
    this.cache = new Map();
    this.building = false;
  }

  get root() {
    return join(this.config.dataRoot, 'texturepacks');
  }

  async ensureDirs() {
    await mkdir(this.root, { recursive: true });
  }

  async list() {
    await this.ensureDirs();
    const { readdir } = await import('node:fs/promises');
    const entries = await readdir(this.root, { withFileTypes: true }).catch(() => []);
    const packs = [];
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const meta = await readJson(join(this.root, entry.name, 'meta.json'));
      if (meta) packs.push({ ...meta, id: entry.name });
    }
    packs.sort((a, b) => String(b.builtAt).localeCompare(String(a.builtAt)));
    return packs;
  }

  async activeMeta() {
    const id = this.config.data.texturePackId;
    if (!id) return null;
    const meta = await readJson(join(this.root, id, 'meta.json'));
    if (!meta) return null;
    return { ...meta, id };
  }

  /** Everything the renderer needs: atlas as a data URL + block model index. */
  async loadActive() {
    const meta = await this.activeMeta();
    if (!meta) return null;
    const cached = this.cache.get(meta.id);
    if (cached) return cached;

    const packPath = join(this.root, meta.id, 'pack.json');
    const atlasPath = join(this.root, meta.id, 'atlas.png');
    if (!existsSync(packPath) || !existsSync(atlasPath)) return null;
    const pack = await readJson(packPath);
    // Packs built by an older app version use different UV semantics; refuse
    // them so the UI prompts for a re-import instead of rendering garbage.
    if (pack?.formatVersion !== 3) return null;
    const atlasBuffer = await readFile(atlasPath);
    const payload = {
      meta,
      pack,
      atlasDataUrl: `data:image/png;base64,${atlasBuffer.toString('base64')}`,
    };
    this.cache.set(meta.id, payload);
    return payload;
  }

  /**
   * Import a client jar, build a pack and make it active.
   * @param {string} jarPath
   * @param {{ name?: string, onProgress?: (p: {step: string, done: number, total: number}) => void }} [options]
   */
  async importJar(jarPath, options = {}) {
    if (this.building) throw new Error('已有资源包正在导入，请稍候');
    this.building = true;
    try {
      await this.ensureDirs();
      const st = await statSafe(jarPath);
      if (!st?.isFile()) throw new Error('找不到这个 jar 文件');
      if (st.size < 1024 * 1024) throw new Error('文件太小，不像是 Minecraft 客户端 jar');

      const built = await buildTexturePack(jarPath, { onProgress: options.onProgress });
      const id = `mc-${(built.pack.minecraftVersion || 'unknown').replace(/[^\w.-]/g, '_')}-${Date.now().toString(36)}`;
      const dir = join(this.root, id);
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, 'atlas.png'), built.atlasPng);
      await writeFile(join(dir, 'pack.json'), JSON.stringify(built.pack));
      const meta = {
        id,
        name: options.name?.trim() || `Minecraft ${built.pack.minecraftVersion}`,
        minecraftVersion: built.pack.minecraftVersion,
        minecraftDataVersion: built.pack.minecraftDataVersion,
        jarPath,
        jarSize: st.size,
        atlas: built.pack.atlas,
        stats: built.stats,
        builtAt: new Date().toISOString(),
      };
      await writeJson(join(dir, 'meta.json'), meta);

      // Only one pack is active at a time; drop the previous one to save disk.
      const previous = this.config.data.texturePackId;
      await this.config.update({ texturePackId: id });
      if (previous && previous !== id) {
        this.cache.delete(previous);
        await rm(join(this.root, previous), { recursive: true, force: true }).catch(() => {});
      }
      this.cache.delete(id);
      return this.activeMeta();
    } finally {
      this.building = false;
    }
  }

  async setActive(id) {
    const meta = await readJson(join(this.root, id, 'meta.json'));
    if (!meta) throw new Error('资源包不存在');
    await this.config.update({ texturePackId: id });
    return this.activeMeta();
  }

  async remove(id) {
    const current = this.config.data.texturePackId;
    await rm(join(this.root, id), { recursive: true, force: true });
    this.cache.delete(id);
    if (current === id) await this.config.update({ texturePackId: null });
    return this.list();
  }

  /** Average block colours from the active pack, used for swatches/HUD. */
  async blockColors() {
    const payload = await this.loadActive();
    if (!payload) return {};
    return payload.pack.blockColors ?? {};
  }
}
