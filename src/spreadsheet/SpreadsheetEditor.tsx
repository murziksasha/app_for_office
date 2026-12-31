import React, { useRef, useCallback, useEffect, useState, useMemo, memo } from 'react';
import { useTranslation } from 'react-i18next';
import { Workbook, WorkbookInstance } from '@fortune-sheet/react';
import '@fortune-sheet/react/dist/index.css';
import { FortuneSheetData, type FortuneCell } from './adapters';
import { FindPanel } from '../shell/FindPanel';
import { ContextMenu, getContextMenuItems } from '../shell/ContextMenu';
import { formatPainter, applySheetFormat } from '../shell/formatPainter';
import { findInSheetData, findNextIndex, findPreviousIndex, type SheetMatch } from './findSheet';
import type { EditorFindRequest } from '../shell/tabSearch';
import {
  selectionStats,
  onSheetUiAction,
  getSelectionBounds,
  type SheetSelectionStats,
} from './sheetCommands';
import { SheetTabBar } from './SheetTabBar';
import { findValidationForCell, isValidationValueValid, resolveValidationList } from './dataValidation';
import { applyConditionalFormatting } from './conditionalFormat';
import { evaluateSheets } from './formula/eval';
import type { DefinedName } from './names';
import { duplicateActiveSheet } from './sheetCommands';
import { captureInputs, changedRoots, type InputSnap } from './formula/inputs';
import { installSheetDefaultFont } from './defaultFont';
import { SheetDialogs, type ActiveSheetDialog } from './SheetDialogs';
import { SheetChartOverlay } from './SheetChartOverlay';
import { extractFormulaPrecedents, sheetSelectionToHtmlAndTsv } from './sheetTools';

// FortuneSheet rebuilds its imperative API on every internal change, and the
// getters close over that render's context. A handle captured once keeps
// reading the sheet from when the editor opened.
function liveWorkbook(
  ref: React.RefObject<WorkbookInstance | null>,
  duplicateSheet: () => void,
): WorkbookInstance {
  return new Proxy({} as WorkbookInstance, {
    get(_target, prop) {
      if (prop === 'duplicateSheet') return duplicateSheet;
      const api = ref.current;
      if (!api) return undefined;
      const value = api[prop as keyof WorkbookInstance];
      return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(api) : value;
    },
  });
}

/** FortuneSheet builds its grid from `celldata` and drops a `data` matrix that arrives without it. */
function sheetsForGrid(sheets: FortuneSheetData[]): FortuneSheetData[] {
  return sheets.map((sheet) => {
    if (!sheet.data) return sheet;
    const celldata: { r: number; c: number; v: NonNullable<(typeof sheet.data)[number][number]> }[] = [];
    sheet.data.forEach((row, r) => {
      row?.forEach((cell, c) => {
        if (!cell) return;
        celldata.push({ r, c, v: cell });
      });
    });
    return celldata.length ? { ...sheet, celldata } as FortuneSheetData : sheet;
  });
}

function writeCalculatedCells(
  before: FortuneSheetData[],
  after: FortuneSheetData[],
  api: WorkbookInstance | null,
) {
  if (!api?.setCellValue || !api.setCellFormat) return;
  after.forEach((sheet, sheetIndex) => {
    const prev = before[sheetIndex];
    sheet.data?.forEach((row, r) => {
      row?.forEach((cell, c) => {
        if (!cell) return;
        const old = prev?.data?.[r]?.[c];
        if (cell.f && (cell.v !== old?.v || cell.m !== old?.m)) {
          try {
            api.setCellValue(r, c, { v: cell.v, m: cell.m, f: cell.f }, { id: sheet.id });
          } catch {
            // The sheet API rejects a cell it cannot address.
          }
        }
        if (cell.fc && cell.fc !== old?.fc) {
          try {
            api.setCellFormat(r, c, 'fc', cell.fc, { id: sheet.id });
          } catch {
            // The sheet API rejects a cell it cannot address.
          }
        }
        if (cell.bg && cell.bg !== old?.bg) {
          try {
            api.setCellFormat(r, c, 'bg', cell.bg, { id: sheet.id });
          } catch {
            // The sheet API rejects a cell it cannot address.
          }
        }
      });
    });
  });
}

interface SpreadsheetEditorProps {
  sheets: FortuneSheetData[];
  names?: DefinedName[];
  onChange: (sheets: FortuneSheetData[]) => void;
  onSaveShortcut?: () => void;
  onWorkbookReady?: (api: WorkbookInstance | null) => void;
  findSignal?: number;
  findRequest?: EditorFindRequest | null;
  onFindRequestHandled?: () => void;
  onSelectionChange?: (stats: SheetSelectionStats | null) => void;
}

