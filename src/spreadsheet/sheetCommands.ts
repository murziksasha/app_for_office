import type { WorkbookInstance } from '@fortune-sheet/react';
import type { FortuneSheetData } from './adapters';
import type { CellStyle } from '@fortune-sheet/core';
import { SheetPrintSetup, normalizePrintSetup } from './sheetPrint';
import { applyConditionalFormatting, clearConditionalFormatting, type ConditionalFormatKind } from './conditionalFormat';
import { removeDuplicateRowsInData, splitColumnValues } from './sheetTools';

type StyleAttr = keyof CellStyle;

function selection(api: WorkbookInstance) {
  const sel = api.getSelection()?.[0];
  if (!sel?.row?.length || !sel.column?.length) return null;
  return { row: sel.row, column: sel.column };
}

function focusCell(api: WorkbookInstance) {
  const range = selection(api);
  if (!range) return null;
  return { range, row: Math.min(...range.row), column: Math.min(...range.column) };
}

export function toggleSheetMark(api: WorkbookInstance, attr: 'bl' | 'it' | 'un') {
  const cell = focusCell(api);
  if (!cell) return;
  const current = api.getCellValue(cell.row, cell.column, { type: attr });
  api.setCellFormatByRange(attr, current ? 0 : 1, cell.range);
}

export function setSheetStyle(api: WorkbookInstance, attr: StyleAttr, value: CellStyle[StyleAttr]) {
  const cell = focusCell(api);
  if (!cell) return;
  api.setCellFormatByRange(attr, value, cell.range);
}

export function toggleSheetWrap(api: WorkbookInstance) {
  const cell = focusCell(api);
  if (!cell) return;
  const current = api.getCellValue(cell.row, cell.column, { type: 'tb' });
  api.setCellFormatByRange('tb', current === '1' || current === 1 ? '0' : '1', cell.range);
}

export function setSheetNumberFormat(api: WorkbookInstance, fa: string, t: string) {
  const cell = focusCell(api);
  if (!cell) return;
  api.setCellFormatByRange('ct', { fa, t }, cell.range);
}

export function insertSheetAxis(api: WorkbookInstance, type: 'row' | 'column') {
  const cell = focusCell(api);
  if (!cell) return;
  const index = type === 'row' ? Math.min(...cell.range.row) : Math.min(...cell.range.column);
  api.insertRowOrColumn(type, index, 1, 'lefttop');
}

export function deleteSheetAxis(api: WorkbookInstance, type: 'row' | 'column') {
  const cell = focusCell(api);
  if (!cell) return;
  const indexes = type === 'row' ? cell.range.row : cell.range.column;
  api.deleteRowOrColumn(type, Math.min(...indexes), Math.max(...indexes));
}

export function clearSheetSelection(api: WorkbookInstance) {
  const cell = focusCell(api);
  if (!cell) return;
  const r0 = Math.min(...cell.range.row);
  const r1 = Math.max(...cell.range.row);
  const c0 = Math.min(...cell.range.column);
  const c1 = Math.max(...cell.range.column);
  for (let row = r0; row <= r1; row += 1) {
    for (let column = c0; column <= c1; column += 1) {
      api.clearCell(row, column);
    }
  }
}

function bounds(range: { row: number[]; column: number[] }) {
  return {
    r0: Math.min(...range.row),
    r1: Math.max(...range.row),
    c0: Math.min(...range.column),
    c1: Math.max(...range.column),
  };
}

function columnName(index: number): string {
  let n = index + 1;
  let name = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    name = String.fromCharCode(65 + rem) + name;
    n = Math.floor((n - 1) / 26);
  }
  return name;
}

type GridCell = {
  v?: unknown;
  m?: unknown;
  f?: string;
  mc?: { rs?: number };
  ct?: { t?: string; s?: { v?: string }[] };
} | null;

function inlineText(cell: GridCell): string | null {
  if (cell?.ct?.t !== 'inlineStr' || !cell.ct.s) return null;
  return cell.ct.s.map((part) => part.v ?? '').join('');
}

function gridOf(api: WorkbookInstance): GridCell[][] | null {
  const data = api.getSheet()?.data;
  return data ? (data as GridCell[][]) : null;
}

function filled(grid: GridCell[][], row: number, column: number) {
  const cell = grid[row]?.[column];
  if (!cell) return false;
  const inline = inlineText(cell);
  return (cell.v != null && cell.v !== '') || (cell.m != null && cell.m !== '') || cell.f != null || (inline != null && inline !== '');
}

