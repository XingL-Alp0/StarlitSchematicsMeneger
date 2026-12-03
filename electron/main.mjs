import { app, BrowserWindow, dialog, ipcMain, Menu, protocol, shell, screen } from 'electron';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, readFile, stat } from 'node:fs/promises';
import { basename, extname, join, resolve } from 'node:path';
import { ConfigStore } from './lib/config.mjs';
import { LibraryService } from './lib/library.mjs';
import { GameScanner } from './lib/scanner.mjs';
import { TexturePackService } from './lib/packservice.mjs';
import { normaliseTagConfig, applySizeThresholds } from './lib/tags.mjs';
import { writeJson, md5 } from './lib/util.mjs';
import { matchLibraryItem } from './lib/match.mjs';
import * as agent from './lib/agent.mjs';
import { sanitiseBaseUrl } from '../src/shared/agent.js';

const isDev = !!process.env.VITE_DEV_SERVER_URL;
const DEV_URL = process.env.VITE_DEV_SERVER_URL;
const APP_ID = 'com.starlit.projectionmanager';

/**
 * Verification harness mode: `STARLIT_VERIFY=1 STARLIT_USER_DATA=<dir>` runs the
 * shipped bundles against a throwaway profile and exposes the services on
 * `globalThis.__STARLIT_VERIFY__` so the smoke test can drive them headlessly.
 */
const VERIFY = process.env.STARLIT_VERIFY === '1';
if (VERIFY && process.env.STARLIT_USER_DATA) {
  app.setPath('userData', process.env.STARLIT_USER_DATA);
}
if (VERIFY && process.env.STARLIT_CDP_PORT) {
  app.commandLine.appendSwitch('remote-debugging-port', process.env.STARLIT_CDP_PORT);
  app.commandLine.appendSwitch('remote-allow-origins', '*');
}

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'starlit-thumb',
    privileges: {
      standard: false,
      secure: true,
      supportFetchAPI: true,
      stream: true,
      bypassCSP: true,
      corsEnabled: true,
    },
  },
  {
    scheme: 'starlit-shot',
    privileges: {
      standard: false,
      secure: true,
      supportFetchAPI: true,
      stream: true,
      bypassCSP: true,
      corsEnabled: true,
    },
  },
]);

app.setAppUserModelId(APP_ID);

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) app.quit();

const config = new ConfigStore();
const library = new LibraryService(config);
const scanner = new GameScanner(config);
const texturePacks = new TexturePackService(config);

/** @type {BrowserWindow | null} */
let mainWindow = null;
/** Files passed on the command line / via the file association. */
let pendingFiles = [];
let windowState = { width: 1460, height: 920, x: undefined, y: undefined, maximized: false };

function windowStateFile() {
  return join(app.getPath('userData'), 'window-state.json');
}

function loadWindowState() {
  try {
    const raw = readFileSync(windowStateFile(), 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed.width === 'number') windowState = { ...windowState, ...parsed };
  } catch {
    /* first run */
  }
  // Validate against current displays.
  const displays = screen.getAllDisplays();
  const onScreen = displays.some((d) => {
    const b = d.bounds;
    return (
      typeof windowState.x === 'number' &&
      windowState.x >= b.x - 80 &&
      windowState.y >= b.y - 80 &&
      windowState.x < b.x + b.width - 100 &&
      windowState.y < b.y + b.height - 100
    );
  });
  if (!onScreen) {
    windowState.x = undefined;
    windowState.y = undefined;
  }
}

function saveWindowState() {
  if (!mainWindow) return;
  try {
    const bounds = mainWindow.getNormalBounds();
    writeJson(windowStateFile(), {
      ...bounds,
      maximized: mainWindow.isMaximized(),
    }).catch(() => {});
  } catch {
    /* window already destroyed */
  }
}

/* ------------------------------------------------------------------ */
/* Protocol handlers                                                   */
/* ------------------------------------------------------------------ */

