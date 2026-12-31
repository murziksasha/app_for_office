import React, { useEffect, useState } from 'react';
import { DocumentKind, RecentItem, DraftItem } from '../types';
import { getRecentFiles, clearRecentFiles, togglePinRecentFile } from '../files/recent';
import { getAllDrafts } from '../files/drafts';
import { t } from '../i18n/instance';
import { getLocalizedTemplates } from '../templates';
import { LanguageButton } from './LanguageButton';
import { FileDriveButton } from '../drive/FileDriveButton';
import { ThemeToggle } from './ThemeToggle';
import { DROP_TARGET_ATTR, HOME_DRAG_EVENT } from './dropTarget';
import {
  FileText,
  Table as TableIcon,
  Presentation as PresentationIcon,
  FolderOpen,
  Clock,
  Trash2,
  Upload,
  Shield,
  Settings,
  Pin,
  PinOff,
  Search,
} from 'lucide-react';

interface StartScreenProps {
  onNew: (kind: DocumentKind, templateId?: string) => void;
  onOpen: () => void;
  onOpenRecent: (item: RecentItem) => void;
  onRestoreDraft: (draft: DraftItem) => void;
  onDismissDraft: (draft: DraftItem) => void;
  onFileDrop: (files: File[]) => void;
  onOpenSettings?: () => void;
  onOpenDrive?: () => void;
  listsRevision?: number;
}

