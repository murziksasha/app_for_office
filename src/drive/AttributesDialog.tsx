import React, { useState } from 'react';
import { t } from '../i18n/instance';

interface AttributesDialogProps {
  count: number;
  initialReadOnly: boolean;
  initialModifiedMs: number | null;
  onApply: (readOnly: boolean | null, modifiedMs: number | null) => void;
  onClose: () => void;
}

export const AttributesDialog: React.FC<AttributesDialogProps> = ({
  count,
  initialReadOnly,
  initialModifiedMs,
  onApply,
  onClose,
}) => {
  const [changeReadOnly, setChangeReadOnly] = useState(false);
  const [readOnly, setReadOnly] = useState(initialReadOnly);
  const [changeDate, setChangeDate] = useState(false);
  const defaultIso = initialModifiedMs ? new Date(initialModifiedMs).toISOString().slice(0, 16) : new Date().toISOString().slice(0, 16);
  const [dateValue, setDateValue] = useState(defaultIso);

  const submit = () => {
    const ro = changeReadOnly ? readOnly : null;
    const ms = changeDate && dateValue ? new Date(dateValue).getTime() : null;
    onApply(ro, Number.isFinite(ms as number) ? ms : null);
  };

  return (
    <div
      data-testid="drive-attributes-dialog"
      style={{ position: 'fixed', inset: 0, background: 'rgba(15, 23, 42, 0.35)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 90 }}
    >
      <div style={{ width: 400, maxWidth: '92vw', background: 'var(--folio-panel, var(--folio-bg))', border: '1px solid var(--folio-border)', borderRadius: 8, padding: 16 }}>
        <h3 style={{ margin: '0 0 10px', fontSize: 15 }}>{t('drive.changeAttributesTitle')} ({count})</h3>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, fontSize: 12, marginBottom: 14 }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <input type="checkbox" checked={changeReadOnly} onChange={(e) => setChangeReadOnly(e.target.checked)} />
            {t('drive.setReadOnly')}
          </label>
          {changeReadOnly && (
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, paddingLeft: 20 }}>
              <input type="checkbox" data-testid="drive-attr-readonly" checked={readOnly} onChange={(e) => setReadOnly(e.target.checked)} />
              {t('drive.attrReadOnly')}
            </label>
          )}
          <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <input type="checkbox" checked={changeDate} onChange={(e) => setChangeDate(e.target.checked)} />
            {t('drive.setTimestamp')}
          </label>
          {changeDate && (
            <input
              type="datetime-local"
              data-testid="drive-attr-date"
              value={dateValue}
              onChange={(e) => setDateValue(e.target.value)}
              style={{ padding: '4px 8px', borderRadius: 4, border: '1px solid var(--folio-border)', background: 'var(--folio-bg)', color: 'var(--folio-ink)', fontSize: 12 }}
            />
          )}
        </div>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" onClick={onClose} style={qBtn}>{t('drive.cancel')}</button>
          <button type="button" data-testid="drive-attr-apply" disabled={!changeReadOnly && !changeDate} onClick={submit} style={pBtn}>{t('drive.apply')}</button>
        </div>
      </div>
    </div>
  );
};

const qBtn: React.CSSProperties = { padding: '4px 10px', borderRadius: 4, border: '1px solid var(--folio-border)', background: 'var(--folio-bg)', color: 'var(--folio-ink)', fontSize: 12, cursor: 'pointer' };
const pBtn: React.CSSProperties = { ...qBtn, background: 'var(--folio-accent)', color: 'var(--folio-accent-contrast, white)', borderColor: 'var(--folio-accent)' };
