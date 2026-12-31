import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { normalizeXlsxForExcelJs } from './xlsxCompat';
import { ImportReport, ImportWarning } from '../types';
import { applyConditionalFormatting, type ConditionalFormatRule } from './conditionalFormat';
import type { DataValidationRule, ValidationErrorStyle } from './dataValidation';
import { evaluateSheets } from './formula/eval';
import { insertConstantNames, readDefinedNamesXml, type DefinedName } from './names';
import { dateToSerial, formatCellValue, formatGeneral, isDateFormat, isKnownNumberFormat } from './numberFormat';
import { normalizePrintSetup, type SheetPrintSetup } from './sheetPrint';
import type { SheetChartModel } from './charts';
import type { PivotConfig } from './pivot';
import type { NamedRangeItem } from './sheetTools';
import { extractChartsAndPivotsFromXlsx, injectChartsAndPivotsToXlsx } from './ooxmlChartsPivot';

export interface FortuneCell {
  v?: any;
  m?: string;
  f?: string;
  bl?: number; // 1 for bold
  it?: number; // 1 for italic
  un?: number; // 1 for underline
  tb?: string; // '1' when text wraps
  fc?: string; // font color
  bg?: string; // bg color
  fs?: number; // font size
  ff?: string; // font family
  ht?: number; // 0 center, 1 left, 2 right
  vt?: number; // 0 middle, 1 top, 2 bottom
  ct?: { fa: string; t: string };
  mc?: { r: number; c: number; rs?: number; cs?: number };
  ps?: { left: number | null; top: number | null; width: number | null; height: number | null; value: string; isShow: boolean };
}

export interface FortuneMerge {
  r: number;
  c: number;
  rs: number;
  cs: number;
}

export interface FortuneBorderSide {
  style: number;
  color?: string;
}

export interface FortuneBorder {
  rangeType: 'range' | 'cell';
  borderType?: string;
  color?: string;
  style?: string;
  range?: { row: number[]; column: number[] }[];
  value?: {
    row_index: number;
    col_index: number;
    l?: FortuneBorderSide;
    r?: FortuneBorderSide;
    t?: FortuneBorderSide;
    b?: FortuneBorderSide;
  };
}

export type FortuneFreezeType = 'row' | 'column' | 'both' | 'rangeRow' | 'rangeColumn' | 'rangeBoth';

export interface FortuneSheetData {
  name: string;
  id: string;
  status: number;
  order: number;
  row: number;
  column: number;
  data: (FortuneCell | null)[][];
  celldata?: { r: number; c: number; v: FortuneCell }[];
  color?: string;
  frozen?: {
    type: FortuneFreezeType;
    range?: { row_focus: number; column_focus: number };
  };
  filter_select?: { row: number[]; column: number[] };
  conditionalFormats?: ConditionalFormatRule[];
  conditionalBase?: Record<string, string | undefined>;
  conditionalFontBase?: Record<string, string | undefined>;
  dataValidations?: DataValidationRule[];
  printSetup?: SheetPrintSetup;
  charts?: SheetChartModel[];
  pivotConfig?: PivotConfig;
  namedRanges?: NamedRangeItem[];
  protected?: boolean;
  config?: {
    columnlen?: Record<string, number>;
    rowlen?: Record<string, number>;
    merge?: Record<string, FortuneMerge>;
    borderInfo?: FortuneBorder[];
    rowhidden?: Record<string, number>;
  };
}

/**
 * Converts ARGB hex (e.g. 'FFFF0000') to standard CSS hex ('#FF0000')
 */
function argbToHex(argb?: string): string | undefined {
  if (!argb) return undefined;
  if (argb.length === 8) {
    return `#${argb.slice(2)}`;
  }
  if (argb.startsWith('#')) return argb;
  return `#${argb}`;
}

/**
 * Converts standard CSS hex ('#FF0000') to ExcelJS ARGB ('FFFF0000')
 */
function hexToArgb(hex?: string): string | undefined {
  if (!hex) return undefined;
  const clean = hex.replace('#', '');
  if (clean.length === 6) return `FF${clean.toUpperCase()}`;
  return clean.toUpperCase();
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

function columnIndex(letters: string): number {
  let n = 0;
  for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

function parseA1Range(ref: string): { r1: number; c1: number; r2: number; c2: number } | null {
  const clean = ref.replace(/\$/g, '').split('!').pop() || '';
  const match = clean.match(/^([A-Z]+)(\d+):([A-Z]+)(\d+)$/i);
  if (match) {
    return {
      c1: columnIndex(match[1]),
      r1: Number(match[2]) - 1,
      c2: columnIndex(match[3]),
      r2: Number(match[4]) - 1,
    };
  }
  const cell = clean.match(/^([A-Z]+)(\d+)$/i);
  if (!cell) return null;
  const c = columnIndex(cell[1]);
  const r = Number(cell[2]) - 1;
  return { c1: c, r1: r, c2: c, r2: r };
}

function themePalette(workbook: ExcelJS.Workbook): string[] {
  const themes = ((workbook as unknown as { model?: { themes?: Record<string, string> } }).model?.themes) || {};
  const xml = String(themes.theme1 || Object.values(themes)[0] || '');
  const scheme = xml.match(/<a:clrScheme\b[\s\S]*?<\/a:clrScheme>/)?.[0] || '';
  const found: string[] = [];
  const re = /<a:(srgbClr|sysClr)\b([^>]*)\/?>/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(scheme))) {
    const attrs = match[2];
    const srgb = attrs.match(/\bval="([0-9A-Fa-f]{6})"/);
    const last = attrs.match(/\blastClr="([0-9A-Fa-f]{6})"/);
    if (match[1] === 'srgbClr' && srgb) found.push(srgb[1].toUpperCase());
    else if (last) found.push(last[1].toUpperCase());
    else if (/val="windowText"/.test(attrs)) found.push('000000');
    else if (/val="window"/.test(attrs)) found.push('FFFFFF');
  }
  if (found.length < 4) return [];
  const [dk1, lt1, dk2, lt2, ...rest] = found;
  return [lt1, dk1, lt2, dk2, ...rest];
}

