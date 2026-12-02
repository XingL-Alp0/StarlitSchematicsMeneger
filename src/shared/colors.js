/**
 * Colour helpers for the renderer.
 *
 * The app ships **no Minecraft colour table**. Colours come from the active
 * user-imported texture pack (`blockColors`, derived from the user's jar); if no
 * pack is active we fall back to a neutral, readable placeholder palette.
 */
import { shortName } from './blocks.js';

let packColors = {};
let neutral = null;

/** Register the colour map produced by the active texture pack. */
export function registerPackColors(map) {
  packColors = map && typeof map === 'object' ? map : {};
}

export function hasPackColors() {
  return Object.keys(packColors).length > 0;
}

/** FNV-1a hash -> muted colour, used only for blocks the pack does not know. */
export function hashColor(name) {
  let h = 0x811c9dc5;
  for (let i = 0; i < name.length; i += 1) {
    h ^= name.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  const hue = ((h >>> 0) % 360) / 360;
  const sat = 0.18 + (((h >>> 9) & 0xff) / 255) * 0.12;
  const light = 0.46 + (((h >>> 17) & 0xff) / 255) * 0.14;
  return hslToHex(hue, sat, light);
}

export function hslToHex(h, s, l) {
  const a = s * Math.min(l, 1 - l);
  const f = (n) => {
    const k = (n + h * 12) % 12;
    const c = l - a * Math.max(-1, Math.min(k - 3, Math.min(9 - k, 1)));
    return Math.round(255 * c);
  };
  return (f(0) << 16) | (f(8) << 8) | f(4);
}

export const hexToCss = (hex) => `#${(hex >>> 0).toString(16).padStart(6, '0')}`;

export function rgbToHex(r, g, b) {
  return ((r & 0xff) << 16) | ((g & 0xff) << 8) | (b & 0xff);
}

export const cssToHex = (css) => {
  const s = String(css).trim().replace(/^#/, '');
  if (/^[0-9a-f]{3}$/i.test(s)) return parseInt(s.split('').map((c) => c + c).join(''), 16);
  if (/^[0-9a-f]{6}$/i.test(s)) return parseInt(s, 16);
  return 0x808080;
};

/**
 * Colour for a block, as `0xRRGGBB`.
 * Prefers the user's pack, then a deterministic muted placeholder.
 */
export function resolveColor(name) {
  const n = shortName(name);
  const packed = packColors[n];
  if (Array.isArray(packed) && packed.length >= 3) {
    return rgbToHex(packed[0], packed[1], packed[2]);
  }
  if (typeof packed === 'number') return packed;
  if (!neutral) neutral = new Map();
  let cached = neutral.get(n);
  if (cached === undefined) {
    cached = hashColor(n);
    neutral.set(n, cached);
  }
  return cached;
}

export function colorCss(name) {
  return hexToCss(resolveColor(name));
}

function parseHex(hex) {
  const s = String(hex ?? '').replace('#', '');
  const n = parseInt(s.length === 3 ? s.replace(/(.)/g, '$1$1') : s, 16);
  return [(n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
}

/** Euclidean RGB distance between two `#rrggbb` colours (0..441). */
export function hexDistance(a, b) {
  const [r1, g1, b1] = parseHex(a);
  const [r2, g2, b2] = parseHex(b);
  return Math.sqrt((r1 - r2) ** 2 + (g1 - g2) ** 2 + (b1 - b2) ** 2);
}

/**
 * Pick the palette entry whose colour is closest to `hex`.
 * @param {Array<{ id: string, color?: string }>} entries
 * @returns {T | null}
 */
export function nearestByColor(entries, hex) {
  let best = null;
  let bestDistance = Infinity;
  for (const entry of entries ?? []) {
    if (!entry?.color) continue;
    const distance = hexDistance(entry.color, hex);
    if (distance < bestDistance) {
      best = entry;
      bestDistance = distance;
    }
  }
  return best;
}
