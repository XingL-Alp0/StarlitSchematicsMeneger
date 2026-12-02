/**
 * Feasibility harness for WebSchematics (Apache-2.0, archived).
 *
 * WebSchematics only reads Sponge v3 `.schem`, so this serves:
 *   /            -> the cloned repo (index.html + src/*)
 *   /assets/...  -> entries straight out of the user's client jar
 * and then drives `renderSchematic(file, parent, '/')` in Electron.
 *
 *   node scripts/webschematics-test.mjs <file.litematic> [out.png]
 */
import { createServer } from 'node:http';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { extname, join, resolve, basename } from 'node:path';
import { createRequire } from 'node:module';
import { gzipSync } from 'node:zlib';
import { decodeLitematic } from '../src/shared/litematic.js';
import { inflateIfNeeded } from '../src/shared/nbt-node.js';
import { toSpongeSchematic } from './schem-export.mjs';
import { ZipArchive } from '../electron/lib/zip.mjs';

const require = createRequire(import.meta.url);
const { app, BrowserWindow } = require('electron');

const fileArg = process.argv[2];
if (!fileArg) throw new Error('usage: node scripts/webschematics-test.mjs <file.litematic> [out.png]');
const target = resolve(fileArg);
const out = resolve(process.argv[3] ?? join('verify-out', 'webschematics.png'));
const ROOT = resolve('assess/webschematics');
const JAR = resolve('assess/26.3.jar');

const doc = decodeLitematic(inflateIfNeeded(readFileSync(target)));
const schem = toSpongeSchematic(doc, { flat: true });

const zip = await ZipArchive.open(JAR);
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.json': 'application/json' };

const server = createServer((req, res) => {
  const url = decodeURIComponent((req.url || '/').split('?')[0]);
  try {
    if (url.startsWith('/assets/')) {
      const entry = url.slice(1); // assets/minecraft/...
      if (!zip.has(entry)) {
        res.writeHead(404).end('no entry');
        return;
      }
      const body = zip.read(entry);
      res.writeHead(200, { 'content-type': MIME[extname(entry)] ?? 'application/octet-stream' });
      res.end(body);
      return;
    }
    if (url === '/schematic.schem') {
      res.writeHead(200, { 'content-type': 'application/octet-stream' });
      res.end(schem);
      return;
    }
    const path = join(ROOT, url === '/' ? 'test.html' : url);
    if (!path.startsWith(ROOT)) {
      res.writeHead(403).end();
      return;
    }
    const body = readFileSync(path);
    res.writeHead(200, { 'content-type': MIME[extname(path)] ?? 'application/octet-stream' });
    res.end(body);
  } catch {
    res.writeHead(404).end('not found');
  }
});

await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 1000,
    height: 720,
    show: false,
    webPreferences: { contextIsolation: false, nodeIntegration: false },
  });
  win.webContents.on('console-message', (_e, _level, message) => console.log('[page]', message));
  await win.loadURL(`http://127.0.0.1:${port}/`);
  await new Promise((r) => setTimeout(r, 8000));
  const state = await win.webContents.executeJavaScript(
    `(() => ({ canvases: document.querySelectorAll('canvas').length, err: window.__ERR__ ?? null }))()`,
  );
  const image = await win.webContents.capturePage();
  mkdirSync(resolve(out, '..'), { recursive: true });
  writeFileSync(out, image.toPNG());
  console.log(JSON.stringify({ out, state, schemBytes: schem.length, gz: gzipSync(Buffer.alloc(0)).length }));
  server.close();
  app.quit();
});
