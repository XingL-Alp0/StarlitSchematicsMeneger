import { useEffect, useRef, type ReactNode } from 'react';
import { Icon } from './Icon';
import { useApp } from '../store';

export function Toasts() {
  const toasts = useApp((s) => s.toasts);
  const dismiss = useApp((s) => s.dismissToast);
  return (
    <div className="toasts">
      {toasts.map((t) => (
        <div key={t.id} className={`toast toast--${t.kind}`} onClick={() => dismiss(t.id)}>
          <Icon
            name={t.kind === 'success' ? 'checkCircle' : t.kind === 'error' ? 'xCircle' : 'info'}
            size={15}
          />
          <span className="grow">{t.message}</span>
        </div>
      ))}
    </div>
  );
}

export function Modal({
  title,
  icon,
  onClose,
  children,
  footer,
  wide,
  dismissable = true,
}: {
  title: string;
  icon?: ReactNode;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
  dismissable?: boolean;
}) {
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && dismissable) {
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose, dismissable]);

  return (
    <div
      className="overlay"
      onMouseDown={(e) => {
        if (dismissable && e.target === e.currentTarget) onClose();
      }}
    >
      <div className={`modal${wide ? ' modal--wide' : ''}`} ref={panelRef} role="dialog" aria-modal="true">
        <div className="modal__header">
          {icon}
          <h3>{title}</h3>
          {dismissable ? (
            <button className="icon-btn" onClick={onClose} title="关闭 (Esc)">
              <Icon name="x" size={16} />
            </button>
          ) : null}
        </div>
        <div className="modal__body">{children}</div>
        {footer ? <div className="modal__footer">{footer}</div> : null}
      </div>
    </div>
  );
}

export function Tooltip({ label, children }: { label: string; children: ReactNode }) {
  return (
    <span className="has-tip" title={label}>
      {children}
    </span>
  );
}

export function SectionHead({ title, action }: { title: string; action?: ReactNode }) {
  return (
    <div className="section__head">
      <h4>{title}</h4>
      {action}
    </div>
  );
}

export function Spinner({ size = 14 }: { size?: number }) {
  return <Icon name="refresh" size={size} className="spin" />;
}

export function EmptyState({
  icon = 'cube',
  title,
  children,
  actions,
}: {
  icon?: React.ComponentProps<typeof Icon>['name'];
  title: string;
  children?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="empty">
      <div className="empty__icon">
        <Icon name={icon} size={26} />
      </div>
      <h3>{title}</h3>
      {children ? <p>{children}</p> : null}
      {actions ? <div className="empty__actions">{actions}</div> : null}
    </div>
  );
}
