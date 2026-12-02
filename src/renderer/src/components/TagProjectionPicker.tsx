import { useEffect, useMemo, useState } from 'react';
import { Icon } from './Icon';
import { Modal } from './Common';
import { useApp } from '../store';
import { isometricDataUrl } from '../lib/iso-thumb';
import type { TagNode } from '../types';

/**
 * Pick projections to receive one tag.  Opened from 标签规则 → tag → 「+ 投影」.
 *
 * Rows already carrying the tag are marked and start unchecked, so applying the
 * dialog twice cannot silently rewrite anything.
 */
export function TagProjectionPicker({
  groupId,
  tag,
  multiple,
  onClose,
}: {
  groupId: string;
  tag: TagNode;
  multiple: boolean;
  onClose: () => void;
}) {
  const projections = useApp((s) => s.projections);
  const applyTagToProjections = useApp((s) => s.applyTagToProjections);
  const toast = useApp((s) => s.toast);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [busy, onClose]);

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = q
      ? projections.filter((p) =>
          [p.name, p.originalName, p.author, p.description].filter(Boolean).join(' ').toLowerCase().includes(q),
        )
      : projections;
    return [...list].sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN'));
  }, [projections, query]);

  const toggle = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const apply = async () => {
    const ids = [...selected];
    if (ids.length === 0) {
      toast('info', '还没有选择投影');
      return;
    }
    setBusy(true);
    try {
      const done = await applyTagToProjections(groupId, tag.id, ids, multiple);
      toast('success', `已为 ${done} 个投影添加「${tag.label}」`);
      onClose();
    } finally {
      setBusy(false);
    }
  };

  const selectable = rows.filter((p) => !(p.tags?.[groupId] ?? []).includes(tag.id));

  return (
    <Modal
      title={`给投影添加「${tag.label}」`}
      icon={
        tag.color ? (
          <span className="color-swatch" style={{ background: tag.color, width: 16, height: 16 }} />
        ) : (
          <Icon name="tags" size={16} style={{ color: 'var(--accent)' }} />
        )
      }
      onClose={busy ? () => {} : onClose}
      dismissable={!busy}
      wide
      footer={
        <>
          <span className="hint">
            已选 <b style={{ color: 'var(--accent)' }}>{selected.size}</b> / {rows.length} 个投影
            {multiple ? ' · 追加，不覆盖已有标签' : ' · 单选分组，会替换该分组内已有标签'}
          </span>
          <div className="spacer" />
          <button className="btn" onClick={onClose} disabled={busy}>
            取消
          </button>
          <button className="btn btn--primary" onClick={apply} disabled={busy || selected.size === 0}>
            <Icon name={busy ? 'refresh' : 'check'} size={13} className={busy ? 'spin' : undefined} />
            {busy ? '处理中…' : '添加标签'}
          </button>
        </>
      }
    >
      <div className="row" style={{ gap: 8, marginBottom: 10 }}>
        <input
          className="input grow"
          placeholder="搜索投影名称 / 作者…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          autoFocus
        />
        <button
          className="btn btn--sm"
          onClick={() => setSelected(new Set(selectable.map((p) => p.id)))}
          disabled={selectable.length === 0}
        >
          全选
        </button>
        <button className="btn btn--sm" onClick={() => setSelected(new Set())} disabled={selected.size === 0}>
          清空
        </button>
      </div>

      <div className="picker-list">
        {rows.length === 0 ? <div className="hint">没有匹配的投影</div> : null}
        {rows.map((p) => {
          const has = (p.tags?.[groupId] ?? []).includes(tag.id);
          const on = selected.has(p.id);
          const thumb = p.thumb ?? isometricDataUrl({ id: p.id, topBlocks: p.topBlocks }, 120, 80);
          return (
            <div
              key={p.id}
              className={`picker-row${on ? ' is-on' : ''}`}
              onClick={() => toggle(p.id)}
              role="checkbox"
              aria-checked={on}
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === ' ' || e.key === 'Enter') {
                  e.preventDefault();
                  toggle(p.id);
                }
              }}
            >
              <input type="checkbox" checked={on} readOnly style={{ accentColor: '#4fe6c8' }} />
              <img className="picker-row__thumb" src={thumb} alt="" draggable={false} />
              <div className="grow" style={{ minWidth: 0 }}>
                <div className="picker-row__name">{p.name}</div>
                <div className="picker-row__meta">
                  {p.size ? `${p.size.x}×${p.size.y}×${p.size.z}` : '—'}
                  {' · '}
                  {p.totalBlocks?.toLocaleString() ?? 0} 方块
                  {p.author ? ` · ${p.author}` : ''}
                </div>
              </div>
              {has ? <span className="picker-row__has">已包含</span> : null}
            </div>
          );
        })}
      </div>
    </Modal>
  );
}
