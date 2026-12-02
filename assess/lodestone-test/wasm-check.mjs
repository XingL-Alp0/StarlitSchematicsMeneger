/**
 * Focused diagnostic for the WASM engine (schematic-renderer).
 *
 *   node assess/lodestone-test/wasm-check.mjs --jar assess/26.3.jar
 *   node assess/lodestone-test/wasm-check.mjs --jar assess/26.3.jar --exe release/win-unpacked/Starlit鎶曞奖绠＄悊鍣?exe
 *
 * Builds a texture pack from the given client jar, imports one sample, switches
 * the viewer to the WASM engine and reports:
 *   - the adapter's debug state (initialized / loaded / rendered ...)
 *   - canvas pixel coverage and a screenshot
 *   - whether a manual invalidate()/focusOnSchematics() makes the model appear
 */
import { spawn } from 'node:child_process';
import { mkdirSync, readdirSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const electronPath = require('electron');

const root = resolve(import.meta.dirname, '../..');
const arg = (name) => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? resolve(process.argv[i + 1]) : null;
};
const packagedExe = arg('--exe');
const textureJar = arg('--jar');
const samplesDir = join(root, 'samples');
const sample =
  arg('--sample') ??
  join(samplesDir, readdirSync(samplesDir).find((file) => file.endsWith('.litematic')) ?? '');

if (!existsSync(sample)) throw new Error(`missing sample: ${sample}`);
if (textureJar && !existsSync(textureJar)) throw new Error(`missing jar: ${textureJar}`);

const outDir = join(root, 'verify-out/wasm-check');
const userData = join(outDir, 'userdata');
const port = 9800 + Math.floor(Math.random() * 150);
rmSync(userData, { recursive: true, force: true });
mkdirSync(userData, { recursive: true });

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

class Cdp {
  constructor(url) {
    this.url = url;
    this.id = 0;
    this.pending = new Map();
    this.ws = null;
    this.console = [];
  }
  async connect() {
    this.ws = new WebSocket(this.url);
    await new Promise((res, rej) => {
      this.ws.addEventListener('open', res, { once: true });
      this.ws.addEventListener('error', rej, { once: true });
    });
    this.ws.addEventListener('message', (event) => {
      const msg = JSON.parse(event.data);
      if (msg.method === 'Runtime.consoleAPICalled') {
        const text = msg.params.args.map((a) => a.value ?? a.description ?? '').join(' ');
        if (!text.includes('Electron Security Warning')) {
          this.console.push(`${msg.params.type}: ${text}`.slice(0, 400));
        }
      }
      if (msg.method === 'Runtime.exceptionThrown') {
        const d = msg.params.exceptionDetails;
        const text = d.exception?.description ?? d.text ?? 'exception';
        this.console.push(`EXCEPTION: ${String(text).slice(0, 600)}`);
      }
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve: res, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else res(msg.result);
      }
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((res, rej) => this.pending.set(id, { resolve: res, reject: rej }));
  }
  async eval(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
      userGesture: true,
    });
    if (res.exceptionDetails) throw new Error(res.exceptionDetails.exception?.description ?? res.exceptionDetails.text);
    return res.result?.value;
  }
  async shot(file) {
    const res = await this.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    const buf = Buffer.from(res.data, 'base64');
    writeFileSync(file, buf);
    return buf.length;
  }
}

