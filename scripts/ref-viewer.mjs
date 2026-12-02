/**
 * Render a schematic with the reference viewer (EndingCredits/litematic-viewer)
 * so we can compare its output with ours.
 *
 * It serves the cloned viewer over http, boots it in Electron, injects a
 * `.litematic` as a File and captures the canvas.
 *
 *   node scripts/ref-viewer.mjs "<path to .litematic>" [outPng]
 */
import { createServer } from 'node:http';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { extname, join, resolve, basename } from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { app, BrowserWindow } = require('electron');

const fileArg = process.argv[2];
if (!fileArg) throw new Error('usage: node scripts/ref-viewer.mjs <file.litematic> [out.png]');
const target = resolve(fileArg);
if (!existsSync(target)) throw new Error(`not found: ${target}`);
const out = resolve(process.argv[3] ?? join('verify-out', `ref-${basename(target, '.litematic')}.png`));

const ROOT = resolve('assess/litematic-viewer');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.json': 'application/json' };

const server = createServer((req, res) => {
  const url = decodeURIComponent((req.url || '/').split('?')[0]);
  const path = join(ROOT, url === '/' ? 'index.html' : url);
  if (!path.startsWith(ROOT)) {
    res.writeHead(403).end();
    return;
  }
  try {
    const body = readFileSync(path);
    res.writeHead(200, { 'content-type': MIME[extname(path)] ?? 'application/octet-stream' });
    res.end(body);
  } catch {
    res.writeHead(404).end('not found');
  }
});

await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;

app.commandLine.appendSwitch('disable-gpu-sandbox');
app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 1100,
    height: 800,
    show: false,
    webPreferences: { offscreen: false, contextIsolation: false, nodeIntegration: false },
  });
  await win.loadURL(`http://127.0.0.1:${port}/index.html`);

  // Wait until the viewer's textures are ready.
  const waitFor = async (expr, timeout = 30000) => {
    const start = Date.now();
    while (Date.now() - start < timeout) {
      const ok = await win.webContents.executeJavaScript(`(() => { try { return Boolean(${expr}); } catch { return false; } })()`);
      if (ok) return true;
      await new Promise((r) => setTimeout(r, 300));
    }
    return false;
  };

  const ready = await waitFor('window.deepslateResources');
  const bytes = readFileSync(target).toString('base64');
  const loaded = await win.webContents.executeJavaScript(`(() => {
    const bin = atob(${JSON.stringify(bytes)});
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) arr[i] = bin.charCodeAt(i);
    const file = new File([arr], ${JSON.stringify(basename(target))});
    try {
      loadAndProcessFile(file);
      return true;
    } catch (e) {
      return String(e && e.message || e);
    }
  })()`);

  // Pull the camera back so the whole build is in frame.
  await win.webContents
    .executeJavaScript(
      `(() => {
        if (typeof cameraPos !== "undefined") {
          cameraPos[0] *= 4; cameraPos[1] *= 4; cameraPos[2] *= 4;
        }
        return true;
      })()`
    )
    .catch(() => {});
  await new Promise((r) => setTimeout(r, 6000));
  const canvas = await win.webContents.executeJavaScript(`(() => {
    const c = document.querySelector('canvas');
    return c ? { w: c.width, h: c.height, style: c.getAttribute('style') } : null;
  })()`);

  const image = await win.webContents.capturePage();
  mkdirSync(resolve(out, '..'), { recursive: true });
  writeFileSync(out, image.toPNG());
  console.log(JSON.stringify({ ready, loaded, canvas, out, bytes: readFileSync(out).length }));

  server.close();
  app.quit();
});
