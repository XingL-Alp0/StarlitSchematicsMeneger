/**
 * Lodestone engine adapter (MIT, https://github.com/mattzh72/lodestone).
 *
 * Renders a `.litematic` straight from its bytes with lodestone's own loader and
 * default resource pack (copied into `public/lodestone` at build time).
 */
import {
  LitematicLoader,
  ThreeStructureRenderer,
  createResourcesFromPack,
} from '@mattzh72/lodestone';
import type { BuildStats } from './volume';

// The pack is imported instead of fetched: the window is loaded from `file://`
// in the packaged app, where fetch() of local files is blocked. `?inline` turns
// the atlas into a data URL, which Image() can always decode.
import packAssetsRaw from '../../public/lodestone/default-pack/assets.json?raw';
import atlasInline from '../../public/lodestone/default-pack/atlas.png?inline';
import opaqueFlags from '../../public/lodestone/default-pack/block-flags/opaque.txt?raw';
import transparentFlags from '../../public/lodestone/default-pack/block-flags/transparent.txt?raw';
import nonSelfCullingFlags from '../../public/lodestone/default-pack/block-flags/non_self_culling.txt?raw';
import emissiveFlags from '../../public/lodestone/default-pack/block-flags/emissive.json?raw';

type Vec3 = [number, number, number];

export interface LoadProgress {
  phase: 'parse' | 'build';
  /** 0..1 within the phase */
  ratio: number;
}

/**
 * The renderer builds chunks through `chunkBuilder.updateStructureBuffersAsync`
 * but never forwards its `onProgress` hook, so wrap that method for the duration
 * of the load and translate chunk counts into a 0..1 ratio.
 */
function instrumentChunkProgress(
  renderer: ThreeStructureRenderer,
  onProgress: (progress: LoadProgress) => void,
): () => void {
  const builder = (renderer as unknown as {
    chunkBuilder?: {
      updateStructureBuffersAsync?: (options?: Record<string, unknown>) => Promise<void>;
    };
  }).chunkBuilder;
  if (!builder?.updateStructureBuffersAsync) return () => {};
  const original = builder.updateStructureBuffersAsync.bind(builder);
  builder.updateStructureBuffersAsync = (options: Record<string, unknown> = {}) =>
    original({
      ...options,
      onProgress: (done: number, total: number) => {
        onProgress({ phase: 'build', ratio: total > 0 ? done / total : 0 });
      },
    });
  return () => {
    builder.updateStructureBuffersAsync = original;
  };
}

const DEG = Math.PI / 180;

/** Default framing, matching the built-in engine's isometric preset. */
const DEFAULT_YAW = 45 * DEG;
const DEFAULT_PITCH = 30 * DEG;
/** lodestone's ThreeStructureRenderer uses a 70° vertical FOV. */
const FOV_DEG = 70;

/**
 * lodestone's loader expects gzip-compressed NBT. Some tools (and our own test
 * fixtures) write a bare NBT stream, which fails with "incorrect header check",
 * so gzip those on the fly.
 */
