import type {
  AppConfig,
  AppInfo,
  ImportResult,
  LitematicDoc,
  Projection,
  TagConfig,
  TagSelection,
  Vec3,
  GameRoot,
  GameVersion,
} from './types';

/** Metadata for a texture pack built from the user's own client jar. */
export interface TexturePackMeta {
  id: string;
  name: string;
  minecraftVersion: string;
  minecraftDataVersion?: number | null;
  jarPath?: string;
  jarSize?: number;
  atlas?: { width: number; height: number; cols: number; rows: number };
  stats?: { blockstates: number; blocks: number; textures: number; atlasWidth: number; atlasHeight: number; ms: number };
  builtAt: string;
}

export interface ActivePackPayload {
  meta: TexturePackMeta;
  atlasDataUrl: string;
  pack: import('./viewer/volume').PackIndex;
}

/** A `.litematic` found inside a game directory, with preview metadata. */
export interface GameLibraryFile {
  name: string;
  path: string;
  dir: string;
  relativePath?: string;
  size: number;
  mtime: number;
  hash: string | null;
  alreadyInLibrary: boolean;
  /** Library projection this file updates (same file, different bytes). */
  updateOf?: string | null;
  versionId: string;
  versionName?: string;
  gameDir?: string;
  loader?: string;
  meta: {
    name: string;
    author: string;
    size: Vec3;
    totalBlocks: number;
    totalVolume: number;
    dataVersion: number;
    regions: number;
  } | null;
  error: string | null;
}

export interface GameLibraryVersionGroup {
  id: string;
  name: string;
  loader: string;
  hasLitematica: boolean;
  dirs: Array<{ path: string; exists: boolean }>;
  files: GameLibraryFile[];
  importable: number;
  /** Files that already exist but changed on disk (import as a new version). */
  updatable?: number;
  duplicates: number;
  unreadable: number;
}

export interface GameLibraryScan {
  scannedAt: string;
  groups: Array<{
    rootPath: string;
    rootLabel: string;
    exists: boolean;
    versions: GameLibraryVersionGroup[];
  }>;
  totalFiles: number;
  importable: number;
  updatable?: number;
  duplicates: number;
}

interface Ok<T> {
  ok: true;
  data: T;
}

/** Validated answer from the agent endpoint for one projection. */
export interface AgentSuggestion {
  categoryId: string | null;
  tags: Record<string, string[]>;
  reason: string;
  /** Ids the model invented; they are dropped before we ever apply anything. */
  dropped: string[];
  model?: string;
  usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number } | null;
}

