import { useMemo } from 'react';
import { Icon, type IconName } from './Icon';
import { useApp, colorGroupFor, projectionMatches, allTagsFlat, sortProjections, type Filters } from '../store';
import { hexDistance } from '@shared/colors.js';
import type { AppConfig, Projection, TagCategory, TagNode } from '../types';
import { formatBytes } from '../lib/format';

const CATEGORY_ICONS: Record<string, IconName> = {
  building: 'building',
  redstone: 'redstone',
  other: 'other',
};

function iconFor(category: TagCategory): IconName {
  if (category.icon && category.icon in CATEGORY_ICONS) return CATEGORY_ICONS[category.icon];
  return (category.icon as IconName) ?? 'folder';
}

export function Sidebar() {
  const config = useApp((s) => s.config);
  const projections = useApp((s) => s.projections);
  const filters = useApp((s) => s.filters);
  const setFilters = useApp((s) => s.setFilters);
  const toggleTag = useApp((s) => s.toggleTag);
  const setView = useApp((s) => s.setView);
  const view = useApp((s) => s.view);
  const openImport = useApp((s) => s.openImport);

  if (!config) return <aside className="rail" />;

  const { categories } = config.tags;
  const activeCategory = categories.find((c) => c.id === filters.category) ?? categories[0];

  const counts = useMemo(() => {
    const map = new Map<string, number>();
    let total = 0;
    for (const p of projections) {
      total += 1;
      map.set(p.mainCategory, (map.get(p.mainCategory) ?? 0) + 1);
    }
    map.set('__all__', total);
    return map;
  }, [projections]);

  const allCount = counts.get('__all__') ?? 0;
  const favorites = projections.filter((p) => p.favorite).length;

  const tagCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const p of projections) {
      for (const ids of Object.values(p.tags ?? {})) {
        for (const id of ids) map.set(id, (map.get(id) ?? 0) + 1);
      }
    }
    return map;
  }, [projections]);

  const activeFilterCount =
    Object.values(filters.tags).reduce((acc, v) => acc + v.length, 0) +
    (filters.onlyFavorites ? 1 : 0) +
    (filters.sizeMin != null || filters.sizeMax != null ? 1 : 0) +
    (filters.color ? 1 : 0);

  const palette = colorGroupFor(config, filters.category === '__all__' ? undefined : filters.category);
  const matchedColor = useMemo<TagNode | null>(() => {
    if (!filters.color) return null;
    let best: TagNode | null = null;
    let bestDistance = Infinity;
    for (const tag of palette?.tags ?? []) {
      if (!tag.color) continue;
      const distance = hexDistance(tag.color, filters.color);
      if (distance < bestDistance) {
        best = tag;
        bestDistance = distance;
      }
    }
    return best;
  }, [filters.color, palette]);

  return (
    <aside className="rail">
      <div className="rail__scroll">
        <div className="rail__section" style={{ marginTop: 0 }}>
          <div className="rail__section-head">主分类</div>
          <div className="cat-list">
            {categories.map((category) => (
              <button
                key={category.id}
                className={`cat-item${filters.category === category.id ? ' is-active' : ''}`}
                onClick={() => {
                  setFilters({ category: category.id });
                  setView('library');
                }}
              >
                <span className="cat-item__icon">
                  <Icon name={iconFor(category)} size={14} />
                </span>
                <span className="grow" style={{ textAlign: 'left' }}>
                  {category.label}
                </span>
                <span className="cat-item__count">{counts.get(category.id) ?? 0}</span>
              </button>
            ))}
            <button
              className={`cat-item${filters.category === '__all__' ? ' is-active' : ''}`}
              onClick={() => {
                setFilters({ category: '__all__' });
                setView('library');
              }}
            >
              <span className="cat-item__icon">
                <Icon name="layers" size={14} />
              </span>
              <span className="grow" style={{ textAlign: 'left' }}>
                全部投影
              </span>
              <span className="cat-item__count">{allCount}</span>
            </button>
          </div>
        </div>

        <div className="rail__section">
          <div className="rail__section-head">
            <span>筛选</span>
            {activeFilterCount > 0 ? (
              <button
                onClick={() => setFilters({ tags: {}, onlyFavorites: false, sizeMin: null, sizeMax: null, color: null })}
                title="清除筛选"
              >
                <Icon name="x" size={12} />
              </button>
            ) : null}
          </div>

          <button
            className={`cat-item${filters.onlyFavorites ? ' is-active' : ''}`}
            style={{ height: 30 }}
            onClick={() => setFilters({ onlyFavorites: !filters.onlyFavorites })}
          >
            <span className="cat-item__icon" style={{ width: 20, height: 20, background: 'none' }}>
              <Icon
                name="star"
                size={14}
                fill={filters.onlyFavorites}
                style={{ color: filters.onlyFavorites ? 'var(--gold)' : 'var(--text-3)' }}
              />
            </span>
            <span className="grow" style={{ textAlign: 'left' }}>
              收藏
            </span>
            <span className="cat-item__count">{favorites}</span>
          </button>

          <div className="tag-filters">
            {activeCategory?.groups
              // Colour tags have their own dedicated filter below; listing them twice is noise.
              .filter((group) => !(group.tags ?? []).some((tag) => /^color_/.test(tag.id)))
              .map((group) => (
              <div key={group.id} className="tag-group">
                <div className="tag-group__head">
                  <span className="tag-group__label">{group.label}</span>
                  <span className="tag-group__mode">{group.multiple ? '多选' : '单选'}</span>
                </div>
                <div className="chip-row">
                  {group.tags.flatMap((tag) => [tag, ...(tag.children ?? [])]).map((tag) => {
                    const on = (filters.tags[group.id] ?? []).includes(tag.id);
                    const count = tagCounts.get(tag.id) ?? 0;
                    return (
                      <button
                        key={tag.id}
                        className={`chip chip--sm${on ? ' is-on' : ''}`}
                        onClick={() => toggleTag(group.id, tag.id)}
                        title={`${count} 个投影`}
                      >
                        {tag.color ? (
                          <span className="chip__dot" style={{ background: tag.color }} />
                        ) : null}
                        {tag.label}
                        {count > 0 ? <span className="dim" style={{ fontFamily: 'var(--font-mono)' }}>{count}</span> : null}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>

          <div className="tag-group">
            <div className="tag-group__head">
              <span className="tag-group__label">体积范围</span>
            </div>
            <div className="chip-row">
              {[
                { label: '小 <200', min: null, max: 199 },
                { label: '中 200-4k', min: 200, max: 4000 },
                { label: '大 4k-25k', min: 4000, max: 25000 },
                { label: '超大 >25k', min: 25000, max: null },
              ].map((preset) => {
                const on = filters.sizeMin === preset.min && filters.sizeMax === preset.max;
                return (
                  <button
                    key={preset.label}
                    className={`chip chip--sm${on ? ' is-on' : ''}`}
                    onClick={() =>
                      setFilters(
                        on
                          ? { sizeMin: null, sizeMax: null }
                          : { sizeMin: preset.min, sizeMax: preset.max },
                      )
                    }
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="tag-group">
            <div className="tag-group__head">
              <span className="tag-group__label">颜色</span>
              {filters.color ? (
                <span className="tag-group__mode" style={{ color: 'var(--text-2)' }}>
                  {matchedColor ? `匹配：${matchedColor.label}` : '自定义'}
                </span>
              ) : null}
            </div>
            <div className="color-filter">
              <label className="color-filter__pick" title="选择颜色">
                <input
                  type="color"
                  value={filters.color ?? '#4a7fd0'}
                  onChange={(e) => setFilters({ color: e.target.value })}
                />
                <span
                  className="color-filter__preview"
                  style={{ background: filters.color ?? 'transparent' }}
                />
              </label>
              <div className="color-filter__dots">
                {(palette?.tags ?? []).map((tag) => (
                  <button
                    key={tag.id}
                    className={`color-dot${matchedColor?.id === tag.id ? ' is-on' : ''}`}
                    style={{ background: tag.color }}
                    title={tag.label}
                    onClick={() => setFilters({ color: matchedColor?.id === tag.id ? null : tag.color ?? null })}
                  />
                ))}
              </div>
              {filters.color ? (
                <button
                  className="icon-btn"
                  title="清除颜色"
                  onClick={() => setFilters({ color: null })}
                  style={{ width: 20, height: 20 }}
                >
                  <Icon name="x" size={11} />
                </button>
              ) : null}
            </div>
          </div>
        </div>

        <div className="rail__section">
          <div className="rail__section-head">快捷操作</div>
          <div className="col" style={{ gap: 4 }}>
            <button className="rail__nav-item" onClick={() => openImport()} style={{ height: 30 }}>
              <Icon name="import" size={14} />
              导入投影…
              <span className="rail__nav-badge">Ctrl O</span>
            </button>
            <button className="rail__nav-item" onClick={() => setView('games')} style={{ height: 30 }}>
              <Icon name="gamepad" size={14} />
              游戏版本
            </button>
            <button className="rail__nav-item" onClick={() => setView('tags')} style={{ height: 30 }}>
              <Icon name="tags" size={14} />
              管理标签
            </button>
          </div>
        </div>
      </div>

      <div className="rail__footer">
        <div className="rail__storage">
          <div className="row row--between">
            <span>
              库存 <b>{allCount}</b> 个投影
            </span>
            <button
              className="icon-btn"
              style={{ width: 20, height: 20 }}
              title="打开库存目录"
              onClick={() => window.starlit.shell.openPath(config.libraryRoot)}
            >
              <Icon name="folderOpen" size={12} />
            </button>
          </div>
          <div className="rail__storage-button" title={config.libraryRoot}>
            <Icon name="folder" size={11} />
            <span
              style={{
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                direction: 'rtl',
                textAlign: 'left',
              }}
            >
              {config.libraryRoot}
            </span>
          </div>
        </div>
        <button
          className={`rail__nav-item${view === 'settings' ? ' is-active' : ''}`}
          onClick={() => setView('settings')}
          style={{ height: 30 }}
        >
          <Icon name="settings" size={14} />
          设置
        </button>
      </div>
    </aside>
  );
}

export function useFilteredProjections(): Projection[] {
  const projections = useApp((s) => s.projections);
  const filters = useApp((s) => s.filters);
  const sort = useApp((s) => s.sort);
  const config = useApp((s) => s.config);
  return useMemo(
    () => sortProjections(projections.filter((p) => projectionMatches(p, filters, config)), sort),
    [projections, filters, sort, config],
  );
}

export { allTagsFlat, formatBytes };
export type { Filters, AppConfig };
