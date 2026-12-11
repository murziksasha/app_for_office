import React, { useMemo, useState } from 'react';
import { t } from '../i18n/instance';

export interface BatchRenamePattern {
  find: string;
  replace: string;
  useRegex: boolean;
  prefix: string;
  suffix: string;
  startNumber: number;
}

export function buildBatchRenamePlan(
  names: string[],
  existingNames: string[],
  pattern: BatchRenamePattern,
): Array<{ from: string; to: string; conflict: boolean }> {
  const existingSet = new Set(existingNames.map((n) => n.toLowerCase()));
  const selectedSet = new Set(names.map((n) => n.toLowerCase()));
  const seenTargets = new Set<string>();

  let regex: RegExp | null = null;
  if (pattern.useRegex && pattern.find) {
    try {
      regex = new RegExp(pattern.find, 'g');
    } catch {
      regex = null;
    }
  }

  return names.map((name, idx) => {
    const dot = name.lastIndexOf('.');
    const hasExt = dot > 0;
    const stem = hasExt ? name.slice(0, dot) : name;
    const ext = hasExt ? name.slice(dot) : '';

    let nextStem = stem;
    if (pattern.find) {
      if (regex) {
        nextStem = nextStem.replace(regex, pattern.replace);
      } else if (!pattern.useRegex) {
        nextStem = nextStem.split(pattern.find).join(pattern.replace);
      }
    }

    const num = String(pattern.startNumber + idx);
    const applyNum = (s: string) => s.replace(/\{n\}/g, num);
    const nextName = `${applyNum(pattern.prefix)}${nextStem}${applyNum(pattern.suffix)}${ext}`.trim();
    const lower = nextName.toLowerCase();
    const duplicateTarget = seenTargets.has(lower);
    seenTargets.add(lower);
    const externalCollision = existingSet.has(lower) && !selectedSet.has(lower);
    const invalid = !nextName || nextName === '.' || nextName === '..' || /[\\/:*?"<>|]/.test(nextName);
    return {
      from: name,
      to: nextName,
      conflict: invalid || duplicateTarget || externalCollision,
    };
  });
}

export interface BatchRenameDialogProps {
  names: string[];
  existingNames: string[];
  onApply: (items: Array<{ from: string; to: string }>) => void;
  onClose: () => void;
}

export const BatchRenameDialog: React.FC<BatchRenameDialogProps> = ({
  names,
  existingNames,
  onApply,
  onClose,
}) => {
  const [find, setFind] = useState('');
  const [replace, setReplace] = useState('');
  const [useRegex, setUseRegex] = useState(false);
  const [prefix, setPrefix] = useState('');
  const [suffix, setSuffix] = useState('');
  const [startNumber, setStartNumber] = useState(1);

  const plan = useMemo(
    () => buildBatchRenamePlan(names, existingNames, { find, replace, useRegex, prefix, suffix, startNumber }),
    [names, existingNames, find, replace, useRegex, prefix, suffix, startNumber],
  );
  const hasConflict = plan.some((item) => item.conflict);
  const hasChanges = plan.some((item) => item.from !== item.to);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t('drive.batchRename')}
      data-testid="drive-batch-rename"
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(31, 35, 40, 0.35)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 80,
      }}
    >
      <div
        style={{
          width: 'min(560px, calc(100vw - 32px))',
          maxHeight: '85vh',
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
          background: 'var(--folio-panel)',
          color: 'var(--folio-ink)',
          border: '1px solid var(--folio-border)',
          borderRadius: 10,
          padding: 20,
        }}
      >
        <h2 style={{ fontSize: 16, margin: 0 }}>{t('drive.batchRename')}</h2>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
          <label style={labelStyle}>
            {t('drive.renameFind')}
            <input value={find} onChange={(e) => setFind(e.target.value)} style={inputStyle} />
          </label>
          <label style={labelStyle}>
            {t('drive.renameReplace')}
            <input value={replace} onChange={(e) => setReplace(e.target.value)} style={inputStyle} />
          </label>
          <label style={labelStyle}>
            {t('drive.renamePrefix')}
            <input value={prefix} onChange={(e) => setPrefix(e.target.value)} placeholder="{n}_" style={inputStyle} />
          </label>
          <label style={labelStyle}>
            {t('drive.renameSuffix')}
            <input value={suffix} onChange={(e) => setSuffix(e.target.value)} placeholder="_{n}" style={inputStyle} />
          </label>
        </div>

        <div style={{ display: 'flex', gap: 16, alignItems: 'center', fontSize: 12 }}>
          <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            <input type="checkbox" checked={useRegex} onChange={(e) => setUseRegex(e.target.checked)} />
            {t('drive.renameRegex')}
          </label>
          <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            {t('drive.renameStart')}
            <input
              type="number"
              value={startNumber}
              onChange={(e) => setStartNumber(Number(e.target.value) || 0)}
              style={{ ...inputStyle, width: 64 }}
            />
          </label>
        </div>

        <div style={{ maxHeight: 200, overflow: 'auto', border: '1px solid var(--folio-border)', borderRadius: 6, padding: 8, background: 'var(--folio-bg)', fontSize: 12 }}>
          {plan.map((item) => (
            <div
              key={item.from}
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                gap: 8,
                padding: '3px 4px',
                color: item.conflict ? 'var(--folio-danger, #c93c37)' : 'inherit',
              }}
            >
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.from}</span>
              <span>→</span>
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontWeight: item.from !== item.to ? 600 : 400 }}>
                {item.to}
              </span>
            </div>
          ))}
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" onClick={onClose} style={btnStyle}>{t('drive.cancel')}</button>
          <button
            type="button"
            disabled={hasConflict || !hasChanges}
            onClick={() => onApply(plan.filter((p) => p.from !== p.to).map(({ from, to }) => ({ from, to })))}
            style={{ ...btnStyle, background: 'var(--folio-accent)', color: 'var(--folio-accent-contrast, white)', borderColor: 'var(--folio-accent)' }}
          >
            {t('drive.renameApply')}
          </button>
        </div>
      </div>
    </div>
  );
};

const labelStyle: React.CSSProperties = { display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 };
const inputStyle: React.CSSProperties = {
  padding: '4px 8px',
  borderRadius: 4,
  border: '1px solid var(--folio-border)',
  background: 'var(--folio-bg)',
  color: 'var(--folio-ink)',
  fontSize: 12,
};
const btnStyle: React.CSSProperties = { ...inputStyle, cursor: 'pointer', fontWeight: 500 };
