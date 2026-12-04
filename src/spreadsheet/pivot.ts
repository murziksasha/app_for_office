import type { FortuneCell, FortuneSheetData } from './adapters';
import { parseChartRangeRef } from './charts';

export type PivotAgg = 'sum' | 'count' | 'avg' | 'min' | 'max';

export interface PivotConfig {
  id: string;
  name: string;
  sourceSheet: string;
  sourceRange: string;
  rowField: string;
  colField?: string;
  valueField: string;
  agg: PivotAgg;
}

export function extractPivotFields(sheet: FortuneSheetData | undefined, rangeRef: string): string[] {
  const bounds = parseChartRangeRef(rangeRef);
  if (!sheet || !bounds) return [];
  const row = sheet.data?.[bounds.r0] || [];
  const fields: string[] = [];
  for (let c = bounds.c0; c <= bounds.c1; c++) {
    const cell = row[c];
    const text = String(cell?.m ?? cell?.v ?? '').trim();
    fields.push(text || `Column ${c - bounds.c0 + 1}`);
  }
  return fields;
}

function aggregate(nums: number[], agg: PivotAgg): number {
  if (nums.length === 0) return 0;
  switch (agg) {
    case 'sum':
      return nums.reduce((a, b) => a + b, 0);
    case 'count':
      return nums.length;
    case 'avg':
      return Math.round((nums.reduce((a, b) => a + b, 0) / nums.length) * 100) / 100;
    case 'min':
      return Math.min(...nums);
    case 'max':
      return Math.max(...nums);
  }
}

export function buildPivotTableGrid(
  sourceSheet: FortuneSheetData,
  config: PivotConfig
): (FortuneCell | null)[][] {
  const bounds = parseChartRangeRef(config.sourceRange);
  if (!bounds) return [[{ v: 'Invalid Pivot Range' }]];

  const headers = extractPivotFields(sourceSheet, config.sourceRange);
  const rowIdx = Math.max(0, headers.indexOf(config.rowField));
  const colIdx = config.colField ? headers.indexOf(config.colField) : -1;
  const valIdx = Math.max(0, headers.indexOf(config.valueField));

  const rowKeys: string[] = [];
  const colKeys: string[] = [];
  const buckets = new Map<string, number[]>();

  for (let r = bounds.r0 + 1; r <= bounds.r1; r++) {
    const row = sourceSheet.data?.[r];
    if (!row) continue;
    const rKey = String(row[bounds.c0 + rowIdx]?.m ?? row[bounds.c0 + rowIdx]?.v ?? '').trim() || '(Blank)';
    const cKey =
      colIdx >= 0
        ? String(row[bounds.c0 + colIdx]?.m ?? row[bounds.c0 + colIdx]?.v ?? '').trim() || '(Blank)'
        : `${config.agg.toUpperCase()} of ${config.valueField}`;

    if (!rowKeys.includes(rKey)) rowKeys.push(rKey);
    if (!colKeys.includes(cKey)) colKeys.push(cKey);

    const valCell = row[bounds.c0 + valIdx];
    const num =
      typeof valCell?.v === 'number'
        ? valCell.v
        : Number(String(valCell?.m ?? valCell?.v ?? '').replace(/,/g, '').trim());
    const key = `${rKey}\u0001${cKey}`;
    const list = buckets.get(key) || [];
    if (config.agg === 'count') {
      if (valCell?.v != null && valCell?.v !== '') list.push(1);
    } else if (Number.isFinite(num)) {
      list.push(num);
    }
    buckets.set(key, list);
  }

  const grid: (FortuneCell | null)[][] = [];
  // Header row
  const headerRow: FortuneCell[] = [{ v: config.rowField, bl: 1, bg: '#deecf9' }];
  for (const ck of colKeys) headerRow.push({ v: ck, bl: 1, bg: '#deecf9', ht: 2 });
  if (colKeys.length > 1) headerRow.push({ v: 'Grand Total', bl: 1, bg: '#deecf9', ht: 2 });
  grid.push(headerRow);

  // Data rows
  const colTotals: number[][] = colKeys.map(() => []);
  for (const rk of rowKeys) {
    const line: FortuneCell[] = [{ v: rk, bl: 1 }];
    const rowVals: number[] = [];
    colKeys.forEach((ck, cIdx) => {
      const vals = buckets.get(`${rk}\u0001${ck}`) || [];
      const aggVal = vals.length > 0 ? aggregate(vals, config.agg) : 0;
      rowVals.push(...vals);
      colTotals[cIdx].push(...vals);
      line.push({ v: aggVal, ct: { fa: '#,##0.##', t: 'n' }, ht: 2 });
    });
    if (colKeys.length > 1) {
      line.push({ v: aggregate(rowVals, config.agg), bl: 1, ct: { fa: '#,##0.##', t: 'n' }, ht: 2 });
    }
    grid.push(line);
  }

  // Grand Total row
  const totalRow: FortuneCell[] = [{ v: 'Grand Total', bl: 1, bg: '#f1f5f9' }];
  const allNums: number[] = [];
  colTotals.forEach((nums) => {
    allNums.push(...nums);
    totalRow.push({ v: aggregate(nums, config.agg), bl: 1, bg: '#f1f5f9', ct: { fa: '#,##0.##', t: 'n' }, ht: 2 });
  });
  if (colKeys.length > 1) {
    totalRow.push({ v: aggregate(allNums, config.agg), bl: 1, bg: '#f1f5f9', ct: { fa: '#,##0.##', t: 'n' }, ht: 2 });
  }
  grid.push(totalRow);

  return grid;
}

export function createPivotSheet(
  sourceSheet: FortuneSheetData,
  config: PivotConfig,
  order: number
): FortuneSheetData {
  const grid = buildPivotTableGrid(sourceSheet, config);
  const rows = Math.max(40, grid.length + 5);
  const cols = Math.max(15, (grid[0]?.length || 3) + 3);
  const padded: (FortuneCell | null)[][] = Array.from({ length: rows }, (_, r) =>
    Array.from({ length: cols }, (__, c) => grid[r]?.[c] ?? null)
  );
  return {
    name: config.name,
    id: `pivot_${Date.now()}`,
    status: 1,
    order,
    row: rows,
    column: cols,
    data: padded,
    pivotConfig: config,
  };
}

