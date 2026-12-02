/**
 * Adapter around `schematic-renderer` (AGPL-3.0-only).
 *
 * The library owns the WebGL context, WASM mesh builder and resource-pack atlas,
 * so this module only bridges our data:
 *   - `.litematic` bytes (already read in the main process)
 *   - the user's client jar as a resource pack
 *   - camera presets / zoom / screenshot helpers used by our HUD
 *
 * It is loaded at runtime from `public/wasm-engine/` (see index.html's import
 * map) instead of being bundled: the library ships its own chunk graph, module
 * worker and `nucleation_bg.wasm`, and re-bundling them breaks the relative URLs
 * the worker uses — the schematic then stays at 0 meshes and nothing is drawn.
 */
import type { SchematicRenderer } from 'schematic-renderer';

export interface LibraryViewerOptions {
  backgroundColor?: number;
  onReady?: () => void;
}

type RendererConstructor = new (
  canvas: HTMLCanvasElement,
  schematicData: Record<string, unknown>,
  defaultResourcePacks: Record<string, () => Promise<Blob>>,
  options: Record<string, unknown>,
) => SchematicRenderer;

let enginePromise: Promise<RendererConstructor> | null = null;

/** Load the engine's own ESM entry once, resolved against the document base. */
function loadEngine(): Promise<RendererConstructor> {
  if (!enginePromise) {
    const url = new URL('wasm-engine/schematic-renderer/schematic-renderer.es.js', document.baseURI).href;
    enginePromise = import(/* @vite-ignore */ url).then((mod: { SchematicRenderer?: RendererConstructor }) => {
      if (!mod.SchematicRenderer) throw new Error('WASM 引擎入口缺少 SchematicRenderer 导出');
      return mod.SchematicRenderer;
    });
  }
  return enginePromise;
}

export class LibraryViewer {
  /** Diagnostic state, exposed on `window.__LIB_ENGINE__` while integrating. */
  debug: Record<string, unknown> = {};
  private renderer: SchematicRenderer | null = null;
  private ready: Promise<void> | null = null;
  private initDone: Promise<void> | null = null;
  private resolveInit: (() => void) | null = null;
  private pendingPacks: Array<Promise<Blob>> = [];
  private disposed = false;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly options: LibraryViewerOptions = {},
  ) {}

  /** Boot the engine once per canvas. */
  start(): Promise<void> {
    if (this.ready) return this.ready;
    (window as unknown as { __LIB_ENGINE__?: unknown }).__LIB_ENGINE__ = this.debug;
    (window as unknown as { __LIB_VIEWER__?: unknown }).__LIB_VIEWER__ = this;
    this.initDone = new Promise<void>((resolve) => {
      this.resolveInit = resolve;
    });
    this.ready = (async () => {
      const Renderer = await loadEngine();
      // The library builds its cubane atlas and materials during construction, so
      // the user's jar has to be passed in here. Adding a pack afterwards clears
      // the material registry and invalidates the mesh cache, leaving an already
      // built schematic with zero meshes (a blank canvas).
      const pending = this.pendingPacks.splice(0);
      const defaultPacks: Record<string, () => Promise<Blob>> = {};
      pending.forEach((promise, index) => {
        defaultPacks[`client-${index}.jar`] = () => promise;
      });
      this.renderer = new Renderer(this.canvas, {}, defaultPacks, {
        backgroundColor: this.options.backgroundColor ?? 0x0b1220,
        enableDragAndDrop: false,
        enableGizmos: false,
        enableInteraction: true,
        showGrid: true,
        showAxes: false,
        enableProgressBar: false,
        enableAutoOrbit: false,
        singleSchematicMode: true,
        animationOptions: undefined,
        postProcessingOptions: { enabled: true, enableGamma: true },
        // Keep the bundled sidebar out of the way; our own HUD drives the view.
        sidebarOptions: { enabled: false } as never,
        simulationOptions: { enableSimulation: false },
        wasmMeshBuilderOptions: { enabled: true },
        callbacks: {
          onRendererInitialized: () => {
            this.debug.initialized = true;
            this.resolveInit?.();
            this.options.onReady?.();
          },
          onSchematicLoaded: (name: string) => {
            this.debug.loaded = name;
          },
          onSchematicRendered: (name: string) => {
            this.debug.rendered = name;
          },
          onLoadingProgress: (_file: File, progress: number) => {
            this.debug.progress = progress;
          },
        },
      } as never);
      // Initialisation is asynchronous (WASM compile, workers, GPU context), so
      // wait for the callback instead of guessing a delay.
      await Promise.race([
        this.initDone,
        new Promise((resolve) => setTimeout(resolve, 8000)),
      ]);
    })();
    return this.ready;
  }

  /** Register the user's client jar as a resource pack. */
  addPack(blob: Blob) {
    const promise = Promise.resolve(blob);
    if (this.ready) {
      // Already constructed: the library rebuilds its atlas when a pack is added.
      void promise
        .then((bytes) => this.renderer?.addResourcePack(new File([bytes], 'client.jar')))
        .catch((err) => console.warn('[libraryViewer] resource pack rejected', err));
      return;
    }
    this.pendingPacks.push(promise);
  }

  /** Replace the shown schematic. */
  async load(name: string, buffer: ArrayBuffer): Promise<void> {
    await this.start();
    if (!this.renderer || this.disposed) return;
    const manager = this.renderer.schematicManager;
    if (!manager) throw new Error('渲染器未完成初始化');
    this.debug.hasManager = true;
    await manager.removeAllSchematics();
    this.debug.loading = name;
    try {
      await manager.loadSchematic(name, buffer, undefined, {
        onProgress: (p) => {
          this.debug.stage = p.stage;
          this.debug.stageProgress = p.progress;
        },
      });
      this.debug.loadResolved = true;
    } catch (err) {
      this.debug.loadError = err instanceof Error ? err.message : String(err);
      throw err;
    }
    this.debug.schematics = manager.schematics?.size ?? -1;
    this.debug.dimensions = manager.schematicRenderer?.getSchematicDimensions?.(name) ?? null;
    this.renderer.setCameraMode('isometric');
    this.renderer.cameraManager?.focusOnSchematics?.({ animationDuration: 0 });
    this.renderer.invalidate?.();
  }

  setProjection(mode: 'isometric' | 'perspective') {
    this.renderer?.setCameraMode(mode);
  }

  setAutoRotate(on: boolean) {
    this.renderer?.setAutoOrbit(on);
  }

  setGridVisible(visible: boolean) {
    this.renderer?.setGridVisible(visible);
  }

  /** RGBA data URL of the current view, used by the thumbnail baker. */
  async screenshot(width = 720, height = 452): Promise<string | null> {
    if (!this.renderer) return null;
    const blob = await this.renderer.takeScreenshot({ width, height, format: 'image/png' });
    return await new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
  }

  resize() {
    // The library listens to its own canvas size; nothing to do.
  }

  dispose() {
    this.disposed = true;
    try {
      this.renderer?.dispose();
    } catch {
      /* double dispose is harmless */
    }
    this.renderer = null;
  }
}
