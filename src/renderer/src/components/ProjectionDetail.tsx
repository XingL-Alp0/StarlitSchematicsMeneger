import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { Icon } from './Icon';
import { Viewer } from './Viewer';
import { TagEditor, TagSummary } from './TagEditor';
import { MetadataDialog } from './MetadataDialog';
import { useApp } from '../store';
import type { LitematicDoc, Projection } from '../types';
import { compactNumber, formatBytes, formatDate, relativeTime, sizeLabel } from '../lib/format';
import { colorCss } from '@shared/colors.js';
import { shortName } from '@shared/blocks.js';
import { blockNameZh } from '@shared/block-names.js';

type TabKey = 'overview' | 'tags' | 'gallery' | 'versions';

const TABS: Array<{ key: TabKey; label: string; icon: Parameters<typeof Icon>[0]['name'] }> = [
  { key: 'overview', label: '概览', icon: 'cube' },
  { key: 'tags', label: '标签', icon: 'tags' },
  { key: 'gallery', label: '画廊', icon: 'image' },
  { key: 'versions', label: '版本', icon: 'history' },
];

export function ProjectionDetail({
  projection,
  doc,
  loading,
  error,
  onClose,
}: {
  projection: Projection | null;
  doc: LitematicDoc | null;
  loading: boolean;
  error: string | null;
  onClose: () => void;
}) {
  const config = useApp((s) => s.config);
  const update = useApp((s) => s.updateProjection);
  const toast = useApp((s) => s.toast);
  const [tab, setTab] = useState<TabKey>('overview');
  const [width, setWidth] = useState(config?.ui?.detailWidth ?? 480);
  const [nameDraft, setNameDraft] = useState('');
  const [editingName, setEditingName] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [metaOpen, setMetaOpen] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const activePackId = useApp((s) => s.pack.active?.meta.id ?? null);
  // Re-derive block swatches whenever the active texture pack changes.
  const colorTableVersion = activePackId;

  useEffect(() => {
    setTab('overview');
    setNameDraft(projection?.name ?? '');
    setEditingName(false);
  }, [projection?.id]);

  useEffect(() => {
    setNameDraft(projection?.name ?? '');
  }, [projection?.name]);

  const saveName = useCallback(async () => {
    if (!projection) return;
    const next = nameDraft.trim();
    setEditingName(false);
    if (!next || next === projection.name) {
      setNameDraft(projection.name);
      return;
    }
    await update(projection.id, { name: next });
  }, [nameDraft, projection, update]);

  const startResize = (e: ReactPointerEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = width;
    const onMove = (ev: PointerEvent) => {
      const next = Math.max(360, Math.min(window.innerWidth * 0.66, startWidth + (startX - ev.clientX)));
      setWidth(next);
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      const w = panelRef.current?.getBoundingClientRect().width ?? width;
      window.starlit.config.update({ ui: { ...(config?.ui ?? {}), detailWidth: Math.round(w) } }).catch(() => {});
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const capture = async (dataUrl: string, label: string) => {
    if (!projection) return;
    setBusy('shot');
    try {
      await window.starlit.library.saveShot(projection.id, dataUrl, label);
      const fresh = await window.starlit.library.get(projection.id);
      useApp.setState({
        projections: useApp.getState().projections.map((p) => (p.id === projection.id ? { ...p, ...fresh } : p)),
        doc: doc ? { ...doc, info: fresh } : doc,
      });
      toast('success', `已保存「${label}」角度截图`);
    } catch (err) {
      toast('error', `截图保存失败：${(err as Error).message}`);
    } finally {
      setBusy(null);
    }
  };

  const onViewerReady = useCallback(
    async (dataUrl: string) => {
      if (!projection || projection.thumb) return;
      try {
        await window.starlit.library.saveThumb(projection.id, dataUrl);
        const fresh = await window.starlit.library.get(projection.id);
        useApp.setState({
          projections: useApp.getState().projections.map((p) => (p.id === projection.id ? { ...p, ...fresh } : p)),
        });
      } catch {
        /* thumbnail generation is best effort */
      }
    },
    [projection],
  );

  const blocks = useMemo(() => {
    const list = (projection?.topBlocks?.length ? projection.topBlocks : doc?.stats.topBlocks) ?? [];
    return list.slice(0, 14).map((b) => {
      const short = shortName(b.short);
      return {
        ...b,
        color: colorCss(short),
        // Chinese name when we can compose one, English id otherwise.
        label: blockNameZh(short) || short,
      };
    });
  }, [projection?.topBlocks, doc?.stats.topBlocks, colorTableVersion]);

  const gallery = projection?.gallery ?? [];
  const versions = [...(projection?.versions ?? [])].sort((a, b) => String(b.addtime).localeCompare(String(a.addtime)));

  const doRestore = async (versionId: string) => {
    if (!projection) return;
    setBusy('restore');
    try {
      const updated = await window.starlit.library.restoreVersion(projection.id, versionId);
      useApp.setState({
        projections: useApp.getState().projections.map((p) => (p.id === projection.id ? { ...p, ...updated } : p)),
      });
      await useApp.getState().refreshDoc();
      toast('success', '已回滚到所选版本');
    } catch (err) {
      toast('error', `回滚失败：${(err as Error).message}`);
    } finally {
      setBusy(null);
    }
  };

  const doDeleteVersion = async (versionId: string) => {
    if (!projection) return;
    setBusy('delv');
    try {
      await window.starlit.library.deleteVersion(projection.id, versionId);
      const fresh = await window.starlit.library.get(projection.id);
      useApp.setState({
        projections: useApp.getState().projections.map((p) => (p.id === projection.id ? { ...p, ...fresh } : p)),
      });
      toast('info', '已删除历史版本');
    } catch (err) {
      toast('error', `删除失败：${(err as Error).message}`);
    } finally {
      setBusy(null);
    }
  };

  if (!projection) return null;

  return (
    <section className="detail" ref={panelRef} style={{ width }}>
      <div className="detail__resize" onPointerDown={startResize} />
      <div className="detail__header">
        <div className="detail__title">
          {editingName ? (
            <input
              className="input"
              autoFocus
              value={nameDraft}
              onChange={(e) => setNameDraft(e.target.value)}
              onBlur={saveName}
              onKeyDown={(e) => {
                if (e.key === 'Enter') saveName();
                if (e.key === 'Escape') {
                  setNameDraft(projection.name);
                  setEditingName(false);
                }
              }}
              style={{ height: 30, fontSize: 15, fontWeight: 600 }}
            />
          ) : (
            <h2
              onDoubleClick={() => setEditingName(true)}
              title="双击重命名"
              style={{ cursor: 'text' }}
            >
              {projection.name}
            </h2>
          )}
          <div className="detail__subtitle">
            <span className="mono">{sizeLabel(projection.size)}</span>
            <span>·</span>
            <span>{compactNumber(projection.totalBlocks)} 方块</span>
            <span>·</span>
            <span>{relativeTime(projection.addtime)}</span>
          </div>
        </div>
        <button className="icon-btn" onClick={() => setMetaOpen(true)} title="编辑名称 / 作者 / 备注">
          <Icon name="edit" size={15} />
        </button>
        <button className="icon-btn" onClick={onClose} title="关闭详情">
          <Icon name="x" size={16} />
        </button>
      </div>

      <div className="detail__tabs">
        {TABS.map((t) => (
          <button
            key={t.key}
            className={`detail__tab${tab === t.key ? ' is-active' : ''}`}
            onClick={() => setTab(t.key)}
          >
            <Icon name={t.icon} size={12} />
            {t.label}
            {t.key === 'versions' && versions.length > 0 ? (
              <span className="dim" style={{ fontFamily: 'var(--font-mono)', fontSize: 10 }}>
                {versions.length}
              </span>
            ) : null}
            {t.key === 'gallery' && gallery.length > 0 ? (
              <span className="dim" style={{ fontFamily: 'var(--font-mono)', fontSize: 10 }}>
                {gallery.length}
              </span>
            ) : null}
          </button>
        ))}
      </div>

      <div className="detail__body">
        {tab === 'overview' ? (
          <>
            <Viewer doc={doc} loading={loading} onCapture={capture} onReady={onViewerReady} />
            {error ? (
              <div className="panel mt-12" style={{ borderColor: 'rgba(255,123,114,.3)' }}>
                <div className="row" style={{ color: 'var(--danger)' }}>
                  <Icon name="alert" size={14} />
                  <span className="small">{error}</span>
                </div>
              </div>
            ) : null}

            <div className="stat-grid">
              <div className="stat">
                <div className="stat__label">尺寸</div>
                <div className="stat__value">{sizeLabel(projection.size)}</div>
              </div>
              <div className="stat">
                <div className="stat__label">体积</div>
                <div className="stat__value">
                  {compactNumber(projection.totalVolume)}
                  <small>格</small>
                </div>
              </div>
              <div className="stat">
                <div className="stat__label">方块</div>
                <div className="stat__value">{compactNumber(projection.totalBlocks)}</div>
              </div>
              <div className="stat">
                <div className="stat__label">区域</div>
                <div className="stat__value">{projection.regions ?? 1}</div>
              </div>
              <div className="stat">
                <div className="stat__label">方块种类</div>
                <div className="stat__value">{projection.distinctBlocks ?? '—'}</div>
              </div>
              <div className="stat">
                <div className="stat__label">版本</div>
                <div className="stat__value">{versions.length}</div>
              </div>
            </div>

            <div className="col" style={{ gap: 10 }}>
              <div className="field">
                <span className="field__label">主分类</span>
                <select
                  className="select"
                  value={projection.mainCategory}
                  onChange={(e) => update(projection.id, { mainCategory: e.target.value })}
                >
                  {config?.tags.categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <span className="field__label">标签摘要</span>
                <TagSummary
                  categories={config?.tags.categories ?? []}
                  value={projection.tags ?? {}}
                  categoryId={projection.mainCategory}
                />
              </div>
              <div className="field">
                <span className="field__label">备注</span>
                <textarea
                  className="input"
                  defaultValue={projection.description ?? ''}
                  placeholder="记录灵感、来源或修改计划…"
                  onBlur={(e) => {
                    if (e.target.value !== (projection.description ?? '')) {
                      update(projection.id, { description: e.target.value });
                    }
                  }}
                />
              </div>
            </div>

            <div className="section">
              <div className="section__head">
                <h4>方块构成</h4>
                <span className="hint">Top {blocks.length}</span>
              </div>
              <div className="block-list">
                {blocks.map((b) => (
                  <div key={b.short} className="block-row">
                    <span className="block-row__swatch" style={{ background: b.color }} />
                    <span className="block-row__name" title={`${b.short} · ${b.label}`}>
                      {b.label}
                    </span>
                    <span className="block-row__bar">
                      <i style={{ width: `${Math.max(2, b.ratio * 100)}%`, background: b.color }} />
                    </span>
                    <span className="block-row__pct">{(b.ratio * 100).toFixed(1)}%</span>
                  </div>
                ))}
                {blocks.length === 0 ? <span className="hint">暂无方块数据</span> : null}
              </div>
            </div>

            <div className="section">
              <div className="section__head">
                <h4>文件信息</h4>
              </div>
              <div className="kv">
                <span className="kv__k">作者</span>
                <span className="kv__v kv__v--text">{projection.author || '—'}</span>
              </div>
              <div className="kv">
                <span className="kv__k">原始名称</span>
                <span className="kv__v">{projection.originalName || '—'}</span>
              </div>
              <div className="kv">
                <span className="kv__k">数据版本</span>
                <span className="kv__v">{projection.dataVersion ?? '—'}</span>
              </div>
              <div className="kv">
                <span className="kv__k">导入时间</span>
                <span className="kv__v">{formatDate(projection.addtime)}</span>
              </div>
              <div className="kv">
                <span className="kv__k">文件大小</span>
                <span className="kv__v">{formatBytes(projection.versions?.find((v) => v.current)?.size)}</span>
              </div>
              <div className="kv">
                <span className="kv__k">指纹</span>
                <span className="kv__v" title={projection.hash}>
                  {projection.hash?.slice(0, 16)}…
                </span>
              </div>
              {projection.sourcePath ? (
                <div className="kv">
                  <span className="kv__k">源文件</span>
                  <button
                    className="kv__v"
                    style={{ textAlign: 'left', color: 'var(--accent)' }}
                    onClick={() => window.starlit.shell.showItem(projection.sourcePath as string)}
                  >
                    {projection.sourcePath}
                  </button>
                </div>
              ) : null}
            </div>
          </>
        ) : null}

        {tab === 'tags' ? (
          <TagEditor
            categories={(config?.tags.categories ?? []).filter(
              (c) => c.id === projection.mainCategory || (config?.tags.categories.length ?? 0) <= 1,
            )}
            value={projection.tags ?? {}}
            onChange={(next) => update(projection.id, { tags: next })}
          />
        ) : null}

        {tab === 'gallery' ? (
          <div>
            <div className="row row--between mb-8">
              <span className="hint">{gallery.length} 张角度截图 · 打开预览时自动生成主缩略图</span>
              <button
                className="btn btn--sm"
                onClick={() => {
                  const viewer = document.querySelector('canvas');
                  if (!viewer) {
                    useApp.getState().toast('info', '请先切换到概览页生成预览');
                    return;
                  }
                }}
                disabled
                title="在概览页点击「截图」按钮即可保存当前角度"
              >
                <Icon name="camera" size={12} />
                从概览截图
              </button>
            </div>
            {gallery.length === 0 ? (
              <div className="empty" style={{ padding: '40px 12px', minHeight: 200 }}>
                <div className="empty__icon">
                  <Icon name="image" size={22} />
                </div>
                <h3>还没有角度截图</h3>
                <p>在概览页调整到喜欢的角度，点击右下角「截图」即可归档到画廊。</p>
              </div>
            ) : (
              <div className="gallery-grid">
                {gallery.map((shot) => (
                  <div key={shot.name} className="gallery-item">
                    <img src={shot.url} alt={shot.name} loading="lazy" />
                    <span className="gallery-item__label">{shot.name.replace(/^shot_[\d\-T]+_/, '').replace(/\.png$/, '')}</span>
                    <button
                      className="gallery-item__del"
                      title="删除截图"
                      onClick={async () => {
                        await window.starlit.library.deleteShot(projection.id, shot.name);
                        const fresh = await window.starlit.library.get(projection.id);
                        useApp.setState({
                          projections: useApp.getState().projections.map((p) =>
                            p.id === projection.id ? { ...p, ...fresh } : p,
                          ),
                        });
                      }}
                    >
                      <Icon name="trash" size={11} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : null}

        {tab === 'versions' ? (
          <div>
            <div className="row row--between mb-8">
              <span className="hint">每次重新导入同名文件会追加为新版本</span>
              <button
                className="btn btn--sm"
                onClick={async () => {
                  const files = await window.starlit.dialog.openLitematic();
                  if (!files.length) return;
                  try {
                    const updated = await window.starlit.library.addVersion(projection.id, files[0], {
                      note: '手动追加',
                    });
                    useApp.setState({
                      projections: useApp.getState().projections.map((p) =>
                        p.id === projection.id ? { ...p, ...updated } : p,
                      ),
                    });
                    await useApp.getState().refreshDoc();
                    toast('success', '已追加新版本');
                  } catch (err) {
                    toast('error', (err as Error).message);
                  }
                }}
              >
                <Icon name="plus" size={12} />
                新增版本
              </button>
            </div>
            <div className="version-list">
              {versions.map((v) => (
                <div key={v.id} className={`version-item${v.current ? ' is-current' : ''}`}>
                  <span className="version-item__dot" />
                  <div className="version-item__main">
                    <div className="version-item__title">
                      {v.note || '版本'} {v.current ? <span style={{ color: 'var(--accent)' }}>· 当前</span> : null}
                    </div>
                    <div className="version-item__meta">
                      <span>{formatDate(v.addtime)}</span>
                      <span>{formatBytes(v.size)}</span>
                      <span title={v.hash}>{v.hash?.slice(0, 8)}</span>
                    </div>
                  </div>
                  <div className="version-item__actions">
                    {!v.current ? (
                      <>
                        <button
                          className="icon-btn"
                          title="回滚到此版本"
                          disabled={busy === 'restore'}
                          onClick={() => doRestore(v.id)}
                        >
                          <Icon name="history" size={13} />
                        </button>
                        <button
                          className="icon-btn"
                          title="删除此版本"
                          disabled={busy === 'delv'}
                          onClick={() => doDeleteVersion(v.id)}
                        >
                          <Icon name="trash" size={13} />
                        </button>
                      </>
                    ) : null}
                    <button
                      className="icon-btn"
                      title="导出此版本"
                      onClick={async () => {
                        const res = await window.starlit.library.exportVersion(projection.id, v.id);
                        if (res?.path) toast('success', `已导出到 ${res.path}`);
                      }}
                    >
                      <Icon name="download" size={13} />
                    </button>
                  </div>
                </div>
              ))}
              {versions.length === 0 ? <span className="hint">暂无版本记录</span> : null}
            </div>
          </div>
        ) : null}
      </div>

      <div className="detail__footer">
        <button
          className="btn btn--sm"
          onClick={() => update(projection.id, { favorite: !projection.favorite })}
          style={{ color: projection.favorite ? 'var(--gold)' : undefined }}
        >
          <Icon name="star" size={12} fill={!!projection.favorite} />
          {projection.favorite ? '已收藏' : '收藏'}
        </button>
        <button className="btn btn--sm" onClick={() => window.starlit.library.openFolder(projection.id)}>
          <Icon name="folderOpen" size={12} />
          目录
        </button>
        <div className="grow" />
        <button
          className="btn btn--sm btn--danger"
          onClick={async () => {
            if (!window.confirm(`确定删除「${projection.name}」及其全部版本吗？此操作不可撤销。`)) return;
            await useApp.getState().deleteProjection(projection.id);
          }}
        >
          <Icon name="trash" size={12} />
          删除
        </button>
      </div>
      {metaOpen ? <MetadataDialog projection={projection} onClose={() => setMetaOpen(false)} /> : null}
    </section>
  );
}