function applyTint(hex: string, tint: number): string {
  const n = parseInt(hex, 16);
  const mix = (channel: number) => {
    const t = Math.max(-1, Math.min(1, tint));
    const next = t < 0 ? channel * (1 + t) : channel + (255 - channel) * t;
    return Math.max(0, Math.min(255, Math.round(next))).toString(16).padStart(2, '0');
  };
  return `${mix((n >> 16) & 255)}${mix((n >> 8) & 255)}${mix(n & 255)}`.toUpperCase();
}

function colorToHex(
  color: { argb?: string; theme?: number; tint?: number } | undefined,
  palette: string[],
): string | undefined {
  if (!color) return undefined;
  if (color.argb) return argbToHex(color.argb);
  if (color.theme == null) return undefined;
  const base = palette[color.theme];
  if (!base) return undefined;
  return `#${color.tint ? applyTint(base, color.tint) : base}`;
}

function cellDisplay(cell: ExcelJS.Cell): string | undefined {
  try {
    const text = cell.text;
    return typeof text === 'string' && text !== '' ? text : undefined;
  } catch {
    return undefined;
  }
}

function shownValue(value: unknown, numFmt?: string, text?: string): { v: unknown; m: string; t?: string } {
  const cached = typeof text === 'string' && text !== '' ? text : undefined;
  if (value instanceof Date) {
    const serial = dateToSerial(value);
    const fa = numFmt || 'yyyy-mm-dd';
    if (!isKnownNumberFormat(fa)) return { v: serial, m: cached ?? formatGeneral(serial), t: 'n' };
    return { v: serial, m: formatCellValue(serial, fa), t: 'd' };
  }
  if (typeof value === 'number' && numFmt && !isKnownNumberFormat(numFmt)) {
    return { v: value, m: cached ?? formatGeneral(value), t: 'n' };
  }
  if (typeof value === 'number' && isKnownNumberFormat(numFmt) && isDateFormat(numFmt)) {
    return { v: value, m: formatCellValue(value, numFmt), t: 'd' };
  }
  if (typeof value === 'number') {
    return { v: value, m: formatCellValue(value, numFmt), t: numFmt ? 'n' : undefined };
  }
  if (value == null) return { v: '', m: '' };
  return { v: value, m: String(value) };
}

function validationErrorStyle(value: unknown): ValidationErrorStyle | undefined {
  const text = String(value || '').toLowerCase();
  if (text === 'stop' || text === 'error') return 'stop';
  if (text === 'warning') return 'warning';
  if (text === 'information' || text === 'info') return 'information';
  return undefined;
}

function ensureGrid(data: (FortuneCell | null)[][], rows: number, cols: number) {
  const width = Math.max(cols, data[0]?.length || 0, 1);
  while (data.length < rows) {
    data.push(Array.from({ length: width }, () => null));
  }
  for (const row of data) {
    while (row.length < cols) row.push(null);
  }
}

const EXCEL_BORDER_STYLE: Record<string, number> = {
  thin: 1,
  hair: 2,
  dotted: 3,
  dashed: 4,
  dashDot: 5,
  dashDotDot: 6,
  double: 7,
  medium: 8,
  mediumDashed: 9,
  mediumDashDot: 10,
  mediumDashDotDot: 11,
  slantDashDot: 12,
  thick: 13,
};

const FORTUNE_BORDER_STYLE: Record<number, ExcelJS.BorderStyle> = {
  1: 'thin',
  2: 'hair',
  3: 'dotted',
  4: 'dashed',
  5: 'dashDot',
  6: 'dashDotDot',
  7: 'double',
  8: 'medium',
  9: 'mediumDashed',
  10: 'mediumDashDot',
  11: 'mediumDashDotDot',
  12: 'slantDashDot',
  13: 'thick',
};

function borderSide(
  side: Partial<ExcelJS.Border> | undefined,
  palette: string[],
): FortuneBorderSide | undefined {
  if (!side?.style) return undefined;
  const color = colorToHex(side.color, palette);
  const style = EXCEL_BORDER_STYLE[side.style] || 1;
  return color ? { style, color } : { style };
}

function excelSide(side?: FortuneBorderSide): Partial<ExcelJS.Border> | undefined {
  if (!side) return undefined;
  const argb = side.color ? hexToArgb(side.color) : undefined;
  return {
    style: FORTUNE_BORDER_STYLE[side.style] || 'thin',
    ...(argb ? { color: { argb } } : {}),
  };
}

function freezeFromView(view: Partial<ExcelJS.WorksheetView> | undefined): FortuneSheetData['frozen'] | undefined {
  if (!view || view.state !== 'frozen') return undefined;
  const x = view.xSplit || 0;
  const y = view.ySplit || 0;
  if (x > 0 && y > 0) {
    return { type: 'rangeBoth', range: { row_focus: y - 1, column_focus: x - 1 } };
  }
  if (y > 0) return { type: 'rangeRow', range: { row_focus: y - 1, column_focus: 0 } };
  if (x > 0) return { type: 'rangeColumn', range: { row_focus: 0, column_focus: x - 1 } };
  return undefined;
}

function freezeSplits(frozen?: FortuneSheetData['frozen']): { x: number; y: number } | null {
  if (!frozen) return null;
  const rowFocus = frozen.range?.row_focus ?? 0;
  const colFocus = frozen.range?.column_focus ?? 0;
  if (frozen.type === 'row' || frozen.type === 'rangeRow') return { x: 0, y: rowFocus + 1 };
  if (frozen.type === 'column' || frozen.type === 'rangeColumn') return { x: colFocus + 1, y: 0 };
  if (frozen.type === 'both' || frozen.type === 'rangeBoth') return { x: colFocus + 1, y: rowFocus + 1 };
  return null;
}

