import React, { useState } from 'react';
import { t } from '../i18n';
import {
  computeChecksum,
  formatChecksumFile,
  parseChecksumFile,
  type ChecksumFormat,
  type ChecksumVerifyResult,
} from './checksums';
import { DRIVE_OPEN_LIMIT, joinPath } from './model';

export interface ChecksumFileDialogProps {
  mode: 'create' | 'verify';
  basePath: string;
  fileNames: string[];
  initialFormat?: ChecksumFormat;
  verifyFileName?: string;
  readFile: (fullPath: string, maxBytes: number) => Promise<Uint8Array>;
  writeFile?: (fullPath: string, bytes: Uint8Array) => Promise<void>;
  onSaved?: () => void;
  onClose: () => void;
}

export const ChecksumFileDialog: React.FC<ChecksumFileDialogProps> = ({
  mode,
  basePath,
  fileNames,
  initialFormat = 'sha256',
  verifyFileName,
  readFile,
  writeFile,
  onSaved,
  onClose,
}) => {
  const [format, setFormat] = useState<ChecksumFormat>(initialFormat);
  const [outName, setOutName] = useState(() => `checksums.${initialFormat}`);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [createdText, setCreatedText] = useState<string | null>(null);
  const [verifyResults, setVerifyResults] = useState<ChecksumVerifyResult[] | null>(null);

  const handleFormatChange = (next: ChecksumFormat) => {
    setFormat(next);
    setOutName((prev) => prev.replace(/\.(sfv|md5|sha1|sha256)$/i, `.${next}`));
  };

  const handleCreate = async () => {
    if (fileNames.length === 0) return;
    setBusy(true);
    setError(null);
    try {
      const results: Array<{ filename: string; hash: string }> = [];
      for (const name of fileNames) {
        const bytes = await readFile(joinPath(basePath, name), DRIVE_OPEN_LIMIT);
        const hash = await computeChecksum(bytes, format);
        results.push({ filename: name, hash });
      }
      const text = formatChecksumFile(results, format);
      setCreatedText(text);
      const encoded = new TextEncoder().encode(text);
      if (writeFile) {
        await writeFile(joinPath(basePath, outName.trim() || `checksums.${format}`), encoded);
        onSaved?.();
      } else {
        const blob = new Blob([encoded], { type: 'text/plain;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = outName.trim() || `checksums.${format}`;
        a.click();
        URL.revokeObjectURL(url);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleVerify = async () => {
    if (!verifyFileName) return;
    setBusy(true);
    setError(null);
    try {
      const rawBytes = await readFile(joinPath(basePath, verifyFileName), DRIVE_OPEN_LIMIT);
      const text = new TextDecoder('utf-8').decode(rawBytes);
      const parsed = parseChecksumFile(text, format);
      const out: ChecksumVerifyResult[] = [];
      for (const entry of parsed) {
        try {
          const fileBytes = await readFile(joinPath(basePath, entry.filename), DRIVE_OPEN_LIMIT);
          const actual = await computeChecksum(fileBytes, format);
          const ok = actual.toLowerCase() === entry.expected.toLowerCase();
          out.push({
            filename: entry.filename,
            expected: entry.expected,
            actual,
            status: ok ? 'ok' : 'mismatch',
          });
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          out.push({
            filename: entry.filename,
            expected: entry.expected,
            actual: null,
            status: /not found|enoent|no such file/i.test(msg) ? 'missing' : 'error',
            error: msg,
          });
        }
      }
      setVerifyResults(out);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const okCount = verifyResults?.filter((r) => r.status === 'ok').length ?? 0;
  const badCount = verifyResults?.filter((r) => r.status !== 'ok').length ?? 0;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={mode === 'create' ? t('drive.checksumCreateTitle') : t('drive.checksumVerifyTitle')}
      data-testid="drive-checksum-file-dialog"
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(15, 23, 42, 0.45)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 110,
      }}
    >
      <div
        style={{
          width: 'min(640px, 94vw)',
          maxHeight: '82vh',
          background: 'var(--folio-panel)',
          color: 'var(--folio-ink)',
          border: '1px solid var(--folio-border)',
          borderRadius: 10,
          padding: 16,
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <strong>
            {mode === 'create' ? t('drive.checksumCreateTitle') : `${t('drive.checksumVerifyTitle')}: ${verifyFileName ?? ''}`}
          </strong>
          <button type="button" onClick={onClose}>{t('common.close')}</button>
        </div>

        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <label style={{ fontSize: 12 }}>
            {t('drive.checksumFormat')}:{' '}
            <select
              data-testid="drive-checksum-format"
              value={format}
              onChange={(e) => handleFormatChange(e.target.value as ChecksumFormat)}
            >
              <option value="sfv">CRC32 (.sfv)</option>
              <option value="md5">MD5 (.md5)</option>
              <option value="sha1">SHA-1 (.sha1)</option>
              <option value="sha256">SHA-256 (.sha256)</option>
            </select>
          </label>
          {mode === 'create' && (
            <input
              type="text"
              data-testid="drive-checksum-outname"
              value={outName}
              onChange={(e) => setOutName(e.target.value)}
              style={{ flex: 1, minWidth: 160, padding: '4px 8px' }}
            />
          )}
          <button
            type="button"
            data-testid="drive-checksum-run"
            disabled={busy}
            onClick={() => void (mode === 'create' ? handleCreate() : handleVerify())}
          >
            {busy ? t('drive.loading') : mode === 'create' ? t('drive.create') : t('drive.checksumVerifyRun')}
          </button>
        </div>

        {error && <div style={{ color: '#dc2626', fontSize: 12 }}>{error}</div>}

        {createdText && (
          <pre
            data-testid="drive-checksum-output"
            style={{
              maxHeight: 240,
              overflow: 'auto',
              fontSize: 11,
              fontFamily: 'monospace',
              background: 'var(--folio-bg)',
              border: '1px solid var(--folio-border)',
              borderRadius: 6,
              padding: 8,
            }}
          >
            {createdText}
          </pre>
        )}

        {verifyResults && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, overflow: 'auto', maxHeight: 300 }}>
            <div style={{ fontSize: 12, fontWeight: 600 }} data-testid="drive-checksum-summary">
              OK: {okCount} · Failed: {badCount}
            </div>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
              <thead>
                <tr style={{ textAlign: 'left', borderBottom: '1px solid var(--folio-border)' }}>
                  <th style={{ padding: '4px 6px' }}>{t('drive.name')}</th>
                  <th style={{ padding: '4px 6px' }}>Status</th>
                </tr>
              </thead>
              <tbody>
                {verifyResults.map((row) => (
                  <tr key={row.filename} style={{ borderBottom: '1px solid var(--folio-border)' }}>
                    <td style={{ padding: '4px 6px', fontFamily: 'monospace' }}>{row.filename}</td>
                    <td
                      style={{
                        padding: '4px 6px',
                        fontWeight: 600,
                        color: row.status === 'ok' ? '#15803d' : '#dc2626',
                      }}
                    >
                      {row.status.toUpperCase()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
