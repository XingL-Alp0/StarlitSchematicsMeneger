/**
 * Verify the determinate build progress shown for large structures.
 *
 *   node assess/render-progress-check.mjs
 *
 * Imports `assess/water-fixture/低精度渲染测试.litematic` (>150k blocks), opens it and
 * samples the loading overlay while Lodestone builds the meshes.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { encodeTestLitematic } from '../src/shared/litematic.js';

const require = createRequire(import.meta.url);
const electronPath = require('electron');

const root = resolve(import.meta.dirname, '..');
const outDir = join(root, 'verify-out/render-progress');
const userData = join(outDir, 'userdata');
rmSync(userData, { recursive: true, force: true });
mkdirSync(userData, { recursive: true });

// Dense 96³ build (~884k blocks) so mesh building takes long enough to observe.
const SIDE = 96;
const big = join(outDir, 'dense-96.litematic');
if (!existsSync(big)) {
  const palette = ['minecraft:air', 'minecraft:stone', 'minecraft:oak_planks'];
  const indices = new Array(SIDE * SIDE * SIDE).fill(1);
  for (let y = 0; y < SIDE; y += 1) {
    for (let z = 0; z < SIDE; z += 1) {
      for (let x = 0; x < SIDE; x += 1) {
        if (y % 8 === 0) indices[x + z * SIDE + y * SIDE * SIDE] = 2;
      }
    }
  }
  writeFileSync(big, encodeTestLitematic({ size: { x: SIDE, y: SIDE, z: SIDE }, palette, indices, name: 'dense96' }));
}
console.log('[fixture]', big, (await import('node:fs')).statSync(big).size, 'bytes');

const port = 9700 + Math.floor(Math.random() * 90);

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

class Cdp {
  constructor(url) {
    this.url = url;
    this.id = 0;
    this.pending = new Map();
  }
  async connect() {
    this.ws = new WebSocket(this.url);
    await new Promise((res, rej) => {
      this.ws.addEventListener('open', res, { once: true });
      this.ws.addEventListener('error', rej, { once: true });
    });
    this.ws.addEventListener('message', (event) => {
      const msg = JSON.parse(event.data);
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
    const res = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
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
    await wait(200);
  }
  return false;
}

const env = { ...process.env, NODE_ENV: 'production', STARLIT_VERIFY: '1', STARLIT_USER_DATA: userData, STARLIT_CDP_PORT: String(port) };
delete env.ELECTRON_RUN_AS_NODE;
const child = spawn(electronPath, [root], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'], env });
let childLog = '';
child.stdout.on('data', (d) => (childLog += d.toString()));
child.stderr.on('data', (d) => (childLog += d.toString()));

const probe = `(() => {
  const overlay = document.querySelector('.viewer__loading');
  const bar = document.querySelector('.viewer__progress i');
  return {
    visible: Boolean(overlay),
    text: overlay?.innerText?.trim() ?? null,
    barWidth: bar ? bar.style.width : null,
  };
})()`;

let report = {};
try {
  const page = await findPage();
  const cdp = new Cdp(page.webSocketDebuggerUrl);
  await cdp.connect();
  await cdp.send('Runtime.enable');
  await cdp.send('Page.enable');
  await waitFor(cdp, 'Boolean(window.starlit && window.__STARLIT__)');
  await cdp.eval('window.starlit.config.update({ firstRunDone: true, copyImports: true })');
  await cdp.eval(`(async () => {
    await window.starlit.library.import([${JSON.stringify(big)}], {});
    await __STARLIT__.useApp.getState().reloadLibrary();
    const list = __STARLIT__.useApp.getState().projections;
    window.__BIG_ID__ = list[0].id;
  })()`);
  await wait(300);

  await cdp.eval('__STARLIT__.useApp.getState().select(window.__BIG_ID__)');

  const samples = [];
  let sawBar = false;
  let shotTaken = false;
  for (let i = 0; i < 240; i += 1) {
    const state = await cdp.eval(probe);
    if (state.visible) samples.push(state.text);
    if (state.barWidth) sawBar = true;
    if (state.barWidth && !shotTaken) {
      shotTaken = true;
      await cdp.shot(join(outDir, 'progress.png'));
    }
    if (!state.visible && samples.length > 0 && i > 4) break;
    await wait(150);
  }

  const percentages = [...new Set(samples.map((t) => Number((t ?? '').match(/(\d+)%/)?.[1])).filter((n) => Number.isFinite(n)))].sort(
    (a, b) => a - b,
  );
  report = {
    samples: samples.length,
    percentages,
    distinct: percentages.length,
    sawBar,
    finalOverlay: await cdp.eval(probe),
    stats: await cdp.eval(`JSON.stringify([...document.querySelectorAll('.viewer__hud-top .viewer__pill')].map((n) => n.innerText.trim()))`),
  };
  console.log('[progress]', JSON.stringify(report));
  cdp.ws?.close();
} catch (err) {
  console.log('[error]', err?.stack ?? String(err));
  console.log('[child]', childLog.slice(-1000));
} finally {
  child.kill();
  await wait(400);
}

writeFileSync(join(outDir, 'report.json'), JSON.stringify(report, null, 2));
console.log('RESULT ' + JSON.stringify(report));
process.exit(0);
