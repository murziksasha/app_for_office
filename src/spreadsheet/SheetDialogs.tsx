import React, { useEffect, useState } from 'react';
import type { WorkbookInstance } from '@fortune-sheet/react';
import { t } from '../i18n/instance';
import type { FortuneSheetData } from './adapters';
import type { ConditionalFormatKind } from './conditionalFormat';
import {
  applyConditionalRule,
  clearConditionalRules,
  getActiveCellComment,
  getSelectedRangeRef,
  insertFunctionCall,
  runTextToColumns,
  setCellComment,
} from './sheetCommands';
import {
  FUNCTION_CATALOG,
  applyNamedRangesToSheets,
  type NamedRangeItem,
} from './sheetTools';
import type { SheetChartKind, SheetChartModel } from './charts';
import { createPivotSheet, extractPivotFields, type PivotAgg } from './pivot';

export type ActiveSheetDialog =
  | null
  | { kind: 'function' }
  | { kind: 'cf' }
  | { kind: 'names' }
  | { kind: 'comment' }
  | { kind: 't2c' }
  | { kind: 'chart'; initialKind?: SheetChartKind }
  | { kind: 'pivot' };

interface SheetDialogsProps {
  dialog: ActiveSheetDialog;
  api: WorkbookInstance | null;
  sheets: FortuneSheetData[];
  onClose: () => void;
  onUpdateSheets: (next: FortuneSheetData[]) => void;
}

const overlayStyle: React.CSSProperties = {
  position: 'fixed',
  inset: 0,
  backgroundColor: 'rgba(15, 23, 42, 0.35)',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  zIndex: 1200,
};

const cardStyle: React.CSSProperties = {
  backgroundColor: 'var(--folio-panel, #ffffff)',
  color: 'var(--folio-ink, #1e293b)',
  border: '1px solid var(--folio-border, #cbd5e1)',
  borderRadius: 8,
  boxShadow: '0 16px 40px rgba(0,0,0,0.2)',
  padding: 16,
  width: 440,
  maxWidth: '94vw',
  maxHeight: '84vh',
  display: 'flex',
  flexDirection: 'column',
  gap: 10,
};

const inputStyle: React.CSSProperties = {
  padding: '6px 8px',
  borderRadius: 4,
  border: '1px solid var(--folio-border, #cbd5e1)',
  backgroundColor: 'var(--folio-bg, #ffffff)',
  color: 'var(--folio-ink, #1e293b)',
  fontSize: 13,
  width: '100%',
  boxSizing: 'border-box',
};

const primaryBtnStyle: React.CSSProperties = {
  padding: '6px 12px',
  borderRadius: 4,
  border: 'none',
  backgroundColor: 'var(--folio-accent, #0f6cbd)',
  color: '#ffffff',
  cursor: 'pointer',
  fontWeight: 600,
  fontSize: 12,
};

const secondaryBtnStyle: React.CSSProperties = {
  padding: '6px 12px',
  borderRadius: 4,
  border: '1px solid var(--folio-border, #cbd5e1)',
  backgroundColor: 'transparent',
  color: 'var(--folio-ink, #1e293b)',
  cursor: 'pointer',
  fontSize: 12,
};

