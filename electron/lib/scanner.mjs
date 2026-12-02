import { copyFile, mkdir, readFile, readdir, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { inflateIfNeeded } from '../../src/shared/nbt-node.js';
import { decodeLitematic } from '../../src/shared/litematic.js';
import { ensureLitematicExt, md5, pathExists, safeFileName, statSafe } from './util.mjs';
import { matchLibraryItem } from './match.mjs';

const LITEMATICA_MOD_IDS = ['litematica', 'litematica-fabric', 'litematicaforge', 'litematica-forge', 'malilib', 'masa'];

/**
 * Litematica stores projections in `schematics/`. Older or hand-made installs
 * sometimes use `schematic`, so both are scanned (plural first).
 */
export const SCHEMATIC_FOLDER_NAMES = ['schematics', 'schematic'];

/** Existing folder wins (plural first), otherwise the canonical plural name. */
function pickSchematicDir(versionDir, root) {
  for (const base of [versionDir, root]) {
    for (const name of SCHEMATIC_FOLDER_NAMES) {
      const dir = join(base, name);
      if (existsSync(dir)) return dir;
    }
  }
  return join(versionDir, SCHEMATIC_FOLDER_NAMES[0]);
}

/* ------------------------------------------------------------------ */
/* .minecraft discovery                                                */
/* ------------------------------------------------------------------ */

function candidateRoots() {
  const home = homedir();
  const roots = [];
  if (process.env.APPDATA) roots.push(join(process.env.APPDATA, '.minecraft'));
  if (process.env.LOCALAPPDATA) roots.push(join(process.env.LOCALAPPDATA, 'Packages', 'Microsoft.MinecraftUWP_8wekyb3d8bbwe', 'LocalState'));
  roots.push(join(home, 'AppData', 'Roaming', '.minecraft'));
  roots.push(join(home, '.minecraft'));
  roots.push(join(home, 'curseforge', 'minecraft', 'Instances'));
  roots.push(join(home, 'Documents', 'Curse', 'Minecraft', 'Instances'));
  if (process.env.USERPROFILE) {
    roots.push(join(process.env.USERPROFILE, 'AppData', 'Roaming', 'PrismLauncher', 'instances'));
    roots.push(join(process.env.USERPROFILE, 'AppData', 'Roaming', 'com.modrinth.theseus', 'profiles'));
  }
  return [...new Set(roots.map((p) => resolve(p)))];
}

/** Detect known launchers that keep a `.minecraft` inside an instance folder. */
export async function detectGameDirs() {
  const found = [];
  const seen = new Set();
  const add = (p, source) => {
    const key = p.toLowerCase();
    if (seen.has(key)) return;
    if (!existsSync(p)) return;
    if (!existsSync(join(p, 'versions')) && !existsSync(join(p, 'mods'))) return;
    seen.add(key);
    found.push({ path: p, source });
  };
  for (const root of candidateRoots()) {
    add(root, 'auto');
    // Prism / CurseForge / Modrinth instance layouts: <root>/<instance>/.minecraft
    const statRoot = await statSafe(root);
    if (statRoot?.isDirectory()) {
      const entries = await readdir(root, { withFileTypes: true }).catch(() => []);
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        add(join(root, entry.name, '.minecraft'), 'auto');
        add(join(root, entry.name), 'auto');
      }
    }
  }
  return found;
}

/* ------------------------------------------------------------------ */
/* ZIP / mod metadata                                                  */
/* ------------------------------------------------------------------ */

