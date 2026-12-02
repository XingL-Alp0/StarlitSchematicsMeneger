import { gunzipSync } from 'node:zlib';

/** Inflate a gzip payload when needed (litematic files are gzip-compressed NBT). */
export function inflateIfNeeded(bytes) {
  if (!(bytes instanceof Uint8Array)) throw new TypeError('inflateIfNeeded 需要 Uint8Array');
  if (bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) {
    return new Uint8Array(gunzipSync(bytes));
  }
  return bytes;
}
