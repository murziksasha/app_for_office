import React, { useState } from 'react';
import type { PresentationModel } from '../types';
import { t } from '../i18n/instance';
import { exportHandoutPdf, exportNotesMarkdown } from './handoutExport';

export interface HandoutDialogProps {
  fileName: string;
  presentation: PresentationModel;
  onSaveExport: (bytes: Uint8Array | string, suggestedName: string, format: string) => Promise<void>;
  onClose: () => void;
}

export const HandoutDialog: React.FC<HandoutDialogProps> = ({
  fileName,
  presentation,
  onSaveExport,
  onClose,
}) => {
  const [format, setFormat] = useState<'pdf' | 'md'>('pdf');
  const [slidesPerPage, setSlidesPerPage] = useState<1 | 2 | 3>(2);
  const [includeNotes, setIncludeNotes] = useState(true);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');

  const stem = fileName.replace(/\.[^/.]+$/, '').trim() || 'Presentation';

  const runExport = async () => {
    if (working) return;
    setWorking(true);
    setError('');
    try {
      if (format === 'md') {
        const md = exportNotesMarkdown(presentation);
        await onSaveExport(md, `${stem} notes.md`, 'md');
      } else {
        const bytes = await exportHandoutPdf(presentation, fileName, { slidesPerPage, includeNotes });
        await onSaveExport(bytes, `${stem} handouts.pdf`, 'pdf');
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setWorking(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t('handouts.title')}
      data-testid="handout-dialog"
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(0, 0, 0, 0.45)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 1000,
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && !working) onClose();
      }}
    >
      <div
        style={{
          width: 'min(420px, calc(100vw - 32px))',
          background: 'var(--folio-panel)',
          color: 'var(--folio-ink)',
          border: '1px solid var(--folio-border)',
          borderRadius: 8,
          padding: 20,
          display: 'flex',
          flexDirection: 'column',
          gap: 12,
        }}
      >
        <h2 style={{ margin: 0, fontSize: 16, fontWeight: 600 }}>{t('handouts.title')}</h2>

        <label style={labelStyle}>
          {t('handouts.format')}
          <select value={format} onChange={(e) => setFormat(e.target.value as 'pdf' | 'md')} style={fieldStyle}>
            <option value="pdf">{t('handouts.pdfOption')}</option>
            <option value="md">{t('handouts.mdOption')}</option>
          </select>
        </label>

        {format === 'pdf' && (
          <>
            <label style={labelStyle}>
              {t('handouts.slidesPerPage')}
              <select
                value={slidesPerPage}
                onChange={(e) => setSlidesPerPage(Number(e.target.value) as 1 | 2 | 3)}
                style={fieldStyle}
              >
                <option value={1}>1</option>
                <option value={2}>2</option>
                <option value={3}>3</option>
              </select>
            </label>
            <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13 }}>
              <input type="checkbox" checked={includeNotes} onChange={(e) => setIncludeNotes(e.target.checked)} />
              {t('handouts.includeNotes')}
            </label>
          </>
        )}

        {error && (
          <p role="alert" style={{ margin: 0, fontSize: 13, color: 'var(--folio-danger, #c93c37)' }}>
            {error}
          </p>
        )}

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 6 }}>
          <button type="button" disabled={working} onClick={onClose} style={btnStyle}>
            {t('dialog.cancel')}
          </button>
          <button
            type="button"
            disabled={working}
            onClick={() => void runExport()}
            style={{ ...btnStyle, background: 'var(--folio-teal)', color: 'var(--folio-accent-contrast, #ffffff)', border: 'none' }}
          >
            {working ? t('pdf.working') : t('handouts.exportAction')}
          </button>
        </div>
      </div>
    </div>
  );
};

const labelStyle: React.CSSProperties = { display: 'flex', flexDirection: 'column', gap: 4, fontSize: 13 };
const fieldStyle: React.CSSProperties = {
  padding: '6px 8px',
  borderRadius: 4,
  border: '1px solid var(--folio-border)',
  background: 'var(--folio-bg)',
  color: 'var(--folio-ink)',
  fontSize: 13,
};
const btnStyle: React.CSSProperties = { ...fieldStyle, cursor: 'pointer' };
