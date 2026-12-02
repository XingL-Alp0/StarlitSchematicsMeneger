import { readFileSync, writeFileSync } from 'node:fs';

const edit = (file, pairs) => {
  let s = readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  for (const [a, b] of pairs) {
    if (!s.includes(a)) throw new Error(`${file}: missing ${a.slice(0, 70)}`);
    s = s.split(a).join(b);
  }
  writeFileSync(file, s);
  console.log(`${file} patched`);
};

// --- 1. library service: raw bytes of the current main file ---------------
edit('electron/lib/library.mjs', [
  [
    `  /** Decode the current main.litematic of a projection. */`,
    `  /** Raw bytes of the current \`main.litematic\` (used by the WASM renderer). */
  async readMain(id) {
    const info = await this.get(id);
    if (!info) throw new Error('找不到这个投影');
    const file = join(this.root, 'saves', id, MAIN_FILE);
    const stat = await statSafe(file);
    if (!stat?.isFile()) throw new Error('投影主文件缺失');
    return readFile(file);
  }

  /** Decode the current main.litematic of a projection. */`,
  ],
]);

// --- 2. main: IPC handler -------------------------------------------------
edit('electron/main.mjs', [
  [
    `  handle('library:doc', (_e, id) => library.loadDoc(id));`,
    `  handle('library:doc', (_e, id) => library.loadDoc(id));
  handle('library:rawFile', async (_e, id) => (await library.readMain(id)).buffer.slice(
    (await library.readMain(id)).byteOffset,
    (await library.readMain(id)).byteOffset + (await library.readMain(id)).byteLength,
  ));`,
  ],
]);

// --- 3. preload bridge ----------------------------------------------------
edit('electron/preload.mjs', [
  [
    `  doc: (id) => invoke('library:doc', id),`,
    `  doc: (id) => invoke('library:doc', id),
  rawFile: (id) => invoke('library:rawFile', id),`,
  ],
]);
