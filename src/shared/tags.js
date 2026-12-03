/**
 * Tag taxonomy: defaults, validation and auto-classification rules.
 *
 * A "category" is a top-level tab (建筑 / 红石 / 其他 / 自定义).  Every category
 * owns "groups" (e.g. 尺寸 / 类型 / 配色), and every group owns "tags".  Groups
 * may nest one level deep (类型 -> 构建小类).  A projection stores its chosen
 * tags as `{ [groupId]: [tagId, ...] }`, so the taxonomy can evolve without
 * touching saved projections.
 */

export const TAG_SCHEMA_VERSION = 1;

let idSeq = 0;
export function tagId(prefix = 'tag') {
  idSeq += 1;
  return `${prefix}_${Date.now().toString(36)}${idSeq.toString(36)}${Math.random().toString(36).slice(2, 5)}`;
}

/**
 *
 *
 *
 *
 *
 *
 *
 *
 *
 *
 *
 *
 *
 *
 *
 *
 *
 *
 *
 *
 *
 *
 *
 *
 *
 *
 */

/** Default size thresholds, editable in 设置 → 标签规则 (in blocks / volume). */
export const DEFAULT_SIZE_THRESHOLDS = { small: 200, medium: 4000, large: 25000 };

export function sizeRuleTags(thresholds = DEFAULT_SIZE_THRESHOLDS) {
  const s = thresholds.small;
  const m = thresholds.medium;
  const l = thresholds.large;
  return [
    {
      id: 'size_small',
      label: `小（体积 < ${s}）`,
      color: '#7dd3a0',
      rule: { on: 'volume', op: 'lt', value: s, label: `体积小于 ${s} 方块` },
    },
    {
      id: 'size_medium',
      label: `中（${s} - ${m}）`,
      color: '#79b8f3',
      rule: { on: 'volume', op: 'between', range: [s, m], label: `体积 ${s} - ${m} 方块` },
    },
    {
      id: 'size_large',
      label: `大（${m} - ${l}）`,
      color: '#f3b26b',
      rule: { on: 'volume', op: 'between', range: [m, l], label: `体积 ${m} - ${l} 方块` },
    },
    {
      id: 'size_huge',
      label: `超大（>= ${l}）`,
      color: '#ef7a7a',
      rule: { on: 'volume', op: 'gte', value: l, label: `体积不小于 ${l} 方块` },
    },
  ];
}
/**
 * A fixed 12-colour palette.  These are *colour* tags — a build may carry
 * several at once (red roof + grey stone walls) — as opposed to 配色方案 which
 * describes roles (wall/floor).  Palette ids are shared across categories.
 *
 * Declared before `defaultCategories()` because the default taxonomy uses it
 * at module-init time.
 */
export const COLOR_FAMILIES = [
  { id: 'color_red', label: '红', color: '#d94b4b', tone: 'mid' },
  { id: 'color_orange', label: '橙', color: '#e08a3c', tone: 'mid' },
  { id: 'color_yellow', label: '黄', color: '#ded64c', tone: 'light' },
  { id: 'color_green', label: '绿', color: '#57b364', tone: 'mid' },
  { id: 'color_cyan', label: '青', color: '#3fb1ad', tone: 'light' },
  { id: 'color_blue', label: '蓝', color: '#4a7fd0', tone: 'dark' },
  { id: 'color_purple', label: '紫', color: '#8a63c4', tone: 'dark' },
  { id: 'color_pink', label: '粉', color: '#d977a3', tone: 'light' },
  { id: 'color_brown', label: '棕', color: '#8d6039', tone: 'dark' },
  { id: 'color_white', label: '白', color: '#e4e4de', tone: 'light' },
  { id: 'color_gray', label: '灰', color: '#8d9296', tone: 'dark' },
  { id: 'color_black', label: '黑', color: '#2f3438', tone: 'dark' },
];

