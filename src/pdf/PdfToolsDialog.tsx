import React, { useEffect, useState } from 'react';
import { t } from '../i18n/instance';
import {
  PdfToolError,
  PdfToolMode,
  PdfTurn,
  derivedPdfName,
  extractPages,
  isPdfHeader,
  mergePdfs,
  pdfPageCount,
  reorderAndDeletePages,
  rotatePages,
} from './pdfTools';

interface PdfSource {
  id: string;
  name: string;
  bytes: Uint8Array;
}

interface PdfToolsDialogProps {
  mode: PdfToolMode;
  fileName: string;
  pdfData: Uint8Array;
  currentPage: number;
  onClose: () => void;
  onReplace: (bytes: Uint8Array) => void;
  onCreate: (fileName: string, bytes: Uint8Array) => void;
}

const fieldStyle: React.CSSProperties = {
  width: '100%',
  padding: '6px 8px',
  borderRadius: 4,
  border: '1px solid var(--folio-border)',
  background: 'var(--folio-bg)',
  color: 'var(--folio-ink)',
  fontSize: 13,
};

export const PdfToolsDialog: React.FC<PdfToolsDialogProps> = ({
  mode,
  fileName,
  pdfData,
  currentPage,
  onClose,
  onReplace,
  onCreate,
}) => {
  const [tab, setTab] = useState<PdfToolMode>(mode);
  const [files, setFiles] = useState<PdfSource[]>(() => [
    { id: 'current', name: fileName, bytes: new Uint8Array(pdfData) },
  ]);
  const [range, setRange] = useState('');
  const [scope, setScope] = useState<'page' | 'all'>('page');
  const [pages, setPages] = useState<number | null>(null);
  const [pageOrder, setPageOrder] = useState<number[]>([]);
  const [error, setError] = useState('');
  const [working, setWorking] = useState(false);
  const workingRef = React.useRef(false);

  useEffect(() => {
    let cancel = false;
    pdfPageCount(pdfData)
      .then((count) => {
        if (cancel) return;
        setPages(count);
        setPageOrder(Array.from({ length: count }, (_, idx) => idx));
      })
      .catch((err) => {
        if (!cancel) setError(messageFor(err));
      });
    return () => {
      cancel = true;
    };
  }, [pdfData]);

  const movePageOrder = (index: number, delta: -1 | 1) => {
    const nextIndex = index + delta;
    if (nextIndex < 0 || nextIndex >= pageOrder.length) return;
    setPageOrder((current) => {
      const copy = [...current];
      const [item] = copy.splice(index, 1);
      copy.splice(nextIndex, 0, item);
      return copy;
    });
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || working) return;
      event.preventDefault();
      onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, working]);

  const addFiles = async (list: FileList | null) => {
    if (!list || list.length === 0) return;
    const next: PdfSource[] = [];
    let rejected = false;
    for (const file of Array.from(list)) {
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (!isPdfHeader(bytes)) {
        rejected = true;
        continue;
      }
      next.push({ id: `${Date.now()}-${next.length}-${file.name}`, name: file.name, bytes });
    }
    if (rejected) setError(t('pdf.notPdf'));
    else setError('');
    if (next.length > 0) setFiles((current) => [...current, ...next]);
  };

  const moveFile = (index: number, direction: -1 | 1) => {
    setFiles((current) => {
      const target = index + direction;
      if (target < 0 || target >= current.length) return current;
      const copy = [...current];
      const [item] = copy.splice(index, 1);
      copy.splice(target, 0, item);
      return copy;
    });
  };

  const apply = async (turn: PdfTurn = 90) => {
    if (workingRef.current) return;
    workingRef.current = true;
    setWorking(true);
    setError('');
    try {
      if (tab === 'merge') {
        if (files.length < 2) throw new PdfToolError('empty');
        const bytes = await mergePdfs(files.map((file) => file.bytes));
        onCreate(derivedPdfName(fileName, 'merged'), bytes);
        return;
      }
      if (tab === 'split') {
        const bytes = await extractPages(pdfData, range);
        onCreate(derivedPdfName(fileName, 'extract'), bytes);
        return;
      }
      if (tab === 'reorder') {
        const bytes = await reorderAndDeletePages(pdfData, pageOrder);
        onReplace(bytes);
        return;
      }
      const count = pages ?? (await pdfPageCount(pdfData));
      const page = currentPage >= 1 && currentPage <= count ? currentPage : 1;
      const indices = scope === 'all' ? Array.from({ length: count }, (_, index) => index) : [page - 1];
      const bytes = await rotatePages(pdfData, indices, turn);
      onReplace(bytes);
    } catch (err) {
      workingRef.current = false;
      setWorking(false);
      setError(messageFor(err));
    }
  };

  return (
    <div
      role="dialog"
      aria-label={t('pdf.tools')}
      data-testid="pdf-tools-dialog"
      style={{
        position: 'fixed',
        inset: 0,
        backgroundColor: 'rgba(0, 0, 0, 0.4)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 1000,
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget && !working) onClose();
      }}
    >
      <div
        style={{
          width: 460,
          maxWidth: 'calc(100vw - 32px)',
          maxHeight: '80vh',
          overflow: 'auto',
          background: 'var(--folio-panel)',
          color: 'var(--folio-ink)',
          border: '1px solid var(--folio-border)',
          borderRadius: 8,
          padding: 20,
          boxShadow: 'var(--folio-shadow-popup)',
        }}
      >
        <h2 style={{ fontSize: 16, fontWeight: 600, margin: '0 0 12px' }}>{t('pdf.tools')}</h2>
        <div style={{ display: 'flex', gap: 6, marginBottom: 16 }}>
          {(['merge', 'split', 'rotate', 'reorder'] as PdfToolMode[]).map((item) => (
            <button
              key={item}
              type="button"
              aria-pressed={tab === item}
              onClick={() => {
                setTab(item);
                setError('');
              }}
              style={tabButtonStyle(tab === item)}
            >
              {t(item === 'split' ? 'pdf.extract' : `pdf.${item}`)}
            </button>
          ))}
        </div>

        {pages != null && (
          <p style={{ margin: '0 0 12px', fontSize: 12, color: 'var(--folio-ink-muted)' }}>
            {t('pdf.pageCount', { count: pages })}
          </p>
        )}

        {tab === 'merge' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
              {files.map((file, index) => (
                <li key={file.id} style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                  <span style={{ flex: 1, fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {file.name}
                  </span>
                  <button type="button" onClick={() => moveFile(index, -1)} style={smallButton}>
                    {t('pdf.up')}
                  </button>
                  <button type="button" onClick={() => moveFile(index, 1)} style={smallButton}>
                    {t('pdf.down')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setFiles((current) => current.filter((item) => item.id !== file.id))}
                    style={smallButton}
                  >
                    {t('pdf.remove')}
                  </button>
                </li>
              ))}
            </ul>
            <label style={{ ...smallButton, display: 'inline-flex', width: 'fit-content', cursor: 'pointer' }}>
              {t('pdf.addPdfs')}
              <input
                data-testid="pdf-tools-add"
                type="file"
                accept="application/pdf,.pdf"
                multiple
                style={{ display: 'none' }}
                onChange={(event) => {
                  const list = event.target.files;
                  event.target.value = '';
                  void addFiles(list);
                }}
              />
            </label>
          </div>
        )}

        {tab === 'split' && (
          <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13 }}>
            {t('pdf.range')}
            <input
              data-testid="pdf-tools-range"
              value={range}
              onChange={(event) => setRange(event.target.value)}
              placeholder={t('pdf.rangeHint')}
              style={fieldStyle}
            />
            <span style={{ fontSize: 12, color: 'var(--folio-ink-muted)' }}>{t('pdf.rangeHint')}</span>
          </label>
        )}

        {tab === 'rotate' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13 }}>
              <input type="radio" checked={scope === 'page'} onChange={() => setScope('page')} />
              {t('pdf.thisPage', { page: currentPage >= 1 ? currentPage : 1 })}
            </label>
            <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13 }}>
              <input type="radio" checked={scope === 'all'} onChange={() => setScope('all')} />
              {t('pdf.allPages')}
            </label>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button type="button" disabled={working || pages == null} onClick={() => void apply(90)} style={smallButton}>
                {t('pdf.turn90')}
              </button>
              <button type="button" disabled={working || pages == null} onClick={() => void apply(180)} style={smallButton}>
                {t('pdf.turn180')}
              </button>
              <button type="button" disabled={working || pages == null} onClick={() => void apply(270)} style={smallButton}>
                {t('pdf.turn270')}
              </button>
            </div>
          </div>
        )}

        {tab === 'reorder' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 240, overflow: 'auto' }}>
            {pageOrder.map((origIndex, idx) => (
              <div key={`${origIndex}-${idx}`} style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                <span style={{ flex: 1, fontSize: 13 }}>{t('pdf.pageItem', { page: origIndex + 1 })}</span>
                <button type="button" onClick={() => movePageOrder(idx, -1)} disabled={idx === 0} style={smallButton}>
                  {t('pdf.up')}
                </button>
                <button type="button" onClick={() => movePageOrder(idx, 1)} disabled={idx === pageOrder.length - 1} style={smallButton}>
                  {t('pdf.down')}
                </button>
                <button
                  type="button"
                  disabled={pageOrder.length <= 1}
                  onClick={() => setPageOrder((current) => current.filter((_, i) => i !== idx))}
                  style={smallButton}
                >
                  {t('pdf.remove')}
                </button>
              </div>
            ))}
          </div>
        )}

        {error && (
          <p role="alert" style={{ margin: '12px 0 0', fontSize: 13, color: 'var(--folio-danger, #9f1239)' }}>
            {error}
          </p>
        )}

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 18 }}>
          <button type="button" onClick={onClose} disabled={working} style={smallButton}>
            {t('dialog.cancel')}
          </button>
          {tab !== 'rotate' && (
            <button
              type="button"
              data-testid="pdf-tools-apply"
              onClick={() => void apply()}
              disabled={
                working ||
                (tab === 'merge' && files.length < 2) ||
                ((tab === 'split' || tab === 'reorder') && pages == null)
              }
              style={{ ...smallButton, background: 'var(--folio-teal)', color: 'var(--folio-accent-contrast, #ffffff)', border: 'none' }}
            >
              {working
                ? t('pdf.working')
                : tab === 'merge'
                  ? t('pdf.combine')
                  : tab === 'reorder'
                    ? t('pdf.applyOrder')
                    : t('pdf.extractAction')}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

function messageFor(err: unknown): string {
  const code = err instanceof PdfToolError ? err.code : 'unreadable';
  if (code === 'protected') return t('pdf.protected');
  if (code === 'range') return t('pdf.badRange');
  if (code === 'empty') return t('pdf.needTwo');
  if (code === 'notPdf') return t('pdf.notPdf');
  return t('pdf.protectedDetail');
}

function tabButtonStyle(active: boolean): React.CSSProperties {
  return {
    padding: '4px 10px',
    borderRadius: 4,
    border: '1px solid var(--folio-border)',
    background: active ? 'var(--folio-teal)' : 'var(--folio-bg)',
    color: active ? 'var(--folio-accent-contrast, #ffffff)' : 'var(--folio-ink)',
    fontSize: 13,
    cursor: 'pointer',
  };
}

const smallButton: React.CSSProperties = {
  padding: '6px 10px',
  borderRadius: 4,
  border: '1px solid var(--folio-border)',
  background: 'var(--folio-bg)',
  color: 'var(--folio-ink)',
  fontSize: 13,
  cursor: 'pointer',
};