export interface StarlitBridge {
  library: {
    list(): Promise<Projection[]>;
    get(id: string): Promise<Projection>;
    doc(id: string): Promise<LitematicDoc>;
    /** Raw `.litematic` bytes of the current version (straight to the renderer). */
    rawFile(id: string): Promise<ArrayBuffer>;
    import(paths: string[], options?: ImportOptions): Promise<ImportResult>;
    addVersion(id: string, sourcePath: string, options?: { note?: string; name?: string }): Promise<Projection>;
    updateMeta(id: string, patch: Partial<Projection>): Promise<Projection>;
    /** Derive colour tags from the stored block composition (no re-parse). */
    backfillColors(options?: { all?: boolean }): Promise<{ updated: number; total: number }>;
    remove(id: string): Promise<{ ok: boolean }>;
    restoreVersion(id: string, versionId: string): Promise<Projection>;
    deleteVersion(id: string, versionId: string): Promise<{ ok: boolean }>;
    exportVersion(id: string, versionId: string): Promise<{ ok?: boolean; path?: string; canceled?: boolean }>;
    openFolder(id: string): Promise<{ ok: boolean }>;
    refresh(): Promise<{ changed: number }>;
    duplicate(id: string): Promise<Projection>;
    saveThumb(id: string, dataUrl: string, packId?: string | null, rev?: number | null): Promise<{ file: string; url: string }>;
    saveShot(id: string, dataUrl: string, label?: string): Promise<{ ok: boolean; name: string; url: string }>;
    deleteShot(id: string, name: string): Promise<{ ok: boolean }>;
    parseFile(path: string): Promise<LitematicDoc>;
  };
  dialog: {
    openLitematic(): Promise<string[]>;
    openJar(): Promise<string | null>;
    selectFolder(options?: { title?: string; defaultPath?: string }): Promise<string | null>;
    saveFile(options?: {
      title?: string;
      defaultPath?: string;
      filters?: Array<{ name: string; extensions: string[] }>;
    }): Promise<string | null>;
  };
  shell: {
    openPath(path: string): Promise<{ ok: boolean }>;
    showItem(path: string): Promise<{ ok: boolean }>;
    openExternal(url: string): Promise<{ ok: boolean }>;
  };
  agent: {
    status(): Promise<AppConfig>;
    /** Persist endpoint settings and (optionally) the key; returns the new config. */
    save(settings: { baseUrl?: string; model?: string; apiKey?: string }): Promise<AppConfig>;
    clearKey(): Promise<AppConfig>;
    test(settings?: { baseUrl?: string; model?: string; apiKey?: string }): Promise<{
      ok: boolean;
      ms: number;
      model: string;
      sample: string;
    }>;
    suggest(id: string): Promise<AgentSuggestion>;
  };
  config: {
    get(): Promise<AppConfig>;
    update(patch: Partial<AppConfig> | Record<string, unknown>): Promise<AppConfig>;
    saveTags(tags: TagConfig): Promise<AppConfig>;
    setSizeThresholds(thresholds: TagConfig['sizeThresholds']): Promise<AppConfig>;
    setLibraryRoot(root: string): Promise<AppConfig>;
    moveLibrary(root: string): Promise<AppConfig>;
    revealData(): Promise<{ ok: boolean }>;
  };
  games: {
    detect(): Promise<{ detected: Array<{ path: string; source: string }>; registered: AppConfig['gameDirs'] }>;
    scan(force?: boolean): Promise<GameRoot[]>;
    scanOne(path: string): Promise<GameRoot>;
    add(path: string, label?: string): Promise<AppConfig>;
    remove(path: string): Promise<AppConfig>;
    importProject(payload: {
      gameDir: string;
      versionId: string;
      sourcePath: string;
      fileName?: string;
    }): Promise<{ ok: boolean; path: string; dir: string; name: string; usedGlobal: boolean }>;
    importFromArchive(payload: {
      gameDir: string;
      versionId: string;
      projectionId: string;
      versionEntryId?: string;
    }): Promise<{ ok: boolean; path: string; dir: string; name: string; usedGlobal: boolean }>;
    libraryCandidates(options?: { versionIds?: string[]; decode?: boolean }): Promise<GameLibraryScan>;
    importToLibrary(payload: {
      files: GameLibraryFile[];
      mainCategory?: string;
      tags?: TagSelection;
    }): Promise<{ imported: Projection[]; errors: Array<{ path: string; error: string }> }>;
    openFolder(path: string): Promise<{ ok: boolean }>;
  };
  packs: {
    list(): Promise<{ packs: TexturePackMeta[]; active: TexturePackMeta | null }>;
    active(): Promise<ActivePackPayload | null>;
    /** Raw client jar of the active pack (texture / colour source). */
    jarBytes(): Promise<ArrayBuffer | null>;
    import(jarPath: string, options?: { name?: string }): Promise<ActivePackPayload>;
    setActive(id: string): Promise<ActivePackPayload | null>;
    remove(id: string): Promise<TexturePackMeta[]>;
    blockColors(): Promise<Record<string, [number, number, number]>>;
    /** Verification-only shortcut: import the jar named by STARLIT_TEXTURE_JAR. */
    importEnv(): Promise<ActivePackPayload>;
    onProgress(cb: (p: { step: string; done: number; total: number }) => void): () => void;
  };
  app: {
    info(): Promise<AppInfo>;
    launcherFiles(): Promise<string[]>;
    minimize(): Promise<void>;
    toggleMaximize(): Promise<{ maximized: boolean }>;
    close(): Promise<void>;
    relaunch(): Promise<void>;
  };
  events: {
    onFileOpen(cb: (files: string[]) => void): () => void;
    onMenuImport(cb: () => void): () => void;
    onMenuAddGame(cb: () => void): () => void;
  };
  getPathForFile?: (file: File) => string;
}

export interface ImportOptions {
  intoId?: string;
  copy?: boolean;
  tags?: TagSelection;
  name?: string;
  mainCategory?: string;
  note?: string;
}

declare global {
  interface Window {
    starlit: StarlitBridge;
  }
}

export type { AppConfig, AppInfo, ImportResult, LitematicDoc, Projection, TagConfig, TagSelection, Vec3, GameRoot, GameVersion };
