import { app } from 'electron';
import { join } from 'node:path';
import { mkdir } from 'node:fs/promises';
import { readJson, writeJson } from './util.mjs';
import { DEFAULT_TAG_CONFIG, normaliseTagConfig } from './tags.mjs';
import { DEFAULT_AGENT, sanitiseBaseUrl } from '../../src/shared/agent.js';

const CONFIG_FILE = 'config.json';
const ENGINES = new Set(['custom', 'lodestone']);
const DEFAULT_ENGINE = 'lodestone';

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
    /** 3D engine used by the detail viewer (Lodestone by default). */
    engine: DEFAULT_ENGINE,
    /** Optional OpenAI-compatible agent endpoint (key is stored separately). */
    agent: { ...DEFAULT_AGENT },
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
      this.data.engine = ENGINES.has(loaded.engine) ? loaded.engine : DEFAULT_ENGINE;
      this.data.gameDirs = Array.isArray(loaded.gameDirs) ? loaded.gameDirs.filter(Boolean) : [];
      this.data.agent = { ...DEFAULT_AGENT, ...(loaded.agent ?? {}) };
      if (sanitiseBaseUrl(this.data.agent.baseUrl) === '') this.data.agent.baseUrl = DEFAULT_AGENT.baseUrl;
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
      const next = { ...patch };
      if (next.engine !== undefined && !ENGINES.has(next.engine)) delete next.engine;
      this.data = { ...this.data, ...next };
      if (next.tags) this.data.tags = normaliseTagConfig(next.tags);
      if (next.ui) this.data.ui = { ...DEFAULT_UI, ...this.data.ui };
      if (next.agent) this.data.agent = { ...DEFAULT_AGENT, ...this.data.agent, ...next.agent };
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
      agent: { ...this.data.agent },
      copyImports: this.data.copyImports !== false,
      engine: this.data.engine ?? DEFAULT_ENGINE,
      texturePackId: this.data.texturePackId ?? null,
      ui: this.data.ui,
      lastOpenedId: this.data.lastOpenedId,
      firstRunDone: this.data.firstRunDone === true,
      platform: process.platform,
      appVersion: app.getVersion(),
    };
  }
}