export const StartScreen: React.FC<StartScreenProps> = ({
  onNew,
  onOpen,
  onOpenRecent,
  onRestoreDraft,
  onDismissDraft,
  onFileDrop,
  onOpenSettings,
  onOpenDrive,
  listsRevision = 0,
}) => {
  const [recentFiles, setRecentFiles] = useState<RecentItem[]>([]);
  const [drafts, setDrafts] = useState<DraftItem[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  const [recentQuery, setRecentQuery] = useState('');
  const templates = getLocalizedTemplates();

  useEffect(() => {
    getRecentFiles().then(setRecentFiles);
    getAllDrafts().then(setDrafts);
  }, [listsRevision]);

  useEffect(() => {
    const onHover = (event: Event) => {
      setIsDragging(Boolean((event as CustomEvent<{ active?: boolean }>).detail?.active));
    };
    window.addEventListener(HOME_DRAG_EVENT, onHover);
    return () => window.removeEventListener(HOME_DRAG_EVENT, onHover);
  }, []);

  const handleClearHistory = async () => {
    await clearRecentFiles();
    setRecentFiles([]);
  };

  const handleDragEnter = (e: React.DragEvent) => {
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    setIsDragging(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    if (e.currentTarget.contains(e.relatedTarget as Node)) return;
    setIsDragging(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      onFileDrop(Array.from(e.dataTransfer.files));
    }
  };

  const getFormatBadgeColor = (format: string) => {
    switch (format) {
      case 'docx':
      case 'tmdx':
      case 'odt':
      case 'rtf':
      case 'md':
      case 'html':
      case 'txt':
        return { bg: 'var(--folio-badge-doc-bg, #e0f2fe)', color: 'var(--folio-badge-doc-color, #0369a1)' };
      case 'xlsx':
      case 'pmdx':
      case 'csv':
      case 'tsv':
        return { bg: 'var(--folio-badge-sheet-bg, #dcfce7)', color: 'var(--folio-badge-sheet-color, #15803d)' };
      case 'pptx':
      case 'prdx':
        return { bg: 'var(--folio-badge-slides-bg, #ffedd5)', color: 'var(--folio-badge-slides-color, #c2410c)' };
      case 'pdf':
        return { bg: 'var(--folio-badge-pdf-bg, #fee2e2)', color: 'var(--folio-badge-pdf-color, #b91c1c)' };
      case 'png':
      case 'jpg':
      case 'gif':
      case 'webp':
      case 'svg':
      case 'bmp':
        return { bg: 'rgba(15, 118, 110, 0.12)', color: 'var(--folio-teal)' };
      default:
        return { bg: 'var(--folio-bg-alt)', color: 'var(--folio-ink)' };
    }
  };

  return (
    <div
      {...{ [DROP_TARGET_ATTR]: '' }}
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      style={{
        flex: 1,
        minHeight: 0,
        height: '100%',
        overflowY: 'auto',
        backgroundColor: 'var(--folio-bg)',
        display: 'flex',
        flexDirection: 'column',
      }}
    >
      {/* Brand Header */}
      <header
        style={{
          padding: '24px 48px',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          borderBottom: '1px solid var(--folio-border)',
          backgroundColor: 'var(--folio-ribbon-bg)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          <div
            style={{
              width: '36px',
              height: '36px',
              borderRadius: '8px',
              backgroundColor: 'var(--folio-teal)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: 'var(--folio-accent-contrast, white)',
              boxShadow: 'var(--folio-shadow-sm)',
            }}
          >
            <FileText size={22} />
          </div>
          <div>
            <h1 style={{ fontSize: '20px', fontWeight: 700, color: 'var(--folio-ink)', letterSpacing: '-0.3px' }}>
              Folio
            </h1>
            <p style={{ fontSize: '12px', color: 'var(--folio-ink-muted)' }}>{t('start.tagline')}</p>
          </div>
          {onOpenDrive && <FileDriveButton onClick={onOpenDrive} />}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: 'var(--folio-ink-muted)', fontSize: '12px' }}>
          <Shield size={14} color="var(--folio-teal)" />
          <span>{t('start.private')}</span>
          <button
            type="button"
            onClick={onOpenSettings}
            data-testid="start-settings-button"
            title={t('settings.title')}
            aria-label={t('settings.title')}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 4,
              padding: '4px 8px',
              borderRadius: 4,
              border: '1px solid var(--folio-border)',
              background: 'var(--folio-bg)',
              color: 'var(--folio-ink)',
              fontSize: 12,
              fontWeight: 500,
              cursor: 'pointer',
            }}
          >
            <Settings size={14} />
            <span>{t('settings.title')}</span>
          </button>
          <LanguageButton />
          <ThemeToggle />
        </div>
      </header>

      {/* Main Content Area */}
      <div
        style={{
          maxWidth: '1080px',
          width: '100%',
          margin: '0 auto',
          padding: '40px 24px',
          display: 'flex',
          flexDirection: 'column',
          gap: '36px',
        }}
      >
        {/* Unsaved Drafts Alert if any */}
        {drafts.length > 0 && (
          <div
            style={{
              backgroundColor: 'var(--folio-amber-light)',
              border: '1px solid var(--folio-border)',
              borderRadius: 'var(--folio-radius-md)',
              padding: '16px 20px',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
            }}
          >
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', width: '100%' }}>
              <strong style={{ fontSize: '13px', color: 'var(--folio-amber)' }}>{t('start.recovered')}</strong>
              {drafts.map((draft) => (
                <div key={draft.id} style={{ display: 'flex', justifyContent: 'space-between', gap: '8px', alignItems: 'center' }}>
                  <span style={{ fontSize: '12px', color: 'var(--folio-ink)' }}>{draft.name}</span>
                  <span style={{ display: 'flex', gap: '6px' }}>
                    <button
                      onClick={() => onRestoreDraft(draft)}
                      style={{
                        padding: '4px 10px',
                        backgroundColor: 'var(--folio-amber)',
                        color: 'var(--folio-panel)',
                        borderRadius: 'var(--folio-radius-md)',
                        fontSize: '12px',
                      }}
                    >
                      {t('start.open')}
                    </button>
                    <button
                      onClick={() => onDismissDraft(draft)}
                      style={{ padding: '4px 10px', fontSize: '12px', color: 'var(--folio-amber)' }}
                    >
                      {t('start.dismiss')}
                    </button>
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Start New Section */}
        <div>
          <h2 style={{ fontSize: '15px', fontWeight: 600, color: 'var(--folio-ink)', marginBottom: '16px' }}>
            {t('start.create')}
          </h2>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
              gap: '16px',
            }}
          >
            {/* New Document */}
            <div
              onClick={() => onNew('document')}
              className="folio-action-card folio-start-surface"
              style={{
                border: '1px solid var(--folio-border)',
                borderRadius: 'var(--folio-radius-lg)',
                padding: '24px 20px',
                cursor: 'pointer',
                transition: 'all 0.15s ease',
                boxShadow: 'var(--folio-shadow-sm)',
                display: 'flex',
                flexDirection: 'column',
                gap: '12px',
              }}
            >
              <div
                className="folio-card-icon-doc"
                style={{
                  width: '42px',
                  height: '42px',
                  borderRadius: '8px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <FileText size={24} />
              </div>
              <div>
                <h3 style={{ fontSize: '15px', fontWeight: 600, color: 'var(--folio-ink)' }}>{t('start.newDocument')}</h3>
                <p style={{ fontSize: '12px', color: 'var(--folio-ink-muted)', marginTop: '4px' }}>
                  {t('start.newDocumentHint')}
                </p>
              </div>
            </div>

            {/* New Spreadsheet */}
            <div
              onClick={() => onNew('spreadsheet')}
              className="folio-action-card folio-start-surface"
              style={{
                border: '1px solid var(--folio-border)',
                borderRadius: 'var(--folio-radius-lg)',
                padding: '24px 20px',
                cursor: 'pointer',
                transition: 'all 0.15s ease',
                boxShadow: 'var(--folio-shadow-sm)',
                display: 'flex',
                flexDirection: 'column',
                gap: '12px',
              }}
            >
              <div
                className="folio-card-icon-sheet"
                style={{
                  width: '42px',
                  height: '42px',
                  borderRadius: '8px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <TableIcon size={24} />
              </div>
              <div>
                <h3 style={{ fontSize: '15px', fontWeight: 600, color: 'var(--folio-ink)' }}>{t('start.newSpreadsheet')}</h3>
                <p style={{ fontSize: '12px', color: 'var(--folio-ink-muted)', marginTop: '4px' }}>
                  {t('start.newSpreadsheetHint')}
                </p>
              </div>
            </div>

            {/* New Presentation */}
            <div
              onClick={() => onNew('presentation')}
              className="folio-action-card folio-start-surface"
              style={{
                border: '1px solid var(--folio-border)',
                borderRadius: 'var(--folio-radius-lg)',
                padding: '24px 20px',
                cursor: 'pointer',
                transition: 'all 0.15s ease',
                boxShadow: 'var(--folio-shadow-sm)',
                display: 'flex',
                flexDirection: 'column',
                gap: '12px',
              }}
            >
              <div
                className="folio-card-icon-slides"
                style={{
                  width: '42px',
                  height: '42px',
                  borderRadius: '8px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <PresentationIcon size={24} />
              </div>
              <div>
                <h3 style={{ fontSize: '15px', fontWeight: 600, color: 'var(--folio-ink)' }}>{t('start.newPresentation')}</h3>
                <p style={{ fontSize: '12px', color: 'var(--folio-ink-muted)', marginTop: '4px' }}>
                  {t('start.newPresentationHint')}
                </p>
              </div>
            </div>

            {/* Open File Button Card */}
            <div
              onClick={onOpen}
              className="folio-action-card folio-start-surface"
              style={{
                border: '1px dashed var(--folio-teal)',
                borderRadius: 'var(--folio-radius-lg)',
                padding: '24px 20px',
                cursor: 'pointer',
                transition: 'all 0.15s ease',
                boxShadow: 'var(--folio-shadow-sm)',
                display: 'flex',
                flexDirection: 'column',
                gap: '12px',
              }}
            >
              <div
                style={{
                  width: '42px',
                  height: '42px',
                  borderRadius: '8px',
                  backgroundColor: 'var(--folio-teal-light)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: 'var(--folio-teal)',
                }}
              >
                <FolderOpen size={24} />
              </div>
              <div>
                <h3 style={{ fontSize: '15px', fontWeight: 600, color: 'var(--folio-ink)' }}>{t('start.openExisting')}</h3>
                <p style={{ fontSize: '12px', color: 'var(--folio-ink-muted)', marginTop: '4px' }}>
                  {t('start.openExistingHint')}
                </p>
              </div>
            </div>
          </div>
        </div>

        {/* Templates Section */}
        <div>
          <h2 style={{ fontSize: '15px', fontWeight: 600, color: 'var(--folio-ink)', marginBottom: '12px' }}>
            {t('start.templates')}
          </h2>
          <div
            data-testid="start-templates-grid"
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))',
              gap: '12px',
            }}
          >
            {templates.map((tpl) => (
              <button
                key={tpl.id}
                type="button"
                data-testid={`start-template-${tpl.id}`}
                onClick={() => onNew(tpl.kind, tpl.id)}
                style={{
                  textAlign: 'left',
                  backgroundColor: 'var(--folio-panel)',
                  border: '1px solid var(--folio-border)',
                  borderRadius: 'var(--folio-radius-md)',
                  padding: '14px 16px',
                  cursor: 'pointer',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '4px',
                  boxShadow: 'var(--folio-shadow-sm)',
                }}
              >
                <span style={{ fontSize: '13px', fontWeight: 600, color: 'var(--folio-ink)' }}>{tpl.title}</span>
                <span style={{ fontSize: '11px', color: 'var(--folio-ink-muted)', lineHeight: 1.35 }}>{tpl.description}</span>
              </button>
            ))}
          </div>
        </div>

        {/* Drag and Drop Zone */}
        <div
              className="folio-start-surface folio-start-dropzone"
              data-dragging={isDragging ? 'true' : undefined}
          style={{
            border: isDragging ? '2px dashed var(--folio-teal)' : '2px dashed var(--folio-border)',
            borderRadius: 'var(--folio-radius-lg)',
            padding: '32px 24px',
            textAlign: 'center',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: '8px',
            transition: 'all 0.15s ease',
            cursor: 'pointer',
          }}
          onClick={onOpen}
        >
          <Upload size={28} color="var(--folio-teal)" />
          <h4 style={{ fontSize: '14px', fontWeight: 600, color: 'var(--folio-ink)' }}>
            {t('start.dropTitle')}
          </h4>
          <p style={{ fontSize: '12px', color: 'var(--folio-ink-muted)' }}>
            {t('start.dropHint')}
          </p>
        </div>

        {/* Recent Files Section */}
        <div data-folio-recent="">
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: '12px',
              flexWrap: 'wrap',
              marginBottom: '16px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <Clock size={16} color="var(--folio-ink-muted)" />
              <h2 style={{ fontSize: '15px', fontWeight: 600, color: 'var(--folio-ink)' }}>{t('start.recent')}</h2>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
              {recentFiles.length > 0 && (
                <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                  <Search size={13} color="var(--folio-ink-muted)" style={{ position: 'absolute', left: 8, pointerEvents: 'none' }} />
                  <input
                    type="text"
                    aria-label={t('start.searchRecent')}
                    placeholder={t('start.searchRecent')}
                    value={recentQuery}
                    onChange={(e) => setRecentQuery(e.target.value)}
                    style={{
                      padding: '4px 8px 4px 26px',
                      borderRadius: 4,
                      border: '1px solid var(--folio-border)',
                      background: 'var(--folio-panel)',
                      color: 'var(--folio-ink)',
                      fontSize: 12,
                      width: 190,
                    }}
                  />
                </div>
              )}
              {recentFiles.length > 0 && (
                <button
                  onClick={handleClearHistory}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '4px',
                    fontSize: '12px',
                    color: 'var(--folio-ink-muted)',
                  }}
                >
                  <Trash2 size={13} /> {t('start.clear')}
                </button>
              )}
            </div>
          </div>

          {recentFiles.length === 0 ? (
            <div
              className="folio-start-surface"
              style={{
                border: '1px solid var(--folio-border)',
                borderRadius: 'var(--folio-radius-md)',
                padding: '32px',
                textAlign: 'center',
                color: 'var(--folio-ink-muted)',
                fontSize: '13px',
              }}
            >
              {t('start.emptyRecent')}
            </div>
          ) : (
            <div
              className="folio-start-surface"
              style={{
                border: '1px solid var(--folio-border)',
                borderRadius: 'var(--folio-radius-md)',
                overflow: 'hidden',
              }}
            >
              {recentFiles
                .filter((item) => {
                  const q = recentQuery.trim().toLowerCase();
                  if (!q) return true;
                  return item.name.toLowerCase().includes(q) || (item.path || '').toLowerCase().includes(q);
                })
                .map((item, idx, arr) => {
                const badge = getFormatBadgeColor(item.format);
                const dateStr = new Date(item.lastOpened).toLocaleString(undefined, {
                  month: 'short',
                  day: 'numeric',
                  hour: '2-digit',
                  minute: '2-digit',
                });

                return (
                  <div
                    key={item.id || idx}
                    onClick={() => onOpenRecent(item)}
                    style={{
                      padding: '12px 20px',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      borderBottom: idx === arr.length - 1 ? 'none' : '1px solid var(--folio-border-light)',
                      cursor: 'pointer',
                      transition: 'background-color 0.1s ease',
                    }}
                    onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = 'var(--folio-bg)')}
                    onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = 'transparent')}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
                      <span
                        style={{
                          fontSize: '11px',
                          fontWeight: 700,
                          textTransform: 'uppercase',
                          padding: '3px 7px',
                          borderRadius: '4px',
                          backgroundColor: badge.bg,
                          color: badge.color,
                        }}
                      >
                        {item.format}
                      </span>
                      <span style={{ fontSize: '13px', fontWeight: 500, color: 'var(--folio-ink)' }}>
                        {item.name}
                      </span>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                      <button
                        type="button"
                        title={item.pinned ? t('start.unpinFile') : t('start.pinFile')}
                        aria-label={item.pinned ? t('start.unpinFile') : t('start.pinFile')}
                        onClick={(e) => {
                          e.stopPropagation();
                          void togglePinRecentFile(item.id).then(setRecentFiles);
                        }}
                        style={{
                          padding: '4px',
                          background: 'transparent',
                          border: 'none',
                          color: item.pinned ? 'var(--folio-teal)' : 'var(--folio-ink-faint)',
                          cursor: 'pointer',
                          display: 'flex',
                          alignItems: 'center',
                        }}
                      >
                        {item.pinned ? <PinOff size={14} /> : <Pin size={14} />}
                      </button>
                      <span style={{ fontSize: '12px', color: 'var(--folio-ink-muted)' }}>{dateStr}</span>
                      <button
                        style={{
                          padding: '4px 10px',
                          borderRadius: '4px',
                          backgroundColor: 'var(--folio-bg)',
                          border: '1px solid var(--folio-border)',
                          fontSize: '12px',
                          fontWeight: 500,
                          color: 'var(--folio-teal)',
                        }}
                      >
                        {t('start.open')}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