export function defaultCategories() {
  return [
    {
      id: 'building',
      label: '建筑',
      icon: 'building',
      kind: 'builtin',
      groups: [
        {
          id: '__CAT__:size',
          label: '尺寸',
          multiple: true,
          display: 'chips',
          tags: sizeRuleTags(),
        },
        {
          id: '__CAT__:placement',
          label: '场景',
          multiple: true,
          display: 'chips',
          tags: [
            { id: 'interior', label: '室内', color: '#8fd3ff' },
            { id: 'exterior', label: '室外', color: '#ffd48f' },
          ],
        },
        {
          id: '__CAT__:build_size',
          label: '规格',
          multiple: true,
          display: 'chips',
          tags: [
          { id: 'side_small', label: '小件（最长边 ≤ 3）', rule: { on: 'longestSide', op: 'lte', value: 3, label: '最长边不超过 3 格' } },
          { id: 'side_medium', label: '中件（最长边 4 - 5）', rule: { on: 'longestSide', op: 'between', range: [4, 5], label: '最长边 4 - 5 格' } },
          { id: 'side_large', label: '大件（最长边 ≥ 10）', rule: { on: 'longestSide', op: 'gte', value: 10, label: '最长边不小于 10 格' } },
          ],
        },
        {
          id: '__CAT__:build_type',
          label: '类型',
          multiple: true,
          display: 'chips',
          tags: [
            { id: 'light', label: '灯饰', color: '#ffe28a' },
            { id: 'seat', label: '座椅', color: '#c9a27e' },
            { id: 'furniture', label: '家具', color: '#a9907e' },
            { id: 'decor', label: '装饰', color: '#9ad5c5' },
            { id: 'statue', label: '雕塑', color: '#b8a4e8' },
            { id: 'vehicle', label: '载具', color: '#8fb8c9' },
            { id: 'landscape', label: '地形', color: '#7fbf7f' },
            { id: 'room', label: '房间', color: '#d9c48f' },
            { id: 'facade', label: '立面', color: '#c98f8f' },
          ],
        },
        {
          id: '__CAT__:design',
          label: '配色方案',
          multiple: true,
          display: 'colors',
          tags: [
            { id: 'wall_wood', label: '墙面-木色', color: '#b07d4e' },
            { id: 'wall_stone', label: '墙面-石材', color: '#9a9a9a' },
            { id: 'wall_white', label: '墙面-白色', color: '#e8e8e8' },
            { id: 'floor_wood', label: '地面-木色', color: '#8a5f38' },
            { id: 'floor_stone', label: '地面-石材', color: '#7d7d7d' },
            { id: 'floor_carpet', label: '地面-地毯', color: '#c96a6a' },
          ],
        },
        {
          id: '__CAT__:color',
          label: '颜色',
          multiple: true,
          display: 'colors',
          tags: colorFamilyTags(),
        },
      ],
    },
    {
      id: 'redstone',
      label: '红石',
      icon: 'redstone',
      kind: 'builtin',
      groups: [
        {
          id: '__CAT__:size',
          label: '尺寸',
          multiple: true,
          display: 'chips',
          tags: sizeRuleTags(),
        },
        {
          id: '__CAT__:rs_kind',
          label: '类型',
          multiple: true,
          display: 'chips',
          tags: [
            { id: 'logic', label: '逻辑门', color: '#ff8d8d' },
            { id: 'clock', label: '时钟', color: '#ffd166' },
            { id: 'farm', label: '农场', color: '#a3e37a' },
            { id: 'door', label: '门禁', color: '#8fb8f0' },
            { id: 'display', label: '显示', color: '#c9a3f0' },
            { id: 'transport', label: '运输', color: '#7fd3cf' },
            { id: 'storage', label: '仓储', color: '#c9b27f' },
          ],
        },
        {
          id: '__CAT__:rs_scale',
          label: '规格',
          multiple: true,
          display: 'chips',
          tags: [
            { id: 'rs_tileable', label: '可堆叠' },
            { id: 'rs_compact', label: '紧凑型' },
            { id: 'rs_silent', label: '静音' },
          ],
        },
        {
          id: '__CAT__:color',
          label: '颜色',
          multiple: true,
          display: 'colors',
          tags: colorFamilyTags(),
        },
      ],
    },
    {
      id: 'other',
      label: '其他',
      icon: 'other',
      kind: 'builtin',
      groups: [
        {
          id: '__CAT__:size',
          label: '尺寸',
          multiple: true,
          display: 'chips',
          tags: sizeRuleTags(),
        },
        {
          id: '__CAT__:misc',
          label: '标签',
          multiple: true,
          display: 'chips',
          tags: [
            { id: 'misc_reference', label: '参考' },
            { id: 'misc_collection', label: '收集' },
            { id: 'misc_test', label: '测试' },
          ],
        },
        {
          id: '__CAT__:color',
          label: '颜色',
          multiple: true,
          display: 'colors',
          tags: colorFamilyTags(),
        },
      ],
    },
  ];
}

