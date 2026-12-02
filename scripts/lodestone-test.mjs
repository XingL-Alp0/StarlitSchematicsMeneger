/**
 * Render a `.litematic` with Lodestone (@mattzh72/lodestone, MIT) for comparison.
 *
 * Lodestone ships its own default resource pack, so no client jar is needed.
 *
 *   node scripts/lodestone-test.mjs <file.litematic> [out.png]
 */
import { createServer } from 'node:http';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { extname, join, resolve, basename } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { app, BrowserWindow } = require('electron');

const fileArg = process.argv[2];
if (!fileArg) throw new Error('usage: node scripts/lodestone-test.mjs <file.litematic> [out.png]');
const target = resolve(fileArg);
const out = resolve(process.argv[3] ?? join('verify-out', 'lodestone.png'));
const ROOT = resolve('assess/lodestone-test');
const NM = join(ROOT, 'node_modules');

const MIME = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.json': 'application/json',
  '.png': 'image/png',
  '.txt': 'text/plain',
};

const server = createServer((req, res) => {
  const url = decodeURIComponent((req.url || '/').split('?')[0]);
  const send = (file) => {
    const body = readFileSync(file);
    res.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream' });
    res.end(body);
  };
  try {
    if (url === '/' ) return send(join(ROOT, 'page.html'));
    if (url === '/schematic.litematic') return send(target);
    if (url.startsWith('/vendor/lodestone/')) return send(join(NM, '@mattzh72/lodestone', url.slice('/vendor/lodestone/'.length)));
    if (url.startsWith('/vendor/three/')) return send(join(NM, 'three', url.slice('/vendor/three/'.length)));
    if (url.startsWith('/vendor/gl-matrix/')) return send(join(NM, 'gl-matrix', url.slice('/vendor/gl-matrix/'.length)));
    if (url.startsWith('/assets/')) return send(join(NM, '@mattzh72/lodestone/assets', url.slice('/assets/'.length)));
    // generic vendor route: /vendor/<package>/<path>
    if (url.startsWith('/vendor/')) {
      const rest = url.slice('/vendor/'.length);
      const slash = rest.indexOf("/");
      const pkg = rest.slice(0, slash);
      const rel = rest.slice(slash + 1);
      const parts = rest.split('/');
      const base = pkg.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
      const inner = parts.slice(pkg.startsWith('@') ? 2 : 1).join('/');
      return send(join(NM, base, inner));
    }
    console.log('[404]', url);
    res.writeHead(404).end('not found');
  } catch {
    console.log('[404]', url);
    res.writeHead(404).end('not found');
  }
});

await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 900,
    height: 700,
    show: false,
    webPreferences: { contextIsolation: false, nodeIntegration: false },
  });
  win.webContents.on('console-message', (event) => {
    console.log('[page]', event?.message ?? event);
  });
  await win.loadURL(`http://127.0.0.1:${port}/`);
  const state = await win.webContents.executeJavaScript(
    `(async () => { for (let i = 0; i < 60 && !window.__DONE__; i += 1) await new Promise(r => setTimeout(r, 250)); return window.__DONE__ ?? { pending: true }; })()`,
  );
  await new Promise((r) => setTimeout(r, 1500));
  const image = await win.webContents.capturePage();
  mkdirSync(resolve(out, '..'), { recursive: true });
  writeFileSync(out, image.toPNG());
  console.log(JSON.stringify({ out, state, bytes: readFileSync(out).length }));
  server.close();
  app.quit();
});