function decodeSegment(segment) {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

async function servePng(rootDir, relativePath) {
  const root = resolve(rootDir);
  const target = resolve(root, ...relativePath.split('/').map(decodeSegment));
  if (!target.toLowerCase().startsWith(root.toLowerCase())) return new Response('forbidden', { status: 403 });
  try {
    const st = await stat(target);
    if (!st.isFile()) return new Response('not found', { status: 404 });
    const data = await readFile(target);
    return new Response(data, {
      status: 200,
      headers: { 'content-type': 'image/png', 'cache-control': 'no-cache' },
    });
  } catch {
    return new Response('not found', { status: 404 });
  }
}

/* ------------------------------------------------------------------ */
/* IPC helpers                                                         */
/* ------------------------------------------------------------------ */

function handle(channel, fn) {
  ipcMain.handle(channel, async (event, ...args) => {
    try {
      const data = await fn(event, ...args);
      return { ok: true, data };
    } catch (err) {
      console.error(`[ipc] ${channel}`, err);
      return { ok: false, error: err?.message ?? String(err) };
    }
  });
}

function registerIpc() {
  /* library ------------------------------------------------------- */
  handle('library:list', () => library.list().then((items) => items.map((i) => library.stripInfo(i))));
  handle('library:get', (_e, id) => library.get(id).then((i) => library.stripInfo(i)));
  handle('library:doc', (_e, id) => library.loadDoc(id));
  // Raw bytes of the current main file, for the WASM mesh builder.
  handle('library:rawFile', async (_e, id) => {
    const buf = await library.readMain(id);
    return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  });
  handle('library:import', (_e, paths, options) => importPaths(paths, options));
  handle('library:addVersion', async (_e, id, sourcePath, options = {}) => {
    const doc = await library.parseFile(sourcePath);
    const raw = await readFile(sourcePath);
    return library.addVersion(id, { sourcePath, raw, doc, hash: md5(raw), ...options });
  });
  handle('library:updateMeta', (_e, id, patch) => library.updateMeta(id, patch));
handle('library:backfillColors', (_e, options) => library.backfillColors(options ?? {}));
  handle('library:delete', (_e, id) => library.remove(id));
  handle('library:restoreVersion', (_e, id, versionId) => library.restoreVersion(id, versionId));
  handle('library:deleteVersion', (_e, id, versionId) => library.deleteVersion(id, versionId));
  handle('library:exportVersion', (_e, id, versionId) => pickSaveFileAndExport(id, versionId));
  handle('library:openFolder', (_e, id) => library.openInExplorer(id));
  handle('library:refresh', () => library.refreshAll());
  handle('library:duplicate', (_e, id) => library.duplicate(id));
  handle('library:saveThumb', (_e, id, dataUrl, packId, rev) => library.saveThumb(id, dataUrl, packId, rev));
  handle('library:saveShot', (_e, id, dataUrl, label) => library.saveGalleryShot(id, dataUrl, label));
  handle('library:deleteShot', (_e, id, name) => library.deleteGalleryShot(id, name));

  /* dialogs ------------------------------------------------------- */
  handle('dialog:openLitematic', async () => {
    const res = await dialog.showOpenDialog(mainWindow, {
      title: '选择投影文件',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Litematica 投影', extensions: ['litematic'] }],
    });
    return res.canceled ? [] : res.filePaths;
  });
  handle('dialog:openJar', async () => {
    const res = await dialog.showOpenDialog(mainWindow, {
      title: '选择 Minecraft 客户端 jar（例如 versions/26.3/26.3.jar）',
      properties: ['openFile'],
      filters: [{ name: 'Minecraft 客户端', extensions: ['jar'] }],
    });
    return res.canceled ? null : res.filePaths[0];
  });
  handle('dialog:selectFolder', async (_e, options = {}) => {
    const res = await dialog.showOpenDialog(mainWindow, {
      title: options.title ?? '选择文件夹',
      defaultPath: options.defaultPath,
      properties: ['openDirectory', 'createDirectory'],
    });
    return res.canceled ? null : res.filePaths[0];
  });
  handle('dialog:saveFile', async (_e, options = {}) => {
    const res = await dialog.showSaveDialog(mainWindow, {
      title: options.title ?? '保存文件',
      defaultPath: options.defaultPath,
      filters: options.filters ?? [{ name: 'Litematica 投影', extensions: ['litematic'] }],
    });
    return res.canceled ? null : res.filePath;
  });
  handle('shell:openPath', async (_e, path) => {
    if (!path) throw new Error('路径为空');
    await shell.openPath(path);
    return { ok: true };
  });
  handle('shell:showItem', (_e, path) => {
    shell.showItemInFolder(path);
    return { ok: true };
  });

  /* config -------------------------------------------------------- */
  const snapshot = async () => ({ ...config.snapshot(), agentKey: await agent.hasKey() });
  handle('config:get', snapshot);
  handle('config:update', (_e, patch) => config.update(patch).then(snapshot));
handle('agent:status', snapshot);
handle('agent:save', async (_e, settings) => {
  const patch = {};
  if (settings?.baseUrl !== undefined) patch.baseUrl = sanitiseBaseUrl(settings.baseUrl);
  if (settings?.model !== undefined) patch.model = String(settings.model).trim();
  if (Object.keys(patch).length > 0) await config.update({ agent: patch });
  if (settings?.apiKey !== undefined) await agent.saveKey(settings.apiKey);
  return snapshot();
});
handle('agent:clearKey', async () => {
  await agent.clearKey();
  return snapshot();
});
handle('agent:test', (_e, settings) => agent.testConnection({ ...config.data.agent, ...(settings ?? {}) }));
handle('agent:suggest', async (_e, id) => {
  const projection = await library.get(id);
  return agent.suggestForProjection(projection, config.data.tags, config.data.agent);
});
  handle('config:saveTags', async (_e, tags) => {
    const normalised = normaliseTagConfig(tags);
    await config.update({ tags: normalised });
    return config.snapshot();
  });
  handle('config:sizeThresholds', async (_e, thresholds) => {
    const next = applySizeThresholds(structuredClone(config.data.tags.categories), thresholds);
    const tags = { ...config.data.tags, sizeThresholds: thresholds, categories: next };
    await config.update({ tags: normaliseTagConfig(tags) });
    return config.snapshot();
  });
  handle('config:setLibraryRoot', async (_e, root) => {
    if (!root) throw new Error('目录无效');
    await mkdir(root, { recursive: true });
    await config.update({ libraryRoot: root });
    return config.snapshot();
  });
  handle('config:moveLibrary', async (_e, root) => library.moveLibrary(root));
  handle('config:revealData', async () => {
    await shell.openPath(app.getPath('userData'));
    return { ok: true };
  });

  /* games --------------------------------------------------------- */
  handle('games:detect', async () => {
    const { detectGameDirs } = await import('./lib/scanner.mjs');
    const detected = await detectGameDirs();
    const registered = new Set(config.data.gameDirs.map((d) => resolve(d.path).toLowerCase()));
    return {
      detected: detected.filter((d) => !registered.has(resolve(d.path).toLowerCase())),
      registered: config.data.gameDirs,
    };
  });
  handle('games:scan', (_e, force) => scanner.scanAll({ force }));
  handle('games:scanOne', (_e, path) => scanner.scanGameDir(path, { deep: true }));
  handle('games:add', (_e, path, label) => scanner.addGameDir(path, label));
  handle('games:remove', (_e, path) => scanner.removeGameDir(path));
  handle('games:importProject', async (_e, { gameDir, versionId, sourcePath, fileName, autoRename }) =>
    scanner.importToVersion({ gameDir, versionId, sourcePath, fileName, autoRename }));
  handle('games:importFromArchive', async (_e, { gameDir, versionId, projectionId, versionEntryId }) => {
    const info = await library.get(projectionId);
    const sourcePath = await library.versionFilePath(projectionId, versionEntryId ?? info.versions?.find((v) => v.current)?.id);
    return scanner.importToVersion({ gameDir, versionId, sourcePath, fileName: info.name });
  });
  handle('games:openFolder', (_e, path) => scanner.openFolder(path));
  /** Every schematic file of the enabled game versions, for the import dialog. */
  handle('games:libraryCandidates', (_e, options = {}) => scanner.scanLibraryCandidates(library, options));
  /** Import selected game schematic files into the projection library. */
  handle('games:importToLibrary', async (_e, payload = {}) => {
    const files = Array.isArray(payload.files) ? payload.files : [];
    if (files.length === 0) throw new Error('没有选择要导入的文件');
    const items = await library.list();
    const imported = [];
    const errors = [];
    for (const file of files) {
      if (!file?.path) continue;
      try {
        const raw = await readFile(file.path);
        const match = matchLibraryItem(items, { path: file.path, fileName: file.name, hash: md5(raw) });
        if (match && !match.same) {
          // The game file changed since it was imported: add it as a new version
          // of the existing projection instead of creating a duplicate.
          const info = await library.importFile(file.path, {
            intoId: match.item.id,
            note: '游戏目录更新',
          });
          imported.push(info);
          continue;
        }
        const info = await library.importFile(file.path, {
          origin: {
            kind: 'game',
            path: file.path,
            gameVersion: file.versionId ?? null,
            gameDir: file.gameDir ?? null,
            loader: file.loader ?? null,
            relativePath: file.relativePath ?? null,
          },
          mainCategory: payload.mainCategory,
          tags: payload.tags,
        });
        imported.push(info);
      } catch (err) {
        errors.push({ path: file.path, error: err?.message ?? String(err) });
      }
    }
    return { imported, errors };
  });

  /* texture packs ------------------------------------------------- */
  handle('pack:list', async () => ({ packs: await texturePacks.list(), active: await texturePacks.activeMeta() }));
  // Raw jar of the active pack, so the WASM renderer can build its own atlas.
  handle('pack:jarBytes', async () => {
    const meta = await texturePacks.activeMeta();
    if (!meta?.jarPath) return null;
    const buf = await readFile(meta.jarPath);
    return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  });

  handle('pack:active', async () => {
    const payload = await texturePacks.loadActive();
    if (!payload) return null;
    return {
      meta: payload.meta,
      atlasDataUrl: payload.atlasDataUrl,
      pack: payload.pack,
    };
  });
  handle('pack:import', async (event, jarPath, options = {}) => {
    const meta = await texturePacks.importJar(jarPath, {
      name: options.name,
      onProgress: (p) => {
        event.sender.send('pack:progress', p);
      },
    });
    const payload = await texturePacks.loadActive();
    return { meta, pack: payload?.pack ?? null, atlasDataUrl: payload?.atlasDataUrl ?? null };
  });
  handle('pack:setActive', async (_e, id) => {
    await texturePacks.setActive(id);
    return texturePacks.loadActive();
  });
  handle('pack:remove', async (_e, id) => texturePacks.remove(id));
  handle('pack:blockColors', () => texturePacks.blockColors());
  // Verification harness: import the jar named by env, bypassing the file dialog.
  handle('pack:importEnv', async () => {
    if (!VERIFY) throw new Error('仅验证模式可用');
    const jar = process.env.STARLIT_TEXTURE_JAR;
    if (!jar) throw new Error('未设置 STARLIT_TEXTURE_JAR');
    const meta = await texturePacks.importJar(jar, {});
    const payload = await texturePacks.loadActive();
    return { meta, pack: payload?.pack ?? null, atlasDataUrl: payload?.atlasDataUrl ?? null };
  });
  handle('games:parseFile', (_e, filePath) => library.parseFile(filePath));

  /* app ----------------------------------------------------------- */
  handle('app:launcherFiles', () => {
    const files = queuedLauncherFiles.length > 0 ? queuedLauncherFiles.splice(0) : lastLauncherBatch;
    return files;
  });
  handle('app:info', () => ({
    version: app.getVersion(),
    name: app.getName(),
    userData: app.getPath('userData'),
    isDev,
    platform: process.platform,
  }));
  handle('app:openExternal', async (_e, url) => {
    if (/^https?:\/\//i.test(url)) {
      await shell.openExternal(url);
      return { ok: true };
    }
    throw new Error('仅允许打开 http(s) 链接');
  });
  handle('app:minimize', () => mainWindow?.minimize());
  handle('app:toggleMaximize', () => {
    if (!mainWindow) return { maximized: false };
    if (mainWindow.isMaximized()) mainWindow.unmaximize();
    else mainWindow.maximize();
    return { maximized: mainWindow.isMaximized() };
  });
  handle('app:close', () => mainWindow?.close());
  handle('app:relaunch', () => {
    app.relaunch();
    app.exit(0);
  });
}

async function detectAndReturn() {
  return { detected: [], registered: config.data.gameDirs };
}

async function pickSaveFileAndExport(id, versionId) {
  const info = await library.get(id);
  const version = (info.versions ?? []).find((v) => v.id === versionId) ?? info.versions?.find((v) => v.current);
  const suggested = `${info.name}${version && !version.current ? `-${version.note ?? ''}` : ''}.litematic`.replace(/[\\/:*?"<>|]/g, '_');
  const res = await dialog.showSaveDialog(mainWindow, {
    title: '导出投影',
    defaultPath: join(app.getPath('documents'), suggested),
    filters: [{ name: 'Litematica 投影', extensions: ['litematic'] }],
  });
  if (res.canceled || !res.filePath) return { canceled: true };
  return library.exportVersion(id, versionId, res.filePath);
}

async function importPaths(paths, options = {}) {
  const results = [];
  const errors = [];
  const origins = options.origins && typeof options.origins === 'object' ? options.origins : null;
  const baseOptions = { ...options };
  delete baseOptions.origins;
  for (const p of paths) {
    try {
      const st = await stat(p);
      if (!st.isFile()) continue;
      const origin = origins?.[p] ?? baseOptions.origin;
      const info = await library.importFile(p, { ...baseOptions, origin });
      results.push(info);
    } catch (err) {
      errors.push({ path: p, error: err?.message ?? String(err) });
    }
  }
  return { imported: results, errors };
}
/* ------------------------------------------------------------------ */
/* Window                                                              */
/* ------------------------------------------------------------------ */

function createWindow() {
  loadWindowState();
  mainWindow = new BrowserWindow({
    width: windowState.width,
    height: windowState.height,
    x: windowState.x,
    y: windowState.y,
    minWidth: 1080,
    minHeight: 680,
    show: false,
    backgroundColor: '#0b1220',
    frame: false,
    titleBarStyle: 'hidden',
    titleBarOverlay: false,
    icon: join(app.getAppPath(), 'build', 'icon.png'),
    webPreferences: {
      preload: join(import.meta.dirname, '../preload/index.mjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      webSecurity: true,
      spellcheck: false,
    },
  });

  if (windowState.maximized) mainWindow.maximize();

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show();
    flushPendingFiles();
  });

  mainWindow.on('close', saveWindowState);
  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });

  if (isDev && DEV_URL) {
    mainWindow.loadURL(DEV_URL);
    mainWindow.webContents.openDevTools({ mode: 'detach' });
  } else {
    mainWindow.loadFile(join(import.meta.dirname, '../renderer/index.html'));
  }

  // Verification runs may drive the UI store through the CDP session.
  if (VERIFY) {
    mainWindow.webContents.on('did-finish-load', () => {
      mainWindow?.webContents.executeJavaScript('window.__STARLIT_DEBUG__ = true; Boolean(window.starlit)').catch(() => {});
    });
  }

  // Any file opened while the window is loading is queued.
  flushPendingFiles();
}

