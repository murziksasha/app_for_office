import React, { useEffect, useState } from 'react';
import { useLatest } from './useLatest';
import { t } from '../i18n/instance';
import type { NetworkShareInfo, PlatformAdapter } from '../platform/types';

interface NetworkDialogProps {
  controller: PlatformAdapter;
  onOpenUnc: (uncPath: string) => void;
  onClose: () => void;
}

export const NetworkDialog: React.FC<NetworkDialogProps> = ({
  controller,
  onOpenUnc,
  onClose,
}) => {
  const [shares, setShares] = useState<NetworkShareInfo[]>([]);
  const [uncInput, setUncInput] = useState('\\\\');
  const [mapLetter, setMapLetter] = useState('Z:');
  const [status, setStatus] = useState<string | null>(null);

  const refresh = () => {
    if (!controller.driveNetListShares) return;
    void controller.driveNetListShares().then(setShares).catch((e) => setStatus(String(e)));
  };

  const latestRefresh = useLatest(refresh);

  useEffect(() => {
    latestRefresh.current();
  }, [controller, latestRefresh]);

  return (
    <div
      data-testid="drive-network-dialog"
      style={{ position: 'fixed', inset: 0, background: 'rgba(15, 23, 42, 0.35)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 90 }}
    >
      <div style={{ width: 520, maxWidth: '94vw', background: 'var(--folio-panel, var(--folio-bg))', border: '1px solid var(--folio-border)', borderRadius: 8, padding: 16, display: 'flex', flexDirection: 'column', gap: 10, fontSize: 12 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <strong style={{ fontSize: 14 }}>{t('drive.networkNeighborhood')}</strong>
          <button type="button" onClick={onClose} style={qBtn}>{t('drive.close')}</button>
        </div>
        <div style={{ display: 'flex', gap: 6 }}>
          <input
            data-testid="drive-unc-input"
            value={uncInput}
            onChange={(e) => setUncInput(e.target.value)}
            placeholder="\\server\share"
            style={{ ...inp, flex: 1 }}
          />
          <button type="button" data-testid="drive-unc-open" onClick={() => { if (uncInput.trim()) { onOpenUnc(uncInput.trim()); onClose(); } }} style={pBtn}>
            {t('drive.open')}
          </button>
        </div>
        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <input value={mapLetter} onChange={(e) => setMapLetter(e.target.value)} style={{ ...inp, width: 64 }} placeholder="Z:" />
          <button
            type="button"
            onClick={() => {
              if (!controller.driveNetMapDrive) return;
              void controller.driveNetMapDrive(mapLetter, uncInput).then(() => { setStatus('Mapped.'); refresh(); }).catch((e) => setStatus(String(e)));
            }}
            style={qBtn}
          >
            {t('drive.mapDrive')}
          </button>
          <button
            type="button"
            onClick={() => {
              if (!controller.driveNetUnmapDrive) return;
              void controller.driveNetUnmapDrive(mapLetter).then(() => { setStatus('Disconnected.'); refresh(); }).catch((e) => setStatus(String(e)));
            }}
            style={qBtn}
          >
            {t('drive.unmapDrive')}
          </button>
        </div>
        {status && <div style={{ fontSize: 11, color: 'var(--folio-ink-muted)' }}>{status}</div>}
        <div style={{ maxHeight: 200, overflow: 'auto', border: '1px solid var(--folio-border)', borderRadius: 4, padding: 6 }}>
          {!shares.length ? (
            <div style={{ color: 'var(--folio-ink-muted)' }}>{t('drive.noNetworkShares')}</div>
          ) : (
            shares.map((s) => (
              <button
                key={s.path}
                type="button"
                onClick={() => { onOpenUnc(s.path); onClose(); }}
                style={{ ...qBtn, display: 'block', width: '100%', textAlign: 'left', border: 'none', marginBottom: 2 }}
              >
                <strong>{s.path}</strong> {s.comment ? `— ${s.comment}` : ''} [{s.kind}]
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
};

const inp: React.CSSProperties = { padding: '4px 8px', borderRadius: 4, border: '1px solid var(--folio-border)', background: 'var(--folio-bg)', color: 'var(--folio-ink)', fontSize: 12 };
const qBtn: React.CSSProperties = { padding: '4px 10px', borderRadius: 4, border: '1px solid var(--folio-border)', background: 'var(--folio-bg)', color: 'var(--folio-ink)', fontSize: 12, cursor: 'pointer' };
const pBtn: React.CSSProperties = { ...qBtn, background: 'var(--folio-accent)', color: 'var(--folio-accent-contrast, white)', borderColor: 'var(--folio-accent)' };
