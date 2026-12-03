/**
 * Prompt + response handling for the optional "agent" integration.
 *
 * The app talks to any OpenAI-compatible chat endpoint (base URL + model + key,
 * all user supplied). Everything in this file is pure so it can be unit tested:
 * building the prompt, parsing the model's JSON, and merging its answer into a
 * projection's tag map.
 */
import { blockNameZh } from './block-names.js';

export const DEFAULT_AGENT = {
  baseUrl: 'https://api.openai.com/v1',
  model: 'gpt-4o-mini',
};

/** Normalise a user typed base URL; returns '' when it is not a usable http(s) URL. */
export function sanitiseBaseUrl(raw) {
  const text = String(raw ?? '').trim();
  if (!text) return '';
  let url;
  try {
    url = new URL(text);
  } catch {
    return '';
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return '';
  if (url.search || url.hash) return '';
  // Drop the /chat/completions suffix people paste from docs; keep any other path.
  let path = url.pathname.replace(/\/+$/, '');
  path = path.replace(/\/chat\/completions$/, '');
  return `${url.origin}${path}`;
}

/** Compact, model friendly view of the tag taxonomy (ids + labels only). */
export function taxonomyBrief(tagsConfig) {
  return (tagsConfig?.categories ?? []).map((category) => ({
    category: category.id,
    label: category.label ?? category.id,
    groups: (category.groups ?? []).map((group) => ({
      group: group.id,
      label: group.label ?? group.id,
      multiple: group.multiple !== false,
      tags: (group.tags ?? []).map((tag) => (tag.label ? `${tag.id}（${tag.label}）` : tag.id)),
    })),
  }));
}

/** Facts about one projection that the model gets to see. */
export function projectionFacts(projection, limit = 12) {
  const blocks = (projection?.topBlocks ?? []).slice(0, limit).map((block) => {
    const zh = blockNameZh(block.short);
    return {
      block: zh || block.short,
      id: block.short,
      count: block.count,
      share: typeof block.ratio === 'number' ? Number(block.ratio.toFixed(3)) : undefined,
    };
  });
  return {
    name: projection?.name ?? '',
    author: projection?.author ?? '',
    description: projection?.description ?? '',
    size: projection?.size ?? null,
    blocks: projection?.totalBlocks ?? 0,
    volume: projection?.totalVolume ?? 0,
    minecraftVersion: projection?.minecraftVersion ?? '',
    currentCategory: projection?.mainCategory ?? '',
    currentTags: projection?.tags ?? {},
    topBlocks: blocks,
  };
}

const SYSTEM_PROMPT = [
  '你是一个 Minecraft 投影档案整理助手。',
  '用户会给你一条投影的名称、作者、备注、尺寸、方块构成和现有标签。',
  '请从给定的分类与标签体系里挑选最合适的分类和标签，帮助整理档案。',
  '',
  '规则：',
  '1. 只能使用体系里出现的分类 id、分组 id 和标签 id，不要发明新 id。',
  '2. 每个分组按 multiple 决定可取几个：multiple=false 最多一个，true 可以多个；拿不准就不给。',
  '3. 尺寸、规格这类可以按尺寸数值与方块数判断，别照抄现有标签。',
  '4. 颜色分组按方块构成给出（最多 3 个），中文名与英文 id 都要参考。',
  '5. 备注和名称里的语义（用途、场景、风格）优先于方块构成。',
  '6. 只输出 JSON，不要解释，不要 Markdown。',
  '',
  '输出格式：',
  '{"category":"分类id","tags":{"分组id":["标签id"]},"reason":"一句话理由"}',
].join('\n');

/** Build the chat messages sent to the model. */
export function buildAgentMessages(projection, tagsConfig) {
  const payload = {
    taxonomy: taxonomyBrief(tagsConfig),
    projection: projectionFacts(projection),
  };
  return [
    { role: 'system', content: SYSTEM_PROMPT },
    { role: 'user', content: JSON.stringify(payload) },
  ];
}

/** Pull the first JSON object out of a model answer (handles ```json fences). */
export function extractJson(text) {
  const raw = String(text ?? '').trim();
  if (!raw) return null;
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(raw);
  const body = fenced ? fenced[1] : raw;
  try {
    const parsed = JSON.parse(body);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    /* fall through: try the outermost braces */
  }
  const start = body.indexOf('{');
  const end = body.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    const parsed = JSON.parse(body.slice(start, end + 1));
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

const idOf = (value) => (typeof value === 'string' ? value.trim() : '');

/**
 * Validate a raw model answer against the taxonomy.
 * Unknown ids are dropped and reported in `dropped`, so a hallucinating model
 * can never corrupt the tag config.
 */
export function parseSuggestion(raw, tagsConfig, projection) {
  const parsed = typeof raw === 'string' ? extractJson(raw) : raw;
  const dropped = [];
  if (!parsed) return { categoryId: null, tags: {}, reason: '', dropped: ['<unparseable>'] };

  const categories = tagsConfig?.categories ?? [];
  const wantedCategory = idOf(parsed.category);
  const category = categories.find((c) => c.id === wantedCategory) ?? null;
  if (wantedCategory && !category) dropped.push(`category:${wantedCategory}`);

  const out = {};
  const rawTags = parsed.tags && typeof parsed.tags === 'object' ? parsed.tags : {};
  for (const [rawGroupId, rawIds] of Object.entries(rawTags)) {
    const groupId = idOf(rawGroupId);
    const ids = (Array.isArray(rawIds) ? rawIds : [rawIds]).map(idOf).filter(Boolean);
    if (ids.length === 0) continue;
    const group = categories
      .flatMap((c) => (c.groups ?? []).map((g) => ({ ...g, categoryId: c.id })))
      .find((g) => g.id === groupId);
    if (!group) {
      dropped.push(`group:${groupId}`);
      continue;
    }
    const known = new Set((group.tags ?? []).map((t) => t.id));
    const kept = [];
    for (const id of ids) {
      if (!known.has(id)) {
        dropped.push(`${groupId}:${id}`);
        continue;
      }
      if (!kept.includes(id)) kept.push(id);
    }
    const limit = group.multiple === false ? 1 : groupId.endsWith(':color') ? 3 : kept.length;
    out[groupId] = kept.slice(0, limit);
  }

  // Never let the model resurrect a colour tag it was not asked for.
  const reason = typeof parsed.reason === 'string' ? parsed.reason.slice(0, 200) : '';
  return {
    categoryId: category?.id ?? null,
    tags: Object.fromEntries(Object.entries(out).filter(([, ids]) => ids.length > 0)),
    reason,
    dropped,
    source: projection?.mainCategory ?? null,
  };
}

/**
 * Merge a suggestion into an existing tag map.
 * `append` keeps what is already there, `replace` swaps the touched groups.
 */
export function mergeSuggestion(currentTags, suggestion, mode = 'append') {
  const next = { ...(currentTags ?? {}) };
  for (const [groupId, ids] of Object.entries(suggestion?.tags ?? {})) {
    if (!Array.isArray(ids) || ids.length === 0) continue;
    next[groupId] = mode === 'replace' ? [...ids] : [...new Set([...(next[groupId] ?? []), ...ids])];
  }
  return next;
}
