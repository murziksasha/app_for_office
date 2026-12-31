import React from 'react';
import { useTranslation } from 'react-i18next';
import type { RecentItem } from '../types';
import { RecentFilesList } from '../files/RecentFilesList';

interface Props {
  onOpen: (item: RecentItem) => void;
  onReveal: (item: RecentItem) => void;
  onClose: () => void;
}

export const DriveRecentDialog: React.FC<Props> = ({ onOpen, onReveal, onClose }) => {
  const { t } = useTranslation();
  return (
    <div
      data-testid="drive-recent"
      role="dialog"
      aria-label={t('start.recent')}
      style={{ position: 'fixed', inset: 0, background: 'rgba(15, 23, 42, 0.35)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 95 }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          onClose();
        }
      }}
    >
      <div style={{ width: 680, maxWidth: '95vw', maxHeight: '85vh', display: 'flex', flexDirection: 'column', gap: 8, background: 'var(--folio-panel, var(--folio-bg))', border: '1px solid var(--folio-border)', borderRadius: 8, padding: 16 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <strong style={{ fontSize: 14 }}>{t('start.recent')}</strong>
          <button type="button" onClick={onClose} style={{ padding: '4px 10px', borderRadius: 4, border: '1px solid var(--folio-border)', background: 'var(--folio-bg)', color: 'var(--folio-ink)', fontSize: 12, cursor: 'pointer' }}>
            {t('drive.close')}
          </button>
        </div>
        <div style={{ overflow: 'auto' }}>
          <RecentFilesList
            compact
            testId="drive-recent-list"
            onOpen={(item) => {
              onClose();
              onOpen(item);
            }}
            onReveal={(item) => {
              onClose();
              onReveal(item);
            }}
          />
        </div>
      </div>
    </div>
  );
};
