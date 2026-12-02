import { useMemo } from 'react';
import { Icon } from './Icon';
import { Modal } from './Common';
import { useApp } from '../store';
import type { GameLibraryFile, GameLibraryVersionGroup } from '../bridge';
import { formatBytes, formatDateShort, formatNumber, sizeLabel } from '../lib/format';

/**
 * Import projections that already live inside the user's game directories.
 * Every `.litematic` under a version's `schematics/` folder (plus the shared
 * `.minecraft/schematics/`) is listed, decoded for a preview, and checked
 * against the library so duplicates can be skipped.
 */
export function GameImportDialog() {
  const gameScan = useApp((s) => s.gameScan);
  const close = useApp((s) => s.closeGameImport);
  const rescan = useApp((s) => s.rescanGameLibraries);
  const toggle = useApp((s) => s.toggleGameFile);
  const setSelection = useApp((s) => s.setGameSelection);
  const importFiles = useApp((s) => s.importGameFiles);

  const scan = gameScan.scan;
  const allFiles = useMemo(
    () => (scan ? scan.groups.flatMap((g) => g.versions).flatMap((v) => v.files) : []),
    [scan],
  );
  const selectable = useMemo(
    () => allFiles.filter((f) => !f.error && !f.alreadyInLibrary).map((f) => f.path),
    [allFiles],
  );
  const selectedSet = useMemo(() => new Set(gameScan.selected), [gameScan.selected]);
  const selectedCount = gameScan.selected.length;
  const percent =
    gameScan.progress && gameScan.progress.total > 0
      ? Math.round((gameScan.progress.done / gameScan.progress.total) * 100)
      : 0;

  const selectionFor = (files: GameLibraryFile[]) => {
    const usable = files.filter((f) => !f.error && !f.alreadyInLibrary).map((f) => f.path);
    const allOn = usable.length > 0 && usable.every((p) => selectedSet.has(p));
    return { usable, allOn };
  };

  const toggleGroup = (files: GameLibraryFile[]) => {
    const { usable, allOn } = selectionFor(files);
    if (allOn) setSelection(gameScan.selected.filter((p) => !usable.includes(p)));
    else setSelection([...gameScan.selected, ...usable]);
  };

  const groupTotals = (version: GameLibraryVersionGroup) => ({
    importable: version.importable,
    updatable: version.updatable ?? 0,
    duplicates: version.duplicates,
    unreadable: version.unreadable,
  });

  return (
    <Modal
      title={gameScan.versionFilter ? '从游戏版本导入投影' : '从游戏目录导入投影'}
      icon={<Icon name="import" size={17} style={{ color: 'var(--accent)' }} />}
      onClose={close}
      dismissable={!gameScan.importing}
      wide
      footer={
        <>
          {gameScan.importing ? (
            <div className="row grow" style={{ gap: 10 }}>
              <Icon name="refresh" size={13} className="spin" style={{ color: 'var(--accent)' }} />
              <span className="small">
                正在导入 {gameScan.progress?.done ?? 0} / {gameScan.progress?.total ?? 0}
              </span>
              <div className="pack-progress grow" style={{ marginTop: 0 }}>
                <i style={{ width: `${percent}%` }} />
              </div>
            </div>
          ) : (
            <>
              <span className="hint">
                已选 <b style={{ color: 'var(--accent)' }}>{selectedCount}</b>
                {scan ? ` / 可导入 ${scan.importable + (scan.updatable ?? 0)}` : ''} 个文件
              </span>
              {scan && (scan.updatable ?? 0) > 0 ? (
                <span className="hint" style={{ marginLeft: 10, color: 'var(--gold)' }}>
                  {scan.updatable} 个可更新
                </span>
              ) : null}
              {scan && scan.duplicates > 0 ? (
                <span className="hint" style={{ marginLeft: 10 }}>
                  跳过 {scan.duplicates} 个已存在
                </span>
              ) : null}
            </>
          )}
          <div className="spacer" />
          <button className="btn" onClick={close} disabled={gameScan.importing}>
            取消
          </button>
          <button
            className="btn btn--primary"
            onClick={importFiles}
            disabled={gameScan.importing || selectedCount === 0}
          >
            <Icon name="import" size={13} />
            导入 {selectedCount > 0 ? selectedCount : ''} 个投影
          </button>
        </>
      }
    >
      {gameScan.loading && !scan ? (
        <div className="col" style={{ gap: 10, padding: '26px 0' }}>
          <div className="row" style={{ gap: 9 }}>
            <Icon name="refresh" size={15} className="spin" style={{ color: 'var(--accent)' }} />
            <span>正在扫描游戏目录中的投影…</span>
          </div>
          <div className="hint">首次扫描需要解析每个文件的元数据，文件多时会稍慢。</div>
        </div>
      ) : null}

      {gameScan.error ? (
        <div className="panel" style={{ borderColor: 'rgba(255,123,114,.4)', background: 'var(--danger-soft)' }}>
          <div className="row" style={{ color: 'var(--danger)', gap: 8 }}>
            <Icon name="alert" size={14} />
            <span className="small">{gameScan.error}</span>
          </div>
        </div>
      ) : null}

      {scan ? (
        <>
          <div className="row mb-8" style={{ gap: 8 }}>
            <span className="hint">
              {scan.groups.length} 个游戏目录 · {scan.totalFiles} 个投影文件
            </span>
            <div className="grow" />
            <button className="btn btn--sm btn--ghost" onClick={() => setSelection(selectable)}>
              <Icon name="check" size={12} />
              全选可导入
            </button>
            <button className="btn btn--sm btn--ghost" onClick={() => setSelection([])}>
              <Icon name="x" size={12} />
              清空
            </button>
            <button className="btn btn--sm" onClick={rescan} disabled={gameScan.loading}>
              <Icon name="refresh" size={12} className={gameScan.loading ? 'spin' : undefined} />
              重新扫描
            </button>
          </div>

          {scan.totalFiles === 0 ? (
            <div className="empty" style={{ minHeight: 220, padding: '30px 12px' }}>
              <div className="empty__icon">
                <Icon name="folder" size={22} />
              </div>
              <h3>游戏目录里还没有投影</h3>
              <p>
                把 `.litematic` 放进 `.minecraft/versions/&lt;版本&gt;/schematics/` 或
                `.minecraft/schematics/`，然后点「重新扫描」。
              </p>
            </div>
          ) : (
            <div className="game-import-list">
              {scan.groups.map((group) => (
                <div key={group.rootPath} className="game-import-group">
                  <div className="game-import-group__head">
                    <Icon name="folderOpen" size={13} style={{ color: 'var(--text-3)' }} />
                    <b>{group.rootLabel}</b>
                    <span className="hint mono" title={group.rootPath}>
                      {group.rootPath}
                    </span>
                    {!group.exists ? <span className="badge badge--danger">不可用</span> : null}
                  </div>

                  {group.versions.map((version) => {
                    const totals = groupTotals(version);
                    const { allOn, usable } = selectionFor(version.files);
                    return (
                      <div key={`${group.rootPath}:${version.id}`} className="game-import-version">
                        <div className="game-import-version__head">
                          <Check
                            checked={allOn}
                            indeterminate={!allOn && usable.some((p) => selectedSet.has(p))}
                            disabled={usable.length === 0}
                            onChange={() => toggleGroup(version.files)}
                          />
                          <b className="mono">{version.id}</b>
                          <span className={`loader-badge loader-badge--${version.loader}`}>{version.loader}</span>
                          {!version.hasLitematica ? (
                            <span className="badge badge--gold" title="该版本未检测到 Litematica 模组">
                              无投影模组
                            </span>
                          ) : null}
                          <div className="grow" />
                          <span className="hint">
                            {totals.importable} 可导入
                            {totals.updatable > 0 ? ` · ${totals.updatable} 可更新` : ''}
                            {totals.duplicates > 0 ? ` · ${totals.duplicates} 已存在` : ''}
                            {totals.unreadable > 0 ? ` · ${totals.unreadable} 无法解析` : ''}
                          </span>
                        </div>

                        {version.files.length === 0 ? (
                          <div className="hint" style={{ padding: '6px 10px 10px 34px' }}>
                            该版本没有投影文件
                          </div>
                        ) : (
                          version.files.map((file) => {
                            const disabled = !!file.error || file.alreadyInLibrary;
                            const checked = selectedSet.has(file.path);
                            return (
                              <button
                                key={file.path}
                                type="button"
                                className={`game-import-row${checked ? ' is-on' : ''}${disabled ? ' is-disabled' : ''}`}
                                onClick={() => {
                                  if (!disabled) toggle(file.path);
                                }}
                                disabled={disabled}
                                title={file.error ?? file.path}
                              >
                                <Check checked={checked} disabled={disabled} />
                                <span className="game-import-row__icon">
                                  <Icon name={file.error ? 'alert' : 'cube'} size={13} />
                                </span>
                                <span className="game-import-row__main">
                                  <span className="game-import-row__name">{file.name}</span>
                                  <span className="game-import-row__meta">
                                    {file.meta ? (
                                      <>
                                        <span className="mono">{sizeLabel(file.meta.size)}</span>
                                        <span>·</span>
                                        <span className="mono">{formatNumber(file.meta.totalBlocks)} 方块</span>
                                        {file.meta.author ? (
                                          <>
                                            <span>·</span>
                                            <span>{file.meta.author}</span>
                                          </>
                                        ) : null}
                                      </>
                                    ) : (
                                      <span>{file.error ?? '未解析'}</span>
                                    )}
                                    {file.relativePath && file.relativePath !== file.name ? (
                                      <>
                                        <span>·</span>
                                        <span className="mono" style={{ opacity: 0.7 }}>
                                          {file.relativePath}
                                        </span>
                                      </>
                                    ) : null}
                                  </span>
                                </span>
                                <span className="game-import-row__tail">
                                  {file.updateOf ? (
                                    <span className="badge badge--gold" title="游戏目录里的这个文件比库里的新，导入会作为新版本">
                                      可更新
                                    </span>
                                  ) : file.alreadyInLibrary ? (
                                    <span className="badge">已在库中</span>
                                  ) : file.error ? (
                                    <span className="badge badge--danger">无法解析</span>
                                  ) : (
                                    <span className="badge badge--accent">可导入</span>
                                  )}
                                  <span className="hint mono">{formatBytes(file.size)}</span>
                                  <span className="hint mono">{formatDateShort(file.mtime)}</span>
                                </span>
                              </button>
                            );
                          })
                        )}
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          )}
        </>
      ) : null}
    </Modal>
  );
}

function Check({
  checked,
  indeterminate,
  disabled,
  onChange,
}: {
  checked: boolean;
  indeterminate?: boolean;
  disabled?: boolean;
  onChange?: () => void;
}) {
  return (
    <span
      className={`checkbox${checked || indeterminate ? ' is-on' : ''}${disabled ? ' is-disabled' : ''}`}
      onClick={(e) => {
        if (disabled) return;
        e.stopPropagation();
        onChange?.();
      }}
      role="checkbox"
      aria-checked={checked}
    >
      {indeterminate && !checked ? <span className="checkbox__dash" /> : null}
      {checked ? <Icon name="check" size={11} strokeWidth={2.8} /> : null}
    </span>
  );
}
