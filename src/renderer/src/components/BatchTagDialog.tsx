import { useEffect, useMemo, useState } from 'react';
import { Icon } from './Icon';
import { Modal } from './Common';
import { TagEditor } from './TagEditor';
import { useApp } from '../store';

/**
 * Batch tag editor: applies a tag selection to every checked projection.
 * "追加" merges with what each projection already has, "替换" overwrites the
 * touched groups only (untouched groups keep their tags).
 */
export function BatchTagDialog({ onClose }: { onClose: () => void }) {
  const config = useApp((s) => s.config);
  const checkedIds = useApp((s) => s.checkedIds);
  const batchAddTags = useApp((s) => s.batchAddTags);
  const batchSetCategory = useApp((s) => s.batchSetCategory);
  const [tags, setTags] = useState<Record<string, string[]>>({});
  const [mode, setMode] = useState<'merge' | 'replace'>('merge');
  const [category, setCategory] = useState('');
  const [busy, setBusy] = useState(false);

  const count = checkedIds.length;
  const categories = config?.tags.categories ?? [];
  const activeCategory = category || categories[0]?.id || 'building';

  const selectionCount = useMemo(
    () => Object.values(tags).reduce((acc, v) => acc + v.length, 0),
    [tags],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [busy, onClose]);

  const apply = async () => {
    setBusy(true);
    try {
      if (category) await batchSetCategory(category);
      if (selectionCount > 0) await batchAddTags(tags, mode);
      if (selectionCount === 0 && !category) {
        useApp.getState().toast('info', '还没有选择任何标签');
      }
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title={`批量编辑 ${count} 个投影`}
      icon={<Icon name="tags" size={16} style={{ color: 'var(--accent)' }} />}
      onClose={busy ? () => {} : onClose}
      dismissable={!busy}
      wide
      footer={
        <>
          <span className="hint">
            将处理 <b style={{ color: 'var(--accent)' }}>{count}</b> 个投影
            {selectionCount > 0 ? ` · 已选 ${selectionCount} 个标签` : ''}
          </span>
          <div className="spacer" />
          <button className="btn" onClick={onClose} disabled={busy}>
            取消
          </button>
          <button className="btn btn--primary" onClick={apply} disabled={busy || (selectionCount === 0 && !category)}>
            <Icon name={busy ? 'refresh' : 'check'} size={13} className={busy ? 'spin' : undefined} />
            {busy ? '处理中…' : '应用'}
          </button>
        </>
      }
    >
      <div className="settings-grid" style={{ gap: 18 }}>
        <div className="col" style={{ gap: 12 }}>
          <div className="field">
            <span className="field__label">主分类（可选）</span>
            <select className="select" value={category} onChange={(e) => setCategory(e.target.value)}>
              <option value="">不修改</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <span className="field__label">标签写入方式</span>
            <div className="col" style={{ gap: 6 }}>
              {(
                [
                  ['merge', '追加', '保留每个投影已有的标签，只补充选中的'],
                  ['replace', '替换', '选中分组内的标签直接覆盖'],
                ] as const
              ).map(([value, label, desc]) => (
                <label
                  key={value}
                  className="row"
                  style={{
                    gap: 8,
                    padding: '8px 10px',
                    borderRadius: 9,
                    cursor: 'pointer',
                    border: `1px solid ${mode === value ? 'var(--accent-line)' : 'var(--line)'}`,
                    background: mode === value ? 'var(--accent-soft)' : 'transparent',
                  }}
                >
                  <input
                    type="radio"
                    checked={mode === value}
                    onChange={() => setMode(value)}
                    style={{ accentColor: '#4fe6c8' }}
                  />
                  <span className="grow">
                    <b style={{ fontSize: 12 }}>{label}</b>
                    <div className="hint">{desc}</div>
                  </span>
                </label>
              ))}
            </div>
          </div>
        </div>

        <div>
          <div className="section__head">
            <h4>选择要写入的标签</h4>
            <select
              className="select select--sm"
              value={activeCategory}
              onChange={(e) => setCategory(e.target.value)}
              style={{ width: 120 }}
            >
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
          </div>
          <div style={{ maxHeight: 340, overflowY: 'auto', paddingRight: 4 }}>
            <TagEditor
              categories={categories.filter((c) => c.id === activeCategory)}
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
