import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_TAG_CONFIG,
  applySizeThresholds,
  blockColorFamily,
  blockMaterial,
  buildDefaultCategories,
  colorFamiliesFromCounts,
  colorFamilyGroupId,
  colorGroupId,
  colorTagsFromBands,
  evalRule,
  normaliseTagConfig,
  projectionFacts,
  sizeRuleTags,
  suggestTags,
  withAutoColors,
  withColorTags,
  TAG_SCHEMA_VERSION,
} from '../src/shared/tags.js';

test('default taxonomy uses category-scoped group ids', () => {
  const ids = new Set();
  for (const category of DEFAULT_TAG_CONFIG.categories) {
    for (const group of category.groups) {
      assert.ok(!group.id.includes('__CAT__'), `unexpanded group id ${group.id}`);
      assert.ok(!ids.has(group.id), `duplicate group id ${group.id}`);
      ids.add(group.id);
      assert.ok(group.id.startsWith(`${category.id}:`), `group ${group.id} not scoped to ${category.id}`);
    }
  }
  assert.ok(ids.has('building:size'));
  assert.ok(ids.has('redstone:size'));
});

test('size thresholds produce four rule tags with correct ops', () => {
  const tags = sizeRuleTags({ small: 100, medium: 1000, large: 10000 });
  assert.deepEqual(tags.map((t) => t.id), ['size_small', 'size_medium', 'size_large', 'size_huge']);
  assert.equal(tags[0].rule.op, 'lt');
  assert.equal(tags[0].rule.value, 100);
  assert.deepEqual(tags[1].rule.range, [100, 1000]);
  assert.equal(tags[3].rule.op, 'gte');
  assert.equal(tags[3].rule.value, 10000);
  assert.match(tags[2].label, /1000 - 10000/);
});

test('evalRule covers every operator and missing facts', () => {
  const facts = { volume: 500, longestSide: 12, blockCount: 40 };
  assert.equal(evalRule({ on: 'volume', op: 'lt', value: 600 }, facts), true);
  assert.equal(evalRule({ on: 'volume', op: 'lte', value: 500 }, facts), true);
  assert.equal(evalRule({ on: 'longestSide', op: 'gt', value: 12 }, facts), false);
  assert.equal(evalRule({ on: 'longestSide', op: 'gte', value: 12 }, facts), true);
  assert.equal(evalRule({ on: 'blockCount', op: 'between', range: [39, 41] }, facts), true);
  assert.equal(evalRule({ on: 'missing', op: 'lt', value: 1 }, facts), false);
  assert.equal(evalRule(null, facts), false);
});

test('projectionFacts derives volume / longest side / block count', () => {
  const facts = projectionFacts({ size: { x: 3, y: 4, z: 5 }, totalBlocks: 42 });
  assert.equal(facts.volume, 60);
  assert.equal(facts.longestSide, 5);
  assert.equal(facts.blockCount, 42);
  const fallback = projectionFacts({ size: { x: 2, y: 2, z: 2 }, totalVolume: 99 });
  assert.equal(fallback.volume, 99);
});

test('suggestTags is scoped to one category and returns unique tags', () => {
  const categories = buildDefaultCategories();
  const projection = { size: { x: 12, y: 3, z: 3 }, totalBlocks: 120 };
  const building = suggestTags(categories, projection, 'building');
  const redstone = suggestTags(categories, projection, 'redstone');
  assert.ok(building['building:size'], 'building size tag missing');
  assert.ok(!redstone['redstone:size'] || redstone['redstone:size'].length === 1);
  assert.ok(!Object.keys(building).some((k) => k.startsWith('redstone:')), 'leaked redstone groups');
  for (const [group, ids] of Object.entries(building)) {
    assert.equal(new Set(ids).size, ids.length, `duplicate tags in ${group}`);
  }
  // 12×3×3 = 108 volume -> 小; longest side 12 -> 大件
  assert.deepEqual(building['building:size'], ['size_small']);
  assert.deepEqual(building['building:build_size'], ['side_large']);
});

test('normaliseTagConfig migrates legacy shared group ids', () => {
  const legacy = {
    version: 1,
    sizeThresholds: { small: 1, medium: 2, large: 3 },
    categories: [
      { id: 'a', label: 'A', groups: [{ id: 'size', label: '尺寸', tags: [{ id: 'size_small', label: '小' }] }] },
      { id: 'b', label: 'B', groups: [{ id: 'size', label: '尺寸', tags: [] }] },
    ],
  };
  const normalised = normaliseTagConfig(legacy);
  assert.equal(normalised.version, TAG_SCHEMA_VERSION);
  assert.equal(normalised.categories[0].groups[0].id, 'a:size');
  assert.equal(normalised.categories[1].groups[0].id, 'b:size');
  assert.equal(normalised.sizeThresholds.small, 1);
});

test('normaliseTagConfig repairs an empty config', () => {
  const normalised = normaliseTagConfig(null);
  assert.ok(normalised.categories.length >= 3);
  assert.ok(normalised.categories.some((c) => c.id === 'building'));
});

test('applySizeThresholds rewrites every size group', () => {
  const categories = structuredClone(buildDefaultCategories());
  applySizeThresholds(categories, { small: 50, medium: 500, large: 5000 });
  for (const category of categories) {
    const group = category.groups.find((g) => g.id.endsWith(':size'));
    assert.ok(group, `${category.id} has no size group`);
    assert.equal(group.tags[0].rule.value, 50);
    assert.match(group.tags[0].label, /50/);
  }
});

