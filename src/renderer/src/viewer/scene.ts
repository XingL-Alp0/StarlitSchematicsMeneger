import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { LitematicDoc } from '../types';
import type { ActivePackPayload } from '../bridge';
import {
  buildVolumeMesh,
  chooseResolution,
  createAtlasTexture,
  type BuiltVolume,
} from './volume';
import { registerPackColors } from '@shared/colors.js';

export interface ViewPreset {
  key: string;
  label: string;
  azimuth: number;
  elevation: number;
  ortho: boolean;
}

export const VIEW_PRESETS: ViewPreset[] = [
  { key: 'iso', label: '等轴', azimuth: 45, elevation: 30, ortho: true },
  { key: 'front', label: '正面', azimuth: 0, elevation: 8, ortho: true },
  { key: 'right', label: '右侧', azimuth: 90, elevation: 8, ortho: true },
  { key: 'back', label: '背面', azimuth: 180, elevation: 8, ortho: true },
  { key: 'left', label: '左侧', azimuth: 270, elevation: 8, ortho: true },
  { key: 'top', label: '俯视', azimuth: 0, elevation: 89, ortho: true },
  { key: 'high', label: '俯瞰', azimuth: 30, elevation: 55, ortho: false },
  { key: 'low', label: '虫视', azimuth: 60, elevation: 6, ortho: false },
];

const BG_TOP = 0x0b1220;
const BG_BOTTOM = 0x161f2f;

export class SceneViewer {
  readonly scene = new THREE.Scene();
  readonly camera: THREE.OrthographicCamera;
  readonly perspectiveCamera: THREE.PerspectiveCamera;
  readonly renderer: THREE.WebGLRenderer;
  readonly controls: OrbitControls;
  private volume: BuiltVolume | null = null;
  private ortho = true;
  private grid: THREE.Group;
  private pivot = new THREE.Group();
  private disposedScene = false;
  private fitDistance = 100;
  private rafId = 0;
  private autoRotate = false;
  private pack: ActivePackPayload | null = null;
  private atlasTexture: THREE.Texture | null = null;
  private needsFit = true;
  private loadingPack: Promise<void> | null = null;

  constructor(private canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: true,
      preserveDrawingBuffer: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    // The volume shader writes display-ready sRGB values itself, so disable all
    // three.js colour management (otherwise it would darken the output with a
    // second linear→sRGB encode).
    THREE.ColorManagement.enabled = false;
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    this.renderer.setClearColor(0x000000, 0);
    this.scene.fog = null;

    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, -20_000, 40_000);
    this.perspectiveCamera = new THREE.PerspectiveCamera(45, 1, 0.5, 40_000);
    this.camera.position.set(120, 90, 120);
    this.perspectiveCamera.position.set(120, 90, 120);

    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.09;
    this.controls.screenSpacePanning = true;
    this.controls.minZoom = 0.05;
    this.controls.maxZoom = 80;
    this.controls.rotateSpeed = 0.85;
    this.controls.zoomSpeed = 0.9;

    this.grid = this.buildGrid(4000);
    this.scene.add(this.grid);
    this.scene.add(this.pivot);

