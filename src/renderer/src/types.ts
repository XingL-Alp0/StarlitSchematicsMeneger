/* Shared renderer-side types. Mirrors the shapes produced by the main process. */

export type RuleOn = 'volume' | 'longestSide' | 'blockCount';
export type RuleOp = 'lt' | 'lte' | 'gt' | 'gte' | 'between';

export interface TagRule {
  on: RuleOn;
  op: RuleOp;
  value?: number;
  range?: [number, number];
  label?: string;
}

export interface TagNode {
  id: string;
  label: string;
  color?: string;
  rule?: TagRule;
  children?: TagNode[];
}

export interface TagGroup {
  id: string;
  label: string;
  multiple: boolean;
  display: 'chips' | 'colors';
  tags: TagNode[];
}

export interface TagCategory {
  id: string;
  label: string;
  icon?: string;
  kind: 'builtin' | 'custom';
  groups: TagGroup[];
}

export interface TagConfig {
  version: number;
  sizeThresholds: { small: number; medium: number; large: number };
  categories: TagCategory[];
  defaultCategory: string;
}

export type TagSelection = Record<string, string[]>;

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface VersionEntry {
  id: string;
  name: string;
  path: string;
  addtime: string;
  size: number;
  hash: string;
  note?: string;
  current?: boolean;
}

export interface GalleryShot {
  name: string;
  url: string;
}

export interface TopBlock {
  short: string;
  count: number;
  ratio: number;
}

export interface Projection {
  id: string;
  name: string;
  originalName?: string;
  author?: string;
  description?: string;
  tags: TagSelection;
  mainCategory: string;
  addtime: string;
  updatedAt?: string;
  minecraftVersion?: string;
  dataVersion?: number;
  size: Vec3;
  totalBlocks: number;
  totalVolume: number;
  regions: number;
  topBlocks?: TopBlock[];
  distinctBlocks?: number;
  hash: string;
  sourcePath?: string;
  versions: VersionEntry[];
  gallery?: GalleryShot[];
  thumb: string | null;
  /** Which texture pack baked the current thumbnail (null = placeholder). */
  thumbPack?: string | null;
  /** Renderer revision that produced `thumb`; bumping RENDER_REV re-bakes. */
  thumbRev?: number | null;
  galleryFiles?: string[];
  favorite?: boolean;
  mainMissing?: boolean;
  suggestedTags?: TagSelection;
  deduped?: boolean;
}

export interface PaletteEntry {
  id: number;
  name: string;
  short: string;
  props: Record<string, string>;
  air: boolean;
  opaque: boolean;
  transparent: boolean;
  shape: string;
  color: number;
}
export interface RegionDoc {
  name: string;
  pos: Vec3;
  size: Vec3;
  volume: number;
  nonAir: number;
  bits: number;
  palette: number[];
  indices?: ArrayLike<number>;
}

export interface LitematicDoc {
  format: string;
  nbtVersion: number;
  dataVersion: number;
  meta: {
    name: string;
    author: string;
    description: string;
    timeCreated: number;
    timeModified: number;
    regionCount: number;
    totalBlocks: number;
    totalVolume: number;
    enclosingSize: Vec3;
  };
  bounds: { min: Vec3; size: Vec3 };
  size: Vec3;
  totalBlocks: number;
  totalVolume: number;
  palette: PaletteEntry[];
  regions: RegionDoc[];
  stats: { topBlocks: TopBlock[]; distinctBlocks: number };
  render: { decimation: number; pixelBudgetNote: string };
  hash?: string;
  id?: string;
  info?: Projection;
}

export interface ModEntry {
  id: string;
  name: string;
  version: string;
  loader: string;
  file?: string;
  isLitematica: boolean;
  disabled?: boolean;
  scope?: 'global' | 'version';
}

export interface SchematicFile {
  name: string;
  path: string;
  dir: string;
  size: number;
  mtime: number;
  meta: {
    name: string;
    author: string;
    size: Vec3;
    totalBlocks: number;
    totalVolume: number;
    dataVersion: number;
  } | null;
}

export interface GameVersion {
  id: string;
  name: string;
  type: string;
  releaseTime: string | null;
  loader: string;
  javaVersion: number | null;
  mods: ModEntry[];
  modCount: number;
  hasLitematica: boolean;
  litematicaSource: 'version' | 'global' | null;
  schematicDirs: Array<{ path: string; exists: boolean }>;
  schematicDir: string;
  schematics: SchematicFile[];
  schematicCount: number;
  path: string;
  updatedAt: number;
}

export interface GameRoot {
  path: string;
  label?: string;
  exists: boolean;
  error?: string;
  versions: GameVersion[];
  globalMods?: number;
  scannedAt?: string;
  hasAnyLitematica?: boolean;
}

export interface AppConfig {
  libraryRoot: string;
  dataRoot: string;
  gameDirs: Array<{ path: string; label: string; addedAt?: string }>;
  tags: TagConfig;
  copyImports: boolean;
  /** 3D engine for the detail viewer; defaults to Lodestone. */
  engine: 'custom' | 'lodestone';
  /** Optional OpenAI-compatible endpoint used by 「AI 整理」. */
  agent: { baseUrl: string; model: string };
  /** True when an API key is stored in the OS keystore (the key itself never leaves main). */
  agentKey?: boolean;
  ui: {
    theme: string;
    sort: string;
    view: string;
    lastCategory: string;
    detailWidth: number;
    showHidden: boolean;
  };
  lastOpenedId: string | null;
  firstRunDone: boolean;
  platform: string;
  appVersion: string;
}

export interface AppInfo {
  version: string;
  name: string;
  userData: string;
  isDev: boolean;
  platform: string;
}

export interface ImportResult {
  imported: Projection[];
  errors: Array<{ path: string; error: string }>;
}
