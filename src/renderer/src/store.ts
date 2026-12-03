import { create } from 'zustand';
import type { AppConfig, GameRoot, LitematicDoc, Projection } from './types';
import type { ActivePackPayload, AgentSuggestion, GameLibraryFile, GameLibraryScan, ImportOptions, TexturePackMeta } from './bridge';
import { mergeSuggestion } from '@shared/agent.js';
import { registerPackColors, nearestByColor } from '@shared/colors.js';
import { blockSearchWords } from '@shared/block-names.js';
import { searchMatches } from '@shared/search.js';

export type ViewKey = 'library' | 'games' | 'tags' | 'settings';
export type SortKey = 'addtime_desc' | 'addtime_asc' | 'name_asc' | 'blocks_desc' | 'size_desc' | 'volume_desc';
export type Engine = 'custom' | 'lodestone';

const ENGINES: readonly Engine[] = ['custom', 'lodestone'];
const isEngine = (value: unknown): value is Engine =>
  typeof value === 'string' && (ENGINES as readonly string[]).includes(value);

export interface Filters {
  search: string;
  category: string;
  /** groupId -> selected tag ids (OR inside a group, AND across groups) */
  tags: Record<string, string[]>;
  onlyFavorites: boolean;
  sizeMin: number | null;
  sizeMax: number | null;
  /** Palette colour chosen with the picker, matched to the nearest colour tag. */
  color: string | null;
}

export interface Toast {
  id: number;
  kind: 'info' | 'success' | 'error';
  message: string;
}

export interface ImportCandidate {
  path: string;
  name: string;
  doc: LitematicDoc;
  size: number;
  error?: string;
}

export interface PackState {
  active: ActivePackPayload | null;
  packs: TexturePackMeta[];
  loading: boolean;
  importing: boolean;
  progress: { step: string; done: number; total: number } | null;
  error: string | null;
}

export interface GameScanState {
  open: boolean;
  scan: GameLibraryScan | null;
  loading: boolean;
  error: string | null;
  /** `path` values of the files ticked in the dialog. */
  selected: string[];
  importing: boolean;
  progress: { done: number; total: number } | null;
  /** Restrict the scan to a single game version (null = every version). */
  versionFilter: string[] | null;
}

interface State {
  ready: boolean;
  bootError: string | null;
  config: AppConfig | null;
  projections: Projection[];
  gameRoots: GameRoot[];
  loadingLibrary: boolean;
  scanningGames: boolean;

  view: ViewKey;
  filters: Filters;
  sort: SortKey;
  selectedId: string | null;
  /** Which 3D engine renders the detail view. */
  engine: Engine;
  /** Multi-selection for batch operations (independent from the detail panel). */
  checkedIds: string[];
  batchMode: boolean;
  detailOpen: boolean;
  doc: LitematicDoc | null;
  docLoading: boolean;
  docError: string | null;

  importCandidates: ImportCandidate[] | null;
  importTargetId: string | null;
  importBusy: boolean;

  pack: PackState;
  gameScan: GameScanState;

  toasts: Toast[];

