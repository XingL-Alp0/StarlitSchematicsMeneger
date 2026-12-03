import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  buildAgentMessages,
  extractJson,
  mergeSuggestion,
  parseSuggestion,
  projectionFacts,
  sanitiseBaseUrl,
} from '../src/shared/agent.js';
import { DEFAULT_TAG_CONFIG } from '../src/shared/tags.js';

const config = DEFAULT_TAG_CONFIG;

const projection = {
  id: 'p1',
  name: '森林小屋 · 双层木屋',
  author: 'Starlit',
  description: '木质双层小屋',
  size: [19, 15, 15],
  totalBlocks: 1810,
  topBlocks: [
    { short: 'oak_planks', count: 900 },
    { short: 'spruce_stairs', count: 400 },
  ],
  mainCategory: 'building',
  tags: { 'building:color': ['color_brown'] },
};

test('sanitiseBaseUrl accepts OpenAI compatible bases and strips chat suffix', () => {
  assert.equal(sanitiseBaseUrl('https://api.openai.com/v1/'), 'https://api.openai.com/v1');
  assert.equal(sanitiseBaseUrl('https://x.example.com/v1/chat/completions'), 'https://x.example.com/v1');
  assert.equal(sanitiseBaseUrl('  http://127.0.0.1:8080/v1  '), 'http://127.0.0.1:8080/v1');
  assert.equal(sanitiseBaseUrl('ftp://nope'), '');
  assert.equal(sanitiseBaseUrl('not a url'), '');
  assert.equal(sanitiseBaseUrl(''), '');
});

test('extractJson copes with code fences, prose and garbage', () => {
  assert.deepEqual(extractJson('```json\n{"a":1}\n```'), { a: 1 });
  assert.deepEqual(extractJson('结果如下：{"a":2} 完'), { a: 2 });
  assert.equal(extractJson('no json'), null);
});

test('projectionFacts summarises the projection with Chinese block names', () => {
  const facts = projectionFacts(projection, 2);
  assert.equal(facts.name, '森林小屋 · 双层木屋');
  assert.deepEqual(facts.size, [19, 15, 15]);
  assert.equal(facts.blocks, 1810);
  assert.equal(facts.topBlocks[0].block, '橡木木板');
  assert.deepEqual(facts.currentTags, { 'building:color': ['color_brown'] });
});

test('buildAgentMessages embeds the taxonomy and asks for JSON', () => {
  const messages = buildAgentMessages(projection, config);
  assert.equal(messages.length, 2);
  assert.match(messages[0].content, /只输出 JSON/);
  assert.match(messages[1].content, /building:design/);
  assert.match(messages[1].content, /森林小屋/);
});

test('parseSuggestion drops unknown ids and caps the colour group at three', () => {
  const parsed = parseSuggestion(
    {
      category: 'building',
      tags: {
        'building:color': ['color_brown', 'color_gray', 'color_black', 'color_white'],
        'building:design': ['nope', 'wall_wood'],
        'building:placement': ['interior', 'exterior'],
      },
      reason: '木质结构',
    },
    config,
    projection,
  );
  assert.equal(parsed.categoryId, 'building');
  assert.equal(parsed.tags['building:color'].length, 3);
  assert.deepEqual(parsed.tags['building:design'], ['wall_wood']);
  assert.deepEqual(parsed.tags['building:placement'], ['interior', 'exterior']);
  assert.ok(parsed.dropped.includes('building:design:nope'));
  assert.equal(parsed.reason, '木质结构');
});

test('parseSuggestion reports an invalid category instead of keeping it', () => {
  const parsed = parseSuggestion({ category: 'nope' }, config, projection);
  assert.equal(parsed.categoryId, null);
  assert.ok(parsed.dropped.includes('category:nope'));
});

test('parseSuggestion handles unparseable output', () => {
  const parsed = parseSuggestion('sorry, no idea', config, projection);
  assert.deepEqual(parsed.tags, {});
  assert.ok(parsed.dropped.includes('<unparseable>'));
});

test('mergeSuggestion appends without duplicating existing tags', () => {
  const merged = mergeSuggestion(
    { 'building:color': ['color_brown'] },
    { tags: { 'building:color': ['color_brown', 'color_gray'], 'building:placement': ['interior'] } },
    'append',
  );
  assert.deepEqual(merged['building:color'], ['color_brown', 'color_gray']);
  assert.deepEqual(merged['building:placement'], ['interior']);
});

test('mergeSuggestion replaces the groups it touches', () => {
  const merged = mergeSuggestion(
    { 'building:color': ['color_brown'], 'building:placement': ['interior'] },
    { tags: { 'building:color': ['color_gray'] } },
    'replace',
  );
  assert.deepEqual(merged['building:color'], ['color_gray']);
  assert.deepEqual(merged['building:placement'], ['interior']);
});