function flushPendingFiles() {
  if (!mainWindow || pendingFiles.length === 0) return;
  const files = pendingFiles.filter((f) => extname(f).toLowerCase() === '.litematic' && existsSync(f));
  pendingFiles = [];
  if (files.length === 0) return;
  queuedLauncherFiles.push(...files);
  lastLauncherBatch = [...files];
  const send = () => mainWindow?.webContents.send('app:file-open', files);
  if (mainWindow.webContents.isLoading()) mainWindow.webContents.once('did-finish-load', send);
  else send();
}

/**
 * Launcher files are kept in a queue that the renderer drains once during boot.
 * The push event and the pull queue together guarantee a double-clicked file is
 * never lost to a boot race, and a renderer reload can replay the last batch.
 */
const queuedLauncherFiles = [];
let lastLauncherBatch = [];

function collectCliFiles(argv) {
  const out = [];
  // Verification runs pass the path through the environment because CommandLineToArgvW
  // mangles non-ANSI paths in `process.argv`.
  if (VERIFY && process.env.STARLIT_OPEN_FILE) {
    const envPath = resolve(process.env.STARLIT_OPEN_FILE);
    if (extname(envPath).toLowerCase() === '.litematic' && existsSync(envPath)) out.push(envPath);
  }
  for (const arg of argv) {
    if (!arg || arg.startsWith('-')) continue;
    if (extname(arg).toLowerCase() === '.litematic' && existsSync(arg)) out.push(resolve(arg));
  }
  return [...new Set(out)];
}

