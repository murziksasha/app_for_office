import React, { useState } from 'react';
import { t } from '../i18n/instance';

interface ArchiveUnpackDialogProps {
  archiveNames: string[];
  defaultDest: string;
  onUnpack: (destDir: string, intoSeparateFolders: boolean, password?: string) => void;
  onClose: () => void;
}

export const ArchiveUnpackDialog: React.FC<ArchiveUnpackDialogProps> = ({
  archiveNames,
  defaultDest,
  onUnpack,
  onClose,
}) => {
  const [destDir, setDestDir] = useState(defaultDest);
  const [intoSeparateFolders, setIntoSeparateFolders] = useState(true);
  const [password, setPassword] = useState('');

  return (
    <div
      data-testid="drive-unpack-dialog"
      style={{ position: 'fixed', inset: 0, background: 'rgba(15, 23, 42, 0.35)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 90 }}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!destDir.trim()) return;
          onUnpack(destDir.trim(), intoSeparateFolders, password.trim() || undefined);
        }}
        style={{ width: 450, maxWidth: '94vw', background: 'var(--folio-panel, var(--folio-bg))', border: '1px solid var(--folio-border)', borderRadius: 8, padding: 16, display: 'flex', flexDirection: 'column', gap: 10, fontSize: 12 }}
      >
        <h3 style={{ margin: 0, fontSize: 15 }}>{t('drive.extract')} (Alt+F9)</h3>
        <div style={{ color: 'var(--folio-ink-muted)', wordBreak: 'break-all' }}>{archiveNames.join(', ')}</div>
        <label>
          {t('drive.targetFolder')}
          <input data-testid="drive-unpack-dest" value={destDir} onChange={(e) => setDestDir(e.target.value)} style={inp} />
        </label>
        <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <input type="checkbox" data-testid="drive-unpack-separate" checked={intoSeparateFolders} onChange={(e) => setIntoSeparateFolders(e.target.checked)} />
          {t('drive.unpackSeparateFolder')}
        </label>
        <label>
          {t('drive.passwordLabel')}
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} style={inp} />
        </label>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" onClick={onClose} style={qBtn}>{t('drive.cancel')}</button>
          <button type="submit" data-testid="drive-unpack-submit" style={pBtn}>{t('drive.extract')}</button>
        </div>
      </form>
    </div>
  );
};

const inp: React.CSSProperties = { width: '100%', padding: '4px 8px', borderRadius: 4, border: '1px solid var(--folio-border)', background: 'var(--folio-bg)', color: 'var(--folio-ink)', fontSize: 12, marginTop: 2 };
const qBtn: React.CSSProperties = { padding: '4px 10px', borderRadius: 4, border: '1px solid var(--folio-border)', background: 'var(--folio-bg)', color: 'var(--folio-ink)', fontSize: 12, cursor: 'pointer' };
const pBtn: React.CSSProperties = { ...qBtn, background: 'var(--folio-accent)', color: 'var(--folio-accent-contrast, white)', borderColor: 'var(--folio-accent)' };
