import React, { useMemo, useState } from 'react';
import { t } from '../i18n/instance';

export type RenameCase = 'unchanged' | 'lower' | 'upper' | 'title' | 'first';

export interface BatchRenamePattern {
  find: string;
  replace: string;
  useRegex: boolean;
  prefix: string;
  suffix: string;
  startNumber: number;
  step?: number;
  digits?: number;
  caseMode?: RenameCase;
}

function transformCase(text: string, mode: RenameCase): string {
  switch (mode) {
    case 'lower':
      return text.toLowerCase();
    case 'upper':
      return text.toUpperCase();
    case 'title':
      return text.replace(/\b\w/g, (ch) => ch.toUpperCase());
    case 'first':
      return text ? text[0].toUpperCase() + text.slice(1).toLowerCase() : text;
    default:
      return text;
  }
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

  const step = pattern.step ?? 1;
  const digits = Math.max(1, pattern.digits ?? 1);
  const caseMode = pattern.caseMode ?? 'unchanged';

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

    const num = String(pattern.startNumber + idx * step).padStart(digits, '0');
    const applyNum = (s: string) => s.replace(/\{n\}/g, num);
    const assembled = `${applyNum(pattern.prefix)}${nextStem}${applyNum(pattern.suffix)}`.trim();
    const nextName = `${transformCase(assembled, caseMode)}${caseMode === 'lower' ? ext.toLowerCase() : caseMode === 'upper' ? ext.toUpperCase() : ext}`.trim();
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
  canUndo?: boolean;
  onUndo?: () => void;
  onApply: (items: Array<{ from: string; to: string }>) => void;
  onClose: () => void;
}

export const BatchRenameDialog: React.FC<BatchRenameDialogProps> = ({
  names,
  existingNames,
  canUndo = false,
  onUndo,
  onApply,
  onClose,
}) => {
  const [find, setFind] = useState('');
  const [replace, setReplace] = useState('');
  const [useRegex, setUseRegex] = useState(false);
  const [prefix, setPrefix] = useState('');
  const [suffix, setSuffix] = useState('');
  const [startNumber, setStartNumber] = useState(1);
  const [step, setStep] = useState(1);
  const [digits, setDigits] = useState(1);
  const [caseMode, setCaseMode] = useState<RenameCase>('unchanged');

  const plan = useMemo(
    () => buildBatchRenamePlan(names, existingNames, { find, replace, useRegex, prefix, suffix, startNumber, step, digits, caseMode }),
    [names, existingNames, find, replace, useRegex, prefix, suffix, startNumber, step, digits, caseMode],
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
        background: 'rgba(15, 23, 42, 0.35)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 90,
      }}
    >
      <div
        style={{
          width: 600,
          maxWidth: '94vw',
          maxHeight: '86vh',
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
          background: 'var(--folio-panel, var(--folio-bg))',
          border: '1px solid var(--folio-border)',
          borderRadius: 8,
          padding: 16,
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <h3 style={{ margin: 0, fontSize: 15 }}>{t('drive.batchRename')} (Ctrl+M)</h3>
          {canUndo && onUndo && (
            <button type="button" data-testid="drive-rename-undo" onClick={onUndo} style={quietBtn}>
              {t('drive.undoLastRename')}
            </button>
          )}
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, fontSize: 12 }}>
          <label>
            {t('drive.renameFind')}
            <input value={find} onChange={(e) => setFind(e.target.value)} style={inp} />
          </label>
          <label>
            {t('drive.renameReplace')}
            <input value={replace} onChange={(e) => setReplace(e.target.value)} style={inp} />
          </label>
          <label>
            {t('drive.renamePrefix')}
            <input value={prefix} onChange={(e) => setPrefix(e.target.value)} style={inp} />
          </label>
          <label>
            {t('drive.renameSuffix')}
            <input value={suffix} onChange={(e) => setSuffix(e.target.value)} style={inp} />
          </label>
        </div>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', fontSize: 12 }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            <input type="checkbox" checked={useRegex} onChange={(e) => setUseRegex(e.target.checked)} />
            {t('drive.renameRegex')}
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            {t('drive.renameStart')}
            <input type="number" value={startNumber} onChange={(e) => setStartNumber(Number(e.target.value) || 0)} style={{ ...inp, width: 60 }} />
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            {t('drive.renameStep')}
            <input type="number" min={1} value={step} onChange={(e) => setStep(Math.max(1, Number(e.target.value) || 1))} style={{ ...inp, width: 54 }} />
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            {t('drive.renameDigits')}
            <input type="number" min={1} max={8} value={digits} onChange={(e) => setDigits(Math.max(1, Math.min(8, Number(e.target.value) || 1)))} style={{ ...inp, width: 54 }} />
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            {t('drive.renameCase')}
            <select value={caseMode} onChange={(e) => setCaseMode(e.target.value as RenameCase)} style={inp}>
              <option value="unchanged">{t('drive.caseUnchanged')}</option>
              <option value="lower">{t('drive.caseLower')}</option>
              <option value="upper">{t('drive.caseUpper')}</option>
              <option value="title">{t('drive.caseTitle')}</option>
              <option value="first">{t('drive.caseFirst')}</option>
            </select>
          </label>
        </div>
        <div style={{ flex: 1, minHeight: 120, maxHeight: 240, overflow: 'auto', border: '1px solid var(--folio-border)', borderRadius: 4, fontSize: 12 }}>
          {plan.map((item) => (
            <div
              key={item.from}
              style={{
                display: 'grid',
                gridTemplateColumns: '1fr 24px 1fr',
                padding: '4px 8px',
                borderBottom: '1px solid var(--folio-border-light)',
                color: item.conflict ? 'var(--folio-danger, #dc2626)' : 'inherit',
              }}
            >
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{item.from}</span>
              <span>→</span>
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', fontWeight: item.from !== item.to ? 600 : 400 }}>{item.to}</span>
            </div>
          ))}
        </div>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" onClick={onClose} style={quietBtn}>{t('drive.cancel')}</button>
          <button
            type="button"
            disabled={hasConflict || !hasChanges}
            onClick={() => onApply(plan.filter((item) => item.from !== item.to).map(({ from, to }) => ({ from, to })))}
            style={primaryBtn}
          >
            {t('drive.renameApply')}
          </button>
        </div>
      </div>
    </div>
  );
};

const inp: React.CSSProperties = { width: '100%', padding: '4px 6px', borderRadius: 4, border: '1px solid var(--folio-border)', background: 'var(--folio-bg)', color: 'var(--folio-ink)', fontSize: 12 };
const quietBtn: React.CSSProperties = { padding: '4px 10px', borderRadius: 4, border: '1px solid var(--folio-border)', background: 'var(--folio-bg)', color: 'var(--folio-ink)', fontSize: 12, cursor: 'pointer' };
const primaryBtn: React.CSSProperties = { ...quietBtn, background: 'var(--folio-accent)', color: 'var(--folio-accent-contrast, white)', borderColor: 'var(--folio-accent)' };