  init(): Promise<void>;
  reloadLibrary(): Promise<void>;
  reloadConfig(): Promise<void>;
  loadPack(): Promise<void>;
  importPack(): Promise<void>;
  importPackFromFile(file: File): Promise<void>;
  removePack(): Promise<void>;
  openGameImport(versionIds?: string[] | null): Promise<void>;
  closeGameImport(): void;
  rescanGameLibraries(): Promise<void>;
  toggleGameFile(path: string): void;
  setGameSelection(paths: string[]): void;
  importGameFiles(): Promise<void>;
  scanGames(force?: boolean): Promise<void>;
  setView(view: ViewKey): void;
  setFilters(patch: Partial<Filters>): void;
  toggleTag(groupId: string, tagId: string): void;
  clearFilters(): void;
  setSort(sort: SortKey): void;
  select(id: string | null): Promise<void>;
  setEngine(engine: Engine): void;
  openImport(paths?: string[]): Promise<void>;
  cancelImport(): void;
  confirmImport(options: { tags?: Record<string, string[]>; mainCategory?: string; name?: string; intoId?: string }): Promise<void>;
  updateProjection(id: string, patch: Partial<Projection>): Promise<void>;
  saveTagsFor(id: string, tags: Record<string, string[]>): Promise<void>;
  deleteProjection(id: string): Promise<void>;
  setBatchMode(on: boolean): void;
  toggleChecked(id: string): void;
  setChecked(ids: string[]): void;
  clearChecked(): void;
  batchAddTags(tags: Record<string, string[]>, mode?: 'merge' | 'replace'): Promise<void>;
  /** Apply one tag to an explicit list of projections (used by the Tags view). */
  applyTagToProjections(groupId: string, tagId: string, ids: string[], multiple: boolean): Promise<number>;
  batchSetCategory(categoryId: string): Promise<void>;
  batchDelete(): Promise<void>;
  /** Agent endpoint helpers (the API key itself never reaches the renderer). */
  saveAgent(settings: { baseUrl?: string; model?: string; apiKey?: string }): Promise<AppConfig>;
  testAgent(settings?: { baseUrl?: string; model?: string; apiKey?: string }): Promise<{ ok: boolean; ms: number; model: string; sample: string }>;
  suggestAgent(id: string): Promise<AgentSuggestion>;
  applyAgentSuggestions(entries: Array<{ id: string; tags: Record<string, string[]>; categoryId?: string | null }>, mode: 'append' | 'replace'): Promise<number>;
  refreshDoc(): Promise<void>;
  toast(kind: Toast['kind'], message: string): void;
  dismissToast(id: number): void;
}

const emptyFilters: Filters = {
  search: '',
  category: '',
  tags: {},
  onlyFavorites: false,
  sizeMin: null,
  sizeMax: null,
  color: null,
};

let toastSeq = 0;

/** Paths already handed to the import dialog by the launcher drain. */
const openedLauncherPaths = new Set();

/**
 * The main process keeps launcher-provided files (a double-clicked
 * `.litematic`) in a queue that survives renderer boot. Pull it a few times so
 * a slow window load cannot lose the file, and never open the same path twice.
 */
function scheduleLauncherDrain(get: () => State) {
  const attempt = () => {
    window.starlit.app
      .launcherFiles()
      .then((files) => {
        const fresh = (files ?? []).filter((f) => !openedLauncherPaths.has(f));
        if (fresh.length === 0) return;
        for (const f of fresh) openedLauncherPaths.add(f);
        void get().openImport(fresh);
      })
      .catch(() => {});
  };
  attempt();
  setTimeout(attempt, 400);
  setTimeout(attempt, 1500);
}

/**
 * Import a jar into a texture pack while streaming progress into the store.
 * Kept outside the store body so the UI can subscribe to a single object.
 */
async function runPackImport(
  run: () => Promise<import('./bridge').ActivePackPayload>,
  get: () => State,
  set: (partial: Partial<State>) => void,
) {
  const unsubscribe = window.starlit.packs.onProgress((progress) => {
    set({ pack: { ...get().pack, progress } });
  });
  set({ pack: { ...get().pack, importing: true, progress: { step: '准备中', done: 0, total: 1 }, error: null } });
  try {
    const payload = await run();
    registerPackColors(payload.pack?.blockColors ?? {});
    const list = await window.starlit.packs.list();
    set({
      pack: {
        active: payload,
        packs: list.packs,
        loading: false,
        importing: false,
        progress: null,
        error: null,
      },
    });
    get().toast('success', `已应用 ${payload.meta.name}，预览将使用游戏内贴图`);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    set({ pack: { ...get().pack, importing: false, progress: null, error: message } });
    get().toast('error', `资源包导入失败：${message}`);
  } finally {
    unsubscribe();
  }
}

