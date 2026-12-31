import React, { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { History } from 'lucide-react';
import type { RecoverySnapshot } from '../recovery/snapshot';

interface RecoveryDialogProps {
  items: RecoverySnapshot[];
  onRestore: (item: RecoverySnapshot) => void;
  onDiscard: (item: RecoverySnapshot) => void;
  onRestoreAll: () => void;
  onDiscardAll: () => void;
  onClose: () => void;
}

const buttonStyle: React.CSSProperties = {
  padding: '4px 10px',
  borderRadius: 4,
  border: '1px solid var(--folio-border)',
  background: 'var(--folio-panel)',
  color: 'var(--folio-ink)',
  fontSize: 12,
  cursor: 'pointer',
};

/** Lists files recovered after an unclean shutdown, with Restore / Discard per file. */
export const RecoveryDialog: React.FC<RecoveryDialogProps> = ({
  items,
  onRestore,
  onDiscard,
  onRestoreAll,
  onDiscardAll,
  onClose,
}) => {
  const { t, i18n } = useTranslation();

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      onClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  const formatTime = (ms: number) => {
    try {
      return new Date(ms).toLocaleString(i18n.language, { dateStyle: 'short', timeStyle: 'short' });
    } catch {
      return new Date(ms).toLocaleString();
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t('recovery.title')}
      data-testid="recovery-dialog"
      className="no-print"
      style={{
        position: 'fixed',
        inset: 0,
        backgroundColor: 'rgba(30, 32, 34, 0.45)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 1100,
      }}
    >
      <div
        style={{
          width: 560,
          maxWidth: '92vw',
          maxHeight: '86vh',
          backgroundColor: 'var(--folio-panel)',
          borderRadius: 'var(--folio-radius-lg)',
          boxShadow: 'var(--folio-shadow-paper)',
          border: '1px solid var(--folio-border)',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
        }}
      >
        <div style={{ padding: '16px 20px', borderBottom: '1px solid var(--folio-border-light)', display: 'flex', gap: 8, alignItems: 'center' }}>
          <History size={18} color="var(--folio-teal)" />
          <h2 style={{ fontSize: 16, fontWeight: 650, margin: 0, color: 'var(--folio-ink)' }}>{t('recovery.title')}</h2>
        </div>
        <div style={{ padding: '14px 20px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 10 }}>
          <p style={{ margin: 0, fontSize: 13, color: 'var(--folio-ink-muted)' }}>{t('recovery.body')}</p>
          <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
            {items.map((item) => (
              <li
                key={item.id}
                data-testid="recovery-item"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 10,
                  padding: '8px 10px',
                  border: '1px solid var(--folio-border-light)',
                  borderRadius: 'var(--folio-radius-md)',
                  background: 'var(--folio-bg)',
                }}
              >
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--folio-ink)', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {item.name}
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--folio-ink-muted)' }}>
                    {t('recovery.savedAt', { time: formatTime(item.updatedAt) })}
                    {item.path ? ` · ${item.path}` : ''}
                  </div>
                </div>
                <button type="button" style={{ ...buttonStyle, borderColor: 'var(--folio-teal)', color: 'var(--folio-teal)' }} onClick={() => onRestore(item)}>
                  {t('recovery.restore')}
                </button>
                <button type="button" style={buttonStyle} onClick={() => onDiscard(item)}>
                  {t('recovery.discard')}
                </button>
              </li>
            ))}
          </ul>
        </div>
        <div style={{ padding: '12px 20px', borderTop: '1px solid var(--folio-border-light)', display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
          <button type="button" style={buttonStyle} onClick={onDiscardAll} data-testid="recovery-discard-all">
            {t('recovery.discardAll')}
          </button>
          <button type="button" style={buttonStyle} onClick={onRestoreAll} data-testid="recovery-restore-all">
            {t('recovery.restoreAll')}
          </button>
          <button type="button" style={buttonStyle} onClick={onClose} data-testid="recovery-later">
            {t('recovery.later')}
          </button>
        </div>
      </div>
    </div>
  );
};
