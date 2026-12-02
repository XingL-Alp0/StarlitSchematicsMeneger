import { useEffect, useState } from 'react';
import { Icon } from './Icon';
import { Modal } from './Common';
import { useApp } from '../store';
import type { Projection } from '../types';

/**
 * Edit the user-facing metadata of one projection. Fields are stored in
 * `info.json` (name / author / description / minecraftVersion), so renaming never
 * touches the `.litematic` file itself.
 */
export function MetadataDialog({
  projection,
  onClose,
}: {
  projection: Projection;
  onClose: () => void;
}) {
  const update = useApp((s) => s.updateProjection);
  const [name, setName] = useState(projection.name);
  const [author, setAuthor] = useState(projection.author ?? '');
  const [description, setDescription] = useState(projection.description ?? '');
  const [version, setVersion] = useState(projection.minecraftVersion ?? '');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setName(projection.name);
    setAuthor(projection.author ?? '');
    setDescription(projection.description ?? '');
    setVersion(projection.minecraftVersion ?? '');
  }, [projection.id]);

  const dirty =
    name.trim() !== projection.name ||
    author !== (projection.author ?? '') ||
    description !== (projection.description ?? '') ||
    version !== (projection.minecraftVersion ?? '');

  const save = async () => {
    if (!name.trim()) return;
    setBusy(true);
    try {
      await update(projection.id, {
        name: name.trim(),
        author: author.trim(),
        description,
        minecraftVersion: version.trim(),
      });
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title="编辑投影信息"
      icon={<Icon name="edit" size={16} style={{ color: 'var(--accent)' }} />}
      onClose={busy ? () => {} : onClose}
      dismissable={!busy}
      footer={
        <>
          <span className="hint">只修改库中的信息，不会改动 .litematic 文件</span>
          <div className="spacer" />
          <button className="btn" onClick={onClose} disabled={busy}>
            取消
          </button>
          <button className="btn btn--primary" onClick={save} disabled={busy || !dirty || !name.trim()}>
            <Icon name={busy ? 'refresh' : 'save'} size={13} className={busy ? 'spin' : undefined} />
            保存
          </button>
        </>
      }
    >
      <div className="col" style={{ gap: 12 }}>
        <div className="field">
          <span className="field__label">名称</span>
          <input
            className="input"
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && dirty) save();
            }}
            placeholder="投影名称"
          />
        </div>
        <div className="row" style={{ gap: 12 }}>
          <div className="field" style={{ flex: 1 }}>
            <span className="field__label">作者</span>
            <input
              className="input"
              value={author}
              onChange={(e) => setAuthor(e.target.value)}
              placeholder="原作者 / 存档作者"
            />
          </div>
          <div className="field" style={{ width: 170 }}>
            <span className="field__label">适用游戏版本</span>
            <input
              className="input"
              value={version}
              onChange={(e) => setVersion(e.target.value)}
              placeholder="如 1.21.4"
            />
          </div>
        </div>
        <div className="field">
          <span className="field__label">备注</span>
          <textarea
            className="input"
            rows={5}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="记录来源、改动计划或使用说明…"
          />
        </div>
        <div className="hint mono" style={{ fontSize: 10.5 }}>
          id {projection.id} · {projection.size.x}×{projection.size.y}×{projection.size.z} ·{' '}
          {projection.totalBlocks.toLocaleString('zh-CN')} 方块
        </div>
      </div>
    </Modal>
  );
}
