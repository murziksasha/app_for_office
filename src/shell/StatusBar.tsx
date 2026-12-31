import React, { useState } from 'react';
import { EditorState } from '../types';
import { ZoomIn, ZoomOut, Check, HardDrive, AlertCircle, FolderSync, Users } from 'lucide-react';
import { t } from '../i18n/instance';
import { pageSetupFromDoc } from '../document/pageSetup';
import type { SheetSelectionStats } from '../spreadsheet/sheetCommands';
import { ZoomPopover } from './ZoomPopover';
import type { FontPackState } from '../fonts/load';
import { WordCountDialog } from '../document/WordCountDialog';
import { getEditorStats } from '../document/wordCount';
import { rasterPixelSize } from '../media/clipboardRaster';
import type { SyncStatusSummary } from '../sync/types';

export interface PageInfo {
  page: number;
  totalPages: number;
}

export type SaveState = 'clean' | 'saving' | 'dirty' | 'error';

interface StatusBarProps {
  editorState: EditorState;
  documentEditor?: any;
  pageInfo?: PageInfo;
  sheetStats?: SheetSelectionStats | null;
  zoom: number;
  onZoomChange: (newZoom: number) => void;
  saveState?: SaveState;
  lastSavedTime?: string | null;
  missingFonts?: string[];
  fontPack?: FontPackState;
  onRetryFontPack?: () => void;
  syncStatus?: SyncStatusSummary;
  onOpenSync?: () => void;
  collabEnabled?: boolean;
  collabPeerCount?: number;
  collabConnected?: boolean;
  onOpenCollab?: () => void;
}