function regionAround(grid: GridCell[][], row: number, column: number) {
  if (!filled(grid, row, column)) return { r0: row, r1: row, c0: column, c1: column };
  const seen = new Set<string>();
  const stack: [number, number][] = [[row, column]];
  let r0 = row;
  let r1 = row;
  let c0 = column;
  let c1 = column;
  while (stack.length) {
    const [r, c] = stack.pop() as [number, number];
    const key = `${r}_${c}`;
    if (seen.has(key)) continue;
    if (r < 0 || c < 0 || Math.abs(r - row) > 500 || Math.abs(c - column) > 100) continue;
    if (!filled(grid, r, c)) continue;
    seen.add(key);
    r0 = Math.min(r0, r);
    r1 = Math.max(r1, r);
    c0 = Math.min(c0, c);
    c1 = Math.max(c1, c);
    stack.push([r - 1, c], [r + 1, c], [r, c - 1], [r, c + 1]);
  }
  return { r0, r1, c0, c1 };
}

function normalizedRange(range: { row: number[]; column: number[] }) {
  const { r0, r1, c0, c1 } = bounds(range);
  return { row: [r0, r1], column: [c0, c1] };
}

export function mergeSheetSelection(api: WorkbookInstance) {
  const cell = focusCell(api);
  if (!cell) return;
  api.mergeCells([normalizedRange(cell.range)], 'merge-all');
}

export function unmergeSheetSelection(api: WorkbookInstance) {
  const cell = focusCell(api);
  if (!cell) return;
  api.cancelMerge([normalizedRange(cell.range)]);
}

export function setSheetFill(api: WorkbookInstance, color: string | null) {
  const cell = focusCell(api);
  if (!cell) return;
  api.setCellFormatByRange('bg', color ?? '', normalizedRange(cell.range));
}

export function setSheetBorder(
  api: WorkbookInstance,
  borderType: 'border-all' | 'border-none' | 'border-outside' | 'border-bottom' | 'border-top' | 'border-left' | 'border-right',
  style = '1',
  color = '#000000'
) {
  const cell = focusCell(api);
  if (!cell) return;
  const { r0, r1, c0, c1 } = bounds(cell.range);
  (api.setCellFormat as (row: number, column: number, attr: string, value: unknown) => void)(r0, c0, 'bd', {
    rangeType: 'range',
    borderType,
    color,
    style,
    range: [{ row: [r0, r1], column: [c0, c1] }],
  });
}

export function freezeSheet(api: WorkbookInstance, type: 'row' | 'column') {
  api.freeze(type, { row: 0, column: 0 });
}

export function freezeAtSelectionMath(row: number, col: number) {
  if (row <= 0 && col <= 0) return null;
  if (row > 0 && col > 0) {
    return {
      type: 'rangeBoth' as const,
      range: { row_focus: row - 1, column_focus: col - 1 },
    };
  }
  if (row > 0) {
    return {
      type: 'rangeRow' as const,
      range: { row_focus: row - 1, column_focus: 0 },
    };
  }
  return {
    type: 'rangeColumn' as const,
    range: { row_focus: 0, column_focus: col - 1 },
  };
}

export function freezeSheetAtSelection(api: WorkbookInstance) {
  const cell = focusCell(api);
  if (!cell) return;
  const math = freezeAtSelectionMath(cell.row, cell.column);
  if (!math) return;
  api.freeze(math.type as any, { row: math.range.row_focus, column: math.range.column_focus });
}

export function validateSheetName(
  name: string,
  existingNames: string[],
  currentName?: string
): { valid: boolean; error?: 'empty' | 'duplicate' } {
  const trimmed = name.trim();
  if (!trimmed) {
    return { valid: false, error: 'empty' };
  }
  const isDuplicate = existingNames.some(
    (n) => n.trim().toLowerCase() === trimmed.toLowerCase() && n.trim().toLowerCase() !== (currentName || '').trim().toLowerCase()
  );
  if (isDuplicate) {
    return { valid: false, error: 'duplicate' };
  }
  return { valid: true };
}

