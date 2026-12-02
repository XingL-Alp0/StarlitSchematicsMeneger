import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';

export const md5 = (buf) => createHash('md5').update(buf).digest('hex');
export const shortHash = (s, len = 8) => createHash('md5').update(String(s)).digest('hex').slice(0, len);
export const newId = () => randomUUID();
export const nowStamp = () => new Date().toISOString();

/** Filesystem-safe file name (keeps CJK, strips separators and control chars). */
export function safeFileName(name, fallback = 'untitled') {
  const cleaned = String(name ?? '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .slice(0, 120);
  return cleaned.length > 0 ? cleaned : fallback;
}

export function ensureLitematicExt(name) {
  const base = safeFileName(name);
  return /\.litematic$/i.test(base) ? base : `${base}.litematic`;
}

export async function pathExists(p) {
  try {
    await stat(p);
    return true;
  } catch {
    return false;
  }
}

export async function statSafe(p) {
  try {
    return await stat(p);
  } catch {
    return undefined;
  }
}

export async function readJson(p, fallback = undefined) {
  try {
    const raw = await readFile(p, 'utf8');
    return JSON.parse(raw.replace(/^\uFEFF/, ''));
  } catch {
    return fallback;
  }
}

/** Atomic JSON write: write to a temp file then rename (with EPERM/EBUSY retry on Windows). */
export async function writeJson(p, value) {
  await mkdir(dirname(p), { recursive: true });
  const payload = `${JSON.stringify(value, null, 2)}\n`;
  let lastError;
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const tmp = join(dirname(p), `.${Date.now()}-${Math.random().toString(36).slice(2)}.tmp`);
    try {
      await writeFile(tmp, payload, 'utf8');
      await rename(tmp, p);
      return;
    } catch (err) {
      lastError = err;
      // Another process (antivirus, editor) may briefly hold the target open.
      if (!['EPERM', 'EBUSY', 'EACCES'].includes(err?.code)) break;
      await new Promise((r) => setTimeout(r, 40 * (attempt + 1)));
    }
  }
  throw lastError;
}

export async function writeJsonIfChanged(p, value) {
  const current = await readJson(p);
  const next = JSON.stringify(value, null, 2);
  if (current && JSON.stringify(current, null, 2) === next) return false;
  await writeJson(p, value);
  return true;
}

export async function writeFileAtomic(p, data) {
  await mkdir(dirname(p), { recursive: true });
  const tmp = join(dirname(p), `.${Date.now()}-${Math.random().toString(36).slice(2)}.tmp`);
  await writeFile(tmp, data);
  await rename(tmp, p);
}

export function uniqueId(existingIds, base) {
  if (!existingIds.has(base)) return base;
  let i = 2;
  while (existingIds.has(`${base}-${i}`)) i += 1;
  return `${base}-${i}`;
}

export function clamp(n, min, max) {
  return Math.min(max, Math.max(min, n));
}

export { existsSync };