/**
 * Expand the `__CAT__:` group-id placeholders so every group id is unique per
 * category (`building:size`, `redstone:size`, ...). Tag ids are shared on
 * purpose: the same `size_small` tag means the same thing in every category.
 */
function expandCategoryIds(categories) {
  return categories.map((category) => ({
    ...category,
    groups: category.groups.map((group) => ({
      ...group,
      id: group.id.replace('__CAT__', category.id),
      tags: group.tags.map(cloneTagNode),
    })),
  }));
}

function cloneTagNode(node) {
  return {
    ...node,
    ...(node.children ? { children: node.children.map(cloneTagNode) } : {}),
  };
}

/** Fully-formed default taxonomy (no placeholders). */
export function buildDefaultCategories() {
  return expandCategoryIds(defaultCategories());
}

export const DEFAULT_TAG_CONFIG = {
  version: TAG_SCHEMA_VERSION,
  sizeThresholds: { ...DEFAULT_SIZE_THRESHOLDS },
  categories: buildDefaultCategories(),
  defaultCategory: 'building',
};

/* ------------------------------------------------------------------ */
/* Rules                                                               */
/* ------------------------------------------------------------------ */

export function evalRule(rule, facts) {
  if (!rule || !facts) return false;
  const value = facts[rule.on];
  if (typeof value !== 'number' || Number.isNaN(value)) return false;
  switch (rule.op) {
    case 'lt':
      return value < rule.value;
    case 'lte':
      return value <= rule.value;
    case 'gt':
      return value > rule.value;
    case 'gte':
      return value >= rule.value;
    case 'between': {
      const [a, b] = rule.range ?? [0, 0];
      return value >= a && value <= b;
    }
    default:
      return false;
  }
}

/** Facts used by rules, derived from parsed projection metadata. */
export function projectionFacts(p) {
  const size = p?.size ?? { x: 0, y: 0, z: 0 };
  return {
    volume: p?.totalVolume ?? size.x * size.y * size.z,
    longestSide: Math.max(size.x ?? 0, size.y ?? 0, size.z ?? 0),
    blockCount: p?.totalBlocks ?? 0,
  };
}

/* ------------------------------------------------------------------ */
/* Colour scheme detection                                             */
/* ------------------------------------------------------------------ */

const WOOD_RE = /^(stripped_)?(oak|spruce|birch|jungle|acacia|dark_oak|mangrove|cherry|pale_oak|bamboo|crimson|warped)(_|$)/;
const CARPET_RE = /(_carpet$|^carpet$|_wool$|^wool$)/;
const WHITE_RE = /(quartz|white_|^snow|calcite|diorite|bone_block)/;
const STONE_RE = /(stone|deepslate|andesite|granite|tuff|basalt|blackstone|brick|sandstone|terracotta|cobbl|mud_|prismarine|purpur)/;

