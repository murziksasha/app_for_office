import type { FortuneCell, FortuneSheetData } from './adapters';

export interface FunctionCatalogEntry {
  name: string;
  category: 'Math' | 'Statistical' | 'Logical' | 'Text' | 'Lookup' | 'Date' | 'Financial';
  signature: string;
  description: string;
}

export const FUNCTION_CATALOG: FunctionCatalogEntry[] = [
  { name: 'SUM', category: 'Math', signature: 'SUM(number1, [number2], ...)', description: 'Adds all numbers in a range of cells.' },
  { name: 'SUMIF', category: 'Math', signature: 'SUMIF(range, criteria, [sum_range])', description: 'Adds the cells specified by a given condition.' },
  { name: 'ROUND', category: 'Math', signature: 'ROUND(number, num_digits)', description: 'Rounds a number to a specified number of digits.' },
  { name: 'ROUNDUP', category: 'Math', signature: 'ROUNDUP(number, num_digits)', description: 'Rounds a number up, away from zero.' },
  { name: 'ROUNDDOWN', category: 'Math', signature: 'ROUNDDOWN(number, num_digits)', description: 'Rounds a number down, toward zero.' },
  { name: 'ABS', category: 'Math', signature: 'ABS(number)', description: 'Returns the absolute value of a number.' },
  { name: 'SQRT', category: 'Math', signature: 'SQRT(number)', description: 'Returns a positive square root.' },
  { name: 'POWER', category: 'Math', signature: 'POWER(number, power)', description: 'Returns the result of a number raised to a power.' },
  { name: 'MOD', category: 'Math', signature: 'MOD(number, divisor)', description: 'Returns the remainder after number is divided by divisor.' },
  { name: 'AVERAGE', category: 'Statistical', signature: 'AVERAGE(number1, [number2], ...)', description: 'Returns the arithmetic mean of its arguments.' },
  { name: 'AVERAGEIF', category: 'Statistical', signature: 'AVERAGEIF(range, criteria, [average_range])', description: 'Returns the average of all cells that meet a criterion.' },
  { name: 'COUNT', category: 'Statistical', signature: 'COUNT(value1, [value2], ...)', description: 'Counts the number of cells that contain numbers.' },
  { name: 'COUNTA', category: 'Statistical', signature: 'COUNTA(value1, [value2], ...)', description: 'Counts the number of non-empty cells.' },
  { name: 'COUNTIF', category: 'Statistical', signature: 'COUNTIF(range, criteria)', description: 'Counts the number of cells within a range that meet a single condition.' },
  { name: 'MIN', category: 'Statistical', signature: 'MIN(number1, [number2], ...)', description: 'Returns the smallest number in a set of values.' },
  { name: 'MAX', category: 'Statistical', signature: 'MAX(number1, [number2], ...)', description: 'Returns the largest value in a set of values.' },
  { name: 'MEDIAN', category: 'Statistical', signature: 'MEDIAN(number1, [number2], ...)', description: 'Returns the median of the given numbers.' },
  { name: 'STDEV', category: 'Statistical', signature: 'STDEV(number1, [number2], ...)', description: 'Estimates standard deviation based on a sample.' },
  { name: 'IF', category: 'Logical', signature: 'IF(logical_test, value_if_true, [value_if_false])', description: 'Checks whether a condition is met and returns one value if TRUE and another if FALSE.' },
  { name: 'AND', category: 'Logical', signature: 'AND(logical1, [logical2], ...)', description: 'Returns TRUE if all arguments evaluate to TRUE.' },
  { name: 'OR', category: 'Logical', signature: 'OR(logical1, [logical2], ...)', description: 'Returns TRUE if any argument evaluates to TRUE.' },
  { name: 'NOT', category: 'Logical', signature: 'NOT(logical)', description: 'Reverses the logic of its argument.' },
  { name: 'IFERROR', category: 'Logical', signature: 'IFERROR(value, value_if_error)', description: 'Returns a fallback value if a formula evaluates to an error.' },
  { name: 'CONCATENATE', category: 'Text', signature: 'CONCATENATE(text1, [text2], ...)', description: 'Joins several text strings into one text string.' },
  { name: 'LEFT', category: 'Text', signature: 'LEFT(text, [num_chars])', description: 'Returns the specified number of characters from the start of a text string.' },
  { name: 'RIGHT', category: 'Text', signature: 'RIGHT(text, [num_chars])', description: 'Returns the specified number of characters from the end of a text string.' },
  { name: 'MID', category: 'Text', signature: 'MID(text, start_num, num_chars)', description: 'Returns a specific number of characters from a text string.' },
  { name: 'LEN', category: 'Text', signature: 'LEN(text)', description: 'Returns the number of characters in a text string.' },
  { name: 'TRIM', category: 'Text', signature: 'TRIM(text)', description: 'Removes extra spaces from text.' },
  { name: 'UPPER', category: 'Text', signature: 'UPPER(text)', description: 'Converts text to uppercase.' },
  { name: 'LOWER', category: 'Text', signature: 'LOWER(text)', description: 'Converts text to lowercase.' },
  { name: 'VLOOKUP', category: 'Lookup', signature: 'VLOOKUP(lookup_value, table_array, col_index_num, [range_lookup])', description: 'Looks for a value in the leftmost column of a table and returns a value in the same row.' },
  { name: 'HLOOKUP', category: 'Lookup', signature: 'HLOOKUP(lookup_value, table_array, row_index_num, [range_lookup])', description: 'Looks for a value in the top row of a table.' },
  { name: 'INDEX', category: 'Lookup', signature: 'INDEX(array, row_num, [column_num])', description: 'Returns the value at a given row and column in a table.' },
  { name: 'MATCH', category: 'Lookup', signature: 'MATCH(lookup_value, lookup_array, [match_type])', description: 'Searches for an item in a range and returns its relative position.' },
  { name: 'TODAY', category: 'Date', signature: 'TODAY()', description: 'Returns the current date.' },
  { name: 'NOW', category: 'Date', signature: 'NOW()', description: 'Returns the current date and time.' },
  { name: 'YEAR', category: 'Date', signature: 'YEAR(serial_number)', description: 'Returns the year corresponding to a date.' },
  { name: 'MONTH', category: 'Date', signature: 'MONTH(serial_number)', description: 'Returns the month of a date.' },
  { name: 'DAY', category: 'Date', signature: 'DAY(serial_number)', description: 'Returns the day of a date.' },
  { name: 'PMT', category: 'Financial', signature: 'PMT(rate, nper, pv, [fv], [type])', description: 'Calculates the payment for a loan based on constant payments and interest rate.' },
  { name: 'NPV', category: 'Financial', signature: 'NPV(rate, value1, [value2], ...)', description: 'Calculates the net present value of an investment.' },
];

