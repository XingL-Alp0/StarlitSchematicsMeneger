/**
 * Query parsing for the library search box.
 *
 * Rules:
 *  - the query is split on whitespace (ASCII and full-width `　`),
 *  - every token must match (AND), so `红 石头` = red builds made of stone,
 *  - a token can be a colour word: 红 / 深色 / 浅色 / dark / light / 颜色,
 *    which matches the projection's colour tags instead of its text.
 *
 * Kept free of React/DOM so it can be unit-tested with node:test.
 */
import { COLOR_FAMILIES } from './tags.js';

/** id -> tone ('dark' | 'mid' | 'light'), used by 深色 / 浅色. */
const TONE_BY_ID = new Map(COLOR_FAMILIES.map((family) => [family.id, family.tone ?? 'mid']));

/** Words that mean "has any colour tag at all". */
const ANY_COLOR_WORDS = new Set(['颜色', '色', '彩色', 'color', 'colour', 'colored', 'colourful']);

/** Words that mean "has a dark / light colour tag". */
const TONE_WORDS = new Map([
  ['深色', 'dark'],
  ['暗色', 'dark'],
  ['深', 'dark'],
  ['暗', 'dark'],
  ['dark', 'dark'],
  ['deep', 'dark'],
  ['浅色', 'light'],
  ['亮色', 'light'],
  ['浅', 'light'],
  ['亮', 'light'],
  ['light', 'light'],
  ['pale', 'light'],
]);

/** label or English id -> `color_*` id. */
const ALIAS_BY_WORD = new Map();
for (const family of COLOR_FAMILIES) {
  ALIAS_BY_WORD.set(family.label, family.id);
  ALIAS_BY_WORD.set(family.id.slice('color_'.length), family.id);
}
// A few everyday synonyms that are not palette labels.
for (const [word, id] of [
  ['灰色', 'color_gray'],
  ['grey', 'color_gray'],
  ['青色', 'color_cyan'],
  ['teal', 'color_cyan'],
  ['红色', 'color_red'],
  ['橙色', 'color_orange'],
  ['黄色', 'color_yellow'],
  ['绿色', 'color_green'],
  ['蓝色', 'color_blue'],
  ['紫色', 'color_purple'],
  ['粉色', 'color_pink'],
  ['棕色', 'color_brown'],
  ['褐色', 'color_brown'],
  ['白色', 'color_white'],
  ['黑色', 'color_black'],
]) {
  ALIAS_BY_WORD.set(word, id);
}

/** Split a raw query into lower-cased tokens; full-width space counts. */
export function tokenizeQuery(query) {
  if (!query) return [];
  return query
    .split(/[\s\u3000]+/)
    .map((token) => token.trim().toLowerCase())
    .filter(Boolean);
}

/**
 * Classify one token as a colour expression.
 * `{ any: true }` | `{ ids: [...] }` | `{ tones: [...] }` — or null.
 */
export function resolveColorToken(token) {
  if (!token) return null;
  if (ANY_COLOR_WORDS.has(token)) return { any: true };

  const tone = TONE_WORDS.get(token);
  if (tone) return { tones: [tone] };

  const direct = ALIAS_BY_WORD.get(token);
  if (direct) return { ids: [direct] };

  // 深蓝 / 浅蓝 / darkred: keep the colour, ignore the tone prefix when the
  // palette only has one shade of it.
  const prefixed = /^(深|浅|暗|亮|dark|light|pale)(.+)$/.exec(token);
  if (prefixed) {
    const inner = ALIAS_BY_WORD.get(prefixed[2]);
    if (inner) return { ids: [inner] };
  }
  return null;
}

function colorTokenMatches(spec, colorIds) {
  if (!spec) return false;
  const own = colorIds ?? [];
  if (spec.any) return own.length > 0;
  if (spec.ids) return spec.ids.some((id) => own.includes(id));
  if (spec.tones) {
    const tones = new Set(spec.tones);
    return own.some((id) => tones.has(TONE_BY_ID.get(id) ?? 'mid'));
  }
  return false;
}

/**
 * Does a projection match the query? `haystack` is the lower-cased text blob,
 * `colorIds` the projection's `color_*` tag ids.
 */
export function searchMatches(query, haystack, colorIds = []) {
  const tokens = tokenizeQuery(query);
  if (tokens.length === 0) return true;
  const text = haystack ?? '';
  return tokens.every((token) => {
    const spec = resolveColorToken(token);
    if (spec) return colorTokenMatches(spec, colorIds) || text.includes(token);
    return text.includes(token);
  });
}
