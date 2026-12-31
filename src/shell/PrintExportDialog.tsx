import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import { useTranslation } from 'react-i18next';
import type { EditorState } from '../types';
import { exportPdf, type ExportPdfOptions } from '../pdf/exportPdf';
import { pageSetupFromDoc } from '../document/pageSetup';
import { normalizePrintSetup } from '../spreadsheet/sheetPrint';
import { getActiveSheet } from '../files/session';
import { paperFromExcelCode, type PaperName } from '../pdf/sheetPdf';

export type PrintDialogMode = 'print' | 'export';

export interface PrintExportRequest {
  options: ExportPdfOptions;
  bytes: Uint8Array;
  omissions: string[];
}

interface PrintExportDialogProps {
  tab: EditorState;
  mode: PrintDialogMode;
  slideIndex: number;
  onCancel: () => void;
  /** Called with the generated PDF when the user confirms. */
  onConfirm: (request: PrintExportRequest, mode: PrintDialogMode) => Promise<void> | void;
}

type MarginPreset = 'document' | 'normal' | 'narrow' | 'wide';

const MARGIN_PRESETS: Record<Exclude<MarginPreset, 'document'>, number> = {
  normal: 19.1,
  narrow: 12.7,
  wide: 25.4,
};

interface FormState {
  scope: 'current' | 'all';
  rangeMode: 'all' | 'custom';
  pageRange: string;
  paperSize: PaperName | 'document';
  orientation: 'document' | 'portrait' | 'landscape';
  margins: MarginPreset;
  scale: number;
  includeComments: boolean;
  includeNotes: boolean;
  gridlines: boolean | 'sheet';
}

const fieldStyle: React.CSSProperties = {
  width: '100%',
  boxSizing: 'border-box',
  padding: '6px 8px',
  borderRadius: 4,
  border: '1px solid var(--folio-border)',
  background: 'var(--folio-bg)',
  color: 'var(--folio-ink)',
  fontSize: 13,
};

const labelStyle: React.CSSProperties = { display: 'flex', flexDirection: 'column', gap: 4, fontSize: 13 };

export function buildExportOptions(tab: EditorState, form: FormState, slideIndex: number): ExportPdfOptions {
  const options: ExportPdfOptions = { scope: form.scope, slideIndex };
  if (form.rangeMode === 'custom' && form.pageRange.trim()) options.pageRange = form.pageRange.trim();
  if (form.paperSize !== 'document') options.paperSize = form.paperSize;
  if (form.orientation !== 'document') options.orientation = form.orientation;
  if (form.margins !== 'document') {
    const mm = MARGIN_PRESETS[form.margins];
    if (tab.kind === 'document') options.margins = { top: mm, right: mm, bottom: mm, left: mm };
    else options.sheetMarginMm = mm;
  }
  if (form.scale !== 100) {
    if (tab.kind === 'spreadsheet') options.scalePercent = form.scale;
    else options.outputScalePercent = form.scale;
  }
  if (form.includeComments) options.includeComments = true;
  if (form.includeNotes) options.includeNotes = true;
  if (form.gridlines !== 'sheet') options.gridlines = form.gridlines;
  return options;
}