/**
 * Coarse material family of a block, used to read the build's colour scheme.
 * @param {string} short block id without the `minecraft:` prefix
 * @returns {'wood' | 'stone' | 'white' | 'carpet' | null}
 */
export function blockMaterial(short) {
  const name = String(short ?? '').replace(/^minecraft:/, '');
  if (!name) return null;
  if (CARPET_RE.test(name)) return 'carpet';
  if (WOOD_RE.test(name)) return 'wood';
  if (WHITE_RE.test(name)) return 'white';
  if (STONE_RE.test(name)) return 'stone';
  return null;
}

/** Dominant material family of a band, or null when nothing clearly wins. */
function dominantFamily(counts) {
  const scores = new Map();
  let total = 0;
  for (const [short, count] of counts ?? []) {
    const family = blockMaterial(short);
    if (!family || !count) continue;
    total += count;
    scores.set(family, (scores.get(family) ?? 0) + count);
  }
  let best = null;
  let bestCount = 0;
  for (const [family, count] of scores) {
    if (count > bestCount) {
      best = family;
      bestCount = count;
    }
  }
  // Without a clear majority the guess would be noise, so leave it untagged.
  if (!best || total === 0 || bestCount / total < 0.34) return null;
  return best;
}

/**
 * Turn the per-band block counts collected by `decodeLitematic` into the
 * 配色方案 tag ids (`wall_*` / `floor_*`).
 *
 * @param {{ wall?: Array<[string, number]>, floor?: Array<[string, number]> }} [bands]
 * @returns {{ wall?: string, floor?: string } | null}
 */
export function colorTagsFromBands(bands) {
  const wall = dominantFamily(bands?.wall);
  const floor = dominantFamily(bands?.floor);
  const tags = {};
  if (wall === 'wood') tags.wall = 'wall_wood';
  else if (wall === 'stone') tags.wall = 'wall_stone';
  else if (wall === 'white') tags.wall = 'wall_white';
  if (floor === 'wood') tags.floor = 'floor_wood';
  else if (floor === 'carpet') tags.floor = 'floor_carpet';
  else if (floor === 'stone' || floor === 'white') tags.floor = 'floor_stone';
  return Object.keys(tags).length > 0 ? tags : null;
}

/** Id of the 配色方案 group (matched by its `wall_*` / `floor_*` tags). */
export function colorGroupId(categories, categoryId) {
  const scoped = (categories ?? []).filter((c) => c.id === categoryId);
  const pools = scoped.length > 0 ? [scoped, categories ?? []] : [categories ?? []];
  for (const pool of pools) {
    for (const category of pool) {
      for (const group of category.groups ?? []) {
        if ((group.tags ?? []).some((t) => /^(wall_|floor_)/.test(t.id))) return group.id;
      }
    }
  }
  return undefined;
}

/* ------------------------------------------------------------------ */
/* Colour tags (调色板标签)                                           */
/* ------------------------------------------------------------------ */

/** Fresh palette tags for the tag editor / normaliser. */
export function colorFamilyTags() {
  return COLOR_FAMILIES.map((family) => ({ ...family }));
}

const COLOR_PREFIXES = [
  ['light_blue', 'color_cyan'],
  ['light_gray', 'color_gray'],
  ['white', 'color_white'],
  ['gray', 'color_gray'],
  ['black', 'color_black'],
  ['brown', 'color_brown'],
  ['red', 'color_red'],
  ['orange', 'color_orange'],
  ['yellow', 'color_yellow'],
  ['lime', 'color_green'],
  ['green', 'color_green'],
  ['cyan', 'color_cyan'],
  ['blue', 'color_blue'],
  ['purple', 'color_purple'],
  ['magenta', 'color_pink'],
  ['pink', 'color_pink'],
];

