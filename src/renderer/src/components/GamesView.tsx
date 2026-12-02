import { useEffect, useMemo, useState } from 'react';
import { Icon } from './Icon';
import { EmptyState, Modal, SectionHead } from './Common';
import { useApp } from '../store';
import type { GameRoot, GameVersion, SchematicFile } from '../types';
import { formatDateShort, formatNumber, sizeLabel } from '../lib/format';

export function GamesView() {
  const gameRoots = useApp((s) => s.gameRoots);
  const scanning = useApp((s) => s.scanningGames);
  const scanGames = useApp((s) => s.scanGames);
  const toast = useApp((s) => s.toast);
  const config = useApp((s) => s.config);

  const [detected, setDetected] = useState<Array<{ path: string; source: string }>>([]);
  const [dialog, setDialog] = useState<{ root: GameRoot; version: GameVersion; tab: 'archive' | 'installed' } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (gameRoots.length === 0 && (config?.gameDirs.length ?? 0) > 0) scanGames(false);
  }, [config?.gameDirs.length]);

  const addFolder = async () => {
    const path = await window.starlit.dialog.selectFolder({
      title: '选择 .minecraft 文件夹',
      defaultPath: config?.gameDirs[0]?.path,
    });
    if (!path) return;
    try {
      const next = await window.starlit.games.add(path, path.split(/[\\/]/).pop());
      useApp.setState({ config: next });
      await scanGames(true);
      toast('success', '已添加游戏目录');
    } catch (err) {
      toast('error', `添加失败：${(err as Error).message}`);
    }
  };

  const detect = async () => {
    try {
      const res = await window.starlit.games.detect();
      setDetected(res.detected);
      if (res.detected.length === 0) toast('info', '没有发现新的 .minecraft 目录');
    } catch (err) {
      toast('error', `探测失败：${(err as Error).message}`);
    }
  };

  const addDetected = async (path: string) => {
    try {
      const next = await window.starlit.games.add(path, path.split(/[\\/]/).pop());
      useApp.setState({ config: next });
      setDetected((d) => d.filter((x) => x.path !== path));
      await scanGames(true);
      toast('success', '已添加');
    } catch (err) {
      toast('error', `添加失败：${(err as Error).message}`);
    }
  };

  const totalVersions = gameRoots.reduce((acc, r) => acc + (r.versions?.length ?? 0), 0);
  const playable = gameRoots.reduce((acc, r) => acc + (r.versions?.filter((v) => v.hasLitematica).length ?? 0), 0);

  const importFromArchive = async (version: GameVersion, projectionId: string) => {
    setBusy(true);
    try {
      const res = await window.starlit.games.importFromArchive({
        gameDir: rootOf(version),
        versionId: version.id,
        projectionId,
      });
      toast('success', `已写入 ${res.usedGlobal ? '全局' : '版本'} schematics：${res.name}`);
      await scanGames(false);
      setDialog(null);
    } catch (err) {
      toast('error', `导入失败：${(err as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="main__header">
        <div className="main__heading">
          <h1>游戏版本</h1>
          <span>
            {gameRoots.length} 个目录 · {totalVersions} 个版本 · {playable} 个可用 Litematica
          </span>
        </div>
        <div className="main__header-actions">
          <button
            className="btn btn--sm"
            onClick={() => useApp.getState().openGameImport()}
            title="扫描所有版本的 schematics 文件夹并导入到投影库"
          >
            <Icon name="import" size={13} />
            导入到投影库
          </button>
          <button className="btn btn--sm" onClick={detect}>
            <Icon name="scan" size={13} />
            自动探测
          </button>
          <button className="btn btn--sm" onClick={() => scanGames(true)} disabled={scanning}>
            <Icon name="refresh" size={13} className={scanning ? 'spin' : undefined} />
            重新扫描
          </button>
          <button className="btn btn--primary btn--sm" onClick={addFolder}>
            <Icon name="plus" size={13} />
            添加目录
          </button>
        </div>
      </div>

      <div className="main__body">
        <div className="main__scroll">
          {detected.length > 0 ? (
            <div className="panel mb-8" style={{ borderColor: 'rgba(79,230,200,.28)' }}>
              <div className="panel__title">
                <Icon name="sparkles" size={14} style={{ color: 'var(--accent)' }} />
                发现 {detected.length} 个可能的 .minecraft 目录
              </div>
              <div className="col" style={{ gap: 6 }}>
                {detected.map((d) => (
                  <div key={d.path} className="row" style={{ padding: '6px 8px', borderRadius: 8, background: 'rgba(255,255,255,.03)' }}>
                    <Icon name="folder" size={13} style={{ color: 'var(--text-3)' }} />
                    <span className="mono small grow" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {d.path}
                    </span>
                    <button className="btn btn--sm" onClick={() => addDetected(d.path)}>
                      添加
                    </button>
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          {gameRoots.length === 0 ? (
            <EmptyState
              icon="gamepad"
              title="还没有添加游戏目录"
              actions={
                <>
                  <button className="btn btn--primary" onClick={addFolder}>
                    <Icon name="plus" size={14} />
                    选择 .minecraft 文件夹
                  </button>
                  <button className="btn" onClick={detect}>
                    <Icon name="scan" size={14} />
                    自动探测
                  </button>
                </>
              }
            >
              添加 `.minecraft` 目录后，会自动识别每个版本是否装有 Litematica，并把投影一键放进对应版本的
              schematics 文件夹，同时可以浏览游戏里已有的投影。
            </EmptyState>
          ) : (
            <div className="games-layout">
              {gameRoots.map((root) => (
                <section key={root.path} className="game-root">
                  <div className="game-root__head">
                    <div
                      style={{
                        width: 30,
                        height: 30,
                        borderRadius: 8,
                        display: 'grid',
                        placeItems: 'center',
                        background: 'var(--accent-soft)',
                        color: 'var(--accent)',
                        flex: 'none',
                      }}
                    >
                      <Icon name="folderOpen" size={15} />
                    </div>
                    <div className="game-root__title">
                      <h3>
                        {root.label || root.path.split(/[\\/]/).pop()}
                        {!root.exists ? <span className="badge badge--danger">不可用</span> : null}
                        {root.exists ? <span className="badge">{root.versions?.length ?? 0} 版本</span> : null}
                      </h3>
                      <div className="game-root__path" title={root.path}>
                        {root.path}
                      </div>
                    </div>
                    <button className="icon-btn" title="打开目录" onClick={() => window.starlit.shell.openPath(root.path)}>
                      <Icon name="external" size={13} />
                    </button>
                    <button
                      className="icon-btn"
                      title="从列表移除"
                      onClick={async () => {
                        const next = await window.starlit.games.remove(root.path);
                        useApp.setState({ config: next });
                        await scanGames(true);
                      }}
                    >
                      <Icon name="x" size={13} />
                    </button>
                  </div>

                  {root.error ? (
                    <div style={{ padding: '14px 16px', color: 'var(--danger)', fontSize: 12 }}>{root.error}</div>
                  ) : null}

                  {(root.versions ?? []).map((version) => (
                    <div key={version.id} className="version-row">
                      <div className="version-row__name">
                        <b title={version.id}>{version.id}</b>
                        <span className={`loader-badge loader-badge--${version.loader}`}>{version.loader}</span>
                        {version.type === 'release' ? <span className="badge badge--accent">正式</span> : null}
                      </div>
                      <div className="version-row__meta">
                        <span
                          className={version.hasLitematica ? 'dot-ok' : 'dot-off'}
                          title={
                            version.hasLitematica
                              ? version.litematicaSource === 'global'
                                ? 'Litematica 来自全局 mods 文件夹'
                                : 'Litematica 安装在此版本'
                              : '未检测到 Litematica 模组'
                          }
                        >
                          <Icon name={version.hasLitematica ? 'checkCircle' : 'xCircle'} size={11} />
                          {version.hasLitematica ? 'Litematica' : '无投影模组'}
                        </span>
                        <span className="dot-off" title="模组数量">
                          <Icon name="package" size={11} />
                          {version.modCount}
                        </span>
                        <span className="dot-warn" title="该版本已有投影">
                          <Icon name="layers" size={11} />
                          {version.schematicCount}
                        </span>
                      </div>
                      <div className="version-row__actions">
                        <button
                          className="btn btn--sm"
                          title="打开 schematics 文件夹"
                          onClick={() => window.starlit.games.openFolder(version.schematicDir)}
                        >
                          <Icon name="folderOpen" size={12} />
                        </button>
                        <button
                          className="btn btn--sm"
                          title="把这个版本 schematics 里的投影导入到投影库"
                          onClick={() => useApp.getState().openGameImport([version.id])}
                        >
                          <Icon name="download" size={12} />
                          导入到库
                        </button>
                        <button
                          className="btn btn--sm"
                          disabled={busy}
                          onClick={() => setDialog({ root, version, tab: 'archive' })}
                          title="把库中的投影写入这个版本"
                        >
                          <Icon name="upload" size={12} />
                          写入游戏
                        </button>
                        <button
                          className="btn btn--sm"
                          onClick={() => setDialog({ root, version, tab: 'installed' })}
                          title="浏览该版本已有的投影"
                        >
                          <Icon name="eye" size={12} />
                          {version.schematicCount}
                        </button>
                      </div>
                    </div>
                  ))}
                  {(root.versions ?? []).length === 0 && !root.error ? (
                    <div style={{ padding: '14px 16px' }} className="hint">
                      没有找到可用的版本（versions/&lt;id&gt;/&lt;id&gt;.json）
                    </div>
                  ) : null}
                </section>
              ))}
            </div>
          )}
        </div>
      </div>

      {dialog ? (
        <ProjectPickerDialog
          root={dialog.root}
          version={dialog.version}
          initialTab={dialog.tab}
          busy={busy}
          onClose={() => setDialog(null)}
          onImport={importFromArchive}
        />
      ) : null}
    </>
  );
}

function rootOf(version: GameVersion) {
  // version.path points at <root>/versions/<id>
  const parts = version.path.split(/[\\/]/);
  return parts.slice(0, Math.max(0, parts.length - 2)).join('\\');
}

export function ProjectPickerDialog({
  root,
  version,
  initialTab = 'archive',
  busy,
  onClose,
  onImport,
}: {
  root: GameRoot;
  version: GameVersion;
  initialTab?: 'archive' | 'installed';
  busy: boolean;
  onClose: () => void;
  onImport: (version: GameVersion, projectionId: string) => Promise<void>;
}) {
  const projections = useApp((s) => s.projections);
  const config = useApp((s) => s.config);
  const [tab, setTab] = useState<'archive' | 'installed'>(initialTab);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<string | null>(null);

  const archive = useMemo(
    () => projections.filter((p) => !query || p.name.toLowerCase().includes(query.toLowerCase())),
    [projections, query],
  );
  const installed = useMemo(
    () => (version.schematics ?? []).filter((s) => !query || s.name.toLowerCase().includes(query.toLowerCase())),
    [version.schematics, query],
  );

  return (
    <Modal
      title={`${version.id} · ${tab === 'archive' ? '导入投影' : '游戏内投影'}`}
      icon={<Icon name="gamepad" size={16} style={{ color: 'var(--accent)' }} />}
      onClose={onClose}
      dismissable={!busy}
      wide
      footer={
        <>
          <span className="hint">
            {tab === 'archive'
              ? '写入该版本的 schematics 文件夹，进入游戏后即可在投影列表中看到'
              : `该版本已收录 ${version.schematics?.length ?? 0} 个投影文件`}
          </span>
          <div className="spacer" />
          <button className="btn" onClick={onClose} disabled={busy}>
            关闭
          </button>
          {tab === 'archive' ? (
            <button
              className="btn btn--primary"
              disabled={!selected || busy}
              onClick={() => selected && onImport(version, selected)}
            >
              <Icon name={busy ? 'refresh' : 'import'} size={13} className={busy ? 'spin' : undefined} />
              导入到游戏
            </button>
          ) : null}
        </>
      }
    >
      <div className="row mb-8" style={{ gap: 8 }}>
        <div className="row" style={{ gap: 2, background: 'rgba(255,255,255,.04)', borderRadius: 8, padding: 2 }}>
          <button className={`chip${tab === 'archive' ? ' is-on' : ''}`} onClick={() => setTab('archive')}>
            投影库
          </button>
          <button className={`chip${tab === 'installed' ? ' is-on' : ''}`} onClick={() => setTab('installed')}>
            游戏内已有
          </button>
        </div>
        <label className="titlebar__search" style={{ flex: 1, marginLeft: 4 }}>
          <Icon name="search" size={13} style={{ color: 'var(--text-4)' }} />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="搜索名称…" />
        </label>
      </div>

      <div className="col" style={{ gap: 5, maxHeight: 380, overflowY: 'auto' }}>
        {tab === 'installed'
          ? installed.map((file) => (
              <div key={file.path} className="row" style={{ padding: '8px 10px', borderRadius: 9, border: '1px solid var(--line)' }}>
                <Icon name="cube" size={14} style={{ color: 'var(--text-3)' }} />
                <div className="grow" style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 12, fontWeight: 550, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {file.name}
                  </div>
                  <div className="hint" style={{ fontFamily: 'var(--font-mono)', fontSize: 10 }}>
                    {file.meta ? `${sizeLabel(file.meta.size)} · ${formatNumber(file.meta.totalBlocks)} 方块` : '无法解析'} ·{' '}
                    {formatDateShort(file.mtime)}
                  </div>
                </div>
                <button className="btn btn--sm" onClick={() => window.starlit.shell.showItem(file.path)}>
                  定位
                </button>
              </div>
            ))
          : archive.map((p) => {
              const checked = selected === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  className="row"
                  onClick={() => setSelected(p.id)}
                  style={{
                    padding: '8px 10px',
                    borderRadius: 9,
                    border: `1px solid ${checked ? 'var(--accent-line)' : 'var(--line)'}`,
                    background: checked ? 'var(--accent-soft)' : 'rgba(255,255,255,.02)',
                    textAlign: 'left',
                    width: '100%',
                  }}
                >
                  <span
                    style={{
                      width: 16,
                      height: 16,
                      borderRadius: 5,
                      border: `1.5px solid ${checked ? 'var(--accent)' : 'var(--text-4)'}`,
                      display: 'grid',
                      placeItems: 'center',
                      color: 'var(--accent)',
                      flex: 'none',
                    }}
                  >
                    {checked ? <Icon name="check" size={11} strokeWidth={2.6} /> : null}
                  </span>
                  <div className="grow" style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 12, fontWeight: 550, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {p.name}
                    </div>
                    <div className="hint" style={{ fontFamily: 'var(--font-mono)', fontSize: 10 }}>
                      {sizeLabel(p.size)} · {formatNumber(p.totalBlocks)} 方块
                    </div>
                  </div>
                  <span className="hint">{config?.tags.categories.find((c) => c.id === p.mainCategory)?.label ?? ''}</span>
                </button>
              );
            })}
        {(tab === 'installed' ? installed : archive).length === 0 ? (
          <span className="hint" style={{ padding: 16 }}>
            {tab === 'archive' ? '投影库为空，先导入投影吧' : '该版本还没有投影文件'}
          </span>
        ) : null}
      </div>
      {root?.label ? <div className="hint mt-8">目录：{root.path}</div> : null}
    </Modal>
  );
}

export { SectionHead };