export const StatusBar: React.FC<StatusBarProps> = ({
  editorState,
  documentEditor,
  pageInfo,
  sheetStats,
  zoom,
  onZoomChange,
  saveState,
  lastSavedTime,
  missingFonts = [],
  fontPack,
  onRetryFontPack,
  syncStatus,
  onOpenSync,
  collabEnabled = false,
  collabPeerCount = 0,
  collabConnected = false,
  onOpenCollab,
}) => {
  const isDoc = editorState.kind === 'document';
  const wordCount = documentEditor?.storage?.characterCount?.words?.() ?? 0;
  const charCount = documentEditor?.storage?.characterCount?.characters?.() ?? 0;
  const [showZoomPopover, setShowZoomPopover] = useState(false);
  const [showWordCountDialog, setShowWordCountDialog] = useState(false);

  const isSaving = saveState === 'saving';
  const isDirty = saveState === 'dirty' || (saveState === undefined && editorState.isDirty);

  return (
    <footer
      className="folio-status-bar no-print"
      style={{
        height: '28px',
        backgroundColor: 'var(--folio-ribbon-bg)',
        borderTop: '1px solid var(--folio-border)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        padding: '0 16px',
        fontSize: '11px',
        color: 'var(--folio-ink-muted)',
        userSelect: 'none',
        position: 'relative',
      }}
    >
      {/* Left items */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
          <HardDrive size={13} color="var(--folio-teal)" />
          <span>{t('status.local')}</span>
        </div>

        {isDoc && (
          <>
            <button
              type="button"
              className="folio-status-word-count"
              data-testid="status-word-count-btn"
              onClick={() => setShowWordCountDialog(true)}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
                border: 'none',
                background: 'transparent',
                cursor: 'pointer',
                fontSize: '11px',
                color: 'var(--folio-ink-muted)',
                padding: '2px 4px',
                borderRadius: '3px',
              }}
              title={t('wordCountDialog.title')}
            >
              {t(wordCount === 1 ? 'status.wordOne' : 'status.wordMany', { count: wordCount, chars: charCount })}
            </button>
            <span>{t('status.pageNumber', { page: pageInfo?.page || 1, total: pageInfo?.totalPages || 1 })}</span>
            <span>{t('status.page', { size: pageSetupFromDoc(editorState.documentContent).size === 'a4' ? 'A4' : 'LETTER' })}</span>
            <button
              type="button"
              onClick={() => documentEditor?.commands?.toggleSpellCheck?.()}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 4,
                border: 'none',
                background: 'transparent',
                cursor: 'pointer',
                fontSize: '11px',
                color: 'var(--folio-ink-muted)',
                padding: '2px 4px',
                borderRadius: '3px',
              }}
              title={t('ribbon.spellCheck')}
            >
              <Check size={12} color="var(--folio-teal)" />
              <span>{t('ribbon.spellCheck')}</span>
            </button>
          </>
        )}

        {editorState.kind === 'spreadsheet' && (
          <>
            <span>{t('status.spreadsheet', { count: editorState.spreadsheetData?.length || 1 })}</span>
            {sheetStats && (
              <>
                <span>{t('status.sheetCount', { count: sheetStats.count })}</span>
                <span>{t('status.sheetSum', { sum: Number(sheetStats.sum.toFixed(4)).toString() })}</span>
                <span>{t('status.sheetAverage', { avg: Number(sheetStats.average.toFixed(4)).toString() })}</span>
              </>
            )}
          </>
        )}

        {editorState.kind === 'presentation' && (
          <span>{t('status.presentation', { count: editorState.presentationData?.slides?.length || 1 })}</span>
        )}

        {editorState.kind === 'image' && (
          <span data-testid="status-image-size">
            {editorState.format === 'svg'
              ? t('status.imageSvg')
              : (() => {
                  const size = editorState.imageData ? rasterPixelSize(editorState.imageData) : null;
                  return size
                    ? t('status.imageSize', { width: size.width, height: size.height })
                    : editorState.format.toUpperCase();
                })()}
          </span>
        )}

        {missingFonts.length > 0 && (
          <span
            data-testid="status-missing-font"
            title={t('fonts.missing', { names: missingFonts.join(', ') })}
            style={{ maxWidth: 280, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: 'var(--folio-amber)' }}
          >
            {t('fonts.missing', { names: missingFonts.join(', ') })}
          </span>
        )}
        {fontPack?.status === 'running' && (
          <span data-testid="status-font-pack">{t('fonts.packProgress', { done: fontPack.done, total: fontPack.total })}</span>
        )}
        {fontPack?.status === 'error' && (
          <button
            type="button"
            data-testid="status-font-pack-retry"
            onClick={onRetryFontPack}
            title={fontPack.message || t('fonts.packFailed')}
            style={{ border: 'none', background: 'transparent', color: 'var(--folio-amber)', cursor: 'pointer', fontSize: 11 }}
          >
            {t('fonts.packRetry')}
          </button>
        )}
      </div>

      {/* Right items */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
        {collabEnabled && isDoc && onOpenCollab && (
          <button
            type="button"
            data-testid="status-collab-btn"
            onClick={onOpenCollab}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '4px',
              background: 'none',
              border: 'none',
              padding: '2px 5px',
              borderRadius: '4px',
              cursor: 'pointer',
              fontSize: '11px',
              color: collabConnected ? 'var(--folio-teal)' : 'var(--folio-ink-muted)',
            }}
            title={t('collab.shareTitle')}
          >
            <Users size={12} />
            <span>
              {collabConnected
                ? t('collab.peersCount', { count: Math.max(1, collabPeerCount) })
                : t('collab.shareShort')}
            </span>
          </button>
        )}
        {onOpenSync && (
          <button
            type="button"
            data-testid="status-sync-btn"
            onClick={onOpenSync}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '4px',
              background: 'none',
              border: 'none',
              padding: '2px 5px',
              borderRadius: '4px',
              cursor: 'pointer',
              fontSize: '11px',
              color:
                syncStatus?.state === 'conflicts' || syncStatus?.state === 'error'
                  ? '#b91c1c'
                  : syncStatus?.state === 'syncing'
                    ? 'var(--folio-teal)'
                    : 'var(--folio-ink-muted)',
            }}
            title={t('sync.title')}
          >
            <FolderSync size={12} />
            <span>
              {syncStatus && syncStatus.conflictCount > 0
                ? t('sync.statusConflicts', { count: syncStatus.conflictCount })
                : t(`sync.state.${syncStatus?.state ?? 'idle'}`)}
            </span>
          </button>
        )}
        {/* Save status */}
        <div data-testid="status-save-indicator" style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
          {isSaving ? (
            <>
              <span
                style={{
                  width: '8px',
                  height: '8px',
                  borderRadius: '50%',
                  backgroundColor: 'var(--folio-teal)',
                  display: 'inline-block',
                }}
              />
              <span style={{ color: 'var(--folio-teal)' }}>{t('status.saving')}</span>
            </>
          ) : isDirty ? (
            <>
              <AlertCircle size={13} color="var(--folio-amber)" />
              <span style={{ color: 'var(--folio-amber)' }}>{t('status.unsaved')}</span>
            </>
          ) : (
            <>
              <Check size={13} color="var(--folio-teal)" />
              <span style={{ color: 'var(--folio-teal)' }}>
                {lastSavedTime ? t('status.savedAt', { time: lastSavedTime }) : t('status.saved')}
              </span>
            </>
          )}
        </div>

        {/* Zoom controls */}
        {isDoc && (
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <button
              type="button"
              onClick={() => onZoomChange(Math.max(50, zoom - 10))}
              style={{ padding: '2px', color: 'inherit', background: 'transparent', border: 'none', cursor: 'pointer' }}
              title={t('status.zoomOut')}
              aria-label={t('status.zoomOut')}
            >
              <ZoomOut size={12} />
            </button>
            <input
              type="range"
              min="50"
              max="200"
              step="5"
              value={zoom}
              onChange={(e) => onZoomChange(parseInt(e.target.value, 10))}
              style={{
                width: '70px',
                accentColor: 'var(--folio-teal)',
                cursor: 'pointer',
              }}
              aria-label={t('status.zoomPresets')}
            />
            <button
              type="button"
              onClick={() => onZoomChange(Math.min(200, zoom + 10))}
              style={{ padding: '2px', color: 'inherit', background: 'transparent', border: 'none', cursor: 'pointer' }}
              title={t('status.zoomIn')}
              aria-label={t('status.zoomIn')}
            >
              <ZoomIn size={12} />
            </button>
            <button
              type="button"
              onClick={() => setShowZoomPopover((v) => !v)}
              data-testid="status-zoom-btn"
              style={{
                minWidth: '36px',
                textAlign: 'right',
                border: 'none',
                background: showZoomPopover ? 'var(--folio-teal-light)' : 'transparent',
                color: showZoomPopover ? 'var(--folio-teal)' : 'inherit',
                cursor: 'pointer',
                padding: '2px 4px',
                borderRadius: '3px',
                fontSize: '11px',
              }}
              title={t('status.zoomPresets')}
            >
              {zoom}%
            </button>
            {showZoomPopover && (
              <ZoomPopover
                zoom={zoom}
                onSelectZoom={onZoomChange}
                onClose={() => setShowZoomPopover(false)}
                isDoc={isDoc}
              />
            )}
          </div>
        )}
      </div>
      {showWordCountDialog && (
        <WordCountDialog
          stats={getEditorStats(documentEditor, pageInfo?.totalPages || 1)}
          onClose={() => setShowWordCountDialog(false)}
        />
      )}
    </footer>
  );
};