const WOOD_RE2 = /^(stripped_)?(oak|spruce|birch|jungle|acacia|dark_oak|mangrove|cherry|pale_oak|bamboo)(_|$)/;
const RED_RE = /(crimson|netherrack|nether_brick|magma|lava|redstone|^red_|^bricks?($|_))/;
const CYAN_RE = /(warped|prismarine|copper|cyan_)/;
const STONE_RE2 = /(stone|deepslate|andesite|diorite|granite|tuff|gravel|basalt|blackstone|flint|iron|anvil|cauldron)/;
const WHITE_RE2 = /(quartz|calcite|snow|bone|white_|diorite)/;
const SAND_RE2 = /(sand$|sandstone)/;
const GREEN_RE2 = /(leaves|grass|moss|vine|kelp|lily|cactus|bamboo$|sculk|azalea)/;
const BLUE_RE2 = /(water|ice|blue_)/;
const BLACK_RE2 = /(obsidian|blackstone|coal|charcoal)/;
const BROWN_RE2 = /(dirt|mud|terracotta|coarse|podzol|mycelium|hay|barrel|chest)/;
const YELLOW_RE2 = /(glowstone|lantern|torch|campfire|shroomlight|honey|gold|amethyst?|sea_lantern)/;

/**
 * Coarse colour family of a block id, read from its name.
 * Name-based so it works without a texture pack.
 * @param {string} short block id without the `minecraft:` prefix
 * @returns {string | null} palette tag id (`color_*`)
 */
export function blockColorFamily(short) {
  const name = String(short ?? '').replace(/^minecraft:/, '');
  if (!name) return null;
  for (const [prefix, family] of COLOR_PREFIXES) {
    if (name === prefix || name.startsWith(`${prefix}_`)) return family;
  }
  if (RED_RE.test(name)) return 'color_red';
  if (CYAN_RE.test(name)) return 'color_cyan';
  if (BLACK_RE2.test(name)) return 'color_black';
  if (WHITE_RE2.test(name)) return 'color_white';
  if (YELLOW_RE2.test(name)) return 'color_yellow';
  if (WOOD_RE2.test(name)) return 'color_brown';
  if (GREEN_RE2.test(name)) return 'color_green';
  if (SAND_RE2.test(name)) return 'color_yellow';
  if (BLUE_RE2.test(name)) return 'color_blue';
  if (STONE_RE2.test(name)) return 'color_gray';
  if (BROWN_RE2.test(name)) return 'color_brown';
  return null;
}

/**
 * Rank colour families for a build.
 * @param {Map<string, number> | Array<{short: string, count: number}> | Array<[string, number]>} counts
 * @param {{ minShare?: number, limit?: number }} [options]
 * @returns {Array<{ id: string, label: string, color: string, share: number }>}
 */
export function colorFamiliesFromCounts(counts, options = {}) {
  const { minShare = 0.12, limit = 3 } = options;
  const entries = counts instanceof Map
    ? [...counts.entries()]
    : (counts ?? []).map((entry) => (Array.isArray(entry) ? entry : [entry.short, entry.count]));
  const totals = new Map();
  let colored = 0;
  for (const [short, count] of entries) {
    const family = blockColorFamily(short);
    const n = Number(count) || 0;
    if (!family || n <= 0) continue;
    colored += n;
    totals.set(family, (totals.get(family) ?? 0) + n);
  }
  if (colored === 0) return [];
  return [...totals.entries()]
    .map(([id, count]) => {
      const meta = COLOR_FAMILIES.find((f) => f.id === id);
      return { id, label: meta?.label ?? id, color: meta?.color ?? '#999999', share: count / colored };
    })
    .filter((family) => family.share >= minShare)
    .sort((a, b) => b.share - a.share)
    .slice(0, limit);
}

/** Id of the palette (颜色) group, matched by its `color_*` tags. */
export function colorFamilyGroupId(categories, categoryId) {
  const scoped = (categories ?? []).filter((c) => c.id === categoryId);
  const pools = scoped.length > 0 ? [scoped, categories ?? []] : [categories ?? []];
  for (const pool of pools) {
    for (const category of pool) {
      for (const group of category.groups ?? []) {
        if ((group.tags ?? []).some((t) => /^color_/.test(t.id))) return group.id;
      }
    }
  }
  return undefined;
}