export function addSheetDataValidation(api: WorkbookInstance, list: string[] = ['Alpha', 'Beta', 'Gamma']) {
  const cell = focusCell(api);
  if (!cell) return;
  const sheet = api.getSheet();
  if (!sheet) return;
  const { r0, r1, c0, c1 } = bounds(cell.range);
  const rule = {
    range: { row: [r0, r1] as [number, number], column: [c0, c1] as [number, number] },
    list,
  };
  const existing = (sheet as any).dataValidations || [];
  commitSheet(api, {
    ...sheet,
    dataValidations: [...existing, rule],
  } as any);
}

// updateSheet assigns `.data` on the object we pass in. A later strict-mode
// replay freezes that object, so a plain sheet copy throws and drops the edit.
function commitSheet(api: WorkbookInstance, sheet: NonNullable<ReturnType<WorkbookInstance['getSheet']>>) {
  const { celldata: _celldata, ...rest } = sheet;
  const next = { ...rest };
  let data = next.data;
  Object.defineProperty(next, 'data', {
    configurable: true,
    enumerable: true,
    get: () => data,
    set: (value) => { data = value; },
  });
  api.updateSheet([next]);
}

export function unfreezeSheet(api: WorkbookInstance) {
  const sheet = api.getSheet();
  if (!sheet?.frozen) return;
  const next = { ...sheet };
  delete next.frozen;
  commitSheet(api, next);
}

export function setSheetPrintSetup(api: WorkbookInstance, setup: Partial<SheetPrintSetup>) {
  const sheet = api.getSheet();
  if (!sheet) return;
  const current = normalizePrintSetup((sheet as any).printSetup);
  const next = normalizePrintSetup({ ...current, ...setup });
  commitSheet(api, {
    ...sheet,
    printSetup: next,
  } as any);
}

function sortValue(cell: GridCell): unknown {
  if (!cell) return null;
  const inline = inlineText(cell);
  if (inline != null && inline !== '') return inline;
  if (cell.v != null && cell.v !== '') return cell.v;
  if (cell.m != null && cell.m !== '') return cell.m;
  return null;
}

function compareSort(a: unknown, b: unknown, asc: boolean): number {
  const aEmpty = a == null || a === '';
  const bEmpty = b == null || b === '';
  if (aEmpty && bEmpty) return 0;
  if (aEmpty) return 1;
  if (bEmpty) return -1;
  const aNum = typeof a === 'number' ? a : typeof a === 'string' && /^-?\d+(?:\.\d+)?$/.test(a.trim()) ? Number(a) : null;
  const bNum = typeof b === 'number' ? b : typeof b === 'string' && /^-?\d+(?:\.\d+)?$/.test(b.trim()) ? Number(b) : null;
  if (aNum != null && bNum != null) return asc ? aNum - bNum : bNum - aNum;
  const cmp = String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' });
  return asc ? cmp : -cmp;
}

export function sortSheetSelection(api: WorkbookInstance, asc: boolean) {
  const grid = gridOf(api);
  const cell = focusCell(api);
  if (!grid || !cell) return;
  const selected = bounds(cell.range);
  const single = selected.r0 === selected.r1 && selected.c0 === selected.c1;
  const range = single ? regionAround(grid, selected.r0, selected.c0) : selected;
  const key = single ? selected.c0 - range.c0 : 0;
  let start = range.r0;
  const first = sortValue(grid[start]?.[range.c0 + key] ?? null);
  const laterNumeric = grid.slice(start + 1, range.r1 + 1).some((row) => typeof sortValue(row?.[range.c0 + key] ?? null) === 'number');
  if (typeof first === 'string' && laterNumeric) start += 1;
  if (start >= range.r1) return;

  const rows: GridCell[][] = [];
  for (let r = start; r <= range.r1; r += 1) {
    const slice: GridCell[] = [];
    for (let c = range.c0; c <= range.c1; c += 1) {
      const value = grid[r]?.[c] ?? null;
      if (value?.mc) return;
      slice.push(value ? { ...value } : null);
    }
    rows.push(slice);
  }
  rows.sort((a, b) => compareSort(sortValue(a[key] ?? null), sortValue(b[key] ?? null), asc));
  api.setCellValuesByRange(rows, { row: [start, range.r1], column: [range.c0, range.c1] });
}

