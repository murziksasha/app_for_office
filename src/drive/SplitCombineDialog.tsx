import React, { useState } from 'react';
import { t } from '../i18n/instance';

interface SplitCombineDialogProps {
  mode: 'split' | 'combine';
  sourceNames: string[];
  defaultDest: string;
  onSplit: (destDir: string, chunkBytes: number) => void;
  onCombine: (destPath: string) => void;
  onClose: () => void;
}

export const SplitCombineDialog: React.FC<SplitCombineDialogProps> = ({
  mode,
  sourceNames,
  defaultDest,
  onSplit,
  onCombine,
  onClose,
}) => {
  const [dest, setDest] = useState(defaultDest);
  const [chunkSize, setChunkSize] = useState('1024');
  const [unit, setUnit] = useState<'KB' | 'MB'>('KB');

  const submit = () => {
    if (mode === 'split') {
      const n = Math.max(1, Number(chunkSize) || 1);
      const mult = unit === 'MB' ? 1024 * 1024 : 1024;
      onSplit(dest.trim(), n * mult);
    } else {
      onCombine(dest.trim());
    }
  };

  return (
    <div
      data-testid="drive-split-combine-dialog"
      style={{ position: 'fixed', inset: 0, background: 'rgba(15, 23, 42, 0.35)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 90 }}
    >
      <div style={{ width: 440, maxWidth: '92vw', background: 'var(--folio-panel, var(--folio-bg))', border: '1px solid var(--folio-border)', borderRadius: 8, padding: 16 }}>
        <h3 style={{ margin: '0 0 10px', fontSize: 15 }}>
          {mode === 'split' ? t('drive.splitFile') : t('drive.combineFiles')}
        </h3>
        <div style={{ fontSize: 12, color: 'var(--folio-ink-muted)', marginBottom: 10 }}>
          {sourceNames.join(', ')}
        </div>
        <label style={{ display: 'block', fontSize: 12, marginBottom: 4 }}>
          {mode === 'split' ? t('drive.targetFolder') : t('drive.outputFilePath')}
        </label>
        <input
          data-testid="drive-split-dest"
          value={dest}
          onChange={(e) => setDest(e.target.value)}
          style={{ width: '100%', padding: '4px 8px', borderRadius: 4, border: '1px solid var(--folio-border)', background: 'var(--folio-bg)', color: 'var(--folio-ink)', fontSize: 12, marginBottom: 10 }}
        />
        {mode === 'split' && (
          <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginBottom: 12 }}>
            <label style={{ fontSize: 12 }}>{t('drive.chunkSize')}:</label>
            <input
              type="number"
              min={1}
              data-testid="drive-split-chunk"
              value={chunkSize}
              onChange={(e) => setChunkSize(e.target.value)}
              style={{ width: 100, padding: '4px 8px', borderRadius: 4, border: '1px solid var(--folio-border)', background: 'var(--folio-bg)', color: 'var(--folio-ink)', fontSize: 12 }}
            />
            <select value={unit} onChange={(e) => setUnit(e.target.value as 'KB' | 'MB')} style={{ padding: '4px 8px', borderRadius: 4, border: '1px solid var(--folio-border)', background: 'var(--folio-bg)', color: 'var(--folio-ink)', fontSize: 12 }}>
              <option value="KB">KB</option>
              <option value="MB">MB</option>
            </select>
          </div>
        )}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" onClick={onClose} style={qBtn}>{t('drive.cancel')}</button>
          <button type="button" data-testid="drive-split-submit" disabled={!dest.trim()} onClick={submit} style={pBtn}>{t('drive.apply')}</button>
        </div>
      </div>
    </div>
  );
};

const qBtn: React.CSSProperties = { padding: '4px 10px', borderRadius: 4, border: '1px solid var(--folio-border)', background: 'var(--folio-bg)', color: 'var(--folio-ink)', fontSize: 12, cursor: 'pointer' };
const pBtn: React.CSSProperties = { ...qBtn, background: 'var(--folio-accent)', color: 'var(--folio-accent-contrast, white)', borderColor: 'var(--folio-accent)' };
