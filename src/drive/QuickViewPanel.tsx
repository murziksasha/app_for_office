import React, { useEffect, useState } from 'react';
import { useLatest } from './useLatest';
import type { DriveEntry, PlatformAdapter } from '../platform/types';
import { t } from '../i18n';
import {
  DRIVE_PREVIEW_LIMIT,
  canOpenInFolio,
  formatBytes,
  formatHexDump,
  isImageName,
  isTextName,
  joinPath,
} from './model';
import { extractDocumentText, extractKindOf, type ExtractedDocument } from './textExtract';

interface QuickViewPanelProps {
  controller: PlatformAdapter;
  path: string;
  entry: DriveEntry | null;
  zipPath: string | null;
  zipPrefix: string;
  onClose: () => void;
  onOpenInFolio?: () => void;
}

const OFFICE_PREVIEW_LIMIT = 32 * 1024 * 1024;
const TEXT_PREVIEW_CHARS = 200_000;

interface PreviewState {
  loading: boolean;
  text?: string;
  hex?: string;
  imageUrl?: string;
  pdfUrl?: string;
  doc?: ExtractedDocument;
  error?: string;
}

export const QuickViewPanel: React.FC<QuickViewPanelProps> = ({
  controller,
  path,
  entry,
  zipPath,
  zipPrefix,
  onClose,
  onOpenInFolio,
}) => {
  const [state, setState] = useState<PreviewState>({ loading: false });
  const [sheetIndex, setSheetIndex] = useState(0);
  const latestEntry = useLatest(entry);

  useEffect(() => {
    const entry = latestEntry.current;
    let active = true;
    let createdUrl: string | undefined;
    setSheetIndex(0);

    if (!entry || entry.name === '..' || entry.directory) {
      setState({ loading: false });
      return undefined;
    }

    setState({ loading: true });
    const kind = extractKindOf(entry.name);
    const rich = kind === 'docx' || kind === 'xlsx' || kind === 'pptx' || kind === 'pdf' || kind === 'odt';
    const load = async () => {
      try {
        const image = isImageName(entry.name);
        const limit = rich || image ? Math.max(DRIVE_PREVIEW_LIMIT, OFFICE_PREVIEW_LIMIT) : Math.min(DRIVE_PREVIEW_LIMIT, 65536);
        let bytes: Uint8Array;
        if (zipPath) {
          const full = zipPrefix ? `${zipPrefix.replace(/^\/+|\/+$/g, '')}/${entry.name}` : entry.name;
          bytes = await controller.driveArchiveRead(zipPath, full, limit);
        } else {
          bytes = await controller.driveRead(joinPath(path, entry.name), limit);
        }
        if (!active) return;
        if (image) {
          const copy = new Uint8Array(bytes.byteLength);
          copy.set(bytes);
          createdUrl = URL.createObjectURL(new Blob([copy]));
          setState({ loading: false, imageUrl: createdUrl });
        } else if (rich) {
          const doc = await extractDocumentText(entry.name, bytes);
          if (!active) return;
          if (kind === 'pdf') {
            const copy = new Uint8Array(bytes.byteLength);
            copy.set(bytes);
            createdUrl = URL.createObjectURL(new Blob([copy], { type: 'application/pdf' }));
            setState({ loading: false, pdfUrl: createdUrl, doc });
          } else {
            setState({ loading: false, doc });
          }
        } else if (isTextName(entry.name) || kind === 'text') {
          setState({ loading: false, text: new TextDecoder().decode(bytes) });
        } else {
          setState({ loading: false, hex: formatHexDump(bytes, 4096) });
        }
      } catch (err) {
        if (!active) return;
        setState({ loading: false, error: err instanceof Error ? err.message : String(err) });
      }
    };
    void load();

    return () => {
      active = false;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [controller, path, entry?.name, entry?.directory, zipPath, zipPrefix, latestEntry]);

  const canOpen = Boolean(onOpenInFolio && entry && !entry.directory && entry.name !== '..' && canOpenInFolio(entry.name));
  const preStyle: React.CSSProperties = { flex: 1, minHeight: 0, overflow: 'auto', margin: 0, fontSize: 11, fontFamily: 'monospace', whiteSpace: 'pre-wrap', wordBreak: 'break-word' };

  const renderDoc = (doc: ExtractedDocument) => {
    if (doc.kind === 'pptx' && doc.slides) {
      return (
        <div data-testid="quick-view-slides" style={{ flex: 1, minHeight: 0, overflow: 'auto', display: 'flex', flexDirection: 'column', gap: 8 }}>
          {doc.slides.map((text, i) => (
            <div key={i} style={{ border: '1px solid var(--folio-border)', borderRadius: 4, padding: 8, background: 'var(--folio-bg)' }}>
              <div style={{ fontSize: 10, color: 'var(--folio-ink-muted)', marginBottom: 4 }}>{t('drive.previewSlide', { number: i + 1 })}</div>
              <div style={{ fontSize: 12, whiteSpace: 'pre-wrap' }}>{text || '—'}</div>
            </div>
          ))}
        </div>
      );
    }
    if (doc.kind === 'xlsx' && doc.sheets) {
      const sheet = doc.sheets[Math.min(sheetIndex, doc.sheets.length - 1)];
      return (
        <div data-testid="quick-view-sheet" style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
            {doc.sheets.map((s, i) => (
              <button
                key={i}
                type="button"
                onClick={() => setSheetIndex(i)}
                style={{ fontSize: 11, padding: '2px 6px', borderRadius: 3, border: '1px solid var(--folio-border)', background: i === sheetIndex ? 'var(--folio-teal-light)' : 'var(--folio-bg)', color: 'var(--folio-ink)', cursor: 'pointer' }}
              >
                {s.name}
              </button>
            ))}
          </div>
          <div style={{ flex: 1, minHeight: 0, overflow: 'auto' }}>
            <table style={{ borderCollapse: 'collapse', fontSize: 11 }}>
              <tbody>
                {(sheet?.rows || []).map((row, r) => (
                  <tr key={r}>
                    <td style={{ padding: '1px 4px', color: 'var(--folio-ink-muted)', border: '1px solid var(--folio-border)' }}>{r + 1}</td>
                    {row.map((c, i) => (
                      <td key={i} style={{ padding: '1px 6px', border: '1px solid var(--folio-border)', whiteSpace: 'nowrap', maxWidth: 200, overflow: 'hidden', textOverflow: 'ellipsis' }}>{c}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      );
    }
    const text = doc.text.length > TEXT_PREVIEW_CHARS ? `${doc.text.slice(0, TEXT_PREVIEW_CHARS)}…` : doc.text;
    return (
      <pre data-testid="quick-view-doc" style={{ ...preStyle, fontFamily: 'inherit', fontSize: 12 }}>
        {text || t('drive.previewNoText')}
      </pre>
    );
  };

  return (
    <section
      data-testid="drive-quick-view"
      style={{
        display: 'flex',
        flexDirection: 'column',
        minHeight: 0,
        border: '1px solid var(--folio-border)',
        background: 'var(--folio-panel, var(--folio-bg))',
        padding: 8,
        gap: 8,
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
        <strong style={{ fontSize: 12, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {t('drive.quickView')}{entry && entry.name !== '..' ? `: ${entry.name}` : ''}
        </strong>
        <span style={{ display: 'flex', gap: 6 }}>
          {canOpen && (
            <button
              type="button"
              data-testid="quick-view-open-in-folio"
              onClick={onOpenInFolio}
              style={{ padding: '2px 8px', borderRadius: 4, border: '1px solid var(--folio-teal)', background: 'var(--folio-teal)', color: 'var(--folio-accent-contrast, white)', fontSize: 11, cursor: 'pointer' }}
            >
              {t('drive.openInFolio')}
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            style={{
              padding: '2px 8px',
              borderRadius: 4,
              border: '1px solid var(--folio-border)',
              background: 'var(--folio-bg)',
              color: 'var(--folio-ink)',
              fontSize: 11,
              cursor: 'pointer',
            }}
          >
            {t('drive.close')}
          </button>
        </span>
      </div>
      {!entry || entry.name === '..' ? (
        <div style={{ fontSize: 12, color: 'var(--folio-ink-muted)' }}>{t('drive.quickViewEmpty')}</div>
      ) : entry.directory ? (
        <div style={{ fontSize: 12, display: 'flex', flexDirection: 'column', gap: 4 }}>
          <div><strong>{entry.name}</strong></div>
          <div style={{ color: 'var(--folio-ink-muted)' }}>{t('drive.folderType')}</div>
          {entry.size != null && <div>{t('drive.size')}: {formatBytes(entry.size)}</div>}
          {entry.modifiedMs != null && <div>{t('drive.date')}: {new Date(entry.modifiedMs).toLocaleString()}</div>}
        </div>
      ) : state.loading ? (
        <div style={{ fontSize: 12, color: 'var(--folio-ink-muted)' }}>{t('drive.loading')}</div>
      ) : state.error ? (
        <div style={{ fontSize: 12, color: 'var(--folio-danger, #dc2626)' }}>{state.error}</div>
      ) : state.imageUrl ? (
        <div style={{ flex: 1, minHeight: 0, overflow: 'auto', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <img src={state.imageUrl} alt={entry.name} style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }} />
        </div>
      ) : state.pdfUrl ? (
        <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
          <iframe data-testid="quick-view-pdf" title={entry.name} src={state.pdfUrl} style={{ flex: 1, minHeight: 160, border: '1px solid var(--folio-border)' }} />
          {state.doc?.text && <pre style={{ ...preStyle, flex: '0 1 40%', fontFamily: 'inherit' }}>{state.doc.text.slice(0, 20000)}</pre>}
        </div>
      ) : state.doc ? (
        renderDoc(state.doc)
      ) : state.text !== undefined ? (
        <pre style={preStyle}>{state.text}</pre>
      ) : state.hex !== undefined ? (
        <pre style={preStyle}>{state.hex}</pre>
      ) : null}
    </section>
  );
};
