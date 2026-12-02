/**
 * End-to-end smoke test against the real shipped app.
 *
 * Boots `electron .` with a throwaway profile and a CDP port, imports the
 * sample projections through the app's own service layer, then drives the UI
 * through the Chrome DevTools Protocol and saves screenshots.
 *
 * Usage: node scripts/verify.mjs [--keep]
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, resolve, dirname } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const electronPath = require('electron');

const root = resolve(import.meta.dirname, '..');
const exeIndex = process.argv.indexOf('--exe');
/** Optional: verify a packaged build instead of the dev checkout. */
const packagedExe = exeIndex >= 0 ? resolve(process.argv[exeIndex + 1]) : null;
/** Optional: simulate "double-click a .litematic" (Windows file association). */
const fileIndex = process.argv.indexOf('--file');
const openFileArg = fileIndex >= 0 ? resolve(process.argv[fileIndex + 1]) : null;
/** Optional: the user's client jar, used to build a texture pack during the run. */
const jarIndex = process.argv.indexOf('--jar');
const textureJar = jarIndex >= 0 ? resolve(process.argv[jarIndex + 1]) : null;
/** Optional: import every `.litematic` from this directory as a stress test. */
const extraDirIndex = process.argv.indexOf('--extra-dir');
const extraDir = extraDirIndex >= 0 ? resolve(process.argv[extraDirIndex + 1]) : null;
/** Optional: which real build to open (substring of its name). */
const openIndex = process.argv.indexOf('--open');
const openName = openIndex >= 0 ? process.argv[openIndex + 1] : null;
const outDir = join(root, 'verify-out', packagedExe ? 'packaged' : '');
const userData = join(outDir, 'userdata');
const shotsDir = join(outDir, 'shots');
const keep = process.argv.includes('--keep');
const port = 9433 + Math.floor(Math.random() * 200);

if (!keep) rmSync(outDir, { recursive: true, force: true });
mkdirSync(shotsDir, { recursive: true });
mkdirSync(userData, { recursive: true });

const samples = existsSync(join(root, 'samples'))
  ? readdirSync(join(root, 'samples')).filter((f) => f.endsWith('.litematic'))
  : [];

const log = (...args) => console.log('[verify]', ...args);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/* ------------------------------------------------------------------ */
/* Minimal CDP client                                                  */
/* ------------------------------------------------------------------ */