export function toggleSheetFilter(api: WorkbookInstance) {
  const sheet = api.getSheet();
  const grid = gridOf(api);
  const cell = focusCell(api);
  if (!sheet?.id || !grid) return;
  if (sheet.filter_select) {
    const next = { ...sheet };
    delete next.filter_select;
    delete next.filter;
    commitSheet(api, next);
    return;
  }
  if (!cell) return;
  const selected = bounds(cell.range);
  const single = selected.r0 === selected.r1 && selected.c0 === selected.c1;
  const range = single ? regionAround(grid, selected.r0, selected.c0) : selected;
  commitSheet(api, {
    ...sheet,
    filter_select: { row: [range.r0, range.r1], column: [range.c0, range.c1] },
  });
}

function numericValue(cell: GridCell): number | null {
  const inline = inlineText(cell);
  const value = inline != null && inline !== '' ? inline : cell?.v;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && /^-?\d+(?:\.\d+)?$/.test(value.trim())) return Number(value);
  return null;
}

function mirrorFormulaBar(text: string) {
  const input = document.getElementById('luckysheet-functionbox-cell');
  if (input) input.textContent = text;
}

function numericRun(grid: GridCell[][], row: number, column: number, dr: number, dc: number) {
  let endRow = row + dr;
  let endCol = column + dc;
  if (numericValue(grid[endRow]?.[endCol] ?? null) == null) return null;
  let startRow = endRow;
  let startCol = endCol;
  while (numericValue(grid[startRow + dr]?.[startCol + dc] ?? null) != null) {
    startRow += dr;
    startCol += dc;
  }
  return { startRow, startCol, endRow, endCol };
}

export function autoSumSheet(api: WorkbookInstance) {
  const grid = gridOf(api);
  const cell = focusCell(api);
  if (!grid || !cell) return;
  const { r0, r1, c0, c1 } = bounds(cell.range);
  if (r0 === r1 && c0 === c1) {
    const above = numericRun(grid, r0, c0, -1, 0);
    if (above) {
      const formula = `=SUM(${columnName(c0)}${above.startRow + 1}:${columnName(c0)}${above.endRow + 1})`;
      api.setCellValue(r0, c0, formula);
      mirrorFormulaBar(formula);
      return;
    }
    const left = numericRun(grid, r0, c0, 0, -1);
    if (left) {
      const formula = `=SUM(${columnName(left.startCol)}${r0 + 1}:${columnName(left.endCol)}${r0 + 1})`;
      api.setCellValue(r0, c0, formula);
      mirrorFormulaBar(formula);
    }
    return;
  }
  if (r0 === r1) {
    api.setCellValue(r0, c1 + 1, `=SUM(${columnName(c0)}${r0 + 1}:${columnName(c1)}${r0 + 1})`);
    return;
  }
  for (let column = c0; column <= c1; column += 1) {
    api.setCellValue(r1 + 1, column, `=SUM(${columnName(column)}${r0 + 1}:${columnName(column)}${r1 + 1})`);
  }
}

export interface SheetSelectionStats {
  cellCount: number;
  count: number;
  sum: number;
  average: number;
}

export function selectionStats(api: WorkbookInstance): SheetSelectionStats | null {
  const sel = api.getSelection()?.[0];
  if (!sel?.row?.length || !sel.column?.length) return null;
  const r0 = Math.min(...sel.row);
  const r1 = Math.max(...sel.row);
  const c0 = Math.min(...sel.column);
  const c1 = Math.max(...sel.column);

  const cellCount = (r1 - r0 + 1) * (c1 - c0 + 1);
  if (cellCount <= 1) return null;

  let count = 0;
  let sum = 0;
  let numericCount = 0;

  for (let r = r0; r <= r1; r++) {
    for (let c = c0; c <= c1; c++) {
      let raw = api.getCellValue(r, c);
      if (raw === undefined) {
        raw = api.getCellValue(r, c, { type: 'v' });
      }
      const val = raw !== null && typeof raw === 'object' && 'v' in raw ? (raw as any).v : raw;

      if (val !== undefined && val !== null && val !== '') {
        count++;
        if (typeof val === 'number' && !Number.isNaN(val)) {
          sum += val;
          numericCount++;
        }
      }
    }
  }

  const average = numericCount > 0 ? sum / numericCount : 0;
  return {
    cellCount,
    count,
    sum,
    average,
  };
}

function parseYmd(val: unknown): number | null {
  if (typeof val !== 'string') return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(val.trim());
  if (!match) return null;
  const y = parseInt(match[1], 10);
  const m = parseInt(match[2], 10);
  const d = parseInt(match[3], 10);
  return Date.UTC(y, m - 1, d);
}