function readAutoFilter(worksheet: ExcelJS.Worksheet): FortuneSheetData['filter_select'] | undefined {
  const filter = worksheet.autoFilter;
  if (!filter) return undefined;
  if (typeof filter === 'string') {
    const parsed = parseA1Range(filter);
    if (!parsed) return undefined;
    return { row: [parsed.r1, parsed.r2], column: [parsed.c1, parsed.c2] };
  }
  const from = filter.from;
  const to = filter.to;
  if (!from || !to) return undefined;
  if (typeof from === 'string' || typeof to === 'string') {
    const parsed = parseA1Range(`${typeof from === 'string' ? from : ''}:${typeof to === 'string' ? to : ''}`);
    return parsed ? { row: [parsed.r1, parsed.r2], column: [parsed.c1, parsed.c2] } : undefined;
  }
  return {
    row: [from.row - 1, to.row - 1],
    column: [from.column - 1, to.column - 1],
  };
}

let knownFunctions: Set<string> | null = null;

async function formulaNames(): Promise<Set<string>> {
  if (knownFunctions) return knownFunctions;
  const mod = await import('@formulajs/formulajs');
  const bag = (mod.default && typeof mod.default === 'object' ? mod.default : mod) as Record<string, unknown>;
  knownFunctions = new Set(Object.keys(bag).filter((name) => name !== 'default').map((name) => name.toUpperCase()));
  return knownFunctions;
}

function unknownFormulaNames(formula: string, known: Set<string>): string[] {
  const found: string[] = [];
  const pattern = /([A-Za-z_][A-Za-z0-9_.]*)\s*\(/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(formula))) {
    const name = match[1].toUpperCase();
    if (!known.has(name) && !found.includes(name)) found.push(name);
  }
  return found;
}

function noteSkipped(skippedFeatures: string[], warnings: ImportWarning[], item: string, reason: string) {
  if (skippedFeatures.includes(item)) return;
  skippedFeatures.push(item);
  warnings.push({ item, reason });
}

/**
 * Imports an XLSX buffer into FortuneSheet data format.
 */