export const PrintExportDialog: React.FC<PrintExportDialogProps> = ({ tab, mode, slideIndex, onCancel, onConfirm }) => {
  const { t } = useTranslation();
  const [form, setForm] = useState<FormState>(() => ({
    scope: tab.kind === 'spreadsheet' ? 'current' : 'all',
    rangeMode: 'all',
    pageRange: '',
    paperSize: 'document',
    orientation: 'document',
    margins: 'document',
    scale: 100,
    includeComments: false,
    includeNotes: false,
    gridlines: 'sheet',
  }));
  const [action, setAction] = useState<PrintDialogMode>(mode);
  const [preview, setPreview] = useState<string[]>([]);
  const [pageCount, setPageCount] = useState(0);
  const [totalPages, setTotalPages] = useState(0);
  const [omissions, setOmissions] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [pageIndex, setPageIndex] = useState(0);
  const bytesRef = useRef<Uint8Array | null>(null);
  const generation = useRef(0);

  const options = useMemo(() => buildExportOptions(tab, form, slideIndex), [tab, form, slideIndex]);

  const defaults = useMemo(() => {
    if (tab.kind === 'document') {
      const s = pageSetupFromDoc(tab.documentContent);
      return { paper: s.size.toUpperCase(), orientation: s.orientation || 'portrait' };
    }
    if (tab.kind === 'spreadsheet') {
      const sheets = tab.spreadsheetData || [];
      const sheet: any = getActiveSheet(sheets) || sheets[0];
      const setup = normalizePrintSetup(sheet?.printSetup);
      return { paper: (paperFromExcelCode(setup.paperSize) || 'letter').toUpperCase(), orientation: setup.orientation };
    }
    return { paper: '', orientation: 'landscape' };
  }, [tab]);

  useEffect(() => {
    const id = ++generation.current;
    setBusy(true);
    const timer = setTimeout(async () => {
      try {
        const result = await exportPdf(tab, options);
        if (id !== generation.current) return;
        bytesRef.current = result.bytes;
        setOmissions(result.omissions);
        setTotalPages(result.totalPages || 0);
        const doc = await pdfjsLib.getDocument({ data: result.bytes.slice(0) }).promise;
        const urls: string[] = [];
        for (let p = 1; p <= doc.numPages; p++) {
          const page = await doc.getPage(p);
          const base = page.getViewport({ scale: 1 });
          const viewport = page.getViewport({ scale: Math.min(1.2, 520 / base.width) });
          const canvas = document.createElement('canvas');
          canvas.width = Math.ceil(viewport.width);
          canvas.height = Math.ceil(viewport.height);
          const ctx = canvas.getContext('2d');
          if (!ctx) continue;
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          await page.render({ canvas, canvasContext: ctx, viewport } as any).promise;
          urls.push(canvas.toDataURL('image/png'));
        }
        if (id !== generation.current) return;
        setPreview(urls);
        setPageCount(doc.numPages);
        setPageIndex((i) => Math.min(i, Math.max(0, doc.numPages - 1)));
        setError('');
      } catch (err: any) {
        if (id === generation.current) setError(err?.message || String(err));
      } finally {
        if (id === generation.current) setBusy(false);
      }
    }, 200);
    return () => clearTimeout(timer);
  }, [tab, options]);

  const update = useCallback((patch: Partial<FormState>) => setForm((f) => ({ ...f, ...patch })), []);

  const confirm = async () => {
    if (!bytesRef.current) return;
    setBusy(true);
    try {
      await onConfirm({ options, bytes: bytesRef.current, omissions }, action);
    } finally {
      setBusy(false);
    }
  };

  const papers: (PaperName | 'document')[] = tab.kind === 'document'
    ? ['document', 'a4', 'letter']
    : tab.kind === 'spreadsheet'
      ? ['document', 'a4', 'letter', 'legal', 'a3', 'a5']
      : ['document', 'a4', 'letter'];

  const showScope = tab.kind === 'spreadsheet' || tab.kind === 'presentation';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t('printDialog.title')}
      data-testid="folio-print-dialog"
      style={{
        position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.45)', display: 'flex',
        alignItems: 'center', justifyContent: 'center', zIndex: 1100,
      }}
    >
      <div
        style={{
          background: 'var(--folio-panel)', color: 'var(--folio-ink)', border: '1px solid var(--folio-border)',
          borderRadius: 8, width: 'min(1040px, 96vw)', height: 'min(720px, 94vh)', display: 'flex',
          flexDirection: 'column', boxShadow: 'var(--folio-shadow-popup)',
        }}
      >
        <div style={{ padding: '14px 20px', borderBottom: '1px solid var(--folio-border-light)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <h2 style={{ margin: 0, fontSize: 16, fontWeight: 600 }}>{t('printDialog.title')}</h2>
          <span style={{ fontSize: 12, color: 'var(--folio-ink-muted)' }}>{tab.fileName}</span>
        </div>
        <div style={{ display: 'flex', flex: 1, minHeight: 0 }}>
          <div style={{ width: 320, padding: 16, overflowY: 'auto', borderRight: '1px solid var(--folio-border-light)', display: 'flex', flexDirection: 'column', gap: 12 }}>
            {showScope && (
              <label style={labelStyle}>
                {t('printDialog.scope')}
                <select data-testid="print-scope" style={fieldStyle} value={form.scope} onChange={(e) => update({ scope: e.target.value as 'current' | 'all' })}>
                  <option value="current">{tab.kind === 'spreadsheet' ? t('printDialog.currentSheet') : t('printDialog.currentSlide')}</option>
                  <option value="all">{tab.kind === 'spreadsheet' ? t('printDialog.allSheets') : t('printDialog.allSlides')}</option>
                </select>
              </label>
            )}
            <fieldset style={{ border: 'none', padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13 }}>
              <legend style={{ fontSize: 13, marginBottom: 4 }}>{t('printDialog.pages')}</legend>
              <label><input type="radio" name="folio-print-range" checked={form.rangeMode === 'all'} onChange={() => update({ rangeMode: 'all' })} /> {t('printDialog.allPages')}</label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <input type="radio" name="folio-print-range" data-testid="print-range-custom" checked={form.rangeMode === 'custom'} onChange={() => update({ rangeMode: 'custom' })} />
                {t('printDialog.customRange')}
                <input
                  type="text"
                  data-testid="print-range"
                  placeholder="1-3, 5"
                  disabled={form.rangeMode !== 'custom'}
                  value={form.pageRange}
                  onChange={(e) => update({ pageRange: e.target.value })}
                  style={{ ...fieldStyle, width: 110 }}
                />
              </label>
            </fieldset>
            {tab.kind !== 'presentation' && (
              <label style={labelStyle}>
                {t('printDialog.orientation')}
                <select data-testid="print-orientation" style={fieldStyle} value={form.orientation} onChange={(e) => update({ orientation: e.target.value as FormState['orientation'] })}>
                  <option value="document">{t('printDialog.fromDocument')} ({defaults.orientation === 'landscape' ? t('printDialog.landscape') : t('printDialog.portrait')})</option>
                  <option value="portrait">{t('printDialog.portrait')}</option>
                  <option value="landscape">{t('printDialog.landscape')}</option>
                </select>
              </label>
            )}
            <label style={labelStyle}>
              {tab.kind === 'presentation' ? t('printDialog.notesPaper') : t('printDialog.paperSize')}
              <select data-testid="print-paper" style={fieldStyle} value={form.paperSize} onChange={(e) => update({ paperSize: e.target.value as FormState['paperSize'] })}>
                {papers.map((p) => (
                  <option key={p} value={p}>
                    {p === 'document' ? t('printDialog.fromDocument') + (defaults.paper ? ' (' + defaults.paper + ')' : '') : p.toUpperCase()}
                  </option>
                ))}
              </select>
            </label>
            {tab.kind !== 'presentation' && (
              <label style={labelStyle}>
                {t('printDialog.margins')}
                <select data-testid="print-margins" style={fieldStyle} value={form.margins} onChange={(e) => update({ margins: e.target.value as MarginPreset })}>
                  <option value="document">{t('printDialog.fromDocument')}</option>
                  <option value="normal">{t('printDialog.marginNormal')}</option>
                  <option value="narrow">{t('printDialog.marginNarrow')}</option>
                  <option value="wide">{t('printDialog.marginWide')}</option>
                </select>
              </label>
            )}
            <label style={labelStyle}>
              {t('printDialog.scale')} ({form.scale}%)
              <input
                type="range"
                data-testid="print-scale"
                min={25}
                max={200}
                step={5}
                value={form.scale}
                onChange={(e) => update({ scale: Number(e.target.value) })}
              />
            </label>
            {tab.kind === 'document' && (
              <label style={{ fontSize: 13, display: 'flex', gap: 6, alignItems: 'center' }}>
                <input type="checkbox" data-testid="print-comments" checked={form.includeComments} onChange={(e) => update({ includeComments: e.target.checked })} />
                {t('printDialog.includeComments')}
              </label>
            )}
            {tab.kind === 'presentation' && (
              <label style={{ fontSize: 13, display: 'flex', gap: 6, alignItems: 'center' }}>
                <input type="checkbox" data-testid="print-notes" checked={form.includeNotes} onChange={(e) => update({ includeNotes: e.target.checked })} />
                {t('printDialog.includeNotes')}
              </label>
            )}
            {tab.kind === 'spreadsheet' && (
              <label style={labelStyle}>
                {t('printDialog.gridlines')}
                <select data-testid="print-gridlines" style={fieldStyle} value={String(form.gridlines)} onChange={(e) => update({ gridlines: e.target.value === 'sheet' ? 'sheet' : e.target.value === 'true' })}>
                  <option value="sheet">{t('printDialog.fromDocument')}</option>
                  <option value="true">{t('printDialog.yes')}</option>
                  <option value="false">{t('printDialog.no')}</option>
                </select>
              </label>
            )}
            {omissions.length > 0 && (
              <details style={{ fontSize: 12 }}>
                <summary>{t('printDialog.notices', { count: omissions.length })}</summary>
                <ul style={{ paddingLeft: 18 }}>{omissions.map((o) => <li key={o}>{o}</li>)}</ul>
              </details>
            )}
          </div>
          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0, background: 'var(--folio-bg)' }}>
            <div data-testid="print-preview" style={{ flex: 1, overflow: 'auto', display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: 16 }}>
              {error ? (
                <div role="alert" style={{ color: '#b91c1c' }}>{error}</div>
              ) : preview[pageIndex] ? (
                <img
                  src={preview[pageIndex]}
                  alt={t('printDialog.previewPage', { page: pageIndex + 1 })}
                  style={{ maxWidth: '100%', boxShadow: '0 2px 10px rgba(0,0,0,0.2)', background: '#fff', opacity: busy ? 0.6 : 1 }}
                />
              ) : (
                <div style={{ color: 'var(--folio-ink-muted)' }}>{t('printDialog.preparing')}</div>
              )}
            </div>
            <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: 12, padding: 8, fontSize: 13 }}>
              <button type="button" disabled={pageIndex <= 0} onClick={() => setPageIndex((i) => i - 1)}>‹</button>
              <span data-testid="print-page-indicator">{t('printDialog.pageOf', { page: preview.length ? pageIndex + 1 : 0, total: pageCount })}</span>
              <button type="button" disabled={pageIndex >= preview.length - 1} onClick={() => setPageIndex((i) => i + 1)}>›</button>
              {totalPages > pageCount && <span style={{ color: 'var(--folio-ink-muted)' }}>{t('printDialog.ofTotal', { total: totalPages })}</span>}
            </div>
          </div>
        </div>
        <div style={{ padding: '12px 20px', borderTop: '1px solid var(--folio-border-light)', display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" onClick={onCancel} style={{ padding: '6px 14px' }}>{t('dialog.cancel')}</button>
          {action === 'print' ? (
            <button type="button" data-testid="print-export-instead" onClick={() => setAction('export')} style={{ padding: '6px 14px' }}>{t('printDialog.exportPdf')}</button>
          ) : (
            <button type="button" data-testid="print-print-instead" onClick={() => setAction('print')} style={{ padding: '6px 14px' }}>{t('printDialog.print')}</button>
          )}
          <button
            type="button"
            data-testid="print-confirm"
            disabled={busy || !preview.length}
            onClick={() => void confirm()}
            style={{ padding: '6px 16px', background: 'var(--folio-teal, #0f766e)', color: '#fff', border: 'none', borderRadius: 4 }}
          >
            {action === 'print' ? t('printDialog.print') : t('printDialog.exportPdf')}
          </button>
        </div>
      </div>
    </div>
  );
};
