import { useEffect, useRef } from 'react';
import type { Projection } from '../types';
import type { ActivePackPayload } from '../bridge';
import { renderLodestoneThumbnail } from '../viewer/lodestoneViewer';
import { useApp } from '../store';

/**
 * Background thumbnail baker.
 *
 * A single sequential worker drains a module-level queue. Enqueuing is
 * idempotent, so list refreshes / re-renders never restart the worker.
 *
 * Thumbnails are rendered with Lodestone — the same engine the detail view
 * defaults to — straight from the `.litematic` bytes, so card art matches the
 * preview. Every thumbnail still records the active texture pack id, which marks
 * it stale when the user imports a new jar.
 */

const queue: string[] = [];
const queued = new Set<string>();
const attempted = new Set<string>();
let running = false;
let currentPackId: string | null = null;

export function resetThumbnailCache(packId: string | null) {
  attempted.clear();
  queued.clear();
  queue.length = 0;
  currentPackId = packId;
}

/**
 * Bumped whenever the mesh/lighting pipeline changes, so thumbnails baked by an
 * older build are re-rendered instead of showing stale (and possibly wrong)
 * images after an upgrade.
 */
export const RENDER_REV = 4;

export function isThumbStale(projection: Projection, packId: string | null): boolean {
  if (!projection.thumb) return false;
  if ((projection.thumbPack ?? null) !== packId) return true;
  return (projection.thumbRev ?? 0) !== RENDER_REV;
}

function enqueue(projection: Projection) {
  if (projection.mainMissing) return;
  if (!projection.thumb) {
    // nothing to render yet; still allowed to bake
  } else if (!isThumbStale(projection, currentPackId)) {
    return;
  }
  if (queued.has(projection.id) || attempted.has(projection.id)) return;
  queued.add(projection.id);
  queue.push(projection.id);
  void drain();
}

async function drain() {
  if (running) return;
  running = true;
  try {
    while (queue.length > 0) {
      const id = queue.shift()!;
      queued.delete(id);
      attempted.add(id);
      const state = useApp.getState();
      const projection = state.projections.find((p) => p.id === id);
      if (!projection) continue;
      const pack: ActivePackPayload | null = state.pack.active;
      if ((pack?.meta.id ?? null) !== currentPackId) {
        attempted.delete(id);
        queue.push(id);
        break;
      }
      try {
        const bytes = await window.starlit.library.rawFile(id);
        const dataUrl = await renderLodestoneThumbnail(bytes, { width: 720, height: 452 });
        await window.starlit.library.saveThumb(id, dataUrl, pack?.meta.id ?? null, RENDER_REV);
        const fresh = await window.starlit.library.get(id);
        useApp.setState({
          projections: useApp.getState().projections.map((p) => (p.id === id ? { ...p, ...fresh } : p)),
        });
      } catch (err) {
        console.warn(`[thumb] ${projection.name} 生成失败`, err);
      }
      await new Promise((r) => setTimeout(r, 40));
    }
  } finally {
    running = false;
  }
}

export function useThumbnailBaker(projections: Projection[], packId: string | null) {
  const first = useRef(true);
  useEffect(() => {
    if (first.current || packId !== currentPackId) {
      first.current = false;
      resetThumbnailCache(packId);
    }
    for (const projection of projections) enqueue(projection);
  }, [projections, packId]);
}
