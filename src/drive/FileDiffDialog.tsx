import React, { useMemo, useState } from 'react';
import { t } from '../i18n/instance';
import { computeBinaryDiff, computeTextDiff } from './diff';
import { formatBytes } from './model';

interface FileDiffDialogProps {
  leftName: string;
  rightName: string;
  leftBytes: Uint8Array;
  rightBytes: Uint8Array;
  defaultBinary?: boolean;
  onClose: () => void;
}

export const FileDiffDialog: React.FC<FileDiffDialogProps> = ({
  leftName,
  rightName,
  leftBytes,
  rightBytes,
  defaultBinary = false,
  onClose,
}) => {
  const [mode, setMode] = useState<'text' | 'binary'>(defaultBinary ? 'binary' : 'text');
  const [onlyDiffs, setOnlyDiffs] = useState(false);

  const textDiff = useMemo(() => {
    if (mode !== 'text') return [];
    const dec = new TextDecoder();
    return computeTextDiff(dec.decode(leftBytes), dec.decode(rightBytes));
  }, [mode, leftBytes, rightBytes]);

  const binDiff = useMemo(() => {
    if (mode !== 'binary') return null;
    return computeBinaryDiff(leftBytes, rightBytes);
  }, [mode, leftBytes, rightBytes]);

  const visibleLines = onlyDiffs ? textDiff.filter((l) => l.kind !== 'same') : textDiff;
  const diffCount = textDiff.filter((l) => l.kind !== 'same').length;

  return (
    <div
      data-testid="drive-file-diff-dialog"
      style={{ position: 'fixed', inset: 0, background: 'rgba(15, 23, 42, 0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 90 }}
    >
      <div style={{ width: 820, maxWidth: '94vw', maxHeight: '86vh', display: 'flex', flexDirection: 'column', background: 'var(--folio-panel, var(--folio-bg))', border: '1px solid var(--folio-border)', borderRadius: 8, padding: 14, gap: 10 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
          <strong style={{ fontSize: 14 }}>{t('drive.compareContentsTitle')}: {leftName} ↔ {rightName}</strong>
          <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            <button type="button" onClick={() => setMode('text')} style={btnStyle(mode === 'text')}>{t('drive.viewerText')}</button>
            <button type="button" onClick={() => setMode('binary')} style={btnStyle(mode === 'binary')}>{t('drive.binaryMode')}</button>
            {mode === 'text' && (
              <label style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 4 }}>
                <input type="checkbox" checked={onlyDiffs} onChange={(e) => setOnlyDiffs(e.target.checked)} />
                {t('drive.onlyDifferences')}
              </label>
            )}
            <button type="button" onClick={onClose} style={btnStyle(false)}>{t('drive.close')}</button>
          </div>
        </div>
        {mode === 'text' ? (
          <>
            <div style={{ fontSize: 11, color: 'var(--folio-ink-muted)' }}>
              {diffCount === 0 ? t('drive.filesIdentical') : t('drive.diffLinesCount', { count: diffCount })}
            </div>
            <div style={{ flex: 1, minHeight: 0, overflow: 'auto', fontFamily: 'monospace', fontSize: 11, border: '1px solid var(--folio-border)', borderRadius: 4 }}>
              {visibleLines.map((line, idx) => (
                <div
                  key={idx}
                  style={{
                    display: 'grid',
                    gridTemplateColumns: '44px 44px 18px 1fr',
                    padding: '1px 6px',
                    background:
                      line.kind === 'added'
                        ? 'rgba(22, 163, 74, 0.16)'
                        : line.kind === 'removed'
                          ? 'rgba(220, 38, 38, 0.16)'
                          : 'transparent',
                    whiteSpace: 'pre-wrap',
                    wordBreak: 'break-all',
                  }}
                >
                  <span style={{ color: 'var(--folio-ink-muted)' }}>{line.leftLine ?? ''}</span>
                  <span style={{ color: 'var(--folio-ink-muted)' }}>{line.rightLine ?? ''}</span>
                  <span>{line.kind === 'added' ? '+' : line.kind === 'removed' ? '-' : ' '}</span>
                  <span>{line.text}</span>
                </div>
              ))}
            </div>
          </>
        ) : binDiff ? (
          <div style={{ flex: 1, minHeight: 0, overflow: 'auto', fontSize: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div>
              {leftName}: {formatBytes(binDiff.leftSize)} · {rightName}: {formatBytes(binDiff.rightSize)}
            </div>
            {binDiff.identical ? (
              <div style={{ color: '#16a34a', fontWeight: 600 }}>{t('drive.filesIdentical')}</div>
            ) : (
              <>
                <div>
                  {t('drive.binaryDiffSummary', {
                    count: binDiff.diffByteCount,
                    offset: `0x${(binDiff.firstDiffOffset ?? 0).toString(16).toUpperCase().padStart(8, '0')}`,
                  })}
                </div>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontFamily: 'monospace', fontSize: 11 }}>
                  <thead>
                    <tr style={{ borderBottom: '1px solid var(--folio-border)', textAlign: 'left' }}>
                      <th style={{ padding: 4 }}>Offset</th>
                      <th style={{ padding: 4 }}>{leftName}</th>
                      <th style={{ padding: 4 }}>{rightName}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {binDiff.samples.map((s) => (
                      <tr key={s.offset} style={{ borderBottom: '1px solid var(--folio-border-light)' }}>
                        <td style={{ padding: 4 }}>0x{s.offset.toString(16).toUpperCase().padStart(8, '0')}</td>
                        <td style={{ padding: 4 }}>{s.leftByte != null ? s.leftByte.toString(16).toUpperCase().padStart(2, '0') : 'EOF'}</td>
                        <td style={{ padding: 4 }}>{s.rightByte != null ? s.rightByte.toString(16).toUpperCase().padStart(2, '0') : 'EOF'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </>
            )}
          </div>
        ) : null}
      </div>
    </div>
  );
};

function btnStyle(active: boolean): React.CSSProperties {
  return {
    padding: '4px 10px',
    borderRadius: 4,
    border: '1px solid var(--folio-border)',
    background: active ? 'var(--folio-accent)' : 'var(--folio-bg)',
    color: active ? 'var(--folio-accent-contrast, white)' : 'var(--folio-ink)',
    fontSize: 12,
    cursor: 'pointer',
  };
}
