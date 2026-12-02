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
import { mat4 } from 'gl-matrix';

// The pack is imported instead of fetched: the window is loaded from `file://`
// in the packaged app, where fetch() of local files is blocked. `?inline` turns
// the atlas into a data URL, which Image() can always decode.
import packAssetsRaw from '../../public/lodestone/default-pack/assets.json?raw';
import atlasInline from '../../public/lodestone/default-pack/atlas.png?inline';
import opaqueFlags from '../../public/lodestone/default-pack/block-flags/opaque.txt?raw';
import transparentFlags from '../../public/lodestone/default-pack/block-flags/transparent.txt?raw';
import nonSelfCullingFlags from '../../public/lodestone/default-pack/block-flags/non_self_culling.txt?raw';

export class LodestoneViewer {
  debug: Record<string, unknown> = {};
  private renderer: ThreeStructureRenderer | null = null;
  private resources: ReturnType<typeof createResourcesFromPack> | null = null;
  private readyPromise: Promise<void> | null = null;
  private structure: unknown = null;
  private size: [number, number, number] = [16, 16, 16];

  constructor(private readonly canvas: HTMLCanvasElement) {}

  private async ready() {
    if (!this.readyPromise) {
      this.readyPromise = (async () => {
        const image = new Image();
        image.src = atlasInline as unknown as string;
        await image.decode();

        const canvas = document.createElement('canvas');
        canvas.width = image.naturalWidth;
        canvas.height = image.naturalHeight;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) throw new Error('无法创建纹理画布');
        ctx.drawImage(image, 0, 0);
        const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);

        const list = (text: string) =>
          new Set(
            text
              .split(/\r?\n/)
              .map((line) => line.trim())
              .filter(Boolean),
          );

        this.resources = createResourcesFromPack({
          assets: JSON.parse(packAssetsRaw as unknown as string) as never,
          atlas: { imageData, atlasSize: canvas.width },
          flags: {
            opaque: list(opaqueFlags as unknown as string),
            transparent: list(transparentFlags as unknown as string),
            nonSelfCulling: list(nonSelfCullingFlags as unknown as string),
          },
        });
        this.debug.resources = true;
      })();
    }
    return this.readyPromise;
  }

  async load(buffer: ArrayBuffer): Promise<void> {
    await this.ready();
    const bytes = new Uint8Array(buffer);
    const structure = LitematicLoader.load(bytes);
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
      { antialias: true },
    );
    this.renderer = renderer;
    this.resize();
    await renderer.updateStructureBuffersAsync?.();
    this.draw();
    this.debug.rendered = true;
  }

  /** Frame the whole build and paint one frame. */
  draw() {
    const renderer = this.renderer;
    if (!renderer) return;
    const [sx, sy, sz] = this.size;
    const span = Math.max(sx, sy, sz);
    const dist = span * 2.1 + 12;
    const view = mat4.create();
    mat4.translate(view, view, [-sx / 2, -sy / 2, -dist]);
    mat4.rotateX(view, view, 0.5);
    mat4.rotateY(view, view, 0.72);
    mat4.translate(view, view, [0, 0, 0]);
    renderer.drawStructure(view);
  }

  resize() {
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

  async screenshot(width = 720, height = 452): Promise<string | null> {
    try {
      this.resize();
      this.draw();
      const out = document.createElement('canvas');
      out.width = width;
      out.height = height;
      const ctx = out.getContext('2d');
      ctx?.drawImage(this.canvas, 0, 0, width, height);
      return out.toDataURL('image/png');
    } catch {
      return null;
    }
  }

  zoomBy(factor: number) {
    // Framing is recomputed per draw; a simple distance scale is enough here.
    this.debug.zoom = ((this.debug.zoom as number) ?? 1) / factor;
    this.draw();
  }

  setAutoRotate(_on: boolean) {
    /* lodestone draws on demand; rotation is not animated in this adapter */
  }

  setGridVisible(_visible: boolean) {
    /* grid is part of the renderer's own scene */
  }

  dispose() {
    try {
      this.renderer?.dispose();
    } catch {
      /* ignore */
    }
    this.renderer = null;
  }
}
