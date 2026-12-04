import React, { useEffect, useRef, useState, useCallback } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
// @ts-ignore
import workerSrc from 'pdfjs-dist/build/pdf.worker.mjs?url';
import { ChevronLeft, ChevronRight, ZoomIn, ZoomOut, Search, X, FileText, Wrench, CheckSquare } from 'lucide-react';
import { t } from '../i18n/instance';
import { ocrImageBytes } from '../platform';
import {
  addPdfHighlight,
  addPdfNoteOrText,
  addPdfSignaturePng,
  fillPdfFormFields,
  listPdfFormFields,
  onPdfUiAction,
  type PdfFormFieldInfo,
} from './pdfTools';
import { PdfFormsModal, PdfOcrModal, PdfSignatureModal } from './PdfSignatureModal';

pdfjsLib.GlobalWorkerOptions.workerSrc = workerSrc;

function searchLabel(status: string): string {
  if (status === 'searching') return t('pdf.searching');
  if (status === 'none') return t('pdf.none');
  if (status.startsWith('found:')) return t('pdf.found', { pages: status.slice('found:'.length) });
  return status;
}

export interface PdfFocusRequest {
  page: number;
  query: string;
  token: number;
}

interface PdfViewerProps {
  pdfData: Uint8Array;
  onPageInfo?: (info: { page: number; pages: number }) => void;
  onEditAsDocument?: () => void;
  onOpenTools?: () => void;
  onCommitPdf?: (nextBytes: Uint8Array) => void;
  onCreateOcrDocument?: (text: string) => void;
  focusRequest?: PdfFocusRequest | null;
  onFocusHandled?: () => void;
}

