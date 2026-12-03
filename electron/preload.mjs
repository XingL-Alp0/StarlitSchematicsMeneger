import { contextBridge, ipcRenderer, webUtils } from 'electron';

const invoke = async (channel, ...args) => {
  const res = await ipcRenderer.invoke(channel, ...args);
  if (!res || typeof res !== 'object') throw new Error('主进程无响应');
  if (!res.ok) throw new Error(res.error || '操作失败');
  return res.data;
};

const subscribe = (channel, cb) => {
  const listener = (_event, payload) => cb(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
};

const api = {
  library: {
    list: () => invoke('library:list'),
    get: (id) => invoke('library:get', id),
    doc: (id) => invoke('library:doc', id),
    rawFile: (id) => invoke('library:rawFile', id),
    import: (paths, options) => invoke('library:import', paths, options),
    addVersion: (id, sourcePath, options) => invoke('library:addVersion', id, sourcePath, options),
    updateMeta: (id, patch) => invoke('library:updateMeta', id, patch),
    backfillColors: (options) => invoke('library:backfillColors', options),
    remove: (id) => invoke('library:delete', id),
    restoreVersion: (id, versionId) => invoke('library:restoreVersion', id, versionId),
    deleteVersion: (id, versionId) => invoke('library:deleteVersion', id, versionId),
    exportVersion: (id, versionId) => invoke('library:exportVersion', id, versionId),
    openFolder: (id) => invoke('library:openFolder', id),
    refresh: () => invoke('library:refresh'),
    duplicate: (id) => invoke('library:duplicate', id),
    saveThumb: (id, dataUrl, packId, rev) => invoke('library:saveThumb', id, dataUrl, packId, rev),
    saveShot: (id, dataUrl, label) => invoke('library:saveShot', id, dataUrl, label),
    deleteShot: (id, name) => invoke('library:deleteShot', id, name),
    parseFile: (path) => invoke('games:parseFile', path),
  },
  dialog: {
    openLitematic: () => invoke('dialog:openLitematic'),
    openJar: () => invoke('dialog:openJar'),
    selectFolder: (options) => invoke('dialog:selectFolder', options),
    saveFile: (options) => invoke('dialog:saveFile', options),
  },
  shell: {
    openPath: (path) => invoke('shell:openPath', path),
    showItem: (path) => invoke('shell:showItem', path),
    openExternal: (url) => invoke('app:openExternal', url),
  },
  agent: {
    status: () => invoke('agent:status'),
    save: (settings) => invoke('agent:save', settings),
    clearKey: () => invoke('agent:clearKey'),
    test: (settings) => invoke('agent:test', settings),
    suggest: (id) => invoke('agent:suggest', id),
  },
  config: {
    get: () => invoke('config:get'),
    update: (patch) => invoke('config:update', patch),
    saveTags: (tags) => invoke('config:saveTags', tags),
    setSizeThresholds: (thresholds) => invoke('config:sizeThresholds', thresholds),
    setLibraryRoot: (root) => invoke('config:setLibraryRoot', root),
    moveLibrary: (root) => invoke('config:moveLibrary', root),
    revealData: () => invoke('config:revealData'),
  },
  games: {
    detect: () => invoke('games:detect'),
    scan: (force) => invoke('games:scan', force),
    scanOne: (path) => invoke('games:scanOne', path),
    add: (path, label) => invoke('games:add', path, label),
    remove: (path) => invoke('games:remove', path),
    importProject: (payload) => invoke('games:importProject', payload),
    importFromArchive: (payload) => invoke('games:importFromArchive', payload),
    libraryCandidates: (options) => invoke('games:libraryCandidates', options),
    importToLibrary: (payload) => invoke('games:importToLibrary', payload),
    openFolder: (path) => invoke('games:openFolder', path),
  },
  packs: {
    list: () => invoke('pack:list'),
    active: () => invoke('pack:active'),
    jarBytes: () => invoke('pack:jarBytes'),
    import: (jarPath, options) => invoke('pack:import', jarPath, options),
    setActive: (id) => invoke('pack:setActive', id),
    remove: (id) => invoke('pack:remove', id),
    blockColors: () => invoke('pack:blockColors'),
    importEnv: () => invoke('pack:importEnv'),
    onProgress: (cb) => subscribe('pack:progress', cb),
  },
  app: {
    info: () => invoke('app:info'),
    launcherFiles: () => invoke('app:launcherFiles'),
    minimize: () => invoke('app:minimize'),
    toggleMaximize: () => invoke('app:toggleMaximize'),
    close: () => invoke('app:close'),
    relaunch: () => invoke('app:relaunch'),
  },
  events: {
    onFileOpen: (cb) => subscribe('app:file-open', cb),
    onMenuImport: (cb) => subscribe('menu:import', cb),
    onMenuAddGame: (cb) => subscribe('menu:add-game', cb),
  },
  /** Electron 32+: resolve a dropped File to its absolute path. */
  getPathForFile: (file) => {
    try {
      return webUtils.getPathForFile(file);
    } catch {
      return '';
    }
  },
};

contextBridge.exposeInMainWorld('starlit', api);

