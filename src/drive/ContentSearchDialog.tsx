import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { PlatformAdapter } from '../platform/types';
import { startContentSearch, type ContentSearchJob } from './contentSearchClient';
import { SEARCHABLE_EXTENSIONS, type ContentSearchHit, type ContentSearchProgress, type ContentSearchSummary } from './contentSearchCore';

interface Props {
  controller: PlatformAdapter;
  rootPath: string;
  onOpen: (path: string) => void;
  onReveal: (path: string) => void;
  onClose: () => void;
}

const btn: React.CSSProperties = {
  padding: '4px 10px',
  borderRadius: 4,
  border: '1px solid var(--folio-border)',
  background: 'var(--folio-bg)',
  color: 'var(--folio-ink)',
  fontSize: 12,
  cursor: 'pointer',
};

function Highlighted({ hit }: { hit: ContentSearchHit }) {
  const { snippet, offset, length } = hit;
  if (offset < 0 || offset > snippet.length) return <>{snippet}</>;
  return (
    <>
      {snippet.slice(0, offset)}
      <mark style={{ background: '#fde68a', color: '#1e293b' }}>{snippet.slice(offset, offset + length)}</mark>
      {snippet.slice(offset + length)}
    </>
  );
}

export const ContentSearchDialog: React.FC<Props> = ({ controller, rootPath, onOpen, onReveal, onClose }) => {
  const { t } = useTranslation();
  const [folder, setFolder] = useState(rootPath);
  const [query, setQuery] = useState('');
  const [subfolders, setSubfolders] = useState(true);
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [types, setTypes] = useState<Record<string, boolean>>({ office: true, pdf: true, text: true });
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<ContentSearchProgress | null>(null);
  const [hits, setHits] = useState<ContentSearchHit[]>([]);
  const [summary, setSummary] = useState<ContentSearchSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const jobRef = useRef<ContentSearchJob | null>(null);

  useEffect(() => () => jobRef.current?.cancel(), []);

  const extensions = () => {
    const out: string[] = [];
    if (types.office) out.push(...SEARCHABLE_EXTENSIONS.filter((e) => !['pdf', 'txt', 'md', 'csv', 'tsv', 'rtf', 'html'].includes(e)));
    if (types.pdf) out.push('pdf');
    if (types.text) out.push('txt', 'md', 'csv', 'tsv', 'rtf', 'html');
    return out;
  };

  const start = () => {
    if (!folder || !query.trim() || running) return;
    const exts = extensions();
    if (!exts.length) return;
    setRunning(true);
    setHits([]);
    setSummary(null);
    setError(null);
    setProgress({ scanned: 0, total: 0, current: '', hits: 0 });
    const job = startContentSearch(
      controller,
      folder,
      query,
      { includeSubfolders: subfolders, caseSensitive, extensions: exts },
      setProgress,
      (hit) => setHits((prev) => [...prev, hit]),
    );
    jobRef.current = job;
    job.promise
      .then((result) => {
        setSummary(result);
        setHits(result.hits);
      })
      .catch((err) => setError(err instanceof Error ? err.message : String(err)))
      .finally(() => {
        setRunning(false);
        jobRef.current = null;
      });
  };

  const chooseFolder = async () => {
    try {
      const picked = await controller.drivePickFolder();
      if (picked) setFolder(picked);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const percent = progress && progress.total ? Math.round((progress.scanned / progress.total) * 100) : 0;

  return (
    <div
      data-testid="drive-content-search"
      role="dialog"
      aria-label={t('drive.contentSearchTitle')}
      style={{ position: 'fixed', inset: 0, background: 'rgba(15, 23, 42, 0.35)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 95 }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          jobRef.current?.cancel();
          onClose();
        }
      }}
    >
      <div style={{ width: 760, maxWidth: '95vw', maxHeight: '90vh', display: 'flex', flexDirection: 'column', gap: 8, background: 'var(--folio-panel, var(--folio-bg))', border: '1px solid var(--folio-border)', borderRadius: 8, padding: 16, color: 'var(--folio-ink)' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <strong style={{ fontSize: 14 }}>{t('drive.contentSearchTitle')}</strong>
          <button type="button" style={btn} onClick={() => { jobRef.current?.cancel(); onClose(); }}>{t('drive.close')}</button>
        </div>
        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <label style={{ fontSize: 12, width: 90 }}>{t('drive.contentSearchFolder')}</label>
          <input data-testid="content-search-folder" value={folder} onChange={(e) => setFolder(e.target.value)} style={{ flex: 1, padding: '4px 6px', fontSize: 12 }} />
          <button type="button" style={btn} onClick={() => void chooseFolder()}>{t('drive.contentSearchChoose')}</button>
        </div>
        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <label style={{ fontSize: 12, width: 90 }}>{t('drive.contentSearchQuery')}</label>
          <input
            data-testid="content-search-query"
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') start();
            }}
            style={{ flex: 1, padding: '4px 6px', fontSize: 12 }}
          />
          {!running ? (
            <button type="button" data-testid="content-search-start" style={{ ...btn, background: 'var(--folio-accent)', color: 'var(--folio-accent-contrast, white)' }} onClick={start} disabled={!query.trim()}>
              {t('drive.contentSearchStart')}
            </button>
          ) : (
            <button type="button" data-testid="content-search-cancel" style={btn} onClick={() => jobRef.current?.cancel()}>
              {t('drive.contentSearchCancel')}
            </button>
          )}
        </div>
        <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', fontSize: 12 }}>
          <label><input type="checkbox" checked={subfolders} onChange={(e) => setSubfolders(e.target.checked)} /> {t('drive.contentSearchSubfolders')}</label>
          <label><input type="checkbox" checked={caseSensitive} onChange={(e) => setCaseSensitive(e.target.checked)} /> {t('drive.contentSearchCase')}</label>
          <label><input type="checkbox" checked={types.office} onChange={(e) => setTypes({ ...types, office: e.target.checked })} /> DOCX, XLSX, PPTX, ODT</label>
          <label><input type="checkbox" checked={types.pdf} onChange={(e) => setTypes({ ...types, pdf: e.target.checked })} /> PDF</label>
          <label><input type="checkbox" checked={types.text} onChange={(e) => setTypes({ ...types, text: e.target.checked })} /> TXT, MD, CSV</label>
        </div>
        {(running || progress) && (
          <div data-testid="content-search-progress" style={{ fontSize: 12, color: 'var(--folio-ink-muted)' }}>
            <div style={{ height: 6, background: 'var(--folio-bg-alt, #e2e8f0)', borderRadius: 3, overflow: 'hidden', marginBottom: 4 }}>
              <div style={{ width: `${running ? percent : 100}%`, height: '100%', background: 'var(--folio-teal)' }} />
            </div>
            {running
              ? t('drive.contentSearchProgress', { scanned: progress?.scanned ?? 0, total: progress?.total ?? 0, hits: hits.length })
              : summary
                ? `${summary.cancelled ? `${t('drive.contentSearchCancelled')} · ` : ''}${t('drive.contentSearchDone', { scanned: summary.scanned, hits: summary.hits.length, skipped: summary.skipped })}${summary.truncated ? ` · ${t('drive.contentSearchTruncated')}` : ''}`
                : ''}
            {running && progress?.current && <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{progress.current}</div>}
          </div>
        )}
        {error && <div style={{ fontSize: 12, color: 'var(--folio-danger, #dc2626)' }}>{error}</div>}
        <div data-testid="content-search-results" style={{ flex: 1, minHeight: 200, overflow: 'auto', border: '1px solid var(--folio-border)', borderRadius: 4 }}>
          {hits.length === 0 && !running && summary && <div style={{ padding: 12, fontSize: 12, color: 'var(--folio-ink-muted)' }}>{t('drive.contentSearchNoHits')}</div>}
          {hits.map((hit) => (
            <div key={hit.path} data-testid="content-search-hit" style={{ display: 'flex', gap: 8, alignItems: 'flex-start', padding: '6px 8px', borderBottom: '1px solid var(--folio-border)' }}>
              <div style={{ flex: 1, minWidth: 0, cursor: 'pointer' }} onDoubleClick={() => onOpen(hit.path)}>
                <div style={{ fontSize: 12, fontWeight: 600 }}>{hit.name} <span style={{ fontWeight: 400, color: 'var(--folio-ink-muted)' }}>· {t('drive.contentSearchMatches', { count: hit.matches })}</span></div>
                <div style={{ fontSize: 11, color: 'var(--folio-ink-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{hit.path}</div>
                <div style={{ fontSize: 12, marginTop: 2 }}><Highlighted hit={hit} /></div>
              </div>
              <button type="button" style={btn} onClick={() => onOpen(hit.path)}>{t('drive.openInFolio')}</button>
              <button type="button" style={btn} onClick={() => onReveal(hit.path)}>{t('drive.contentSearchShow')}</button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
