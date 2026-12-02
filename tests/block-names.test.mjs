import assert from 'node:assert/strict';
import test from 'node:test';
import { blockNameZh, blockSearchWords } from '../src/shared/block-names.js';

test('blockNameZh composes Chinese names from id tokens', () => {
  assert.equal(blockNameZh('oak_planks'), '橡木木板');
  assert.equal(blockNameZh('spruce_stairs'), '云杉楼梯');
  assert.equal(blockNameZh('quartz_stairs'), '石英楼梯');
  assert.equal(blockNameZh('light_blue_concrete'), '淡蓝混凝土');
  assert.equal(blockNameZh('white_wool'), '白羊毛');
  assert.equal(blockNameZh('stone_bricks'), '石砖');
  assert.equal(blockNameZh('dark_oak_log'), '深色橡木原木');
});

test('blockNameZh falls back to the exact-name table for irregular blocks', () => {
  assert.equal(blockNameZh('grass_block'), '草方块');
  assert.equal(blockNameZh('redstone_repeater'), '红石中继器');
  assert.equal(blockNameZh('minecraft:sea_lantern'), '海晶灯');
  assert.equal(blockNameZh('mossy_cobblestone'), '生苔圆石');
});

test('blockNameZh reports no translation instead of echoing English', () => {
  assert.equal(blockNameZh(''), '');
  assert.equal(blockNameZh('acme_reactor_core'), '');
});

test('blockSearchWords indexes English and Chinese spellings', () => {
  const words = blockSearchWords('minecraft:oak_planks');
  assert.ok(words.includes('oak_planks'));
  assert.ok(words.includes('oak planks'));
  assert.ok(words.includes('橡木木板'));
  assert.deepEqual(blockSearchWords('acme_reactor_core'), ['acme_reactor_core', 'acme reactor core']);
});
