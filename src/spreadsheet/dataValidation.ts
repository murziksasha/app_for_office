import { parseSheetRange } from './formula/refs';

export type ValidationErrorStyle = 'stop' | 'warning' | 'information';

export interface DataValidationRule {
  range: { row: [number, number]; column: [number, number] };
  list: string[];
  /** `range` keeps the original cross-sheet formula. `list` is a literal dropdown. */
  source?: { kind: 'list' } | { kind: 'range'; ref: string };
  errorStyle?: ValidationErrorStyle;
}

export function isCellInRange(
  row: number,
  col: number,
  range: { row: [number, number]; column: [number, number] }
): boolean {
  const r0 = Math.min(...range.row);
  const r1 = Math.max(...range.row);
  const c0 = Math.min(...range.column);
  const c1 = Math.max(...range.column);
  return row >= r0 && row <= r1 && col >= c0 && col <= c1;
}

export function findValidationForCell(
  row: number,
  col: number,
  validations?: DataValidationRule[]
): DataValidationRule | undefined {
  if (!validations || validations.length === 0) return undefined;
  return validations.find((v) => isCellInRange(row, col, v.range));
}

export function isValidationValueValid(value: unknown, list: string[]): boolean {
  if (value == null || value === '') return true;
  const str = String(value).trim();
  return list.some((item) => item.trim().toLowerCase() === str.toLowerCase());
}

interface SheetLookup {
  name: string;
  data?: ({ v?: unknown; m?: string } | null)[][];
}

/** Literal items, or the current non-empty values of a cross-sheet list range. */
export function resolveValidationList(rule: DataValidationRule, sheets: SheetLookup[]): string[] {
  if (rule.source?.kind !== 'range') return rule.list;
  const ref = parseSheetRange(rule.source.ref);
  if (!ref?.sheet) return rule.list;
  const sheet = sheets.find((item) => item.name === ref.sheet);
  if (!sheet?.data) return rule.list;
  const items: string[] = [];
  for (let r = ref.r1; r <= ref.r2; r += 1) {
    for (let c = ref.c1; c <= ref.c2; c += 1) {
      const cell = sheet.data[r]?.[c];
      const text = cell?.m != null && cell.m !== '' ? String(cell.m) : cell?.v == null || cell.v === '' ? '' : String(cell.v);
      if (text.trim()) items.push(text.trim());
    }
  }
  return items;
}