function readZipEntries(buffer) {
  let eocd = -1;
  const min = Math.max(0, buffer.length - 66_000);
  for (let i = buffer.length - 22; i >= min; i -= 1) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return [];
  const count = buffer.readUInt16LE(eocd + 10);
  let off = buffer.readUInt32LE(eocd + 16);
  const entries = [];
  for (let i = 0; i < count; i += 1) {
    if (buffer.readUInt32LE(off) !== 0x02014b50) break;
    const method = buffer.readUInt16LE(off + 10);
    const compSize = buffer.readUInt32LE(off + 20);
    const nameLen = buffer.readUInt16LE(off + 28);
    const extraLen = buffer.readUInt16LE(off + 30);
    const commentLen = buffer.readUInt16LE(off + 32);
    const localOff = buffer.readUInt32LE(off + 42);
    const name = buffer.toString('utf8', off + 46, off + 46 + nameLen);
    entries.push({ name, method, compSize, localOff });
    off += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

function readZipFile(buffer, entry) {
  if (!entry) return undefined;
  const lh = entry.localOff;
  if (buffer.readUInt32LE(lh) !== 0x04034b50) return undefined;
  const nameLen = buffer.readUInt16LE(lh + 26);
  const extraLen = buffer.readUInt16LE(lh + 28);
  const start = lh + 30 + nameLen + extraLen;
  const raw = buffer.subarray(start, start + entry.compSize);
  if (entry.method === 0) return raw;
  if (entry.method === 8) return inflateRawSync(raw);
  return undefined;
}

function parseModMeta(name, buffer) {
  const entries = readZipEntries(buffer);
  const byName = new Map(entries.map((e) => [e.name, e]));
  const read = (n) => {
    const raw = readZipFile(buffer, byName.get(n));
    return raw ? raw.toString('utf8') : undefined;
  };

  // Fabric / Quilt
  const fabricRaw = read('fabric.mod.json');
  if (fabricRaw) {
    try {
      const json = JSON.parse(stripJsonComments(fabricRaw));
      const id = String(json.id ?? '');
      const provides = Array.isArray(json.provides) ? json.provides.map(String) : [];
      return {
        id,
        name: String(json.name ?? id),
        version: String(json.version ?? ''),
        loader: 'fabric',
        provides,
        isLitematica: LITEMATICA_MOD_IDS.includes(id) || provides.some((p) => LITEMATICA_MOD_IDS.includes(p)),
      };
    } catch {
      /* fall through */
    }
  }

  // Forge / NeoForge
  const toml = read('META-INF/mods.toml') ?? read('META-INF/neoforge.mods.toml');
  if (toml) {
    const modId = /modId\s*=\s*"([^"]+)"/.exec(toml)?.[1] ?? '';
    const displayName = /displayName\s*=\s*"([^"]+)"/.exec(toml)?.[1] ?? modId;
    const version = /version\s*=\s*"([^"]+)"/.exec(toml)?.[1] ?? '';
    const loader = toml.includes('neoforge') ? 'neoforge' : 'forge';
    return {
      id: modId,
      name: displayName,
      version,
      loader,
      provides: [],
      isLitematica: LITEMATICA_MOD_IDS.includes(modId) || /litematica/i.test(modId),
    };
  }

  // Legacy mcmod.info
  const legacy = read('mcmod.info');
  if (legacy) {
    try {
      const json = JSON.parse(stripJsonComments(legacy));
      const first = Array.isArray(json) ? json[0] : json?.modList?.[0];
      if (first) {
        return {
          id: String(first.modid ?? ''),
          name: String(first.name ?? first.modid ?? ''),
          version: String(first.version ?? ''),
          loader: 'forge',
          provides: [],
          isLitematica: LITEMATICA_MOD_IDS.includes(String(first.modid ?? '')) || /litematica/i.test(String(first.modid ?? '')),
        };
      }
    } catch {
      /* ignore */
    }
  }

  // Fall back to the file name.
  const guessed = basename(name, '.jar');
  return {
    id: guessed,
    name: guessed,
    version: '',
    loader: 'unknown',
    provides: [],
    isLitematica: /litematica/i.test(guessed),
  };
}

