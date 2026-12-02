import { useMemo, useRef, useState } from 'react';
import { Icon } from './Icon';
import { useApp } from '../store';

/**
 * Texture-pack panel.
 *
 * The app ships no Minecraft assets: previews are rendered from a pack built out
 * of a client jar the user selects (e.g. `versions/26.3/26.3.jar`).
 */
export function TexturePackPanel() {
  const pack = useApp((s) => s.pack);
  const importPack = useApp((s) => s.importPack);
  const importPackFromFile = useApp((s) => s.importPackFromFile);
  const removePack = useApp((s) => s.removePack);
  const toast = useApp((s) => s.toast);
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const percent = useMemo(() => {
    if (!pack.progress || pack.progress.total <= 0) return 0;
    return Math.min(100, Math.round((pack.progress.done / pack.progress.total) * 100));
  }, [pack.progress]);

  const meta = pack.active?.meta;
  const stats = meta?.stats;

  return (
    <div className="panel">
      <div className="panel__title">
        <Icon name="palette" size={14} />
        游戏资源包
        {meta ? <span className="badge badge--accent">已启用</span> : <span className="badge badge--gold">未启用</span>}
      </div>
      <div className="panel__desc">
        预览使用与游戏一致的方块模型与贴图。程序不附带任何 Minecraft 资源，请导入你自己的客户端 jar
        （<code style={{ fontFamily: 'var(--font-mono)', fontSize: 11 }}>versions/26.3/26.3.jar</code>）。
      </div>

      {pack.importing ? (
        <div>
          <div className="row" style={{ gap: 8 }}>
            <Icon name="refresh" size={13} className="spin" style={{ color: 'var(--accent)' }} />
            <span className="small">{pack.progress?.step ?? '正在解析 jar'}</span>
            <span className="hint" style={{ marginLeft: 'auto' }}>
              {percent}%
            </span>
          </div>
          <div className="pack-progress">
            <i style={{ width: `${percent}%` }} />
          </div>
        </div>
      ) : meta ? (
        <>
          <div className="row row--between" style={{ gap: 10 }}>
            <div className="grow" style={{ minWidth: 0 }}>
              <div style={{ fontSize: 13, fontWeight: 620, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {meta.name}
              </div>
              <div className="hint mono" style={{ fontSize: 10.5 }}>
                {meta.atlas?.width}×{meta.atlas?.height} 图集 · {stats?.blocks} 方块 · {stats?.textures} 贴图
              </div>
            </div>
            <button className="btn btn--sm" onClick={() => importPack()} disabled={pack.importing}>
              <Icon name="refresh" size={12} />
              更换
            </button>
            <button className="btn btn--sm btn--danger" onClick={() => removePack()} title="移除并改用占位配色">
              <Icon name="trash" size={12} />
            </button>
          </div>

          <div className="pack-meta-grid">
            <div className="pack-swatch">
              <span className="dim">版本</span>
              <b className="mono">{meta.minecraftVersion}</b>
            </div>
            <div className="pack-swatch">
              <span className="dim">构建耗时</span>
              <b className="mono">{stats ? `${(stats.ms / 1000).toFixed(1)}s` : '—'}</b>
            </div>
            <div className="pack-swatch">
              <span className="dim">blockstate</span>
              <b className="mono">{stats?.blockstates ?? '—'}</b>
            </div>
            <div className="pack-swatch">
              <span className="dim">来源</span>
              <b className="mono" title={meta.jarPath} style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {meta.jarPath?.split(/[\\/]/).pop() ?? '—'}
              </b>
            </div>
          </div>

          {pack.active?.atlasDataUrl ? (
            <img className="atlas-preview mt-8" src={pack.active.atlasDataUrl} alt="纹理图集" draggable={false} />
          ) : null}
        </>
      ) : (
        <div
          className="drop-zone"
          onDragOver={(e) => {
            if (e.dataTransfer?.types.includes('Files')) {
              e.preventDefault();
              setDragging(true);
            }
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={async (e) => {
            e.preventDefault();
            setDragging(false);
            const file = e.dataTransfer?.files?.[0];
            if (!file) return;
            if (!/\.jar$/i.test(file.name)) {
              toast('error', '请选择 Minecraft 客户端 .jar 文件');
              return;
            }
            await importPackFromFile(file);
          }}
          style={{
            border: `1px dashed ${dragging ? 'var(--accent)' : 'var(--line-strong)'}`,
            borderRadius: 10,
            padding: '18px 14px',
            textAlign: 'center',
            background: dragging ? 'var(--accent-soft)' : 'rgba(255,255,255,.02)',
          }}
        >
          <div className="hint" style={{ marginBottom: 8 }}>
            把 <b>26.3.jar</b> 拖到这里，或
          </div>
          <button className="btn btn--primary btn--sm" onClick={() => importPack()} disabled={pack.importing}>
            <Icon name="folderOpen" size={12} />
            选择客户端 jar
          </button>
          <div className="hint mt-8">支持 1.13+ 的客户端 jar（原版或带贴图的整合包）</div>
        </div>
      )}

      {pack.error ? (
        <div className="row mt-8" style={{ color: 'var(--danger)', fontSize: 11.5, gap: 6 }}>
          <Icon name="alert" size={12} />
          {pack.error}
        </div>
      ) : null}

      <input
        ref={inputRef}
        type="file"
        accept=".jar"
        style={{ display: 'none' }}
        onChange={async (e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) await importPackFromFile(file);
        }}
      />
    </div>
  );
}
