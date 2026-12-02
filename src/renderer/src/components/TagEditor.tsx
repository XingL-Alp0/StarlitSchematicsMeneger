import { useMemo } from 'react';
import type { TagCategory, TagGroup, TagSelection } from '../types';

interface Props {
  categories: TagCategory[];
  value: TagSelection;
  onChange: (next: TagSelection) => void;
  compact?: boolean;
}

export function TagEditor({ categories, value, onChange, compact }: Props) {
  const toggle = (group: TagGroup, tagId: string) => {
    const current = value[group.id] ?? [];
    let next: string[];
    if (group.multiple) {
      next = current.includes(tagId) ? current.filter((t) => t !== tagId) : [...current, tagId];
    } else {
      next = current.includes(tagId) ? [] : [tagId];
    }
    const merged = { ...value };
    if (next.length === 0) delete merged[group.id];
    else merged[group.id] = next;
    onChange(merged);
  };

  return (
    <div>
      {categories.map((category) => (
        <div key={category.id} className={compact ? 'tag-group' : 'tag-group'}>
          <div className="tag-group__head">
            <span className="tag-group__label" style={{ color: 'var(--text-1)', fontWeight: 650 }}>
              {category.label}
            </span>
          </div>
          {category.groups.map((group) => (
            <div key={group.id} style={{ marginBottom: compact ? 6 : 10 }}>
              <div className="tag-group__head">
                <span className="tag-group__label">{group.label}</span>
                <span className="tag-group__mode">{group.multiple ? '多选' : '单选'}</span>
              </div>
              <div className="chip-row">
                {group.tags.flatMap((tag) => [tag, ...(tag.children ?? [])]).map((tag) => {
                  const on = (value[group.id] ?? []).includes(tag.id);
                  return (
                    <button
                      key={tag.id}
                      type="button"
                      className={`tag-option${on ? ' is-on' : ''}`}
                      onClick={() => toggle(group, tag.id)}
                      title={tag.rule?.label ?? tag.label}
                    >
                      <span
                        className="tag-option__dot"
                        style={{
                          background: on ? '#04221c' : (tag.color ?? '#5d7290'),
                          opacity: tag.color || on ? 1 : 0.55,
                        }}
                      />
                      {tag.label}
                      {tag.rule ? <span className="tag-option__rule">AUTO</span> : null}
                    </button>
                  );
                })}
                {group.tags.length === 0 ? <span className="hint">暂无标签</span> : null}
              </div>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

export function TagSummary({
  categories,
  value,
  categoryId,
}: {
  categories: TagCategory[];
  value: TagSelection;
  categoryId?: string;
}) {
  const items = useMemo(() => {
    const out: Array<{ id: string; label: string; color?: string; group: string; category: string }> = [];
    const scoped = categoryId ? categories.filter((c) => c.id === categoryId) : categories;
    for (const category of scoped) {
      for (const group of category.groups) {
        const ids = value?.[group.id] ?? [];
        group.tags.forEach((tag) => {
          for (const node of [tag, ...(tag.children ?? [])]) {
            if (ids.includes(node.id)) {
              out.push({ id: node.id, label: node.label, color: node.color, group: group.label, category: category.label });
            }
          }
        });
      }
    }
    return out;
  }, [categories, value, categoryId]);

  if (items.length === 0) return <span className="hint">尚未打标签</span>;

  return (
    <div className="chip-row">
      {items.map((item) => (
        <span key={item.id} className="tag-chip" title={`${item.category} / ${item.group}`}>
          {item.color ? <span className="tag-chip__dot" style={{ background: item.color }} /> : null}
          {item.label}
        </span>
      ))}
    </div>
  );
}