export const useApp = create<State>((set, get) => ({
  ready: false,
  bootError: null,
  config: null,
  projections: [],
  gameRoots: [],
  loadingLibrary: false,
  scanningGames: false,

  view: 'library',
  filters: emptyFilters,
  sort: 'addtime_desc',
  selectedId: null,
  engine: 'lodestone',
  checkedIds: [],
  batchMode: false,
  detailOpen: false,
  doc: null,
  docLoading: false,
  docError: null,

  importCandidates: null,
  importTargetId: null,
  importBusy: false,

  pack: { active: null, packs: [], loading: false, importing: false, progress: null, error: null },

  gameScan: {
    open: false,
    scan: null,
    loading: false,
    error: null,
    selected: [],
    importing: false,
    progress: null,
    versionFilter: null,
  },

  toasts: [],

  async init() {
    try {
      const config = await window.starlit.config.get();
      set({
        config,
        ready: true,
        engine: isEngine(config.engine) ? config.engine : 'lodestone',
        sort: (config.ui?.sort as SortKey) ?? 'addtime_desc',
        filters: { ...emptyFilters, category: config.ui?.lastCategory || config.tags.defaultCategory || '' },
      });
      await get().reloadLibrary();
      // Older projections predate the colour palette: derive their colour tags
      // from the stored block composition, then show them if anything changed.
      void window.starlit.library
        .backfillColors()
        .then((res) => {
          if (res.updated > 0) void get().reloadLibrary();
        })
        .catch(() => {});
      // The texture pack powers every preview, so load it before showing cards.
      await get().loadPack();
      if (config.lastOpenedId && get().projections.some((p) => p.id === config.lastOpenedId)) {
        await get().select(config.lastOpenedId);
      }
      window.starlit.events.onFileOpen((files) => {
        if (files?.length) get().openImport(files);
      });
      window.starlit.events.onMenuImport(() => get().openImport());
      window.starlit.events.onMenuAddGame(() => set({ view: 'games' }));
      // Drain files passed by the launcher (double-clicked `.litematic`).
      // The push event and this pull can race with window load, so retry a few
      // times; `openedLauncherPaths` keeps a file from opening twice.
      scheduleLauncherDrain(get);
    } catch (err) {
      set({ bootError: err instanceof Error ? err.message : String(err), ready: true });
    }
  },

  async loadPack() {
    set({ pack: { ...get().pack, loading: true, error: null } });
    try {
      const [list, active] = await Promise.all([window.starlit.packs.list(), window.starlit.packs.active()]);
      if (active?.pack) registerPackColors(active.pack.blockColors ?? {});
      else registerPackColors({});
      set({
        pack: {
          ...get().pack,
          packs: list.packs,
          active: active ?? null,
          loading: false,
          error: null,
        },
      });
    } catch (err) {
      set({
        pack: { ...get().pack, loading: false, error: err instanceof Error ? err.message : String(err) },
      });
    }
  },

  async importPack() {
    const jarPath = await window.starlit.dialog.openJar();
    if (!jarPath) return;
    await runPackImport(() => window.starlit.packs.import(jarPath), get, set);
  },

  async importPackFromFile(file: File) {
    const jarPath = window.starlit.getPathForFile?.(file) ?? '';
    if (!jarPath) {
      get().toast('error', '无法读取拖入的文件路径');
      return;
    }
    await runPackImport(() => window.starlit.packs.import(jarPath), get, set);
  },

  async removePack() {
    const active = get().pack.active;
    if (!active) return;
    try {
      const packs = await window.starlit.packs.remove(active.meta.id);
      registerPackColors({});
      set({ pack: { ...get().pack, active: null, packs } });
      get().toast('info', '已移除纹理包，预览将使用占位配色');
      await get().loadPack();
    } catch (err) {
      get().toast('error', `移除失败：${(err as Error).message}`);
    }
  },

  /* ---------------------------------------------------------------- */
  /* Game directory -> library                                         */
  /* ---------------------------------------------------------------- */

  async openGameImport(versionIds = null) {
    const filter = Array.isArray(versionIds) && versionIds.length > 0 ? versionIds : null;
    // Always re-read the config: the game directories may have been added from
    // another view (or another window) since the store was hydrated.
    let gameDirs = get().config?.gameDirs ?? [];
    try {
      const fresh = await window.starlit.config.get();
      gameDirs = fresh.gameDirs;
      set({ config: fresh });
    } catch {
      /* keep the cached config */
    }
    if (gameDirs.length === 0) {
      get().toast('info', '请先在「游戏版本」中添加 .minecraft 目录');
      set({ view: 'games' });
      return;
    }
    set({ importCandidates: null });
    set({
      gameScan: {
        ...get().gameScan,
        open: true,
        loading: true,
        error: null,
        scan: null,
        selected: [],
        versionFilter: filter,
      },
    });
    await get().rescanGameLibraries();
  },

  closeGameImport() {
    if (get().gameScan.importing) return;
    set({
      gameScan: { ...get().gameScan, open: false, scan: null, selected: [], error: null },
    });
  },

  async rescanGameLibraries() {
    const { versionFilter } = get().gameScan;
    set({ gameScan: { ...get().gameScan, loading: true, error: null } });
    try {
      const scan = await window.starlit.games.libraryCandidates(
        versionFilter ? { versionIds: versionFilter } : undefined,
      );
      // Preselect everything importable: the common case is "import my whole folder".
      const auto = scan.groups
        .flatMap((g) => g.versions)
        .flatMap((v) => v.files)
        .filter((f) => !f.error && !f.alreadyInLibrary)
        .map((f) => f.path);
      set({
        gameScan: {
          ...get().gameScan,
          scan,
          loading: false,
          error: null,
          selected: auto,
        },
      });
    } catch (err) {
      set({
        gameScan: {
          ...get().gameScan,
          loading: false,
          error: err instanceof Error ? err.message : String(err),
        },
      });
    }
  },

  toggleGameFile(path) {
    const selected = get().gameScan.selected;
    const next = selected.includes(path) ? selected.filter((p) => p !== path) : [...selected, path];
    set({ gameScan: { ...get().gameScan, selected: next } });
  },

  setGameSelection(paths) {
    set({ gameScan: { ...get().gameScan, selected: [...new Set(paths)] } });
  },

  async importGameFiles() {
    const scan = get().gameScan;
    if (!scan.scan) return;
    const files: GameLibraryFile[] = scan.scan.groups
      .flatMap((g) => g.versions)
      .flatMap((v) => v.files)
      .filter((f) => scan.selected.includes(f.path));
    if (files.length === 0) {
      get().toast('info', '还没有选择任何文件');
      return;
    }
    set({ gameScan: { ...get().gameScan, importing: true, progress: { done: 0, total: files.length } } });
    try {
      // Import in chunks so progress is visible and the main process stays responsive.
      const chunkSize = 8;
      const imported: Projection[] = [];
      const errors: Array<{ path: string; error: string }> = [];
      for (let i = 0; i < files.length; i += chunkSize) {
        const chunk = files.slice(i, i + chunkSize);
        const res = await window.starlit.games.importToLibrary({ files: chunk });
        imported.push(...(res.imported ?? []));
        errors.push(...(res.errors ?? []));
        set({
          gameScan: {
            ...get().gameScan,
            progress: { done: Math.min(files.length, i + chunk.length), total: files.length },
          },
        });
      }
      await get().reloadLibrary();
      const dedup = imported.filter((p) => p.deduped).length;
      if (imported.length > 0) {
        get().toast(
          'success',
          `已从游戏目录导入 ${imported.length - dedup} 个投影${dedup ? `，${dedup} 个已存在` : ''}`,
        );
      }
      for (const e of errors.slice(0, 3)) {
        get().toast('error', `${e.path.split(/[\\/]/).pop()}：${e.error}`);
      }
      set({
        gameScan: { ...get().gameScan, importing: false, progress: null, open: false, selected: [] },
        view: 'library',
      });
      if (imported.length > 0) await get().select(imported[imported.length - 1].id);
    } catch (err) {
      set({ gameScan: { ...get().gameScan, importing: false, progress: null } });
      get().toast('error', `导入失败：${(err as Error).message}`);
    }
  },

  async reloadLibrary() {
    set({ loadingLibrary: true });
    try {
      const projections = await window.starlit.library.list();
      set({ projections, loadingLibrary: false });
      const { selectedId } = get();
      if (selectedId && !projections.some((p) => p.id === selectedId)) {
        set({ selectedId: null, detailOpen: false, doc: null });
      }
    } catch (err) {
      set({ loadingLibrary: false });
      get().toast('error', `读取存档失败：${(err as Error).message}`);
    }
  },

  async reloadConfig() {
    const config = await window.starlit.config.get();
    set({ config });
  },

  async scanGames(force = false) {
    set({ scanningGames: true });
    try {
      const gameRoots = await window.starlit.games.scan(force);
      set({ gameRoots, scanningGames: false });
    } catch (err) {
      set({ scanningGames: false });
      get().toast('error', `扫描游戏目录失败：${(err as Error).message}`);
    }
  },

  setView(view) {
    set({ view });
  },

  setFilters(patch) {
    const filters = { ...get().filters, ...patch };
    set({ filters });
    if (patch.category !== undefined) {
      window.starlit.config.update({ ui: { ...(get().config?.ui ?? {}), lastCategory: patch.category } }).catch(() => {});
    }
  },

  toggleTag(groupId, tagId) {
    const filters = get().filters;
    const current = filters.tags[groupId] ?? [];
    const next = current.includes(tagId) ? current.filter((t) => t !== tagId) : [...current, tagId];
    const tags = { ...filters.tags, [groupId]: next };
    if (next.length === 0) delete tags[groupId];
    set({ filters: { ...filters, tags } });
  },

  clearFilters() {
    set({ filters: { ...emptyFilters, category: get().filters.category } });
  },

  setSort(sort) {
    set({ sort });
    window.starlit.config.update({ ui: { ...(get().config?.ui ?? {}), sort } }).catch(() => {});
  },

  async select(id) {
    if (!id) {
      set({ selectedId: null, detailOpen: false, doc: null, docError: null });
      return;
    }
    set({ selectedId: id, detailOpen: true, docLoading: true, docError: null, doc: null });
    try {
      const doc = await window.starlit.library.doc(id);
      if (get().selectedId !== id) return;
      set({ doc, docLoading: false });
      window.starlit.config.update({ lastOpenedId: id }).catch(() => {});
    } catch (err) {
      set({ docLoading: false, docError: (err as Error).message });
    }
  },

  async refreshDoc() {
    const id = get().selectedId;
    if (id) await get().select(id);
  },

  async openImport(paths) {
    // Only one import surface at a time (file import vs. game-directory import).
    set({ gameScan: { ...get().gameScan, open: false } });
    let files = paths ?? [];
    if (files.length === 0) {
      files = await window.starlit.dialog.openLitematic();
    }
    if (!files?.length) return;
    const candidates: ImportCandidate[] = [];
    for (const file of files) {
      try {
        const doc = await window.starlit.library.parseFile(file);
        candidates.push({
          path: file,
          name: doc.meta.name || file.split(/[\\/]/).pop() || '未命名',
          doc,
          size: 0,
        });
      } catch (err) {
        candidates.push({
          path: file,
          name: file.split(/[\\/]/).pop() || file,
          doc: null as unknown as LitematicDoc,
          size: 0,
          error: (err as Error).message,
        });
      }
    }
    set({ importCandidates: candidates, importTargetId: null });
  },

  cancelImport() {
    set({ importCandidates: null, importTargetId: null, importBusy: false });
  },

  async confirmImport({ tags, mainCategory, name, intoId }) {
    const candidates = get().importCandidates ?? [];
    const valid = candidates.filter((c) => !c.error);
    if (valid.length === 0) return;
    set({ importBusy: true });
    try {
      const options: ImportOptions = { tags, mainCategory, name };
      if (intoId) options.intoId = intoId;
      const paths = valid.map((c) => c.path);
      const result = await window.starlit.library.import(paths, options);
      const imported = result.imported ?? [];
      const errors = result.errors ?? [];
      if (imported.length > 0) {
        const dedup = imported.filter((i) => i.deduped).length;
        get().toast(
          'success',
          `已导入 ${imported.length - dedup} 个投影${dedup > 0 ? `，${dedup} 个已存在` : ''}`,
        );
      }
      for (const e of errors) get().toast('error', `${e.path.split(/[\\/]/).pop()}：${e.error}`);
      set({ importCandidates: null, importTargetId: null, importBusy: false });
      await get().reloadLibrary();
      if (imported.length > 0 && !intoId) {
        await get().select(imported[imported.length - 1].id);
        set({ view: 'library' });
      }
    } catch (err) {
      set({ importBusy: false });
      get().toast('error', `导入失败：${(err as Error).message}`);
    }
  },

  async updateProjection(id, patch) {
    try {
      const updated = await window.starlit.library.updateMeta(id, patch);
      set({ projections: get().projections.map((p) => (p.id === id ? { ...p, ...updated } : p)) });
      if (get().selectedId === id && get().doc) {
        set({ doc: { ...(get().doc as LitematicDoc), info: updated } });
      }
    } catch (err) {
      get().toast('error', `保存失败：${(err as Error).message}`);
    }
  },

  async saveTagsFor(id, tags) {
    await get().updateProjection(id, { tags });
  },

  setEngine(engine) {
    set({ engine });
    // Persist the choice: Lodestone is the default, but the user's pick wins
    // on the next launch.
    void window.starlit.config.update({ engine }).then((config) => set({ config })).catch(() => {});
  },

  async deleteProjection(id) {
    try {
      await window.starlit.library.remove(id);
      set({
        projections: get().projections.filter((p) => p.id !== id),
        selectedId: get().selectedId === id ? null : get().selectedId,
        detailOpen: get().selectedId === id ? false : get().detailOpen,
        doc: get().selectedId === id ? null : get().doc,
        checkedIds: get().checkedIds.filter((c) => c !== id),
      });
      get().toast('info', '已删除投影');
    } catch (err) {
      get().toast('error', `删除失败：${(err as Error).message}`);
    }
  },

  /* ---------------------------------------------------------------- */
  /* Batch operations                                                  */
  /* ---------------------------------------------------------------- */

  setBatchMode(on) {
    set({ batchMode: on, checkedIds: on ? get().checkedIds : [] });
  },

  toggleChecked(id) {
    const checked = get().checkedIds;
    set({ checkedIds: checked.includes(id) ? checked.filter((c) => c !== id) : [...checked, id] });
  },

  setChecked(ids) {
    set({ checkedIds: [...new Set(ids)] });
  },

  clearChecked() {
    set({ checkedIds: [], batchMode: false });
  },

  async batchAddTags(tags, mode = 'merge') {
    const ids = get().checkedIds;
    if (ids.length === 0) {
      get().toast('info', '还没有选择投影');
      return;
    }
    let done = 0;
    for (const id of ids) {
      const current = get().projections.find((p) => p.id === id);
      if (!current) continue;
      let next: Record<string, string[]>;
      if (mode === 'replace') {
        next = { ...tags };
      } else {
        next = { ...(current.tags ?? {}) };
        for (const [group, tagIds] of Object.entries(tags)) {
          const merged = new Set([...(next[group] ?? []), ...tagIds]);
          next[group] = [...merged];
        }
      }
      try {
        await get().updateProjection(id, { tags: next });
        done += 1;
      } catch {
        /* updateProjection already reports */
      }
    }
    get().toast('success', `已为 ${done} 个投影${mode === 'replace' ? '替换' : '追加'}标签`);
  },

  async saveAgent(settings) {
    const config = await window.starlit.agent.save(settings);
    set({ config });
    return config;
  },

  testAgent(settings) {
    return window.starlit.agent.test(settings);
  },

  suggestAgent(id) {
    return window.starlit.agent.suggest(id);
  },

  async applyAgentSuggestions(entries, mode) {
    let changed = 0;
    for (const entry of entries) {
      const projection = get().projections.find((p) => p.id === entry.id);
      if (!projection) continue;
      const tags = mergeSuggestion(projection.tags ?? {}, { tags: entry.tags }, mode);
      const patch: Partial<Projection> = { tags };
      if (entry.categoryId) patch.mainCategory = entry.categoryId;
      await get().updateProjection(entry.id, patch);
      changed += 1;
    }
    return changed;
  },

  async applyTagToProjections(groupId, tagId, ids, multiple) {
    let done = 0;
    for (const id of ids) {
      const projection = get().projections.find((p) => p.id === id);
      if (!projection) continue;
      const current = projection.tags?.[groupId] ?? [];
      const next = multiple ? (current.includes(tagId) ? current : [...current, tagId]) : [tagId];
      if (next === current) continue;
      try {
        await get().updateProjection(id, { tags: { ...(projection.tags ?? {}), [groupId]: next } });
        done += 1;
      } catch {
        /* updateProjection already reports */
      }
    }
    return done;
  },

  async batchSetCategory(categoryId) {
    const ids = get().checkedIds;
    let done = 0;
    for (const id of ids) {
      try {
        await get().updateProjection(id, { mainCategory: categoryId });
        done += 1;
      } catch {
        /* reported by updateProjection */
      }
    }
    if (done > 0) get().toast('success', `已把 ${done} 个投影移到新分类`);
  },

  async batchDelete() {
    const ids = [...get().checkedIds];
    if (ids.length === 0) return;
    let done = 0;
    const failed: string[] = [];
    for (const id of ids) {
      try {
        await window.starlit.library.remove(id);
        done += 1;
      } catch (err) {
        failed.push(`${id}: ${(err as Error).message}`);
      }
    }
    const removed = new Set(ids);
    set({
      projections: get().projections.filter((p) => !removed.has(p.id)),
      checkedIds: [],
      batchMode: false,
      selectedId: get().selectedId && removed.has(get().selectedId!) ? null : get().selectedId,
      detailOpen: get().selectedId && removed.has(get().selectedId!) ? false : get().detailOpen,
      doc: get().selectedId && removed.has(get().selectedId!) ? null : get().doc,
    });
    if (done > 0) get().toast('success', `已删除 ${done} 个投影`);
    if (failed.length > 0) get().toast('error', `${failed.length} 个删除失败`);
  },

  toast(kind, message) {
    toastSeq += 1;
    const id = toastSeq;
    set({ toasts: [...get().toasts, { id, kind, message }] });
    setTimeout(() => get().dismissToast(id), kind === 'error' ? 6000 : 3200);
  },

  dismissToast(id) {
    set({ toasts: get().toasts.filter((t) => t.id !== id) });
  },
}));

