import React from 'react';
import { X, Plus, ExternalLink, Columns2 } from 'lucide-react';
import { EditorState } from '../types';
import { t } from '../i18n/instance';

interface TabStripProps {
  tabs: EditorState[];
  activeId?: string;
  splitId?: string | null;
  homeOpen?: boolean;
  onSelect: (id: string) => void;
  onClose: (id: string) => void;
  onDetachTab?: (id: string) => void;
  onToggleSplit?: (id: string) => void;
  onSelectHome?: () => void;
  onCloseHome?: () => void;
  onNewTab?: () => void;
}

export const TabStrip: React.FC<TabStripProps> = ({
  tabs,
  activeId,
  splitId,
  homeOpen,
  onSelect,
  onClose,
  onDetachTab,
  onToggleSplit,
  onSelectHome,
  onCloseHome,
  onNewTab,
}) => {
  if (tabs.length === 0) return null;
  const isHomeActive = Boolean(homeOpen && !activeId);

  return (
    <div
      className="folio-tab-strip no-print"
      data-testid="tab-strip"
      style={{
        display: 'flex',
        alignItems: 'center',
        padding: '6px 10px 0',
        background: 'var(--folio-ribbon-bg)',
        borderBottom: '1px solid var(--folio-border-light)',
      }}
    >
      <div
        style={{
          display: 'flex',
          flex: 1,
          gap: '4px',
          overflowX: 'auto',
          minWidth: 0,
        }}
      >
        {tabs.map((tab) => {
          const active = tab.id === activeId;
          return (
            <div
              key={tab.id}
              onClick={() => tab.id && onSelect(tab.id)}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
                maxWidth: '220px',
                padding: '6px 8px',
                borderRadius: '6px 6px 0 0',
                background: active ? 'var(--folio-panel)' : 'transparent',
                border: '1px solid var(--folio-border-light)',
                borderBottomColor: active ? 'var(--folio-panel)' : 'var(--folio-border-light)',
                color: 'var(--folio-ink)',
                cursor: 'pointer',
                flexShrink: 0,
              }}
            >
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  if (tab.id) onSelect(tab.id);
                }}
                title={tab.filePath || tab.fileName}
                style={{
                  background: 'transparent',
                  border: 'none',
                  padding: 0,
                  fontSize: '12px',
                  fontWeight: active ? 650 : 500,
                  maxWidth: '160px',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                  cursor: 'pointer',
                  color: 'inherit',
                }}
              >
                {tab.isDirty ? '● ' : ''}
                {tab.fileName}
              </button>
              {onToggleSplit && tabs.length > 1 && tab.id && tab.id !== activeId && (
                <button
                  type="button"
                  data-testid="tab-split"
                  title={splitId === tab.id ? t('tabs.closeSplit') : t('tabs.splitView')}
                  aria-label={splitId === tab.id ? t('tabs.closeSplit') : t('tabs.splitView')}
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleSplit(tab.id!);
                  }}
                  style={{
                    padding: 0,
                    background: 'transparent',
                    color: splitId === tab.id ? 'var(--folio-accent)' : 'var(--folio-ink-muted)',
                    border: 'none',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                  }}
                >
                  <Columns2 size={12} />
                </button>
              )}
              {onDetachTab && tab.id && (
                <button
                  type="button"
                  data-testid="tab-detach"
                  title={t('tabs.detachWindow')}
                  aria-label={t('tabs.detachWindow')}
                  onClick={(e) => {
                    e.stopPropagation();
                    onDetachTab(tab.id!);
                  }}
                  style={{
                    padding: 0,
                    background: 'transparent',
                    color: 'var(--folio-ink-muted)',
                    border: 'none',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                  }}
                >
                  <ExternalLink size={12} />
                </button>
              )}
              <button
                data-testid="tab-close"
                aria-label={t('tabs.close', { name: tab.fileName })}
                onClick={(e) => {
                  e.stopPropagation();
                  if (tab.id) onClose(tab.id);
                }}
                style={{
                  padding: 0,
                  background: 'transparent',
                  color: 'var(--folio-ink-muted)',
                  border: 'none',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                }}
              >
                <X size={13} />
              </button>
            </div>
          );
        })}
        {homeOpen && (
          <div
            data-testid="tab-home"
            onClick={onSelectHome}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              maxWidth: '220px',
              padding: '6px 8px',
              borderRadius: '6px 6px 0 0',
              background: isHomeActive ? 'var(--folio-panel)' : 'transparent',
              border: '1px solid var(--folio-border-light)',
              borderBottomColor: isHomeActive ? 'var(--folio-panel)' : 'var(--folio-border-light)',
              color: 'var(--folio-ink)',
              cursor: 'pointer',
              flexShrink: 0,
            }}
          >
            <button
              onClick={(e) => {
                e.stopPropagation();
                onSelectHome?.();
              }}
              style={{
                background: 'transparent',
                border: 'none',
                padding: 0,
                fontSize: '12px',
                fontWeight: isHomeActive ? 650 : 500,
                maxWidth: '160px',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
                cursor: 'pointer',
                color: 'inherit',
              }}
            >
              {t('tabs.home')}
            </button>
            <button
              data-testid="tab-close"
              aria-label={t('tabs.closeHome')}
              onClick={(e) => {
                e.stopPropagation();
                onCloseHome?.();
              }}
              style={{
                padding: 0,
                background: 'transparent',
                color: 'var(--folio-ink-muted)',
                border: 'none',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
              }}
            >
              <X size={13} />
            </button>
          </div>
        )}
      </div>
      <button
        data-testid="tab-new"
        aria-label={t('tabs.newTab')}
        onClick={onNewTab}
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          width: '26px',
          height: '26px',
          marginLeft: '6px',
          marginBottom: '2px',
          padding: 0,
          background: 'transparent',
          border: 'none',
          borderRadius: '4px',
          color: 'var(--folio-ink-muted)',
          cursor: 'pointer',
          flexShrink: 0,
        }}
      >
        <Plus size={16} />
      </button>
    </div>
  );
};
