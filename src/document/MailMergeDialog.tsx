import React, { useMemo, useState } from 'react';
import type { JSONContent } from '@tiptap/react';
import JSZip from 'jszip';
import { t } from '../i18n/instance';
import { exportPdf } from '../pdf/exportPdf';
import { mergePdfs } from '../pdf/pdfTools';
import { exportDocx } from './docx/exporter';
import { documentToHtml } from './model';
import { applyMergeRow, extractPlaceholders, parseMergeDataSource, type MergeDataSource } from './mailMerge';

export interface MailMergeDialogProps {
  fileName: string;
  docContent: JSONContent;
  onPickDataFile: () => Promise<{ name: string; bytes: Uint8Array } | null>;
  onSaveExport: (bytes: Uint8Array, suggestedName: string, format: string) => Promise<void>;
  onClose: () => void;
}

export const MailMergeDialog: React.FC<MailMergeDialogProps> = ({
  fileName,
  docContent,
  onPickDataFile,
  onSaveExport,
  onClose,
}) => {
  const placeholders = useMemo(() => extractPlaceholders(docContent), [docContent]);
  const [dataName, setDataName] = useState('');
  const [source, setSource] = useState<MergeDataSource | null>(null);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');

  const stem = fileName.replace(/\.[^/.]+$/, '').trim() || 'Document';

  const pickData = async () => {
    setError('');
    try {
      const picked = await onPickDataFile();
      if (!picked) return;
      const parsed = await parseMergeDataSource(picked.bytes, picked.name);
      setDataName(picked.name);
      setSource(parsed);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const runExport = async (kind: 'pdf' | 'docxZip') => {
    if (!source || source.rows.length === 0 || working) return;
    setWorking(true);
    setError('');
    try {
      if (kind === 'pdf') {
        const pdfChunks: Uint8Array[] = [];
        for (const row of source.rows) {
          const mergedDoc = applyMergeRow(docContent, row);
          const { bytes } = await exportPdf({
            kind: 'document',
            fileName,
            format: 'docx',
            isDirty: false,
            documentContent: mergedDoc,
          });
          pdfChunks.push(bytes);
        }
        const combined = pdfChunks.length === 1 ? pdfChunks[0] : await mergePdfs(pdfChunks);
        await onSaveExport(combined, `${stem} merged.pdf`, 'pdf');
      } else {
        const zip = new JSZip();
        for (let i = 0; i < source.rows.length; i += 1) {
          const mergedDoc = applyMergeRow(docContent, source.rows[i]);
          const blob = await exportDocx(documentToHtml(mergedDoc));
          const bytes = new Uint8Array(await blob.arrayBuffer());
          zip.file(`${stem} ${i + 1}.docx`, bytes);
        }
        const zipBytes = await zip.generateAsync({ type: 'uint8array' });
        await onSaveExport(zipBytes, `${stem} merged.zip`, 'zip');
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
      aria-label={t('mailMerge.title')}
      data-testid="mail-merge-dialog"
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
          width: 'min(540px, calc(100vw - 32px))',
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
        <h2 style={{ margin: 0, fontSize: 16, fontWeight: 600 }}>{t('mailMerge.title')}</h2>
        <p style={{ margin: 0, fontSize: 13, color: 'var(--folio-ink-muted)' }}>
          {placeholders.length
            ? t('mailMerge.fieldsFound', { fields: placeholders.join(', ') })
            : t('mailMerge.noFields')}
        </p>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <button type="button" disabled={working} onClick={() => void pickData()} style={btnStyle}>
            {t('mailMerge.chooseData')}
          </button>
          {dataName && (
            <span style={{ fontSize: 13 }}>
              {dataName} ({t('mailMerge.rowCount', { count: source?.rows.length ?? 0 })})
            </span>
          )}
        </div>

        {source && source.rows.length > 0 && (
          <div style={{ fontSize: 12, color: 'var(--folio-ink-muted)', padding: 8, borderRadius: 4, background: 'var(--folio-bg)', border: '1px solid var(--folio-border)' }}>
            <strong>{t('mailMerge.previewRow')}</strong>
            <div style={{ marginTop: 4 }}>
              {source.headers.slice(0, 6).map((h) => `${h}: ${source.rows[0][h] ?? ''}`).join(' · ')}
            </div>
          </div>
        )}

        {error && (
          <p role="alert" style={{ margin: 0, fontSize: 13, color: 'var(--folio-danger, #c93c37)' }}>
            {error}
          </p>
        )}

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 6, flexWrap: 'wrap' }}>
          <button type="button" disabled={working} onClick={onClose} style={btnStyle}>
            {t('dialog.cancel')}
          </button>
          <button
            type="button"
            disabled={working || !source || source.rows.length === 0}
            onClick={() => void runExport('docxZip')}
            style={btnStyle}
          >
            {t('mailMerge.exportZip')}
          </button>
          <button
            type="button"
            disabled={working || !source || source.rows.length === 0}
            onClick={() => void runExport('pdf')}
            style={{ ...btnStyle, background: 'var(--folio-teal)', color: 'var(--folio-accent-contrast, #ffffff)', border: 'none' }}
          >
            {working ? t('pdf.working') : t('mailMerge.exportPdf')}
          </button>
        </div>
      </div>
    </div>
  );
};

const btnStyle: React.CSSProperties = {
  padding: '6px 12px',
  borderRadius: 4,
  border: '1px solid var(--folio-border)',
  background: 'var(--folio-bg)',
  color: 'var(--folio-ink)',
  fontSize: 13,
  cursor: 'pointer',
};