function formatYmd(ms: number): string {
  const dt = new Date(ms);
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getRawValue(api: WorkbookInstance, row: number, column: number): unknown {
  let raw = api.getCellValue(row, column);
  if (raw === undefined) {
    raw = api.getCellValue(row, column, { type: 'v' });
  }
  if (raw !== null && typeof raw === 'object' && 'v' in raw) {
    return (raw as { v?: unknown }).v;
  }
  return raw;
}

export function fillSheetSelection(api: WorkbookInstance, mode: 'copy' | 'series' = 'series') {
  const cell = focusCell(api);
  if (!cell) return;
  const { r0, r1, c0, c1 } = bounds(cell.range);
  if (r0 === r1 && c0 === c1) return;

  if (mode === 'copy') {
    const seed = getRawValue(api, r0, c0);
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        if (r === r0 && c === c0) continue;
        api.setCellValue(r, c, seed);
      }
    }
    return;
  }

  // mode === 'series'
  const isVertical = r1 > r0;
  if (isVertical) {
    for (let c = c0; c <= c1; c++) {
      const val0 = getRawValue(api, r0, c);
      if (val0 == null || val0 === '') continue;

      const date0 = parseYmd(val0);
      if (date0 !== null) {
        const val1 = r1 > r0 ? getRawValue(api, r0 + 1, c) : null;
        const date1 = parseYmd(val1);
        let stepDays = 1;
        let startRow = r0 + 1;
        if (date1 !== null) {
          stepDays = Math.round((date1 - date0) / 86400000) || 1;
          startRow = r0 + 2;
        }
        for (let r = startRow; r <= r1; r++) {
          const nextMs = date0 + (r - r0) * stepDays * 86400000;
          api.setCellValue(r, c, formatYmd(nextMs));
        }
      } else {
        const num0 = typeof val0 === 'number' ? val0 : /^-?\d+(?:\.\d+)?$/.test(String(val0).trim()) ? Number(val0) : null;
        if (num0 !== null) {
          const val1 = r1 > r0 ? getRawValue(api, r0 + 1, c) : null;
          const num1 = val1 != null && val1 !== '' && !isNaN(Number(val1)) ? Number(val1) : null;
          let step = 1;
          let startRow = r0 + 1;
          if (num1 !== null) {
            step = num1 - num0;
            startRow = r0 + 2;
          }
          for (let r = startRow; r <= r1; r++) {
            api.setCellValue(r, c, num0 + (r - r0) * step);
          }
        }
      }
    }
  } else {
    // Horizontal series (c1 > c0)
    for (let r = r0; r <= r1; r++) {
      const val0 = getRawValue(api, r, c0);
      if (val0 == null || val0 === '') continue;

      const date0 = parseYmd(val0);
      if (date0 !== null) {
        const val1 = c1 > c0 ? getRawValue(api, r, c0 + 1) : null;
        const date1 = parseYmd(val1);
        let stepDays = 1;
        let startCol = c0 + 1;
        if (date1 !== null) {
          stepDays = Math.round((date1 - date0) / 86400000) || 1;
          startCol = c0 + 2;
        }
        for (let c = startCol; c <= c1; c++) {
          const nextMs = date0 + (c - c0) * stepDays * 86400000;
          api.setCellValue(r, c, formatYmd(nextMs));
        }
      } else {
        const num0 = typeof val0 === 'number' ? val0 : /^-?\d+(?:\.\d+)?$/.test(String(val0).trim()) ? Number(val0) : null;
        if (num0 !== null) {
          const val1 = c1 > c0 ? getRawValue(api, r, c0 + 1) : null;
          const num1 = val1 != null && val1 !== '' && !isNaN(Number(val1)) ? Number(val1) : null;
          let step = 1;
          let startCol = c0 + 1;
          if (num1 !== null) {
            step = num1 - num0;
            startCol = c0 + 2;
          }
          for (let c = startCol; c <= c1; c++) {
            api.setCellValue(r, c, num0 + (c - c0) * step);
          }
        }
      }
    }
  }
}

export type SheetUiAction =
  | { type: 'open-function-wizard' }
  | { type: 'open-cf' }
  | { type: 'open-name-manager' }
  | { type: 'open-comment' }
  | { type: 'open-text-to-columns' }
  | { type: 'open-insert-chart'; kind?: 'column' | 'bar' | 'line' | 'pie' | 'scatter' }
  | { type: 'open-pivot' }
  | { type: 'toggle-trace-precedents' }
  | { type: 'toggle-show-formulas' }
  | { type: 'toggle-protect-sheet' }
  | { type: 'copy-rich-selection' };

