import React, { useEffect, useState } from 'react';
import { useLatest } from './useLatest';
import { t } from '../i18n/instance';
import { decodeText, detectEncoding, encodeText, TEXT_ENCODINGS, type TextEncoding } from './encoding';

interface TextEditorModalProps {
  name: string;
  fullPath: string;
  initialBytes: Uint8Array;
  onSave: (bytes: Uint8Array) => Promise<void>;
  onOpenInFolio?: () => void;
  onClose: () => void;
}

export const TextEditorModal: React.FC<TextEditorModalProps> = ({
  name,
  fullPath,
  initialBytes,
  onSave,
  onOpenInFolio,
  onClose,
}) => {
  const [encoding, setEncoding] = useState<TextEncoding>(() => detectEncoding(initialBytes));
  const [text, setText] = useState<string>(() => decodeText(initialBytes, detectEncoding(initialBytes)));
  const [dirty, setDirty] = useState(false);
  const [wordWrap, setWordWrap] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    try {
      const encoded = encodeText(text, encoding);
      await onSave(encoded);
      setDirty(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const latest = useLatest({ handleSave, onClose });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void latest.current.handleSave();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        if (!dirty || window.confirm(t('drive.unsavedCloseConfirm'))) {
          latest.current.onClose();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [text, encoding, dirty, latest]);

  return (
    <div
      data-testid="drive-text-editor"
      style={{ position: 'fixed', inset: 0, background: 'rgba(15, 23, 42, 0.48)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 95 }}
    >
      <div style={{ width: '90vw', height: '86vh', maxWidth: 1100, background: 'var(--folio-panel, var(--folio-bg))', border: '1px solid var(--folio-border)', borderRadius: 8, padding: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', borderBottom: '1px solid var(--folio-border-light)', paddingBottom: 8 }}>
          <strong style={{ fontSize: 13 }}>{name}{dirty ? ' *' : ''}</strong>
          <span style={{ fontSize: 11, color: 'var(--folio-ink-muted)', fontFamily: 'monospace' }}>{fullPath}</span>
          <select
            data-testid="drive-editor-encoding"
            value={encoding}
            onChange={(e) => {
              const next = e.target.value as TextEncoding;
              setEncoding(next);
              if (!dirty) setText(decodeText(initialBytes, next));
            }}
            style={selStyle}
          >
            {TEXT_ENCODINGS.map((enc) => (
              <option key={enc.id} value={enc.id}>{enc.label}</option>
            ))}
          </select>
          <label style={{ fontSize: 11, display: 'flex', alignItems: 'center', gap: 4 }}>
            <input type="checkbox" checked={wordWrap} onChange={(e) => setWordWrap(e.target.checked)} />
            {t('drive.wordWrap')}
          </label>
          <div style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>
            {onOpenInFolio && (
              <button type="button" onClick={onOpenInFolio} style={qBtn}>{t('drive.openInFolio')}</button>
            )}
            <button type="button" data-testid="drive-editor-save" disabled={saving || !dirty} onClick={() => void handleSave()} style={pBtn}>
              {saving ? t('drive.loading') : `Ctrl+S · ${t('drive.packSave')}`}
            </button>
            <button
              type="button"
              onClick={() => {
                if (!dirty || window.confirm(t('drive.unsavedCloseConfirm'))) onClose();
              }}
              style={qBtn}
            >
              {t('drive.close')}
            </button>
          </div>
        </div>
        {error && <div style={{ fontSize: 12, color: 'var(--folio-danger, #dc2626)' }}>{error}</div>}
        <textarea
          data-testid="drive-editor-textarea"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setDirty(true);
          }}
          wrap={wordWrap ? 'soft' : 'off'}
          style={{
            flex: 1,
            minHeight: 0,
            width: '100%',
            resize: 'none',
            padding: 10,
            borderRadius: 4,
            border: '1px solid var(--folio-border)',
            background: 'var(--folio-bg)',
            color: 'var(--folio-ink)',
            fontFamily: 'monospace',
            fontSize: 12,
            lineHeight: 1.5,
          }}
        />
      </div>
    </div>
  );
};

const selStyle: React.CSSProperties = { padding: '3px 6px', borderRadius: 4, border: '1px solid var(--folio-border)', background: 'var(--folio-bg)', color: 'var(--folio-ink)', fontSize: 11 };
const qBtn: React.CSSProperties = { padding: '4px 10px', borderRadius: 4, border: '1px solid var(--folio-border)', background: 'var(--folio-bg)', color: 'var(--folio-ink)', fontSize: 12, cursor: 'pointer' };
const pBtn: React.CSSProperties = { ...qBtn, background: 'var(--folio-accent)', color: 'var(--folio-accent-contrast, white)', borderColor: 'var(--folio-accent)' };