export interface NamedRangeItem {
  name: string;
  ref: string;
}

export function splitColumnValues(
  data: (FortuneCell | null)[][],
  r0: number,
  r1: number,
  col: number,
  delimiter: string
): { rowsUpdated: number; maxColumnsAdded: number } {
  let rowsUpdated = 0;
  let maxColumnsAdded = 0;
  const sep = delimiter === '\\t' ? '\t' : delimiter;

  for (let r = r0; r <= r1; r++) {
    const row = data[r];
    if (!row) continue;
    const cell = row[col];
    const raw = cell?.m ?? (cell?.v != null ? String(cell.v) : '');
    if (!raw || !raw.includes(sep)) continue;
    const parts = raw.split(sep);
    rowsUpdated++;
    maxColumnsAdded = Math.max(maxColumnsAdded, parts.length - 1);
    for (let i = 0; i < parts.length; i++) {
      const targetCol = col + i;
      while (row.length <= targetCol) row.push(null);
      const val = parts[i].trim();
      const num = val !== '' && /^-?\d+(?:\.\d+)?$/.test(val) ? Number(val) : val;
      row[targetCol] = { ...(i === 0 ? row[targetCol] : {}), v: num, m: val };
    }
  }
  return { rowsUpdated, maxColumnsAdded };
}

