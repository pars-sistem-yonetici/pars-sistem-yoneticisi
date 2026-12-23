import { useEffect, useRef } from 'react';
import type { Language } from '../../shared/types';
import { translate } from '../../shared/i18n';
import { Glyph, UiIcon } from '../uiIcons';

export interface ConfirmOption {
  label: string;
  value: string;
  kind?: 'danger' | 'primary' | 'ghost';
}

export interface ConfirmState {
  title: string;
  message: string;
  warning?: string;
  options: ConfirmOption[];
  onChoose: (value: string) => void | Promise<void>;
}

/** Onay penceresi: Escape ve arka plan tıklaması kapatır, seçenek çağrısı tamamlanınca kapanır. */
export function ConfirmDialog({ state, onClose, lang }: { state: ConfirmState; onClose: () => void; lang: Language }) {
  const modalRef = useRef<HTMLDivElement>(null);
  const dialogId = `confirm-dialog-${Math.random().toString(36).slice(2, 8)}`;

  useEffect(() => {
    const el = modalRef.current;
    if (!el) return;
    el.focus({ preventScroll: true });

    const onEsc = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onEsc);
    return () => document.removeEventListener('keydown', onEsc);
  }, [onClose]);

  return (
    <div
      className="modal-backdrop modal-front"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div ref={modalRef} className="modal" role="dialog" aria-modal="true" aria-labelledby={`${dialogId}-title`} tabIndex={-1}>
        <div className="modal-icon">
          <Glyph name="TriangleAlert" size={14} />
        </div>
        <h2 id={`${dialogId}-title`}>
          <UiIcon icon="TriangleAlert" />
          {state.title}
        </h2>
        <p>{state.message}</p>
        {state.warning && (
          <div className="danger-zone">
            <b>{translate('DİKKAT', lang)}</b>
            <p>{state.warning}</p>
          </div>
        )}
        <div className="modal-actions">
          {state.options.map((option) => (
            <button
              key={option.value}
              className={`btn ${option.kind === 'danger' ? 'btn-danger' : option.kind === 'primary' ? 'btn-primary' : ''}`}
              onClick={async () => {
                await state.onChoose(option.value);
                onClose();
              }}
            >
              <UiIcon icon={option.kind === 'danger' ? 'TriangleAlert' : option.kind === 'primary' ? 'Check' : 'Undo2'} />
              {option.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