/* ------------------------------------------------------------------ */
/* Selectors                                                           */
/* ------------------------------------------------------------------ */

export function allTagsFlat(config: AppConfig | null): Array<{ groupId: string; groupLabel: string; tag: import('./types').TagNode }> {
  if (!config) return [];
  const out: Array<{ groupId: string; groupLabel: string; tag: import('./types').TagNode }> = [];
  for (const category of config.tags.categories) {
    for (const group of category.groups) {
      for (const tag of group.tags) {
        out.push({ groupId: group.id, groupLabel: group.label, tag });
        for (const child of tag.children ?? []) out.push({ groupId: group.id, groupLabel: group.label, tag: child });
      }
    }
  }
  return out;
}

export function tagLabelMap(config: AppConfig | null): Map<string, string> {
  const map = new Map<string, string>();
  for (const { tag } of allTagsFlat(config)) map.set(tag.id, tag.label);
  return map;
}

/**
 * Tag ids are shared across categories (the same `size_small` tag exists under
 * every category), but labels can differ because size thresholds are rendered
 * into them. Prefer the projection's own category when resolving a label.
 */
export function resolveTag(config: AppConfig | null, tagId: string, categoryId?: string): import('./types').TagNode | undefined {
  if (!config) return undefined;
  const ordered = categoryId
    ? [
        ...config.tags.categories.filter((c) => c.id === categoryId),
        ...config.tags.categories.filter((c) => c.id !== categoryId),
      ]
    : config.tags.categories;
  for (const category of ordered) {
    for (const group of category.groups) {
      for (const tag of group.tags) {
        if (tag.id === tagId) return tag;
        const child = tag.children?.find((c) => c.id === tagId);
        if (child) return child;
      }
    }
  }
  return undefined;
}

