import { useEffect, useRef, useState } from 'react';
import { Icon } from './Icon';
import { useApp } from '../store';

export function TitleBar() {
  const search = useApp((s) => s.filters.search);
  const setFilters = useApp((s) => s.setFilters);
  const view = useApp((s) => s.view);
  const setView = useApp((s) => s.setView);
  const inputRef = useRef<HTMLInputElement>(null);
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        inputRef.current?.focus();
        inputRef.current?.select();
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'o') {
        e.preventDefault();
        useApp.getState().openImport();
      }
      if (e.key === 'Escape' && document.activeElement === inputRef.current) {
        setFilters({ search: '' });
        inputRef.current?.blur();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [setFilters]);

  return (
    <header className="titlebar">
      <div className="titlebar__brand">
        <div className="titlebar__logo">
          <Icon name="cube" size={15} strokeWidth={1.9} />
        </div>
        <div className="titlebar__title">
          Starlit<span>投影管理器</span>
        </div>
      </div>

      <label className="titlebar__search">
        <Icon name="search" size={14} style={{ color: 'var(--text-4)', flex: 'none' }} />
        <input
          ref={inputRef}
          value={search}
          onChange={(e) => setFilters({ search: e.target.value })}
          placeholder="搜索名称、作者、标签、方块、颜色… 空格分隔多个关键词"
          spellCheck={false}
        />
        {search ? (
          <button
            className="icon-btn"
            style={{ width: 18, height: 18 }}
            onClick={() => setFilters({ search: '' })}
            title="清除"
          >
            <Icon name="x" size={12} />
          </button>
        ) : (
          <kbd>Ctrl F</kbd>
        )}
      </label>

      <div className="titlebar__actions">
        <button
          className={`icon-btn${view === 'library' ? ' is-active' : ''}`}
          onClick={() => setView('library')}
          title="投影库"
        >
          <Icon name="grid" size={15} />
        </button>
        <button
          className={`icon-btn${view === 'games' ? ' is-active' : ''}`}
          onClick={() => setView('games')}
          title="游戏版本"
        >
          <Icon name="gamepad" size={15} />
        </button>
        <button
          className={`icon-btn${view === 'tags' ? ' is-active' : ''}`}
          onClick={() => setView('tags')}
          title="标签规则"
        >
          <Icon name="tags" size={15} />
        </button>
        <button
          className={`icon-btn${view === 'settings' ? ' is-active' : ''}`}
          onClick={() => setView('settings')}
          title="设置"
        >
          <Icon name="settings" size={15} />
        </button>

        <div className="window-controls">
          <button onClick={() => window.starlit.app.minimize()} title="最小化">
            <Icon name="minus" size={14} />
          </button>
          <button
            onClick={async () => {
              const res = await window.starlit.app.toggleMaximize();
              setMaximized(res.maximized);
            }}
            title={maximized ? '还原' : '最大化'}
          >
            <Icon name={maximized ? 'restore' : 'maximize'} size={12} />
          </button>
          <button className="is-close" onClick={() => window.starlit.app.close()} title="关闭">
            <Icon name="x" size={14} />
          </button>
        </div>
      </div>
    </header>
  );
}
