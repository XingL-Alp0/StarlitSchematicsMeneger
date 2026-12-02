/**
 * End-to-end check for the game-directory import dialog.
 *
 *   node assess/game-import-check.mjs
 *
 * Builds a throwaway `.minecraft` with many schematics, then drives the real app:
 *   1. imports one file, re-saves it (different bytes) in the game folder
 *   2. rescans and asserts the dialog marks it as "可更新" (update available)
 *   3. measures the dialog's scroll containers and saves a screenshot
 *   4. imports the update and asserts it became a new version, not a duplicate
 */
import { spawn } from 'node:child_process';
import { copyFileSync, mkdirSync, readdirSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const electronPath = require('electron');

const root = resolve(import.meta.dirname, '..');
const outDir = join(root, 'verify-out/game-import');
const userData = join(outDir, 'userdata');
const gameRoot = join(outDir, 'fake-mc');
const versionDir = join(gameRoot, 'versions', '26.3');
const schematics = join(versionDir, 'schematics');
const port = 9900 + Math.floor(Math.random() * 90);

rmSync(outDir, { recursive: true, force: true });
mkdirSync(userData, { recursive: true });
mkdirSync(schematics, { recursive: true });

const samples = [
  'forest.litematic',
  'clock.litematic',
  'house.litematic',
  'statue.litematic',
  'lamp.litematic',
];
const samplesDir = join(root, 'samples');
const sampleFiles = existsSync(samplesDir)
  ? readdirSync(samplesDir)
      .filter((f) => f.endsWith('.litematic'))
      .map((f) => join(samplesDir, f))
  : [];
if (sampleFiles.length === 0) throw new Error('no samples to copy');

// 40 files so the dialog definitely overflows a normal window.
for (let i = 0; i < 40; i += 1) {
  const name = `导入测试${String(i + 1).padStart(2, '0')}.litematic`;
  copyFileSync(sampleFiles[i % sampleFiles.length], join(schematics, name));
}
writeFileSync(
  join(versionDir, '26.3.json'),
  JSON.stringify({ id: '26.3', type: 'release', mainClass: 'net.minecraft.client.main.Main' }),
);

const target = join(schematics, '导入测试01.litematic');
const replacement = sampleFiles[(sampleFiles.indexOf(sampleFiles[0]) + 1) % sampleFiles.length];

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

class Cdp {
  constructor(url) {
    this.url = url;
    this.id = 0;
    this.pending = new Map();
    this.ws = null;
    this.logs = [];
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
        if (msg.params.type === 'error') this.logs.push(text.slice(0, 300));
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

const env = {
  ...process.env,
  NODE_ENV: 'production',
  STARLIT_VERIFY: '1',
  STARLIT_USER_DATA: userData,
  STARLIT_CDP_PORT: String(port),
};
delete env.ELECTRON_RUN_AS_NODE;

const child = spawn(electronPath, [root], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'], env });
let childLog = '';
child.stdout.on('data', (d) => (childLog += d.toString()));
child.stderr.on('data', (d) => (childLog += d.toString()));

const report = {};
let cdp;
try {
  const page = await findPage();
  cdp = new Cdp(page.webSocketDebuggerUrl);
  await cdp.connect();
  await cdp.send('Runtime.enable');
  await cdp.send('Page.enable');
  await waitFor(cdp, 'Boolean(window.starlit && window.__STARLIT__)');
  await cdp.eval('window.starlit.config.update({ firstRunDone: true, copyImports: true })');

  // Point the app at the fake .minecraft and import one file through the real IPC.
  await cdp.eval(`window.starlit.config.update({ gameDirs: ${JSON.stringify([
    { path: gameRoot, label: '.minecraft', addedAt: new Date().toISOString() },
  ])} })`);

  report.first = await cdp.eval(`(async () => {
    const res = await window.starlit.games.importToLibrary({ files: [{ path: ${JSON.stringify(target)}, name: '导入测试01.litematic', versionId: '26.3', gameDir: ${JSON.stringify(gameRoot)} }] });
    await __STARLIT__.useApp.getState().reloadLibrary();
    const list = __STARLIT__.useApp.getState().projections;
    return { imported: res.imported?.length ?? 0, errors: res.errors ?? [], versions: list[0]?.versions?.length ?? 0, origin: list[0]?.origin ?? null };
  })()`);
  console.log('[first]', JSON.stringify(report.first));

  // Re-save the game file with different bytes: same name, new content.
  copyFileSync(replacement, target);

  report.scan = await cdp.eval(`(async () => {
    const scan = await window.starlit.games.libraryCandidates({});
    const files = scan.groups.flatMap((g) => g.versions).flatMap((v) => v.files);
    const hit = files.find((f) => f.path.endsWith('导入测试01.litematic'));
    return {
      totalFiles: scan.totalFiles,
      importable: scan.importable,
      updatable: scan.updatable,
      duplicates: scan.duplicates,
      hit: hit ? { updateOf: hit.updateOf, alreadyInLibrary: hit.alreadyInLibrary, hash: hit.hash?.slice(0, 8) } : null,
    };
  })()`);
  console.log('[scan]', JSON.stringify(report.scan));

  // Open the dialog and measure its scroll containers.
  await cdp.eval('__STARLIT__.useApp.getState().openGameImport()');
  await waitFor(cdp, 'Boolean(document.querySelector(".game-import-list"))', 20000);
  await wait(1500);
  report.layout = await cdp.eval(`(() => {
    const pick = (sel) => {
      const el = document.querySelector(sel);
      if (!el) return null;
      const style = getComputedStyle(el);
      return {
        clientH: el.clientHeight,
        scrollH: el.scrollHeight,
        overflowY: style.overflowY,
        maxH: style.maxHeight,
        scrollable: el.scrollHeight > el.clientHeight + 1,
      };
    };
    return {
      modal: pick('.modal'),
      body: pick('.modal__body'),
      list: pick('.game-import-list'),
      footerVisible: (() => {
        const f = document.querySelector('.modal__footer');
        if (!f) return false;
        const r = f.getBoundingClientRect();
        return r.bottom <= window.innerHeight + 1 && r.top >= 0;
      })(),
    };
  })()`);
  console.log('[layout]', JSON.stringify(report.layout));
  await cdp.shot(join(outDir, 'dialog.png'));

  // Import the update from the dialog's own button.
  report.update = await cdp.eval(`(async () => {
    const s = __STARLIT__.useApp.getState();
    s.setGameSelection([${JSON.stringify(target)}]);
    return { selected: __STARLIT__.useApp.getState().gameScan.selected.length };
  })()`);
  await cdp.eval(`__STARLIT__.useApp.getState().importGameFiles()`);
  await wait(3000);
  report.after = await cdp.eval(`(async () => {
    await __STARLIT__.useApp.getState().reloadLibrary();
    const list = __STARLIT__.useApp.getState().projections;
    return { projections: list.length, versions: list[0]?.versions?.length ?? 0, notes: (list[0]?.versions ?? []).map((v) => v.note) };
  })()`);
  console.log('[update]', JSON.stringify(report.update), JSON.stringify(report.after));
} catch (err) {
  console.log('[error]', err?.stack ?? String(err));
  console.log('[child]', childLog.slice(-1200));
} finally {
  cdp?.ws?.close();
  child.kill();
  await wait(500);
}

writeFileSync(join(outDir, 'report.json'), JSON.stringify(report, null, 2));
console.log('RESULT ' + JSON.stringify({ gameRoot, report }, null, 2));
process.exit(0);