export function tagLabel(config: AppConfig | null, tagId: string, categoryId?: string): string {
  return resolveTag(config, tagId, categoryId)?.label ?? tagId;
}

/**
 * The colour-tag group (`color_*`) that applies to `categoryId`, falling back
 * to any category's palette.  Shared by the sidebar filter so the picker can
 * show which palette entry the chosen colour lands on.
 */
export function colorGroupFor(config: AppConfig | null | undefined, categoryId?: string): import('./types').TagGroup | undefined {
  const categories = config?.tags.categories ?? [];
  const scoped = categoryId ? categories.filter((c) => c.id === categoryId) : [];
  const pools = scoped.length > 0 ? [scoped, categories] : [categories];
  for (const pool of pools) {
    for (const category of pool) {
      for (const group of category.groups) {
        if (group.tags.some((tag) => tag.id.startsWith('color_'))) return group;
      }
    }
  }
  return undefined;
}

/**
 * @param {AppConfig | null} [config] when provided, tag/group/category labels are
 *   searchable too (tags are stored as ids like `size_small`, which users never
 *   type).
 */
export function projectionMatches(
  p: Projection,
  filters: Filters,
  config?: AppConfig | null,
): boolean {
  if (filters.onlyFavorites && !p.favorite) return false;
  if (filters.category && p.mainCategory !== filters.category && filters.category !== '__all__') return false;
  for (const [groupId, tagIds] of Object.entries(filters.tags)) {
    if (tagIds.length === 0) continue;
    const own = p.tags?.[groupId] ?? [];
    if (!tagIds.some((t) => own.includes(t))) return false;
  }
  if (filters.color) {
    const group = colorGroupFor(config, p.mainCategory);
    const nearest = group ? nearestByColor(group.tags, filters.color) : null;
    // Unknown colour group (custom taxonomy): keep the filter inert rather
    // than hiding every projection without explanation.
    if (nearest) {
      const own = p.tags?.[group!.id] ?? [];
      if (!own.includes(nearest.id)) return false;
    }
  }
  if (filters.search.trim()) {
    const tags = p.tags ?? {};
    const labelWords: string[] = [];
    for (const category of config?.tags.categories ?? []) {
      if (category.id === p.mainCategory) labelWords.push(category.label);
      for (const group of category.groups) {
        const ids = tags[group.id] ?? [];
        if (ids.length === 0) continue;
        labelWords.push(group.label);
        for (const tag of group.tags) {
          for (const node of [tag, ...(tag.children ?? [])]) {
            if (ids.includes(node.id)) labelWords.push(node.label);
          }
        }
      }
    }
    const haystack = [
      p.name,
      p.originalName,
      p.author,
      p.description,
      p.minecraftVersion,
      ...Object.values(tags).flat(),
      ...labelWords,
      // Block names in English and Chinese: "石英楼梯", "quartz stairs".
      ...(p.topBlocks ?? []).flatMap((b) => blockSearchWords(b.short)),
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    // Colour words (红 / 深色 / 浅色 / 颜色) match the projection's colour tags;
    // whitespace separates keywords and every keyword must match.
    const colorIds = Object.values(tags)
      .flat()
      .filter((id) => /^color_/.test(id));
    if (!searchMatches(filters.search, haystack, colorIds)) return false;
  }
  const volume = p.totalVolume ?? (p.size ? p.size.x * p.size.y * p.size.z : 0);
  if (filters.sizeMin != null && volume < filters.sizeMin) return false;
  if (filters.sizeMax != null && volume > filters.sizeMax) return false;
  return true;
}

export function sortProjections(items: Projection[], sort: SortKey): Projection[] {
  const copy = [...items];
  switch (sort) {
    case 'name_asc':
      return copy.sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN'));
    case 'addtime_asc':
      return copy.sort((a, b) => String(a.addtime).localeCompare(String(b.addtime)));
    case 'blocks_desc':
      return copy.sort((a, b) => (b.totalBlocks ?? 0) - (a.totalBlocks ?? 0));
    case 'volume_desc':
      return copy.sort((a, b) => (b.totalVolume ?? 0) - (a.totalVolume ?? 0));
    case 'size_desc':
      return copy.sort((a, b) => longestSide(b) - longestSide(a));
    case 'addtime_desc':
    default:
      return copy.sort((a, b) => String(b.addtime).localeCompare(String(a.addtime)));
  }
}

export function longestSide(p: Projection): number {
  return Math.max(p.size?.x ?? 0, p.size?.y ?? 0, p.size?.z ?? 0);
}

export function volumeOf(p: Projection): number {
  if (p.totalVolume) return p.totalVolume;
  if (!p.size) return 0;
  return p.size.x * p.size.y * p.size.z;
}

export function categoryOf(config: AppConfig | null, id: string) {
  return config?.tags.categories.find((c) => c.id === id);
}