const stripJsonComments = (s) => s.replace(/^\uFEFF/, '').replace(/^\s*\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');

async function scanModsDir(dir) {
  const mods = [];
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    if (!entry.isFile() || !/\.jar$/i.test(entry.name)) continue;
    const full = join(dir, entry.name);
    const st = await statSafe(full);
    if (!st || st.size === 0 || st.size > 80 * 1024 * 1024) {
      mods.push({ id: entry.name, name: basename(entry.name, '.jar'), version: '', loader: 'unknown', file: full, isLitematica: /litematica/i.test(entry.name), disabled: false });
      continue;
    }
    try {
      const buf = await readFile(full);
      const meta = parseModMeta(entry.name, buf);
      mods.push({ ...meta, file: full, disabled: false });
    } catch {
      mods.push({ id: entry.name, name: basename(entry.name, '.jar'), version: '', loader: 'unknown', file: full, isLitematica: /litematica/i.test(entry.name), disabled: false });
    }
  }
  // Disabled mods (`.jar.disabled`) are informative but never "installed".
  const all = await readdir(dir).catch(() => []);
  for (const n of all) {
    if (/\.jar\.disabled$/i.test(n)) {
      mods.push({ id: n, name: basename(n, '.jar.disabled'), version: '', loader: 'unknown', file: join(dir, n), isLitematica: /litematica/i.test(n), disabled: true });
    }
  }
  return mods;
}

function detectLoaderFromVersionJson(json) {
  const main = String(json?.mainClass ?? '').toLowerCase();
  if (!main) return 'vanilla';
  if (main.includes('fabricmc') || main.includes('quiltmc')) return main.includes('quilt') ? 'quilt' : 'fabric';
  if (main.includes('neoforge')) return 'neoforge';
  if (main.includes('forge')) return 'forge';
  if (main.includes('optifine')) return 'optifine';
  return 'vanilla';
}

/* ------------------------------------------------------------------ */
/* Scanner                                                             */
/* ------------------------------------------------------------------ */

export class GameScanner {
  constructor(config) {
    this.config = config;
    this.cache = new Map();
  }

  async scanGameDir(rootPath, { deep = true } = {}) {
    const root = resolve(rootPath);
    const versionsDir = join(root, 'versions');
    let versionDirs = [];
    try {
      versionDirs = await readdir(versionsDir, { withFileTypes: true });
    } catch {
      return { path: root, exists: false, versions: [], error: '找不到 versions 文件夹' };
    }
    const globalMods = deep ? await scanModsDir(join(root, 'mods')) : [];
    const globalLitematica = globalMods.some((m) => m.isLitematica && !m.disabled);
    const versions = [];

    for (const entry of versionDirs) {
      if (!entry.isDirectory()) continue;
      const id = entry.name;
      const vDir = join(versionsDir, id);
      const jsonPath = join(vDir, `${id}.json`);
      let json = null;
      try {
        json = JSON.parse((await readFile(jsonPath, 'utf8')).replace(/^\uFEFF/, ''));
      } catch {
        json = null;
      }
      if (!json) continue;

      const localMods = deep ? await scanModsDir(join(vDir, 'mods')) : [];
      const mods = mergeMods(globalMods, localMods);
      const hasLitematica = mods.some((m) => m.isLitematica && !m.disabled);
      // Litematica's folder is `schematics` (plural). `schematic` is kept as a
      // fallback for older installs / hand-made folders.
      const schematicDirs = [
        ...SCHEMATIC_FOLDER_NAMES.map((name) => join(vDir, name)),
        ...SCHEMATIC_FOLDER_NAMES.map((name) => join(root, name)),
      ];
      const schematics = deep ? await scanSchematicDirs(schematicDirs) : [];
      const st = await statSafe(jsonPath);
      versions.push({
        id,
        name: json.id ?? id,
        type: json.type ?? 'unknown',
        releaseTime: json.releaseTime ?? null,
        loader: detectLoaderFromVersionJson(json),
        javaVersion: json.javaVersion?.majorVersion ?? null,
        mods,
        modCount: mods.filter((m) => !m.disabled).length,
        hasLitematica,
        litematicaSource: hasLitematica ? (localMods.some((m) => m.isLitematica && !m.disabled) ? 'version' : 'global') : null,
        schematicDirs: schematicDirs.map((p) => ({ path: p, exists: existsSync(p) })),
        schematicDir: pickSchematicDir(vDir, root),
        schematics,
        schematicCount: schematics.length,
        path: vDir,
        updatedAt: st?.mtimeMs ?? 0,
      });
    }

    versions.sort((a, b) => String(b.releaseTime ?? '').localeCompare(String(a.releaseTime ?? '')));
    const result = {
      path: root,
      exists: true,
      versions,
      globalMods: globalMods.filter((m) => !m.disabled).length,
      scannedAt: new Date().toISOString(),
      hasAnyLitematica: globalLitematica || versions.some((v) => v.hasLitematica),
    };
    this.cache.set(root.toLowerCase(), { at: Date.now(), result });
    return result;
  }