    this.loop();
    this.resize();
  }

  private buildGrid(extent: number) {
    const group = new THREE.Group();
    const gridHelper = new THREE.GridHelper(extent, 64, 0x2b3f57, 0x1d2b3d);
    gridHelper.name = 'grid';
    const mat = gridHelper.material as THREE.Material;
    mat.transparent = true;
    mat.opacity = 0.4;
    gridHelper.position.y = -0.02;
    group.add(gridHelper);

    const circle = new THREE.Mesh(
      new THREE.CircleGeometry(extent * 0.5, 64),
      new THREE.MeshBasicMaterial({ color: 0x0b1524, transparent: true, opacity: 0.5, depthWrite: false }),
    );
    circle.name = 'platform';
    circle.rotation.x = -Math.PI / 2;
    circle.position.y = -0.05;
    group.add(circle);
    return group;
  }

  /** Give the viewer the user's texture pack (atlas + block models). */
  async setPack(pack: ActivePackPayload | null) {
    if (this.pack?.meta.id === pack?.meta.id && this.atlasTexture) return;
    this.pack = pack;
    if (this.atlasTexture) {
      this.atlasTexture.dispose();
      this.atlasTexture = null;
    }
    if (!pack) {
      registerPackColors({});
      return;
    }
    registerPackColors(pack.pack.blockColors ?? {});
    this.atlasTexture = await createAtlasTexture(pack.atlasDataUrl);
  }

  async ensurePack(pack: ActivePackPayload | null) {
    if (!pack) {
      await this.setPack(null);
      return;
    }
    if (this.pack?.meta.id === pack.meta.id && this.atlasTexture) return;
    if (!this.loadingPack) this.loadingPack = this.setPack(pack).finally(() => { this.loadingPack = null; });
    await this.loadingPack;
  }

  setAutoRotate(on: boolean) {
    this.autoRotate = on;
    this.controls.autoRotate = on;
    this.controls.autoRotateSpeed = 1.4;
  }

  /**
   * Zoom in/out without the wheel. Orthographic cameras change `zoom`, the
   * perspective one dollies along the view direction.
   * @param {number} factor >1 zooms in
   */
  zoomBy(factor: number) {
    if (this.ortho) {
      const cam = this.camera;
      cam.zoom = THREE.MathUtils.clamp(cam.zoom * factor, 0.05, 80);
      cam.updateProjectionMatrix();
      return;
    }
    const cam = this.perspectiveCamera;
    const dir = new THREE.Vector3().subVectors(cam.position, this.controls.target);
    const distance = THREE.MathUtils.clamp(dir.length() / factor, 1, this.fitDistance * 20);
    cam.position.copy(this.controls.target).addScaledVector(dir.normalize(), distance);
    cam.updateProjectionMatrix();
    this.controls.update();
  }

  /** Reset zoom to "fit the model". */
  resetZoom() {
    this.camera.zoom = 1;
    this.camera.updateProjectionMatrix();
    this.fitToBox();
  }

  get isOrtho() {
    return this.ortho;
  }

  setProjection(ortho: boolean) {
    if (this.ortho === ortho) return;
    const dir = new THREE.Vector3().subVectors(this.controls.object.position, this.controls.target);
    const distance = dir.length() || this.fitDistance;
    dir.normalize();
    this.ortho = ortho;
    const cam = ortho ? this.camera : this.perspectiveCamera;
    cam.position.copy(this.controls.target).addScaledVector(dir, ortho ? Math.max(distance, this.fitDistance) : distance);
    cam.lookAt(this.controls.target);
    this.controls.object = cam;
    this.controls.update();
    this.fitToBox();
  }

  async load(doc: LitematicDoc, options: { resolution?: number } = {}) {
    this.clearVolume();
    const built = await buildVolumeMesh(doc, {
      resolution: options.resolution ?? chooseResolution(doc),
      pack: this.pack?.pack ?? null,
      atlas: this.atlasTexture ?? undefined,
    });
    this.volume = built;
    this.pivot.add(built.object);
    built.object.position.set(-built.frame.center.x, -built.frame.center.y, -built.frame.center.z);
    this.gridVisible(built);
    this.needsFit = true;
    return built.stats;
  }

  private gridVisible(built: BuiltVolume) {
    const extent = Math.max(built.size.x, built.size.z);
    const grid = this.grid.getObjectByName('grid');
    const platform = this.grid.getObjectByName('platform');
    if (grid) grid.scale.setScalar(Math.max(0.25, (extent * 2.4) / 4000));
    if (platform) platform.scale.setScalar(Math.max(0.3, (extent * 1.9) / 2000));
    // The model is translated so its framing centre sits on the origin; the
    // ground must follow the model's BOTTOM, otherwise it slices through tall
    // builds at mid-height.
    this.grid.position.y = -built.frame.center.y - 0.4;
  }

  clearVolume() {
    if (this.volume) {
      this.pivot.remove(this.volume.object);
      this.volume.dispose();
      this.volume = null;
    }
    while (this.pivot.children.length) this.pivot.remove(this.pivot.children[0]);
  }

  get volumeInfo() {
    return this.volume;
  }

  applyPreset(preset: ViewPreset) {
    const cam = preset.ortho ? this.camera : this.perspectiveCamera;
    this.ortho = preset.ortho;
    this.controls.object = cam;
    const az = THREE.MathUtils.degToRad(preset.azimuth);
    const el = THREE.MathUtils.degToRad(preset.elevation);
    const radius = Math.max(1, this.fitDistance);
    cam.position.set(
      Math.sin(az) * Math.cos(el) * radius,
      Math.sin(el) * radius,
      Math.cos(az) * Math.cos(el) * radius,
    );
    this.controls.target.set(0, 0, 0);
    cam.up.set(0, 1, 0);
    this.controls.update();
    this.fitToBox();
  }

  fitToBox(margin = 1.22) {
    const box = this.volume;
    const size = box ? box.size : new THREE.Vector3(16, 16, 16);
    // Frame on the robust (percentile) box, not the absolute extent.
    const radius = box ? Math.max(1, box.frame.radius) : Math.max(1, Math.hypot(size.x, size.y, size.z) / 2);
    this.fitDistance = radius * 3.2;
    const aspect = this.aspect();
    const cam = this.ortho ? this.camera : this.perspectiveCamera;
    const dir = new THREE.Vector3().subVectors(this.controls.object.position, this.controls.target);
    if (dir.lengthSq() < 1e-6) dir.set(1, 1, 1);
    dir.normalize();

    if (this.ortho) {
      const halfH = radius * margin;
      const halfW = halfH * aspect;
      this.camera.left = -halfW;
      this.camera.right = halfW;
      this.camera.top = halfH;
      this.camera.bottom = -halfH;
      this.camera.near = -this.fitDistance * 8;
      this.camera.far = this.fitDistance * 8;
      this.camera.updateProjectionMatrix();
      this.controls.object.position.copy(dir.multiplyScalar(this.fitDistance));
    } else {
      const fov = THREE.MathUtils.degToRad(this.perspectiveCamera.fov);
      const distance = (radius * margin) / Math.sin(fov / 2);
      this.perspectiveCamera.aspect = aspect;
      this.perspectiveCamera.near = Math.max(0.5, distance / 400);
      this.perspectiveCamera.far = distance * 8;
      this.perspectiveCamera.updateProjectionMatrix();
      this.controls.object.position.copy(dir.multiplyScalar(distance));
    }
    cam.position.copy(this.controls.object.position);
    this.controls.target.set(0, 0, 0);
    cam.lookAt(this.controls.target);
    this.controls.update();
    this.needsFit = false;
  }

  private aspect() {
    const w = this.canvas.clientWidth || 1;
    const h = this.canvas.clientHeight || 1;
    return w / h;
  }

  resize() {
    const w = Math.max(1, this.canvas.clientWidth);
    const h = Math.max(1, this.canvas.clientHeight);
    this.renderer.setSize(w, h, false);
    this.camera.updateProjectionMatrix();
    this.perspectiveCamera.aspect = w / h;
    this.perspectiveCamera.updateProjectionMatrix();
    if (this.needsFit) this.fitToBox();
  }

  renderNow() {
    const cam = this.ortho ? this.camera : this.perspectiveCamera;
    this.renderer.render(this.scene, cam);
  }

  toDataURL(): string {
    this.renderNow();
    return this.renderer.domElement.toDataURL('image/png');
  }

  loop = () => {
    if (this.disposedScene) return;
    this.rafId = requestAnimationFrame(this.loop);
    if (this.needsFit) this.fitToBox();
    this.controls.update();
    this.renderNow();
  };

  dispose() {
    this.disposedScene = true;
    cancelAnimationFrame(this.rafId);
    this.clearVolume();
    this.controls.dispose();
    this.atlasTexture?.dispose();
    this.atlasTexture = null;
    this.renderer.dispose();
    this.scene.clear();
  }
}

/** Render an off-screen thumbnail from a document. */
export async function renderThumbnail(
  doc: LitematicDoc,
  options: { width?: number; height?: number; preset?: ViewPreset; pack?: ActivePackPayload | null } = {},
): Promise<string> {
  const width = options.width ?? 640;
  const height = options.height ?? 420;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  canvas.style.cssText = `position:fixed;left:-10000px;top:0;width:${width}px;height:${height}px;pointer-events:none;`;
  document.body.appendChild(canvas);

  const viewer = new SceneViewer(canvas);
  try {
    viewer.resize();
    await viewer.ensurePack(options.pack ?? null);
    await viewer.load(doc);
    viewer.applyPreset(options.preset ?? VIEW_PRESETS[0]);
    viewer.fitToBox(1.18);
    viewer.renderNow();
    return viewer.toDataURL();
  } finally {
    viewer.dispose();
    canvas.remove();
  }
}
