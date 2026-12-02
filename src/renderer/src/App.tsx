import { useEffect, useRef, useState } from 'react';
import { TitleBar } from './components/TitleBar';
import { Sidebar } from './components/Sidebar';
import { LibraryView } from './components/LibraryView';
import { GamesView } from './components/GamesView';
import { TagsView } from './components/TagsView';
import { SettingsView } from './components/SettingsView';
import { ProjectionDetail } from './components/ProjectionDetail';
import { ImportDialog } from './components/ImportDialog';
import { GameImportDialog } from './components/GameImportDialog';
import { Toasts } from './components/Common';
import { Icon } from './components/Icon';
import { useApp } from './store';

export function App() {
  const ready = useApp((s) => s.ready);
  const bootError = useApp((s) => s.bootError);
  const view = useApp((s) => s.view);
  const detailOpen = useApp((s) => s.detailOpen);
  const doc = useApp((s) => s.doc);
  const docLoading = useApp((s) => s.docLoading);
  const docError = useApp((s) => s.docError);
  const selectedId = useApp((s) => s.selectedId);
  const projections = useApp((s) => s.projections);
  const importCandidates = useApp((s) => s.importCandidates);
  const gameImportOpen = useApp((s) => s.gameScan.open);
  const select = useApp((s) => s.select);
  const openImport = useApp((s) => s.openImport);
  const [dragging, setDragging] = useState(false);
  const dragDepth = useRef(0);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !importCandidates) {
        const state = useApp.getState();
        if (state.detailOpen) state.select(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [importCandidates]);

  // Native drag & drop of .litematic files.
  useEffect(() => {
    const onDragEnter = (e: DragEvent) => {
      if (!e.dataTransfer?.types.includes('Files')) return;
      e.preventDefault();
      dragDepth.current += 1;
      setDragging(true);
    };
    const onDragOver = (e: DragEvent) => {
      if (!e.dataTransfer?.types.includes('Files')) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
    };
    const onDragLeave = (e: DragEvent) => {
      e.preventDefault();
      dragDepth.current = Math.max(0, dragDepth.current - 1);
      if (dragDepth.current === 0) setDragging(false);
    };
    const onDrop = async (e: DragEvent) => {
      e.preventDefault();
      dragDepth.current = 0;
      setDragging(false);
      const files = Array.from(e.dataTransfer?.files ?? []);
      const paths: string[] = [];
      for (const file of files) {
        if (!/\.litematic$/i.test(file.name)) continue;
        const path = window.starlit.getPathForFile?.(file) ?? '';
        if (path) paths.push(path);
      }
      if (paths.length > 0) openImport(paths);
      else if (files.length > 0) useApp.getState().toast('error', '只支持拖入 .litematic 投影文件');
    };
    window.addEventListener('dragenter', onDragEnter);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragenter', onDragEnter);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', onDrop);
    };
  }, [openImport]);

  const selected = projections.find((p) => p.id === selectedId) ?? null;

  if (!ready) {
    return (
      <div className="app-shell" style={{ alignItems: 'center', justifyContent: 'center' }}>
        <div className="empty">
          <div className="empty__icon">
            <Icon name="cube" size={28} />
          </div>
          <h3>Starlit 投影管理器</h3>
          <p>正在加载投影库…</p>
        </div>
      </div>
    );
  }

  if (bootError) {
    return (
      <div className="app-shell" style={{ alignItems: 'center', justifyContent: 'center' }}>
        <div className="empty">
          <div className="empty__icon" style={{ color: 'var(--danger)' }}>
            <Icon name="alert" size={26} />
          </div>
          <h3>启动失败</h3>
          <p>{bootError}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="app-shell">
      <TitleBar />
      <div className="workspace">
        <Sidebar />
        <div className="content">
          <main className="main">
            {view === 'library' ? <LibraryView /> : null}
            {view === 'games' ? <GamesView /> : null}
            {view === 'tags' ? <TagsView /> : null}
            {view === 'settings' ? <SettingsView /> : null}
          </main>
          {detailOpen && selected ? (
            <ProjectionDetail
              projection={selected}
              doc={doc && doc.id === selected.id ? doc : null}
              loading={docLoading}
              error={docError}
              onClose={() => select(null)}
            />
          ) : null}
        </div>
      </div>

      {importCandidates ? <ImportDialog /> : null}
      {gameImportOpen ? <GameImportDialog /> : null}
      <Toasts />

      {dragging ? (
        <div className="drag-overlay">
          <Icon name="import" size={40} strokeWidth={1.4} />
          <h2>松开以导入投影</h2>
          <span className="hint" style={{ color: 'var(--accent)' }}>
            支持多个 .litematic 文件
          </span>
        </div>
      ) : null}
    </div>
  );
}