async function findPage() {
  for (let i = 0; i < 80; i += 1) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`);
      const list = await res.json();
      const page = list.find((t) => t.type === 'page' && (t.url.includes('index.html') || t.url.includes('localhost:5173') || t.url.startsWith('file://')));
      if (page?.webSocketDebuggerUrl) return page;
    } catch {
      /* not up yet */
    }
    await wait(300);
  }
  throw new Error('CDP page not ready');
}

async function waitFor(cdp, expression, timeout = 30000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const ok = await cdp.eval(expression).catch(() => false);
    if (ok) return true;
    await wait(250);
  }
  return false;
}

const probe = `(() => {
  const canvas = [...document.querySelectorAll('.viewer canvas')].find((c) => c.offsetParent !== null);
  if (!canvas) return { canvas: false };
  const w = 240, h = 160;
  const out = document.createElement('canvas');
  out.width = w; out.height = h;
  const ctx = out.getContext('2d');
  ctx.drawImage(canvas, 0, 0, w, h);
  const data = ctx.getImageData(0, 0, w, h).data;
  let lit = 0;
  const buckets = new Set();
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i], g = data[i + 1], b = data[i + 2];
    if (r + g + b > 40) { lit += 1; buckets.add((r >> 4) + ',' + (g >> 4) + ',' + (b >> 4)); }
  }
  return {
    canvas: true,
    size: canvas.width + 'x' + canvas.height,
    pct: +((lit / (w * h)) * 100).toFixed(2),
    buckets: buckets.size,
    libDebug: (() => { try { return JSON.parse(JSON.stringify(window.__LIB_ENGINE__ ?? null)); } catch { return null; } })(),
    overlay: document.querySelector('.viewer__loading')?.innerText?.trim() ?? null,
  };
})()`;

const env = {
  ...process.env,
  NODE_ENV: 'production',
  STARLIT_VERIFY: '1',
  STARLIT_USER_DATA: userData,
  STARLIT_CDP_PORT: String(port),
};
delete env.ELECTRON_RUN_AS_NODE;

const child = packagedExe
  ? spawn(packagedExe, [], { cwd: dirname(packagedExe), stdio: ['ignore', 'pipe', 'pipe'], env })
  : spawn(electronPath, [root], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'], env });
let childLog = '';
child.stdout.on('data', (d) => (childLog += d.toString()));
child.stderr.on('data', (d) => (childLog += d.toString()));

const report = { sample, jar: textureJar, steps: [] };
let cdp;
try {
  const page = await findPage();
  cdp = new Cdp(page.webSocketDebuggerUrl);
  await cdp.connect();
  await cdp.send('Runtime.enable');
  await cdp.send('Page.enable');

  await waitFor(cdp, 'Boolean(window.starlit && window.__STARLIT__)');
  await cdp.eval('window.starlit.config.update({ firstRunDone: true, copyImports: true })');

  if (textureJar) {
    report.pack = await cdp.eval(`(async () => {
      const started = performance.now();
      const payload = await window.starlit.packs.import(${JSON.stringify(textureJar)});
      await __STARLIT__.useApp.getState().loadPack();
      return {
        name: payload?.meta?.name ?? null,
        blocks: payload?.meta?.stats?.blocks ?? null,
        textures: payload?.meta?.stats?.textures ?? null,
        ms: Math.round(performance.now() - started),
      };
    })()`);
    console.log('[pack]', JSON.stringify(report.pack));
  }

  await cdp.eval(`(async () => {
    await window.starlit.library.import([${JSON.stringify(sample)}], {});
    await __STARLIT__.useApp.getState().reloadLibrary();
    const list = __STARLIT__.useApp.getState().projections;
    if (list[0]) await __STARLIT__.useApp.getState().select(list[0].id);
  })()`);
  await wait(2500);
  const ready = await waitFor(cdp, 'Boolean(document.querySelector(".viewer__engines"))', 15000);
  report.viewerReady = ready;
  console.log('[wasm] viewer ready', ready, JSON.stringify(await cdp.eval(`(() => {
    const s = __STARLIT__.useApp.getState();
    return { engine: s.engine, selectedId: s.selectedId, detailOpen: s.detailOpen, viewers: document.querySelectorAll('.viewer').length };
  })()`)));

  await cdp.eval(`(() => {
    const btn = [...document.querySelectorAll('.viewer__engines button')].find((b) => b.textContent.trim() === 'WASM');
    btn?.click();
    return Boolean(btn);
  })()`);
  await wait(30000);

  const before = await cdp.eval(probe);
  await cdp.shot(join(outDir, 'wasm-before.png'));
  report.steps.push({ step: 'after switch', ...before });
  console.log('[wasm] after switch', JSON.stringify(before));

  // Inspect the library's actual state (SchematicRenderer members from its .d.ts).
  report.poke = await cdp.eval(`(() => {
    const r = window.__LIB_VIEWER__?.renderer;
    if (!r) return { ok: false };
    const out = { ok: true };
    try {
      out.fps = r.fps ?? null;
      out.calls = r.renderManager?.renderer?.info?.render?.calls ?? null;
      out.tris = r.renderManager?.renderer?.info?.render?.triangles ?? null;
      out.sceneChildren = r.sceneManager?.scene?.children?.length ?? null;
      out.materialCount = r.materialMap?.size ?? null;
      out.cameraMethods = Object.keys(Object.getPrototypeOf(r.cameraManager ?? {})).slice(0, 30);
      const sm = r.schematicManager;
      out.objects = sm ? [...sm.schematics.entries()].map(([key, o]) => ({
        key,
        visible: o.visible ?? null,
        meshes: o.meshes?.length ?? null,
        groupChildren: o.group?.children?.length ?? null,
        groupVisible: o.group?.visible ?? null,
        hasChunkMeshes: o.chunkMeshes ? Object.keys(o.chunkMeshes).length : null,
      })) : null;
    } catch (err) {
      out.error = String(err && err.stack ? err.stack : err);
    }
    return out;
  })()`);
  console.log('[wasm] state', JSON.stringify(report.poke));

  // Ask the library to rebuild the schematic's meshes explicitly.
  report.rebuild = await cdp.eval(`(() => {
    const r = window.__LIB_VIEWER__?.renderer;
    const o = r ? [...r.schematicManager.schematics.values()][0] : null;
    if (!o) return { ok: false, reason: 'no object' };
    try {
      o.rebuildMesh?.();
      return { ok: true, hasRebuild: typeof o.rebuildMesh, visible: o.visible };
    } catch (err) {
      return { ok: false, error: String(err && err.stack ? err.stack : err) };
    }
  })()`);
  console.log('[wasm] rebuild', JSON.stringify(report.rebuild));
  await wait(7000);

  await wait(4000);
  const after = await cdp.eval(probe);
  await cdp.shot(join(outDir, 'wasm-after-poke.png'));
  report.steps.push({ step: 'after poke', ...after });
  console.log('[wasm] after poke', JSON.stringify(after));

  // NOTE: forcing obj.buildMeshes() from here hangs forever when the WASM mesh
  // builder cannot start (file:// origin blocks the worker), so it is not called.

  report.console = cdp.console.filter((l) => /pack|resource|error|fail|schematic|texture|mesh/i.test(l)).slice(0, 25);
  report.allConsole = cdp.console.slice(-80);
  console.log('[console]', JSON.stringify(report.allConsole, null, 1));
} catch (err) {
  console.log('[error]', err?.stack ?? String(err));
  console.log('[child]', childLog.slice(-1500));
} finally {
  cdp?.ws?.close();
  child.kill();
  await wait(500);
}

writeFileSync(join(outDir, 'report.json'), JSON.stringify(report, null, 2));
console.log('RESULT ' + JSON.stringify({ userData, steps: report.steps, poke: report.poke }, null, 2));
process.exit(0);