  async scanAll({ force = false } = {}) {
    const dirs = this.config.data.gameDirs;
    const results = [];
    for (const dir of dirs) {
      const cached = this.cache.get(dir.path.toLowerCase());
      if (!force && cached && Date.now() - cached.at < 60_000) {
        results.push(cached.result);
        continue;
      }
      try {
        const scanned = await this.scanGameDir(dir.path, { deep: true });
        results.push({ ...scanned, label: dir.label, addedAt: dir.addedAt });
      } catch (err) {
        results.push({ path: dir.path, label: dir.label, exists: false, error: err?.message ?? String(err), versions: [] });
      }
    }
    return results;
  }

  async addGameDir(path, label) {
    const resolved = resolve(path);
    if (!existsSync(resolved)) throw new Error('文件夹不存在');
    const dirs = [...this.config.data.gameDirs];
    if (!dirs.some((d) => resolve(d.path).toLowerCase() === resolved.toLowerCase())) {
      dirs.push({ path: resolved, label: label || basename(resolved), addedAt: new Date().toISOString() });
      await this.config.update({ gameDirs: dirs });
    }
    this.cache.delete(resolved.toLowerCase());
    return this.config.snapshot();
  }

  async removeGameDir(path) {
    const resolved = resolve(path).toLowerCase();
    const dirs = this.config.data.gameDirs.filter((d) => resolve(d.path).toLowerCase() !== resolved);
    await this.config.update({ gameDirs: dirs });
    this.cache.delete(resolved);
    return this.config.snapshot();
  }

  /**
   * Copy a projection into a game version's schematic folder.
   *
   * Litematica uses `schematics/`; `schematic/` is honoured for older installs.
   * The version-local folder wins when it exists, otherwise the shared
   * `.minecraft/schematics/` folder is used.
   *
   * Files are **renamed automatically** to `<name>_<hash8>.litematic` so two
   * different builds with the same display name never collide; if the exact
   * content is already there, the existing file is returned instead of writing
   * a duplicate.
   */
  async importToVersion({ gameDir, versionId, sourcePath, fileName, autoRename = true }) {
    const root = resolve(gameDir);
    const vDir = join(root, 'versions', versionId);
    if (!(await pathExists(vDir))) throw new Error('游戏版本不存在');
    const targetDir = pickSchematicDir(vDir, root);
    await mkdir(targetDir, { recursive: true });

    const raw = await readFile(sourcePath);
    const hash = md5(raw);
    const baseName = (fileName || basename(sourcePath)).replace(/\.litematic$/i, '');
    const preferred = ensureLitematicExt(
      autoRename ? `${safeFileName(baseName, 'projection')}_${hash.slice(0, 8)}` : baseName,
    );

    // Same bytes already present: reuse the existing file.
    const existing = await findSameContent(targetDir, hash);
    if (existing) {
      this.cache.clear();
      return {
        ok: true,
        path: existing,
        dir: targetDir,
        name: basename(existing),
        usedGlobal: resolve(targetDir) !== resolve(join(vDir, SCHEMATIC_FOLDER_NAMES[0])),
        deduped: true,
        hash,
      };
    }

    const finalName = await uniqueFileName(targetDir, preferred);
    await copyFile(sourcePath, join(targetDir, finalName));
    this.cache.clear();
    return {
      ok: true,
      path: join(targetDir, finalName),
      dir: targetDir,
      name: finalName,
      usedGlobal: !targetDir.startsWith(vDir),
      renamed: finalName !== ensureLitematicExt(fileName || basename(sourcePath)),
      hash,
    };
  }

  /** Import directly from the archive by id. */
  async importProjectToVersion({ gameDir, versionId, sourcePath, fileName }) {
    return this.importToVersion({ gameDir, versionId, sourcePath, fileName });
  }

