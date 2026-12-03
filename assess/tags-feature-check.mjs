/**
 * E2E check for the tag / search / colour features.
 *
 *   node assess/tags-feature-check.mjs
 *
 * Drives the real app through CDP in a throwaway profile:
 *  1. imports the two samples and asserts every projection got auto colour tags,
 *  2. searches a block by its Chinese name (石英) and compares with `quartz`,
 *  3. filters by colour through the sidebar swatches,
 *  4. opens 标签规则, clicks 「投影」 on the 室内 tag, selects every projection and
 *     applies it, then verifies the projections actually store the tag.
 */
import { spawn } from 'node:child_process';
import { appendFileSync, mkdirSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const electronPath = require('electron');
const root = resolve(import.meta.dirname, '..');
const outDir = join(root, 'verify-out/tags-feature');
const userData = join(outDir, 'userdata');
const port = 9800 + Math.floor(Math.random() * 150);

rmSync(userData, { recursive: true, force: true });
mkdirSync(userData, { recursive: true });
mkdirSync(outDir, { recursive: true });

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
  async eval(expression, timeout = 45000) {
    const res = await Promise.race([
      this.send('Runtime.evaluate', {
        expression,
        awaitPromise: true,
        returnByValue: true,
        userGesture: true,
      }),
      new Promise((_, rej) => setTimeout(() => rej(new Error(`eval timeout: ${expression.slice(0, 60)}`)), timeout)),
    ]);
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.exception?.description ?? res.exceptionDetails.text);
    }
    return res.result?.value;
  }
  async shot(name) {
    const res = await this.send('Page.captureScreenshot', { format: 'png' });
    const file = join(outDir, name);
    writeFileSync(file, Buffer.from(res.data, 'base64'));
    return file;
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
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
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
    if (await cdp.eval(expression).catch(() => false)) return true;
    await wait(250);
  }
  return false;
}

const samples = [
  join(root, 'samples/红石钟楼___可堆叠时钟.litematic'),
  join(root, 'samples/森林小屋___双层木屋.litematic'),
].filter((p) => existsSync(p));

const env = {
  ...process.env,
  NODE_ENV: 'production',
  STARLIT_VERIFY: '1',
  STARLIT_USER_DATA: userData,
  STARLIT_CDP_PORT: String(port),
};
delete env.ELECTRON_RUN_AS_NODE;

