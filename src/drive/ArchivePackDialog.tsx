import React, { useState } from 'react';
import { t } from '../i18n/instance';
import { PACK_FORMATS, SINGLE_PACK_FORMATS } from './model';

export interface PackSubmitPayload {
  name: string;
  format: string;
  password: string;
  level: number;
  comment: string;
  encryptNames: boolean;
  volumeMb: number | null;
  eachSeparate: boolean;
  moveToArchive: boolean;
}

interface ArchivePackDialogProps {
  defaultName: string;
  sourceCount: number;
  singleFileAllowed: boolean;
  isDesktop: boolean;
  onPack: (payload: PackSubmitPayload) => void;
  onClose: () => void;
}

export const ArchivePackDialog: React.FC<ArchivePackDialogProps> = ({
  defaultName,
  sourceCount,
  singleFileAllowed,
  isDesktop,
  onPack,
  onClose,
}) => {
  const [name, setName] = useState(defaultName);
  const [format, setFormat] = useState('zip');
  const [level, setLevel] = useState(6);
  const [password, setPassword] = useState('');
  const [comment, setComment] = useState('');
  const [encryptNames, setEncryptNames] = useState(false);
  const [volumeMb, setVolumeMb] = useState('');
  const [eachSeparate, setEachSeparate] = useState(false);
  const [moveToArchive, setMoveToArchive] = useState(false);

  const formats = isDesktop
    ? [...PACK_FORMATS, ...(singleFileAllowed ? SINGLE_PACK_FORMATS : [])]
    : ['zip', 'tar', 'tar.gz'];

  const supportsPassword = isDesktop && (format === 'zip' || format === '7z');
  const supportsComment = isDesktop && format === 'zip';
  const supportsEncryptNames = isDesktop && format === '7z' && Boolean(password.trim());

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const vol = volumeMb.trim() ? Number(volumeMb) : null;
    onPack({
      name: name.trim() || defaultName,
      format,
      password: supportsPassword ? password : '',
      level,
      comment: supportsComment ? comment : '',
      encryptNames: supportsEncryptNames && encryptNames,
      volumeMb: vol && vol > 0 ? vol : null,
      eachSeparate: sourceCount > 1 && eachSeparate,
      moveToArchive,
    });
  };

  return (
    <div
      data-testid="drive-pack-dialog"
      style={{ position: 'fixed', inset: 0, background: 'rgba(15, 23, 42, 0.35)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 90 }}
    >
      <form
        onSubmit={submit}
        style={{ width: 480, maxWidth: '94vw', background: 'var(--folio-panel, var(--folio-bg))', border: '1px solid var(--folio-border)', borderRadius: 8, padding: 16, display: 'flex', flexDirection: 'column', gap: 8, fontSize: 12 }}
      >
        <h3 style={{ margin: 0, fontSize: 15 }}>{t('drive.saveArchive')} (Alt+F5)</h3>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 130px', gap: 8 }}>
          <label>
            {t('drive.packName')}
            <input data-testid="drive-pack-name" value={name} onChange={(e) => setName(e.target.value)} disabled={eachSeparate} style={inp} />
          </label>
          <label>
            {t('drive.packFormat')}
            <select data-testid="drive-pack-format" value={format} onChange={(e) => setFormat(e.target.value)} style={inp}>
              {formats.map((f) => <option key={f} value={f}>{f}</option>)}
            </select>
          </label>
        </div>
        {isDesktop && (
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            <label>
              {t('drive.compressionLevel')}
              <select data-testid="drive-pack-level" value={level} onChange={(e) => setLevel(Number(e.target.value))} style={inp}>
                <option value={0}>0 — {t('drive.levelStore')}</option>
                <option value={1}>1 — {t('drive.levelFastest')}</option>
                <option value={3}>3 — {t('drive.levelFast')}</option>
                <option value={6}>6 — {t('drive.levelNormal')}</option>
                <option value={9}>9 — {t('drive.levelMax')}</option>
              </select>
            </label>
            <label>
              {t('drive.splitVolumesMb')}
              <input type="number" min={0} step="any" data-testid="drive-pack-volume" value={volumeMb} onChange={(e) => setVolumeMb(e.target.value)} placeholder="—" style={inp} />
            </label>
          </div>
        )}
        {!isDesktop && (format === 'zip' || format === '7z') && (
          <div data-testid="drive-pack-password-note" style={{ fontSize: 11, color: 'var(--folio-ink-muted)' }}>
            {t('drive.packPasswordDesktopOnly')}
          </div>
        )}
        {supportsPassword && (
          <label>
            {t('drive.packPasswordOptional')}
            <input type="password" data-testid="drive-pack-password" value={password} onChange={(e) => setPassword(e.target.value)} style={inp} />
          </label>
        )}
        {supportsEncryptNames && (
          <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <input type="checkbox" checked={encryptNames} onChange={(e) => setEncryptNames(e.target.checked)} />
            {t('drive.encryptFileNames')}
          </label>
        )}
        {supportsComment && (
          <label>
            {t('drive.archiveComment')}
            <input data-testid="drive-pack-comment" value={comment} onChange={(e) => setComment(e.target.value)} style={inp} />
          </label>
        )}
        {sourceCount > 1 && (
          <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <input type="checkbox" data-testid="drive-pack-each" checked={eachSeparate} onChange={(e) => setEachSeparate(e.target.checked)} />
            {t('drive.packEachSeparate')}
          </label>
        )}
        <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <input type="checkbox" data-testid="drive-pack-move" checked={moveToArchive} onChange={(e) => setMoveToArchive(e.target.checked)} />
          {t('drive.moveToArchive')}
        </label>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 6 }}>
          <button type="button" onClick={onClose} style={qBtn}>{t('drive.cancel')}</button>
          <button type="submit" data-testid="drive-pack-submit" style={pBtn}>{t('drive.packSave')}</button>
        </div>
      </form>
    </div>
  );
};

const inp: React.CSSProperties = { width: '100%', padding: '4px 8px', borderRadius: 4, border: '1px solid var(--folio-border)', background: 'var(--folio-bg)', color: 'var(--folio-ink)', fontSize: 12, marginTop: 2 };
const qBtn: React.CSSProperties = { padding: '4px 10px', borderRadius: 4, border: '1px solid var(--folio-border)', background: 'var(--folio-bg)', color: 'var(--folio-ink)', fontSize: 12, cursor: 'pointer' };
const pBtn: React.CSSProperties = { ...qBtn, background: 'var(--folio-accent)', color: 'var(--folio-accent-contrast, white)', borderColor: 'var(--folio-accent)' };
