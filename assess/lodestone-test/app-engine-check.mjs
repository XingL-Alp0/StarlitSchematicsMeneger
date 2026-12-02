/**
 * End-to-end check of the detail viewer's engine switch inside the real app.
 *
 *   node assess/lodestone-test/app-engine-check.mjs [--exe <packaged.exe>] [--jar <client.jar>]
 *
 * Imports two samples into a throwaway profile, then drives the UI through CDP:
 * selects a projection, switches between Lodestone and the built-in engine, and
 * reports the DOM error overlay plus canvas pixel coverage for each engine.
 * With `--jar` a texture pack is built from that client jar first, which is what
 * the built-in engine needs to produce a textured frame.
 */
import { spawn } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const electronPath = require('electron');

const root = resolve(import.meta.dirname, '../..');
const exeIndex = process.argv.indexOf('--exe');
/** Optional: drive a packaged build instead of the dev checkout. */
const packagedExe = exeIndex >= 0 ? resolve(process.argv[exeIndex + 1]) : null;
const jarIndex = process.argv.indexOf('--jar');
/** Optional: build a texture pack from this client jar before rendering. */
const textureJar = jarIndex >= 0 ? resolve(process.argv[jarIndex + 1]) : null;
const outDir = join(root, 'verify-out/lodestone-app');
const userData = join(outDir, 'userdata');
const port = 9500 + Math.floor(Math.random() * 300);

if (textureJar && !existsSync(textureJar)) throw new Error(`missing jar: ${textureJar}`);

rmSync(userData, { recursive: true, force: true });
mkdirSync(userData, { recursive: true });

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

