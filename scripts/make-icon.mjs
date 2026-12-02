/**
 * Generate build/icon.png (1024px) and build/icon.ico (multi-size) from an inline SVG.
 * Usage: node scripts/make-icon.mjs
 */
import { Resvg } from '@resvg/resvg-js';
import pngToIco from 'png-to-ico';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'build');
mkdirSync(outDir, { recursive: true });

const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#101B2B"/>
      <stop offset="55%" stop-color="#16253C"/>
      <stop offset="100%" stop-color="#0A1220"/>
    </linearGradient>
    <linearGradient id="top" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#5FF2D0"/>
      <stop offset="100%" stop-color="#22A6B8"/>
    </linearGradient>
    <linearGradient id="left" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#2E7F92"/>
      <stop offset="100%" stop-color="#1B4F63"/>
    </linearGradient>
    <linearGradient id="right" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#1F6178"/>
      <stop offset="100%" stop-color="#123A4C"/>
    </linearGradient>
    <radialGradient id="glow" cx="0.5" cy="0.42" r="0.62">
      <stop offset="0%" stop-color="#4FE6C8" stop-opacity="0.35"/>
      <stop offset="100%" stop-color="#4FE6C8" stop-opacity="0"/>
    </radialGradient>
  </defs>

  <rect x="48" y="48" width="928" height="928" rx="200" fill="url(#bg)"/>
  <rect x="48" y="48" width="928" height="928" rx="200" fill="url(#glow)"/>
  <rect x="64" y="64" width="896" height="896" rx="184" fill="none" stroke="#2A4A63" stroke-width="6"/>

  <!-- isometric cube -->
  <g>
    <polygon points="512,214 800,380 512,546 224,380" fill="url(#top)"/>
    <polygon points="224,380 512,546 512,830 224,664" fill="url(#left)"/>
    <polygon points="800,380 512,546 512,830 800,664" fill="url(#right)"/>

    <!-- grid lines on top -->
    <g stroke="#0B2230" stroke-opacity="0.45" stroke-width="5">
      <line x1="368" y1="288" x2="656" y2="454"/>
      <line x1="440" y1="246" x2="728" y2="412"/>
      <line x1="296" y1="330" x2="584" y2="496"/>
      <line x1="368" y1="472" x2="656" y2="306"/>
      <line x1="296" y1="430" x2="584" y2="264"/>
      <line x1="440" y1="514" x2="728" y2="348"/>
    </g>
    <g stroke="#0B2230" stroke-opacity="0.32" stroke-width="5">
      <line x1="320" y1="470" x2="320" y2="754"/>
      <line x1="416" y1="526" x2="416" y2="810"/>
      <line x1="608" y1="526" x2="608" y2="810"/>
      <line x1="704" y1="470" x2="704" y2="754"/>
      <line x1="224" y1="568" x2="512" y2="734"/>
      <line x1="224" y1="666" x2="512" y2="832"/>
      <line x1="512" y1="734" x2="800" y2="568"/>
      <line x1="512" y1="832" x2="800" y2="666"/>
    </g>
  </g>

  <!-- selection / projection brackets -->
  <g stroke="#FFC86B" stroke-width="18" stroke-linecap="round" fill="none">
    <path d="M 300 196 L 236 196 L 236 260"/>
    <path d="M 724 196 L 788 196 L 788 260"/>
    <path d="M 236 844 L 236 908 L 300 908"/>
    <path d="M 788 844 L 788 908 L 724 908"/>
  </g>
</svg>`;

const png = new Resvg(svg, { fitTo: { mode: 'width', value: 1024 } }).render().asPng();
writeFileSync(join(outDir, 'icon.png'), png);

const sizes = [16, 24, 32, 48, 64, 128, 256];
const buffers = sizes.map(
  (size) => new Resvg(svg, { fitTo: { mode: 'width', value: size } }).render().asPng(),
);
const ico = await pngToIco(buffers);
writeFileSync(join(outDir, 'icon.ico'), ico);
console.log(`icon.png ${png.length}B, icon.ico ${ico.length}B`);
