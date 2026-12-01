import React, { useEffect, useRef, useState } from 'react';
import type { DocumentKind, EditorState } from '../types';
import { t } from '../i18n/instance';
import { searchPdfPages } from '../pdf/searchPdf';
import {
  TAB_SEARCH_TOTAL,
  searchTabs,
  type TabSearchHit,
} from './tabSearch';

interface TabSearchDialogProps {
  open: boolean;
  tabs: EditorState[];
  onClose: () => void;
  onSelect: (hit: TabSearchHit, query: string, matchCase: boolean) => void;
}

function kindKey(kind: DocumentKind): string {
  if (kind === 'document') return 'ribbon.document';
  if (kind === 'spreadsheet') return 'ribbon.spreadsheet';
  if (kind === 'presentation') return 'ribbon.presentation';
  if (kind === 'image') return 'ribbon.picture';
  return 'tabSearch.pdf';
}

export const TabSearchDialog: React.FC<TabSearchDialogProps> = ({ open, tabs, onClose, onSelect }) => {
  const [query, setQuery] = useState('');
  const [matchCase, setMatchCase] = useState(false);
  const [hits, setHits] = useState<TabSearchHit[]>([]);
  const [truncated, setTruncated] = useState(false);
  const [searching, setSearching] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  useEffect(() => {
    if (!open) return;
    const sync = searchTabs(tabs, query, { matchCase });
    setHits(sync.hits);
    setTruncated(sync.truncated);
    const trimmed = query.trim();
    const pdfs = tabs.filter((tab) => tab.kind === 'pdf' && tab.id && tab.pdfData && tab.pdfData.length > 0);
    if (!trimmed || pdfs.length === 0 || sync.hits.length >= TAB_SEARCH_TOTAL) {
      setSearching(false);
      return;
    }
    let cancelled = false;
    setSearching(true);
    void (async () => {
      const extra: TabSearchHit[] = [];
      let more = sync.truncated;
      for (const tab of pdfs) {
        if (cancelled) return;
        if (sync.hits.length + extra.length >= TAB_SEARCH_TOTAL) {
          more = true;
          break;
        }
        try {
          const pages = await searchPdfPages(tab.pdfData!, trimmed, matchCase);
          for (const page of pages) {
            if (sync.hits.length + extra.length >= TAB_SEARCH_TOTAL) {
              more = true;
              break;
            }
            extra.push({
              tabId: tab.id!,
              fileName: tab.fileName,
              kind: 'pdf',
              snippet: trimmed,
              pdfPage: page,
            });
          }
        } catch {
          // A protected or unreadable PDF stays out of the list.
        }
      }
      if (cancelled) return;
      setHits([...sync.hits, ...extra]);
      setTruncated(more);
      setSearching(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [open, tabs, query, matchCase]);

  if (!open) return null;

  const locationFor = (hit: TabSearchHit): string => {
    if (hit.kind === 'spreadsheet' && hit.sheetName && hit.cell) return `${hit.sheetName} · ${hit.cell}`;
    if (hit.kind === 'presentation' && hit.slideIndex != null) {
      const n = hit.slideIndex + 1;
      return hit.slideTarget === 'notes' ? t('tabSearch.notes', { n }) : t('tabSearch.slide', { n });
    }
    if (hit.kind === 'pdf' && hit.pdfPage) return t('tabSearch.page', { n: hit.pdfPage });
    return '';
  };

  return (
    <div
      role="dialog"
      aria-label={t('tabSearch.title')}
      data-testid="tab-search-dialog"
      style={{
        position: 'fixed',
        inset: 0,
        backgroundColor: 'rgba(0, 0, 0, 0.4)',
        display: 'flex',
        alignItems: 'flex-start',
        justifyContent: 'center',
        paddingTop: 72,
        zIndex: 1100,
      }}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        style={{
          width: 520,
          maxWidth: 'calc(100vw - 32px)',
          maxHeight: '70vh',
          overflow: 'auto',
          background: 'var(--folio-panel)',
          border: '1px solid var(--folio-border)',
          borderRadius: 8,
          boxShadow: 'var(--folio-shadow-popup)',
          padding: 16,
        }}
      >
        <h2 style={{ fontSize: 16, fontWeight: 600, margin: '0 0 8px', color: 'var(--folio-ink)' }}>{t('tabSearch.title')}</h2>
        <p style={{ margin: '0 0 12px', fontSize: 12, color: 'var(--folio-ink-muted)' }}>{t('tabSearch.hint')}</p>
        <input
          ref={inputRef}
          data-testid="tab-search-input"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t('tabSearch.placeholder')}
          style={{
            width: '100%',
            boxSizing: 'border-box',
            padding: '8px 10px',
            borderRadius: 4,
            border: '1px solid var(--folio-border)',
            background: 'var(--folio-bg)',
            color: 'var(--folio-ink)',
            fontSize: 14,
          }}
        />
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '10px 0', fontSize: 13, color: 'var(--folio-ink)' }}>
          <input
            type="checkbox"
            data-testid="tab-search-match-case"
            checked={matchCase}
            onChange={(event) => setMatchCase(event.target.checked)}
          />
          {t('tabSearch.matchCase')}
        </label>
        {searching && <p style={{ fontSize: 12, color: 'var(--folio-ink-muted)' }}>{t('tabSearch.searching')}</p>}
        {query.trim() && hits.length === 0 && !searching && (
          <p style={{ fontSize: 13, color: 'var(--folio-ink)' }}>{t('tabSearch.empty')}</p>
        )}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {hits.map((hit, index) => {
            const where = locationFor(hit);
            return (
              <button
                key={`${hit.tabId}-${hit.kind}-${hit.cell || ''}-${hit.slideIndex ?? ''}-${hit.pdfPage ?? ''}-${index}`}
                type="button"
                data-testid={`tab-search-hit-${index}`}
                onClick={() => onSelect(hit, query.trim(), matchCase)}
                style={{
                  textAlign: 'left',
                  padding: '8px 10px',
                  borderRadius: 4,
                  border: '1px solid var(--folio-border)',
                  background: 'var(--folio-bg)',
                  color: 'var(--folio-ink)',
                  cursor: 'pointer',
                }}
              >
                <span style={{ display: 'block', fontSize: 13, fontWeight: 600 }}>
                  {hit.fileName}
                  <span style={{ fontWeight: 400, color: 'var(--folio-ink-muted)' }}> · {t(kindKey(hit.kind))}</span>
                  {where ? <span style={{ fontWeight: 400 }}> · {where}</span> : null}
                </span>
                <span style={{ display: 'block', fontSize: 12, marginTop: 2 }}>{hit.snippet}</span>
              </button>
            );
          })}
        </div>
        {truncated && (
          <p style={{ fontSize: 12, color: 'var(--folio-ink-muted)', marginBottom: 0 }}>{t('tabSearch.truncated', { count: hits.length })}</p>
        )}
      </div>
    </div>
  );
};