export async function importXlsx(
  buffer: ArrayBuffer,
  fileName: string
): Promise<{ sheets: FortuneSheetData[]; names?: DefinedName[]; report: ImportReport }> {
  const warnings: ImportWarning[] = [];
  const skippedFeatures: string[] = [];
  const packed = new TextDecoder('latin1').decode(buffer);
  const known = await formulaNames();
  const unknownFns = new Set<string>();

  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(await normalizeXlsxForExcelJs(buffer));
  const palette = themePalette(workbook);
  const activeTab = workbook.views?.[0]?.activeTab ?? 0;

  const sheets: FortuneSheetData[] = [];
  let sheetIndex = 0;

  workbook.eachSheet((worksheet, id) => {
    const rowCount = Math.max(worksheet.rowCount || 0, 50);
    const colCount = Math.max(worksheet.columnCount || 0, 26);

    // Initialize blank grid
    const data: (FortuneCell | null)[][] = [];
    for (let r = 0; r < rowCount; r++) {
      const rowArr: (FortuneCell | null)[] = [];
      for (let c = 0; c < colCount; c++) {
        rowArr.push(null);
      }
      data.push(rowArr);
    }

    const columnlen: Record<string, number> = {};
    const rowlen: Record<string, number> = {};
    const borderInfo: FortuneBorder[] = [];

    // Capture column widths
    (worksheet.columns || []).forEach((col, idx) => {
      if (col.width) {
        columnlen[String(idx)] = Math.round(col.width * 8);
      }
    });

    // Populate cell data
    worksheet.eachRow({ includeEmpty: false }, (row, rowNum) => {
      const rIdx = rowNum - 1;
      if (rIdx >= rowCount) return;

      if (row.height) rowlen[String(rIdx)] = Math.round(row.height * (96 / 72));

      row.eachCell({ includeEmpty: true }, (cell, colNum) => {
        const cIdx = colNum - 1;
        if (cIdx >= colCount) return;

        const fortuneCell: FortuneCell = {};
        const val = cell.value;

        if (val !== null && val !== undefined) {
          if (typeof val === 'object' && !(val instanceof Date)) {
            if ('formula' in val) {
              fortuneCell.f = `=${val.formula}`;
              const shown = shownValue(val.result, cell.numFmt, cellDisplay(cell));
              fortuneCell.v = shown.v;
              fortuneCell.m = shown.m;
              if (shown.t) fortuneCell.ct = { fa: cell.numFmt || 'General', t: shown.t };
            } else if ('richText' in val && Array.isArray((val as any).richText)) {
              fortuneCell.v = (val as any).richText.map((rt: any) => rt.text).join('');
              fortuneCell.m = String(fortuneCell.v);
            } else {
              fortuneCell.v = String(val);
              fortuneCell.m = String(val);
            }
          } else {
            const shown = shownValue(val, cell.numFmt, cellDisplay(cell));
            fortuneCell.v = shown.v;
            fortuneCell.m = shown.m;
            if (shown.t && cell.numFmt) fortuneCell.ct = { fa: cell.numFmt, t: shown.t };
          }
        }

        if (fortuneCell.f) {
          for (const name of unknownFormulaNames(fortuneCell.f, known)) unknownFns.add(name);
        }

        // Font styling
        if (cell.font) {
          if (cell.font.bold) fortuneCell.bl = 1;
          if (cell.font.italic) fortuneCell.it = 1;
          if (cell.font.underline && cell.font.underline !== 'none') fortuneCell.un = 1;
          if (cell.font.size) fortuneCell.fs = cell.font.size;
          const fontColor = colorToHex(cell.font.color, palette);
          if (fontColor) fortuneCell.fc = fontColor;
          if (cell.font.name) fortuneCell.ff = cell.font.name;
        }

        // Fill / background styling
        if (cell.fill && cell.fill.type === 'pattern') {
          const fill = colorToHex((cell.fill as { fgColor?: { argb?: string; theme?: number; tint?: number } }).fgColor, palette);
          if (fill) fortuneCell.bg = fill;
        }

        // Alignment
        if (cell.alignment) {
          if (cell.alignment.horizontal === 'center') fortuneCell.ht = 0;
          else if (cell.alignment.horizontal === 'left') fortuneCell.ht = 1;
          else if (cell.alignment.horizontal === 'right') fortuneCell.ht = 2;

          if (cell.alignment.vertical === 'middle') fortuneCell.vt = 0;
          else if (cell.alignment.vertical === 'top') fortuneCell.vt = 1;
          else if (cell.alignment.vertical === 'bottom') fortuneCell.vt = 2;
          if (cell.alignment.wrapText) fortuneCell.tb = '1';
        }

        const left = borderSide(cell.border?.left, palette);
        const right = borderSide(cell.border?.right, palette);
        const top = borderSide(cell.border?.top, palette);
        const bottom = borderSide(cell.border?.bottom, palette);
        if (left || right || top || bottom) {
          borderInfo.push({
            rangeType: 'cell',
            value: {
              row_index: rIdx,
              col_index: cIdx,
              l: left,
              r: right,
              t: top,
              b: bottom,
            },
          });
        }

        if (cell.numFmt && !fortuneCell.ct) {
          const known = isKnownNumberFormat(cell.numFmt);
          fortuneCell.ct = {
            fa: cell.numFmt,
            t: fortuneCell.v instanceof Date
              ? (known ? 'd' : 'n')
              : typeof fortuneCell.v === 'number'
                ? (known && isDateFormat(cell.numFmt) ? 'd' : 'n')
                : 's',
          };
          if (typeof fortuneCell.v === 'number') {
            const cached = cellDisplay(cell);
            fortuneCell.m = known
              ? formatCellValue(fortuneCell.v, cell.numFmt)
              : (cached ?? formatGeneral(fortuneCell.v));
          }
        }

        if (cell.note) {
          const noteText =
            typeof cell.note === 'string'
              ? cell.note
              : Array.isArray((cell.note as any).texts)
                ? (cell.note as any).texts.map((t: any) => t.text || '').join('')
                : '';
          if (noteText) fortuneCell.ps = { left: null, top: null, width: null, height: null, value: noteText, isShow: false };
        }

        const hasCell = Object.keys(fortuneCell).length > 0;
        if (hasCell) data[rIdx][cIdx] = fortuneCell;
      });
    });

    const merge: Record<string, FortuneMerge> = {};
    for (const range of worksheet.model.merges || []) {
      const parsed = parseA1Range(range);
      if (!parsed) continue;
      const rs = parsed.r2 - parsed.r1 + 1;
      const cs = parsed.c2 - parsed.c1 + 1;
      if (rs < 1 || cs < 1 || (rs === 1 && cs === 1)) continue;
      ensureGrid(data, parsed.r2 + 1, parsed.c2 + 1);
      const master = data[parsed.r1][parsed.c1] || {};
      master.mc = { r: parsed.r1, c: parsed.c1, rs, cs };
      data[parsed.r1][parsed.c1] = master;
      for (let r = parsed.r1; r <= parsed.r2; r += 1) {
        for (let c = parsed.c1; c <= parsed.c2; c += 1) {
          if (r === parsed.r1 && c === parsed.c1) continue;
          data[r][c] = { mc: { r: parsed.r1, c: parsed.c1 } };
        }
      }
      merge[`${parsed.r1}_${parsed.c1}`] = { r: parsed.r1, c: parsed.c1, rs, cs };
    }

    const page = worksheet.pageSetup;
    const draftPrint = page
      ? normalizePrintSetup({
        orientation: page.orientation === 'landscape' ? 'landscape' : 'portrait',
        fitWidth: Boolean(page.fitToPage) && Number(page.fitToWidth ?? 1) !== 0,
        fitPagesWide: page.fitToPage ? Number(page.fitToWidth ?? 0) : 0,
        fitPagesTall: page.fitToPage ? Number(page.fitToHeight ?? 0) : 0,
        paperSize: page.paperSize,
        printArea: typeof page.printArea === 'string' ? page.printArea : undefined,
        scale: page.fitToPage ? undefined : page.scale,
        rowBreaks: ((worksheet as any).rowBreaks || []).map((b: any) => Number(b?.id)).filter((n: number) => Number.isInteger(n) && n > 0),
      })
      : undefined;
    const printSetup = draftPrint && (page.orientation === 'landscape' || page.fitToPage || draftPrint.paperSize != null || Boolean(draftPrint.printArea) || Boolean(draftPrint.rowBreaks) || draftPrint.scale != null)
      ? draftPrint
      : undefined;

    const filterSelect = readAutoFilter(worksheet);
    if (filterSelect) {
      ensureGrid(data, filterSelect.row[1] + 1, filterSelect.column[1] + 1);
    }

    const conditionalFormats: ConditionalFormatRule[] = [];
    if (Array.isArray((worksheet as any).conditionalFormattings)) {
      for (const cf of (worksheet as any).conditionalFormattings) {
        const parsed = parseA1Range(cf.ref || '');
        if (parsed && Array.isArray(cf.rules)) {
          for (let ri = 0; ri < cf.rules.length; ri++) {
            const rule = cf.rules[ri];
            if (rule.operator === 'greaterThan' || rule.operator === 'lessThan' || rule.operator === 'equal') {
              const raw = rule.formulae?.[0] != null ? String(rule.formulae[0]) : '0';
              const quoted = raw.startsWith('"');
              const unquoted = raw.replace(/^"|"$/g, '');
              const numeric = quoted ? Number.NaN : Number(unquoted);
              const fillArgb = rule.style?.fill?.bgColor || rule.style?.fill?.fgColor;
              const fontArgb = rule.style?.font?.color;
              const fill = colorToHex(fillArgb, palette);
              const fontColor = colorToHex(fontArgb, palette);
              conditionalFormats.push({
                id: `cf_${sheetIndex}_${conditionalFormats.length}`,
                range: { row: [parsed.r1, parsed.r2], column: [parsed.c1, parsed.c2] },
                kind: rule.operator === 'greaterThan' ? 'greater' : rule.operator === 'lessThan' ? 'less' : 'equal',
                value: Number.isFinite(numeric) ? numeric : undefined,
                matchText: quoted ? unquoted : undefined,
                colors: fill ? [fill] : [],
                fontColor,
              });
            }
          }
        }
      }
    }

    const dataValidations: DataValidationRule[] = [];
    let warnedValidation = false;
    const validationModel = ((worksheet as ExcelJS.Worksheet & {
      dataValidations?: { model?: Record<string, ExcelJS.DataValidation> };
    }).dataValidations?.model) || {};
    const validationGroups = new Map<ExcelJS.DataValidation, string[]>();
    const validationMeta = new Map<ExcelJS.DataValidation, {
      list: string[];
      source: { kind: 'list' } | { kind: 'range'; ref: string };
      errorStyle?: ValidationErrorStyle;
    }>();
    for (const [address, validation] of Object.entries(validationModel)) {
      if (!validation || validation.type !== 'list' || !validation.formulae?.length) {
        if (validation && validation.type !== 'list' && !warnedValidation) {
          warnedValidation = true;
          noteSkipped(skippedFeatures, warnings, 'Data validation', 'Only list validations are kept');
        }
        continue;
      }
      const raw = String(validation.formulae[0]).trim();
      const quoted = raw.startsWith('"');
      const list = quoted
        ? raw.replace(/^"|"$/g, '').split(',').map((item) => item.trim()).filter(Boolean)
        : [];
      const source = quoted
        ? { kind: 'list' as const }
        : { kind: 'range' as const, ref: raw.replace(/^=/, '') };
      if (quoted && list.length === 0) continue;
      const seen = validationGroups.get(validation) || [];
      seen.push(address);
      validationGroups.set(validation, seen);
      validationMeta.set(validation, { list, source, errorStyle: validationErrorStyle(validation.errorStyle) });
    }
    for (const [validation, addresses] of validationGroups) {
      const meta = validationMeta.get(validation);
      if (!meta) continue;
      const cells: { r: number; c: number }[] = [];
      for (const part of addresses.join(' ').split(/\s+/)) {
        const parsedAddress = parseA1Range(part);
        if (!parsedAddress) continue;
        for (let r = parsedAddress.r1; r <= parsedAddress.r2; r += 1) {
          for (let c = parsedAddress.c1; c <= parsedAddress.c2; c += 1) cells.push({ r, c });
        }
      }
      if (cells.length === 0) continue;
      let r1 = cells[0].r;
      let r2 = cells[0].r;
      let c1 = cells[0].c;
      let c2 = cells[0].c;
      for (const cell of cells) {
        r1 = Math.min(r1, cell.r);
        r2 = Math.max(r2, cell.r);
        c1 = Math.min(c1, cell.c);
        c2 = Math.max(c2, cell.c);
      }
      const rectangle = cells.length === (r2 - r1 + 1) * (c2 - c1 + 1);
      const ranges = rectangle
        ? [{ row: [r1, r2] as [number, number], column: [c1, c2] as [number, number] }]
        : cells.map((cell) => ({ row: [cell.r, cell.r] as [number, number], column: [cell.c, cell.c] as [number, number] }));
      for (const range of ranges) {
        dataValidations.push({ range, list: meta.list, source: meta.source, errorStyle: meta.errorStyle });
      }
    }

    sheets.push({
      name: worksheet.name || `Sheet${sheetIndex + 1}`,
      id: `sheet_${id || sheetIndex + 1}`,
      status: sheetIndex === activeTab ? 1 : 0,
      order: sheetIndex,
      row: Math.max(rowCount, data.length),
      column: Math.max(colCount, data[0]?.length || 0),
      data,
      color: worksheet.properties?.tabColor?.argb ? argbToHex(worksheet.properties.tabColor.argb) : undefined,
      frozen: freezeFromView(worksheet.views?.[0]),
      filter_select: filterSelect,
      conditionalFormats: conditionalFormats.length ? conditionalFormats : undefined,
      dataValidations: dataValidations.length ? dataValidations : undefined,
      protected: Boolean((worksheet as any).sheetProtection?.sheet),
      printSetup,
      config: {
        columnlen,
        rowlen: Object.keys(rowlen).length ? rowlen : undefined,
        merge: Object.keys(merge).length ? merge : undefined,
        borderInfo: borderInfo.length ? borderInfo : undefined,
      },
    });

    sheetIndex++;
  });

  if (sheets.length === 0) {
    // Empty default sheet
    sheets.push(createEmptySheet('Sheet1'));
  }
  if (!sheets.some((sheet) => sheet.status === 1) && sheets[0]) sheets[0].status = 1;

  let definedNames: DefinedName[] | undefined;
  try {
    const zip = await JSZip.loadAsync(buffer);
    const bookXml = await zip.file('xl/workbook.xml')?.async('string');
    if (bookXml) {
      const read = readDefinedNamesXml(bookXml);
      if (read.names.length) definedNames = read.names;
      if (read.external) {
        noteSkipped(skippedFeatures, warnings, 'External names', 'Names that point at another workbook are not calculated');
      }
      if (read.sheetLocal || read.unsupported) {
        noteSkipped(skippedFeatures, warnings, 'Defined names', 'Only a workbook name that is one range or a constant is kept');
      }
    }
  } catch {
    // A workbook without a readable name table still imports its sheets.
  }

  const calc = evaluateSheets(sheets, { names: definedNames });
  for (const name of calc.unknown) unknownFns.add(name);
  if (calc.threeDimensional) {
    noteSkipped(
      skippedFeatures,
      warnings,
      'Three-dimensional references',
      'A sheet span keeps its cached value unless it is a direct argument of SUM, COUNT, COUNTA, AVERAGE, MIN, MAX, SUMIF, SUMIFS, COUNTIF, or COUNTIFS',
    );
  }
  for (const sheet of sheets) applyConditionalFormatting(sheet);

  // Import definedNames (Named Ranges)
  const definedNamesList: NamedRangeItem[] = [];
  const defModel = (workbook.definedNames as any)?.model;
  if (Array.isArray(defModel)) {
    for (const dn of defModel) {
      if (dn?.name && Array.isArray(dn.ranges) && dn.ranges[0]) {
        definedNamesList.push({ name: dn.name, ref: String(dn.ranges[0]) });
      }
    }
  }
  if (definedNamesList.length > 0 && sheets[0]) {
    sheets[0].namedRanges = definedNamesList;
  }

  for (const name of unknownFns) {
    warnings.push({ item: name, reason: 'This formula function is not calculated' });
  }

  // Parse OOXML charts & pivotTables via JSZip; warn only when parts exist but are unparsed
  let parsedCharts = 0;
  let unparsedCharts = 0;
  let parsedPivots = 0;
  try {
    const zip = await JSZip.loadAsync(buffer);
    const res = await extractChartsAndPivotsFromXlsx(zip, sheets);
    parsedCharts = res.parsedCharts;
    unparsedCharts = res.unparsedCharts;
    parsedPivots = res.parsedPivots;
  } catch {
    // fallback to string checks below
  }

  const rawXmls = (workbook as any).model;
  if ((rawXmls?.pivotTables?.length || packed.includes('xl/pivotTables/')) && parsedPivots === 0) {
    noteSkipped(skippedFeatures, warnings, 'Pivot Tables', 'Pivot tables are not interactive in this version');
  }
  if (packed.includes('xl/charts/') && (unparsedCharts > 0 || parsedCharts === 0)) {
    noteSkipped(skippedFeatures, warnings, 'Charts', 'Charts are not shown in this version');
  }
  if (packed.includes('vbaProject.bin')) {
    noteSkipped(skippedFeatures, warnings, 'Macros', 'Macros are not run. The sheet body is imported without them.');
  }

  return {
    sheets,
    names: definedNames,
    report: {
      fileName,
      format: 'xlsx',
      importedAt: new Date().toISOString(),
      warnings,
      skippedFeatures,
    },
  };
}

