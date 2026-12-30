import React, { useState } from 'react';
import { t } from '../i18n/instance';
import type { PlatformAdapter } from '../platform/types';
import { formatBytes, joinPath } from './model';

interface DuplicateGroup {
  sha256: string;
  size: number;
  paths: string[];
}

interface DuplicateFinderDialogProps {
  controller: PlatformAdapter;
  rootPath: string;
  onDeletePaths: (paths: string[]) => Promise<void>;
  onClose: () => void;
}

export const DuplicateFinderDialog: React.FC<DuplicateFinderDialogProps> = ({
  controller,
  rootPath,
  onDeletePaths,
  onClose,
}) => {
  const [scanning, setScanning] = useState(false);
  const [groups, setGroups] = useState<DuplicateGroup[]>([]);
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [scanned, setScanned] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const scan = async () => {
    if (!rootPath || !controller.driveBranchList) return;
    setScanning(true);
    setError(null);
    try {
      const files = await controller.driveBranchList(rootPath);
      const bySize = new Map<number, string[]>();
      for (const f of files) {
        if (f.directory || f.size == null) continue;
        const full = joinPath(rootPath, f.name);
        const list = bySize.get(f.size) || [];
        list.push(full);
        bySize.set(f.size, list);
      }
      const found: DuplicateGroup[] = [];
      for (const [size, paths] of bySize) {
        if (paths.length < 2) continue;
        const byHash = new Map<string, string[]>();
        for (const p of paths) {
          try {
            const sum = await controller.driveChecksum(p);
            const list = byHash.get(sum.sha256) || [];
            list.push(p);
            byHash.set(sum.sha256, list);
          } catch {
            // skip unreadable
          }
        }
        for (const [sha256, dupPaths] of byHash) {
          if (dupPaths.length >= 2) {
            found.push({ sha256, size, paths: dupPaths });
          }
        }
      }
      setGroups(found);
      setScanned(true);
      const initialSel: Record<string, boolean> = {};
      for (const g of found) {
        for (let i = 1; i < g.paths.length; i += 1) {
          initialSel[g.paths[i]] = true;
        }
      }
      setSelected(initialSel);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setScanning(false);
    }
  };

  const checkedPaths = Object.entries(selected).filter(([, v]) => v).map(([k]) => k);

  return (
    <div
      data-testid="drive-duplicates-dialog"
      style={{ position: 'fixed', inset: 0, background: 'rgba(15, 23, 42, 0.35)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 90 }}
    >
      <div style={{ width: 600, maxWidth: '94vw', maxHeight: '84vh', display: 'flex', flexDirection: 'column', gap: 10, background: 'var(--folio-panel, var(--folio-bg))', border: '1px solid var(--folio-border)', borderRadius: 8, padding: 14 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <strong style={{ fontSize: 14 }}>{t('drive.duplicateFinder')} — {rootPath}</strong>
          <div style={{ display: 'flex', gap: 6 }}>
            <button type="button" data-testid="drive-dup-scan" disabled={scanning} onClick={() => void scan()} style={pBtn}>
              {scanning ? t('drive.loading') : t('drive.scanDuplicates')}
            </button>
            <button type="button" onClick={onClose} style={qBtn}>{t('drive.close')}</button>
          </div>
        </div>
        {error && <div style={{ fontSize: 12, color: 'var(--folio-danger, #dc2626)' }}>{error}</div>}
        <div style={{ flex: 1, minHeight: 140, overflow: 'auto', border: '1px solid var(--folio-border)', borderRadius: 4, padding: 6 }}>
          {!scanned ? (
            <div style={{ fontSize: 12, color: 'var(--folio-ink-muted)' }}>{t('drive.duplicateHint')}</div>
          ) : !groups.length ? (
            <div style={{ fontSize: 12, color: 'var(--folio-ink-muted)' }}>{t('drive.noDuplicates')}</div>
          ) : (
            groups.map((g) => (
              <div key={g.sha256} style={{ marginBottom: 10, paddingBottom: 6, borderBottom: '1px solid var(--folio-border-light)' }}>
                <div style={{ fontSize: 11, fontFamily: 'monospace', color: 'var(--folio-ink-muted)', marginBottom: 4 }}>
                  {formatBytes(g.size)} · SHA-256: {g.sha256.slice(0, 16)}…
                </div>
                {g.paths.map((p) => (
                  <label key={p} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, marginBottom: 2 }}>
                    <input
                      type="checkbox"
                      checked={Boolean(selected[p])}
                      onChange={(e) => setSelected((prev) => ({ ...prev, [p]: e.target.checked }))}
                    />
                    <span style={{ wordBreak: 'break-all' }}>{p}</span>
                  </label>
                ))}
              </div>
            ))
          )}
        </div>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button
            type="button"
            data-testid="drive-dup-delete"
            disabled={!checkedPaths.length}
            onClick={() => {
              void onDeletePaths(checkedPaths).then(() => {
                setGroups((prev) => prev.map((g) => ({ ...g, paths: g.paths.filter((p) => !selected[p]) })).filter((g) => g.paths.length >= 2));
                setSelected({});
              });
            }}
            style={pBtn}
          >
            {t('drive.delete')} ({checkedPaths.length})
          </button>
        </div>
      </div>
    </div>
  );
};

const qBtn: React.CSSProperties = { padding: '4px 10px', borderRadius: 4, border: '1px solid var(--folio-border)', background: 'var(--folio-bg)', color: 'var(--folio-ink)', fontSize: 12, cursor: 'pointer' };
const pBtn: React.CSSProperties = { ...qBtn, background: 'var(--folio-accent)', color: 'var(--folio-accent-contrast, white)', borderColor: 'var(--folio-accent)' };
