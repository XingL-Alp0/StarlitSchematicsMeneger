import { useEffect, useRef, useState } from 'react';
import { LibraryViewer } from '../viewer/libraryViewer';
import { LodestoneViewer } from '../viewer/lodestoneViewer';
import { Icon } from './Icon';
import { SceneViewer, VIEW_PRESETS, type ViewPreset } from '../viewer/scene';
import type { LitematicDoc } from '../types';
import type { BuildStats } from '../viewer/volume';
import { compactNumber } from '../lib/format';
import { useApp } from '../store';

type Engine = 'custom' | 'library' | 'lodestone';

const ENGINES: Array<{ key: Engine; label: string; title: string }> = [
  { key: 'custom', label: '内置', title: '内置体素引擎（默认，支持贴图包）' },
  { key: 'library', label: 'WASM', title: 'schematic-renderer（WASM，需要客户端 jar）' },
  { key: 'lodestone', label: 'Lodestone', title: 'Lodestone（MIT，自带默认资源包）' },
];

interface Props {
  doc: LitematicDoc | null;
  loading?: boolean;
  onCapture?: (dataUrl: string, label: string) => void;
  onReady?: (dataUrl: string) => void;
}

export function Viewer({ doc, loading, onCapture, onReady }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const viewerRef = useRef<SceneViewer | null>(null);
  const [stats, setStats] = useState<BuildStats | null>(null);
  const [preset, setPreset] = useState('iso');
  const [autoRotate, setAutoRotate] = useState(false);
  const [building, setBuilding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const activePack = useApp((s) => s.pack.active);
  const packId = activePack?.meta.id ?? null;
  const [fullscreen, setFullscreen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const libCanvasRef = useRef<HTMLCanvasElement>(null);
  const lodestoneCanvasRef = useRef<HTMLCanvasElement>(null);
  const hostRef = useRef<LibraryViewer | null>(null);
  const lodestoneRef = useRef<LodestoneViewer | null>(null);
  const engine = useApp((s) => s.engine) as Engine;
  const setEngine = useApp((s) => s.setEngine);
  // Kept in a ref so a new callback identity never re-runs a (heavy) engine load.
  const onReadyRef = useRef(onReady);
  useEffect(() => {
    onReadyRef.current = onReady;
  }, [onReady]);

  /* ---------------------------------------------------------------- */
  /* Lodestone (MIT): renders straight from the .litematic bytes.      */
  /* ---------------------------------------------------------------- */
  useEffect(() => {
    if (engine !== 'lodestone') {
      lodestoneRef.current?.dispose();
      lodestoneRef.current = null;
      return;
    }
    const canvas = lodestoneCanvasRef.current;
    if (!canvas) return;
    const viewer = new LodestoneViewer(canvas);
    lodestoneRef.current = viewer;
    let cancelled = false;
    setError(null);
    setBuilding(true);
    void (async () => {
      try {
        const id = useApp.getState().selectedId;
        if (!id || cancelled) {
          if (!cancelled) setBuilding(false);
          return;
        }
        const bytes = await window.starlit.library.rawFile(id);
        if (cancelled) return;
        await viewer.load(bytes);
        if (cancelled) return;
        // The panel may still be animating in, so size once now and once after
        // layout settles — a 0-sized viewport would silently draw nothing.
        viewer.resize();
        requestAnimationFrame(() => {
          if (cancelled) return;
          viewer.resize();
          setStats(viewer.getStats());
          setBuilding(false);
          const shot = viewer.capture(720, 452);
          if (shot) onReadyRef.current?.(shot);
        });
      } catch (err) {
        if (cancelled) return;
        setBuilding(false);
        setError(err instanceof Error ? err.message : String(err));
      }
    })();
    const onResize = () => viewer.resize();
    window.addEventListener('resize', onResize);
    const watchdog = window.setTimeout(() => {
      if (cancelled) return;
      if (!(viewer.debug as { rendered?: boolean }).rendered) {
        useApp.getState().toast('error', 'Lodestone 引擎未能出图，已切回内置引擎');
        setEngine('custom');
      }
    }, 12000);
    const lodestoneRO = new ResizeObserver(() => viewer.resize());
    if (canvas.parentElement) lodestoneRO.observe(canvas.parentElement);
    return () => {
      cancelled = true;
      window.removeEventListener('resize', onResize);
      window.clearTimeout(watchdog);
      lodestoneRO.disconnect();
      viewer.dispose();
      lodestoneRef.current = null;
    };
  }, [engine, doc, setEngine]);

  /* ---------------------------------------------------------------- */
  /* WASM engine (schematic-renderer) owns its own canvas + loop.      */
  /* ---------------------------------------------------------------- */
  useEffect(() => {
    if (engine !== 'library') {
      hostRef.current?.dispose();
      hostRef.current = null;
      return;
    }
    const canvas = libCanvasRef.current;
    if (!canvas) return;
    const host = new LibraryViewer(canvas, { backgroundColor: 0x0b1220 });
    hostRef.current = host;
    let cancelled = false;
    setError(null);
    void (async () => {
      try {
        const jar = await window.starlit.packs.jarBytes();
        if (jar && !cancelled) host.addPack(new Blob([jar]));
        const id = useApp.getState().selectedId;
        if (!id || cancelled) return;
        const bytes = await window.starlit.library.rawFile(id);
        if (!cancelled) await host.load(id, bytes);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      }
    })();
    // Safety net: if the WASM engine cannot produce a frame (missing pack,
    // blocked worker, unsupported GPU), fall back to the built-in renderer so
    // the window never stays empty.
    const watchdog = window.setTimeout(() => {
      if (cancelled) return;
      const ok = Boolean((host.debug as { rendered?: string }).rendered);
      if (!ok) {
        useApp.getState().toast('error', '新渲染引擎未能出图，已切回内置引擎');
        setEngine('custom');
      }
    }, 15000);

    return () => {
      cancelled = true;
      window.clearTimeout(watchdog);
      host.dispose();
      hostRef.current = null;
    };
  }, [engine, doc, packId, setEngine]);

  // Fullscreen on the viewer container keeps the same WebGL context alive.
  useEffect(() => {
    const onChange = () => {
      const isFs = document.fullscreenElement === wrapRef.current;
      setFullscreen(isFs);
      // Give the browser a frame to apply the new size, then refit.
      requestAnimationFrame(() => {
        viewerRef.current?.resize();
        viewerRef.current?.fitToBox();
        lodestoneRef.current?.resize();
      });
    };
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  const toggleFullscreen = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await wrapRef.current?.requestFullscreen();
    } catch {
      /* the browser may refuse without a user gesture; ignore */
    }
  };

  /* ---------------------------------------------------------------- */
  /* Built-in engine: own canvas, rebuilt whenever it becomes active.  */
  /* ---------------------------------------------------------------- */
  useEffect(() => {
    if (engine !== 'custom') {
      viewerRef.current?.dispose();
      viewerRef.current = null;
      return;
    }
    const canvas = canvasRef.current;
    if (!canvas) return;
    setError(null);
    let viewer: SceneViewer;
    try {
      viewer = new SceneViewer(canvas);
    } catch (err) {
      setError((err as Error).message);
      return;
    }
    viewerRef.current = viewer;
    const onResize = () => viewer.resize();
    window.addEventListener('resize', onResize);
    const ro = new ResizeObserver(() => viewer.resize());
    if (canvas.parentElement) ro.observe(canvas.parentElement);
    return () => {
      window.removeEventListener('resize', onResize);
      ro.disconnect();
      viewer.dispose();
      viewerRef.current = null;
    };
  }, [engine]);

  useEffect(() => {
    if (engine !== 'custom') return;
    const viewer = viewerRef.current;
    if (!viewer || !doc) return;
    let cancelled = false;
    setBuilding(true);
    setError(null);
    (async () => {
      try {
        await viewer.ensurePack(activePack ?? null);
        if (cancelled) return;
        const s = await viewer.load(doc);
        if (cancelled) return;
        setStats(s);
        viewer.applyPreset(VIEW_PRESETS[0]);
        setPreset('iso');
        setBuilding(false);
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            if (cancelled) return;
            try {
              onReadyRef.current?.(viewer.toDataURL());
            } catch {
              /* ignore capture failures */
            }
          });
        });
      } catch (err) {
        if (cancelled) return;
        setBuilding(false);
        setError((err as Error).message);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [engine, doc, packId]);

  const switchEngine = (next: Engine) => {
    if (next === engine) return;
    setError(null);
    setStats(null);
    setPreset('iso');
    setAutoRotate(false);
    setEngine(next);
  };

  const applyPreset = (p: ViewPreset) => {
    if (engine === 'lodestone') {
      lodestoneRef.current?.applyPreset(p.azimuth, p.elevation);
      setPreset(p.key);
      return;
    }
    const viewer = viewerRef.current;
    if (!viewer) return;
    viewer.applyPreset(p);
    setPreset(p.key);
  };

  const toggleAutoRotate = () => {
    const next = !autoRotate;
    setAutoRotate(next);
    if (engine === 'lodestone') lodestoneRef.current?.setAutoRotate(next);
    else viewerRef.current?.setAutoRotate(next);
  };

  const zoomBy = (factor: number) => {
    if (engine === 'lodestone') lodestoneRef.current?.zoomBy(factor);
    else viewerRef.current?.zoomBy(factor);
  };

  const resetView = () => {
    if (engine === 'lodestone') {
      lodestoneRef.current?.resetView();
      setPreset('iso');
      return;
    }
    viewerRef.current?.fitToBox();
    applyPreset(VIEW_PRESETS[0]);
  };

  const capture = () => {
    if (!onCapture) return;
    const label = VIEW_PRESETS.find((p) => p.key === preset)?.label ?? preset;
    if (engine === 'lodestone') {
      const url = lodestoneRef.current?.capture(1280, 800);
      if (url) onCapture(url, label);
      return;
    }
    const viewer = viewerRef.current;
    if (!viewer) return;
    onCapture(viewer.toDataURL(), label);
  };

  const busy = loading || building;

  return (
    <div>
      <div className="viewer" ref={wrapRef}>
        {engine === 'custom' ? <canvas ref={canvasRef} /> : null}
        {engine === 'library' ? <canvas ref={libCanvasRef} className="viewer__library" /> : null}
        {engine === 'lodestone' ? (
          <canvas ref={lodestoneCanvasRef} className="viewer__library" />
        ) : null}
        {busy ? (
          <div className="viewer__loading">
            <Icon name="refresh" size={20} className="spin" />
            <span>{loading ? '正在解析投影…' : '正在生成体素模型…'}</span>
          </div>
        ) : null}
        {error ? (
          <div className="viewer__loading" style={{ color: 'var(--danger)' }}>
            <Icon name="alert" size={18} />
            <span>{error}</span>
          </div>
        ) : null}

        <div className="viewer__hud">
          <div className="viewer__hud-top">
            <span className="viewer__pill">
              <Icon name="box" size={10} />
              {stats ? `${stats.dims.x}×${stats.dims.y}×${stats.dims.z}` : '—'}
            </span>
            <span className="viewer__pill">
              <Icon name="cube" size={10} />
              {stats && stats.visible > 0 ? compactNumber(stats.visible) : '—'}
              {stats?.truncated ? <span style={{ color: 'var(--gold)' }}>·采样</span> : null}
            </span>
            {stats && stats.resolution > 1 ? (
              <span className="viewer__pill" style={{ color: 'var(--gold)' }}>
                1/{stats.resolution} 精度
              </span>
            ) : null}
            <div className="viewer__engines" role="group" aria-label="渲染引擎">
              {ENGINES.map((item) => (
                <button
                  key={item.key}
                  className={engine === item.key ? 'is-on' : ''}
                  title={item.title}
                  onClick={() => switchEngine(item.key)}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>
          <div className="viewer__hud-bottom">
            <div className="viewer__toolbar">
              <button
                className={autoRotate ? 'is-on' : ''}
                title="自动旋转"
                onClick={toggleAutoRotate}
              >
                <Icon name="rotate" size={13} />
              </button>
              <button title="放大" onClick={() => zoomBy(1.35)}>
                <Icon name="plus" size={13} />
              </button>
              <button title="缩小" onClick={() => zoomBy(1 / 1.35)}>
                <Icon name="minus" size={13} />
              </button>
              <button
                title={fullscreen ? '退出全屏 (Esc)' : '全屏预览'}
                className={fullscreen ? 'is-on' : ''}
                onClick={toggleFullscreen}
              >
                <Icon name={fullscreen ? 'minimize' : 'maximize'} size={13} />
              </button>
              <button title="重置视角" onClick={resetView}>
                <Icon name="scan" size={13} />
              </button>
            </div>
            <div style={{ flex: 1 }} />
            {onCapture ? (
              <button
                className="viewer__pill"
                onClick={capture}
                title="保存当前角度截图到画廊"
                style={{ cursor: 'pointer' }}
              >
                <Icon name="camera" size={11} />
                截图
              </button>
            ) : null}
          </div>
        </div>
      </div>

      <div className="angle-strip">
        {VIEW_PRESETS.map((p) => (
          <button
            key={p.key}
            className={`angle-btn${preset === p.key ? 'is-on' : ''}`}
            onClick={() => applyPreset(p)}
            title={`${p.label}视角`}
          >
            {p.label}
          </button>
        ))}
      </div>
    </div>
  );
}
