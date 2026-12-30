import React, { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { t } from '../i18n/instance';
import { decodeText, detectEncoding, TEXT_ENCODINGS, type TextEncoding } from './encoding';
import { extensionOf, formatHexDump } from './model';

const PdfViewer = React.lazy(() => import('../pdf/PdfViewer').then((m) => ({ default: m.PdfViewer })));

export type ListerMode = 'text' | 'unicode' | 'hex' | 'image' | 'pdf';

export interface ListerViewerProps {
  name: string;
  bytes: Uint8Array;
  imageUrl?: string;
  initialMode: ListerMode;
  onStep: (delta: -1 | 1) => void;
  onClose: () => void;
}

export const ListerViewer: React.FC<ListerViewerProps> = ({
  name,
  bytes,
  imageUrl,
  initialMode,
  onStep,
  onClose,
}) => {
  const isPdf = extensionOf(name) === 'pdf';
  const [mode, setMode] = useState<ListerMode>(isPdf ? 'pdf' : initialMode);
  const [encoding, setEncoding] = useState<TextEncoding>(() => detectEncoding(bytes));
  const [wordWrap, setWordWrap] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [matchIndex, setMatchIndex] = useState(0);
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setMode(extensionOf(name) === 'pdf' ? 'pdf' : initialMode);
    setEncoding(detectEncoding(bytes));
    setMatchIndex(0);
  }, [name, bytes, initialMode]);

  const effectiveEncoding: TextEncoding = mode === 'unicode' ? 'utf-16le' : encoding;
  const decodedText = useMemo(() => {
    if (mode === 'hex' || mode === 'image' || mode === 'pdf') return '';
    return decodeText(bytes, effectiveEncoding);
  }, [bytes, mode, effectiveEncoding]);

  const hexDump = useMemo(() => (mode === 'hex' ? formatHexDump(bytes) : ''), [bytes, mode]);

  const matches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q || mode === 'image' || mode === 'pdf') return [];
    const haystack = (mode === 'hex' ? hexDump : decodedText).toLowerCase();
    const out: number[] = [];
    let pos = 0;
    while (pos < haystack.length && out.length < 5000) {
      const idx = haystack.indexOf(q, pos);
      if (idx < 0) break;
      out.push(idx);
      pos = idx + Math.max(1, q.length);
    }
    return out;
  }, [searchQuery, mode, hexDump, decodedText]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput = target && (target.tagName === 'INPUT' || target.tagName === 'SELECT');
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }
      if (e.key === 'F7') {
        e.preventDefault();
        if (e.shiftKey && matches.length) {
          setMatchIndex((prev) => (prev + 1) % matches.length);
        } else {
          searchInputRef.current?.focus();
          searchInputRef.current?.select();
        }
        return;
      }
      if (inInput) return;
      if (e.key === 'ArrowLeft' || e.key.toLowerCase() === 'p') {
        e.preventDefault();
        onStep(-1);
      } else if (e.key === 'ArrowRight' || e.key.toLowerCase() === 'n') {
        e.preventDefault();
        onStep(1);
      } else if (e.key === '1') {
        e.preventDefault();
        setMode('text');
      } else if (e.key === '3' || e.key.toLowerCase() === 'h') {
        e.preventDefault();
        setMode((cur) => (cur === 'hex' ? (imageUrl ? 'image' : isPdf ? 'pdf' : 'text') : 'hex'));
      } else if (e.key === '6') {
        e.preventDefault();
        setMode('unicode');
      } else if (e.key.toLowerCase() === 'w') {
        e.preventDefault();
        setWordWrap((w) => !w);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [matches.length, imageUrl, isPdf, onStep, onClose]);

  const activeContent = mode === 'hex' ? hexDump : decodedText;
  const activeOffset = matches.length ? matches[matchIndex % matches.length] : -1;

  return (
    <div
      data-testid="drive-viewer"
      style={{ position: 'fixed', inset: 0, background: 'rgba(15, 23, 42, 0.48)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 95 }}
    >
      <div style={{ width: '90vw', height: '86vh', maxWidth: 1100, background: 'var(--folio-panel, var(--folio-bg))', border: '1px solid var(--folio-border)', borderRadius: 8, padding: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', borderBottom: '1px solid var(--folio-border-light)', paddingBottom: 8 }}>
          <strong style={{ fontSize: 13, marginRight: 6 }}>{name}</strong>
          <button type="button" data-testid="drive-viewer-prev" onClick={() => onStep(-1)} style={btn(false)}>← {t('drive.viewerPrev')}</button>
          <button type="button" data-testid="drive-viewer-next" onClick={() => onStep(1)} style={btn(false)}>{t('drive.viewerNext')} →</button>
          <button type="button" data-testid="drive-viewer-text-btn" onClick={() => setMode('text')} style={btn(mode === 'text')}>1 · {t('drive.viewerText')}</button>
          <button type="button" data-testid="drive-viewer-hex" onClick={() => setMode('hex')} style={btn(mode === 'hex')}>3 · {t('drive.viewerHex')}</button>
          <button type="button" data-testid="drive-viewer-unicode-btn" onClick={() => setMode('unicode')} style={btn(mode === 'unicode')}>6 · Unicode</button>
          {imageUrl && (
            <button type="button" onClick={() => setMode('image')} style={btn(mode === 'image')}>{t('drive.viewerImage')}</button>
          )}
          {isPdf && (
            <button type="button" data-testid="drive-viewer-pdf-btn" onClick={() => setMode('pdf')} style={btn(mode === 'pdf')}>PDF</button>
          )}
          {(mode === 'text' || mode === 'unicode') && (
            <>
              <select
                data-testid="drive-viewer-encoding"
                aria-label={t('drive.encoding')}
                value={effectiveEncoding}
                onChange={(e) => {
                  const next = e.target.value as TextEncoding;
                  setEncoding(next);
                  if (mode === 'unicode' && next !== 'utf-16le') setMode('text');
                }}
                style={selStyle}
              >
                {TEXT_ENCODINGS.map((enc) => (
                  <option key={enc.id} value={enc.id}>{enc.label}</option>
                ))}
              </select>
              <label style={{ fontSize: 11, display: 'flex', alignItems: 'center', gap: 4 }}>
                <input type="checkbox" data-testid="drive-viewer-wrap" checked={wordWrap} onChange={(e) => setWordWrap(e.target.checked)} />
                {t('drive.wordWrap')}
              </label>
            </>
          )}
          {mode !== 'image' && mode !== 'pdf' && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 4, marginLeft: 'auto' }}>
              <input
                ref={searchInputRef}
                data-testid="drive-viewer-search"
                value={searchQuery}
                onChange={(e) => { setSearchQuery(e.target.value); setMatchIndex(0); }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && matches.length) {
                    e.preventDefault();
                    setMatchIndex((prev) => (prev + 1) % matches.length);
                  }
                }}
                placeholder={`${t('drive.search')} (F7)`}
                style={{ ...selStyle, width: 150 }}
              />
              {searchQuery.trim() && (
                <span data-testid="drive-viewer-match-count" style={{ fontSize: 11, color: 'var(--folio-ink-muted)' }}>
                  {matches.length ? `${(matchIndex % matches.length) + 1}/${matches.length}` : '0/0'}
                </span>
              )}
              <button
                type="button"
                disabled={!matches.length}
                onClick={() => setMatchIndex((prev) => (prev + 1) % matches.length)}
                style={btn(false)}
              >
                {t('drive.viewerNext')}
              </button>
            </div>
          )}
          <button type="button" onClick={onClose} style={btn(false)}>{t('drive.close')}</button>
        </div>

        <div style={{ flex: 1, minHeight: 0, overflow: 'auto' }}>
          {mode === 'image' && imageUrl ? (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%' }}>
              <img src={imageUrl} alt={name} style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }} />
            </div>
          ) : mode === 'pdf' ? (
            <Suspense fallback={<div style={{ padding: 12, fontSize: 12 }}>{t('drive.loading')}</div>}>
              <PdfViewer pdfData={bytes} />
            </Suspense>
          ) : mode === 'hex' ? (
            <pre data-testid="drive-viewer-hex-content" style={{ margin: 0, fontSize: 12, fontFamily: 'monospace', whiteSpace: 'pre' }}>
              {hexDump}
            </pre>
          ) : (
            <pre
              data-testid="drive-viewer-text-content"
              style={{
                margin: 0,
                fontSize: 12,
                fontFamily: 'monospace',
                whiteSpace: wordWrap ? 'pre-wrap' : 'pre',
                wordBreak: wordWrap ? 'break-word' : 'normal',
              }}
            >
              {activeOffset >= 0 && searchQuery.trim() ? (
                <>
                  {activeContent.slice(0, activeOffset)}
                  <mark style={{ background: '#fde047', color: '#111' }}>
                    {activeContent.slice(activeOffset, activeOffset + searchQuery.trim().length)}
                  </mark>
                  {activeContent.slice(activeOffset + searchQuery.trim().length)}
                </>
              ) : (
                activeContent
              )}
            </pre>
          )}
        </div>
      </div>
    </div>
  );
};

function btn(active: boolean): React.CSSProperties {
  return {
    padding: '3px 8px',
    borderRadius: 4,
    border: '1px solid var(--folio-border)',
    background: active ? 'var(--folio-accent)' : 'var(--folio-bg)',
    color: active ? 'var(--folio-accent-contrast, white)' : 'var(--folio-ink)',
    fontSize: 11,
    cursor: 'pointer',
  };
}

const selStyle: React.CSSProperties = {
  padding: '3px 6px',
  borderRadius: 4,
  border: '1px solid var(--folio-border)',
  background: 'var(--folio-bg)',
  color: 'var(--folio-ink)',
  fontSize: 11,
};