async function ensureGzip(bytes: Uint8Array): Promise<Uint8Array> {
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) return bytes;
  if (typeof CompressionStream === 'undefined') return bytes;
  const copy = new Uint8Array(bytes);
  const stream = new Blob([copy]).stream().pipeThrough(new CompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export class LodestoneViewer {
  debug: Record<string, unknown> = {};
  private renderer: ThreeStructureRenderer | null = null;
  private resources: ReturnType<typeof createResourcesFromPack> | null = null;
  private readyPromise: Promise<void> | null = null;
  private structure: unknown = null;
  private size: Vec3 = [16, 16, 16];
  private center: Vec3 = [8, 8, 8];
  private distance = 40;
  private fitDistance = 40;
  private yaw = DEFAULT_YAW;
  private pitch = DEFAULT_PITCH;
  private gridVisible = false;
  private autoRotate = false;
  private raf = 0;
  private dragging = false;
  private lastX = 0;
  private lastY = 0;
  private inputBound = false;
  private statsCache: BuildStats | null = null;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    /** Fixed viewport for off-screen thumbnails (CSS size is ignored). */
    private readonly fixedSize?: { width: number; height: number },
  ) {}

  private async ready() {
    if (!this.readyPromise) {
      this.readyPromise = (async () => {
        const image = new Image();
        image.src = atlasInline as unknown as string;
        await image.decode();

        // lodestone's TextureAtlas rejects non-power-of-two atlases, and the
        // shipped atlas is 2048x1248. Pad it onto a square canvas exactly like
        // lodestone's own loadDefaultPackResources() does.
        const side = Math.max(image.naturalWidth, image.naturalHeight);
        let atlasSize = 1;
        while (atlasSize < side) atlasSize <<= 1;

        const canvas = document.createElement('canvas');
        canvas.width = atlasSize;
        canvas.height = atlasSize;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) throw new Error('无法创建纹理画布');
        ctx.drawImage(image, 0, 0);
        const imageData = ctx.getImageData(0, 0, atlasSize, atlasSize);

        const list = (text: string) =>
          new Set(
            text
              .split(/\r?\n/)
              .map((line) => line.trim())
              .filter(Boolean),
          );

        this.resources = createResourcesFromPack({
          assets: JSON.parse(packAssetsRaw as unknown as string) as never,
          atlas: { imageData, atlasSize },
          flags: {
            opaque: list(opaqueFlags as unknown as string),
            transparent: list(transparentFlags as unknown as string),
            nonSelfCulling: list(nonSelfCullingFlags as unknown as string),
            emissive: JSON.parse(emissiveFlags as unknown as string),
          },
        });
        this.debug.resources = { atlasSize, padded: atlasSize !== image.naturalHeight };
      })();
    }
    return this.readyPromise;
  }

  async load(buffer: ArrayBuffer, options: { onProgress?: (progress: LoadProgress) => void } = {}): Promise<void> {
    await this.ready();
    const report = options.onProgress;
    report?.({ phase: 'parse', ratio: 0 });
    const bytes = await ensureGzip(new Uint8Array(buffer));
    const structure = LitematicLoader.load(bytes);
    report?.({ phase: 'parse', ratio: 1 });
    this.structure = structure;
    this.debug.loaded = true;

    const size = structure.getSize();
    this.size = [size[0], size[1], size[2]];
    this.debug.size = this.size;

    this.renderer?.dispose();
    const renderer = new ThreeStructureRenderer(
      this.canvas,
      structure as never,
      this.resources as never,
      // preserveDrawingBuffer keeps the canvas readable so screenshots and the
      // gallery capture are not blank.
      { antialias: true, preserveDrawingBuffer: true },
    );
    this.renderer = renderer;
    this.bindInput();
    this.resetView();
    this.resize();
    const restoreProgress = report ? instrumentChunkProgress(renderer, report) : () => {};
    try {
      await renderer.updateStructureBuffersAsync?.();
    } finally {
      restoreProgress();
    }
    report?.({ phase: 'build', ratio: 1 });
    this.draw();
    this.statsCache = this.computeStats();
    this.debug.rendered = true;
  }

  /** Frame the whole build with the default isometric angle. */
  resetView() {
    const [sx, sy, sz] = this.size;
    this.center = [sx / 2, sy / 2, sz / 2];
    // Fill the frame: the old `span * 2.1 + 12` left enormous margins, which made
    // thumbnails look like a speck in the middle. Fit the bounding sphere to the
    // 70° vertical FOV with a small safety margin instead.
    const radius = 0.5 * Math.hypot(sx, sy, sz);
    const fov = FOV_DEG * DEG;
    this.fitDistance = (radius / Math.tan(fov / 2)) * 1.25 + 1.5;
    this.distance = this.fitDistance;
    this.yaw = DEFAULT_YAW;
    this.pitch = DEFAULT_PITCH;
    this.draw();
  }

  /** Orbit to an azimuth/elevation preset, in degrees. */
  applyPreset(azimuthDeg: number, elevationDeg: number) {
    this.yaw = azimuthDeg * DEG;
    this.pitch = Math.max(-89, Math.min(89, elevationDeg)) * DEG;
    this.distance = this.fitDistance;
    this.draw();
  }

  draw() {
    const renderer = this.renderer;
    if (!renderer) return;
    const cos = Math.cos(this.pitch);
    const position: Vec3 = [
      this.center[0] + Math.sin(this.yaw) * cos * this.distance,
      this.center[1] + Math.sin(this.pitch) * this.distance,
      this.center[2] + Math.cos(this.yaw) * cos * this.distance,
    ];
    renderer.setCamera({ position, target: this.center, up: [0, 1, 0] });
    renderer.drawStructure();
    if (this.gridVisible) renderer.drawGrid();
  }

  resize() {
    if (this.fixedSize) {
      const { width, height } = this.fixedSize;
      this.canvas.width = width;
      this.canvas.height = height;
      this.renderer?.setViewport(0, 0, width, height, 1);
      this.draw();
      return;
    }
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const host = this.canvas.parentElement;
    const rect = host ? host.getBoundingClientRect() : { width: 0, height: 0 };
    const width = rect.width || this.canvas.clientWidth || this.canvas.width;
    const height = rect.height || this.canvas.clientHeight || this.canvas.height;
    if (!width || !height) return;
    this.canvas.width = Math.round(width * dpr);
    this.canvas.height = Math.round(height * dpr);
    this.renderer?.setViewport(0, 0, this.canvas.width, this.canvas.height, dpr);
    this.draw();
  }

  getStats(): BuildStats | null {
    return this.statsCache;
  }

  private computeStats(): BuildStats | null {
    const structure = this.structure as { getBlocks?: () => unknown[] } | null;
    if (!structure?.getBlocks) return null;
    const [sx, sy, sz] = this.size;
    const volume = sx * sy * sz;
    let visible = 0;
    // getBlocks() materialises every block; skip it for very large builds and
    // let the HUD show "—" instead of stalling the frame.
    if (volume <= 2_000_000) {
      try {
        visible = structure.getBlocks().length;
      } catch {
        visible = 0;
      }
    }
    return {
      visible,
      total: visible,
      resolution: 1,
      dims: { x: sx, y: sy, z: sz },
      min: { x: 0, y: 0, z: 0 },
      truncated: false,
      textured: true,
    };
  }

  zoomBy(factor: number) {
    const span = Math.max(this.size[0], this.size[1], this.size[2]);
    const min = span * 0.35 + 2;
    const max = this.fitDistance * 6;
    this.distance = Math.min(max, Math.max(min, this.distance / factor));
    this.draw();
  }

  setAutoRotate(on: boolean) {
    this.autoRotate = on;
    if (on) this.startLoop();
  }

  setGridVisible(on: boolean) {
    this.gridVisible = on;
    this.draw();
  }

  /** A PNG data URL of the current frame. */
  capture(width?: number, height?: number): string | null {
    try {
      this.resize();
      this.draw();
      const out = document.createElement('canvas');
      out.width = Math.max(1, width ?? this.canvas.width);
      out.height = Math.max(1, height ?? this.canvas.height);
      const ctx = out.getContext('2d');
      if (!ctx) return null;
      ctx.drawImage(this.canvas, 0, 0, out.width, out.height);
      return out.toDataURL('image/png');
    } catch {
      return null;
    }
  }

  dispose() {
    this.autoRotate = false;
    if (this.raf) {
      cancelAnimationFrame(this.raf);
      this.raf = 0;
    }
    this.unbindInput();
    try {
      this.renderer?.dispose();
    } catch {
      /* ignore */
    }
    this.renderer = null;
  }

  /* ---------------------------------------------------------------- */
  /* Interaction                                                       */
  /* ---------------------------------------------------------------- */

  private startLoop() {
    if (this.raf) return;
    const tick = () => {
      if (!this.autoRotate) {
        this.raf = 0;
        return;
      }
      this.yaw += 0.006;
      this.draw();
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }

  private bindInput() {
    if (this.inputBound) return;
    this.inputBound = true;
    this.canvas.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);
    this.canvas.addEventListener('wheel', this.onWheel, { passive: false });
  }

  private unbindInput() {
    if (!this.inputBound) return;
    this.inputBound = false;
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);
    this.canvas.removeEventListener('wheel', this.onWheel);
  }

  private onPointerDown = (event: PointerEvent) => {
    this.dragging = true;
    this.lastX = event.clientX;
    this.lastY = event.clientY;
  };

  private onPointerMove = (event: PointerEvent) => {
    if (!this.dragging) return;
    const dx = event.clientX - this.lastX;
    const dy = event.clientY - this.lastY;
    this.lastX = event.clientX;
    this.lastY = event.clientY;
    this.yaw -= dx * 0.008;
    this.pitch = Math.max(-1.5, Math.min(1.5, this.pitch + dy * 0.008));
    this.draw();
  };

  private onPointerUp = () => {
    this.dragging = false;
  };

  private onWheel = (event: WheelEvent) => {
    event.preventDefault();
    this.zoomBy(Math.exp(-event.deltaY * 0.0015));
  };
}

/**
 * Render a thumbnail off-screen with Lodestone, straight from the `.litematic`
 * bytes. Mirrors `renderThumbnail` in `scene.ts` but uses the default engine, so
 * card art matches what the detail view shows.
 */
export async function renderLodestoneThumbnail(
  buffer: ArrayBuffer,
  options: { width?: number; height?: number } = {},
): Promise<string> {
  const width = options.width ?? 960;
  const height = options.height ?? 600;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const viewer = new LodestoneViewer(canvas, { width, height });
  try {
    await viewer.load(buffer);
    // Let the structure buffers settle for one frame before grabbing pixels.
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    viewer.draw();
    const dataUrl = viewer.capture(width, height);
    if (!dataUrl) throw new Error('Lodestone 缩略图渲染失败');
    return dataUrl;
  } finally {
    viewer.dispose();
  }
}
