import React, { useEffect, useState } from 'react';
import { useLatest } from './useLatest';
import { t } from '../i18n';
import type { RecycleBinItem } from '../platform/types';
function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatDate(ms: number): string {
  if (!ms) return '—';
  try {
    return new Date(ms).toLocaleString();
  } catch {
    return '—';
  }
}

export interface RecycleBinDialogProps {
  onList: () => Promise<RecycleBinItem[]>;
  onRestore: (ids: string[]) => Promise<number>;
  onEmpty: () => Promise<void>;
  onOpenExplorer?: () => Promise<void>;
  onClose: () => void;
}

export const RecycleBinDialog: React.FC<RecycleBinDialogProps> = ({
  onList,
  onRestore,
  onEmpty,
  onOpenExplorer,
  onClose,
}) => {
  const [items, setItems] = useState<RecycleBinItem[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await onList();
      setItems(list);
      setSelected(new Set());
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  const latestLoad = useLatest(load);

  useEffect(() => {
    void latestLoad.current();
  }, [latestLoad]);

  const toggle = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleRestore = async () => {
    if (selected.size === 0) return;
    setBusy(true);
    setError(null);
    try {
      const count = await onRestore(Array.from(selected));
      setNotice(t('drive.recycleRestored', { count }));
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleEmpty = async () => {
    if (items.length === 0) return;
    setBusy(true);
    setError(null);
    try {
      await onEmpty();
      setNotice(t('drive.recycleEmptied'));
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t('drive.recycleBinTitle')}
      data-testid="drive-recycle-dialog"
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(15, 23, 42, 0.45)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 110,
      }}
    >
      <div
        style={{
          width: 'min(760px, 94vw)',
          maxHeight: '82vh',
          background: 'var(--folio-panel)',
          color: 'var(--folio-ink)',
          border: '1px solid var(--folio-border)',
          borderRadius: 10,
          padding: 16,
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
          boxShadow: '0 14px 40px rgba(0,0,0,0.28)',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
          <strong style={{ fontSize: 15 }}>{t('drive.recycleBinTitle')}</strong>
          <div style={{ display: 'flex', gap: 6 }}>
            <button type="button" onClick={() => void load()} disabled={loading || busy}>
              {t('drive.refresh')}
            </button>
            {onOpenExplorer && (
              <button type="button" onClick={() => void onOpenExplorer()} disabled={busy}>
                {t('drive.recycleOpenExplorer')}
              </button>
            )}
            <button type="button" onClick={onClose}>
              {t('common.close')}
            </button>
          </div>
        </div>

        {error && <div style={{ color: '#dc2626', fontSize: 12 }}>{error}</div>}
        {notice && <div style={{ color: '#15803d', fontSize: 12 }}>{notice}</div>}

        <div
          style={{
            flex: 1,
            minHeight: 220,
            maxHeight: '50vh',
            overflow: 'auto',
            border: '1px solid var(--folio-border)',
            borderRadius: 6,
          }}
        >
          {loading ? (
            <div style={{ padding: 16, fontSize: 13 }}>{t('drive.loading')}</div>
          ) : items.length === 0 ? (
            <div style={{ padding: 16, fontSize: 13, color: 'var(--folio-muted)' }}>
              {t('drive.recycleEmptyState')}
            </div>
          ) : (
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
              <thead>
                <tr style={{ textAlign: 'left', borderBottom: '1px solid var(--folio-border)' }}>
                  <th style={{ padding: '6px 8px', width: 28 }} />
                  <th style={{ padding: '6px 8px' }}>{t('drive.name')}</th>
                  <th style={{ padding: '6px 8px' }}>{t('drive.recycleOriginalPath')}</th>
                  <th style={{ padding: '6px 8px', textAlign: 'right' }}>{t('drive.size')}</th>
                  <th style={{ padding: '6px 8px' }}>{t('drive.date')}</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => {
                  const checked = selected.has(item.id);
                  return (
                    <tr
                      key={item.id}
                      onClick={() => toggle(item.id)}
                      style={{
                        cursor: 'pointer',
                        borderBottom: '1px solid var(--folio-border)',
                        background: checked ? 'rgba(37, 99, 235, 0.12)' : 'transparent',
                      }}
                    >
                      <td style={{ padding: '5px 8px' }}>
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggle(item.id)}
                          onClick={(e) => e.stopPropagation()}
                        />
                      </td>
                      <td style={{ padding: '5px 8px', fontWeight: 500 }}>
                        {item.directory ? '📁 ' : '📄 '}
                        {item.name}
                      </td>
                      <td style={{ padding: '5px 8px', color: 'var(--folio-muted)', wordBreak: 'break-all' }}>
                        {item.originalPath}
                      </td>
                      <td style={{ padding: '5px 8px', textAlign: 'right', whiteSpace: 'nowrap' }}>
                        {item.directory ? '<DIR>' : formatSize(item.size)}
                      </td>
                      <td style={{ padding: '5px 8px', whiteSpace: 'nowrap' }}>
                        {formatDate(item.deletedMs)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
          <span style={{ fontSize: 12, color: 'var(--folio-muted)' }}>
            {items.length} · {selected.size}
          </span>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              type="button"
              data-testid="drive-recycle-restore"
              onClick={() => void handleRestore()}
              disabled={busy || selected.size === 0}
            >
              {t('drive.recycleRestore')}
            </button>
            <button
              type="button"
              data-testid="drive-recycle-empty"
              onClick={() => void handleEmpty()}
              disabled={busy || items.length === 0}
            >
              {t('drive.recycleEmptyBtn')}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