export const PdfViewer: React.FC<PdfViewerProps> = ({
  pdfData,
  onPageInfo,
  onEditAsDocument,
  onOpenTools,
  onCommitPdf,
  onCreateOcrDocument,
  focusRequest = null,
  onFocusHandled,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [pdfDoc, setPdfDoc] = useState<any>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [numPages, setNumPages] = useState(1);
  const [scale, setScale] = useState(1.2);
  const [searchText, setSearchText] = useState('');
  const [searchMatches, setSearchMatches] = useState<number[]>([]);
  const [searchStatus, setSearchStatus] = useState<string>('');
  const [activeTool, setActiveTool] = useState<'browse' | 'highlight' | 'note' | 'freetext' | 'signature'>('browse');
  const [signatureModalOpen, setSignatureModalOpen] = useState(false);
  const [pendingSignatureUrl, setPendingSignatureUrl] = useState<string | null>(null);
  const [textPrompt, setTextPrompt] = useState<{ xPct: number; yPct: number; kind: 'note' | 'freetext' } | null>(null);
  const [promptInput, setPromptInput] = useState('');
  const [formFields, setFormFields] = useState<PdfFormFieldInfo[]>([]);
  const [formsModalOpen, setFormsModalOpen] = useState(false);
  const [ocrModal, setOcrModal] = useState<{ open: boolean; running: boolean; text: string; error?: string | null }>({
    open: false,
    running: false,
    text: '',
    error: null,
  });
  const pdfDataRef = useRef(pdfData);
  pdfDataRef.current = pdfData;
  const pageRef = useRef(currentPage);
  pageRef.current = currentPage;
  const renderTaskRef = useRef<any>(null);
  const seenFocus = useRef(0);
  const onFocusHandledRef = useRef(onFocusHandled);
  onFocusHandledRef.current = onFocusHandled;

  // Load PDF document
  useEffect(() => {
    let isCancelled = false;
    const loadPdf = async () => {
      try {
        setLoadError(null);
        const loadingTask = pdfjsLib.getDocument({ data: pdfData.slice() });
        const doc = await loadingTask.promise;
        if (!isCancelled) {
          setPdfDoc(doc);
          setNumPages(doc.numPages);
          setCurrentPage(1);
        }
      } catch (err) {
        console.error('Failed to load PDF document:', err);
        if (!isCancelled) {
          setPdfDoc(null);
          setLoadError('protected');
        }
      }
    };

    loadPdf();
    void listPdfFormFields(pdfData).then((fields) => {
      if (!isCancelled) setFormFields(fields);
    });
    return () => {
      isCancelled = true;
    };
  }, [pdfData]);

  useEffect(() => {
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setActiveTool('browse');
        setPendingSignatureUrl(null);
        setTextPrompt(null);
      }
    };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, []);

  const runOcrOnCurrentPage = useCallback(async () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    setOcrModal({ open: true, running: true, text: '', error: null });
    try {
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
      if (!blob) throw new Error('Unable to capture rendered PDF page.');
      const bytes = new Uint8Array(await blob.arrayBuffer());
      const recognized = await ocrImageBytes(bytes);
      setOcrModal({ open: true, running: false, text: recognized || '', error: recognized ? null : t('pdf.none') });
    } catch (err: any) {
      setOcrModal({
        open: true,
        running: false,
        text: '',
        error: err?.message || String(err),
      });
    }
  }, []);

  useEffect(() => {
    return onPdfUiAction((action) => {
      if (action.type === 'mode') {
        if (action.tool === 'signature') {
          setSignatureModalOpen(true);
        } else {
          setActiveTool(action.tool);
        }
      } else if (action.type === 'open-forms') {
        void listPdfFormFields(pdfDataRef.current).then((fields) => {
          setFormFields(fields);
          setFormsModalOpen(true);
        });
      } else if (action.type === 'run-ocr') {
        void runOcrOnCurrentPage();
      }
    });
  }, [runOcrOnCurrentPage]);

  // Render current page to canvas
  const renderPage = useCallback(async () => {
    if (!pdfDoc || !canvasRef.current) return;

    if (renderTaskRef.current) {
      renderTaskRef.current.cancel();
    }

    try {
      const page = await pdfDoc.getPage(currentPage);
      const canvas = canvasRef.current;
      const context = canvas.getContext('2d');
      if (!context) return;

      const viewport = page.getViewport({ scale });
      canvas.height = viewport.height;
      canvas.width = viewport.width;

      const renderContext = {
        canvasContext: context,
        viewport,
      };

      const task = page.render(renderContext);
      renderTaskRef.current = task;
      await task.promise;
    } catch (err: any) {
      if (err?.name !== 'RenderingCancelledException') {
        console.error('Error rendering PDF page:', err);
      }
    }
  }, [pdfDoc, currentPage, scale]);

  useEffect(() => {
    onPageInfo?.({ page: currentPage, pages: numPages });
  }, [currentPage, numPages, onPageInfo]);

  useEffect(() => {
    renderPage();
  }, [renderPage]);

  useEffect(() => {
    if (!focusRequest || !pdfDoc) return;
    if (seenFocus.current === focusRequest.token) return;
    seenFocus.current = focusRequest.token;
    setSearchText(focusRequest.query);
    const page = Math.min(Math.max(1, focusRequest.page), pdfDoc.numPages || focusRequest.page);
    setCurrentPage(page);
    onFocusHandledRef.current?.();
  }, [focusRequest, pdfDoc]);

  // Search through all pages
  const handleSearch = async () => {
    if (!pdfDoc || !searchText.trim()) {
      setSearchMatches([]);
      setSearchStatus('');
      return;
    }

    setSearchStatus('searching');
    const matches: number[] = [];
    const term = searchText.toLowerCase();

    for (let p = 1; p <= numPages; p++) {
      const page = await pdfDoc.getPage(p);
      const textContent = await page.getTextContent();
      const pageText = textContent.items
        .map((item: any) => item.str || '')
        .join(' ')
        .toLowerCase();

      if (pageText.includes(term)) {
        matches.push(p);
      }
    }

    setSearchMatches(matches);
    if (matches.length > 0) {
      setSearchStatus(`found:${matches.join(', ')}`);
      // Jump to first matching page
      setCurrentPage(matches[0]);
    } else {
      setSearchStatus('none');
    }
  };

  return (
    <div
      className="folio-pdf-viewer"
      style={{
        flex: 1,
        display: 'flex',
        flexDirection: 'column',
        height: '100%',
        backgroundColor: 'var(--folio-bg)',
      }}
    >
      {/* Top Toolbar */}
      <div
        style={{
          padding: '8px 16px',
          background: 'var(--folio-panel)',
          borderBottom: '1px solid var(--folio-border)',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: '12px',
        }}
      >
        {/* Page navigation */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
          <button
            onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
            disabled={currentPage <= 1}
            style={{
              padding: '4px',
              borderRadius: '4px',
              opacity: currentPage <= 1 ? 0.3 : 1,
            }}
          >
            <ChevronLeft size={18} />
          </button>
          <span style={{ fontSize: '12px', color: 'var(--folio-ink)' }}>
            {t('pdf.page', { current: currentPage, total: numPages })}
          </span>
          <button
            onClick={() => setCurrentPage((p) => Math.min(numPages, p + 1))}
            disabled={currentPage >= numPages}
            style={{
              padding: '4px',
              borderRadius: '4px',
              opacity: currentPage >= numPages ? 0.3 : 1,
            }}
          >
            <ChevronRight size={18} />
          </button>
        </div>

        {/* Zoom controls */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <button
            onClick={() => setScale((s) => Math.max(0.5, s - 0.2))}
            style={{ padding: '4px', borderRadius: '4px' }}
            title={t('pdf.zoomOut')}
          >
            <ZoomOut size={16} />
          </button>
          <span style={{ fontSize: '12px', minWidth: '40px', textAlign: 'center' }}>
            {Math.round(scale * 100)}%
          </span>
          <button
            onClick={() => setScale((s) => Math.min(2.5, s + 0.2))}
            style={{ padding: '4px', borderRadius: '4px' }}
            title={t('pdf.zoomIn')}
          >
            <ZoomIn size={16} />
          </button>
        </div>

        {/* Search */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
          <input
            type="text"
            placeholder={t('pdf.searchPlaceholder')}
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            onKeyUp={(e) => e.key === 'Enter' && handleSearch()}
            style={{
              padding: '4px 8px',
              fontSize: '12px',
              border: '1px solid var(--folio-border)',
              borderRadius: '4px',
              outline: 'none',
              width: '140px',
            }}
          />
          <button
            onClick={handleSearch}
            style={{
              padding: '4px 8px',
              background: 'var(--folio-teal)',
              color: 'white',
              borderRadius: '4px',
              fontSize: '12px',
            }}
          >
            <Search size={14} />
          </button>
          {searchStatus && (
            <span style={{ fontSize: '11px', color: 'var(--folio-ink-muted)' }}>{searchLabel(searchStatus)}</span>
          )}
        </div>

        {/* Edit as Document button on toolbar */}
        {formFields.length > 0 && (
          <button
            type="button"
            data-testid="pdf-forms-badge"
            onClick={() => setFormsModalOpen(true)}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '5px',
              padding: '4px 10px',
              borderRadius: '4px',
              backgroundColor: '#e0f2fe',
              color: '#0369a1',
              fontSize: '12px',
              fontWeight: 600,
              cursor: 'pointer',
              border: '1px solid #bae6fd',
            }}
          >
            <CheckSquare size={14} /> {t('ribbon.pdfForms')} ({formFields.length})
          </button>
        )}
        {onOpenTools && (
          <button
            type="button"
            onClick={onOpenTools}
            disabled={Boolean(loadError) || !pdfDoc}
            title={t('pdf.tools')}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              padding: '4px 10px',
              borderRadius: '4px',
              backgroundColor: 'var(--folio-bg)',
              color: 'var(--folio-ink)',
              fontSize: '12px',
              cursor: Boolean(loadError) || !pdfDoc ? 'not-allowed' : 'pointer',
              opacity: Boolean(loadError) || !pdfDoc ? 0.4 : 1,
            }}
          >
            <Wrench size={14} /> {t('pdf.tools')}
          </button>
        )}
        {onEditAsDocument && (
          <button
            onClick={onEditAsDocument}
            disabled={Boolean(loadError) || !pdfDoc}
            title={t('pdf.edit')}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              padding: '4px 10px',
              borderRadius: '4px',
              backgroundColor: 'var(--folio-bg)',
              color: 'var(--folio-ink)',
              fontSize: '12px',
              cursor: Boolean(loadError) || !pdfDoc ? 'not-allowed' : 'pointer',
              opacity: Boolean(loadError) || !pdfDoc ? 0.4 : 1,
            }}
          >
            <FileText size={14} /> {t('pdf.edit')}
          </button>
        )}
      </div>

      {/* Annotation placement prompt */}
      {activeTool !== 'browse' && (
        <div
          data-testid="pdf-placement-banner"
          style={{
            padding: '6px 14px',
            backgroundColor: '#eff6ff',
            borderBottom: '1px solid #bfdbfe',
            color: '#1e40af',
            fontSize: 12,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          <span>{t('pdf.clickPageToPlace', { tool: activeTool })}</span>
          <button
            type="button"
            onClick={() => {
              setActiveTool('browse');
              setPendingSignatureUrl(null);
            }}
            style={{ border: 'none', background: 'transparent', cursor: 'pointer', color: '#1e40af' }}
          >
            <X size={14} />
          </button>
        </div>
      )}

      {/* Canvas Viewport */}
      <div
        style={{
          flex: 1,
          overflow: 'auto',
          display: 'flex',
          justifyContent: 'center',
          alignItems: 'flex-start',
          padding: '32px 16px',
          position: 'relative',
        }}
      >
        {loadError ? (
          <div
            data-testid="pdf-error-banner"
            style={{
              padding: '24px 32px',
              backgroundColor: '#fff3cd',
              color: '#664d03',
              border: '1px solid #ffe69c',
              borderRadius: '6px',
              textAlign: 'center',
              maxWidth: '480px',
              marginTop: '40px',
            }}
          >
            <div style={{ fontWeight: 600, fontSize: '15px', marginBottom: '8px' }}>
              {t('pdf.protected')}
            </div>
            <div style={{ fontSize: '13px', opacity: 0.9 }}>
              {t('pdf.protectedDetail')}
            </div>
          </div>
        ) : (
          <div
            onClick={async (e) => {
              if (activeTool === 'browse' || !canvasRef.current) return;
              const rect = canvasRef.current.getBoundingClientRect();
              if (!rect.width || !rect.height) return;
              const xPct = Math.max(2, Math.min(92, ((e.clientX - rect.left) / rect.width) * 100));
              const yPct = Math.max(2, Math.min(92, ((e.clientY - rect.top) / rect.height) * 100));

              if (activeTool === 'highlight') {
                const next = await addPdfHighlight(pdfDataRef.current, {
                  pageIndex: pageRef.current - 1,
                  xPct,
                  yPct,
                  widthPct: 26,
                  heightPct: 3.5,
                });
                onCommitPdf?.(next);
                setActiveTool('browse');
              } else if (activeTool === 'note' || activeTool === 'freetext') {
                setPromptInput('');
                setTextPrompt({ xPct, yPct, kind: activeTool });
              } else if (activeTool === 'signature' && pendingSignatureUrl) {
                const next = await addPdfSignaturePng(pdfDataRef.current, {
                  pageIndex: pageRef.current - 1,
                  xPct,
                  yPct,
                  widthPct: 24,
                  heightPct: 9,
                  pngDataUrl: pendingSignatureUrl,
                });
                onCommitPdf?.(next);
                setPendingSignatureUrl(null);
                setActiveTool('browse');
              }
            }}
            style={{
              backgroundColor: '#ffffff',
              boxShadow: 'var(--folio-shadow-paper)',
              borderRadius: '2px',
              border: '1px solid var(--folio-border-light)',
              overflow: 'hidden',
              cursor: activeTool === 'browse' ? 'default' : 'crosshair',
              position: 'relative',
            }}
          >
            <canvas ref={canvasRef} />
          </div>
        )}
      </div>

      {textPrompt && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(15,23,42,0.35)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1300,
          }}
        >
          <div
            style={{
              background: 'var(--folio-panel, #fff)',
              padding: 16,
              borderRadius: 8,
              width: 340,
              boxShadow: '0 12px 32px rgba(0,0,0,0.2)',
              display: 'flex',
              flexDirection: 'column',
              gap: 10,
            }}
          >
            <strong style={{ fontSize: 14 }}>
              {textPrompt.kind === 'note' ? t('ribbon.pdfNote') : t('ribbon.pdfFreeText')}
            </strong>
            <input
              autoFocus
              type="text"
              value={promptInput}
              onChange={(e) => setPromptInput(e.target.value)}
              onKeyDown={async (e) => {
                if (e.key === 'Enter' && promptInput.trim()) {
                  const next = await addPdfNoteOrText(pdfDataRef.current, {
                    pageIndex: pageRef.current - 1,
                    xPct: textPrompt.xPct,
                    yPct: textPrompt.yPct,
                    text: promptInput,
                    kind: textPrompt.kind,
                  });
                  onCommitPdf?.(next);
                  setTextPrompt(null);
                  setActiveTool('browse');
                }
              }}
              style={{ padding: 6, borderRadius: 4, border: '1px solid var(--folio-border)' }}
            />
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button type="button" onClick={() => setTextPrompt(null)}>
                {t('common.cancel')}
              </button>
              <button
                type="button"
                onClick={async () => {
                  if (!promptInput.trim()) return;
                  const next = await addPdfNoteOrText(pdfDataRef.current, {
                    pageIndex: pageRef.current - 1,
                    xPct: textPrompt.xPct,
                    yPct: textPrompt.yPct,
                    text: promptInput,
                    kind: textPrompt.kind,
                  });
                  onCommitPdf?.(next);
                  setTextPrompt(null);
                  setActiveTool('browse');
                }}
              >
                {t('common.apply')}
              </button>
            </div>
          </div>
        </div>
      )}

      <PdfSignatureModal
        open={signatureModalOpen}
        onCancel={() => {
          setSignatureModalOpen(false);
          setActiveTool('browse');
        }}
        onApply={(url) => {
          setSignatureModalOpen(false);
          setPendingSignatureUrl(url);
          setActiveTool('signature');
        }}
      />

      <PdfFormsModal
        open={formsModalOpen}
        fields={formFields}
        onClose={() => setFormsModalOpen(false)}
        onSaveValues={async (vals) => {
          const next = await fillPdfFormFields(pdfDataRef.current, vals);
          onCommitPdf?.(next);
          setFormsModalOpen(false);
        }}
      />

      <PdfOcrModal
        open={ocrModal.open}
        text={ocrModal.text}
        error={ocrModal.error}
        running={ocrModal.running}
        onClose={() => setOcrModal((prev) => ({ ...prev, open: false }))}
        onCreateDocument={onCreateOcrDocument}
      />
    </div>
  );
};

