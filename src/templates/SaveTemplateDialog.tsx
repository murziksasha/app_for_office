import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';

interface Props {
  initialName: string;
  onSave: (name: string) => void;
  onCancel: () => void;
}

export const SaveTemplateDialog: React.FC<Props> = ({ initialName, onSave, onCancel }) => {
  const { t } = useTranslation();
  const [name, setName] = useState(initialName);
  const submit = () => {
    if (name.trim()) onSave(name.trim());
  };
  return (
    <div
      role="dialog"
      aria-label={t('templates.saveAsTemplate')}
      data-testid="save-template-dialog"
      style={{ position: 'fixed', inset: 0, background: 'rgba(15, 23, 42, 0.35)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1200 }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') onCancel();
      }}
    >
      <div style={{ width: 380, background: 'var(--folio-panel)', border: '1px solid var(--folio-border)', borderRadius: 8, padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
        <strong style={{ fontSize: 14, color: 'var(--folio-ink)' }}>{t('templates.saveAsTemplate')}</strong>
        <label style={{ fontSize: 12, color: 'var(--folio-ink-muted)' }}>{t('templates.saveAsTemplatePrompt')}</label>
        <input
          data-testid="save-template-name"
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          onFocus={(e) => e.target.select()}
          onKeyDown={(e) => {
            if (e.key === 'Enter') submit();
          }}
          style={{ padding: '6px 8px', borderRadius: 4, border: '1px solid var(--folio-border)', background: 'var(--folio-bg)', color: 'var(--folio-ink)' }}
        />
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" onClick={onCancel} style={{ padding: '5px 12px', borderRadius: 4, border: '1px solid var(--folio-border)', background: 'var(--folio-bg)', color: 'var(--folio-ink)', cursor: 'pointer' }}>
            {t('templates.cancel')}
          </button>
          <button
            type="button"
            data-testid="save-template-confirm"
            disabled={!name.trim()}
            onClick={submit}
            style={{ padding: '5px 12px', borderRadius: 4, border: '1px solid var(--folio-teal)', background: 'var(--folio-teal)', color: 'var(--folio-accent-contrast, white)', cursor: 'pointer' }}
          >
            {t('templates.save')}
          </button>
        </div>
      </div>
    </div>
  );
};