function buildMenu() {
  const template = [
    {
      label: '文件',
      submenu: [
        {
          label: '导入投影…',
          accelerator: 'CmdOrCtrl+O',
          click: () => mainWindow?.webContents.send('menu:import'),
        },
        {
          label: '添加游戏目录…',
          click: () => mainWindow?.webContents.send('menu:add-game'),
        },
        { type: 'separator' },
        { label: '打开数据目录', click: () => shell.openPath(app.getPath('userData')) },
        { type: 'separator' },
        { role: 'quit', label: '退出' },
      ],
    },
    {
      label: '编辑',
      submenu: [
        { role: 'undo', label: '撤销' },
        { role: 'redo', label: '重做' },
        { type: 'separator' },
        { role: 'cut', label: '剪切' },
        { role: 'copy', label: '复制' },
        { role: 'paste', label: '粘贴' },
        { role: 'selectAll', label: '全选' },
      ],
    },
    {
      label: '视图',
      submenu: [
        { role: 'reload', label: '重新加载' },
        { role: 'toggleDevTools', label: '开发者工具' },
        { type: 'separator' },
        { role: 'resetZoom', label: '实际大小' },
        { role: 'zoomIn', label: '放大' },
        { role: 'zoomOut', label: '缩小' },
        { type: 'separator' },
        { role: 'togglefullscreen', label: '全屏' },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

/* ------------------------------------------------------------------ */
/* Lifecycle                                                           */
/* ------------------------------------------------------------------ */

app.on('second-instance', (_event, argv) => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
  pendingFiles.push(...collectCliFiles(argv));
  flushPendingFiles();
});

app.on('open-file', (event, filePath) => {
  event.preventDefault();
  if (extname(filePath).toLowerCase() === '.litematic') {
    pendingFiles.push(filePath);
    flushPendingFiles();
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});

(async () => {
  await app.whenReady();
  await config.load();
  await library.ensureDirs();
  pendingFiles = collectCliFiles(process.argv.slice(1));

  protocol.handle('starlit-thumb', async (request) => {
    const url = new URL(request.url);
    const rel = url.pathname.replace(/^\//, '');
    return servePng(library.thumbsRoot, rel || url.hostname);
  });

  protocol.handle('starlit-shot', async (request) => {
    const { pathname } = new URL(request.url);
    const segments = pathname.replace(/^\//, '').split('/').filter(Boolean).map(decodeSegment);
    const id = segments.shift();
    if (!id) return new Response('not found', { status: 404 });
    return servePng(join(library.savesRoot, id, 'gallery'), segments.join('/'));
  });

  registerIpc();
  buildMenu();
  createWindow();

  if (VERIFY) {
    globalThis.__STARLIT_VERIFY__ = {
      config,
      library,
      scanner,
      getWindow: () => mainWindow,
      userData: app.getPath('userData'),
    };
  }

  // Serve the block texture colours from the packaged resources when available.
  app.on('will-quit', saveWindowState);
})();