/**
 * Merge auto-detected colour families into a suggestion map.
 * Reads `doc.stats.topBlocks` so it needs no extra parsing pass.
 */
export function withAutoColors(suggestions, doc, categories, categoryId) {
  const families = colorFamiliesFromCounts(doc?.stats?.topBlocks ?? doc?.colorFamilies ?? []);
  if (families.length === 0) return suggestions;
  const groupId = colorFamilyGroupId(categories, categoryId);
  if (!groupId) return suggestions;
  const merged = { ...(suggestions ?? {}) };
  merged[groupId] = [...new Set([...(merged[groupId] ?? []), ...families.map((f) => f.id)])];
  return merged;
}

/** Merge detected colour tags into a suggestion map (idempotent). */
export function withColorTags(suggestions, doc, categories, categoryId) {
  const detected = colorTagsFromBands(doc?.colorBands);
  if (!detected) return suggestions;
  const groupId = colorGroupId(categories, categoryId);
  if (!groupId) return suggestions;
  const ids = [...new Set([(detected.wall), (detected.floor)].filter(Boolean))];
  if (ids.length === 0) return suggestions;
  const merged = { ...(suggestions ?? {}) };
  merged[groupId] = [...new Set([...(merged[groupId] ?? []), ...ids])];
  return merged;
}

/**
 * Suggest tags for a projection based on the rule set.
 * Only the groups of `categoryId` are considered, so tag ids from different
 * categories (which may share a group id such as `size`) never mix.
 */export function suggestTags(categories, projection, categoryId) {
  const facts = projectionFacts(projection);
  const result = {};
  const walk = (nodes) => {
    for (const node of nodes) {
      if (node.rule && evalRule(node.rule, facts)) return node.id;
      if (node.children) {
        const nested = walk(node.children);
        if (nested) return nested;
      }
    }
    return undefined;
  };
  const scoped = categoryId ? categories.filter((c) => c.id === categoryId) : categories;
  for (const category of scoped) {
    for (const group of category.groups) {
      const matched = new Set();
      for (const tag of group.tags) {
        if (tag.rule && evalRule(tag.rule, facts)) {
          matched.add(tag.id);
          continue;
        }
        const nested = tag.children ? walk(tag.children) : undefined;
        if (nested) matched.add(nested);
      }
      if (matched.size > 0) result[group.id] = [...matched];
    }
  }
  return result;
}

/* ------------------------------------------------------------------ */
/* Validation / migration                                              */
/* ------------------------------------------------------------------ */