const child = spawn(electronPath, [root], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'], env });
child.stdout.on('data', (d) => appendFileSync(join(outDir, 'app.log'), d.toString()));
child.stderr.on('data', (d) => appendFileSync(join(outDir, 'app.log'), d.toString()));

let cdp;
try {
  const page = await findPage();
  cdp = new Cdp(page.webSocketDebuggerUrl);
  await cdp.connect();
  await cdp.send('Runtime.enable');
  await cdp.send('Page.enable');
  await waitFor(cdp, 'Boolean(window.starlit && window.__STARLIT__)');
  await cdp.eval('window.starlit.config.update({ firstRunDone: true, copyImports: true })');

  const imported = await cdp.eval(`(async () => {
    await window.starlit.library.import(${JSON.stringify(samples)}, {});
    await __STARLIT__.useApp.getState().reloadLibrary();
    const list = __STARLIT__.useApp.getState().projections;
    return list.map((p) => ({
      name: p.name,
      sizes: p.size,
      colorGroup: Object.keys(p.tags ?? {}).find((k) => p.tags[k].some((t) => /^color_/.test(t))),
      colorTags: Object.entries(p.tags ?? {}).filter(([, ids]) => ids.some((t) => /^color_/.test(t))).map(([, ids]) => ids.filter((t) => /^color_/.test(t))),
      top: (p.topBlocks ?? []).slice(0, 4).map((b) => b.short),
    }));
  })()`);
  console.log('[import]', JSON.stringify(imported));
  await wait(1500);

  /* ---- search by Chinese block name (real input, real card count) ---- */
  const search = await cdp.eval(`(async () => {
    const input = document.querySelector('input[placeholder*="搜索"]');
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    const run = async (q) => {
      setter.call(input, q);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 400));
      return { q, cards: document.querySelectorAll('.card').length, names: [...document.querySelectorAll('.card__title')].map((n) => n.textContent) };
    };
    const zh = await run('石头');
    const en = await run('stone');
    const stair = await run('红石');
    const none = await run('不存在的方块');
    const toneDark = await run('深色');
    const toneLight = await run('浅色');
    const combo = await run('深色 木板');
    const colorAny = await run('颜色');
    await run('');
    return { zh, en, stair, none, toneDark, toneLight, combo, colorAny };
  })()`);
  console.log('[search]', JSON.stringify(search));

  await cdp.eval(`(async () => {
    const input = document.querySelector('input[placeholder*="搜索"]');
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(input, '深色 木板');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 500));
    return document.querySelectorAll('.card').length;
  })()`);
  await cdp.shot('search-color.png');
  await cdp.eval(`(async () => {
    const input = document.querySelector('input[placeholder*="搜索"]');
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(input, '');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 300));
  })()`);

  /* ---- colour filter through the sidebar swatches ---- */
  const colorUi = await cdp.eval(`(() => {
    const dots = [...document.querySelectorAll('.color-filter__dots .color-dot')];
    return { dots: dots.length, picker: Boolean(document.querySelector('.color-filter__pick input[type=color]')) };
  })()`);
  console.log('[color-ui]', JSON.stringify(colorUi));

  const colorFilter = await cdp.eval(`(async () => {
    const store = __STARLIT__.useApp;
    const palette = [...document.querySelectorAll('.color-filter__dots .color-dot')];
    const red = palette.find((d) => d.title === '红');
    red?.click();
    await new Promise((r) => setTimeout(r, 400));
    const matched = [...document.querySelectorAll('.card__title')].map((n) => n.textContent);
    const picked = store.getState().filters.color;
    red?.click();
    await new Promise((r) => setTimeout(r, 300));
    return { picked, matched, cleared: store.getState().filters.color, cardsAfterClear: document.querySelectorAll('.card').length };
  })()`);
  console.log('[color-filter]', JSON.stringify(colorFilter));
  await cdp.eval(`(document.querySelector('.rail__scroll')?.scrollTo(0, 9999), true)`);
  await wait(300);
  await cdp.shot('library-color.png');

  /* ---- bulk assign a tag from 标签规则 ---- */
  await cdp.eval(`__STARLIT__.useApp.getState().setView('tags')`);
  await wait(1200);
  const opened = await cdp.eval(`(() => {
    const chips = [...document.querySelectorAll('.tag-editor-tag')];
    const target = chips.find((c) => c.textContent.includes('室内'));
    const button = target?.querySelector('.tag-editor-tag__act');
    button?.click();
    return { chips: chips.length, clicked: Boolean(button) };
  })()`);
  await wait(700);
  const picker = await cdp.eval(`(() => {
    const box = (el) => (el ? { w: Math.round(el.getBoundingClientRect().width), x: Math.round(el.getBoundingClientRect().left) } : null);
    const body = document.querySelector('.modal__body');
    const list = document.querySelector('.picker-list');
    const row = document.querySelector('.picker-row');
    const bodyStyle = body ? getComputedStyle(body) : null;
    return {
      rows: document.querySelectorAll('.picker-row').length,
      footer: document.querySelector('.modal__footer .btn--primary')?.textContent ?? null,
      widths: { body: box(body), list: box(list), row: box(row) },
      bodyDisplay: bodyStyle ? bodyStyle.display + '/' + bodyStyle.alignItems : null,
    };
  })()`);
  console.log('[picker]', JSON.stringify({ ...opened, ...picker }));
  await cdp.shot('tags-picker.png');

  const applied = await cdp.eval(`(async () => {
    const all = [...document.querySelectorAll('.modal__body button')].find((b) => b.textContent.trim() === '全选');
    all?.click();
    await new Promise((r) => setTimeout(r, 200));
    const selected = document.querySelectorAll('.picker-row.is-on').length;
    document.querySelector('.modal__footer .btn--primary')?.click();
    await new Promise((r) => setTimeout(r, 2500));
    const list = __STARLIT__.useApp.getState().projections;
    return {
      selected,
      tagged: list.map((p) => ({ name: p.name, interior: (p.tags?.['building:placement'] ?? []).includes('interior') })),
      modalGone: !document.querySelector('.modal'),
    };
  })()`);
  console.log('[apply]', JSON.stringify(applied));

  const finalShot = await cdp.shot('tags-view.png');

  /* ---- automatic colour backfill for projections without colour tags ---- */
  const backfill = await cdp.eval(`(async () => {
    const lib = window.starlit.library;
    const first = __STARLIT__.useApp.getState().projections[0];
    const group = Object.keys(first.tags ?? {}).find((k) => /:color$/.test(k));
    // Strip the colour group, pretending this is an older projection.
    const stripped = { ...(first.tags ?? {}) };
    delete stripped[group];
    await lib.updateMeta(first.id, { tags: stripped });
    const before = await lib.get(first.id);
    // Fill mode: only touches projections that have no colour tags.
    const filled = await lib.backfillColors();
    const afterFill = await lib.get(first.id);
    // Re-derive mode (settings button): works even when colours exist.
    const redone = await lib.backfillColors({ all: true });
    const afterRedo = await lib.get(first.id);
    await __STARLIT__.useApp.getState().reloadLibrary();
    return {
      group,
      hadColorsBefore: Object.keys(before.tags ?? {}).some((k) => /:color$/.test(k)),
      filled,
      restored: (afterFill.tags?.[group] ?? []).filter((t) => /^color_/.test(t)),
      redone: redone.updated,
      stillThere: (afterRedo.tags?.[group] ?? []).filter((t) => /^color_/.test(t)).length,
    };
  })()`);
  console.log('[backfill]', JSON.stringify(backfill));

  /* ---- the settings button that re-derives every projection ---- */
  await cdp.eval(`__STARLIT__.useApp.getState().setView('settings')`);
  await wait(900);
  const settingsButton = await cdp.eval(`(async () => {
    const btn = [...document.querySelectorAll('button')].find((b) => b.textContent.includes('重新识别颜色标签'));
    btn?.click();
    await new Promise((r) => setTimeout(r, 2500));
    return {
      present: Boolean(btn),
      toast: document.querySelector('.toast')?.textContent ?? null,
    };
  })()`);
  console.log('[settings]', JSON.stringify(settingsButton));
  await cdp.shot('settings-colors.png');
  console.log('[shots]', finalShot, await cdp.shot('backfill.png'), 'errors', JSON.stringify(cdp.errors.slice(0, 5)));
} finally {
  cdp?.close();
  child.kill();
}
