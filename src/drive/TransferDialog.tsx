import React, { useEffect, useState } from 'react';
import { t } from '../i18n/instance';

export interface TransferOptions {
  targetDir: string;
  mask: string;
  verify: boolean;
  queue: boolean;
}

interface TransferDialogProps {
  kind: 'copy' | 'move';
  count: number;
  defaultTarget: string;
  onConfirm: (opts: TransferOptions) => void;
  onClose: () => void;
}

export const TransferDialog: React.FC<TransferDialogProps> = ({
  kind,
  count,
  defaultTarget,
  onConfirm,
  onClose,
}) => {
  const [targetDir, setTargetDir] = useState(defaultTarget);
  const [mask, setMask] = useState('*');
  const [verify, setVerify] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'F2') {
        e.preventDefault();
        if (targetDir.trim()) {
          onConfirm({ targetDir: targetDir.trim(), mask: mask.trim() || '*', verify, queue: true });
        }
      } else if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [targetDir, mask, verify, onConfirm, onClose]);

  const submit = (queue: boolean) => {
    if (!targetDir.trim()) return;
    onConfirm({ targetDir: targetDir.trim(), mask: mask.trim() || '*', verify, queue });
  };

  return (
    <div
      data-testid="drive-transfer-dialog"
      style={{ position: 'fixed', inset: 0, background: 'rgba(15, 23, 42, 0.35)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 90 }}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit(false);
        }}
        style={{ width: 460, maxWidth: '92vw', background: 'var(--folio-panel, var(--folio-bg))', border: '1px solid var(--folio-border)', borderRadius: 8, padding: 16 }}
      >
        <h3 style={{ margin: '0 0 10px', fontSize: 15 }}>
          {kind === 'copy' ? t('drive.copy') : t('drive.move')} ({count})
        </h3>
        <label style={{ display: 'block', fontSize: 12, marginBottom: 4 }}>{t('drive.targetFolder')}</label>
        <input
          autoFocus
          data-testid="drive-transfer-target"
          value={targetDir}
          onChange={(e) => setTargetDir(e.target.value)}
          style={inp}
        />
        <label style={{ display: 'block', fontSize: 12, marginTop: 8, marginBottom: 4 }}>{t('drive.fileMask')}</label>
        <input
          data-testid="drive-transfer-mask"
          value={mask}
          onChange={(e) => setMask(e.target.value)}
          placeholder="*"
          style={inp}
        />
        {kind === 'copy' && (
          <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, marginTop: 8 }}>
            <input type="checkbox" data-testid="drive-transfer-verify" checked={verify} onChange={(e) => setVerify(e.target.checked)} />
            {t('drive.verifyAfterCopy')}
          </label>
        )}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 14, flexWrap: 'wrap' }}>
          <button type="button" onClick={onClose} style={qBtn}>{t('drive.cancel')}</button>
          <button type="button" data-testid="drive-transfer-queue" onClick={() => submit(true)} style={qBtn}>
            F2 · {t('drive.queueJob')}
          </button>
          <button type="submit" data-testid="drive-transfer-ok" style={pBtn}>
            {kind === 'copy' ? t('drive.copy') : t('drive.move')}
          </button>
        </div>
      </form>
    </div>
  );
};

const inp: React.CSSProperties = { width: '100%', padding: '4px 8px', borderRadius: 4, border: '1px solid var(--folio-border)', background: 'var(--folio-bg)', color: 'var(--folio-ink)', fontSize: 12 };
const qBtn: React.CSSProperties = { padding: '4px 10px', borderRadius: 4, border: '1px solid var(--folio-border)', background: 'var(--folio-bg)', color: 'var(--folio-ink)', fontSize: 12, cursor: 'pointer' };
const pBtn: React.CSSProperties = { ...qBtn, background: 'var(--folio-accent)', color: 'var(--folio-accent-contrast, white)', borderColor: 'var(--folio-accent)' };
