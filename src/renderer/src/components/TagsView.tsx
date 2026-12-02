import { useEffect, useMemo, useState } from 'react';
import { Icon } from './Icon';
import { SectionHead } from './Common';
import { TagProjectionPicker } from './TagProjectionPicker';
import { useApp, allTagsFlat } from '../store';
import type { TagCategory, TagConfig, TagGroup, TagNode } from '../types';
import { sizeLabel } from '../lib/format';

export function TagsView() {
  const config = useApp((s) => s.config);
  const projections = useApp((s) => s.projections);
  const toast = useApp((s) => s.toast);
  const [draft, setDraft] = useState<TagConfig | null>(config?.tags ?? null);
  const [dirty, setDirty] = useState(false);
  const [newCategory, setNewCategory] = useState('');
  const [newTag, setNewTag] = useState<Record<string, string>>({});
  const [picker, setPicker] = useState<{ groupId: string; tag: TagNode; multiple: boolean } | null>(null);

  useEffect(() => {
    if (config?.tags && !dirty) setDraft(structuredClone(config.tags));
  }, [config?.tags, dirty]);

  const usage = useMemo(() => {
    const map = new Map<string, number>();
    for (const p of projections) {
      for (const ids of Object.values(p.tags ?? {})) for (const id of ids) map.set(id, (map.get(id) ?? 0) + 1);
    }
    return map;
  }, [projections]);

  if (!draft) return null;

  const update = (fn: (d: TagConfig) => void) => {
    const next = structuredClone(draft);
    fn(next);
    setDraft(next);
    setDirty(true);
  };

  const save = async () => {
    try {
      const next = await window.starlit.config.saveTags(draft);
      useApp.setState({ config: next });
      setDirty(false);
      toast('success', '标签规则已保存');
    } catch (err) {
      toast('error', `保存失败：${(err as Error).message}`);
    }
  };

  const addCategory = () => {
    const label = newCategory.trim();
    if (!label) return;
    update((d) => {
      d.categories.push({
        id: `cat_${Date.now().toString(36)}`,
        label,
        icon: 'folder',
        kind: 'custom',
        groups: [
          {
            id: `grp_${Date.now().toString(36)}`,
            label: '标签',
            multiple: true,
            display: 'chips',
            tags: [],
          },
        ],
      });
    });
    setNewCategory('');
  };

  const addTag = (category: TagCategory, group: TagGroup) => {
    const key = `${category.id}:${group.id}`;
    const label = (newTag[key] ?? '').trim();
    if (!label) return;
    update((d) => {
      const cat = d.categories.find((c) => c.id === category.id);
      const grp = cat?.groups.find((g) => g.id === group.id);
      grp?.tags.push({ id: `tag_${Date.now().toString(36)}`, label });
    });
    setNewTag((s) => ({ ...s, [key]: '' }));
  };

  const removeTag = (categoryId: string, groupId: string, tagId: string) => {
    update((d) => {
      const cat = d.categories.find((c) => c.id === categoryId);
      const grp = cat?.groups.find((g) => g.id === groupId);
      if (grp) grp.tags = grp.tags.filter((t) => t.id !== tagId);
    });
  };

  const setTagColor = (categoryId: string, groupId: string, tagId: string, color: string) => {
    update((d) => {
      const cat = d.categories.find((c) => c.id === categoryId);
      const grp = cat?.groups.find((g) => g.id === groupId);
      const tag = grp?.tags.find((t) => t.id === tagId);
      if (tag) tag.color = color;
    });
  };

  const removeCategory = (categoryId: string) => {
    if (!window.confirm('删除该分类及其所有标签？已有投影的标签数据不会被删除，但将不再显示。')) return;
    update((d) => {
      d.categories = d.categories.filter((c) => c.id !== categoryId);
    });
  };

  const addGroup = (categoryId: string) => {
    update((d) => {
      const cat = d.categories.find((c) => c.id === categoryId);
      cat?.groups.push({
        id: `grp_${Date.now().toString(36)}`,
        label: '新分组',
        multiple: true,
        display: 'chips',
        tags: [],
      });
    });
  };

  const rename = (path: 'category' | 'group' | 'tag', ids: { cat: string; grp?: string; tag?: string }, value: string) => {
    update((d) => {
      const cat = d.categories.find((c) => c.id === ids.cat);
      if (!cat) return;
      if (path === 'category') cat.label = value;
      const grp = cat.groups.find((g) => g.id === ids.grp);
      if (!grp) return;
      if (path === 'group') grp.label = value;
      const tag = grp.tags.find((t) => t.id === ids.tag);
      if (tag) tag.label = value;
    });
  };

  const totalTags = useMemo(() => {
    let n = 0;
    for (const c of draft.categories) {
      for (const g of c.groups) {
        n += g.tags.reduce((acc, t) => acc + 1 + (t.children?.length ?? 0), 0);
      }
    }
    return n;
  }, [draft]);

  return (
    <>
      <div className="main__header">
        <div className="main__heading">
          <h1>标签规则</h1>
          <span>
            {draft.categories.length} 个分类 · {totalTags} 个标签 · 点标签后的「投影」可批量分配
          </span>
        </div>
        <div className="main__header-actions">
          {dirty ? (
            <button className="btn btn--sm" onClick={() => { setDraft(structuredClone(config!.tags)); setDirty(false); }}>
              放弃修改
            </button>
          ) : null}
          <button className="btn btn--primary btn--sm" onClick={save} disabled={!dirty}>
            <Icon name="save" size={13} />
            保存
          </button>
        </div>
      </div>

      <div className="main__body">
        <div className="main__scroll">
          <div className="settings-grid" style={{ gridTemplateColumns: '1.4fr 1fr' }}>
            <div className="col" style={{ gap: 12 }}>
              <SectionHead title="分类与标签" />
              {draft.categories.map((category) => (
                <div key={category.id} className="tag-editor-cat">
                  <div className="tag-editor-cat__head">
                    <Icon name="folder" size={13} style={{ color: 'var(--text-3)' }} />
                    <input
                      className="input"
                      style={{ height: 26, maxWidth: 180, background: 'transparent', border: 'none', padding: '0 4px', fontWeight: 600 }}
                      value={category.label}
                      onChange={(e) => rename('category', { cat: category.id }, e.target.value)}
                    />
                    {category.kind === 'builtin' ? <span className="badge">内置</span> : null}
                    <div className="grow" />
                    <button className="btn btn--sm btn--ghost" onClick={() => addGroup(category.id)}>
                      <Icon name="plus" size={11} />
                      分组
                    </button>
                    {category.kind === 'custom' ? (
                      <button className="icon-btn" onClick={() => removeCategory(category.id)} title="删除分类">
                        <Icon name="trash" size={12} />
                      </button>
                    ) : null}
                  </div>

                  {category.groups.map((group) => {
                    const key = `${category.id}:${group.id}`;
                    return (
                      <div key={group.id} className="tag-editor-group">
                        <div className="tag-group__head">
                          <input
                            className="input"
                            style={{ height: 24, maxWidth: 120, background: 'transparent', border: 'none', padding: '0 4px', fontSize: 11.5, color: 'var(--text-2)' }}
                            value={group.label}
                            onChange={(e) => rename('group', { cat: category.id, grp: group.id }, e.target.value)}
                          />
                          <button
                            className={`chip chip--sm${group.multiple ? ' is-on' : ''}`}
                            onClick={() =>
                              update((d) => {
                                const g = d.categories.find((c) => c.id === category.id)?.groups.find((x) => x.id === group.id);
                                if (g) g.multiple = !g.multiple;
                              })
                            }
                            title="切换多选/单选"
                          >
                            {group.multiple ? '多选' : '单选'}
                          </button>
                          <div className="grow" />
                        </div>
                        <div style={{ marginBottom: 4 }}>
                          {group.tags.map((tag) => (
                            <span key={tag.id} className="tag-editor-tag">
                              {tag.color ? (
                                <span
                                  className="color-swatch"
                                  style={{ background: tag.color, width: 12, height: 12 }}
                                />
                              ) : null}
                              {tag.label}
                              {tag.rule ? <span className="tag-editor-tag__rule">AUTO</span> : null}
                              <span
                                className="dim"
                                style={{ fontFamily: 'var(--font-mono)', fontSize: 9 }}
                                title="使用该标签的投影数"
                              >
                                {usage.get(tag.id) ?? 0}
                              </span>
                              <button
                                className="tag-editor-tag__act"
                                onClick={() => setPicker({ groupId: group.id, tag, multiple: group.multiple })}
                                title="批量把该标签加到投影"
                              >
                                投影
                              </button>
                              <label className="tag-editor-tag__color" title="标签颜色（筛选与展示用）">
                                <input
                                  type="color"
                                  value={tag.color ?? '#8d9296'}
                                  onChange={(e) => setTagColor(category.id, group.id, tag.id, e.target.value)}
                                />
                              </label>
                              {tag.rule ? null : (
                                <button onClick={() => removeTag(category.id, group.id, tag.id)} title="删除标签">
                                  <Icon name="x" size={10} />
                                </button>
                              )}
                            </span>
                          ))}
                        </div>
                        <div className="row" style={{ gap: 6 }}>
                          <input
                            className="input"
                            style={{ height: 26, maxWidth: 180, fontSize: 11.5 }}
                            placeholder="新增标签…"
                            value={newTag[key] ?? ''}
                            onChange={(e) => setNewTag((s) => ({ ...s, [key]: e.target.value }))}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') addTag(category, group);
                            }}
                          />
                          <button className="btn btn--sm" onClick={() => addTag(category, group)}>
                            添加
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ))}

              <div className="row" style={{ gap: 6 }}>
                <input
                  className="input"
                  style={{ maxWidth: 220 }}
                  placeholder="新分类名称，如「地形」"
                  value={newCategory}
                  onChange={(e) => setNewCategory(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && addCategory()}
                />
                <button className="btn" onClick={addCategory}>
                  <Icon name="plus" size={13} />
                  添加主分类
                </button>
              </div>
            </div>

            <div className="col" style={{ gap: 12 }}>
              <div className="panel">
                <div className="panel__title">
                  <Icon name="ruler" size={14} />
                  尺寸标准
                </div>
                <div className="panel__desc">
                  按包围盒体积（长×宽×高）自动匹配尺寸标签。修改后点击保存，所有尺寸规则会同步更新。
                </div>
                {(['small', 'medium', 'large'] as const).map((key) => (
                  <div key={key} className="threshold-row">
                    <label>
                      {key === 'small' ? '小 / 中 分界' : key === 'medium' ? '中 / 大 分界' : '大 / 超大 分界'}
                    </label>
                    <input
                      className="input"
                      type="number"
                      min={1}
                      value={draft.sizeThresholds[key]}
                      onChange={(e) =>
                        update((d) => {
                          d.sizeThresholds[key] = Math.max(1, Number(e.target.value) || 1);
                        })
                      }
                    />
                    <span className="hint">方块体积</span>
                  </div>
                ))}
                <button
                  className="btn btn--sm mt-8"
                  onClick={async () => {
                    try {
                      const next = await window.starlit.config.setSizeThresholds(draft.sizeThresholds);
                      useApp.setState({ config: next });
                      setDraft(structuredClone(next.tags));
                      setDirty(false);
                      toast('success', '尺寸标准已更新');
                    } catch (err) {
                      toast('error', (err as Error).message);
                    }
                  }}
                >
                  <Icon name="refresh" size={12} />
                  应用尺寸标准
                </button>
              </div>

              <div className="panel">
                <div className="panel__title">
                  <Icon name="info" size={14} />
                  规则说明
                </div>
                <div className="panel__desc" style={{ marginBottom: 8 }}>
                  带 <span className="tag-editor-tag__rule">AUTO</span> 的标签会在导入时根据投影数据自动建议，导入后可手动调整。
                </div>
                <div className="panel__desc" style={{ marginBottom: 8 }}>
                  「颜色」分组使用 12 色调色板：导入时会按方块名自动识别最多 3 个主色，也可在投影详情里手动勾选多个；
                  每个标签右侧的色块可改颜色，侧栏的颜色筛选按该颜色匹配。
                </div>
                <div className="kv">
                  <span className="kv__k">体积</span>
                  <span className="kv__v kv__v--text">包围盒长×宽×高，单位：方块</span>
                </div>
                <div className="kv">
                  <span className="kv__k">最长边</span>
                  <span className="kv__v kv__v--text">X/Y/Z 三个方向中的最大值</span>
                </div>
                <div className="kv">
                  <span className="kv__k">方块的量</span>
                  <span className="kv__v kv__v--text">不含空气的实际方块数</span>
                </div>
              </div>

              <div className="panel">
                <div className="panel__title">
                  <Icon name="ruler" size={14} />
                  当前投影分布
                </div>
                {draft.categories.map((cat) => {
                  const count = projections.filter((p) => p.mainCategory === cat.id).length;
                  return (
                    <div key={cat.id} className="kv">
                      <span className="kv__k">{cat.label}</span>
                      <span className="kv__v">{count}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      </div>

      {picker ? (
        <TagProjectionPicker
          groupId={picker.groupId}
          tag={picker.tag}
          multiple={picker.multiple}
          onClose={() => setPicker(null)}
        />
      ) : null}
    </>
  );
}

export { sizeLabel, type TagNode };