type ExcelSides = Partial<Pick<ExcelJS.Borders, 'top' | 'left' | 'bottom' | 'right'>>;

function styleNumber(style?: string): number {
  const n = Number(style);
  return Number.isFinite(n) && n > 0 ? n : 1;
}

function collectBorders(info: FortuneBorder[] | undefined): Map<string, ExcelSides> {
  const painted = new Map<string, ExcelSides>();
  for (const item of info || []) {
    const ranges = item.rangeType === 'cell' && item.value
      ? [{ r0: item.value.row_index, r1: item.value.row_index, c0: item.value.col_index, c1: item.value.col_index }]
      : (item.range || []).map((range) => ({
        r0: Math.min(...range.row),
        r1: Math.max(...range.row),
        c0: Math.min(...range.column),
        c1: Math.max(...range.column),
      }));
    for (const range of ranges) {
      for (let r = range.r0; r <= range.r1; r += 1) {
        for (let c = range.c0; c <= range.c1; c += 1) {
          const key = `${r}_${c}`;
          const current = painted.get(key) || {};
          if (item.borderType === 'border-none') {
            painted.set(key, {});
            continue;
          }
          if (item.rangeType === 'cell' && item.value) {
            const top = excelSide(item.value.t);
            const left = excelSide(item.value.l);
            const bottom = excelSide(item.value.b);
            const right = excelSide(item.value.r);
            if (top) current.top = top;
            if (left) current.left = left;
            if (bottom) current.bottom = bottom;
            if (right) current.right = right;
          } else {
            const side = excelSide({ style: styleNumber(item.style), color: item.color || '#000000' });
            if (side) {
              current.top = side;
              current.left = side;
              current.bottom = side;
              current.right = side;
            }
          }
          painted.set(key, current);
        }
      }
    }
  }
  return painted;
}

