/**
 * Procedural "isometric cube stack" thumbnail used when a real 3D capture is
 * not available yet. Deterministic per projection so cards stay stable.
 */

const toHex = (n: number) => `#${(n >>> 0).toString(16).padStart(6, '0')}`;

function shade(hex: string, amount: number): string {
  const n = parseInt(hex.slice(1), 16);
  const r = Math.max(0, Math.min(255, ((n >> 16) & 0xff) + amount));
  const g = Math.max(0, Math.min(255, ((n >> 8) & 0xff) + amount));
  const b = Math.max(0, Math.min(255, (n & 0xff) + amount));
  return `#${((r << 16) | (g << 8) | b).toString(16).padStart(6, '0')}`;
}

function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

const FALLBACK_PALETTE = [
  0x8a7f72, 0x6d7d8c, 0x5f8a6b, 0x9c8663, 0x7a6a8c, 0x8c7a5f, 0x5f7a8c, 0x7d7d7d,
];

export interface ThumbInput {
  id: string;
  topBlocks?: Array<{ short: string; count: number; ratio: number }>;
  colors?: Record<string, number>;
}

/**
 * Draw a small isometric "voxel hill" in SVG. `seed` keeps it stable.
 */
export function isometricSvg({ id, topBlocks }: ThumbInput, width = 320, height = 200): string {
  const seed = hashString(id);
  const rand = mulberry(seed);
  const palette = (topBlocks ?? [])
    .slice(0, 6)
    .map((b) => (b.short ? b.short : ''))
    .filter(Boolean);
  const baseColors = palette.length > 0 ? palette.map((_, i) => toHex(FALLBACK_PALETTE[i % FALLBACK_PALETTE.length])) : FALLBACK_PALETTE.map(toHex);

  const cols = 9;
  const rows = 7;
  const size = 17;
  const cx = width / 2;
  const cy = height * 0.46;
  const heights: number[] = [];
  for (let i = 0; i < cols * rows; i += 1) {
    const d = Math.hypot((i % cols) - cols / 2, Math.floor(i / cols) - rows / 2);
    const base = Math.max(0, 3.4 - d * 0.62);
    heights.push(Math.max(0, Math.round(base + rand() * 2.1 - 1)));
  }

  const tiles: Array<{ x: number; y: number; h: number; color: string; shadeTop: number; depth: number }> = [];
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const h = heights[r * cols + c];
      if (h <= 0) continue;
      const isoX = cx + (c - r) * size * 0.866;
      const isoY = cy + (c + r) * size * 0.5;
      tiles.push({
        x: isoX,
        y: isoY,
        h,
        color: baseColors[Math.floor(rand() * baseColors.length)],
        shadeTop: 18 + Math.floor(rand() * 18),
        depth: c + r,
      });
    }
  }
  // Painter's algorithm: far cells (small c+r) first, so nearer cells overlap them.
  tiles.sort((a, b) => a.depth - b.depth || a.x - b.x);

  const parts: string[] = [];
  parts.push(`<defs><linearGradient id="bg-${seed}" x1="0" y1="0" x2="0.6" y2="1">
    <stop offset="0%" stop-color="#17263c"/><stop offset="100%" stop-color="#0a1220"/></linearGradient></defs>`);
  parts.push(`<rect width="${width}" height="${height}" fill="url(#bg-${seed})"/>`);
  parts.push(`<circle cx="${cx}" cy="${cy + 8}" r="${width * 0.42}" fill="#4fe6c8" opacity="0.05"/>`);

  const halfW = size * 0.866;
  const halfH = size * 0.5;

  for (const t of tiles) {
    const topColor = shade(t.color, t.shadeTop);
    const leftColor = shade(t.color, -26);
    const rightColor = shade(t.color, -52);
    const bottomColor = shade(t.color, -78);
    // Isometric diamond whose TOP vertex is the tile's anchor point.
    const n = { x: t.x, y: t.y - halfH };
    const e = { x: t.x + halfW, y: t.y };
    const s = { x: t.x, y: t.y + halfH };
    const w = { x: t.x - halfW, y: t.y };
    const body = t.h * size * 0.62;

    const top = `M ${n.x} ${n.y} L ${e.x} ${e.y} L ${s.x} ${s.y} L ${w.x} ${w.y} Z`;
    const left = `M ${w.x} ${w.y} L ${s.x} ${s.y} L ${s.x} ${s.y + body} L ${w.x} ${w.y + body} Z`;
    const right = `M ${s.x} ${s.y} L ${e.x} ${e.y} L ${e.x} ${e.y + body} L ${s.x} ${s.y + body} Z`;

    parts.push(`<path d="${left}" fill="${leftColor}"/>`);
    parts.push(`<path d="${right}" fill="${rightColor}"/>`);
    parts.push(`<path d="${top}" fill="${topColor}"/>`);
    // tiny top highlight to suggest a lit tile
    parts.push(
      `<path d="M ${n.x} ${n.y} L ${e.x} ${e.y} L ${t.x} ${t.y} L ${w.x} ${w.y} Z" fill="#ffffff" opacity="0.07"/>`,
    );
    parts.push(`<path d="M ${s.x} ${s.y + body} L ${e.x} ${e.y + body} L ${t.x} ${t.y + body} L ${w.x} ${w.y + body} Z" fill="${bottomColor}" opacity="0.55"/>`);
  }

  // soft vignette + scanlines
  parts.push(
    `<rect width="${width}" height="${height}" fill="url(#bg-${seed})" opacity="0.18" style="mix-blend-mode:multiply"/>`,
  );
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" preserveAspectRatio="xMidYMid slice">${parts.join('')}</svg>`;
}

/** Small deterministic PRNG. */
function mulberry(a: number) {
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function isometricDataUrl(input: ThumbInput, width = 320, height = 200): string {
  const svg = isometricSvg(input, width, height);
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}
