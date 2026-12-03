import { useMemo, useState } from 'react';
import { Icon } from './Icon';
import { ProjectionCard } from './ProjectionCard';
import { useApp, tagLabel } from '../store';
import { useFilteredProjections } from './Sidebar';
import { useThumbnailBaker } from '../lib/useThumbnailBaker';
import { BatchTagDialog } from './BatchTagDialog';
import { AgentOrganizeDialog } from './AgentOrganizeDialog';
import { EmptyState } from './Common';
import { sortProjections, type SortKey } from '../store';
import { formatNumber } from '../lib/format';

const SORT_OPTIONS: Array<{ key: SortKey; label: string }> = [
  { key: 'addtime_desc', label: '最近导入' },
  { key: 'addtime_asc', label: '最早上传' },
  { key: 'name_asc', label: '名称排序' },
  { key: 'blocks_desc', label: '方块最多' },
  { key: 'volume_desc', label: '体积最大' },
  { key: 'size_desc', label: '最长边最大' },
];

export function LibraryView() {
  const config = useApp((s) => s.config);
  const projections = useApp((s) => s.projections);
  const filters = useApp((s) => s.filters);
  const sort = useApp((s) => s.sort);
  const setSort = useApp((s) => s.setSort);
  const setFilters = useApp((s) => s.setFilters);
  const select = useApp((s) => s.select);
  const selectedId = useApp((s) => s.selectedId);
  const reloadLibrary = useApp((s) => s.reloadLibrary);
  const loading = useApp((s) => s.loadingLibrary);
  const openImport = useApp((s) => s.openImport);
  const updateProjection = useApp((s) => s.updateProjection);
  const layout = (config?.ui?.view as 'grid' | 'list') ?? 'grid';

  const items = useFilteredProjections();
  const packId = useApp((s) => s.pack.active?.meta.id ?? null);
  const packImporting = useApp((s) => s.pack.importing);
  const importPack = useApp((s) => s.importPack);
  const batchMode = useApp((s) => s.batchMode);
  const checkedIds = useApp((s) => s.checkedIds);
  const setBatchMode = useApp((s) => s.setBatchMode);
  const toggleChecked = useApp((s) => s.toggleChecked);
  const setChecked = useApp((s) => s.setChecked);
  const batchDelete = useApp((s) => s.batchDelete);
  const [batchDialog, setBatchDialog] = useState(false);
  const [agentIds, setAgentIds] = useState<string[] | null>(null);
  useThumbnailBaker(projections, packId);

  const title = useMemo(() => {
    if (filters.category === '__all__') return '全部投影';
    const cat = config?.tags.categories.find((c) => c.id === filters.category);
    return cat?.label ?? '投影库';
  }, [filters.category, config]);

  const activeChips = useMemo(() => {
    const chips: Array<{ key: string; label: string; onClear: () => void }> = [];
    for (const [groupId, ids] of Object.entries(filters.tags)) {
      for (const id of ids) {
        const label = tagLabel(config, id, filters.category === '__all__' ? undefined : filters.category);
        chips.push({
          key: `${groupId}:${id}`,
          label,
          onClear: () => {
            const next = (filters.tags[groupId] ?? []).filter((t) => t !== id);
            const tags = { ...filters.tags };
            if (next.length) tags[groupId] = next;
            else delete tags[groupId];
            setFilters({ tags });
          },
        });
      }
    }
    if (filters.onlyFavorites) chips.push({ key: 'fav', label: '仅收藏', onClear: () => setFilters({ onlyFavorites: false }) });
    if (filters.sizeMin != null || filters.sizeMax != null) {
      chips.push({
        key: 'size',
        label: `体积 ${filters.sizeMin ?? 0} - ${filters.sizeMax ?? '∞'}`,
        onClear: () => setFilters({ sizeMin: null, sizeMax: null }),
      });
    }
    return chips;
  }, [filters, config, setFilters]);

  const totalBlocks = items.reduce((acc, p) => acc + (p.totalBlocks ?? 0), 0);
  const totalVolume = items.reduce((acc, p) => acc + (p.totalVolume ?? 0), 0);

  const setLayout = (view: 'grid' | 'list') => {
    window.starlit.config.update({ ui: { ...(config?.ui ?? {}), view } }).then((next) => {
      useApp.setState({ config: next });
    });
  };

  return (
    <>
      <div className="main__header">
        <div className="main__heading">
          <h1>{title}</h1>
          <span>
            {items.length} 个投影 · {formatNumber(totalBlocks)} 方块 · {formatNumber(totalVolume)} 格体积
          </span>
        </div>
        <div className="main__header-actions">
          <button className="btn btn--sm" onClick={() => reloadLibrary()} disabled={loading} title="重新扫描库存">
            <Icon name={loading ? 'refresh' : 'scan'} size={13} className={loading ? 'spin' : undefined} />
            刷新
          </button>
          <button
            className="btn btn--sm"
            onClick={() => useApp.getState().openGameImport()}
            title="扫描游戏目录 schematics 文件夹并导入到投影库"
          >
            <Icon name="folderOpen" size={13} />
            从游戏目录导入
          </button>
          <select
            className="select"
            style={{ height: 28, fontSize: 11.5 }}
            value={sort}
            onChange={(e) => setSort(e.target.value as SortKey)}
            title="排序方式"
          >
            {SORT_OPTIONS.map((o) => (
              <option key={o.key} value={o.key}>
                {o.label}
              </option>
            ))}
          </select>
          <div className="row" style={{ gap: 2, background: 'rgba(255,255,255,.04)', borderRadius: 8, padding: 2 }}>
            <button
              className={`icon-btn${layout === 'grid' ? ' is-active' : ''}`}
              onClick={() => setLayout('grid')}
              title="网格视图"
            >
              <Icon name="grid" size={14} />
            </button>
            <button
              className={`icon-btn${layout === 'list' ? ' is-active' : ''}`}
              onClick={() => setLayout('list')}
              title="列表视图"
            >
              <Icon name="layers" size={14} />
            </button>
          </div>
          <button
            className={`btn btn--sm${batchMode ? ' btn--primary' : ''}`}
            onClick={() => setBatchMode(!batchMode)}
            title="多选投影，批量打标签或删除"
          >
            <Icon name="check" size={13} />
            {batchMode ? '退出批量' : '批量管理'}
          </button>
          <button className="btn btn--primary btn--sm" onClick={() => openImport()}>
            <Icon name="import" size={13} strokeWidth={2.1} />
            导入投影
          </button>
        </div>
      </div>

      <div className="tabbar" role="tablist" aria-label="主分类">
        {[
          ...(config?.tags.categories ?? []).map((c) => ({ id: c.id, label: c.label })),
          { id: '__all__', label: '全部' },
        ].map((c) => (
          <button
            key={c.id}
            role="tab"
            aria-selected={filters.category === c.id}
            className={`tabbar__tab${filters.category === c.id ? ' is-active' : ''}`}
            onClick={() => setFilters({ category: c.id })}
          >
            {c.label}
            <span className="tabbar__count">
              {c.id === '__all__'
                ? projections.length
                : projections.filter((p) => p.mainCategory === c.id).length}
            </span>
          </button>
        ))}
      </div>

      <div className="main__body">
        <div className="main__scroll">
          {!packId ? (
            <div className="pack-banner">
              <div className="pack-banner__icon">
                <Icon name="palette" size={18} />
              </div>
              <div className="grow">
                <b>预览尚未使用游戏贴图</b>
                <div className="hint">
                  导入你自己的 <code>26.3.jar</code>（或对应版本的客户端 jar），预览会按游戏内模型与贴图渲染。
                  本程序不内置任何 Minecraft 素材。
                </div>
              </div>
              <button className="btn btn--primary btn--sm" onClick={() => importPack()} disabled={packImporting}>
                <Icon name={packImporting ? 'refresh' : 'import'} size={12} className={packImporting ? 'spin' : undefined} />
                导入 jar
              </button>
            </div>
          ) : null}
          {activeChips.length > 0 ? (
            <div className="filterbar">
              <span className="filterbar__label">筛选</span>
              {activeChips.map((chip) => (
                <button key={chip.key} className="chip is-on" onClick={chip.onClear} title="点击移除">
                  {chip.label}
                  <Icon name="x" size={10} />
                </button>
              ))}
              <button
                className="chip"
                onClick={() => setFilters({ tags: {}, onlyFavorites: false, sizeMin: null, sizeMax: null })}
              >
                清除全部
              </button>
            </div>
          ) : null}

          {batchMode ? (
            <div className="batch-bar">
              <Icon name="check" size={14} style={{ color: 'var(--accent)' }} />
              <span>
                已选 <b>{checkedIds.length}</b> 个
              </span>
              <button
                className="btn btn--sm btn--ghost"
                onClick={() => setChecked(items.map((p) => p.id))}
              >
                全选当前 {items.length} 个
              </button>
              <button className="btn btn--sm btn--ghost" onClick={() => setChecked([])}>
                清空
              </button>
              <div className="grow" />
              <button
                className="btn btn--sm"
                disabled={checkedIds.length === 0}
                onClick={() => setBatchDialog(true)}
              >
                <Icon name="tags" size={12} />
                批量打标签
              </button>
              <button
                className="btn btn--sm"
                disabled={checkedIds.length === 0 || !config?.agentKey}
                title={config?.agentKey ? '让配置的 Agent 自动分类与打标签' : '请先在设置里配置 Agent 接口与 API Key'}
                onClick={() => setAgentIds(checkedIds)}
              >
                <Icon name="sparkles" size={12} />
                AI 整理
              </button>
              <button
                className="btn btn--sm btn--danger"
                disabled={checkedIds.length === 0}
                onClick={() => {
                  if (!window.confirm(`确定删除选中的 ${checkedIds.length} 个投影吗？此操作不可撤销。`)) return;
                  void batchDelete();
                }}
              >
                <Icon name="trash" size={12} />
                删除选中
              </button>
              <button className="btn btn--sm btn--ghost" onClick={() => setBatchMode(false)}>
                取消
              </button>
            </div>
          ) : null}

          {items.length === 0 ? (
            projections.length === 0 ? (
              <EmptyState
                icon="cube"
                title="投影库还是空的"
                actions={
                  <>
                    <button className="btn btn--primary" onClick={() => openImport()}>
                      <Icon name="import" size={14} />
                      导入 .litematic
                    </button>
                    <button className="btn" onClick={() => useApp.getState().openGameImport()}>
                      <Icon name="folderOpen" size={14} />
                      从游戏目录导入
                    </button>
                  </>
                }
              >
                把 Litematica 投影文件拖进窗口，或点击导入。支持多选、多角度预览、标签归档与版本管理。
              </EmptyState>
            ) : (
              <EmptyState
                icon="filter"
                title="没有符合筛选条件的投影"
                actions={
                  <button
                    className="btn"
                    onClick={() => setFilters({ tags: {}, onlyFavorites: false, sizeMin: null, sizeMax: null, search: '' })}
                  >
                    清除全部筛选
                  </button>
                }
              >
                试试减少标签条件，或切换到其它主分类。
              </EmptyState>
            )
          ) : (
            <div className={`grid${layout === 'list' ? ' grid--list' : ''} view-enter`}>
              {items.map((p) => (
                <ProjectionCard
                  key={p.id}
                  projection={p}
                  config={config}
                  layout={layout}
                  selected={p.id === selectedId}
                  onOpen={(id) => select(id)}
                  onToggleFavorite={(id) => updateProjection(id, { favorite: !p.favorite })}
                  selectable={batchMode}
                  checked={checkedIds.includes(p.id)}
                  onToggleSelect={toggleChecked}
                />
              ))}
            </div>
          )}
          {items.length > 0 ? (
            <div className="kbd-hint" style={{ justifyContent: 'center', marginTop: 22 }}>
              <kbd>Ctrl</kbd>
              <kbd>F</kbd> 搜索
              <span style={{ width: 10 }} />
              <kbd>Ctrl</kbd>
              <kbd>O</kbd> 导入
              <span style={{ width: 10 }} />
              <span>拖入 .litematic 也可直接导入</span>
            </div>
          ) : null}
        </div>
      </div>
      {batchDialog ? <BatchTagDialog onClose={() => setBatchDialog(false)} /> : null}
      {agentIds ? <AgentOrganizeDialog ids={agentIds} onClose={() => setAgentIds(null)} /> : null}
    </>
  );
}

export { sortProjections };