/**
 * Exports FortuneSheet data to an XLSX blob.
 */
export async function exportXlsx(sheets: FortuneSheetData[], names?: DefinedName[]): Promise<Blob> {
  const workbook = new ExcelJS.Workbook();
  workbook.calcProperties.fullCalcOnLoad = true;
  const active = Math.max(0, sheets.findIndex((sheet) => sheet.status === 1));
  workbook.views = [{ activeTab: active } as ExcelJS.WorkbookView];

  sheets.forEach((sheet) => {
    const ws = workbook.addWorksheet(sheet.name || 'Sheet1');

    // Column widths
    if (sheet.config?.columnlen) {
      Object.entries(sheet.config.columnlen).forEach(([colIdx, widthPx]) => {
        const col = ws.getColumn(parseInt(colIdx, 10) + 1);
        col.width = Math.max(Math.round(widthPx / 8), 8);
      });
    }

    if (sheet.config?.rowlen) {
      Object.entries(sheet.config.rowlen).forEach(([rowIdx, heightPx]) => {
        ws.getRow(parseInt(rowIdx, 10) + 1).height = Math.max(heightPx * (72 / 96), 1);
      });
    }

    const borders = collectBorders(sheet.config?.borderInfo);
    const rowCount = sheet.data?.length || 0;
    for (let r = 0; r < rowCount; r++) {
      const row = sheet.data[r];
      if (!row) continue;
      const excelRow = ws.getRow(r + 1);

      for (let c = 0; c < row.length; c++) {
        const cell = row[c];
        const edge = borders.get(`${r}_${c}`);
        if (!cell && !edge) continue;
        if (cell?.mc && cell.mc.rs == null) continue;

        const excelCell = excelRow.getCell(c + 1);

        if (cell?.f) {
          // Strip leading '=' if present for ExcelJS formula
          const formulaStr = cell.f.startsWith('=') ? cell.f.slice(1) : cell.f;
          excelCell.value = {
            formula: formulaStr,
            result: cell.v !== undefined ? cell.v : undefined,
          };
        } else if (cell?.v !== undefined && cell.v !== null) {
          excelCell.value = cell.v;
        }

        const paintKey = `${r}_${c}`;
        const fontBase = sheet.conditionalFontBase;
        const fillBase = sheet.conditionalBase;
        const fontColor = fontBase && paintKey in fontBase ? fontBase[paintKey] : cell?.fc;
        const fillColor = fillBase && paintKey in fillBase ? fillBase[paintKey] : cell?.bg;

        // Formatting. A conditional color lives on the rule; the cell keeps the color from before the rule.
        if (cell?.bl || cell?.it || cell?.un || fontColor || cell?.fs || cell?.ff) {
          excelCell.font = {
            bold: !!cell?.bl,
            italic: !!cell?.it,
            underline: cell?.un ? true : undefined,
            size: cell?.fs || 11,
            name: cell?.ff || 'Noto Sans',
            color: fontColor ? { argb: hexToArgb(fontColor) } : undefined,
          };
        }

        if (fillColor) {
          excelCell.fill = {
            type: 'pattern',
            pattern: 'solid',
            fgColor: { argb: hexToArgb(fillColor) },
          };
        }

        const wrap = cell?.tb === '1';
        if (cell?.ht !== undefined || cell?.vt !== undefined || wrap) {
          excelCell.alignment = {
            horizontal: cell?.ht === 0 ? 'center' : cell?.ht === 1 ? 'left' : cell?.ht === 2 ? 'right' : undefined,
            vertical: cell?.vt === 0 ? 'middle' : cell?.vt === 1 ? 'top' : cell?.vt === 2 ? 'bottom' : undefined,
            wrapText: wrap || undefined,
          };
        }

        if (cell?.ct?.fa) {
          excelCell.numFmt = cell.ct.fa;
        }

        if (cell?.ps?.value) {
          excelCell.note = cell.ps.value;
        }

        if (edge && (edge.top || edge.left || edge.bottom || edge.right)) {
          excelCell.border = edge;
        }
      }
    }

    for (const merge of Object.values(sheet.config?.merge || {})) {
      if (merge.rs < 1 || merge.cs < 1 || (merge.rs === 1 && merge.cs === 1)) continue;
      ws.mergeCells(merge.r + 1, merge.c + 1, merge.r + merge.rs, merge.c + merge.cs);
    }

    const splits = freezeSplits(sheet.frozen);
    if (splits && (splits.x > 0 || splits.y > 0)) {
      ws.views = [{ state: 'frozen', xSplit: splits.x, ySplit: splits.y }];
    }

    const filter = sheet.filter_select;
    if (filter?.row?.length === 2 && filter.column?.length === 2) {
      const r0 = Math.min(...filter.row);
      const r1 = Math.max(...filter.row);
      const c0 = Math.min(...filter.column);
      const c1 = Math.max(...filter.column);
      ws.autoFilter = `${columnName(c0)}${r0 + 1}:${columnName(c1)}${r1 + 1}`;
    }

    if (sheet.color) {
      try {
        const argb = hexToArgb(sheet.color);
        if (argb) {
          ws.properties.tabColor = { argb };
        }
      } catch {
        // Fallback
      }
    }

    if (sheet.conditionalFormats && Array.isArray(sheet.conditionalFormats)) {
      for (const cf of sheet.conditionalFormats) {
        const r0 = Math.min(...cf.range.row);
        const r1 = Math.max(...cf.range.row);
        const c0 = Math.min(...cf.range.column);
        const c1 = Math.max(...cf.range.column);
        const ref = `${columnName(c0)}${r0 + 1}:${columnName(c1)}${r1 + 1}`;
        if (cf.kind === 'greater' || cf.kind === 'less' || cf.kind === 'equal') {
          const operator = cf.kind === 'greater' ? 'greaterThan' : cf.kind === 'less' ? 'lessThan' : 'equal';
          const formula = cf.matchText != null ? `"${cf.matchText.replace(/"/g, '""')}"` : String(cf.value ?? 0);
          const fill = cf.colors[0];
          const argb = fill ? hexToArgb(fill) : undefined;
          const fontArgb = cf.fontColor ? hexToArgb(cf.fontColor) : undefined;
          try {
            if (typeof (ws as any).addConditionalFormatting === 'function') {
              (ws as any).addConditionalFormatting({
                ref,
                rules: [
                  {
                    type: 'cellIs',
                    operator,
                    formulae: [formula],
                    style: {
                      fill: argb
                        ? { type: 'pattern', pattern: 'solid', bgColor: { argb } }
                        : undefined,
                      font: fontArgb ? { color: { argb: fontArgb } } : undefined,
                    },
                  },
                ],
              });
            }
          } catch {
            // ExcelJS fallback
          }
        }
      }
    }

    if (sheet.dataValidations && Array.isArray(sheet.dataValidations)) {
      for (const dv of sheet.dataValidations) {
        const r0 = Math.min(...dv.range.row);
        const r1 = Math.max(...dv.range.row);
        const c0 = Math.min(...dv.range.column);
        const c1 = Math.max(...dv.range.column);
        const listFormula = dv.source?.kind === 'range' ? dv.source.ref : `"${dv.list.join(',')}"`;
        const ref = `${columnName(c0)}${r0 + 1}:${columnName(c1)}${r1 + 1}`;
        try {
          (ws as ExcelJS.Worksheet & {
            dataValidations: { add: (address: string, rule: ExcelJS.DataValidation) => void };
          }).dataValidations.add(ref, {
            type: 'list',
            allowBlank: true,
            formulae: [listFormula],
            errorStyle: dv.errorStyle,
          });
        } catch {
          // fallback
        }
      }
    }
    if (sheet.protected && typeof (ws as any).protect === 'function') {
      try {
        void (ws as any).protect('', { selectLockedCells: true, selectUnlockedCells: true });
      } catch {
        // fallback
      }
    }

    if (sheet.namedRanges && Array.isArray(sheet.namedRanges)) {
      for (const nr of sheet.namedRanges) {
        try {
          workbook.definedNames.add(nr.ref, nr.name);
        } catch {
          // ignore malformed range
        }
      }
    }

    if (sheet.printSetup) {
      const setup = normalizePrintSetup(sheet.printSetup);
      const fit = setup.fitWidth || setup.fitPagesWide > 0 || setup.fitPagesTall > 0;
      ws.pageSetup = {
        orientation: setup.orientation,
        fitToPage: fit,
        fitToWidth: setup.fitPagesWide || (setup.fitWidth ? 1 : 0),
        fitToHeight: setup.fitPagesTall,
        ...(setup.paperSize != null ? { paperSize: setup.paperSize } : {}),
        ...(setup.printArea ? { printArea: setup.printArea } : {}),
        ...(!fit && setup.scale ? { scale: setup.scale } : {}),
      };
      if (setup.rowBreaks?.length) {
        (ws as any).rowBreaks = setup.rowBreaks.map((id) => ({ id, min: 0, max: 16383, man: 1 }));
      }
    }
  });

  for (const defined of names || []) {
    if (defined.kind !== 'range' || !defined.ref) continue;
    try {
      workbook.definedNames.add(defined.ref, defined.name);
    } catch {
      // A name ExcelJS cannot place is still kept on the sheet model.
    }
  }

  let buffer = await workbook.xlsx.writeBuffer();
  const constants = (names || []).filter((defined) => defined.kind === 'const');
  if (constants.length) {
    const zip = await JSZip.loadAsync(buffer);
    const bookFile = zip.file('xl/workbook.xml');
    if (bookFile) {
      const xml = insertConstantNames(await bookFile.async('string'), constants);
      zip.file('xl/workbook.xml', xml);
      buffer = await zip.generateAsync({ type: 'arraybuffer' });
    }
  }
  const baseBlob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  return await injectChartsAndPivotsToXlsx(baseBlob, sheets);
}

