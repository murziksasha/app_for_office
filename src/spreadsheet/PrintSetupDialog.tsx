import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { SheetPrintSetup, defaultPrintSetup, normalizePrintSetup } from './sheetPrint';

interface PrintSetupDialogProps {
  open: boolean;
  currentSetup?: SheetPrintSetup;
  onConfirm: (setup: SheetPrintSetup) => void;
  onCancel: () => void;
}

export const PrintSetupDialog: React.FC<PrintSetupDialogProps> = ({
  open,
  currentSetup = defaultPrintSetup,
  onConfirm,
  onCancel,
}) => {
  const { t } = useTranslation();
  const [setup, setSetup] = useState<SheetPrintSetup>(() => normalizePrintSetup(currentSetup));
  const lock = setup.lockColumnWidths;
  const fieldStyle = {
    width: '100%',
    boxSizing: 'border-box' as const,
    padding: '6px 8px',
    borderRadius: 4,
    border: '1px solid var(--folio-border)',
    background: 'var(--folio-bg)',
    color: 'var(--folio-ink)',
    fontSize: 13,
  };

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-label={t('ribbon.printSetup') || 'Print Setup'}
      data-testid="folio-sheet-print-dialog"
      style={{
        position: 'fixed',
        top: 0,
        left: 0,
        width: '100vw',
        height: '100vh',
        backgroundColor: 'rgba(0, 0, 0, 0.4)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 1000,
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div
        style={{
          backgroundColor: 'var(--folio-panel)',
          border: '1px solid var(--folio-border)',
          borderRadius: 8,
          padding: 24,
          width: 420,
          maxHeight: '90vh',
          overflow: 'auto',
          boxShadow: 'var(--folio-shadow-popup)',
        }}
      >
        <h2 style={{ fontSize: 16, fontWeight: 600, marginBottom: 16, color: 'var(--folio-ink)' }}>
          {t('ribbon.printSetup') || 'Print Setup'}
        </h2>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12, marginBottom: 24, color: 'var(--folio-ink)' }}>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 13 }}>
            {t('ribbon.headerText')}
            <input
              type="text"
              data-testid="print-setup-header"
              maxLength={200}
              value={setup.headerText}
              onChange={(e) => setSetup({ ...setup, headerText: e.target.value })}
              style={fieldStyle}
            />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 13 }}>
            {t('ribbon.footerText')}
            <input
              type="text"
              data-testid="print-setup-footer"
              maxLength={200}
              value={setup.footerText}
              onChange={(e) => setSetup({ ...setup, footerText: e.target.value })}
              style={fieldStyle}
            />
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, cursor: 'pointer' }}>
            <input
              type="checkbox"
              data-testid="print-setup-page-footer"
              checked={setup.pageFooter}
              onChange={(e) => setSetup({ ...setup, pageFooter: e.target.checked })}
            />
            {t('ribbon.pageNumbers')}
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, cursor: 'pointer' }}>
            <input
              type="checkbox"
              data-testid="print-setup-repeat-header"
              checked={setup.repeatHeaderRow}
              onChange={(e) => setSetup({ ...setup, repeatHeaderRow: e.target.checked })}
            />
            {t('ribbon.repeatHeaderRow') || 'Repeat Header Row'}
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, cursor: lock ? 'default' : 'pointer', opacity: lock ? 0.55 : 1 }}>
            <input
              type="checkbox"
              data-testid="print-setup-fit-width"
              checked={setup.fitWidth}
              disabled={lock}
              onChange={(e) => setSetup({ ...setup, fitWidth: e.target.checked })}
            />
            {t('ribbon.fitWidth') || 'Fit to Width'}
          </label>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, opacity: lock ? 0.55 : 1 }}>
            <span style={{ fontSize: 13 }}>{t('ribbon.fitPages')}</span>
            <div style={{ display: 'flex', gap: 8 }}>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, flex: 1 }}>
                {t('ribbon.pagesWide')}
                <input
                  type="number"
                  min={0}
                  max={99}
                  data-testid="print-setup-pages-wide"
                  disabled={lock}
                  value={setup.fitPagesWide || ''}
                  onChange={(e) => setSetup({ ...setup, fitPagesWide: Math.max(0, Math.floor(Number(e.target.value) || 0)) })}
                  style={fieldStyle}
                />
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, flex: 1 }}>
                {t('ribbon.pagesTall')}
                <input
                  type="number"
                  min={0}
                  max={99}
                  data-testid="print-setup-pages-tall"
                  disabled={lock}
                  value={setup.fitPagesTall || ''}
                  onChange={(e) => setSetup({ ...setup, fitPagesTall: Math.max(0, Math.floor(Number(e.target.value) || 0)) })}
                  style={fieldStyle}
                />
              </label>
            </div>
          </div>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, cursor: 'pointer' }}>
            <input
              type="checkbox"
              data-testid="print-setup-lock-widths"
              checked={setup.lockColumnWidths}
              onChange={(e) => setSetup({ ...setup, lockColumnWidths: e.target.checked })}
            />
            {t('ribbon.lockColumnWidths')}
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, cursor: 'pointer' }}>
            <input
              type="checkbox"
              data-testid="print-setup-gridlines"
              checked={setup.gridlines}
              onChange={(e) => setSetup({ ...setup, gridlines: e.target.checked })}
            />
            {t('ribbon.gridlines') || 'Gridlines'}
          </label>
        </div>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button
            type="button"
            onClick={onCancel}
            style={{
              padding: '6px 14px',
              borderRadius: 4,
              border: '1px solid var(--folio-border)',
              background: 'var(--folio-bg)',
              color: 'var(--folio-ink)',
              fontSize: 13,
              cursor: 'pointer',
            }}
          >
            {t('dialog.cancel') || 'Cancel'}
          </button>
          <button
            type="button"
            onClick={() => onConfirm(normalizePrintSetup(setup))}
            style={{
              padding: '6px 14px',
              borderRadius: 4,
              border: 'none',
              background: 'var(--folio-teal)',
              color: 'var(--folio-accent-contrast, #ffffff)',
              fontSize: 13,
              fontWeight: 500,
              cursor: 'pointer',
            }}
          >
            {t('dialog.ok') || 'OK'}
          </button>
        </div>
      </div>
    </div>
  );
};

