import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AgentSuggestion } from '../bridge';
import type { AppConfig, Projection } from '../types';
import { useApp } from '../store';
import { Icon } from './Icon';
import { Modal } from './Common';

interface Row {
  id: string;
  name: string;
  suggestion: AgentSuggestion | null;
  error: string | null;
  enabled: boolean;
}

interface Props {
  ids: string[];
  onClose(): void;
}

/** groupId -> { label, tags: Map<tagId, label>, categoryId } */
function tagIndex(config: AppConfig | null) {
  const map = new Map<string, { label: string; categoryId: string; tags: Map<string, string> }>();
  for (const category of config?.tags.categories ?? []) {
    for (const group of category.groups ?? []) {
      map.set(group.id, {
        label: group.label,
        categoryId: category.id,
        tags: new Map((group.tags ?? []).map((t) => [t.id, t.label])),
      });
    }
  }
  return map;
}

/**
 * 「AI 整理」: asks the configured agent endpoint for a category + tags per
 * projection, shows the proposal for review, then applies what is ticked.
 */
export function AgentOrganizeDialog({ ids, onClose }: Props) {
  const config = useApp((s) => s.config);
  const projections = useApp((s) => s.projections);
  const suggestAgent = useApp((s) => s.suggestAgent);
  const applyAgentSuggestions = useApp((s) => s.applyAgentSuggestions);
  const toast = useApp((s) => s.toast);

  const [rows, setRows] = useState<Row[]>([]);
  const [running, setRunning] = useState(true);
  const [applying, setApplying] = useState(false);
  const [mode, setMode] = useState<'append' | 'replace'>('append');
  const cancelled = useRef(false);

  const index = useMemo(() => tagIndex(config), [config]);
  const byId = useMemo(() => new Map<string, Projection>(projections.map((p) => [p.id, p])), [projections]);
  const categoryLabel = useCallback(
    (id: string | null | undefined) =>
      config?.tags.categories.find((c) => c.id === id)?.label ?? id ?? '',
    [config],
  );

  useEffect(() => {
    let alive = true;
    setRunning(true);
    setRows(ids.map((id) => ({ id, name: byId.get(id)?.name ?? id, suggestion: null, error: null, enabled: true })));
    (async () => {
      for (const id of ids) {
        if (!alive || cancelled.current) break;
        try {
          const suggestion = await suggestAgent(id);
          if (!alive) return;
          setRows((prev) =>
            prev.map((row) => (row.id === id ? { ...row, suggestion, enabled: true } : row)),
          );
        } catch (err) {
          if (!alive) return;
          setRows((prev) =>
            prev.map((row) =>
              row.id === id ? { ...row, error: err instanceof Error ? err.message : String(err), enabled: false } : row,
            ),
          );
        }
      }
      if (alive) setRunning(false);
    })();
    return () => {
      alive = false;
      cancelled.current = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ids.join(','),  ]);

  const done = rows.filter((r) => r.suggestion || r.error).length;
  const selected = rows.filter((r) => r.enabled && r.suggestion && Object.keys(r.suggestion.tags).length > 0);

  const apply = async () => {
    setApplying(true);
    try {
      const applied = await applyAgentSuggestions(
        selected.map((row) => ({
          id: row.id,
          tags: row.suggestion?.tags ?? {},
          categoryId: row.suggestion?.categoryId,
        })),
        mode,
      );
      toast('info', `AI 整理完成：已更新 ${applied} 个投影`);
      onClose();
    } catch (err) {
      toast('error', `应用失败：${err instanceof Error ? err.message : String(err)}`);
      setApplying(false);
    }
  };

  return (
    <Modal
      title={`AI 整理（${ids.length} 个投影）`}
      icon={<Icon name="sparkles" size={16} />}
      wide
      onClose={onClose}
      footer={
        <>
          <span className="muted" style={{ fontSize: 12, marginRight: 'auto' }}>
            {running ? `分析中 ${done} / ${rows.length}…` : `已选 ${selected.length} / ${rows.length}`}
          </span>
          <button className="btn btn--sm" onClick={onClose} disabled={applying}>
            取消
          </button>
          <button
            className="btn btn--primary btn--sm"
            onClick={apply}
            disabled={running || applying || selected.length === 0}
          >
            <Icon name="check" size={12} />
            {applying ? '应用中…' : `应用 ${selected.length} 个`}
          </button>
        </>
      }
    >
      <div className="row" style={{ gap: 8, marginBottom: 10, alignItems: 'center' }}>
        <span className="muted" style={{ fontSize: 12 }}>
          写入方式
        </span>
        <div className="row" style={{ gap: 6 }}>
          <button className={`btn btn--sm${mode === 'append' ? ' btn--primary' : ''}`} onClick={() => setMode('append')}>
            追加
          </button>
          <button className={`btn btn--sm${mode === 'replace' ? ' btn--primary' : ''}`} onClick={() => setMode('replace')}>
            覆盖对应分组
          </button>
        </div>
        <span className="muted" style={{ fontSize: 11 }}>
          只写入体系内存在的标签，模型编造的 id 会被丢弃
        </span>
      </div>

      <div className="picker-list">
        {rows.map((row) => {
          const label = row.suggestion?.categoryId ? categoryLabel(row.suggestion.categoryId) : '';
          return (
            <label key={row.id} className={`picker-row${row.enabled ? ' is-on' : ''}`}>
              <input
                type="checkbox"
                checked={row.enabled}
                disabled={!row.suggestion || Boolean(row.error)}
                onChange={(e) =>
                  setRows((prev) => prev.map((r) => (r.id === row.id ? { ...r, enabled: e.target.checked } : r)))
                }
              />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div className="picker-row__name">
                  {row.name}
                  {label && <span className="chip chip--sm" style={{ marginLeft: 8 }}>{label}</span>}
                </div>
                {row.error ? (
                  <div className="picker-row__meta" style={{ color: 'var(--danger, #e06666)' }}>{row.error}</div>
                ) : row.suggestion ? (
                  <div className="row" style={{ gap: 6, flexWrap: 'wrap', marginTop: 4 }}>
                    {Object.entries(row.suggestion.tags).map(([groupId, tagIds]) => {
                      const group = index.get(groupId);
                      return tagIds.map((tagId) => (
                        <span key={`${groupId}:${tagId}`} className="chip chip--sm">
                          {group ? `${group.label}·` : ''}
                          {group?.tags.get(tagId) ?? tagId}
                        </span>
                      ));
                    })}
                    {Object.keys(row.suggestion.tags).length === 0 && (
                      <span className="muted" style={{ fontSize: 11 }}>没有需要调整的标签</span>
                    )}
                    {row.suggestion.reason && (
                      <span className="muted" style={{ fontSize: 11 }}>{row.suggestion.reason}</span>
                    )}
                  </div>
                ) : (
                  <div className="picker-row__meta">等待分析…</div>
                )}
              </div>
            </label>
          );
        })}
      </div>
    </Modal>
  );
}