/**
 * Creates a blank sheet template.
 */
export function createEmptySheet(name = 'Sheet1'): FortuneSheetData {
  const row = 60;
  const column = 26;
  const data: (FortuneCell | null)[][] = [];
  for (let r = 0; r < row; r++) {
    const rowArr: (FortuneCell | null)[] = [];
    for (let c = 0; c < column; c++) {
      rowArr.push(null);
    }
    data.push(rowArr);
  }
  return {
    name,
    id: `sheet_${Date.now()}`,
    status: 1,
    order: 0,
    row,
    column,
    data,
  };
}

/**
 * RFC 4180 CSV / TSV parser supporting quotes and newlines within fields.
 */
export function parseDelimitedText(text: string, delimiter = ','): string[][] {
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentField = '';
  let insideQuotes = false;
  let i = 0;
  const len = text.length;

  while (i < len) {
    const char = text[i];
    const nextChar = text[i + 1];

    if (char === '"') {
      if (insideQuotes && nextChar === '"') {
        currentField += '"';
        i += 2;
        continue;
      }
      insideQuotes = !insideQuotes;
      i++;
      continue;
    }

    if (!insideQuotes && char === delimiter) {
      currentRow.push(currentField);
      currentField = '';
      i++;
      continue;
    }

    if (!insideQuotes && (char === '\r' || char === '\n')) {
      if (char === '\r' && nextChar === '\n') i++;
      currentRow.push(currentField);
      currentField = '';
      if (currentRow.length > 0 || rows.length > 0) {
        rows.push(currentRow);
      }
      currentRow = [];
      i++;
      continue;
    }

    currentField += char;
    i++;
  }

  if (currentField || currentRow.length > 0) {
    currentRow.push(currentField);
    rows.push(currentRow);
  }

  return rows;
}