export function normaliseTagConfig(input) {
  const base = structuredClone(DEFAULT_TAG_CONFIG);
  if (!input || typeof input !== 'object') return base;
  const thresholds = { ...base.sizeThresholds, ...(input.sizeThresholds ?? {}) };
  const categories = Array.isArray(input.categories) && input.categories.length > 0 ? input.categories : base.categories;
  const seenCat = new Set();
  const normalised = [];

  // Legacy configs reused bare group ids (e.g. every category had `size`).
  // Detect those collisions up-front and scope *all* of them to their category.
  const idCounts = new Map();
  for (const raw of categories) {
    for (const g of Array.isArray(raw?.groups) ? raw.groups : []) {
      const gid = String(g?.id ?? '');
      if (!gid || gid.startsWith('__CAT__:') || gid.includes(':')) continue;
      idCounts.set(gid, (idCounts.get(gid) ?? 0) + 1);
    }
  }
  const colliding = new Set([...idCounts.entries()].filter(([, n]) => n > 1).map(([id]) => id));

  const usedGroupIds = new Set();
  for (const raw of categories) {
    if (!raw || typeof raw !== 'object') continue;
    const id = String(raw.id ?? tagId('cat'));
    if (seenCat.has(id)) continue;
    seenCat.add(id);
    const groups = [];
    const seenGroup = new Set();
    for (const g of Array.isArray(raw.groups) ? raw.groups : []) {
      if (!g || typeof g !== 'object') continue;
      let gid = String(g.id ?? tagId('grp'));
      if (gid.startsWith('__CAT__:')) gid = `${id}:${gid.slice('__CAT__:'.length)}`;
      if (colliding.has(gid)) gid = `${id}:${gid}`;
      if (seenGroup.has(gid) || usedGroupIds.has(gid)) continue;
      seenGroup.add(gid);
      usedGroupIds.add(gid);
      groups.push({
        id: gid,
        label: String(g.label ?? '分组'),
        multiple: g.multiple !== false,
        display: g.display === 'colors' ? 'colors' : 'chips',
        tags: normaliseTags(Array.isArray(g.tags) ? g.tags : [], 0),
      });
    }
    normalised.push({
      id,
      label: String(raw.label ?? '分类'),
      icon: typeof raw.icon === 'string' ? raw.icon : 'folder',
      kind: raw.kind === 'custom' ? 'custom' : 'builtin',
      groups,
    });
  }
  if (normalised.length === 0) normalised.push(...base.categories);
  // Configs saved before colour tags existed get the palette group appended, so
  // every user can tag builds by colour without editing the taxonomy first.
  for (const category of normalised) {
    if (category.kind !== 'builtin') continue;
    const hasPalette = category.groups.some((g) => (g.tags ?? []).some((t) => /^color_/.test(t.id)));
    if (hasPalette) continue;
    const groupId = `${category.id}:color`;
    if (usedGroupIds.has(groupId)) continue;
    usedGroupIds.add(groupId);
    const designIndex = category.groups.findIndex((g) => (g.tags ?? []).some((t) => /^(wall_|floor_)/.test(t.id)));
    category.groups.splice(designIndex >= 0 ? designIndex + 1 : category.groups.length, 0, {
      id: groupId,
      label: '颜色',
      multiple: true,
      display: 'colors',
      tags: colorFamilyTags(),
    });
  }
  const defaultCategory = normalised.some((c) => c.id === input.defaultCategory)
    ? input.defaultCategory
    : normalised[0].id;
  return { version: TAG_SCHEMA_VERSION, sizeThresholds: thresholds, categories: normalised, defaultCategory };
}

function normaliseTags(tags, depth) {
  if (depth > 2) return [];
  const out = [];
  const seen = new Set();
  for (const t of tags) {
    if (!t || typeof t !== 'object') continue;
    const id = String(t.id ?? tagId());
    if (seen.has(id)) continue;
    seen.add(id);
    const node = { id, label: String(t.label ?? '标签') };
    if (typeof t.color === 'string' && /^#[0-9a-f]{3,8}$/i.test(t.color)) node.color = t.color;
    if (t.rule && typeof t.rule === 'object' && typeof t.rule.on === 'string') {
      node.rule = {
        on: t.rule.on,
        op: t.rule.op,
        value: Number(t.rule.value ?? 0),
        ...(Array.isArray(t.rule.range) ? { range: [Number(t.rule.range[0]), Number(t.rule.range[1])] } : {}),
        ...(typeof t.rule.label === 'string' ? { label: t.rule.label } : {}),
      };
    }
    if (Array.isArray(t.children) && t.children.length > 0) node.children = normaliseTags(t.children, depth + 1);
    out.push(node);
  }
  return out;
}

/** Rebuild auto-rule tags when the user edits the size thresholds. */
export function applySizeThresholds(categories, thresholds) {
  const generated = sizeRuleTags(thresholds);
  for (const category of categories) {
    for (const group of category.groups) {
      if (group.id !== 'size' && !group.id.endsWith(':size')) continue;
      const generatedIds = new Set(generated.map((t) => t.id));
      const custom = group.tags.filter((t) => !generatedIds.has(t.id));
      group.tags = [...structuredClone(generated), ...custom];
    }
  }
  return categories;
}