  /**
   * Recursively list every `.litematic` under a game version's schematic
   * dirs (version-local first, then the shared root folder). The same physical
   * path is only reported once.
   */
  async listSchematicFiles(version, { decode = false, limit = 600 } = {}) {
    const dirs = (version.schematicDirs ?? [{ path: version.schematicDir, exists: true }])
      .filter((d) => d.exists)
      .map((d) => d.path);
    const seen = new Set();
    const out = [];

    const walk = async (dir, depth) => {
      if (out.length >= limit) return;
      let entries;
      try {
        entries = await readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        if (out.length >= limit) return;
        const full = join(dir, entry.name);
        if (entry.isDirectory()) {
          if (depth < 3) await walk(full, depth + 1);
          continue;
        }
        if (!entry.isFile() || !/\.litematic$/i.test(entry.name)) continue;
        const key = full.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        const st = await statSafe(full);
        const item = {
          name: entry.name,
          path: full,
          dir,
          relativePath: full.slice(dir.length + 1),
          size: st?.size ?? 0,
          mtime: st?.mtimeMs ?? 0,
          meta: null,
          error: null,
        };
        if (decode) {
          try {
            const buf = await readFile(full);
            const doc = decodeLitematic(inflateIfNeeded(buf), { includeBlocks: false });
            item.meta = {
              name: doc.meta.name || basename(entry.name, '.litematic'),
              author: doc.meta.author,
              size: doc.size,
              totalBlocks: doc.totalBlocks,
              totalVolume: doc.totalVolume,
              dataVersion: doc.dataVersion,
              regions: doc.regions.length,
            };
          } catch (err) {
            item.error = err?.message ?? String(err);
          }
        }
        out.push(item);
      }
    };

    for (const dir of dirs) await walk(dir, 0);
    return out.sort((a, b) => b.mtime - a.mtime);
  }

  /**
   * Import candidates for the projection library: every schematic file of the
   * enabled versions, decoded for a preview and annotated with whether the same
   * content already exists in the archive.
   * @param {{ versionIds?: string[], decode?: boolean }} [options]
   */
  async scanLibraryCandidates(library, { versionIds, decode = true } = {}) {
    const roots = await this.scanAll({ force: false });
    const libraryItems = await library.list();
    const libraryHashes = new Set(libraryItems.map((p) => p.hash).filter(Boolean));
    const wanted = versionIds?.length ? new Set(versionIds) : null;
    const versions = [];

    for (const root of roots) {
      const chosen = (root.versions ?? []).filter((v) => !wanted || wanted.has(v.id));
      if (chosen.length === 0) continue;
      const group = {
        rootPath: root.path,
        rootLabel: root.label || root.path.split(/[\\/]/).pop() || root.path,
        exists: root.exists !== false,
        versions: [],
      };

      for (const version of chosen) {
        // Avoid doing the same (possibly large) files twice when a version has
        // both a local and a shared schematic folder.
        const files = await this.listSchematicFiles(version, { decode: false });
        const annotated = [];
        for (const file of files) {
          const item = {
            ...file,
            alreadyInLibrary: false,
            updateOf: null,
            hash: null,
            versionId: version.id,
            versionName: version.name,
            gameDir: root.path,
            loader: version.loader,
          };
          if (decode && file.size > 0 && file.size < 64 * 1024 * 1024) {
            try {
              const buf = await readFile(file.path);
              const hash = md5(buf);
              item.hash = hash;
              // Same bytes anywhere in the archive = duplicate; same file with
              // different bytes = the user re-saved it, offer it as an update.
              const match = matchLibraryItem(libraryItems, { path: file.path, fileName: file.name, hash });
              item.alreadyInLibrary = libraryHashes.has(hash) || Boolean(match?.same);
              item.updateOf = !item.alreadyInLibrary && match ? match.item.id : null;
              const doc = decodeLitematic(inflateIfNeeded(buf), { includeBlocks: false });
              item.meta = {
                name: doc.meta.name || basename(file.name, '.litematic'),
                author: doc.meta.author,
                size: doc.size,
                totalBlocks: doc.totalBlocks,
                totalVolume: doc.totalVolume,
                dataVersion: doc.dataVersion,
                regions: doc.regions.length,
              };
            } catch (err) {
              item.error = err?.message ?? String(err);
            }
          } else if (decode) {
            item.error = file.size === 0 ? '文件为空' : '文件超过 64 MB，暂不支持预览';
          }
          annotated.push(item);
        }
        // Updates first, then brand-new files, then already-imported ones, so the
        // actionable rows are visible without scrolling.
        const rank = (f) => (f.updateOf ? 0 : f.error ? 3 : f.alreadyInLibrary ? 2 : 1);
        annotated.sort((a, b) => rank(a) - rank(b) || b.mtime - a.mtime);
        group.versions.push({
          id: version.id,
          name: version.name,
          loader: version.loader,
          hasLitematica: version.hasLitematica,
          dirs: version.schematicDirs ?? [],
          files: annotated,
          importable: annotated.filter((f) => !f.error && !f.alreadyInLibrary && !f.updateOf).length,
          updatable: annotated.filter((f) => f.updateOf).length,
          duplicates: annotated.filter((f) => f.alreadyInLibrary).length,
          unreadable: annotated.filter((f) => !!f.error).length,
        });
      }
      versions.push(group);
    }
    return {
      scannedAt: new Date().toISOString(),
      groups: versions,
      totalFiles: versions.reduce((acc, g) => acc + g.versions.reduce((a, v) => a + v.files.length, 0), 0),
      importable: versions.reduce((acc, g) => acc + g.versions.reduce((a, v) => a + v.importable, 0), 0),
      updatable: versions.reduce((acc, g) => acc + g.versions.reduce((a, v) => a + (v.updatable ?? 0), 0), 0),
      duplicates: versions.reduce((acc, g) => acc + g.versions.reduce((a, v) => a + v.duplicates, 0), 0),
    };
  }
  async openFolder(path) {
    const { shell } = await import('electron');
    if (!existsSync(path)) await mkdir(path, { recursive: true });
    await shell.openPath(path);
    return { ok: true };
  }
}