/**
 * Serializes a 2D string grid into RFC 4180 CSV / TSV string.
 */
export function serializeDelimitedText(grid: string[][], delimiter = ','): string {
  return grid
    .map((row) =>
      row
        .map((field) => {
          const str = field ?? '';
          if (str.includes(delimiter) || str.includes('"') || str.includes('\n') || str.includes('\r')) {
            return `"${str.replace(/"/g, '""')}"`;
          }
          return str;
        })
        .join(delimiter)
    )
    .join('\r\n');
}

/**
 * Imports CSV/TSV into FortuneSheet format.
 */
export function importCsvTsv(
  content: string,
  fileName: string,
  isTsv = false
): { sheets: FortuneSheetData[]; report: ImportReport } {
  const delimiter = isTsv ? '\t' : ',';
  const grid = parseDelimitedText(content, delimiter);

  const rowCount = Math.max(grid.length + 10, 50);
  const maxCols = grid.reduce((max, r) => Math.max(max, r.length), 0);
  const colCount = Math.max(maxCols + 5, 26);

  const data: (FortuneCell | null)[][] = [];
  for (let r = 0; r < rowCount; r++) {
    const rowArr: (FortuneCell | null)[] = [];
    const sourceRow = grid[r];
    for (let c = 0; c < colCount; c++) {
      if (sourceRow && c < sourceRow.length && sourceRow[c] !== '') {
        const val = sourceRow[c];
        const num = Number(val);
        const isNum = !isNaN(num) && val.trim() !== '';
        rowArr.push({
          v: isNum ? num : val,
          m: val,
        });
      } else {
        rowArr.push(null);
      }
    }
    data.push(rowArr);
  }

  const sheetName = fileName.replace(/\.[^/.]+$/, '') || 'Sheet1';
  return {
    sheets: [
      {
        name: sheetName,
        id: 'sheet_1',
        status: 1,
        order: 0,
        row: rowCount,
        column: colCount,
        data,
      },
    ],
    report: {
      fileName,
      format: isTsv ? 'tsv' : 'csv',
      importedAt: new Date().toISOString(),
      warnings: [],
      skippedFeatures: [],
    },
  };
}

/**
 * Exports active FortuneSheet data to CSV or TSV string.
 */
export function exportCsvTsv(sheet: FortuneSheetData, isTsv = false): string {
  const delimiter = isTsv ? '\t' : ',';
  const grid: string[][] = [];

  const rowCount = sheet.data?.length || 0;
  // Find highest row and col with data
  let lastRow = 0;
  let lastCol = 0;

  for (let r = 0; r < rowCount; r++) {
    const row = sheet.data[r];
    if (!row) continue;
    for (let c = 0; c < row.length; c++) {
      const cell = row[c];
      if (cell && (cell.v !== undefined || cell.m !== undefined)) {
        if (r > lastRow) lastRow = r;
        if (c > lastCol) lastCol = c;
      }
    }
  }

  for (let r = 0; r <= lastRow; r++) {
    const row = sheet.data[r];
    const rowValues: string[] = [];
    for (let c = 0; c <= lastCol; c++) {
      const cell = row ? row[c] : null;
      const str = cell ? (cell.m !== undefined ? cell.m : cell.v !== undefined ? String(cell.v) : '') : '';
      rowValues.push(str);
    }
    grid.push(rowValues);
  }

  return serializeDelimitedText(grid, delimiter);
}

