/**
 * Adapter around `schematic-renderer` (AGPL-3.0-only).
 *
 * The library owns the WebGL context, WASM mesh builder and resource-pack atlas,
 * so this module only bridges our data:
 *   - `.litematic` bytes (already read in the main process)
 *   - the user's client jar as a resource pack
 *   - camera presets / zoom / screenshot helpers used by our HUD
 */
import { SchematicRenderer } from 'schematic-renderer';

export interface LibraryViewerOptions {
  backgroundColor?: number;
  onReady?: () => void;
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
      this.renderer = new SchematicRenderer(this.canvas, {}, {}, {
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
      const packs = await Promise.all(this.pendingPacks);
      for (const blob of packs) {
        try {
          await this.renderer.addResourcePack(new File([blob], 'client.jar'));
        } catch (err) {
          console.warn('[libraryViewer] resource pack rejected', err);
        }
      }
    })();
    return this.ready;
  }

  /** Register the user's client jar as a resource pack. */
  addPack(blob: Blob) {
    this.pendingPacks.push(Promise.resolve(blob));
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
