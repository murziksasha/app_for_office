import React from 'react';
import { HardDrive } from 'lucide-react';
import { t } from '../i18n/instance';

export function FileDriveButton({
  active = false,
  onClick,
}: {
  active?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      data-testid="file-drive-button"
      aria-pressed={active}
      title={t('drive.button')}
      onClick={onClick}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 4,
        padding: '4px 8px',
        borderRadius: 4,
        border: '1px solid var(--folio-border)',
        background: active ? 'var(--folio-accent)' : 'var(--folio-bg)',
        color: active ? 'var(--folio-accent-contrast, white)' : 'var(--folio-ink)',
        fontSize: 12,
        fontWeight: 500,
        cursor: 'pointer',
        flexShrink: 0,
      }}
    >
      <HardDrive size={14} />
      <span>{t('drive.button')}</span>
    </button>
  );
}
