import { useEffect, useMemo, useState } from 'react';
import { Icon } from './Icon';
import { Modal, SectionHead } from './Common';
import { TagEditor } from './TagEditor';
import { useApp } from '../store';
import { suggestTags } from '@shared/tags.js';
import { compactNumber, formatNumber, sizeLabel } from '../lib/format';

export function ImportDialog() {
  const candidates = useApp((s) => s.importCandidates);
  const config = useApp((s) => s.config);
  const busy = useApp((s) => s.importBusy);
  const confirmImport = useApp((s) => s.confirmImport);
  const cancel = useApp((s) => s.cancelImport);
  const projections = useApp((s) => s.projections);
  const selectedId = useApp((s) => s.selectedId);
  const toast = useApp((s) => s.toast);

  const valid = useMemo(() => (candidates ?? []).filter((c) => !c.error), [candidates]);
  const [category, setCategory] = useState(config?.tags.defaultCategory ?? 'building');
  const [tags, setTags] = useState<Record<string, string[]>>({} as Record<string, string[]>);
  const [name, setName] = useState('');
  const [target, setTarget] = useState<'new' | 'version'>('new');
  const [duplicates, setDuplicates] = useState<string[]>([]);

  const single = valid.length === 1 ? valid[0] : null;
  const currentProjection = projections.find((p) => p.id === selectedId);

  useEffect(() => {
    if (!candidates || candidates.length === 0) return;
    setTags({} as Record<string, string[]>);
    setTarget('new');
    const first = candidates.find((c) => !c.error);
    setName(first && candidates.length === 1 ? first.name : '');
    setCategory(config?.tags.defaultCategory ?? 'building');
    if (first && config) {
      const cat = config.tags.defaultCategory;
      const suggested = suggestTags(
        config.tags.categories,
        { size: first.doc.size, totalVolume: first.doc.totalVolume, totalBlocks: first.doc.totalBlocks },
        cat,
      );
      setTags(suggested as Record<string, string[]>);
      setCategory(cat);
    }
    const hashes = new Set(projections.map((p) => p.hash));
    const dup = candidates
      .filter((c) => !c.error && c.doc?.hash && hashes.has(c.doc.hash))
      .map((c) => c.name);
    setDuplicates(dup);
  }, [candidates, config, projections]);

  if (!candidates) return null;

  const onConfirm = async () => {
    await confirmImport({
      tags,
      mainCategory: category,
      name: name.trim() || undefined,
      intoId: target === 'version' ? selectedId ?? undefined : undefined,
    });
  };

  const autoTag = () => {
    if (!config || !single) return;
    const suggested = suggestTags(
      config.tags.categories,
      { size: single.doc.size, totalVolume: single.doc.totalVolume, totalBlocks: single.doc.totalBlocks },
      category,
    );
    setTags(suggested as Record<string, string[]>);
    toast('info', '已按当前标签规则自动匹配');
  };

  return (
    <Modal
      title={`导入 ${candidates.length} 个投影`}
      icon={<Icon name="import" size={17} style={{ color: 'var(--accent)' }} />}
      onClose={busy ? () => {} : cancel}
      dismissable={!busy}
      wide
      footer={
        <>
          <span className="hint">
            {valid.length} 个可导入
            {candidates.length - valid.length > 0 ? ` · ${candidates.length - valid.length} 个失败` : ''}
          </span>
          <div className="spacer" />
          <button className="btn" onClick={cancel} disabled={busy}>
            取消
          </button>
          <button className="btn btn--primary" onClick={onConfirm} disabled={busy || valid.length === 0}>
            <Icon name={busy ? 'refresh' : 'check'} size={13} className={busy ? 'spin' : undefined} />
            {busy ? '导入中…' : '确认导入'}
          </button>
        </>
      }
    >
      {duplicates.length > 0 ? (
        <div
          className="panel"
          style={{ marginBottom: 12, borderColor: 'rgba(255,200,107,.35)', background: 'rgba(255,200,107,.06)' }}
        >
          <div className="row" style={{ color: 'var(--gold)', fontSize: 12 }}>
            <Icon name="alert" size={14} />
            <span>
              {duplicates.length} 个文件与库存中已有投影完全相同（{duplicates.join('、')}），将自动跳过。
            </span>
          </div>
        </div>
      ) : null}

      <div className="col" style={{ gap: 8, maxHeight: 230, overflowY: 'auto', marginBottom: 14 }}>
        {candidates.map((cand) => (
          <div
            key={cand.path}
            className="row"
            style={{
              padding: '9px 11px',
              borderRadius: 10,
              border: `1px solid ${cand.error ? 'rgba(255,123,114,.35)' : 'var(--line)'}`,
              background: cand.error ? 'rgba(255,123,114,.06)' : 'rgba(255,255,255,.025)',
            }}
          >
            <div
              style={{
                width: 30,
                height: 30,
                borderRadius: 8,
                display: 'grid',
                placeItems: 'center',
                background: cand.error ? 'var(--danger-soft)' : 'var(--accent-soft)',
                color: cand.error ? 'var(--danger)' : 'var(--accent)',
                flex: 'none',
              }}
            >
              <Icon name={cand.error ? 'alert' : 'cube'} size={15} />
            </div>
            <div className="grow" style={{ minWidth: 0 }}>
              <div style={{ fontSize: 12.5, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {cand.name}
              </div>
              <div className="hint" style={{ fontFamily: 'var(--font-mono)', fontSize: 10.5 }}>
                {cand.error
                  ? cand.error
                  : `${sizeLabel(cand.doc.size)} · ${formatNumber(cand.doc.totalBlocks)} 方块 · 区域 ${cand.doc.regions.length}`}
              </div>
            </div>
            {!cand.error ? (
              <span className="badge">
                <Icon name="layers" size={9} />
                {compactNumber(cand.doc.totalVolume)}
              </span>
            ) : null}
          </div>
        ))}
      </div>

      <div className="divider" />

      <div className="settings-grid" style={{ gap: 18 }}>
        <div className="col" style={{ gap: 12 }}>
          {single ? (
            <div className="field">
              <span className="field__label">投影名称</span>
              <input
                className="input"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={single.name}
              />
            </div>
          ) : null}

          <div className="field">
            <span className="field__label">主分类</span>
            <select className="select" value={category} onChange={(e) => setCategory(e.target.value)}>
              {config?.tags.categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <span className="field__label">导入方式</span>
            <div className="col" style={{ gap: 6 }}>
              <label
                className="row"
                style={{
                  gap: 8,
                  padding: '8px 10px',
                  borderRadius: 9,
                  cursor: 'pointer',
                  border: `1px solid ${target === 'new' ? 'var(--accent-line)' : 'var(--line)'}`,
                  background: target === 'new' ? 'var(--accent-soft)' : 'transparent',
                }}
              >
                <input
                  type="radio"
                  checked={target === 'new'}
                  onChange={() => setTarget('new')}
                  style={{ accentColor: '#4fe6c8' }}
                />
                <span className="grow">
                  <b style={{ fontSize: 12 }}>作为新投影</b>
                  <div className="hint">存入投影库，按标签归档</div>
                </span>
              </label>
              <label
                className="row"
                style={{
                  gap: 8,
                  padding: '8px 10px',
                  borderRadius: 9,
                  cursor: currentProjection ? 'pointer' : 'not-allowed',
                  opacity: currentProjection ? 1 : 0.45,
                  border: `1px solid ${target === 'version' ? 'var(--accent-line)' : 'var(--line)'}`,
                  background: target === 'version' ? 'var(--accent-soft)' : 'transparent',
                }}
              >
                <input
                  type="radio"
                  checked={target === 'version'}
                  disabled={!currentProjection}
                  onChange={() => setTarget('version')}
                  style={{ accentColor: '#4fe6c8' }}
                />
                <span className="grow">
                  <b style={{ fontSize: 12 }}>作为新版本追加</b>
                  <div className="hint">
                    {currentProjection ? `追加到「${currentProjection.name}」的历史版本` : '先在库中选中一个投影'}
                  </div>
                </span>
              </label>
            </div>
          </div>
        </div>

        <div>
          <SectionHead
            title="标签"
            action={
              single ? (
                <button className="btn btn--sm btn--ghost" onClick={autoTag}>
                  <Icon name="sparkles" size={12} />
                  自动匹配
                </button>
              ) : (
                <span className="hint">多文件导入使用统一标签</span>
              )
            }
          />
          <div style={{ maxHeight: 300, overflowY: 'auto', paddingRight: 4 }}>
            <TagEditor
              categories={(config?.tags.categories ?? []).filter((c) => c.id === category)}
              value={tags}
              onChange={setTags}
              compact
            />
          </div>
        </div>
      </div>
    </Modal>
  );
}
