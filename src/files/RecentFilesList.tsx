import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FolderSearch, Pin, PinOff, X } from 'lucide-react';
import type { RecentItem } from '../types';
import { getPlatformAdapter, isDesktopPlatform } from '../platform';
import {
  detectMissingRecentFiles,
  getRecentFiles,
  onRecentFilesChanged,
  removeRecentFile,
  togglePinRecentFile,
  type RecentEntry,
} from './recent';

interface Props {
  onOpen: (item: RecentItem) => void;
  onReveal?: (item: RecentItem) => void;
  query?: string;
  compact?: boolean;
  testId?: string;
}

export function useRecentFiles(): RecentEntry[] {
  const [items, setItems] = useState<RecentEntry[]>([]);
  const reload = useCallback(async () => {
    const list = await getRecentFiles();
    const adapter = getPlatformAdapter();
    const checked = await detectMissingRecentFiles(list, {
      isDesktop: isDesktopPlatform(),
      allowPath: (p) => adapter.allowPath(p),
      pathStatus: (p) => adapter.pathStatus(p),
    });
    setItems(checked);
  }, []);
  useEffect(() => {
    void reload();
    return onRecentFilesChanged(() => void reload());
  }, [reload]);
  return items;
}

const iconBtn: React.CSSProperties = { padding: 4, background: 'transparent', border: 'none', cursor: 'pointer', display: 'flex', alignItems: 'center', color: 'var(--folio-ink-faint)' };

export const RecentFilesList: React.FC<Props> = ({ onOpen, onReveal, query = '', compact = false, testId = 'recent-list' }) => {
  const { t } = useTranslation();
  const items = useRecentFiles();
  const q = query.trim().toLowerCase();
  const visible = q ? items.filter((item) => item.name.toLowerCase().includes(q) || (item.path || '').toLowerCase().includes(q)) : items;

  if (!visible.length) {
    return <div style={{ fontSize: 12, color: 'var(--folio-ink-muted)', padding: 8 }}>{t('start.emptyRecent')}</div>;
  }

  return (
    <div data-testid={testId} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      {visible.map((item) => (
        <div
          key={item.id}
          data-testid={`recent-item-${item.id}`}
          data-missing={item.missing ? 'true' : undefined}
          onClick={() => onOpen(item)}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            padding: compact ? '6px 8px' : '10px 14px',
            backgroundColor: 'var(--folio-panel)',
            borderRadius: 6,
            border: '1px solid var(--folio-border)',
            cursor: 'pointer',
            opacity: item.missing ? 0.7 : 1,
          }}
        >
          <span style={{ fontSize: 10, fontWeight: 700, textTransform: 'uppercase', color: 'var(--folio-teal)', width: 38 }}>{item.format}</span>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--folio-ink)', textDecoration: item.missing ? 'line-through' : undefined }}>
              {item.name}
              {item.missing && (
                <span data-testid="recent-missing" style={{ marginLeft: 8, fontSize: 10, fontWeight: 600, color: 'var(--folio-danger, #dc2626)', textDecoration: 'none' }}>
                  {t('recent.missing')}
                </span>
              )}
            </div>
            {item.path && <div style={{ fontSize: 11, color: 'var(--folio-ink-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.path}</div>}
          </div>
          <span style={{ fontSize: 11, color: 'var(--folio-ink-muted)' }}>{new Date(item.lastOpened).toLocaleString()}</span>
          {onReveal && item.path && !item.missing && (
            <button
              type="button"
              title={t('recent.showInDrive')}
              aria-label={t('recent.showInDrive')}
              style={iconBtn}
              onClick={(e) => {
                e.stopPropagation();
                onReveal(item);
              }}
            >
              <FolderSearch size={14} />
            </button>
          )}
          <button
            type="button"
            title={item.pinned ? t('start.unpinFile') : t('start.pinFile')}
            aria-label={item.pinned ? t('start.unpinFile') : t('start.pinFile')}
            style={{ ...iconBtn, color: item.pinned ? 'var(--folio-teal)' : 'var(--folio-ink-faint)' }}
            onClick={(e) => {
              e.stopPropagation();
              void togglePinRecentFile(item.id);
            }}
          >
            {item.pinned ? <PinOff size={14} /> : <Pin size={14} />}
          </button>
          <button
            type="button"
            data-testid={`recent-remove-${item.id}`}
            title={t('recent.remove')}
            aria-label={t('recent.remove')}
            style={iconBtn}
            onClick={(e) => {
              e.stopPropagation();
              void removeRecentFile(item.id);
            }}
          >
            <X size={14} />
          </button>
        </div>
      ))}
    </div>
  );
};
