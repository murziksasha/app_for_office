import React, { useEffect, useState } from 'react';
import { useLatest } from './useLatest';
import type { DriveEntry, PlatformAdapter } from '../platform/types';
import { t } from '../i18n';
import {
  DRIVE_PREVIEW_LIMIT,
  formatBytes,
  formatHexDump,
  isImageName,
  isTextName,
  joinPath,
} from './model';

interface QuickViewPanelProps {
  controller: PlatformAdapter;
  path: string;
  entry: DriveEntry | null;
  zipPath: string | null;
  zipPrefix: string;
  onClose: () => void;
}

export const QuickViewPanel: React.FC<QuickViewPanelProps> = ({
  controller,
  path,
  entry,
  zipPath,
  zipPrefix,
  onClose,
}) => {
  const [state, setState] = useState<{
    loading: boolean;
    text?: string;
    hex?: string;
    imageUrl?: string;
    error?: string;
  }>({ loading: false });
  const latestEntry = useLatest(entry);

  useEffect(() => {
    const entry = latestEntry.current;
    let active = true;
    let createdUrl: string | undefined;

    if (!entry || entry.name === '..' || entry.directory) {
      setState({ loading: false });
      return undefined;
    }

    setState({ loading: true });
    const load = async () => {
      try {
        let bytes: Uint8Array;
        if (zipPath) {
          const full = zipPrefix ? `${zipPrefix.replace(/^\/+|\/+$/g, '')}/${entry.name}` : entry.name;
          bytes = await controller.driveArchiveRead(zipPath, full, Math.min(DRIVE_PREVIEW_LIMIT, 65536));
        } else {
          bytes = await controller.driveRead(joinPath(path, entry.name), Math.min(DRIVE_PREVIEW_LIMIT, 65536));
        }
        if (!active) return;
        if (isImageName(entry.name)) {
          const copy = new Uint8Array(bytes.byteLength);
          copy.set(bytes);
          createdUrl = URL.createObjectURL(new Blob([copy]));
          setState({ loading: false, imageUrl: createdUrl });
        } else if (isTextName(entry.name)) {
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

  return (
    <section
      data-testid="drive-quick-view"
      style={{
        display: 'flex',
        flexDirection: 'column',
        minWidth: 0,
        minHeight: 0,
        background: 'var(--folio-bg)',
        padding: 10,
        gap: 8,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', borderBottom: '1px solid var(--folio-border)', paddingBottom: 6 }}>
        <strong style={{ fontSize: 12, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {t('drive.quickView')}{entry ? ` — ${entry.name}` : ''}
        </strong>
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
      ) : state.text !== undefined ? (
        <pre style={{ flex: 1, minHeight: 0, overflow: 'auto', margin: 0, fontSize: 11, fontFamily: 'monospace', whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
          {state.text}
        </pre>
      ) : state.hex !== undefined ? (
        <pre style={{ flex: 1, minHeight: 0, overflow: 'auto', margin: 0, fontSize: 11, fontFamily: 'monospace' }}>
          {state.hex}
        </pre>
      ) : null}
    </section>
  );
};
