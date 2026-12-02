import { memo, useMemo } from 'react';
import type { AppConfig, Projection } from '../types';
import { Icon } from './Icon';
import { compactNumber, formatDateShort, sizeLabel } from '../lib/format';
import { isometricDataUrl } from '../lib/iso-thumb';

interface Props {
  projection: Projection;
  /** Batch mode shows a checkbox in the corner. */
  selectable?: boolean;
  checked?: boolean;
  onToggleSelect?: (id: string) => void;
  config: AppConfig | null;
  selected?: boolean;
  layout: 'grid' | 'list';
  onOpen: (id: string) => void;
  onToggleFavorite: (id: string) => void;
}

interface TagView {
  id: string;
  label: string;
  color?: string;
}

function collectTagViews(p: Projection, config: AppConfig | null): TagView[] {
  if (!config) return [];
  const views: TagView[] = [];
  const seen = new Set<string>();
  // Resolve labels against the projection's own category: tag ids are shared
  // across categories but rendered labels (e.g. size thresholds) can differ.
  for (const category of config.tags.categories) {
    if (category.id !== p.mainCategory) continue;
    // Colour tags first: the size/type groups can easily fill the four chip slots.
    const groups = [...category.groups].sort(
      (a, b) => Number((b.tags ?? []).some((t) => /^color_/.test(t.id))) - Number((a.tags ?? []).some((t) => /^color_/.test(t.id))),
    );
    for (const group of groups) {
      const ids = p.tags?.[group.id] ?? [];
      for (const id of ids) {
        if (seen.has(id)) continue;
        const node = findTag(category, id);
        if (!node) continue;
        seen.add(id);
        views.push({ id, label: node.label, color: node.color });
      }
    }
  }
  return views.slice(0, 4);
}

function findTag(category: AppConfig['tags']['categories'][number], tagId: string) {
  for (const group of category.groups) {
    for (const tag of group.tags) {
      if (tag.id === tagId) return tag;
      const child = tag.children?.find((c) => c.id === tagId);
      if (child) return child;
    }
  }
  return undefined;
}

export const ProjectionCard = memo(function ProjectionCard({
  projection: p,
  config,
  selected,
  layout,
  onOpen,
  onToggleFavorite,
  selectable,
  checked,
  onToggleSelect,
}: Props) {
  const thumb = useMemo(() => {
    if (p.thumb) return p.thumb;
    return isometricDataUrl({ id: p.id, topBlocks: p.topBlocks }, 360, 225);
  }, [p.thumb, p.id, p.topBlocks]);

  const tags = useMemo(() => collectTagViews(p, config), [p, config]);
  const category = config?.tags.categories.find((c) => c.id === p.mainCategory);

  return (
    <div
      role="button"
      tabIndex={0}
      className={`card${selected ? ' is-selected' : ''}${layout === 'list' ? ' card--row' : ''}${
        selectable ? ' is-selectable' : ''
      }${checked ? ' is-checked' : ''}`}
      onClick={() => (selectable ? onToggleSelect?.(p.id) : onOpen(p.id))}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          if (selectable) onToggleSelect?.(p.id);
          else onOpen(p.id);
        }
      }}
      title={p.name}
    >
      <div className="card__thumb">
        {p.thumb ? (
          <img src={thumb} alt="" loading="lazy" draggable={false} />
        ) : (
          <img className="card__thumb-fallback" src={thumb} alt="" loading="lazy" draggable={false} />
        )}
        {selectable ? (
          <span
            className={`card__check${checked ? ' is-on' : ''}`}
            aria-hidden
            onClick={(e) => {
              e.stopPropagation();
              onToggleSelect?.(p.id);
            }}
          >
            {checked ? <Icon name="check" size={13} strokeWidth={2.8} /> : null}
          </span>
        ) : null}
        <div className="card__badges">
          {category ? <span className="badge badge--accent">{category.label}</span> : null}
          {p.mainMissing ? <span className="badge badge--danger">文件缺失</span> : null}
          {(p.versions?.length ?? 0) > 1 ? (
            <span className="badge" title={`${p.versions.length} 个版本`}>
              <Icon name="history" size={9} />v{p.versions.length}
            </span>
          ) : null}
        </div>
        <button
          className={`card__fav${p.favorite ? ' is-on' : ''}`}
          onClick={(e) => {
            e.stopPropagation();
            onToggleFavorite(p.id);
          }}
          title={p.favorite ? '取消收藏' : '收藏'}
        >
          <Icon name="star" size={13} fill={!!p.favorite} />
        </button>
      </div>

      <div className="card__body">
        <div className="card__title">{p.name}</div>
        <div className="card__meta">
          <span title="包围盒尺寸">
            <Icon name="box" size={10} />
            {sizeLabel(p.size)}
          </span>
          <span title="非空气方块数">
            <Icon name="cube" size={10} />
            {compactNumber(p.totalBlocks)}
          </span>
          <span style={{ marginLeft: 'auto' }} title="导入时间">
            {formatDateShort(p.addtime)}
          </span>
        </div>
        {tags.length > 0 ? (
          <div className="card__tags">
            {tags.map((t) => (
              <span key={t.id} className="tag-chip">
                {t.color ? <span className="tag-chip__dot" style={{ background: t.color }} /> : null}
                {t.label}
              </span>
            ))}
          </div>
        ) : (
          <div className="card__tags">
            <span className="tag-chip tag-chip--outline" style={{ opacity: 0.6 }}>
              未打标签
            </span>
          </div>
        )}
      </div>
    </div>
  );
});
