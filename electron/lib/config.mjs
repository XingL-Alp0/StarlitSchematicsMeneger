import { app } from 'electron';
import { join } from 'node:path';
import { mkdir } from 'node:fs/promises';
import { readJson, writeJson } from './util.mjs';
import { DEFAULT_TAG_CONFIG, normaliseTagConfig } from './tags.mjs';

const CONFIG_FILE = 'config.json';

export const DEFAULT_UI = {
  theme: 'dark',
  sort: 'addtime_desc',
  view: 'grid',
  lastCategory: 'building',
  detailWidth: 480,
  showHidden: false,
};

/** @returns {object} */
export function defaultConfig() {
  return {
    version: 1,
    /** Where projections are archived. Defaults to the per-user data directory. */
    libraryRoot: null,
    /** Active texture pack (built from a user-supplied client jar). */
    texturePackId: null,
    /** Known .minecraft folders. */
    gameDirs: [],
    /** Tag taxonomy. */
    tags: structuredClone(DEFAULT_TAG_CONFIG),
    /** Copy imported files into the library, or reference the original path. */
    copyImports: true,
    ui: { ...DEFAULT_UI },
    lastOpenedId: null,
    firstRunDone: false,
  };
}

export class ConfigStore {
  constructor() {
    this.file = join(app.getPath('userData'), CONFIG_FILE);
    this.data = defaultConfig();
    this.saveQueue = Promise.resolve();
  }

  get libraryRoot() {
    return this.data.libraryRoot || join(app.getPath('userData'), 'library');
  }

  get dataRoot() {
    return app.getPath('userData');
  }

  async load() {
    const loaded = await readJson(this.file);
    if (loaded && typeof loaded === 'object') {
      this.data = { ...defaultConfig(), ...loaded };
      this.data.tags = normaliseTagConfig(loaded.tags ?? DEFAULT_TAG_CONFIG);
      this.data.ui = { ...DEFAULT_UI, ...(loaded.ui ?? {}) };
      this.data.gameDirs = Array.isArray(loaded.gameDirs) ? loaded.gameDirs.filter(Boolean) : [];
    }
    await mkdir(this.libraryRoot, { recursive: true }).catch(() => {});
    return this.data;
  }

  async save() {
    this.saveQueue = this.saveQueue.then(() => writeJson(this.file, this.data)).catch((err) => {
      console.error('[config] save failed', err);
    });
    return this.saveQueue;
  }

  async update(patch) {
    if (patch && typeof patch === 'object') {
      this.data = { ...this.data, ...patch };
      if (patch.tags) this.data.tags = normaliseTagConfig(patch.tags);
      if (patch.ui) this.data.ui = { ...DEFAULT_UI, ...this.data.ui };
    }
    await this.save();
    return this.data;
  }

  /** Public view of the config for the renderer. */
  snapshot() {
    return {
      libraryRoot: this.libraryRoot,
      dataRoot: this.dataRoot,
      gameDirs: this.data.gameDirs,
      tags: this.data.tags,
      copyImports: this.data.copyImports !== false,
      texturePackId: this.data.texturePackId ?? null,
      ui: this.data.ui,
      lastOpenedId: this.data.lastOpenedId,
      firstRunDone: this.data.firstRunDone === true,
      platform: process.platform,
      appVersion: app.getVersion(),
    };
  }
}
