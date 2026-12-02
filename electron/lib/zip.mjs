/**
 * Minimal ZIP reader (central directory + stored/deflate entries).
 * Used to read a Minecraft client jar without extracting it.
 */
import { readFile } from 'node:fs/promises';
import { inflateRawSync, inflateSync } from 'node:zlib';

export class ZipArchive {
  /**
   * @param {Buffer} buffer
   */
  constructor(buffer) {
    this.buffer = buffer;
    this.entries = new Map();
    this.#readCentralDirectory();
  }

  static async open(path) {
    return new ZipArchive(await readFile(path));
  }

  #readCentralDirectory() {
    const buf = this.buffer;
    let eocd = -1;
    const min = Math.max(0, buf.length - 66_000);
    for (let i = buf.length - 22; i >= min; i -= 1) {
      if (buf.readUInt32LE(i) === 0x06054b50) {
        eocd = i;
        break;
      }
    }
    if (eocd < 0) throw new Error('不是有效的 zip/jar 文件（找不到中央目录）');
    const count = buf.readUInt16LE(eocd + 10);
    let offset = buf.readUInt32LE(eocd + 16);
    for (let i = 0; i < count; i += 1) {
      if (buf.readUInt32LE(offset) !== 0x02014b50) break;
      const method = buf.readUInt16LE(offset + 10);
      const compSize = buf.readUInt32LE(offset + 20);
      const size = buf.readUInt32LE(offset + 24);
      const nameLen = buf.readUInt16LE(offset + 28);
      const extraLen = buf.readUInt16LE(offset + 30);
      const commentLen = buf.readUInt16LE(offset + 32);
      const localOffset = buf.readUInt32LE(offset + 42);
      const name = buf.toString('utf8', offset + 46, offset + 46 + nameLen);
      this.entries.set(name, { method, compSize, size, localOffset });
      offset += 46 + nameLen + extraLen + commentLen;
    }
    if (this.entries.size === 0) throw new Error('jar 中没有任何文件');
  }

  has(name) {
    return this.entries.has(name);
  }

  names(prefix = '') {
    const out = [];
    for (const name of this.entries.keys()) {
      if (name.startsWith(prefix)) out.push(name);
    }
    return out;
  }

  /** @returns {Buffer | undefined} */
  read(name) {
    const entry = this.entries.get(name);
    if (!entry) return undefined;
    const buf = this.buffer;
    const lh = entry.localOffset;
    if (buf.readUInt32LE(lh) !== 0x04034b50) throw new Error(`zip 本地头损坏：${name}`);
    const nameLen = buf.readUInt16LE(lh + 26);
    const extraLen = buf.readUInt16LE(lh + 28);
    const start = lh + 30 + nameLen + extraLen;
    const raw = buf.subarray(start, start + entry.compSize);
    switch (entry.method) {
      case 0:
        return raw;
      case 8:
        return inflateRawSync(raw);
      default:
        throw new Error(`不支持的压缩方式 ${entry.method}：${name}`);
    }
  }

  readJson(name) {
    const raw = this.read(name);
    if (!raw) return undefined;
    let text = raw.toString('utf8').replace(/^\uFEFF/, '');
    // Mojang JSONs are plain JSON; this only guards against a BOM/comment.
    text = text.replace(/^\s*\/\/.*$/gm, '');
    return JSON.parse(text);
  }
}

/** Read an arbitrary PNG/DEFLATE payload (not used for zip entries). */
export function inflateAuto(raw) {
  try {
    return inflateSync(raw);
  } catch {
    return inflateRawSync(raw);
  }
}
