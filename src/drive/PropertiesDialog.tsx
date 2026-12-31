import React from 'react';
import type { DriveEntry } from '../platform/types';
import { t } from '../i18n';
import { formatBytes } from './model';

interface PropertiesDialogProps {
  entry: DriveEntry;
  fullPath: string;
  onClose: () => void;
  onChecksum?: () => void;
}

export const PropertiesDialog: React.FC<PropertiesDialogProps> = ({
  entry,
  fullPath,
  onClose,
  onChecksum,
}) => {
  return (
    <div
      data-testid="drive-properties-dialog"
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(15, 23, 42, 0.35)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 85,
      }}
    >
      <div
        style={{
          width: 440,
          maxWidth: '92vw',
          background: 'var(--folio-panel, var(--folio-bg))',
          border: '1px solid var(--folio-border)',
          borderRadius: 8,
          padding: 16,
          boxShadow: '0 10px 30px rgba(0,0,0,0.2)',
        }}
      >
        <h3 style={{ margin: '0 0 10px', fontSize: 15 }}>{t('drive.propertiesTitle')}</h3>
        <div style={{ display: 'grid', gridTemplateColumns: '110px 1fr', gap: '6px 10px', fontSize: 12, marginBottom: 14 }}>
          <span style={{ color: 'var(--folio-ink-muted)' }}>{t('drive.name')}:</span>
          <strong style={{ wordBreak: 'break-all' }}>{entry.name}</strong>
          <span style={{ color: 'var(--folio-ink-muted)' }}>{t('drive.path')}:</span>
          <span style={{ wordBreak: 'break-all', fontFamily: 'monospace', fontSize: 11 }}>{fullPath}</span>
          <span style={{ color: 'var(--folio-ink-muted)' }}>{t('drive.typeLabel')}:</span>
          <span>{entry.directory ? t('drive.folderType') : t('drive.fileType')}</span>
          <span style={{ color: 'var(--folio-ink-muted)' }}>{t('drive.size')}:</span>
          <span>{entry.size != null ? `${formatBytes(entry.size)} (${entry.size.toLocaleString()} B)` : '—'}</span>
          <span style={{ color: 'var(--folio-ink-muted)' }}>{t('drive.date')}:</span>
          <span>{entry.modifiedMs != null ? new Date(entry.modifiedMs).toLocaleString() : '—'}</span>
          <span style={{ color: 'var(--folio-ink-muted)' }}>{t('drive.attributesLabel')}:</span>
          <span>
            {[
              entry.readOnly ? t('drive.attrReadOnly') : null,
              entry.hidden ? t('drive.attrHidden') : null,
              entry.link ? t('drive.attrLink') : null,
            ].filter(Boolean).join(', ') || t('drive.attrNormal')}
          </span>
        </div>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          {!entry.directory && onChecksum && (
            <button
              type="button"
              onClick={onChecksum}
              style={{
                padding: '4px 10px',
                borderRadius: 4,
                border: '1px solid var(--folio-border)',
                background: 'var(--folio-bg)',
                color: 'var(--folio-ink)',
                fontSize: 12,
                cursor: 'pointer',
              }}
            >
              {t('drive.checksum')}
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            style={{
              padding: '4px 12px',
              borderRadius: 4,
              border: '1px solid var(--folio-accent)',
              background: 'var(--folio-accent)',
              color: 'var(--folio-accent-contrast, white)',
              fontSize: 12,
              cursor: 'pointer',
            }}
          >
            {t('drive.close')}
          </button>
        </div>
      </div>
    </div>
  );
};