export function removeDuplicateRowsInData(
  data: (FortuneCell | null)[][],
  r0: number,
  r1: number,
  c0: number,
  c1: number
): number {
  const seen = new Set<string>();
  const kept: (FortuneCell | null)[][] = [];
  let removed = 0;

  for (let r = r0; r <= r1; r++) {
    const row = data[r] || [];
    const sigParts: string[] = [];
    for (let c = c0; c <= c1; c++) {
      const cell = row[c];
      sigParts.push(String(cell?.m ?? cell?.v ?? ''));
    }
    const sig = sigParts.join('\u0001');
    if (seen.has(sig)) {
      removed++;
    } else {
      seen.add(sig);
      const slice: (FortuneCell | null)[] = [];
      for (let c = c0; c <= c1; c++) slice.push(row[c] ?? null);
      kept.push(slice);
    }
  }

  for (let i = 0; i <= r1 - r0; i++) {
    const r = r0 + i;
    if (!data[r]) data[r] = [];
    for (let c = c0; c <= c1; c++) {
      data[r][c] = i < kept.length ? kept[i][c - c0] : null;
    }
  }
  return removed;
}

function colToIndex(letters: string): number {
  let n = 0;
  for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

export function extractFormulaPrecedents(formula: string): Array<{ r0: number; r1: number; c0: number; c1: number }> {
  if (!formula || !formula.startsWith('=')) return [];
  const matches = formula.match(/\$?[A-Z]{1,3}\$?\d+(?::\$?[A-Z]{1,3}\$?\d+)?/gi) || [];
  const results: Array<{ r0: number; r1: number; c0: number; c1: number }> = [];
  for (const token of matches) {
    const clean = token.replace(/\$/g, '');
    const parts = clean.split(':');
    const parseCell = (ref: string) => {
      const m = ref.match(/^([A-Z]+)(\d+)$/i);
      if (!m) return null;
      return { r: Number(m[2]) - 1, c: colToIndex(m[1]) };
    };
    const a = parseCell(parts[0]);
    const b = parts[1] ? parseCell(parts[1]) : a;
    if (a && b) {
      results.push({
        r0: Math.min(a.r, b.r),
        r1: Math.max(a.r, b.r),
        c0: Math.min(a.c, b.c),
        c1: Math.max(a.c, b.c),
      });
    }
  }
  return results;
}

export function applyNamedRangesToSheets(sheets: FortuneSheetData[], namedRanges: NamedRangeItem[]): FortuneSheetData[] {
  return sheets.map((s, idx) => (idx === 0 ? { ...s, namedRanges } : s));
}

export function indexToCol(index: number): string {
  let n = Math.max(0, Math.floor(index));
  let res = '';
  while (n >= 0) {
    res = String.fromCharCode((n % 26) + 65) + res;
    n = Math.floor(n / 26) - 1;
  }
  return res || 'A';
}

export function rangeToRef(r0: number, r1: number, c0: number, c1: number): string {
  const a = `${indexToCol(c0)}${r0 + 1}`;
  const b = `${indexToCol(c1)}${r1 + 1}`;
  return a === b ? `${a}:${b}` : `${a}:${b}`;
}

export function sheetSelectionToHtmlAndTsv(
  data: (FortuneCell | null)[][],
  r0: number,
  r1: number,
  c0: number,
  c1: number
): { html: string; tsv: string; rows: string[][] } {
  const rows: string[][] = [];
  const tsvLines: string[] = [];
  const trList: string[] = [];

  const esc = (s: string) =>
    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  for (let r = r0; r <= r1; r++) {
    const line: string[] = [];
    const tds: string[] = [];
    for (let c = c0; c <= c1; c++) {
      const cell = data[r]?.[c];
      const val = String(cell?.m ?? cell?.v ?? '');
      line.push(val);
      const isHeader = r === r0 && Boolean(cell?.bl);
      const tag = isHeader ? 'th' : 'td';
      const styles: string[] = ['border:1px solid #cbd5e1', 'padding:4px 8px'];
      if (cell?.bg) styles.push(`background-color:${cell.bg}`);
      if (cell?.fc) styles.push(`color:${cell.fc}`);
      if (cell?.bl) styles.push('font-weight:bold');
      tds.push(`<${tag} style="${styles.join(';')}">${esc(val)}</${tag}>`);
    }
    rows.push(line);
    tsvLines.push(line.join('\t'));
    trList.push(`<tr>${tds.join('')}</tr>`);
  }

  const html = `<table data-folio-table="1" style="border-collapse:collapse">${trList.join('')}</table>`;
  return { html, tsv: tsvLines.join('\n'), rows };
}
