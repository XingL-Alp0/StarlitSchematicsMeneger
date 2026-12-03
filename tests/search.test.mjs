import test from 'node:test';
import assert from 'node:assert/strict';

import { resolveColorToken, searchMatches, tokenizeQuery } from '../src/shared/search.js';

test('tokenizeQuery splits on spaces and full-width spaces', () => {
  assert.deepEqual(tokenizeQuery('  红   石头 '), ['红', '石头']);
  assert.deepEqual(tokenizeQuery('深色\u3000橡木'), ['深色', '橡木']);
  assert.deepEqual(tokenizeQuery(''), []);
  assert.deepEqual(tokenizeQuery(null), []);
});

test('resolveColorToken understands palette words and tones', () => {
  assert.deepEqual(resolveColorToken('红'), { ids: ['color_red'] });
  assert.deepEqual(resolveColorToken('red'), { ids: ['color_red'] });
  assert.deepEqual(resolveColorToken('深色'), { tones: ['dark'] });
  assert.deepEqual(resolveColorToken('light'), { tones: ['light'] });
  assert.deepEqual(resolveColorToken('颜色'), { any: true });
  assert.deepEqual(resolveColorToken('深蓝'), { ids: ['color_blue'] });
  assert.equal(resolveColorToken('橡木'), null);
  // 红石 is a block, not a colour word.
  assert.equal(resolveColorToken('红石'), null);
});

test('searchMatches treats several keywords as AND', () => {
  const haystack = '红石钟楼 stone redstone';
  assert.equal(searchMatches('红石 钟楼', haystack), true);
  assert.equal(searchMatches('红石 木头', haystack), false);
});

test('searchMatches resolves colour and tone words', () => {
  const haystack = '红石钟楼';
  assert.equal(searchMatches('深色', haystack, ['color_gray', 'color_red']), true);
  assert.equal(searchMatches('浅色', haystack, ['color_gray', 'color_red']), false);
  assert.equal(searchMatches('红', haystack, ['color_gray', 'color_red']), true);
  assert.equal(searchMatches('颜色', haystack, ['color_gray']), true);
  assert.equal(searchMatches('颜色', haystack, []), false);
  // Colour word plus a text keyword still has to satisfy both.
  assert.equal(searchMatches('深色 石', haystack, ['color_gray']), true);
  assert.equal(searchMatches('深色 木', haystack, ['color_gray']), false);
});

test('searchMatches ignores an empty query', () => {
  assert.equal(searchMatches('   ', 'anything'), true);
});