export const SheetDialogs: React.FC<SheetDialogsProps> = ({
  dialog,
  api,
  sheets,
  onClose,
  onUpdateSheets,
}) => {
  const activeSheet = sheets.find((s) => s.status === 1) || sheets[0];
  const initialRange = getSelectedRangeRef(api);

  // Function wizard state
  const [fnQuery, setFnQuery] = useState('');
  const [fnCategory, setFnCategory] = useState<string>('All');
  const [selectedFn, setSelectedFn] = useState(FUNCTION_CATALOG[0].name);
  const [fnArgs, setFnArgs] = useState('A1:A10');

  // CF state
  const [cfKind, setCfKind] = useState<ConditionalFormatKind>('greater');
  const [cfThreshold, setCfThreshold] = useState('0');
  const [cfColor, setCfColor] = useState('#fecaca');

  // Named ranges state
  const [newRangeName, setNewRangeName] = useState('');
  const [newRangeRef, setNewRangeRef] = useState('');

  // Comment state
  const [commentText, setCommentText] = useState('');

  // Text to columns state
  const [delimiter, setDelimiter] = useState(',');

  // Chart state
  const [chartTitle, setChartTitle] = useState('Chart');
  const [chartRange, setChartRange] = useState('A1:C5');
  const [chartKind, setChartKind] = useState<SheetChartKind>('column');

  // Pivot state
  const [pivotRange, setPivotRange] = useState('A1:D10');
  const [pivotRowField, setPivotRowField] = useState('');
  const [pivotColField, setPivotColField] = useState('');
  const [pivotValField, setPivotValField] = useState('');
  const [pivotAgg, setPivotAgg] = useState<PivotAgg>('sum');

  useEffect(() => {
    if (!dialog) return;
    if (dialog.kind === 'function') {
      setFnArgs(initialRange);
    } else if (dialog.kind === 'names') {
      setNewRangeRef(`${activeSheet?.name || 'Sheet1'}!${initialRange}`);
    } else if (dialog.kind === 'comment') {
      setCommentText(getActiveCellComment(api));
    } else if (dialog.kind === 'chart') {
      setChartKind(dialog.initialKind || 'column');
      setChartRange(initialRange);
      setChartTitle(t('ribbon.insertChart') || 'Chart');
    } else if (dialog.kind === 'pivot') {
      setPivotRange(initialRange);
      const fields = extractPivotFields(activeSheet, initialRange);
      setPivotRowField(fields[0] || '');
      setPivotColField('');
      setPivotValField(fields[fields.length - 1] || fields[0] || '');
    }
  }, [dialog, api, activeSheet, initialRange]);

  if (!dialog) return null;

  const currentNames: NamedRangeItem[] = sheets.find((s) => s.namedRanges?.length)?.namedRanges || [];

  const handleBackdrop = (e: React.MouseEvent) => {
    if (e.target === e.currentTarget) onClose();
  };

  if (dialog.kind === 'function') {
    const categories = ['All', 'Math', 'Statistical', 'Logical', 'Text', 'Lookup', 'Date', 'Financial'];
    const filtered = FUNCTION_CATALOG.filter((f) => {
      const catOk = fnCategory === 'All' || f.category === fnCategory;
      const q = fnQuery.trim().toLowerCase();
      const qOk = !q || f.name.toLowerCase().includes(q) || f.description.toLowerCase().includes(q);
      return catOk && qOk;
    });
    const activeEntry = FUNCTION_CATALOG.find((f) => f.name === selectedFn) || filtered[0];

    return (
      <div style={overlayStyle} onClick={handleBackdrop} data-testid="sheet-function-dialog">
        <div style={cardStyle}>
          <strong style={{ fontSize: 15 }}>{t('sheetTools.functionWizard')}</strong>
          <div style={{ display: 'flex', gap: 8 }}>
            <input
              style={inputStyle}
              placeholder={t('sheetTools.searchFunctions')}
              value={fnQuery}
              onChange={(e) => setFnQuery(e.target.value)}
            />
            <select
              style={{ ...inputStyle, width: 130 }}
              value={fnCategory}
              onChange={(e) => setFnCategory(e.target.value)}
            >
              {categories.map((c) => (
                <option key={c} value={c}>
                  {c === 'All' ? t('sheetTools.allCategories') : c}
                </option>
              ))}
            </select>
          </div>
          <div
            style={{
              maxHeight: 190,
              overflowY: 'auto',
              border: '1px solid var(--folio-border, #cbd5e1)',
              borderRadius: 4,
            }}
          >
            {filtered.map((item) => (
              <div
                key={item.name}
                onClick={() => setSelectedFn(item.name)}
                style={{
                  padding: '6px 10px',
                  cursor: 'pointer',
                  backgroundColor:
                    selectedFn === item.name ? 'rgba(15, 108, 189, 0.12)' : 'transparent',
                  borderBottom: '1px solid var(--folio-border, #e2e8f0)',
                }}
              >
                <div style={{ fontWeight: 600, fontSize: 13 }}>
                  {item.name}{' '}
                  <span style={{ fontWeight: 400, opacity: 0.65, fontSize: 11 }}>({item.category})</span>
                </div>
                <div style={{ fontSize: 11, opacity: 0.8 }}>{item.description}</div>
              </div>
            ))}
          </div>
          {activeEntry && (
            <div style={{ fontSize: 12, padding: 8, backgroundColor: 'rgba(148,163,184,0.12)', borderRadius: 4 }}>
              <code>{activeEntry.signature}</code>
            </div>
          )}
          <input
            style={inputStyle}
            value={fnArgs}
            onChange={(e) => setFnArgs(e.target.value)}
            aria-label="Arguments"
          />
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button type="button" style={secondaryBtnStyle} onClick={onClose}>
              {t('common.cancel')}
            </button>
            <button
              type="button"
              style={primaryBtnStyle}
              onClick={() => {
                if (api && activeEntry) {
                  insertFunctionCall(api, activeEntry.name, fnArgs.trim());
                }
                onClose();
              }}
            >
              {t('sheetTools.insertBtn')}
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (dialog.kind === 'cf') {
    return (
      <div style={overlayStyle} onClick={handleBackdrop} data-testid="sheet-cf-dialog">
        <div style={cardStyle}>
          <strong style={{ fontSize: 15 }}>{t('sheetTools.cfTitle')}</strong>
          <label style={{ fontSize: 12 }}>
            {t('sheetTools.cfRuleType')}
            <select
              style={{ ...inputStyle, marginTop: 4 }}
              value={cfKind}
              onChange={(e) => setCfKind(e.target.value as ConditionalFormatKind)}
            >
              <option value="greater">{t('sheetTools.cfGreater')}</option>
              <option value="less">{t('sheetTools.cfLess')}</option>
              <option value="scale">{t('sheetTools.cfScale')}</option>
            </select>
          </label>
          {cfKind !== 'scale' && (
            <>
              <label style={{ fontSize: 12 }}>
                {t('sheetTools.cfThreshold')}
                <input
                  type="number"
                  style={{ ...inputStyle, marginTop: 4 }}
                  value={cfThreshold}
                  onChange={(e) => setCfThreshold(e.target.value)}
                />
              </label>
              <label style={{ fontSize: 12 }}>
                {t('sheetTools.cfColor')}
                <input
                  type="color"
                  style={{ display: 'block', marginTop: 4, width: 64, height: 28 }}
                  value={cfColor}
                  onChange={(e) => setCfColor(e.target.value)}
                />
              </label>
            </>
          )}
          <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 6 }}>
            <button
              type="button"
              style={secondaryBtnStyle}
              onClick={() => {
                if (api) clearConditionalRules(api);
                onClose();
              }}
            >
              {t('sheetTools.cfClear')}
            </button>
            <div style={{ display: 'flex', gap: 8 }}>
              <button type="button" style={secondaryBtnStyle} onClick={onClose}>
                {t('common.cancel')}
              </button>
              <button
                type="button"
                style={primaryBtnStyle}
                onClick={() => {
                  if (api) applyConditionalRule(api, cfKind, Number(cfThreshold) || 0, cfColor);
                  onClose();
                }}
              >
                {t('common.apply')}
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (dialog.kind === 'names') {
    const saveNames = (nextList: NamedRangeItem[]) => {
      const liveAll = (api?.getAllSheets?.() as FortuneSheetData[] | undefined) || sheets;
      onUpdateSheets(applyNamedRangesToSheets(liveAll, nextList));
    };

    return (
      <div style={overlayStyle} onClick={handleBackdrop} data-testid="sheet-names-dialog">
        <div style={cardStyle}>
          <strong style={{ fontSize: 15 }}>{t('sheetTools.nameManagerTitle')}</strong>
          <div style={{ maxHeight: 160, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 4 }}>
            {currentNames.length === 0 && (
              <div style={{ fontSize: 12, opacity: 0.7 }}>—</div>
            )}
            {currentNames.map((nr) => (
              <div
                key={nr.name}
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  padding: '4px 8px',
                  border: '1px solid var(--folio-border, #e2e8f0)',
                  borderRadius: 4,
                  fontSize: 12,
                }}
              >
                <span>
                  <strong>{nr.name}</strong> → <code>{nr.ref}</code>
                </span>
                <button
                  type="button"
                  style={{ ...secondaryBtnStyle, padding: '2px 6px' }}
                  onClick={() => saveNames(currentNames.filter((x) => x.name !== nr.name))}
                >
                  ×
                </button>
              </div>
            ))}
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <input
              style={inputStyle}
              placeholder={t('sheetTools.rangeName')}
              value={newRangeName}
              onChange={(e) => setNewRangeName(e.target.value)}
            />
            <input
              style={inputStyle}
              placeholder={t('sheetTools.rangeRef')}
              value={newRangeRef}
              onChange={(e) => setNewRangeRef(e.target.value)}
            />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button type="button" style={secondaryBtnStyle} onClick={onClose}>
              {t('common.close')}
            </button>
            <button
              type="button"
              style={primaryBtnStyle}
              onClick={() => {
                const cleanName = newRangeName.trim().replace(/\s+/g, '_');
                const cleanRef = newRangeRef.trim();
                if (!cleanName || !cleanRef) return;
                const filtered = currentNames.filter((x) => x.name !== cleanName);
                saveNames([...filtered, { name: cleanName, ref: cleanRef }]);
                setNewRangeName('');
              }}
            >
              {t('sheetTools.addRange')}
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (dialog.kind === 'comment') {
    return (
      <div style={overlayStyle} onClick={handleBackdrop} data-testid="sheet-comment-dialog">
        <div style={cardStyle}>
          <strong style={{ fontSize: 15 }}>{t('sheetTools.commentTitle')}</strong>
          <textarea
            rows={4}
            style={inputStyle}
            placeholder={t('sheetTools.commentPlaceholder')}
            value={commentText}
            onChange={(e) => setCommentText(e.target.value)}
          />
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button type="button" style={secondaryBtnStyle} onClick={onClose}>
              {t('common.cancel')}
            </button>
            <button
              type="button"
              style={primaryBtnStyle}
              onClick={() => {
                if (api) setCellComment(api, commentText);
                onClose();
              }}
            >
              {t('common.save')}
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (dialog.kind === 't2c') {
    return (
      <div style={overlayStyle} onClick={handleBackdrop} data-testid="sheet-t2c-dialog">
        <div style={cardStyle}>
          <strong style={{ fontSize: 15 }}>{t('sheetTools.textToColumnsTitle')}</strong>
          <label style={{ fontSize: 12 }}>
            {t('sheetTools.delimiter')}
            <select
              style={{ ...inputStyle, marginTop: 4 }}
              value={delimiter}
              onChange={(e) => setDelimiter(e.target.value)}
            >
              <option value=",">, (Comma)</option>
              <option value=";">; (Semicolon)</option>
              <option value="\t">Tab</option>
              <option value=" ">Space</option>
            </select>
          </label>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button type="button" style={secondaryBtnStyle} onClick={onClose}>
              {t('common.cancel')}
            </button>
            <button
              type="button"
              style={primaryBtnStyle}
              onClick={() => {
                if (api) runTextToColumns(api, delimiter);
                onClose();
              }}
            >
              {t('common.apply')}
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (dialog.kind === 'chart') {
    return (
      <div style={overlayStyle} onClick={handleBackdrop} data-testid="sheet-chart-dialog">
        <div style={cardStyle}>
          <strong style={{ fontSize: 15 }}>{t('sheetTools.chartTitle')}</strong>
          <label style={{ fontSize: 12 }}>
            {t('sheetTools.chartTitleLabel')}
            <input
              style={{ ...inputStyle, marginTop: 4 }}
              value={chartTitle}
              onChange={(e) => setChartTitle(e.target.value)}
            />
          </label>
          <label style={{ fontSize: 12 }}>
            {t('sheetTools.chartRangeLabel')}
            <input
              style={{ ...inputStyle, marginTop: 4 }}
              value={chartRange}
              onChange={(e) => setChartRange(e.target.value)}
            />
          </label>
          <label style={{ fontSize: 12 }}>
            {t('sheetTools.chartTypeLabel')}
            <select
              style={{ ...inputStyle, marginTop: 4 }}
              value={chartKind}
              onChange={(e) => setChartKind(e.target.value as SheetChartKind)}
            >
              <option value="column">{t('ribbon.chartColumn')}</option>
              <option value="bar">{t('ribbon.chartBar')}</option>
              <option value="line">{t('ribbon.chartLine')}</option>
              <option value="pie">{t('ribbon.chartPie')}</option>
              <option value="scatter">{t('ribbon.chartScatter')}</option>
            </select>
          </label>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button type="button" style={secondaryBtnStyle} onClick={onClose}>
              {t('common.cancel')}
            </button>
            <button
              type="button"
              style={primaryBtnStyle}
              onClick={() => {
                const liveAll = (api?.getAllSheets?.() as FortuneSheetData[] | undefined) || sheets;
                const chart: SheetChartModel = {
                  id: `chart_${Date.now()}`,
                  kind: chartKind,
                  title: chartTitle.trim() || 'Chart',
                  rangeRef: chartRange.trim() || 'A1:C5',
                  x: 80 + ((activeSheet?.charts?.length || 0) * 24),
                  y: 60 + ((activeSheet?.charts?.length || 0) * 24),
                  width: 380,
                  height: 240,
                };
                const next = liveAll.map((s) =>
                  s.id === activeSheet?.id
                    ? { ...s, charts: [...(s.charts || []), chart] }
                    : s
                );
                onUpdateSheets(next);
                onClose();
              }}
            >
              {t('sheetTools.insertBtn')}
            </button>
          </div>
        </div>
      </div>
    );
  }

  // pivot dialog
  const fields = extractPivotFields(activeSheet, pivotRange);
  return (
    <div style={overlayStyle} onClick={handleBackdrop} data-testid="sheet-pivot-dialog">
      <div style={cardStyle}>
        <strong style={{ fontSize: 15 }}>{t('sheetTools.pivotTitle')}</strong>
        <label style={{ fontSize: 12 }}>
          {t('sheetTools.chartRangeLabel')}
          <input
            style={{ ...inputStyle, marginTop: 4 }}
            value={pivotRange}
            onChange={(e) => {
              const v = e.target.value;
              setPivotRange(v);
              const nextFields = extractPivotFields(activeSheet, v);
              if (nextFields.length > 0) {
                setPivotRowField(nextFields[0]);
                setPivotValField(nextFields[nextFields.length - 1]);
              }
            }}
          />
        </label>
        <label style={{ fontSize: 12 }}>
          {t('sheetTools.pivotRows')}
          <select
            style={{ ...inputStyle, marginTop: 4 }}
            value={pivotRowField}
            onChange={(e) => setPivotRowField(e.target.value)}
          >
            {fields.map((f) => (
              <option key={f} value={f}>{f}</option>
            ))}
          </select>
        </label>
        <label style={{ fontSize: 12 }}>
          {t('sheetTools.pivotCols')}
          <select
            style={{ ...inputStyle, marginTop: 4 }}
            value={pivotColField}
            onChange={(e) => setPivotColField(e.target.value)}
          >
            <option value="">(None)</option>
            {fields.map((f) => (
              <option key={f} value={f}>{f}</option>
            ))}
          </select>
        </label>
        <div style={{ display: 'flex', gap: 8 }}>
          <label style={{ fontSize: 12, flex: 1 }}>
            {t('sheetTools.pivotValues')}
            <select
              style={{ ...inputStyle, marginTop: 4 }}
              value={pivotValField}
              onChange={(e) => setPivotValField(e.target.value)}
            >
              {fields.map((f) => (
                <option key={f} value={f}>{f}</option>
              ))}
            </select>
          </label>
          <label style={{ fontSize: 12, width: 130 }}>
            {t('sheetTools.pivotAgg')}
            <select
              style={{ ...inputStyle, marginTop: 4 }}
              value={pivotAgg}
              onChange={(e) => setPivotAgg(e.target.value as PivotAgg)}
            >
              <option value="sum">SUM</option>
              <option value="count">COUNT</option>
              <option value="avg">AVERAGE</option>
              <option value="min">MIN</option>
              <option value="max">MAX</option>
            </select>
          </label>
        </div>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" style={secondaryBtnStyle} onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button
            type="button"
            style={primaryBtnStyle}
            onClick={() => {
              if (!activeSheet || fields.length === 0) {
                onClose();
                return;
              }
              const liveAll = (api?.getAllSheets?.() as FortuneSheetData[] | undefined) || sheets;
              const src = liveAll.find((s) => s.id === activeSheet.id) || activeSheet;
              const existingCount = liveAll.filter((s) => s.pivotConfig).length + 1;
              const pivotSheet = createPivotSheet(
                src,
                {
                  id: `pivot_${Date.now()}`,
                  name: `Pivot${existingCount}`,
                  sourceSheet: src.name,
                  sourceRange: pivotRange.trim() || 'A1:D10',
                  rowField: pivotRowField || fields[0],
                  colField: pivotColField || undefined,
                  valueField: pivotValField || fields[fields.length - 1],
                  agg: pivotAgg,
                },
                liveAll.length
              );
              const next = liveAll.map((s) => ({ ...s, status: 0 })).concat(pivotSheet);
              onUpdateSheets(next);
              onClose();
            }}
          >
            {t('common.ok')}
          </button>
        </div>
      </div>
    </div>
  );
};