const sheetUiListeners = new Set<(action: SheetUiAction) => void>();

export function emitSheetUiAction(action: SheetUiAction): void {
  for (const fn of sheetUiListeners) {
    try {
      fn(action);
    } catch {
      // ignore listener errors
    }
  }
}

export function onSheetUiAction(listener: (action: SheetUiAction) => void): () => void {
  sheetUiListeners.add(listener);
  return () => {
    sheetUiListeners.delete(listener);
  };
}

export function getSelectedRangeRef(api: WorkbookInstance | null): string {
  if (!api) return 'A1:C5';
  try {
    const sel = focusCell(api);
    if (!sel) return 'A1:C5';
    const b = bounds(sel.range);
    const colLabel = (idx: number) => {
      let n = idx;
      let out = '';
      while (n >= 0) {
        out = String.fromCharCode((n % 26) + 65) + out;
        n = Math.floor(n / 26) - 1;
      }
      return out || 'A';
    };
    const a = `${colLabel(b.c0)}${b.r0 + 1}`;
    const c = `${colLabel(b.c1)}${b.r1 + 1}`;
    return `${a}:${c}`;
  } catch {
    return 'A1:C5';
  }
}

export function setCellComment(api: WorkbookInstance, text: string) {
  const cell = focusCell(api);
  const sheet = api.getSheet() as any;
  if (!cell || !sheet?.data) return;
  const { r0, c0 } = bounds(cell.range);
  const data = (sheet.data as any[][]).map((row) => (row ? [...row] : []));
  while (data.length <= r0) data.push([]);
  while (data[r0].length <= c0) data[r0].push(null);
  const existing = data[r0][c0] ? { ...data[r0][c0] } : { v: '', m: '' };
  if (text.trim()) {
    existing.ps = { left: null, top: null, width: null, height: null, value: text.trim(), isShow: false };
  } else {
    delete existing.ps;
  }
  data[r0][c0] = existing;
  commitSheet(api, { ...sheet, data });
}

export function getActiveCellComment(api: WorkbookInstance | null): string {
  if (!api) return '';
  try {
    const cell = focusCell(api);
    const sheet = api.getSheet() as any;
    if (!cell || !sheet?.data) return '';
    const { r0, c0 } = bounds(cell.range);
    return sheet.data[r0]?.[c0]?.ps?.value || '';
  } catch {
    return '';
  }
}

export function insertFunctionCall(api: WorkbookInstance, fnName: string, argsRef?: string) {
  const cell = focusCell(api);
  if (!cell) return;
  const formula = argsRef ? `=${fnName}(${argsRef})` : `=${fnName}()`;
  api.setCellValue(cell.row, cell.column, formula);
}

export function formatSelectionAsTable(api: WorkbookInstance, preset: 'blue' | 'green' | 'slate' = 'blue') {
  const cell = focusCell(api);
  if (!cell) return;
  const { r0, r1, c0, c1 } = bounds(cell.range);
  const palettes = {
    blue: { headerBg: '#0f6cbd', headerFg: '#ffffff', stripeBg: '#f0f6ff', border: '#93c5fd' },
    green: { headerBg: '#107c41', headerFg: '#ffffff', stripeBg: '#f0fdf4', border: '#86efac' },
    slate: { headerBg: '#334155', headerFg: '#ffffff', stripeBg: '#f8fafc', border: '#cbd5e1' },
  };
  const pal = palettes[preset];
  // Header row styling
  api.setCellFormatByRange('bg', pal.headerBg, { row: [r0, r0], column: [c0, c1] });
  api.setCellFormatByRange('fc', pal.headerFg, { row: [r0, r0], column: [c0, c1] });
  api.setCellFormatByRange('bl', 1, { row: [r0, r0], column: [c0, c1] });
  // Alternating stripes
  for (let r = r0 + 1; r <= r1; r++) {
    if ((r - r0) % 2 === 1) {
      api.setCellFormatByRange('bg', pal.stripeBg, { row: [r, r], column: [c0, c1] });
    }
  }
  setSheetBorder(api, 'border-all', '1', pal.border);
}

