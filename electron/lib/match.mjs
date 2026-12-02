/**
 * Match a game-directory schematic file to the projection already in the library.
 *
 * A projection is linked to its game file by `origin.path` (written on import),
 * by a referenced `sourcePath`, or — for libraries imported before that field
 * existed — by its original file name. The caller then decides whether the bytes
 * changed (`same === false` means "update available").
 */

const normPath = (value) =>
  String(value ?? '')
    .replace(/\\/g, '/')
    .replace(/\/+$/, '')
    .toLowerCase();

/**
 * @param {Array<object>} items projections from `library.list()`
 * @param {{ path?: string, fileName?: string, hash?: string | null }} file
 * @returns {{ item: object, same: boolean } | null}
 */
export function matchLibraryItem(items, { path, fileName, hash } = {}) {
  const list = Array.isArray(items) ? items : [];
  const key = normPath(path);
  const name = String(fileName ?? '').toLowerCase();

  const byPath = key
    ? list.find((item) => normPath(item.origin?.path) === key || normPath(item.sourcePath) === key)
    : undefined;

  const candidate =
    byPath ??
    (name
      ? list.find((item) => String(item.originalName ?? '').toLowerCase() === name) ??
        list.find((item) => `${item.name}.litematic`.toLowerCase() === name)
      : undefined);

  if (!candidate) return null;
  return { item: candidate, same: Boolean(hash) && candidate.hash === hash };
}
