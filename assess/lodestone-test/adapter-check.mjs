/**
 * Compare the app's Lodestone resource wiring against lodestone's own loader.
 *
 *   npx electron assess/lodestone-test/adapter-check.mjs [file.litematic]
 *
 * Renders the same .litematic four ways and reports pixel coverage:
 *   raw    = atlas passed through at 2048x1248 (the pre-fix adapter, throws)
 *   padded = atlas padded to a power-of-two square (lodestone's own loader,
 *            and what src/renderer/src/viewer/lodestoneViewer.ts now does)
 * for both three 0.187 (what the app bundles) and three 0.164 (lodestone's peer).
 */
import { createServer } from 'node:http';
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { app, BrowserWindow } = require('electron');

const ROOT = resolve('assess/lodestone-test');
const NM = join(ROOT, 'node_modules');
const REPO = resolve('.');
const APP_PACK = join(REPO, 'src/renderer/public/lodestone/default-pack');
const THREE_187 = join(REPO, 'node_modules/three');
const target = resolve(process.argv[2] ?? join(REPO, 'samples/红石钟楼___可堆叠时钟.litematic'));
const OUT = join(REPO, 'verify-out');

if (!existsSync(target)) throw new Error(`missing litematic: ${target}`);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.json': 'application/json',
  '.png': 'image/png',
  '.txt': 'text/plain; charset=utf-8',
};

const mounts = [
  ['/vendor/lodestone/', join(NM, '@mattzh72/lodestone')],
  ['/vendor/three164/', join(NM, 'three')],
  ['/vendor/three187/', THREE_187],
  ['/vendor/gl-matrix/', join(NM, 'gl-matrix')],
  ['/vendor/pako/', join(NM, 'pako')],
  ['/assets/', APP_PACK],
];

const server = createServer((req, res) => {
  const url = decodeURIComponent((req.url || '/').split('?')[0]);
  const send = (file) => {
    const body = readFileSync(file);
    res.writeHead(200, {
      'content-type': MIME[extname(file)] ?? 'application/octet-stream',
      'cache-control': 'no-store',
    });
    res.end(body);
  };
  try {
    if (url === '/' || url === '/adapter.html') return send(join(ROOT, 'adapter.html'));
    if (url === '/schematic.litematic') return send(target);
    for (const [prefix, base] of mounts) {
      if (url.startsWith(prefix)) return send(join(base, url.slice(prefix.length)));
    }
    console.log('[404]', url);
    res.writeHead(404).end('not found');
  } catch (err) {
    console.log('[404]', url, String(err));
    res.writeHead(404).end('not found');
  }
});

await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;

const cases = [
  { three: '187', mode: 'raw' },
  { three: '187', mode: 'padded' },
  { three: '164', mode: 'padded' },
  { three: '164', mode: 'raw' },
];

app.whenReady().then(async () => {
  mkdirSync(OUT, { recursive: true });
  const win = new BrowserWindow({
    width: 900,
    height: 620,
    show: false,
    webPreferences: { contextIsolation: false, nodeIntegration: false },
  });
  win.webContents.on('console-message', (event) => {
    const level = event?.level ?? 'log';
    if (level === 'error' || level === 'warning' || level === 'warn') {
      console.log('[page:' + level + ']', event?.message ?? event);
    }
  });

  const results = [];
  for (const c of cases) {
    const label = `${c.mode}-three${c.three}`;
    await win.loadURL(`http://127.0.0.1:${port}/adapter.html?mode=${c.mode}&three=${c.three}`);
    const state = await win.webContents.executeJavaScript(
      `(async () => { for (let i = 0; i < 120 && !window.__DONE__; i += 1) await new Promise(r => setTimeout(r, 250)); return window.__DONE__ ?? { ok: false, stage: 'timeout' }; })()`,
    );
    await new Promise((r) => setTimeout(r, 800));
    const image = await win.webContents.capturePage();
    writeFileSync(join(OUT, `lodestone-${label}.png`), image.toPNG());
    results.push({ label, ...state });
    console.log('[case]', label, JSON.stringify(state));
  }

  console.log('RESULT ' + JSON.stringify({ target, results }, null, 2));
  server.close();
  app.quit();
});