export function setActiveSheetProtected(api: WorkbookInstance, nextProtected: boolean) {
  const sheet = api.getSheet() as any;
  if (!sheet) return;
  commitSheet(api, { ...sheet, protected: nextProtected });
}

export function getSelectionBounds(api: WorkbookInstance | null): { r0: number; r1: number; c0: number; c1: number } {
  if (!api) return { r0: 0, r1: 0, c0: 0, c1: 0 };
  try {
    const cell = focusCell(api);
    if (!cell) return { r0: 0, r1: 0, c0: 0, c1: 0 };
    return bounds(cell.range);
  } catch {
    return { r0: 0, r1: 0, c0: 0, c1: 0 };
  }
}

export function applyConditionalRule(
  api: WorkbookInstance,
  kind: ConditionalFormatKind,
  value: number,
  color: string
) {
  const sheet = api.getSheet() as unknown as FortuneSheetData | undefined;
  const cell = focusCell(api);
  if (!sheet || !cell) return;
  const b = bounds(cell.range);
  const nextSheet: FortuneSheetData = {
    ...sheet,
    data: (sheet.data || []).map((r) => (r ? r.map((c) => (c ? { ...c } : null)) : [])),
    conditionalFormats: [
      ...(sheet.conditionalFormats || []),
      {
        id: `cf_${Date.now()}`,
        range: { row: [b.r0, b.r1], column: [b.c0, b.c1] },
        kind,
        value,
        colors: kind === 'scale' ? ['#f87171', '#facc15', '#4ade80'] : [color],
      },
    ],
  };
  applyConditionalFormatting(nextSheet);
  commitSheet(api, nextSheet as any);
}

export function clearConditionalRules(api: WorkbookInstance) {
  const sheet = api.getSheet() as unknown as FortuneSheetData | undefined;
  if (!sheet) return;
  const nextSheet: FortuneSheetData = {
    ...sheet,
    data: (sheet.data || []).map((r) => (r ? r.map((c) => (c ? { ...c } : null)) : [])),
  };
  clearConditionalFormatting(nextSheet);
  commitSheet(api, nextSheet as any);
}

export function runTextToColumns(api: WorkbookInstance, delimiter: string): number {
  const sheet = api.getSheet() as unknown as FortuneSheetData | undefined;
  const cell = focusCell(api);
  if (!sheet?.data || !cell) return 0;
  const b = bounds(cell.range);
  const cloned = sheet.data.map((r) => (r ? r.map((c) => (c ? { ...c } : null)) : []));
  const res = splitColumnValues(cloned, b.r0, b.r1, b.c0, delimiter);
  if (res.rowsUpdated > 0) {
    commitSheet(api, { ...(sheet as any), data: cloned });
  }
  return res.rowsUpdated;
}

export function runRemoveDuplicates(api: WorkbookInstance): number {
  const sheet = api.getSheet() as unknown as FortuneSheetData | undefined;
  const cell = focusCell(api);
  if (!sheet?.data || !cell) return 0;
  const b = bounds(cell.range);
  const cloned = sheet.data.map((r) => (r ? r.map((c) => (c ? { ...c } : null)) : []));
  const removed = removeDuplicateRowsInData(cloned, b.r0, b.r1, b.c0, b.c1);
  if (removed > 0) {
    commitSheet(api, { ...(sheet as any), data: cloned });
  }
  return removed;
}

/** Copies the active sheet after itself. Formulas that name the old sheet stay as written. */
export function duplicateActiveSheet(sheets: FortuneSheetData[]): FortuneSheetData[] | null {
  if (!sheets.length) return null;
  const found = sheets.findIndex((sheet) => sheet.status === 1);
  const index = found >= 0 ? found : 0;
  const source = sheets[index];
  const used = new Set(sheets.map((sheet) => sheet.name));
  const base = source.name || 'Sheet';
  let n = 2;
  let name = `${base} (2)`;
  while (used.has(name)) {
    n += 1;
    name = `${base} (${n})`;
  }
  const copy = structuredClone(source);
  copy.name = name;
  copy.id = `sheet_copy_${Date.now()}_${n}`;
  copy.status = 1;
  const next = sheets.map((sheet) => ({ ...sheet, status: 0 }));
  next.splice(index + 1, 0, copy);
  return next.map((sheet, order) => ({ ...sheet, order, status: sheet.id === copy.id ? 1 : 0 }));
}
