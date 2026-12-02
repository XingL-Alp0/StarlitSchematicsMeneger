import React from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { useApp } from './store';
import { renderThumbnail, SceneViewer, VIEW_PRESETS } from './viewer/scene';
import './styles.css';

const container = document.getElementById('root');
if (!container) throw new Error('缺少 #root 挂载点');

// Automation hook used by scripts/verify.mjs. The IPC bridge is already exposed
// to this page, so re-exporting UI helpers adds no new capability.
Object.defineProperty(window, '__STARLIT__', {
  value: { useApp, renderThumbnail, SceneViewer, VIEW_PRESETS },
  configurable: true,
  enumerable: false,
  writable: false,
});

// Expose the active pack for the smoke test's UV probe (read-only data the page
// can already obtain through the bridge).
useApp.subscribe((state) => {
  (window as unknown as { __STARLIT_PACK__?: unknown }).__STARLIT_PACK__ = state.pack.active;
});

// Boot immediately so the file-open subscription exists before the main process
// can deliver a "double-clicked .litematic" event.
void useApp.getState().init();

createRoot(container).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
