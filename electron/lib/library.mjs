import { app, shell } from 'electron';
import { copyFile, mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { basename, dirname, extname, join } from 'node:path';
import { decodeLitematic } from '../../src/shared/litematic.js';
import { inflateIfNeeded } from '../../src/shared/nbt-node.js';
import { shortName } from '../../src/shared/blocks.js';
import { hashColor } from '../../src/shared/colors.js';
import {
  ensureLitematicExt,
  md5,
  nowStamp,
  pathExists,
  readJson,
  safeFileName,
  statSafe,
  uniqueId,
  writeFileAtomic,
  writeJson,
} from './util.mjs';
import { colorFamilyGroupId, suggestTags, withAutoColors, withColorTags } from './tags.mjs';

const INFO_FILE = 'info.json';
const MAIN_FILE = 'main.litematic';
const OLD_DIR = 'oldVersions';
const GALLERY_DIR = 'gallery';

export const LITEMATIC_FILTER = [{ name: 'Litematica 投影', extensions: ['litematic'] }];

/**
 * The archive: `<libraryRoot>/saves/<id>/{info.json, main.litematic, oldVersions/, gallery/}`.
 */
export class LibraryService {
  constructor(config) {
    this.config = config;
    this.cache = new Map();
    this.thumbDirPromise = null;
    /** Serialise info.json mutations per projection so concurrent IPC calls
     *  (e.g. thumbnail baking + version restore) cannot clobber each other. */
    this.writeLocks = new Map();
  }

  async withProjectLock(id, fn) {
    const previous = this.writeLocks.get(id) ?? Promise.resolve();
    let release;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    const tail = previous.then(() => gate);
    this.writeLocks.set(id, tail);
    await previous;
    try {
      return await fn();
    } finally {
      release();
      if (this.writeLocks.get(id) === tail) this.writeLocks.delete(id);
    }
  }

  get savesRoot() {
    return join(this.config.libraryRoot, 'saves');
  }

  get thumbsRoot() {
    return join(this.config.dataRoot, 'thumbs');
  }

  async ensureDirs() {
    await mkdir(this.savesRoot, { recursive: true });
    if (!this.thumbDirPromise) {
      this.thumbDirPromise = mkdir(this.thumbsRoot, { recursive: true });
    }
    await this.thumbDirPromise;
  }

  /* ---------------------------------------------------------------- */
  /* Reading                                                          */
  /* ---------------------------------------------------------------- */

  async listIds() {
    await this.ensureDirs();
    const entries = await readdir(this.savesRoot, { withFileTypes: true }).catch(() => []);
    return entries.filter((e) => e.isDirectory()).map((e) => e.name);
  }

  async readInfo(id) {
    const infoPath = join(this.savesRoot, id, INFO_FILE);
    const info = await readJson(infoPath);
    if (!info) return undefined;
    const dir = join(this.savesRoot, id);
    const mainPath = join(dir, MAIN_FILE);
    const st = await statSafe(mainPath);
    const galleryDir = join(dir, GALLERY_DIR);
    const gallery = await readdir(galleryDir).catch(() => []);
    return {
      ...info,
      id,
      dir,
      mainPath,
      mainExists: !!st,
      mainSize: st?.size ?? 0,
      galleryFiles: gallery.filter((f) => extname(f).toLowerCase() === '.png').sort(),
    };
  }

  async list() {
    const ids = await this.listIds();
    const items = [];
    for (const id of ids) {
      const info = await this.readInfo(id).catch(() => undefined);
      if (info) items.push(info);
    }
    items.sort((a, b) => String(b.addtime ?? '').localeCompare(String(a.addtime ?? '')));
    return items;
  }

  async get(id) {
    const info = await this.readInfo(id);
    if (!info) throw new Error(`存档不存在：${id}`);
    return info;
  }

  /** Absolute path of a version file (current or historical). */
  async versionFilePath(id, versionId) {
    const info = await this.get(id);
    const version = (info.versions ?? []).find((v) => v.id === versionId) ?? info.versions?.find((v) => v.current);
    if (!version) throw new Error('版本不存在');
    const file = version.path === MAIN_FILE ? info.mainPath : join(info.dir, OLD_DIR, version.path);
    if (!(await pathExists(file))) throw new Error('该版本文件已丢失');
    return file;
  }

  /** Decode an arbitrary file on disk without importing it. */
  async parseFile(filePath) {
    const buf = await readFile(filePath);
    const doc = decodeLitematic(inflateIfNeeded(buf), { includeBlocks: false });
    return { ...doc, hash: md5(buf) };
  }

  /** Raw bytes of the current main.litematic (used by the WASM renderer). */
  async readMain(id) {
    const info = await this.get(id);
    if (!info) throw new Error('找不到这个投影');
    const file = join(this.savesRoot, id, MAIN_FILE);
    const stat = await statSafe(file);
    if (!stat?.isFile()) throw new Error('投影主文件缺失');
    return readFile(file);
  }

  /** Decode the current main.litematic of a projection. */
  async loadDoc(id) {
    const info = await this.get(id);
    if (!info.mainExists) throw new Error('当前版本文件缺失，无法预览');
    const buf = await readFile(info.mainPath);
    const doc = decodeLitematic(inflateIfNeeded(buf));
    return { ...doc, id, info: this.stripInfo(info) };
  }

  /* ---------------------------------------------------------------- */
  /* Import                                                           */
  /* ---------------------------------------------------------------- */

  /**
   * Import a `.litematic`. If `intoId` is provided the file becomes a new
   * version of that projection; otherwise a new projection is created.
   */
  async importFile(sourcePath, options = {}) {
    const { intoId, copy: copyOverride, tags, name, mainCategory, note, origin } = options;
    await this.ensureDirs();
    const raw = await readFile(sourcePath);
    if (raw.length === 0) throw new Error('文件为空');
    const hash = md5(raw);
    const inflated = inflateIfNeeded(raw);
    const doc = decodeLitematic(inflated, { colorHints: true });
    const copy = copyOverride ?? this.config.data.copyImports !== false;

    if (intoId) {
      return this.addVersion(intoId, { sourcePath, raw, doc, hash, note, copy, name });
    }

    // Re-importing an identical file: treat as an update instead of a duplicate.
    const existing = await this.findByHash(hash);
    if (existing) {
      return { ...existing, deduped: true };
    }

    const id = uniqueId(new Set(await this.listIds()), hash);
    const dir = join(this.savesRoot, id);
    await mkdir(dir, { recursive: true });
    const mainPath = join(dir, MAIN_FILE);
    await this.materialiseMain({ copy, sourcePath, raw, mainPath });

    const guessedName = name?.trim() || this.guessName(doc, sourcePath);
    const info = {
      id,
      name: guessedName,
      originalName: doc.meta.name || basename(sourcePath),
      author: doc.meta.author || '',
      description: doc.meta.description || '',
      tags: tags ?? {},
      mainCategory: mainCategory ?? this.config.data.tags.defaultCategory ?? 'building',
      addtime: nowStamp(),
      minecraftVersion: doc.meta.minecraftVersion ?? '',
      dataVersion: doc.dataVersion,
      size: doc.size,
      totalBlocks: doc.totalBlocks,
      totalVolume: doc.totalVolume,
      regions: doc.regions.length,
      topBlocks: doc.stats.topBlocks.slice(0, 12),
      distinctBlocks: doc.stats.distinctBlocks,
      hash,
      currentHash: hash,
      sourcePath: copy ? undefined : sourcePath,
      origin: origin && typeof origin === 'object' ? origin : undefined,
      mainPath,
      versions: [
        {
          id: `v_${Date.now().toString(36)}`,
          name: guessedName,
          path: MAIN_FILE,
          addtime: nowStamp(),
          size: raw.length,
          hash,
          note: note || '导入',
          current: true,
        },
      ],
      gallery: [],
      thumb: null,
      favorite: false,
      removed: false,
    };
    const auto = withAutoColors(
      withColorTags(
        suggestTags(
          this.config.data.tags.categories,
          { size: doc.size, totalVolume: doc.totalVolume, totalBlocks: doc.totalBlocks },
          info.mainCategory,
        ),
        doc,
        this.config.data.tags.categories,
        info.mainCategory,
      ),
      doc,
      this.config.data.tags.categories,
      info.mainCategory,
    );
    info.tags = { ...auto, ...(tags ?? {}) };
    await writeJson(join(dir, INFO_FILE), info);
    this.cache.set(id, info);
    return { ...this.stripInfo({ ...info, dir, mainPath, mainExists: true, mainSize: raw.length }), suggestedTags: auto };
  }

  /**
   * Litematica writes a literal `Unnamed` (or leaves it empty) when the user
   * never renames a schematic, so the file name is usually the better label.
   */
  guessName(doc, sourcePath) {
    const fileStem = basename(sourcePath, extname(sourcePath)).trim();
    const fromMeta = doc.meta.name?.trim() ?? '';
    if (!fromMeta) return fileStem;
    if (/^(unnamed|litematic.*|untitled|schematic)$/i.test(fromMeta)) return fileStem || fromMeta;
    // Same content saved under a descriptive file name: keep the file name.
    if (fileStem && fromMeta.length <= 2) return fileStem;
    return fromMeta;
  }

  async findByHash(hash) {
    const items = await this.list();
    const found = items.find((i) => i.hash === hash);
    return found ? this.stripInfo(found) : undefined;
  }

  async materialiseMain({ copy, sourcePath, raw, mainPath }) {
    if (copy) {
      await writeFileAtomic(mainPath, raw);
    } else if (sourcePath) {
      const same = await pathExists(mainPath);
      if (!same) {
        try {
          await copyFile(sourcePath, mainPath);
        } catch {
          /* referencing only; leave untracked */
        }
      }
    }
  }

  /* ---------------------------------------------------------------- */
  /* Versions                                                         */
  /* ---------------------------------------------------------------- */

  async addVersion(id, { sourcePath, raw, doc, hash, note, name }) {
    return this.withProjectLock(id, () => this._addVersion(id, { sourcePath, raw, doc, hash, note, name }));
  }

  async _addVersion(id, { sourcePath, raw, doc, hash, note, name }) {
    const info = await this.get(id);
    const currentHash = info.currentHash ?? info.hash;
    if (hash === currentHash) {
      throw new Error('该文件与当前版本内容完全相同，无需新增版本');
    }
    const oldDir = join(info.dir, OLD_DIR);
    await mkdir(oldDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');

    // Exactly one version is "current" and always points at `main.litematic`.
    // Move the old main file into oldVersions and rewrite that one entry so the
    // history grows by exactly one item per import.
    const versions = (info.versions ?? []).map((v) => ({ ...v, current: false }));
    let current = versions.find((v) => v.current === true) ?? versions.find((v) => v.path === MAIN_FILE);
    if (current && current.path === MAIN_FILE) {
      if (await pathExists(info.mainPath)) {
        const archivedName = `v${stamp}_${safeFileName(current.name ?? info.name)}.litematic`;
        await copyFile(info.mainPath, join(oldDir, archivedName));
        current.path = archivedName;
      }
      current.size = info.mainSize ?? current.size ?? 0;
      current.hash = current.hash ?? currentHash;
      current.note = current.note ?? '初始版本';
      current.addtime = current.addtime ?? info.addtime ?? nowStamp();
    } else if (!current) {
      // Legacy/broken record: rebuild the current entry from the file on disk.
      current = {
        id: `v_${Date.now().toString(36)}_prev`,
        name: info.name,
        path: MAIN_FILE,
        addtime: info.addtime ?? nowStamp(),
        size: info.mainSize ?? 0,
        hash: currentHash,
        note: '初始版本',
        current: false,
      };
      versions.push(current);
    }
    for (const v of versions) v.current = false;

    await writeFileAtomic(info.mainPath, raw);
    const newVersion = {
      id: `v_${Date.now().toString(36)}`,
      name: name?.trim() || doc.meta.name || info.name,
      path: MAIN_FILE,
      addtime: nowStamp(),
      size: raw.length,
      hash,
      note: note || '新增版本',
      current: true,
    };
    versions.push(newVersion);

    const next = {
      ...info,
      name: name?.trim() || info.name,
      tags: { ...info.tags },
      hash,
      size: doc.size,
      totalBlocks: doc.totalBlocks,
      totalVolume: doc.totalVolume,
      regions: doc.regions.length,
      topBlocks: doc.stats.topBlocks.slice(0, 12),
      distinctBlocks: doc.stats.distinctBlocks,
      dataVersion: doc.dataVersion,
      author: doc.meta.author || info.author,
      description: doc.meta.description || info.description,
      versions,
      updatedAt: nowStamp(),
    };
    const auto = withAutoColors(
      withColorTags(
        suggestTags(this.config.data.tags.categories, next),
        doc,
        this.config.data.tags.categories,
        next.mainCategory,
      ),
      doc,
      this.config.data.tags.categories,
      next.mainCategory,
    );
    next.tags = { ...auto, ...next.tags };
    delete next.dir;
    delete next.mainPath;
    delete next.mainExists;
    delete next.mainSize;
    delete next.galleryFiles;
    await writeJson(join(info.dir, INFO_FILE), next);
    this.cache.set(id, next);
    return { ...this.stripInfo({ ...next, dir: info.dir, mainPath: info.mainPath, mainExists: true, mainSize: raw.length }), suggestedTags: auto };
  }

  async restoreVersion(id, versionId) {
    return this.withProjectLock(id, () => this._restoreVersion(id, versionId));
  }

  async _restoreVersion(id, versionId) {
    const info = await this.get(id);
    const version = (info.versions ?? []).find((v) => v.id === versionId);
    if (!version) throw new Error('版本不存在');
    const targetPath = version.path === MAIN_FILE ? info.mainPath : join(info.dir, OLD_DIR, version.path);
    if (!(await pathExists(targetPath))) throw new Error('该版本文件已丢失');
    if (version.current) return this.stripInfo(info);

    const buf = await readFile(targetPath);
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const backup = `v${stamp}_${safeFileName(info.name)}.litematic`;
    if (await pathExists(info.mainPath)) {
      await copyFile(info.mainPath, join(info.dir, OLD_DIR, backup));
    }
    const versions = info.versions.map((v) => ({ ...v, current: false }));
    const prevCurrent = versions.find((v) => v.path === MAIN_FILE) ?? versions.find((v) => v.hash === info.hash);
    if (prevCurrent) {
      prevCurrent.path = backup;
      prevCurrent.note = prevCurrent.note ?? '被替换的版本';
    }
    versions.push({
      id: `v_${Date.now().toString(36)}`,
      name: info.name,
      path: MAIN_FILE,
      addtime: nowStamp(),
      size: buf.length,
      hash: version.hash,
      note: `回滚到 ${version.note ?? version.addtime}`,
      current: true,
    });
    await writeFileAtomic(info.mainPath, buf);
    const doc = decodeLitematic(inflateIfNeeded(buf));
    const next = {
      ...this.plainInfo(info),
      hash: version.hash,
      size: doc.size,
      totalBlocks: doc.totalBlocks,
      totalVolume: doc.totalVolume,
      regions: doc.regions.length,
      topBlocks: doc.stats.topBlocks.slice(0, 12),
      distinctBlocks: doc.stats.distinctBlocks,
      versions,
      updatedAt: nowStamp(),
    };
    await writeJson(join(info.dir, INFO_FILE), next);
    return { ...this.stripInfo({ ...next, dir: info.dir, mainPath: info.mainPath, mainExists: true, mainSize: buf.length }) };
  }

  async deleteVersion(id, versionId) {
    return this.withProjectLock(id, () => this._deleteVersion(id, versionId));
  }

  async _deleteVersion(id, versionId) {
    const info = await this.get(id);
    const versions = info.versions ?? [];
    const version = versions.find((v) => v.id === versionId);
    if (!version) throw new Error('版本不存在');
    if (version.current) throw new Error('无法删除当前版本，请先回滚到其它版本');
    const file = join(info.dir, OLD_DIR, version.path);
    await rm(file, { force: true });
    const next = { ...this.plainInfo(info), versions: versions.filter((v) => v.id !== versionId) };
    await writeJson(join(info.dir, INFO_FILE), next);
    return { ok: true };
  }

  /* ---------------------------------------------------------------- */
  /* Metadata                                                         */
  /* ---------------------------------------------------------------- */

  /**
   * Fill in colour tags for projections that have none (imported before the
   * palette existed, or edited by hand). Detection only needs the stored
   * `topBlocks`, so no file is re-parsed. `all` re-derives every projection,
   * which is what the「重新识别颜色」button in settings uses.
   */
  async backfillColors({ all = false } = {}) {
    const categories = this.config.data.tags.categories;
    const ids = await this.listIds();
    let updated = 0;
    for (const id of ids) {
      const info = await this.readInfo(id).catch(() => undefined);
      if (!info) continue;
      // `colorFamilyGroupId` returns the group id string (not the group).
      const groupId = colorFamilyGroupId(categories, info.mainCategory);
      if (!groupId) continue;
      const own = info.tags?.[groupId] ?? [];
      if (!all && own.some((t) => /^color_/.test(t))) continue;
      const auto = withAutoColors(
        [],
        { stats: { topBlocks: info.topBlocks ?? [] } },
        categories,
        info.mainCategory,
      );
      const autoKey = Object.keys(auto).find((k) => /:color$/.test(k)) ?? groupId;
      const fresh = (auto[autoKey] ?? []).filter((t) => /^color_/.test(t));
      if (fresh.length === 0 && !all) continue;
      const keep = all ? own.filter((t) => !/^color_/.test(t)) : own;
      const merged = [...keep, ...fresh.filter((t) => !keep.includes(t))];
      if (merged.length === keep.length && merged.every((t, i) => t === keep[i])) continue;
      await this.updateMeta(id, { tags: { ...info.tags, [groupId]: merged } });
      updated += 1;
    }
    return { updated, total: ids.length };
  }

  async updateMeta(id, patch) {
    return this.withProjectLock(id, () => this._updateMeta(id, patch));
  }

  async _updateMeta(id, patch) {
    const info = await this.get(id);
    const next = this.plainInfo(info);
    for (const key of ['name', 'tags', 'mainCategory', 'minecraftVersion', 'favorite', 'description', 'author']) {
      if (patch[key] !== undefined) next[key] = patch[key];
    }
    next.updatedAt = nowStamp();
    if (typeof next.name === 'string') next.name = next.name.trim().slice(0, 160) || info.name;
    await writeJson(join(info.dir, INFO_FILE), next);
    return { ...this.stripInfo({ ...next, dir: info.dir, mainPath: info.mainPath, mainExists: info.mainExists, mainSize: info.mainSize }) };
  }

  async saveThumb(id, dataUrl, packId = null, rev = null) {
    return this.withProjectLock(id, () => this._saveThumb(id, dataUrl, packId, rev));
  }

  async _saveThumb(id, dataUrl, packId = null, rev = null) {
    const info = await this.get(id);
    const match = /^data:image\/png;base64,(.+)$/s.exec(dataUrl ?? '');
    if (!match) throw new Error('缩略图格式不正确');
    const buf = Buffer.from(match[1], 'base64');
    if (buf.length > 4 * 1024 * 1024) throw new Error('缩略图过大');
    await this.ensureDirs();
    const file = join(this.thumbsRoot, `${id}.png`);
    await writeFileAtomic(file, buf);
    const next = {
      ...this.plainInfo(info),
      thumb: `${id}.png`,
      thumbPack: packId ?? null,
      thumbRev: rev ?? null,
      thumbUpdatedAt: nowStamp(),
    };
    await writeJson(join(info.dir, INFO_FILE), next);
    return { file, url: this.thumbUrl(id, next.thumbUpdatedAt) };
  }

  thumbUrl(id, stamp = '') {
    return `starlit-thumb://${encodeURIComponent(id)}.png${stamp ? `?v=${encodeURIComponent(stamp)}` : ''}`;
  }

  async saveGalleryShot(id, dataUrl, label) {
    const info = await this.get(id);
    const match = /^data:image\/png;base64,(.+)$/s.exec(dataUrl ?? '');
    if (!match) throw new Error('截图格式不正确');
    const buf = Buffer.from(match[1], 'base64');
    const dir = join(info.dir, GALLERY_DIR);
    await mkdir(dir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const name = `shot_${stamp}_${safeFileName(label || 'view', 'view').slice(0, 24)}.png`;
    await writeFile(join(dir, name), buf);
    return { ok: true, name, url: `starlit-shot://${encodeURIComponent(id)}/${encodeURIComponent(name)}` };
  }

  async deleteGalleryShot(id, name) {
    const info = await this.get(id);
    const target = join(info.dir, GALLERY_DIR, basename(String(name)));
    if (dirname(target) !== join(info.dir, GALLERY_DIR)) throw new Error('非法路径');
    await rm(target, { force: true });
    return { ok: true };
  }

  async remove(id) {
    const info = await this.get(id);
    await rm(info.dir, { recursive: true, force: true });
    await rm(join(this.thumbsRoot, `${id}.png`), { force: true }).catch(() => {});
    this.cache.delete(id);
    return { ok: true };
  }

  async duplicate(id) {
    const info = await this.get(id);
    const buf = await readFile(info.mainPath);
    return this.importFile(info.mainPath, {
      name: `${info.name} 副本`,
      tags: { ...info.tags },
      mainCategory: info.mainCategory,
      copy: true,
    }).catch(async () => {
      // Fallback for reference-only entries whose main file is missing.
      if (!buf) throw new Error('无法读取源文件');
      throw new Error('复制失败');
    });
  }

  /** Export a version to a user-chosen location. */
  async exportVersion(id, versionId, destPath) {
    const info = await this.get(id);
    const file = await this.versionFilePath(id, versionId);
    const dest = destPath.toLowerCase().endsWith('.litematic') ? destPath : `${destPath}.litematic`;
    await copyFile(file, dest);
    return { ok: true, path: dest, name: info.name };
  }

  /** Move the whole library to another folder. */
  async moveLibrary(newRoot) {
    if (!newRoot) throw new Error('目标目录无效');
    const oldRoot = this.config.libraryRoot;
    await mkdir(newRoot, { recursive: true });
    const oldSaves = join(oldRoot, 'saves');
    const newSaves = join(newRoot, 'saves');
    if (await pathExists(newSaves)) {
      const existing = await readdir(newSaves);
      if (existing.length > 0) throw new Error('目标目录中已存在 saves 文件夹且不为空');
    }
    if (await pathExists(oldSaves)) {
      await rename(oldSaves, newSaves).catch(async () => {
        // Cross-device move: copy recursively.
        await mkdir(newSaves, { recursive: true });
        const ids = await this.listIds();
        for (const id of ids) {
          await copyDir(join(oldSaves, id), join(newSaves, id));
        }
      });
    }
    await this.config.update({ libraryRoot: newRoot });
    this.cache.clear();
    return this.config.snapshot();
  }

  async openInExplorer(id) {
    const info = await this.get(id);
    if (existsSync(info.dir)) await shell.openPath(info.dir);
    return { ok: true };
  }

  /* ---------------------------------------------------------------- */
  /* Helpers                                                          */
  /* ---------------------------------------------------------------- */

  plainInfo(info) {
    const {
      dir, mainPath, mainExists, mainSize, galleryFiles, ...rest
    } = info;
    return rest;
  }

  stripInfo(info) {
    return {
      ...this.plainInfo(info),
      thumb: info.thumb ? this.thumbUrl(info.id, info.thumbUpdatedAt) : null,
      gallery: (info.galleryFiles ?? info.gallery ?? []).map(
        (name) => (typeof name === 'string'
          ? { name, url: `starlit-shot://${encodeURIComponent(info.id)}/${encodeURIComponent(name)}` }
          : name),
      ),
      mainMissing: info.mainExists === false,
    };
  }

  /** Recompute stats for every projection whose main file changed on disk. */
  async refreshAll() {
    const items = await this.list();
    let changed = 0;
    for (const item of items) {
      const st = await statSafe(item.mainPath);
      if (!st) continue;
      if (st.size === item.mainSize) continue;
      try {
        const buf = await readFile(item.mainPath);
        const doc = decodeLitematic(inflateIfNeeded(buf));
        const next = {
          ...this.plainInfo(item),
          hash: md5(buf),
          size: doc.size,
          totalBlocks: doc.totalBlocks,
          totalVolume: doc.totalVolume,
          regions: doc.regions.length,
          topBlocks: doc.stats.topBlocks.slice(0, 12),
          distinctBlocks: doc.stats.distinctBlocks,
          updatedAt: nowStamp(),
        };
        await writeJson(join(item.dir, INFO_FILE), next);
        changed += 1;
      } catch (err) {
        console.warn(`[library] 刷新 ${item.id} 失败`, err?.message);
      }
    }
    return { changed };
  }
}

async function copyDir(from, to) {
  await mkdir(to, { recursive: true });
  const entries = await readdir(from, { withFileTypes: true });
  for (const entry of entries) {
    const src = join(from, entry.name);
    const dst = join(to, entry.name);
    if (entry.isDirectory()) await copyDir(src, dst);
    else await copyFile(src, dst);
  }
}

export { ensureLitematicExt, shortName, hashColor };

