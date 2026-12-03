import { useEffect, useState } from 'react';
import { Icon } from './Icon';
import { SectionHead } from './Common';
import { TexturePackPanel } from './TexturePackPanel';
import { useApp } from '../store';
import { formatNumber } from '../lib/format';
import { rebakeAllThumbnails } from '../lib/useThumbnailBaker';

const SHORTCUTS = [
  { keys: ['Ctrl', 'F'], label: '聚焦搜索框' },
  { keys: ['Ctrl', 'O'], label: '导入投影' },
  { keys: ['Esc'], label: '关闭详情 / 取消导入' },
  { keys: ['双击标题'], label: '重命名投影' },
  { keys: ['拖入文件'], label: '直接导入 .litematic' },
];

export function SettingsView() {
  const config = useApp((s) => s.config);
  const projections = useApp((s) => s.projections);
  const toast = useApp((s) => s.toast);
  const reloadConfig = useApp((s) => s.reloadConfig);
  const reloadLibrary = useApp((s) => s.reloadLibrary);
  const saveAgent = useApp((s) => s.saveAgent);
  const testAgent = useApp((s) => s.testAgent);
  const [busy, setBusy] = useState<string | null>(null);
  const [agent, setAgent] = useState({ baseUrl: '', model: '', apiKey: '' });

  useEffect(() => {
    if (!config) return;
    setAgent({ baseUrl: config.agent?.baseUrl ?? '', model: config.agent?.model ?? '', apiKey: '' });
  }, [config?.agent?.baseUrl, config?.agent?.model]);

  if (!config) return null;

  const totalSize = projections.reduce(
    (acc, p) => acc + (p.versions?.reduce((s, v) => s + (v.size ?? 0), 0) ?? 0),
    0,
  );
  const versionCount = projections.reduce((acc, p) => acc + (p.versions?.length ?? 0), 0);

  const chooseLibrary = async () => {
    const path = await window.starlit.dialog.selectFolder({ title: '选择投影库位置', defaultPath: config.libraryRoot });
    if (!path) return;
    setBusy('library');
    try {
      const next = await window.starlit.config.setLibraryRoot(path);
      useApp.setState({ config: next });
      await reloadLibrary();
      toast('success', '投影库位置已更新');
    } catch (err) {
      toast('error', (err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const migrateLibrary = async () => {
    const path = await window.starlit.dialog.selectFolder({ title: '迁移到新位置（需为空目录）' });
    if (!path) return;
    setBusy('migrate');
    try {
      const next = await window.starlit.config.moveLibrary(path);
      useApp.setState({ config: next });
      await reloadLibrary();
      toast('success', '投影库已迁移');
    } catch (err) {
      toast('error', `迁移失败：${(err as Error).message}`);
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <div className="main__header">
        <div className="main__heading">
          <h1>设置</h1>
          <span>v{config.appVersion} · {formatNumber(projections.length)} 个投影 · {versionCount} 个版本</span>
        </div>
      </div>

      <div className="main__body">
        <div className="main__scroll">
          <div className="settings-grid">
            <div className="col" style={{ gap: 14 }}>
              <TexturePackPanel />

              <div className="panel">
                <div className="panel__title">
                  <Icon name="folder" size={14} />
                  投影库
                </div>
                <div className="panel__desc">
                  投影以 `<code>saves/&lt;导入时间md5&gt;/</code>` 结构归档，包含 info.json、main.litematic
                  和 oldVersions 历史版本。
                </div>
                <div className="kv">
                  <span className="kv__k">当前位置</span>
                  <span className="kv__v" title={config.libraryRoot}>
                    {config.libraryRoot}
                  </span>
                </div>
                <div className="kv">
                  <span className="kv__k">数据目录</span>
                  <span className="kv__v" title={config.dataRoot}>
                    {config.dataRoot}
                  </span>
                </div>
                <div className="row mt-12" style={{ gap: 8 }}>
                  <button className="btn btn--sm" onClick={chooseLibrary} disabled={busy === 'library'}>
                    <Icon name="edit" size={12} />
                    更改位置
                  </button>
                  <button className="btn btn--sm" onClick={migrateLibrary} disabled={busy === 'migrate'}>
                    <Icon name="move" size={12} />
                    迁移整个库
                  </button>
                  <button className="btn btn--sm" onClick={() => window.starlit.shell.openPath(config.libraryRoot)}>
                    <Icon name="folderOpen" size={12} />
                    打开
                  </button>
                </div>
              </div>

              <div className="panel">
                <div className="panel__title">
                  <Icon name="import" size={14} />
                  导入行为
                </div>
                <label className="row" style={{ gap: 10, cursor: 'pointer', padding: '6px 0' }}>
                  <input
                    type="checkbox"
                    checked={config.copyImports}
                    onChange={async (e) => {
                      const next = await window.starlit.config.update({ copyImports: e.target.checked });
                      useApp.setState({ config: next });
                    }}
                    style={{ accentColor: '#4fe6c8', width: 15, height: 15 }}
                  />
                  <span className="grow">
                    <b style={{ fontSize: 12 }}>导入时复制文件到投影库</b>
                    <div className="hint">关闭后只记录源文件路径，移动或删除源文件会导致预览失效。</div>
                  </span>
                </label>
                <div className="divider" />
                <div className="row row--between">
                  <span className="hint">刷新全部投影的统计与指纹</span>
                  <button
                    className="btn btn--sm"
                    disabled={busy === 'refresh'}
                    onClick={async () => {
                      setBusy('refresh');
                      try {
                        const res = await window.starlit.library.refresh();
                        await reloadLibrary();
                        toast('success', `已刷新 ${res.changed} 个投影`);
                      } catch (err) {
                        toast('error', (err as Error).message);
                      } finally {
                        setBusy(null);
                      }
                    }}
                  >
                    <Icon name={busy === 'refresh' ? 'refresh' : 'scan'} size={12} className={busy === 'refresh' ? 'spin' : undefined} />
                    刷新
                  </button>
                </div>
              </div>

              <div className="panel">
                <div className="panel__title">
                  <Icon name="sparkles" size={14} />
                  Agent 接口（AI 整理）
                </div>
                <div className="panel__desc">
                  接入任意 OpenAI 兼容的 chat 接口，让「批量管理 → AI 整理」根据名称、备注与方块构成自动分类、打标签。
                  API Key 只保存在本机（系统凭据加密），不会写入配置或发回渲染进程；调用时直接发往下方 Base URL。
                </div>
                <div className="field">
                  <span className="field__label">Base URL</span>
                  <input
                    className="input"
                    value={agent.baseUrl}
                    placeholder="https://api.openai.com/v1"
                    onChange={(e) => setAgent({ ...agent, baseUrl: e.target.value })}
                  />
                </div>
                <div className="field">
                  <span className="field__label">模型</span>
                  <input
                    className="input"
                    value={agent.model}
                    placeholder="gpt-4o-mini"
                    onChange={(e) => setAgent({ ...agent, model: e.target.value })}
                  />
                </div>
                <div className="field">
                  <span className="field__label">
                    API Key
                    {config.agentKey ? (
                      <span className="hint" style={{ marginLeft: 8, color: 'var(--accent)' }}>已保存（加密）</span>
                    ) : (
                      <span className="hint" style={{ marginLeft: 8 }}>未配置</span>
                    )}
                  </span>
                  <input
                    className="input"
                    type="password"
                    autoComplete="off"
                    value={agent.apiKey}
                    placeholder={config.agentKey ? '已保存，留空则不修改' : 'sk-…'}
                    onChange={(e) => setAgent({ ...agent, apiKey: e.target.value })}
                  />
                </div>
                <div className="row mt-12" style={{ gap: 8 }}>
                  <button
                    className="btn btn--sm btn--primary"
                    disabled={busy === 'agent-save'}
                    onClick={async () => {
                      setBusy('agent-save');
                      try {
                        await saveAgent({
                          baseUrl: agent.baseUrl,
                          model: agent.model,
                          ...(agent.apiKey ? { apiKey: agent.apiKey } : {}),
                        });
                        setAgent({ ...agent, apiKey: '' });
                        toast('info', 'Agent 设置已保存');
                      } catch (err) {
                        toast('error', `保存失败：${(err as Error).message}`);
                      } finally {
                        setBusy(null);
                      }
                    }}
                  >
                    <Icon name="check" size={12} />
                    保存
                  </button>
                  <button
                    className="btn btn--sm"
                    disabled={busy === 'agent-test'}
                    onClick={async () => {
                      setBusy('agent-test');
                      try {
                        const res = await testAgent({
                          baseUrl: agent.baseUrl,
                          model: agent.model,
                          ...(agent.apiKey ? { apiKey: agent.apiKey } : {}),
                        });
                        toast('info', `连接成功 · ${res.model} · ${res.ms} ms`);
                      } catch (err) {
                        toast('error', `连接失败：${(err as Error).message}`);
                      } finally {
                        setBusy(null);
                      }
                    }}
                  >
                    <Icon name={busy === 'agent-test' ? 'refresh' : 'scan'} size={12} className={busy === 'agent-test' ? 'spin' : undefined} />
                    测试连接
                  </button>
                  {config.agentKey ? (
                    <button
                      className="btn btn--sm"
                      disabled={busy === 'agent-clear'}
                      onClick={async () => {
                        setBusy('agent-clear');
                        try {
                          const next = await window.starlit.agent.clearKey();
                          useApp.setState({ config: next });
                          setAgent({ ...agent, apiKey: '' });
                          toast('info', '已清除本机保存的 API Key');
                        } finally {
                          setBusy(null);
                        }
                      }}
                    >
                      <Icon name="trash" size={12} />
                      清除密钥
                    </button>
                  ) : null}
                </div>
              </div>

              <div className="panel">
                <div className="panel__title">
                  <Icon name="file" size={14} />
                  文件关联
                </div>
                <div className="panel__desc">
                  安装版会把 `.litematic` 关联到本程序：双击投影文件即可直接打开导入窗口。
                </div>
                <div className="kv">
                  <span className="kv__k">关联扩展名</span>
                  <span className="kv__v">.litematic</span>
                </div>
                <div className="kv">
                  <span className="kv__k">打开方式</span>
                  <span className="kv__v kv__v--text">双击文件 → 弹出导入确认 → 选择标签归档</span>
                </div>
                <div className="row mt-12">
                  <button
                    className="btn btn--sm"
                    onClick={() => {
                      if (config.platform === 'win32') {
                        window.starlit.shell.openPath(config.dataRoot);
                        toast('info', '如未生效，请在 Windows「设置 → 默认应用」中把 .litematic 指向本程序');
                      } else {
                        toast('info', '当前系统请通过安装包注册文件关联');
                      }
                    }}
                  >
                    查看说明
                  </button>
                </div>
              </div>
            </div>

            <div className="col" style={{ gap: 14 }}>
              <div className="panel">
                <div className="panel__title">
                  <Icon name="box" size={14} />
                  存储概览
                </div>
                <div className="kv">
                  <span className="kv__k">投影数量</span>
                  <span className="kv__v">{formatNumber(projections.length)}</span>
                </div>
                <div className="kv">
                  <span className="kv__k">版本数量</span>
                  <span className="kv__v">{versionCount}</span>
                </div>
                <div className="kv">
                  <span className="kv__k">占用空间</span>
                  <span className="kv__v">{formatBytes(totalSize)}</span>
                </div>
                <div className="kv">
                  <span className="kv__k">游戏目录</span>
                  <span className="kv__v">{config.gameDirs.length}</span>
                </div>
              </div>

              <div className="panel">
                <div className="panel__title">
                  <Icon name="keyboard" size={14} />
                  快捷键
                </div>
                <div className="col" style={{ gap: 7 }}>
                  {SHORTCUTS.map((s) => (
                    <div key={s.label} className="row row--between">
                      <span className="hint">{s.label}</span>
                      <span className="row" style={{ gap: 3 }}>
                        {s.keys.map((k) => (
                          <kbd
                            key={k}
                            style={{
                              fontFamily: 'var(--font-mono)',
                              fontSize: 10,
                              padding: '1px 5px',
                              borderRadius: 4,
                              border: '1px solid var(--line)',
                              background: 'rgba(255,255,255,.04)',
                              color: 'var(--text-2)',
                            }}
                          >
                            {k}
                          </kbd>
                        ))}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="panel">
                <div className="panel__title">
                  <Icon name="info" size={14} />
                  关于
                </div>
                <div className="panel__desc" style={{ marginBottom: 6 }}>
                  Starlit 投影管理器 · 本地优先的 Litematica 归档工具。所有数据保存在你自己的磁盘上，不上传任何内容。
                </div>
                <div className="kv">
                  <span className="kv__k">版本</span>
                  <span className="kv__v">{config.appVersion}</span>
                </div>
                <div className="kv">
                  <span className="kv__k">运行环境</span>
                  <span className="kv__v">Electron · {config.platform}</span>
                </div>
                <div className="kv">
                  <span className="kv__k">许可证</span>
                  <span className="kv__v">LGPL-3.0-or-later</span>
                </div>
                <div className="panel__desc" style={{ marginTop: 6, fontSize: 11 }}>
                  本项目以 GNU Lesser General Public License v3 或更高版本授权；第三方组件（Lodestone、three.js）为 MIT。
                  完整条款见安装目录的 LICENSE / LICENSE.GPL，或 https://www.gnu.org/licenses/lgpl-3.0.html
                </div>
                <div className="row mt-12" style={{ gap: 8 }}>
                  <button
                    className="btn btn--sm"
                    onClick={() => {
                      rebakeAllThumbnails();
                      toast('info', `已开始重新渲染 ${formatNumber(projections.length)} 张预览图`);
                    }}
                  >
                    <Icon name="refresh" size={12} />
                    重新渲染预览图
                  </button>
                  <button className="btn btn--sm" onClick={() => window.starlit.config.revealData()}>
                    <Icon name="folderOpen" size={12} />
                    打开数据目录
                  </button>
                </div>
                <div className="row mt-12" style={{ gap: 8 }}>
                  <button
                    className="btn btn--sm"
                    disabled={busy === 'colors'}
                    onClick={async () => {
                      setBusy('colors');
                      try {
                        const res = await window.starlit.library.backfillColors({ all: true });
                        await reloadLibrary();
                        toast(
                          'info',
                          res.updated > 0
                            ? `已按方块构成重新识别 ${formatNumber(res.updated)} 个投影的颜色标签`
                            : '全部投影的颜色标签已是最新',
                        );
                      } catch (err) {
                        toast('error', `颜色识别失败：${err instanceof Error ? err.message : String(err)}`);
                      } finally {
                        setBusy(null);
                      }
                    }}
                  >
                    <Icon name="palette" size={12} />
                    重新识别颜色标签
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}

function formatBytes(bytes: number): string {
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let i = 0;
  let v = bytes;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i += 1;
  }
  return `${v.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