test('blockMaterial groups blocks into colour-scheme families', () => {
  assert.equal(blockMaterial('oak_planks'), 'wood');
  assert.equal(blockMaterial('stripped_dark_oak_log'), 'wood');
  assert.equal(blockMaterial('stone_bricks'), 'stone');
  assert.equal(blockMaterial('deepslate_tiles'), 'stone');
  assert.equal(blockMaterial('smooth_quartz'), 'white');
  assert.equal(blockMaterial('white_concrete'), 'white');
  assert.equal(blockMaterial('red_carpet'), 'carpet');
  assert.equal(blockMaterial('minecraft:red_wool'), 'carpet');
  assert.equal(blockMaterial('glass'), null);
});

test('colorTagsFromBands reads a wooden house with a stone base', () => {
  const tags = colorTagsFromBands({
    wall: [['oak_planks', 400], ['spruce_planks', 120], ['glass', 40]],
    floor: [['stone_bricks', 90], ['oak_planks', 10]],
  });
  assert.deepEqual(tags, { wall: 'wall_wood', floor: 'floor_stone' });
});

test('colorTagsFromBands ignores bands without a clear majority', () => {
  assert.equal(colorTagsFromBands({ wall: [['glass', 50], ['ladder', 20]], floor: [] }), null);
  assert.equal(colorTagsFromBands(undefined), null);
  // Two competing families: the larger one wins, it is not a coin flip.
  assert.deepEqual(
    colorTagsFromBands({ wall: [['stone_bricks', 60], ['oak_planks', 30]], floor: [] }),
    { wall: 'wall_stone' },
  );
});

test('withColorTags writes into the category colour group', () => {
  const categories = structuredClone(buildDefaultCategories());
  const groupId = colorGroupId(categories, 'building');
  assert.ok(groupId, 'no colour group found');
  const merged = withColorTags(
    { 'building:size': ['size_medium'] },
    { colorBands: { wall: [['oak_planks', 50]], floor: [['red_carpet', 20]] } },
    categories,
    'building',
  );
  assert.deepEqual(merged['building:size'], ['size_medium']);
  assert.deepEqual(merged[groupId], ['wall_wood', 'floor_carpet']);
});


test('every builtin category ships a colour palette group', () => {
  for (const category of DEFAULT_TAG_CONFIG.categories) {
    const group = category.groups.find((g) => g.id === `${category.id}:color`);
    assert.ok(group, `${category.id} has no colour group`);
    assert.equal(group.display, 'colors');
    assert.equal(group.multiple, true);
    assert.equal(group.tags.length, 12);
    assert.ok(group.tags.every((tag) => /^color_/.test(tag.id) && /^#[0-9a-f]{6}$/i.test(tag.color)));
  }
});

test('normaliseTagConfig backfills the colour group into older configs', () => {
  const older = structuredClone(DEFAULT_TAG_CONFIG);
  for (const category of older.categories) category.groups = category.groups.filter((g) => !g.id.endsWith(':color'));
  const normalised = normaliseTagConfig(older);
  for (const category of normalised.categories) {
    assert.ok(
      category.groups.some((g) => (g.tags ?? []).some((t) => /^color_/.test(t.id))),
      `${category.id} missing colour palette after migration`,
    );
  }
  // Idempotent: a second pass must not duplicate the group.
  const twice = normaliseTagConfig(normalised);
  const building = twice.categories.find((c) => c.id === 'building');
  assert.equal(building.groups.filter((g) => g.id === 'building:color').length, 1);
});

test('blockColorFamily reads colour names and materials', () => {
  assert.equal(blockColorFamily('red_wool'), 'color_red');
  assert.equal(blockColorFamily('light_blue_concrete'), 'color_cyan');
  assert.equal(blockColorFamily('white_terracotta'), 'color_white');
  assert.equal(blockColorFamily('blackstone'), 'color_black');
  assert.equal(blockColorFamily('oak_planks'), 'color_brown');
  assert.equal(blockColorFamily('spruce_log'), 'color_brown');
  assert.equal(blockColorFamily('stone_bricks'), 'color_gray');
  assert.equal(blockColorFamily('deepslate_tiles'), 'color_gray');
  assert.equal(blockColorFamily('sand'), 'color_yellow');
  assert.equal(blockColorFamily('glass'), null);
  assert.equal(blockColorFamily(''), null);
});

test('colorFamiliesFromCounts keeps the dominant colours only', () => {
  const families = colorFamiliesFromCounts([
    { short: 'oak_planks', count: 600 },
    { short: 'stone_bricks', count: 300 },
    { short: 'glass', count: 100 },
  ]);
  assert.deepEqual(families.map((f) => f.id), ['color_brown', 'color_gray']);
  assert.ok(Math.abs(families[0].share - 2 / 3) < 1e-9);
  assert.deepEqual(colorFamiliesFromCounts([]), []);
  assert.deepEqual(colorFamiliesFromCounts(new Map(), {}), []);
});

test('withAutoColors writes detected colours into the category palette group', () => {
  const categories = structuredClone(buildDefaultCategories());
  const groupId = colorFamilyGroupId(categories, 'building');
  assert.equal(groupId, 'building:color');
  const merged = withAutoColors(
    { 'building:size': ['size_medium'] },
    { stats: { topBlocks: [{ short: 'red_wool', count: 80 }, { short: 'stone_bricks', count: 20 }] } },
    categories,
    'building',
  );
  assert.deepEqual(merged['building:size'], ['size_medium']);
  assert.deepEqual(merged[groupId], ['color_red', 'color_gray']);
  assert.equal(withAutoColors({}, { stats: { topBlocks: [] } }, categories, 'building')['building:color'], undefined);
});
