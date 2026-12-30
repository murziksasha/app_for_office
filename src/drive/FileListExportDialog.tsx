import React, { useMemo, useState } from 'react';
import { t } from '../i18n';
import type { DriveEntry } from './model';
import { exportFileList } from './tcUtils';

export interface FileListExportDialogProps {
  basePath: string;
  entries: DriveEntry[];
  onClose: () => void;
}

export const FileListExportDialog: React.FC<FileListExportDialogProps> = ({
  basePath,
  entries,
  onClose,
}) => {
  const [format, setFormat] = useState<'txt' | 'csv'>('txt');
  const preview = useMemo(() => exportFileList(entries, basePath, format), [entries, basePath, format]);

  const handleDownload = () => {
    const mime = format === 'csv' ? 'text/csv;charset=utf-8' : 'text/plain;charset=utf-8';
    const content = format === 'csv' ? `\uFEFF${preview}` : preview;
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `file-list.${format}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handlePrint = () => {
    const w = window.open('', '_blank', 'width=800,height=600');
    if (w) {
      w.document.write(
        `<html><head><title>${basePath}</title><style>body{font-family:monospace;white-space:pre;padding:16px;font-size:12px;}</style></head><body>${preview
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')}</body></html>`,
      );
      w.document.close();
      w.print();
    } else if (typeof window.print === 'function') {
      window.print();
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t('drive.exportListTitle')}
      data-testid="drive-export-list-dialog"
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(15, 23, 42, 0.45)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 110,
      }}
    >
      <div
        style={{
          width: 'min(680px, 94vw)',
          maxHeight: '82vh',
          background: 'var(--folio-panel)',
          color: 'var(--folio-ink)',
          border: '1px solid var(--folio-border)',
          borderRadius: 10,
          padding: 16,
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <strong>{t('drive.exportListTitle')}</strong>
          <button type="button" onClick={onClose}>{t('common.close')}</button>
        </div>

        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <button
            type="button"
            data-testid="drive-export-fmt-txt"
            onClick={() => setFormat('txt')}
            style={{ fontWeight: format === 'txt' ? 700 : 400 }}
          >
            TXT
          </button>
          <button
            type="button"
            data-testid="drive-export-fmt-csv"
            onClick={() => setFormat('csv')}
            style={{ fontWeight: format === 'csv' ? 700 : 400 }}
          >
            CSV
          </button>
          <div style={{ flex: 1 }} />
          <button type="button" data-testid="drive-export-download" onClick={handleDownload}>
            {t('drive.exportDownload')}
          </button>
          <button type="button" data-testid="drive-export-print" onClick={handlePrint}>
            {t('drive.printList')}
          </button>
        </div>

        <pre
          data-testid="drive-export-preview"
          style={{
            flex: 1,
            maxHeight: 340,
            overflow: 'auto',
            fontSize: 11,
            fontFamily: 'monospace',
            background: 'var(--folio-bg)',
            border: '1px solid var(--folio-border)',
            borderRadius: 6,
            padding: 8,
          }}
        >
          {preview}
        </pre>
      </div>
    </div>
  );
};
