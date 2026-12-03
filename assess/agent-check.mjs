/**
 * E2E check for the optional agent (OpenAI compatible) integration.
 *
 *   node assess/agent-check.mjs
 *
 * A tiny local server stands in for the chat endpoint, so the run exercises the
 * real key storage, the main-process fetch, the suggestion parser and the
 * 「AI 整理」 dialog without touching the network or spending tokens.
 */
import { spawn } from 'node:child_process';
import { appendFileSync, mkdirSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';

const require = createRequire(import.meta.url);
const electronPath = require('electron');
const root = resolve(import.meta.dirname, '..');
const outDir = join(root, 'verify-out/agent');
const userData = join(outDir, 'userdata');
const port = 9600 + Math.floor(Math.random() * 150);
const stubPort = port + 400;

rmSync(userData, { recursive: true, force: true });
mkdirSync(userData, { recursive: true });
mkdirSync(outDir, { recursive: true });

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/* ------------------------------------------------------------------ stub ---- */

const calls = [];
const server = createServer((req, res) => {
  let body = '';
  req.on('data', (chunk) => (body += chunk));
  req.on('end', () => {
    calls.push({ method: req.method, url: req.url, auth: req.headers.authorization ?? '', body: body.slice(0, 200) });
    console.log('[stub-req]', req.method, req.url);
    if (req.url?.endsWith('/chat/completions') && req.method === 'POST') {
      let payload = {};
      try {
        payload = JSON.parse(body);
      } catch {
        /* ignore */
      }
      const user = String(payload.messages?.at(-1)?.content ?? '');
      const isCabin = user.includes('森林小屋');
      const answer = {
        category: 'building',
        tags: {
          'building:placement': [isCabin ? 'interior' : 'exterior'],
          'building:color': isCabin ? ['color_brown', 'color_gray'] : ['color_gray', 'color_red'],
          'building:size': [isCabin ? 'size_medium' : 'size_small'],
          'building:design': ['nope_not_a_tag', isCabin ? 'wall_wood' : 'wall_stone'],
        },
        reason: isCabin ? '木质双层室内小屋' : '红石装置摆在室外',
      };
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          id: 'stub-1',
          model: 'stub-model',
          choices: [{ message: { role: 'assistant', content: JSON.stringify(answer) }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 100, completion_tokens: 40, total_tokens: 140 },
        }),
      );
      return;
    }
    res.writeHead(404, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: { message: 'not found' } }));
  });
});
await new Promise((res) => server.listen(stubPort, '127.0.0.1', res));
const stubBase = `http://127.0.0.1:${stubPort}/v1`;

/* -------------------------------------------------------------------- cdp --- */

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
      this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true }),
      new Promise((_, rej) => setTimeout(() => rej(new Error(`eval timeout: ${expression.slice(0, 60)}`)), timeout)),
    ]);
    if (res.exceptionDetails) throw new Error(res.exceptionDetails.exception?.description ?? res.exceptionDetails.text);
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