class Cdp {
  constructor(url) {
    this.url = url;
    this.id = 0;
    this.pending = new Map();
    this.ws = null;
    this.errors = [];
  }
  async connect() {
    this.ws = new WebSocket(this.url);
    await new Promise((res, rej) => {
      this.ws.addEventListener('open', res, { once: true });
      this.ws.addEventListener('error', rej, { once: true });
    });
    this.ws.addEventListener('message', (event) => {
      const msg = JSON.parse(event.data);
      if (msg.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(msg.params.type)) {
        const text = msg.params.args.map((a) => a.value ?? a.description ?? '').join(' ');
        if (!text.includes('Electron Security Warning')) this.errors.push(text.slice(0, 300));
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
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.exception?.description ?? res.exceptionDetails.text);
    }
    return res.result?.value;
  }
  async shot(file) {
    const res = await this.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    const buf = Buffer.from(res.data, 'base64');
    writeFileSync(file, buf);
    return buf.length;
  }
  close() {
    try {
      this.ws?.close();
    } catch {
      /* ignore */
    }
  }
}

async function findPage() {
  for (let i = 0; i < 80; i += 1) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`);
      const list = await res.json();
      const page = list.find((t) => t.type === 'page' && t.url.includes('index.html'));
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

const samples = [
  join(root, 'samples/森林小屋___双层木屋.litematic'),
  join(root, 'samples/红石钟楼___可堆叠时钟.litematic'),
].filter((p) => existsSync(p));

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

const results = [];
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
    const pack = await cdp.eval(`(async () => {
      const started = performance.now();
      const payload = await window.starlit.packs.import(${JSON.stringify(textureJar)});
      await __STARLIT__.useApp.getState().loadPack();
      const active = await window.starlit.packs.active();
      return {
        name: payload?.meta?.name ?? null,
        minecraftVersion: payload?.meta?.minecraftVersion ?? null,
        blocks: payload?.meta?.stats?.blocks ?? null,
        textures: payload?.meta?.stats?.textures ?? null,
        atlas: payload?.meta?.atlas ?? null,
        activeId: active?.meta?.id ?? null,
        ms: Math.round(performance.now() - started),
      };
    })()`);
    console.log('[pack]', JSON.stringify(pack));
    await wait(1200);
  }

  const imported = await cdp.eval(
    `(async () => {
      const res = await window.starlit.library.import(${JSON.stringify(samples)}, {});
      await __STARLIT__.useApp.getState().reloadLibrary();
      const list = __STARLIT__.useApp.getState().projections;
      const config = await window.starlit.config.get();
      return {
        added: res?.length ?? res,
        total: list.length,
        names: list.map((p) => p.name),
        engine: __STARLIT__.useApp.getState().engine,
        configEngine: config.engine,
        colorTags: list.map((p) => {
          const group = Object.keys(p.tags ?? {}).find((k) => p.tags[k].some((t) => /^(wall_|floor_)/.test(t)));
          return { name: p.name, group, tags: group ? p.tags[group] : null };
        }),
      };
    })()`,
  );
  console.log('[import]', JSON.stringify(imported));
  await wait(600);

  await cdp.eval(`(async () => {
    const s = __STARLIT__.useApp.getState();
    if (s.projections[0]) await s.select(s.projections[0].id);
  })()`);
  await wait(2500);

  // Thumbnails are baked by the background queue with Lodestone.
  await wait(9000);
  const thumbs = await cdp.eval(
    `JSON.stringify(__STARLIT__.useApp.getState().projections.map((p) => ({ name: p.name, thumb: Boolean(p.thumb), rev: p.thumbRev ?? null, at: p.thumbUpdatedAt ?? null })))`,
  );
  console.log('[thumbs]', thumbs);

  // Settings → 重新渲染预览图 must re-bake every thumbnail on demand.
  await cdp.eval(`__STARLIT__.useApp.getState().setView('settings')`);
  await wait(800);
  const clicked = await cdp.eval(`(() => {
    const button = [...document.querySelectorAll('button')].find((b) => b.textContent.includes('重新渲染预览图'));
    button?.click();
    return Boolean(button);
  })()`);
  await wait(14000);
  const rebaked = await cdp.eval(
    `JSON.stringify(__STARLIT__.useApp.getState().projections.map((p) => ({ name: p.name, rev: p.thumbRev ?? null, at: p.thumbUpdatedAt ?? null })))`,
  );
  console.log('[rebake]', clicked, rebaked);
  await cdp.eval(`__STARLIT__.useApp.getState().setView('library')`);
  await wait(800);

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
    const err = document.querySelector('.viewer__loading[style*="danger"], .viewer__loading span');
    return {
      canvas: true,
      size: canvas.width + 'x' + canvas.height,
      pct: +((lit / (w * h)) * 100).toFixed(2),
      buckets: buckets.size,
      overlay: document.querySelector('.viewer__loading')?.innerText?.trim() ?? null,
      pills: [...document.querySelectorAll('.viewer__hud-top .viewer__pill')].map((n) => n.innerText.trim()),
      engines: [...document.querySelectorAll('.viewer__engines button')].map((n) => n.innerText.trim() + (n.classList.contains('is-on') ? '*' : '')),
      errText: err?.textContent?.trim() ?? null,
      engine: window.__STARLIT__?.useApp?.getState?.().engine ?? null,
    };
  })()`;

  const clickEngine = async (label) => {
    const ok = await cdp.eval(`(() => {
      const btn = [...document.querySelectorAll('.viewer__engines button')].find((b) => b.textContent.trim() === ${JSON.stringify(label)});
      if (!btn) return false;
      btn.click();
      return true;
    })()`);
    if (!ok) throw new Error(`engine button not found: ${label}`);
  };

  for (const [engine, label] of [
    ['lodestone', 'Lodestone'],
    ['custom', '内置'],
  ]) {
    await clickEngine(label);
    // Give async loads / watchdogs time to settle.
    await wait(6000);
    const state = await cdp.eval(probe);
    const shot = await cdp.shot(join(outDir, `engine-${engine}.png`));
    results.push({ engine, shot, ...state });
    console.log('[engine]', engine, JSON.stringify(state));
  }

  // Second sample through Lodestone, to prove the switch survives a doc change.
  await clickEngine('Lodestone');
  const persisted = await cdp.eval('(async () => (await window.starlit.config.get()).engine)()');
  console.log('[persist] engine on disk after switch:', persisted);
  await cdp.eval(`(async () => {
    const s = __STARLIT__.useApp.getState();
    const next = s.projections[1];
    if (next) await s.select(next.id);
  })()`);
  await wait(6000);
  const second = await cdp.eval(probe);
  await cdp.shot(join(outDir, 'engine-lodestone-second.png'));
  results.push({ engine: 'lodestone (2nd sample)', ...second });
  console.log('[engine] lodestone-second', JSON.stringify(second));

  // View preset + orbit controls must work on the Lodestone canvas too.
  await cdp.eval(`(() => {
    const btn = [...document.querySelectorAll('.angle-btn')].find((b) => b.textContent.trim() === '俯视');
    btn?.click();
    return Boolean(btn);
  })()`);
  await wait(1500);
  const presetState = await cdp.eval(probe);
  await cdp.shot(join(outDir, 'engine-lodestone-preset.png'));
  results.push({ engine: 'lodestone (top preset)', ...presetState });
  console.log('[engine] lodestone-preset', JSON.stringify(presetState));
} catch (err) {
  console.log('[error]', err?.stack ?? String(err));
  console.log('[child]', childLog.slice(-2000));
} finally {
  cdp?.close();
  child.kill();
  await wait(500);
}

console.log('RESULT ' + JSON.stringify({ userData, results }, null, 2));
process.exit(0);