export const SpreadsheetEditor: React.FC<SpreadsheetEditorProps> = memo(({
  sheets,
  names,
  onChange,
  onSaveShortcut,
  onWorkbookReady,
  findSignal = 0,
  findRequest = null,
  onFindRequestHandled,
  onSelectionChange,
}) => {
  const workbookRef = useRef<WorkbookInstance>(null);
  const liveRef = useRef<WorkbookInstance | null>(null);
  const duplicateRef = useRef<() => void>(() => {});
  if (!liveRef.current) liveRef.current = liveWorkbook(workbookRef, () => duplicateRef.current());
  const cellKeyRef = useRef<string | null>(null);
  const inputsRef = useRef<InputSnap | null>(null);
  if (inputsRef.current === null) inputsRef.current = captureInputs(sheets);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const onSelectionChangeRef = useRef(onSelectionChange);
  onSelectionChangeRef.current = onSelectionChange;

  const [showFind, setShowFind] = useState(false);
  const [findText, setFindText] = useState('');
  const [matchCase, setMatchCase] = useState(false);
  const [matchCount, setMatchCount] = useState(0);
  const [currentIndex, setCurrentIndex] = useState(-1);
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number } | null>(null);
  const matchesRef = useRef<SheetMatch[]>([]);
  const seenFindSignal = useRef(findSignal);
  const seenFindRequest = useRef(0);
  const sheetsRef = useRef(sheets);
  sheetsRef.current = sheets;
  const namesRef = useRef(names);
  namesRef.current = names;
  duplicateRef.current = () => {
    const next = duplicateActiveSheet(sheetsRef.current);
    if (next) onChangeRef.current(next);
  };
  const onFindRequestHandledRef = useRef(onFindRequestHandled);
  onFindRequestHandledRef.current = onFindRequestHandled;
  const [focusedCell, setFocusedCell] = useState<{ row: number; col: number } | null>(null);
  const [activeDialog, setActiveDialog] = useState<ActiveSheetDialog>(null);
  const [traceMode, setTraceMode] = useState(false);
  const [showFormulas, setShowFormulas] = useState(false);
  const { t } = useTranslation();

  useEffect(() => {
    installSheetDefaultFont();
    const redraw = () => {
      window.setTimeout(() => {
        const api = workbookRef.current;
        const sel = api?.getSelection?.();
        if (api && sel?.length) api.setSelection(sel);
      }, 150);
    };
    document.fonts?.addEventListener?.('loadingdone', redraw);
    return () => document.fonts?.removeEventListener?.('loadingdone', redraw);
  }, []);

  const gridSheets = useMemo(() => sheetsForGrid(sheets), [sheets]);
  const activeSheet = sheets.find((s) => s.status === 1) || sheets[0];
  const activeValidation = focusedCell && activeSheet?.dataValidations
    ? findValidationForCell(focusedCell.row, focusedCell.col, activeSheet.dataValidations)
    : undefined;
  const validationList = activeValidation ? resolveValidationList(activeValidation, sheets) : [];
  const currentCellVal = focusedCell
    ? (activeSheet?.data?.[focusedCell.row]?.[focusedCell.col]?.v ?? '')
    : '';
  const isCellInvalid = activeValidation && currentCellVal !== ''
    ? !isValidationValueValid(currentCellVal, validationList)
    : false;

  useEffect(() => {
    return onSheetUiAction((action) => {
      if (action.type === 'open-function-wizard') setActiveDialog({ kind: 'function' });
      else if (action.type === 'open-cf') setActiveDialog({ kind: 'cf' });
      else if (action.type === 'open-name-manager') setActiveDialog({ kind: 'names' });
      else if (action.type === 'open-comment') setActiveDialog({ kind: 'comment' });
      else if (action.type === 'open-text-to-columns') setActiveDialog({ kind: 't2c' });
      else if (action.type === 'open-insert-chart') setActiveDialog({ kind: 'chart', initialKind: action.kind });
      else if (action.type === 'open-pivot') setActiveDialog({ kind: 'pivot' });
      else if (action.type === 'toggle-trace-precedents') setTraceMode((prev) => !prev);
      else if (action.type === 'toggle-show-formulas') setShowFormulas((prev) => !prev);
      else if (action.type === 'copy-rich-selection' && liveRef.current) {
        const b = getSelectionBounds(liveRef.current);
        const grid = getActiveSheetDataRef.current() as unknown as (FortuneCell | null)[][];
        const { html, tsv } = sheetSelectionToHtmlAndTsv(grid, b.r0, b.r1, b.c0, b.c1);
        if (navigator.clipboard && 'write' in navigator.clipboard && typeof ClipboardItem !== 'undefined') {
          void navigator.clipboard.write([
            new ClipboardItem({
              'text/html': new Blob([html], { type: 'text/html' }),
              'text/plain': new Blob([tsv], { type: 'text/plain' }),
            }),
          ]);
        } else {
          void navigator.clipboard?.writeText?.(tsv);
        }
      }
    });
  }, []);

  const handleSelectSheet = useCallback((id: string) => {
    if (liveRef.current?.activateSheet) {
      try {
        liveRef.current.activateSheet({ id });
        return;
      } catch {
        // safe fallback
      }
    }
    const next = sheetsRef.current.map((s, idx) => ({
      ...s,
      status: s.id === id ? 1 : 0,
      order: idx,
    }));
    onChangeRef.current(next);
  }, []);

  const handleRenameSheet = (id: string, newName: string) => {
    if (liveRef.current?.setSheetName) {
      try {
        liveRef.current.setSheetName(newName, { id });
        return;
      } catch {
        // safe fallback
      }
    }
    const next = sheets.map((s) => (s.id === id ? { ...s, name: newName } : s));
    onChangeRef.current(next);
  };

  const handleReorderSheets = (fromIndex: number, toIndex: number) => {
    const next = [...sheets];
    const [moved] = next.splice(fromIndex, 1);
    next.splice(toIndex, 0, moved);
    const orderMap: Record<string, number> = {};
    const ordered = next.map((s, idx) => {
      orderMap[s.id] = idx;
      return { ...s, order: idx };
    });
    if (liveRef.current?.setSheetOrder) {
      try {
        liveRef.current.setSheetOrder(orderMap);
        return;
      } catch {
        // safe fallback
      }
    }
    onChangeRef.current(ordered);
  };

  const handleSetSheetColor = (id: string, color?: string) => {
    const next = sheets.map((s) => (s.id === id ? { ...s, color } : s));
    onChangeRef.current(next);
  };

  const handleAddSheet = () => {
    if (liveRef.current?.addSheet) {
      try {
        liveRef.current.addSheet();
        return;
      } catch {
        // fallback
      }
    }
    const newSheet: FortuneSheetData = {
      name: `Sheet${sheets.length + 1}`,
      id: `sheet_${Date.now()}`,
      status: 1,
      order: sheets.length,
      row: 50,
      column: 26,
      data: Array.from({ length: 50 }, () => Array.from({ length: 26 }, () => null)),
    };
    const next = sheets.map((s) => ({ ...s, status: 0 })).concat(newSheet);
    onChangeRef.current(next);
  };

  useEffect(() => {
    if (findSignal !== seenFindSignal.current) {
      seenFindSignal.current = findSignal;
      setShowFind(true);
    }
  }, [findSignal]);

  useEffect(() => {
    const api = liveRef.current;
    onWorkbookReady?.(api);
    const uncached = sheetsRef.current.some((sheet) =>
      (sheet.data || []).some((row) =>
        (row || []).some((cell) => Boolean(cell?.f) && (cell?.v == null || cell?.v === '')),
      ),
    );
    if (api && uncached) api.calculateFormula();
    return () => onWorkbookReady?.(null);
  }, [onWorkbookReady]);

  const handleChange = useCallback((data: any[]) => {
    // FortuneSheet echoes the workbook when the selection or its internal
    // cache changes. Publish only when cell values change, so opening a
    // sheet does not mark it dirty. Recalc runs here so cross-sheet formulas
    // stay current after FortuneSheet's own parser is left off.
    // In development Immer freezes that echo. A frozen book is cloned before
    // calculation, then changed formula results are written back through the
    // sheet API, which is the mutable path.
    const incoming = data as FortuneSheetData[];
    const snap = inputsRef.current;
    const diff = snap ? changedRoots(incoming, snap) : { full: true, roots: [] };
    const frozen = incoming.some((sheet) => sheet && Object.isFrozen(sheet));
    const mustCalc = diff.full || diff.roots.length > 0;
    let book = incoming;
    if (mustCalc && frozen) {
      try {
        book = structuredClone(incoming);
      } catch {
        book = incoming;
      }
    }
    const canWrite = book === incoming ? !frozen : true;
    if (canWrite && mustCalc) {
      if (diff.full) evaluateSheets(book, { names: namesRef.current });
      else evaluateSheets(book, { roots: diff.roots, names: namesRef.current });
    }
    if (canWrite) {
      for (const sheet of book) applyConditionalFormatting(sheet);
    }
    inputsRef.current = captureInputs(canWrite ? book : incoming);
    if (book !== incoming) writeCalculatedCells(incoming, book, liveRef.current);
    const published = canWrite ? book : incoming;
    const key = JSON.stringify(
      (published || []).map((sheet) => [
        sheet?.name,
        sheet?.id,
        sheet?.data,
        sheet?.celldata,
        sheet?.config,
        sheet?.frozen,
        sheet?.filter_select,
        sheet?.color,
        sheet?.conditionalFormats,
        sheet?.dataValidations,
        sheet?.printSetup,
        sheet?.charts,
        sheet?.pivotConfig,
        sheet?.namedRanges,
        sheet?.protected,
      ]),
    );
    if (cellKeyRef.current === null || key === cellKeyRef.current) {
      cellKeyRef.current = key;
      return;
    }
    cellKeyRef.current = key;
    onChangeRef.current(published);
  }, []);

  const getActiveSheetData = () => {
    const all = liveRef.current?.getAllSheets?.();
    if (all && all.length > 0) {
      const active = all.find((s: any) => s.status === 1) || all[0];
      return active?.data || [];
    }
    const active = sheetsRef.current.find((s) => s.status === 1) || sheetsRef.current[0];
    return active?.data || [];
  };
  const getActiveSheetDataRef = useRef(getActiveSheetData);
  getActiveSheetDataRef.current = getActiveSheetData;

  const selectMatch = (idx: number, matches: SheetMatch[]) => {
    const match = matches[idx];
    if (!match || !liveRef.current) return;
    try {
      (liveRef.current as any).setCellSelection?.({
        row: [match.row, match.row],
        column: [match.col, match.col],
      });
      (liveRef.current as any).scroll?.({
        targetRow: match.row,
        targetColumn: match.col,
      });
    } catch {
      // safe fallback
    }
  };

  useEffect(() => {
    if (!findRequest) return;
    if (seenFindRequest.current === findRequest.token) return;
    seenFindRequest.current = findRequest.token;
    setFindText(findRequest.query);
    setMatchCase(findRequest.matchCase);
    setShowFind(true);
    const all = sheetsRef.current;
    const sheet = (findRequest.sheetId && all.find((item) => item.id === findRequest.sheetId))
      || all.find((item) => item.status === 1)
      || all[0];
    if (findRequest.sheetId && sheet?.id) handleSelectSheet(sheet.id);
    const matches = findInSheetData(sheet?.data || [], findRequest.query, { matchCase: findRequest.matchCase });
    matchesRef.current = matches;
    setMatchCount(matches.length);
    if (matches.length > 0) {
      setCurrentIndex(0);
      window.setTimeout(() => selectMatch(0, matches), 40);
    } else {
      setCurrentIndex(-1);
    }
    onFindRequestHandledRef.current?.();
  }, [findRequest, handleSelectSheet]);

  const handleFind = () => {
    if (!findText) {
      setMatchCount(0);
      setCurrentIndex(-1);
      matchesRef.current = [];
      return;
    }
    const data = getActiveSheetData();
    const matches = findInSheetData(data, findText, { matchCase });
    matchesRef.current = matches;
    setMatchCount(matches.length);
    if (matches.length > 0) {
      setCurrentIndex(0);
      selectMatch(0, matches);
    } else {
      setCurrentIndex(-1);
    }
  };

  const handleFindNext = () => {
    if (!findText) return;
    const data = getActiveSheetData();
    const matches = findInSheetData(data, findText, { matchCase });
    matchesRef.current = matches;
    setMatchCount(matches.length);
    if (matches.length === 0) {
      setCurrentIndex(-1);
      return;
    }
    const nextIdx = findNextIndex(matches.length, currentIndex);
    setCurrentIndex(nextIdx);
    selectMatch(nextIdx, matches);
  };

  const handleFindPrevious = () => {
    if (!findText) return;
    const data = getActiveSheetData();
    const matches = findInSheetData(data, findText, { matchCase });
    matchesRef.current = matches;
    setMatchCount(matches.length);
    if (matches.length === 0) {
      setCurrentIndex(-1);
      return;
    }
    const prevIdx = findPreviousIndex(matches.length, currentIndex);
    setCurrentIndex(prevIdx);
    selectMatch(prevIdx, matches);
  };

  const hooks = useMemo(
    () => ({
      beforeUpdateCell: (r: number, c: number, value: unknown) => {
        const book = sheetsRef.current;
        const sheet = book.find((item) => item.status === 1) || book[0];
        const rule = sheet ? findValidationForCell(r, c, sheet.dataValidations) : undefined;
        if (!rule || rule.errorStyle !== 'stop') return true;
        const text = String(value ?? '').trim();
        if (text === '' || text.startsWith('=')) return true;
        return isValidationValueValid(text, resolveValidationList(rule, book));
      },
      afterSelectionChange: () => {
        if (liveRef.current) {
          const sel = liveRef.current.getSelection()?.[0];
          if (sel?.row?.length && sel.column?.length) {
            const r = Math.min(...sel.row);
            const c = Math.min(...sel.column);
            setFocusedCell((prev) => (prev?.row === r && prev?.col === c ? prev : { row: r, col: c }));
          }
          const stats = selectionStats(liveRef.current);
          onSelectionChangeRef.current?.(stats);
        }
      },
    }),
    [],
  );

  return (
    <div
      className="folio-spreadsheet-container"
      style={{
        flex: 1,
        width: '100%',
        height: '100%',
        position: 'relative',
        backgroundColor: 'var(--folio-bg)',
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        setContextMenu({ x: e.clientX, y: e.clientY });
      }}
      onKeyDown={(e) => {
        if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 's') {
          e.preventDefault();
          onSaveShortcut?.();
        }
        if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'f') {
          e.preventDefault();
          setShowFind(true);
        }
        if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'c') {
          e.preventDefault();
          const b = getSelectionBounds(liveRef.current);
          const grid = getActiveSheetDataRef.current() as unknown as (FortuneCell | null)[][];
          const { html, tsv } = sheetSelectionToHtmlAndTsv(grid, b.r0, b.r1, b.c0, b.c1);
          if (navigator.clipboard && 'write' in navigator.clipboard && typeof ClipboardItem !== 'undefined') {
            void navigator.clipboard.write([
              new ClipboardItem({
                'text/html': new Blob([html], { type: 'text/html' }),
                'text/plain': new Blob([tsv], { type: 'text/plain' }),
              }),
            ]);
          } else {
            void navigator.clipboard?.writeText?.(tsv);
          }
        }
        if (e.key === 'Escape') {
          if (showFind) setShowFind(false);
          formatPainter.cancel();
        }
      }}
      onMouseUp={() => {
        const painter = formatPainter.getState();
        if (painter.armed && painter.sheetPayload && liveRef.current) {
          setTimeout(() => {
            if (liveRef.current) {
              applySheetFormat(liveRef.current, painter.sheetPayload!);
              formatPainter.didApply();
            }
          }, 30);
        }
        if (liveRef.current) {
          setTimeout(() => {
            if (liveRef.current) {
              const stats = selectionStats(liveRef.current);
              onSelectionChange?.(stats);
            }
          }, 40);
        }
      }}
    >
      <FindPanel
        open={showFind}
        onClose={() => setShowFind(false)}
        supportsReplace={false}
        findText={findText}
        setFindText={setFindText}
        matchCase={matchCase}
        setMatchCase={(mc) => {
          setMatchCase(mc);
          if (findText) {
            const data = getActiveSheetData();
            const matches = findInSheetData(data, findText, { matchCase: mc });
            matchesRef.current = matches;
            setMatchCount(matches.length);
            if (matches.length > 0) {
              setCurrentIndex(0);
              selectMatch(0, matches);
            } else {
              setCurrentIndex(-1);
            }
          }
        }}
        matchCount={matchCount}
        currentIndex={currentIndex}
        onFind={handleFind}
        onFindNext={handleFindNext}
        onFindPrevious={handleFindPrevious}
      />
      <Workbook
        ref={workbookRef}
        data={gridSheets}
        onChange={handleChange}
        showToolbar={false}
        showFormulaBar={true}
        showSheetTabs={false}
        forceCalculation={false}
        cellContextMenu={[]}
        headerContextMenu={[]}
        hooks={hooks}
      />
      {activeValidation && (
        <div
          data-testid="folio-validation-picker"
          style={{
            position: 'absolute',
            top: 6,
            right: 20,
            zIndex: 100,
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            backgroundColor: 'var(--folio-panel)',
            padding: '2px 8px',
            borderRadius: 4,
            border: isCellInvalid ? '2px solid #f59e0b' : '1px solid var(--folio-border, #d1d5db)',
            boxShadow: '0 2px 6px rgba(0,0,0,0.1)',
          }}
        >
          <span style={{ fontSize: 11, color: isCellInvalid ? '#d97706' : 'var(--folio-ink-muted)' }}>
            {isCellInvalid ? t('ribbon.invalidValue') : (t('ribbon.dropdownList') || 'List')}:
          </span>
          <select
            data-testid="folio-validation-dropdown"
            aria-label="Select value"
            value={String(currentCellVal || '')}
            onChange={(e) => {
              const val = e.target.value;
              if (liveRef.current && focusedCell) {
                liveRef.current.setCellValue(focusedCell.row, focusedCell.col, val);
                const fxInput = document.getElementById('luckysheet-functionbox-cell');
                if (fxInput) fxInput.textContent = val;
              }
            }}
            style={{ fontSize: 12, padding: '2px 6px', borderRadius: 3, border: '1px solid #d1d5db' }}
          >
            <option value="">-- Select --</option>
            {validationList.map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
          </select>
        </div>
      )}
      <SheetTabBar
        sheets={sheets}
        onSelectSheet={handleSelectSheet}
        onRenameSheet={handleRenameSheet}
        onReorderSheets={handleReorderSheets}
        onSetSheetColor={handleSetSheetColor}
        onAddSheet={handleAddSheet}
      />
      <SheetChartOverlay
        sheet={activeSheet}
        charts={activeSheet?.charts || []}
        onChangeChart={(updated) => {
          const liveAll = (liveRef.current?.getAllSheets?.() as FortuneSheetData[] | undefined) || sheetsRef.current;
          const next = liveAll.map((s) =>
            s.id === activeSheet?.id
              ? { ...s, charts: (s.charts || []).map((c) => (c.id === updated.id ? updated : c)) }
              : s
          );
          onChangeRef.current(next);
        }}
        onDeleteChart={(chartId) => {
          const liveAll = (liveRef.current?.getAllSheets?.() as FortuneSheetData[] | undefined) || sheetsRef.current;
          const next = liveAll.map((s) =>
            s.id === activeSheet?.id
              ? { ...s, charts: (s.charts || []).filter((c) => c.id !== chartId) }
              : s
          );
          onChangeRef.current(next);
        }}
      />
      {(traceMode || showFormulas || activeSheet?.protected) && (
        <div
          data-testid="sheet-audit-bar"
          style={{
            position: 'absolute',
            bottom: 34,
            right: 14,
            zIndex: 95,
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            padding: '4px 10px',
            borderRadius: 6,
            backgroundColor: 'var(--folio-panel, #ffffff)',
            border: '1px solid var(--folio-border, #cbd5e1)',
            boxShadow: '0 4px 12px rgba(0,0,0,0.12)',
            fontSize: 11,
          }}
        >
          {activeSheet?.protected && (
            <span style={{ color: '#b45309', fontWeight: 600 }}>🔒 {t('ribbon.protectSheet')}</span>
          )}
          {traceMode && focusedCell && (() => {
            const fStr = activeSheet?.data?.[focusedCell.row]?.[focusedCell.col]?.f;
            const refs = typeof fStr === 'string' ? extractFormulaPrecedents(fStr) : [];
            return (
              <span style={{ color: '#0f6cbd' }}>
                {t('ribbon.tracePrecedents')}: {fStr ? `${fStr} (${refs.length} ref)` : '—'}
              </span>
            );
          })()}
          {showFormulas && (
            <span style={{ color: '#0f766e', maxWidth: 320, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {t('ribbon.showFormulas')}:{' '}
              {(activeSheet?.data || [])
                .flatMap((row, r) =>
                  (row || [])
                    .map((cell, c) => (cell?.f ? `R${r + 1}C${c + 1}=${cell.f}` : null))
                    .filter(Boolean)
                )
                .slice(0, 6)
                .join(' · ') || '—'}
            </span>
          )}
        </div>
      )}
      <SheetDialogs
        dialog={activeDialog}
        api={liveRef.current}
        sheets={sheets}
        onClose={() => setActiveDialog(null)}
        onUpdateSheets={(next) => {
          onChangeRef.current(next);
        }}
      />
      {contextMenu && (
        <ContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          commandIds={getContextMenuItems('sheet')}
          context={{ kind: 'spreadsheet', api: liveRef.current }}
          onClose={() => setContextMenu(null)}
        />
      )}
    </div>
  );
});