const samples = [join(root, 'samples/森林小屋___双层木屋.litematic'), join(root, 'samples/红石钟楼___可堆叠时钟.litematic')].filter(
  (p) => existsSync(p),
);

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
    return __STARLIT__.useApp.getState().projections.map((p) => ({ id: p.id, name: p.name }));
  })()`);
  console.log('[import]', JSON.stringify(imported));

  /* ---- key storage + connection test through the real main process ---- */
  const saved = await cdp.eval(`(async () => {
    const store = __STARLIT__.useApp.getState();
    await store.saveAgent({ baseUrl: ${JSON.stringify(stubBase)}, model: 'stub-model', apiKey: 'sk-stub-123' });
    const cfg = __STARLIT__.useApp.getState().config;
    const status = await window.starlit.agent.status();
    return { baseUrl: cfg.agent.baseUrl, model: cfg.agent.model, hasKey: cfg.agentKey === true, status };
  })()`);
  console.log('[settings]', JSON.stringify(saved));
  const tested = await cdp.eval(`(async () => {
    try {
      return { ok: true, res: await __STARLIT__.useApp.getState().testAgent() };
    } catch (err) {
      return { ok: false, error: String(err && err.message) };
    }
  })()`);
  console.log('[test]', JSON.stringify(tested));

  const leaked = await cdp.eval('JSON.stringify(__STARLIT__.useApp.getState().config).includes("sk-stub-123")');
  console.log('[leak]', JSON.stringify({ keyInRendererConfig: leaked }));

  /* ---- suggestion parsing against the real taxonomy ---- */
  const suggestion = await cdp.eval(`(async () => {
    const target = __STARLIT__.useApp.getState().projections.find((p) => p.name.includes('森林小屋'));
    return __STARLIT__.useApp.getState().suggestAgent(target.id);
  })()`);
  console.log('[suggest]', JSON.stringify(suggestion));

  /* ---- the dialog, clicked for real ---- */
  const ui = await cdp.eval(`(async () => {
    const store = __STARLIT__.useApp.getState();
    store.setView('library');
    store.setBatchMode(true);
    await new Promise((r) => setTimeout(r, 400));
    const cards = [...document.querySelectorAll('.card')];
    const btn = [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === '批量管理' || b.textContent.includes('退出批量'));
    const ai = [...document.querySelectorAll('button')].find((b) => b.textContent.includes('AI 整理'));
    // turn batch mode on through the toolbar if it is not already highlighted
    if (btn && btn.textContent.includes('批量管理')) btn.click();
    await new Promise((r) => setTimeout(r, 400));
    const selectAll = [...document.querySelectorAll('button')].find((b) => b.textContent.includes('全选当前'));
    selectAll?.click();
    await new Promise((r) => setTimeout(r, 400));
    const aiBtn = [...document.querySelectorAll('button')].find((b) => b.textContent.includes('AI 整理'));
    const enabled = aiBtn ? !aiBtn.disabled : false;
    aiBtn?.click();
    await new Promise((r) => setTimeout(r, 2500));
    const rows = document.querySelectorAll('.modal .chip').length;
    const cardsInModal = document.querySelectorAll('.modal .picker-row, .modal .agent-row, .modal .row--card').length;
    return { cards: cards.length, aiFound: Boolean(ai), enabled, rows, cardsInModal, modal: document.querySelectorAll('.modal').length };
  })()`);
  console.log('[dialog]', JSON.stringify(ui));
  await cdp.shot('agent-dialog.png');

  const applied = await cdp.eval(`(async () => {
    const buttons = [...document.querySelectorAll('.modal button')];
    const apply = buttons.find((b) => /应用|添加|确定/.test(b.textContent));
    const label = apply?.textContent.trim();
    apply?.click();
    for (let i = 0; i < 40; i += 1) {
      await new Promise((r) => setTimeout(r, 250));
      if (!document.querySelector('.modal')) break;
    }
    const list = __STARLIT__.useApp.getState().projections.map((p) => ({
      name: p.name,
      tags: Object.fromEntries(Object.entries(p.tags ?? {}).filter(([, ids]) => ids.length)),
    }));
    return { label, modalClosed: !document.querySelector('.modal'), list };
  })()`);
  console.log('[applied]', JSON.stringify(applied));
  await cdp.shot('agent-applied.png');

  await cdp.eval(`(async () => {
    __STARLIT__.useApp.getState().setView('settings');
    await new Promise((r) => setTimeout(r, 700));
    document.querySelector('.rail__scroll')?.scrollTo(0, 0);
  })()`);
  await cdp.shot('agent-settings.png');

  console.log('[stub]', JSON.stringify({ requests: calls.length, auth: calls[0]?.auth ?? '', last: calls.at(-1)?.url ?? '' }));
  console.log('[console errors]', JSON.stringify(cdp.errors.slice(-5)));
} finally {
  cdp?.close();
  child.kill();
  server.close();
}