class Cdp {
  constructor(url) {
    this.url = url;
    this.id = 0;
    this.pending = new Map();
    this.ws = null;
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
    log('shot', file.replace(`${shotsDir}\\`, ''), `${buf.length}B`);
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
  for (let i = 0; i < 60; i += 1) {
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
  throw new Error('CDP 页面未就绪');
}

async function waitFor(cdp, expression, timeout = 25000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const ok = await cdp.eval(expression).catch(() => false);
    if (ok) return true;
    await wait(250);
  }
  return false;
}

/* ------------------------------------------------------------------ */
/* Run                                                                 */
/* ------------------------------------------------------------------ */

const env = { ...process.env, NODE_ENV: 'production', STARLIT_VERIFY: '1', STARLIT_USER_DATA: userData, STARLIT_CDP_PORT: String(port) };
if (openFileArg) env.STARLIT_OPEN_FILE = openFileArg;
if (textureJar) env.STARLIT_TEXTURE_JAR = textureJar;
delete env.ELECTRON_RUN_AS_NODE;

const child = packagedExe
  ? spawn(packagedExe, openFileArg ? [openFileArg] : [], { cwd: dirname(packagedExe), stdio: ['ignore', 'pipe', 'pipe'], env })
  : spawn(electronPath, openFileArg ? [root, openFileArg] : [root], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'], env });
let childLog = '';
child.stdout.on('data', (d) => {
  childLog += d.toString();
});
child.stderr.on('data', (d) => {
  childLog += d.toString();
});

const report = { imports: [], checks: [], logs: [], consoleErrors: [] };

try {
  const page = await findPage();
  const cdp = new Cdp(page.webSocketDebuggerUrl);
  await cdp.connect();
  await cdp.send('Runtime.enable');
  await cdp.send('Page.enable');
  cdp.ws.addEventListener('message', (event) => {
    const msg = JSON.parse(event.data);
    if (msg.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(msg.params.type)) {
      report.consoleErrors.push(msg.params.args.map((a) => a.value ?? a.description ?? '').join(' '));
    }
  });

  await waitFor(cdp, 'Boolean(window.starlit)');
  await cdp.eval('window.starlit.config.update({ firstRunDone: true, copyImports: true })');

  // Texture pack: build it from the user's own client jar, then reload the store.
  if (textureJar) {
    const packResult = await cdp.eval(`(async () => {
      const started = performance.now();
      const payload = await window.starlit.packs.importEnv();
      await __STARLIT__.useApp.getState().loadPack();
      return {
        name: payload.meta.name,
        version: payload.meta.minecraftVersion,
        blocks: payload.meta.stats?.blocks,
        textures: payload.meta.stats?.textures,
        atlas: payload.meta.atlas,
        ms: Math.round(performance.now() - started),
        atlasChars: payload.atlasDataUrl?.length ?? 0,
      };
    })()`);
    report.checks.push({ name: 'texturePack', value: packResult });
    log('texturePack', JSON.stringify(packResult));
  }
  await wait(800);
  report.checks.push({
    name: 'packBanner',
    value: await cdp.eval('Boolean(document.querySelector(".pack-banner"))'),
  });

  // Build the synthetic .minecraft FIRST, using files whose content is not in
  // the library yet; the sample imports below then make exactly two of them
  // duplicates, which is what the dialog's duplicate detection must catch.
  const fakeMc = join(outDir, 'fake-mc');
  {
    const { mkdirSync, copyFileSync, rmSync } = await import('node:fs');
    // --keep reruns must not inherit files from the previous run.
    rmSync(fakeMc, { recursive: true, force: true });
    for (const [v, loader] of [
      ['1.21.4', 'net.fabricmc.loader.impl.launch.knot.KnotClient'],
      ['1.20.1', 'net.minecraft.client.main.Main'],
    ]) {
      mkdirSync(join(fakeMc, 'versions', v), { recursive: true });
      writeFileSync(
        join(fakeMc, 'versions', v, `${v}.json`),
        JSON.stringify({ id: v, type: 'release', mainClass: loader, releaseTime: '2024-01-01T00:00:00+00:00' }),
      );
    }
    const localSchematics = join(fakeMc, 'versions', '1.21.4', 'schematics');
    mkdirSync(join(localSchematics, '我的作品', '2026'), { recursive: true });
    // Not in the library yet: unique content, nested folder.
    copyFileSync(join(root, 'samples', samples[0]), join(localSchematics, '搬运测试-多区域.litematic'));
    copyFileSync(join(root, 'samples', samples[4]), join(localSchematics, '我的作品', '2026', '搬运测试-街灯.litematic'));
    // Will match samples[2] and samples[3] after they are imported below.
    mkdirSync(join(fakeMc, 'versions', '1.20.1', 'schematics'), { recursive: true });
    copyFileSync(join(root, 'samples', samples[2]), join(fakeMc, 'versions', '1.20.1', 'schematics', 'equal.litematic'));
    mkdirSync(join(fakeMc, 'schematics'), { recursive: true });
    copyFileSync(join(root, 'samples', samples[3]), join(fakeMc, 'schematics', '共享-铜像.litematic'));
  }
  await cdp.eval(`window.starlit.config.update({ gameDirs: [{ path: ${JSON.stringify(fakeMc)}, label: '验证用 .minecraft', addedAt: new Date().toISOString() }] })`);

  // Import a subset of the samples: the remaining two stay out of the library so
  // the game-directory import below has genuinely new files to add alongside the
  // duplicates it must skip.
  const librarySamples = [samples[1], samples[2], samples[3]];
  for (const sample of librarySamples) {
    const result = await cdp.eval(`(async () => {
      const res = await window.starlit.library.import([${JSON.stringify(join(root, 'samples', sample))}], {});
      return { count: res.imported.length, errors: res.errors, first: res.imported[0] ? { id: res.imported[0].id, name: res.imported[0].name, size: res.imported[0].size, blocks: res.imported[0].totalBlocks, tags: res.imported[0].tags } : null };
    })()`);
    report.imports.push({ sample, ...result });
    log('import', sample, result.errors?.length ? `ERRORS ${JSON.stringify(result.errors)}` : `${result.first?.blocks} blocks ${JSON.stringify(result.first?.size)}`);
  }

  // Stress test with real Litematica files: import a whole folder, then render
  // the largest one and make sure the viewer reports no error.
  if (extraDir) {
    // A launcher-provided file may have opened the import dialog on boot; close
    // it so the screenshots below show the viewer, not a blurred backdrop.
    await cdp.eval(`(() => {
      const cancel = [...document.querySelectorAll('.modal__footer .btn')].find((b) => /取消|关闭/.test(b.textContent));
      cancel?.click();
      return true;
    })()`);
    await wait(400);
    const extraFiles = readdirSync(extraDir).filter((f) => f.endsWith('.litematic'));
    const imported = await cdp.eval(`(async () => {
      const paths = ${JSON.stringify(extraFiles.map((f) => join(extraDir, f)))};
      const res = await window.starlit.library.import(paths, {});
      return {
        imported: res.imported.length,
        errors: res.errors,
        sizes: res.imported.map((p) => ({ name: p.name, blocks: p.totalBlocks, size: p.size })),
      };
    })()`);
    report.checks.push({
      name: 'realFilesImport',
      value: { total: extraFiles.length, imported: imported.imported, errors: imported.errors },
    });
    log('realFilesImport', `${imported.imported}/${extraFiles.length} ok, ${imported.errors.length} failed`);
    if (imported.errors.length > 0) log('realFilesErrors', JSON.stringify(imported.errors.slice(0, 5)));
    if (imported.imported !== extraFiles.length) {
      throw new Error(`真实投影导入失败 ${imported.errors.length}/${extraFiles.length}`);
    }
    // Open the largest build and verify the textured viewer geometry.
    const biggest = openName
      ? imported.sizes.find((x) => x.name.includes(openName)) ?? imported.sizes[0]
      : imported.sizes.slice().sort((a, b) => b.blocks - a.blocks)[0];
    const rendered = await cdp.eval(`(async () => {
      await __STARLIT__.useApp.getState().reloadLibrary();
      const list = await window.starlit.library.list();
      const target = list.find((p) => p.name === ${JSON.stringify(biggest.name)});
      if (!target) return { error: 'not found' };
      await __STARLIT__.useApp.getState().select(target.id);
      const started = performance.now();
      while (performance.now() - started < 30000) {
        const s = __STARLIT__.useApp.getState();
        if (s.doc && s.selectedId === target.id && !s.docLoading) break;
        await new Promise((r) => setTimeout(r, 150));
      }
      const doc = __STARLIT__.useApp.getState().doc;
      return {
        id: target.id,
        blocks: doc?.totalBlocks,
        palette: doc?.palette.length,
        stateful: doc?.palette.filter((p) => Object.keys(p.props).length > 0).length,
        regions: doc?.regions.length,
        error: __STARLIT__.useApp.getState().docError,
      };
    })()`);
    report.checks.push({ name: 'realFilesRender', value: rendered });
    log('realFilesRender', JSON.stringify(rendered));
    await wait(3000);
    const viewerState = await cdp.eval(`JSON.stringify({
      canvas: Boolean(document.querySelector('.viewer canvas')),
      overlay: [...document.querySelectorAll('.viewer__loading')].map((e) => e.textContent),
      hud: [...document.querySelectorAll('.viewer__pill')].map((e) => e.textContent),
    })`);
    report.checks.push({ name: 'realFilesViewer', value: JSON.parse(viewerState) });
    log('realFilesViewer', viewerState);
    await cdp.shot(join(shotsDir, '11-real-build.png'));

    // 3x close-up so slab/stairs/fence/torch UVs can be inspected by eye.
    const closeBox = JSON.parse(
      await cdp.eval("(() => { const r = document.querySelector('.viewer').getBoundingClientRect(); return JSON.stringify({x:r.x,y:r.y,width:r.width,height:r.height}); })()"),
    );
    const closeShot = await cdp.send('Page.captureScreenshot', {
      format: 'png',
      clip: { ...closeBox, scale: 3 },
    });
    writeFileSync(join(shotsDir, '11b-real-closeup.png'), Buffer.from(closeShot.data, 'base64'));
  }

  // Batch management: multi-select, batch tagging, metadata editing, tag search.
  {
    await cdp.eval('__STARLIT__.useApp.getState().reloadLibrary()');
    await wait(500);
    await cdp.eval('__STARLIT__.useApp.getState().setView("library")');
    await wait(300);
    await cdp.eval('[...document.querySelectorAll(".main__header-actions .btn")].find((b) => b.textContent.includes("批量管理"))?.click()');
    await wait(400);
    const cards = await cdp.eval('document.querySelectorAll(".card").length');
    await cdp.eval('document.querySelectorAll(".card").forEach((c, i) => { if (i < 2) c.click(); })');
    await wait(300);
    const batchState = await cdp.eval(`JSON.stringify({
      cards: ${cards},
      checked: __STARLIT__.useApp.getState().checkedIds.length,
      bar: document.querySelector('.batch-bar')?.textContent?.replace(/\\s+/g, ' ').trim() ?? null,
    })`);
    report.checks.push({ name: 'batchSelection', value: JSON.parse(batchState) });
    log('batchSelection', batchState);
    await cdp.shot(join(shotsDir, '12-batch.png'));

    // Open the batch dialog and add a tag to the selected projections.
    await cdp.eval('[...document.querySelectorAll(".batch-bar .btn")].find((b) => b.textContent.includes("批量打标签"))?.click()');
    await waitFor(cdp, 'Boolean(document.querySelector(".overlay .modal .tag-option"))', 8000);
    const targetTag = await cdp.eval(`(() => {
      const el = [...document.querySelectorAll('.overlay .modal .tag-option')].find((b) => b.textContent.includes('装饰'))
        ?? document.querySelector('.overlay .modal .tag-option');
      el?.click();
      return el?.textContent?.trim() ?? null;
    })()`);
    await wait(200);
    await cdp.shot(join(shotsDir, '13-batch-tags.png'));
    await cdp.eval('[...document.querySelectorAll(".modal__footer .btn")].find((b) => b.textContent.includes("应用"))?.click()');
    await wait(1200);
    const tagged = await cdp.eval(`(async () => {
      const ids = __STARLIT__.useApp.getState().projections.slice(0, 2).map((p) => p.id);
      const list = await window.starlit.library.list();
      const picked = list.filter((p) => ids.includes(p.id));
      return JSON.stringify({ tag: ${JSON.stringify(targetTag)}, tags: picked.map((p) => p.tags) });
    })()`);
    report.checks.push({ name: 'batchTagResult', value: JSON.parse(tagged) });
    log('batchTagResult', tagged);

    // Metadata editing.
    await cdp.eval('__STARLIT__.useApp.getState().select(__STARLIT__.useApp.getState().projections[0].id)');
    await wait(1500);
    await cdp.eval('document.querySelector(".detail__header .icon-btn[title*=\\"编辑\\"]")?.click()');
    const metaOpen = await waitFor(cdp, 'Boolean(document.querySelector(".overlay .modal input"))', 5000);
    if (metaOpen) {
      const renamed = `改名验证-${Date.now() % 10000}`;
      await cdp.eval(`(() => {
        const input = document.querySelector('.overlay .modal input');
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
        setter.call(input, ${JSON.stringify(renamed)});
        input.dispatchEvent(new Event('input', { bubbles: true }));
      })()`);
      await wait(200);
      await cdp.shot(join(shotsDir, '14-metadata.png'));
      await cdp.eval('[...document.querySelectorAll(".modal__footer .btn")].find((b) => b.textContent.includes("保存"))?.click()');
      await wait(900);
      const metaResult = await cdp.eval(`(async () => {
        const list = await window.starlit.library.list();
        const first = list.find((p) => p.name === ${JSON.stringify(renamed)});
        return JSON.stringify({ saved: Boolean(first), name: first?.name ?? null });
      })()`);
      report.checks.push({ name: 'metadataEdit', value: JSON.parse(metaResult) });
      log('metadataEdit', metaResult);
      await cdp.eval('__STARLIT__.useApp.getState().select(null)');
      await wait(300);
    } else {
      report.checks.push({ name: 'metadataEdit', value: 'dialog did not open' });
    }

    // Search by tag label (tags are stored as ids, so this exercises the mapping).
    const tagSearch = await cdp.eval(`(async () => {
      const s = __STARLIT__.useApp.getState();
      s.setFilters({ search: '装饰', category: '__all__' });
      await new Promise((r) => setTimeout(r, 300));
      const after = document.querySelectorAll('.card').length;
      s.setFilters({ search: '' });
      return after;
    })()`);
    report.checks.push({ name: 'tagLabelSearch', value: tagSearch });
    log('tagLabelSearch', String(tagSearch));

    await cdp.eval('__STARLIT__.useApp.getState().clearChecked()');
    await wait(200);
  }

  // WASM engine (schematic-renderer) smoke test.
  {
    await cdp.eval(`(async () => {
      await __STARLIT__.useApp.getState().reloadLibrary();
      const s = __STARLIT__.useApp.getState();
      const first = s.projections.find((p) => !p.mainMissing);
      if (first) await s.select(first.id);
      s.setEngine("library");
    })()`);
    log(
      "libraryEngineProbe",
      await cdp.eval(`(async () => {
        const out = {};
        try {
          const active = await window.starlit.packs.active();
          out.meta = active?.meta ?? null;
        } catch (e) { out.activeErr = String(e && e.message || e); }
        try {
          const jar = await window.starlit.packs.jarBytes();
          out.jarBytes = jar ? jar.byteLength : null;
        } catch (e) { out.jarErr = String(e && e.message || e); }
        try {
          const id = __STARLIT__.useApp.getState().selectedId;
          out.selectedId = id ?? null;
          const raw = await window.starlit.library.rawFile(id);
          out.rawBytes = raw ? raw.byteLength : null;
        } catch (e) { out.rawErr = String(e && e.message || e); }
        return JSON.stringify(out);
      })()`),
    );
    const up = await waitFor(cdp, 'Boolean(document.querySelector(".viewer__library"))', 10000);
    await wait(20000);
    const state = await cdp.eval(`JSON.stringify({
      canvas: Boolean(document.querySelector(".viewer__library")),
      w: document.querySelector(".viewer__library")?.width ?? 0,
      h: document.querySelector(".viewer__library")?.height ?? 0,
    })`);
    report.checks.push({ name: "libraryEngine", value: { mounted: up, ...JSON.parse(state) } });
    log("libraryEngine", state);
    // Ask the engine itself for a frame: distinguishes "not rendered" from
    // "rendered but the page screenshot misses it".
    const engineShot = await cdp.eval(`(async () => {
      try {
        const url = await window.__LIB_VIEWER__.screenshot(320, 220);
        return { ok: Boolean(url), bytes: url ? url.length : 0, head: url ? url.slice(0, 32) : null };
      } catch (e) {
        return { error: String(e && e.message || e) };
      }
    })()`);
    log("libraryEngineShot", JSON.stringify(engineShot));
    log(
      "libraryEngineDebug",
      await cdp.eval(`JSON.stringify(window.__LIB_ENGINE__ ?? {})`),
    );
    await cdp.shot(join(shotsDir, "20-library-engine.png"));
    await cdp.eval(`__STARLIT__.useApp.getState().setEngine("custom")`);
    await wait(500);
  }

  // "Double-click a .litematic": the app must surface the import dialog by itself.
  // Must run before the game-import dialog, which takes over the import surface.
  if (openFileArg) {
    const opened = await waitFor(
      cdp,
      'Boolean(document.querySelector(".overlay .modal h3")) && !document.querySelector(".game-import-list")',
      15000,
    );
    report.checks.push({
      name: 'fileAssociation',
      value: opened
        ? await cdp.eval(`JSON.stringify({ title: document.querySelector('.overlay .modal h3')?.textContent, files: [...document.querySelectorAll('.overlay .modal__body .grow > div:first-child')].map(e => e.textContent).slice(0, 3) })`)
        : 'no dialog',
    });
    log('fileAssociation', JSON.stringify(report.checks.at(-1).value));
    await cdp.eval(`[...document.querySelectorAll('.overlay .modal__footer .btn')].find((b) => b.textContent.includes('取消'))?.click()`);
    await wait(500);
  }

  // Game-directory import: scan, inspect the dialog, select all, import, and
  // verify the library grew with origin metadata attached.
  {
    await cdp.eval('__STARLIT__.useApp.getState().openGameImport()');
    const dialogOpen = await waitFor(cdp, 'Boolean(document.querySelector(".modal .game-import-list"))', 30000);
    const scanState = await cdp.eval(`JSON.stringify({
      groups: document.querySelectorAll('.game-import-group').length,
      versions: document.querySelectorAll('.game-import-version').length,
      rows: document.querySelectorAll('.game-import-row').length,
      selected: document.querySelectorAll('.game-import-row.is-on').length,
      disabled: document.querySelectorAll('.game-import-row.is-disabled').length,
      footer: document.querySelector('.modal__footer')?.textContent?.replace(/\\s+/g, ' ').trim(),
    })`);
    report.checks.push({ name: 'gameImportDialog', value: dialogOpen ? JSON.parse(scanState) : 'not open' });
    log('gameImportDialog', scanState);
    log(
      'gameScanState',
      await cdp.eval(`(async () => {
        const list = await window.starlit.library.list();
        const scan = __STARLIT__.useApp.getState().gameScan.scan;
        return JSON.stringify({
          libraryHashes: list.map((p) => p.hash.slice(0, 8)),
          rows: (scan?.groups ?? []).flatMap((g) => g.versions).flatMap((v) => v.files).map((f) => ({
            name: f.name,
            hash: f.hash ? f.hash.slice(0, 8) : null,
            dup: f.alreadyInLibrary,
            err: f.error,
          })),
        });
      })()`),
    );    await cdp.shot(join(shotsDir, '10-game-import.png'));

    if (dialogOpen && (await cdp.eval('document.querySelectorAll(".game-import-row").length > 0'))) {
      const before = await cdp.eval('(async () => (await window.starlit.library.list()).length)()');
      await cdp.eval(`[...document.querySelectorAll('.modal__footer .btn')].find((b) => b.textContent.includes('导入'))?.click()`);
      const closed = await waitFor(cdp, '!document.querySelector(".game-import-list")', 60000);
      await wait(1200);
      const after = await cdp.eval('(async () => await window.starlit.library.list())()');
      const withOrigin = after.filter((p) => p.origin && p.origin.kind === 'game');
      report.checks.push({
        name: 'gameImportResult',
        value: {
          closed,
          before,
          after: after.length,
          added: after.length - before,
          withOrigin: withOrigin.length,
          sampleOrigin: withOrigin[0]?.origin ?? null,
        },
      });
      log('gameImportResult', JSON.stringify(report.checks.at(-1).value));
    }
  }

  // Write-to-game: auto rename `<name>_<hash8>.litematic`, dedupe identical bytes.
  {
    const writeResult = await cdp.eval(`(async () => {
      const payload = {
        gameDir: ${JSON.stringify(fakeMc)},
        versionId: '1.21.4',
        sourcePath: ${JSON.stringify(join(root, 'samples', samples[4]))},
        fileName: '街灯测试',
      };
      const first = await window.starlit.games.importProject(payload);
      const second = await window.starlit.games.importProject(payload);
      const scan = await window.starlit.games.scan(true);
      const v = scan[0]?.versions.find((x) => x.id === '1.21.4');
      return {
        firstName: first.name,
        firstPath: first.path,
        renamed: first.renamed,
        deduped: first.deduped ?? false,
        secondDeduped: second.deduped,
        usedSchematicsFolder: first.dir.endsWith('schematics'),
        versionSchematicCount: v?.schematicCount,
      };
    })()`);
    report.checks.push({ name: 'writeToGame', value: writeResult });
    log('writeToGame', JSON.stringify(writeResult));
    const nameOk = /_[0-9a-f]{8}\.litematic$/i.test(writeResult.firstName ?? '');
    report.checks.push({ name: 'writeToGameRenamed', value: nameOk });
    if (!nameOk) throw new Error(`自动重命名失败：${writeResult.firstName}`);
    if (!writeResult.secondDeduped) throw new Error('重复写入未去重');
  }

  // Sanity check: the sample document must decode with the expected palette.
  const paletteProbe = await cdp.eval(`(async () => {
    const probePath = ${JSON.stringify(join(root, 'samples', samples[1]))};
    const doc = await window.starlit.library.parseFile(probePath);
    return { name: doc.meta.name, size: doc.size, blocks: doc.totalBlocks, palette: doc.palette.slice(0, 8).map((p) => p.short + ':' + p.shape) };
  })()`);
  log('palette probe', JSON.stringify(paletteProbe).slice(0, 400));

  // Texture probe: sample the atlas at every quad's UV centre for a few blocks
  // to prove the UV math lands on real pixels (not the transparent gutter).
  report.checks.push({
    name: 'uvProbe',
    value: await cdp.eval(`(async () => {
      const pack = window.__STARLIT_PACK__;
      if (!pack) return { error: 'no pack exposed' };
      const canvas = document.createElement('canvas');
      const img = new Image();
      await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = pack.atlasDataUrl; });
      canvas.width = img.width; canvas.height = img.height;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0);
      const out = {};
      out._atlas = { w: img.width, h: img.height };
      for (const block of ['stripped_spruce_log', 'spruce_slab', 'lantern', 'stone_bricks', 'oak_planks']) {
        const def = pack.pack.blocks[block];
        if (!def) { out[block] = 'missing'; continue; }
        const quad = def.v[0].q[0];
        const cols = Number(pack.pack.atlas.cols);
        const tileSize = Number(pack.pack.tile) || 32;
        const cell = tileSize + 4;
        const tileIndex = Number(quad.t);
        const col = tileIndex % cols;
        const row = Math.floor(tileIndex / cols);
        const localU = (quad.uv[0][0] + quad.uv[2][0]) / 2;
        const localV = (quad.uv[0][1] + quad.uv[2][1]) / 2;
        const x = Math.max(0, Math.min(img.width - 1, Math.round(col * cell + 2 + localU * tileSize)));
        const y = Math.max(0, Math.min(img.height - 1, Math.round(row * cell + 2 + localV * tileSize)));
        if (!Number.isInteger(x) || !Number.isInteger(y)) {
          out[block] = { bad: true, cols, tileSize, tileIndex, uv: quad.uv };
          continue;
        }
        const px = ctx.getImageData(x, y, 1, 1).data;
        out[block] = { face: quad.f, uv: quad.uv, at: [x, y], px: [px[0], px[1], px[2], px[3]], tile: tileIndex, texture: pack.pack.textures[tileIndex] };
      }
      return out;
    })()`),
  });
  log('uvProbe', JSON.stringify(report.checks.at(-1).value).slice(0, 900));

  // Reload the library list into the store.
  await cdp.eval('__STARLIT__.useApp.getState().reloadLibrary()');
  await wait(500);
  await waitFor(cdp, 'document.querySelectorAll(".card").length > 0');
  report.checks.push({ name: 'cards', value: await cdp.eval('document.querySelectorAll(".card").length') });
  log('cards', report.checks.at(-1).value);

  // Wait for the background thumbnail baker to finish all cards.
  const baked = await waitFor(
    cdp,
    `(async () => { const list = await window.starlit.library.list(); return list.every((p) => p.thumb || p.mainMissing); })()`,
    60000,
  );
  log('thumbnails baked', baked);
  await wait(2500);
  report.checks.push({
    name: 'thumbRev',
    value: await cdp.eval(`(async () => {
      const list = await window.starlit.library.list();
      const withThumb = list.filter((p) => p.thumb);
      const stale = withThumb.filter((p) => p.thumbRev !== 3).map((p) => p.name);
      return JSON.stringify({ total: withThumb.length, stale });
    })()`),
  });
  log('thumbRev', JSON.stringify(report.checks.at(-1).value));
  report.checks.push({
    name: 'thumbLoad',
    value: await cdp.eval(`(async () => {
      const p = await window.starlit.library.list().then((l) => l.find((x) => x.thumb));
      if (!p) return { error: 'no thumb url' };
      const img = await new Promise((resolve) => {
        const el = new Image();
        el.onload = () => resolve({ ok: true, w: el.naturalWidth, h: el.naturalHeight });
        el.onerror = (e) => resolve({ ok: false, err: String(e?.type) });
        el.src = p.thumb;
      });
      let fetchOk = null;
      try {
        const res = await fetch(p.thumb);
        const blob = await res.blob();
        fetchOk = { status: res.status, bytes: blob.size, type: blob.type };
      } catch (e) {
        fetchOk = { error: String(e) };
      }
      return { url: p.thumb, img, fetchOk, dom: [...document.querySelectorAll('.card__thumb img')].map((i) => ({ src: i.getAttribute('src'), nw: i.naturalWidth })) };
    })()`),
  });
  log('thumbLoad', JSON.stringify(report.checks.at(-1).value).slice(0, 600));
  await cdp.shot(join(shotsDir, '01-library.png'));

  // Open the house (largest) card.
  await cdp.eval('document.querySelector(".card").click()');
  await waitFor(cdp, 'Boolean(document.querySelector(".detail"))');
  await wait(5000);
  const detailState = await cdp.eval(`JSON.stringify({
    title: document.querySelector('.detail h2')?.textContent,
    stats: document.querySelectorAll('.stat').length,
    canvas: Boolean(document.querySelector('.viewer canvas')),
    overlay: [...document.querySelectorAll('.viewer__loading')].map(e => e.textContent),
    blockRows: document.querySelectorAll('.block-row').length,
    hud: [...document.querySelectorAll('.viewer__pill')].map(e => e.textContent),
  })`);
  report.checks.push({ name: 'detail', value: JSON.parse(detailState) });
  log('detail', detailState);
  report.checks.push({
    name: 'tagDump',
    value: await cdp.eval(`(async () => {
      const id = __STARLIT__.useApp.getState().selectedId;
      const p = await window.starlit.library.get(id);
      const summary = [...document.querySelectorAll('.detail__body .tag-chip')].map((e) => e.textContent.trim());
      return { tags: p.tags, summary };
    })()`),
  });
  log('tagDump', JSON.stringify(report.checks.at(-1).value));
  await cdp.shot(join(shotsDir, '02-detail.png'));

  // 3x close-up of the canvas in the front view.
  await cdp.eval("[...document.querySelectorAll('.angle-btn')][1].click()");
  await wait(700);
  const frontBox = JSON.parse(
    await cdp.eval("(() => { const r = document.querySelector('.viewer').getBoundingClientRect(); return JSON.stringify({x:r.x,y:r.y,width:r.width,height:r.height}); })()"),
  );
  const frontShot = await cdp.send('Page.captureScreenshot', {
    format: 'png',
    clip: { ...frontBox, scale: 3 },
  });
  writeFileSync(join(shotsDir, '02c-front.png'), Buffer.from(frontShot.data, 'base64'));
  await cdp.eval("[...document.querySelectorAll('.angle-btn')][0].click()");
  await wait(400);

  // Pixel probe on the live WebGL canvas: read screen pixels so a lighting/UV
  // regression shows up as a number, not just a screenshot.
  report.checks.push({
    name: 'pixelProbe',
    value: await cdp.eval(`(async () => {
      const canvas = document.querySelector('.viewer canvas');
      if (!canvas) return { error: 'no canvas' };
      const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
      if (!gl) return { error: 'no webgl' };
      const w = gl.drawingBufferWidth;
      const h = gl.drawingBufferHeight;
      const read = (px, py) => {
        const buf = new Uint8Array(4);
        gl.readPixels(px, h - 1 - py, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, buf);
        return [buf[0], buf[1], buf[2], buf[3]];
      };
      return {
        size: [w, h],
        centre: read(Math.floor(w / 2), Math.floor(h / 2)),
        upper: read(Math.floor(w / 2), Math.floor(h * 0.3)),
        lower: read(Math.floor(w / 2), Math.floor(h * 0.72)),
      };
    })()`),
  });
  log('pixelProbe', JSON.stringify(report.checks.at(-1).value));

  // Texture integrity probe: the atlas must contain real pixels and every quad
  // must use a valid local UV footprint and atlas tile.
  report.checks.push({
    name: 'textureProbe',
    value: await cdp.eval(`(async () => {
      const pack = window.__STARLIT_PACK__;
      if (!pack) return { error: 'no pack' };
      const img = new Image();
      await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = pack.atlasDataUrl; });
      const canvas = document.createElement('canvas');
      canvas.width = img.width; canvas.height = img.height;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0);
      let nonEmpty = 0;
      for (let y = 4; y < img.height; y += 17) {
        for (let x = 4; x < img.width; x += 17) {
          const d = ctx.getImageData(x, y, 1, 1).data;
          if (d[3] > 8) nonEmpty += 1;
        }
      }
      let quads = 0;
      let badUv = 0;
      let badTile = 0;
      const textureCount = pack.pack.textures.length;
      for (const def of Object.values(pack.pack.blocks)) {
        for (const variant of def.v) {
          for (const q of variant.q) {
            quads += 1;
            if (q.t < 0 || q.t >= textureCount) badTile += 1;
            for (const [u, v] of q.uv) {
              if (u < -0.01 || u > 1.01 || v < -0.01 || v > 1.01) badUv += 1;
            }
          }
        }
      }
      return {
        atlas: [img.width, img.height],
        nonEmptySamples: nonEmpty,
        blocks: Object.keys(pack.pack.blocks).length,
        quads,
        badUv,
        badTile,
      };
    })()`),
  });
  log('textureProbe', JSON.stringify(report.checks.at(-1).value));

  // Screenshot the 3D canvas region.
  const rect = await cdp.eval(
    `(() => { const r = document.querySelector('.viewer').getBoundingClientRect(); return JSON.stringify({x:r.x,y:r.y,width:r.width,height:r.height}); })()`,
  );
  const box = JSON.parse(rect);
  const clipShot = await cdp.send('Page.captureScreenshot', {
    format: 'png',
    clip: { ...box, scale: 2 },
  });
  writeFileSync(join(shotsDir, '02b-viewer.png'), Buffer.from(clipShot.data, 'base64'));
  log('shot 02b-viewer.png');

  // Capture an angle screenshot into the gallery.
  await cdp.eval(
    `[...document.querySelectorAll('.angle-btn')].find(b => b.textContent.includes('俯瞰'))?.click()`,
  );
  await wait(700);
  await cdp.eval(
    `[...document.querySelectorAll('.viewer__hud-bottom button')].find(b => b.textContent.includes('截图'))?.click()`,
  );
  await wait(1500);
  const galleryCount = await cdp.eval(
    `(async () => (await window.starlit.library.get(document.querySelector('.detail h2').textContent ? __STARLIT__.useApp.getState().selectedId : ''))?.gallery?.length ?? -1)()`,
  );
  report.checks.push({ name: 'gallery', value: galleryCount });
  log('gallery shots', galleryCount);

  // Tags tab.
  await cdp.eval(`[...document.querySelectorAll('.detail__tab')].find(b => b.textContent.includes('标签')).click()`);
  await wait(500);
  await cdp.eval(`[...document.querySelectorAll('.tag-option')][3]?.click()`);
  await wait(800);
  report.checks.push({ name: 'tagOptions', value: await cdp.eval('document.querySelectorAll(".tag-option").length') });
  await cdp.shot(join(shotsDir, '03-tags.png'));

  // Versions tab.
  await cdp.eval(`[...document.querySelectorAll('.detail__tab')].find(b => b.textContent.includes('版本')).click()`);
  await wait(500);
  await cdp.shot(join(shotsDir, '04-versions.png'));
  report.checks.push({ name: 'versions', value: await cdp.eval('document.querySelectorAll(".version-item").length') });

  // Thumbnail cache populated?
  report.checks.push({
    name: 'thumbSaved',
    value: await cdp.eval(
      `(async () => { const id = __STARLIT__.useApp.getState().selectedId; const p = await window.starlit.library.get(id); return { thumb: p.thumb, gallery: p.gallery.length }; })()`,
    ),
  });
  log('thumb state', JSON.stringify(report.checks.at(-1).value));

  // Close detail and visit the other views.
  await cdp.eval('document.querySelector(".detail__header .icon-btn").click()');
  await wait(400);
  for (const [index, name] of [[2, '05-tag-config'], [1, '06-games'], [3, '07-settings']]) {
    await cdp.eval(`document.querySelectorAll('.titlebar__actions .icon-btn')[${index}].click()`);
    await wait(index === 1 ? 1800 : 800);
    await cdp.shot(join(shotsDir, `${name}.png`));
  }

  // Back to library and check list layout.
  await cdp.eval(`document.querySelectorAll('.titlebar__actions .icon-btn')[0].click()`);
  await wait(500);
  await cdp.eval(`document.querySelectorAll('.main__header-actions .icon-btn')[1]?.click()`);
  await wait(600);
  await cdp.shot(join(shotsDir, '08-list.png'));

  // Filtering: click the 红石 tab and expect zero cards.
  await cdp.eval(`[...document.querySelectorAll('.tabbar__tab')].find((b) => b.textContent.includes('红石')).click()`);
  await wait(700);
  const redstoneCards = await cdp.eval('document.querySelectorAll(".card").length');
  await cdp.eval(`[...document.querySelectorAll('.tabbar__tab')].find((b) => b.textContent.includes('全部')).click()`);
  await wait(500);
  report.checks.push({ name: 'redstoneFilter', value: redstoneCards });

  // Import dialog renders for a real file (the dedup path keeps the library intact).
  await cdp.eval(`__STARLIT__.useApp.getState().select(__STARLIT__.useApp.getState().projections[0].id)`);
  await wait(1200);
  await cdp.eval(`__STARLIT__.useApp.getState().openImport([${JSON.stringify(join(root, 'samples', samples[2]))}])`);
  await waitFor(cdp, 'Boolean(document.querySelector(".overlay .modal"))', 8000);
  await wait(400);
  report.checks.push({
    name: 'importDialog',
    value: await cdp.eval(`JSON.stringify({ title: document.querySelector('.overlay .modal h3')?.textContent, options: document.querySelectorAll('.overlay .tag-option').length, versionOption: !document.querySelectorAll('.overlay input[type=radio]')[1]?.disabled })`),
  });
  log('importDialog', report.checks.at(-1).value);
  await cdp.shot(join(shotsDir, '09-import.png'));
  await cdp.eval(`[...document.querySelectorAll('.overlay .modal__footer .btn')].find((b) => b.textContent.includes('取消')).click()`);
  await wait(400);

  // Version management round-trip through the bridge (add / restore / delete).
  report.checks.push({
    name: 'versionFlow',
    value: await cdp.eval(`(async () => {
      const list = await window.starlit.library.list();
      const target = list.find((p) => p.totalBlocks > 1000) ?? list[0];
      const before = target.versions.map((v) => (v.current ? '*' : '') + (v.note || v.path) + '@' + v.hash.slice(0, 6));
      const src = ${JSON.stringify(join(root, 'samples', samples[2]))};
      try {
        const afterAdd = await window.starlit.library.addVersion(target.id, src, { note: '自动验证版本' });
        const added = { before, versions: afterAdd.versions.map((v) => (v.current ? '*' : '') + (v.note || v.path) + '@' + v.hash.slice(0, 6)) };
        const older = afterAdd.versions.find((v) => !v.current);
        const restored = await window.starlit.library.restoreVersion(target.id, older.id);
        const afterRestore = { versions: restored.versions.length, hash: restored.hash.slice(0, 8) };
        const current = restored.versions.find((v) => v.current);
        return { added, afterRestore, currentNote: current?.note };
      } catch (err) {
        return { error: String(err) };
      }
    })()`),
  });
  log('versionFlow', JSON.stringify(report.checks.at(-1).value));

  report.checks.push({ name: 'consoleErrors', value: report.consoleErrors });
  log('console errors', report.consoleErrors.length ? report.consoleErrors.join(' | ') : 'none');
  cdp.close();
} catch (err) {
  report.error = err?.stack ?? String(err);
  log('FATAL', report.error);
} finally {
  writeFileSync(join(outDir, 'report.json'), JSON.stringify({ ...report, childLog }, null, 2));
  child.kill();
  await wait(600);
  process.exit(report.error ? 1 : 0);
}