async function uniqueFileName(dir, name) {
  const ext = '.litematic';
  const base = name.replace(/\.litematic$/i, '');
  let candidate = `${base}${ext}`;
  let i = 2;
  while (await pathExists(join(dir, candidate))) {
    candidate = `${base} (${i})${ext}`;
    i += 1;
    if (i > 999) {
      candidate = `${base} (${Date.now()})${ext}`;
      break;
    }
  }
  return candidate;
}

/** Find an existing file in `dir` whose bytes match `hash` (top level only). */
async function findSameContent(dir, hash) {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return undefined;
  }
  for (const entry of entries) {
    if (!entry.isFile() || !/\.litematic$/i.test(entry.name)) continue;
    const full = join(dir, entry.name);
    try {
      const buf = await readFile(full);
      if (md5(buf) === hash) return full;
    } catch {
      /* unreadable, skip */
    }
  }
  return undefined;
}

function mergeMods(globalMods, localMods) {
  const map = new Map();
  for (const m of globalMods) map.set(m.id || m.name, { ...m, scope: 'global' });
  for (const m of localMods) map.set(m.id || m.name, { ...m, scope: 'version' });
  return [...map.values()];
}

async function scanSchematicDirs(dirs) {
  const out = [];
  const seen = new Set();
  for (const dir of dirs) {
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (!entry.isFile() || !/\.litematic$/i.test(entry.name)) continue;
      const full = join(dir, entry.name);
      const key = full.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      const st = await statSafe(full);
      const item = {
        name: entry.name,
        path: full,
        dir,
        size: st?.size ?? 0,
        mtime: st?.mtimeMs ?? 0,
        meta: null,
      };
      if (st && st.size > 0 && st.size < 64 * 1024 * 1024) {
        try {
          const buf = await readFile(full);
          const doc = decodeLitematic(inflateIfNeeded(buf), { includeBlocks: false });
          item.meta = {
            name: doc.meta.name || basename(entry.name, '.litematic'),
            author: doc.meta.author,
            size: doc.size,
            totalBlocks: doc.totalBlocks,
            totalVolume: doc.totalVolume,
            dataVersion: doc.dataVersion,
          };
        } catch {
          item.meta = null;
        }
      }
      out.push(item);
    }
  }
  return out.sort((a, b) => b.mtime - a.mtime);
}

export { safeFileName, dirname, readZipEntries };
