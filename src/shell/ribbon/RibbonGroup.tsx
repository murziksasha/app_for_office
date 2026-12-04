import React from 'react';

interface RibbonGroupProps {
  label: string;
  /** Gallery keeps a single horizontal row, used by the styles strip. */
  layout?: 'stack' | 'gallery';
  onLaunchDialog?: () => void;
  dialogTitle?: string;
  children: React.ReactNode;
}

/** A labeled instrument cluster: tools on top, caption underneath. */
export const RibbonGroup: React.FC<RibbonGroupProps> = ({
  label,
  layout = 'stack',
  onLaunchDialog,
  dialogTitle,
  children,
}) => {
  return (
    <div style={{ display: 'flex', alignItems: 'stretch', flexShrink: 0 }}>
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          padding: '2px 8px 2px',
          minHeight: 92,
          position: 'relative',
        }}
      >
        <div className={layout === 'gallery' ? 'folio-ribbon-tools is-gallery' : 'folio-ribbon-tools'}>
          {children}
        </div>
        <div
          className="folio-ribbon-caption"
          style={{
            marginTop: 2,
            fontSize: 11,
            lineHeight: 1.2,
            color: 'var(--folio-ink-muted)',
            whiteSpace: 'nowrap',
            display: 'flex',
            alignItems: 'center',
            gap: 4,
          }}
        >
          <span>{label}</span>
          {onLaunchDialog && (
            <button
              type="button"
              onClick={onLaunchDialog}
              title={dialogTitle || label}
              aria-label={dialogTitle || label}
              data-testid={`ribbon-dialog-${label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`}
              style={{
                width: 14,
                height: 14,
                padding: 0,
                border: 'none',
                borderRadius: 2,
                background: 'transparent',
                color: 'var(--folio-ink-muted)',
                fontSize: 10,
                lineHeight: 1,
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              ↘
            </button>
          )}
        </div>
      </div>
      <div style={{ width: 1, margin: '8px 0', background: 'var(--folio-border-light)' }} />
    </div>
  );
};
