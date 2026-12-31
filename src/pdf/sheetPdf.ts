/**
 * WYSIWYG spreadsheet → PDF layout.
 *
 * Uses the sheet's print setup (orientation, paper, fit/scale, gridlines,
 * repeated header row, header/footer, print area, manual row breaks) and the
 * on-screen cell geometry (column widths and row heights in px).
 */
import type { PDFDocument, PDFPage } from 'pdf-lib';
import { rgb } from 'pdf-lib';
import type { EditorState } from '../types';
import type { PdfFontBook } from './fontBook';
import { getActiveSheet } from '../files/session';
import { i18n, t } from '../i18n/instance';
import {
  formatSheetPrintDate,
  normalizePrintSetup,
  planSheetPages,
  sheetContentInsets,
  SHEET_CHROME_BAND,
  type ColumnGroup,
  type SheetPrintSetup,
} from '../spreadsheet/sheetPrint';
import { embedImageSrc, parseColor } from './documentPdf';

export type PaperName = 'letter' | 'a4' | 'legal' | 'a3' | 'a5';

export const PAPER_PT: Record<PaperName, { width: number; height: number }> = {
  letter: { width: 612, height: 792 },
  a4: { width: 595.28, height: 841.89 },
  legal: { width: 612, height: 1008 },
  a3: { width: 841.89, height: 1190.55 },
  a5: { width: 419.53, height: 595.28 },
};

/** Excel paper-size codes → paper names. */
export function paperFromExcelCode(code: number | undefined): PaperName | undefined {
  if (code === 1) return 'letter';
  if (code === 9 || code === 8 + 1) return 'a4';
  if (code === 5) return 'legal';
  if (code === 8) return 'a3';
  if (code === 11) return 'a5';
  return undefined;
}

export interface SheetPdfOptions {
  scope?: 'current' | 'all';
  printedAt?: Date;
  paperSize?: PaperName;
  orientation?: 'portrait' | 'landscape';
  /** Margins in mm (all sides). Default 12.7mm (36pt), as before. */
  marginMm?: number;
  /** Percent scaling override (10–400). Ignored when the sheet fits to pages. */
  scalePercent?: number;
  /** Print area override, e.g. "A1:D20". */
  printArea?: string;
  gridlines?: boolean;
}

const PX = 0.75;
const DEFAULT_COL_PX = 73;
const DEFAULT_ROW_PX = 19;

export interface CellRange {
  r1: number;
  c1: number;
  r2: number;
  c2: number;
}

function colLettersToIndex(letters: string): number {
  let n = 0;
  for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

export function parseCellRange(ref: string | undefined | null): CellRange | null {
  if (!ref) return null;
  const clean = ref.replace(/\$/g, '').split('!').pop()!.trim();
  const m = clean.match(/^([A-Za-z]+)(\d+)(?::([A-Za-z]+)(\d+))?$/);
  if (!m) return null;
  const c1 = colLettersToIndex(m[1]);
  const r1 = Number(m[2]) - 1;
  const c2 = m[3] ? colLettersToIndex(m[3]) : c1;
  const r2 = m[4] ? Number(m[4]) - 1 : r1;
  return { r1: Math.min(r1, r2), c1: Math.min(c1, c2), r2: Math.max(r1, r2), c2: Math.max(c1, c2) };
}

interface RowSlice {
  start: number; // index into rows array
  end: number;
  repeatHeader: boolean;
}

function paginateRowsByHeight(
  heights: number[],
  capacity: number,
  repeatHeader: boolean,
  headerHeight: number,
  breaks: Set<number>,
): RowSlice[] {
  const slices: RowSlice[] = [];
  const n = heights.length;
  if (n === 0) return slices;
  let cursor = 0;
  while (cursor < n) {
    const repeating = repeatHeader && cursor > 0;
    let used = repeating ? headerHeight : 0;
    let end = cursor - 1;
    while (end + 1 < n) {
      const next = end + 1;
      if (next > cursor && breaks.has(next)) break;
      const h = heights[next];
      if (end >= cursor && used + h > capacity + 0.01) break;
      used += h;
      end = next;
    }
    if (end < cursor) end = cursor; // a row taller than the page still advances
    slices.push({ start: cursor, end, repeatHeader: repeating });
    cursor = end + 1;
  }
  return slices;
}

export async function renderSpreadsheetPdf(
  doc: PDFDocument,
  state: EditorState,
  fonts: PdfFontBook,
  record: (msg: string) => void,
  options: SheetPdfOptions = {},
): Promise<void> {
  const scope = options.scope || 'current';
  const printedAt = options.printedAt ?? new Date();
  const allSheets = state.spreadsheetData || [];
  const sheetsToExport =
    scope === 'current'
      ? [getActiveSheet(allSheets) || allSheets[0] || { name: 'Sheet1', data: [] }]
      : allSheets;

  for (const sheet of sheetsToExport as any[]) {
    const setup: SheetPrintSetup & { printArea?: string; rowBreaks?: number[]; scale?: number } = {
      ...normalizePrintSetup(sheet.printSetup),
      printArea: sheet.printSetup?.printArea,
      rowBreaks: sheet.printSetup?.rowBreaks,
      scale: sheet.printSetup?.scale,
    };
    const paper: PaperName = options.paperSize || paperFromExcelCode(setup.paperSize) || 'letter';
    const orientation = options.orientation || setup.orientation || 'portrait';
    const box = PAPER_PT[paper];
    const PAGE_WIDTH = orientation === 'landscape' ? box.height : box.width;
    const PAGE_HEIGHT = orientation === 'landscape' ? box.width : box.height;
    const MARGIN = options.marginMm != null ? Math.max(0, options.marginMm) * (72 / 25.4) : 36;
    const AVAILABLE_WIDTH = Math.max(36, PAGE_WIDTH - MARGIN * 2);

    const grid = (sheet.data || []) as any[][];
    const area = parseCellRange(options.printArea || setup.printArea);

    // Used range
    let minR = -1;
    let maxR = -1;
    let minC = -1;
    let maxC = -1;
    if (area) {
      minR = area.r1;
      maxR = area.r2;
      minC = area.c1;
      maxC = area.c2;
    } else {
      for (let r = 0; r < grid.length; r++) {
        const row = grid[r] || [];
        for (let c = 0; c < row.length; c++) {
          const cell = row[c];
          const val = cell?.m ?? (cell?.v != null ? String(cell.v) : '');
          const styled = cell && (cell.bg || cell.bd);
          if (String(val).trim().length > 0 || styled) {
            if (minR < 0 || r < minR) minR = r;
            if (r > maxR) maxR = r;
            if (minC < 0 || c < minC) minC = c;
            if (c > maxC) maxC = c;
          }
        }
      }
      // merged ranges extend the used area
      for (const m of Object.values(sheet.config?.merge || {}) as any[]) {
        if (minR < 0) break;
        maxR = Math.max(maxR, m.r + (m.rs || 1) - 1);
        maxC = Math.max(maxC, m.c + (m.cs || 1) - 1);
      }
    }

    if (minR < 0) {
      doc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
      continue;
    }

    const colhidden = sheet.config?.colhidden || {};
    const cols: number[] = [];
    for (let c = minC; c <= maxC; c++) {
      if (colhidden[String(c)]) continue;
      cols.push(c);
    }
    if (!cols.length) cols.push(minC);
    // Legacy default: sheets saved without column widths used 64pt.
    const legacyWidths = cols.map((c) => {
      const customLen = sheet.config?.columnlen?.[String(c)];
      return customLen ? Number(customLen) * PX : 64;
    });

    const rowhidden = sheet.config?.rowhidden || {};
    const rows: number[] = [];
    for (let r = minR; r <= maxR; r++) {
      if (rowhidden[String(r)]) continue;
      rows.push(r);
    }
    if (!rows.length) rows.push(minR);
    const rowHeights = rows.map((r) => {
      const custom = sheet.config?.rowlen?.[String(r)];
      return custom ? Number(custom) * PX : DEFAULT_ROW_PX * PX;
    });
    const uniformRows = rows.every((r) => !sheet.config?.rowlen?.[String(r)]);

    const insets = sheetContentInsets(setup, MARGIN, PAGE_HEIGHT);
    const plan = planSheetPages({
      colWidths: legacyWidths,
      rowCount: rows.length,
      contentWidth: AVAILABLE_WIDTH,
      contentHeight: insets.height,
      setup,
    });
    let scale = plan.scale;
    const fitActive = setup.fitWidth || setup.fitPagesWide > 0 || setup.fitPagesTall > 0;
    const storedScale = typeof setup.scale === 'number' && setup.scale > 0 ? setup.scale / 100 : 1;
    const userScale = options.scalePercent != null ? options.scalePercent / 100 : storedScale;
    if (!fitActive && !setup.lockColumnWidths && userScale !== 1) {
      scale = Math.max(0.1, Math.min(4, userScale));
    }
    const fontSize = Math.max(4, (plan.fontSize / Math.max(plan.scale, 0.0001)) * scale);

    const groups: ColumnGroup[] = plan.columnGroups.length
      ? plan.columnGroups
      : [{ startCol: 0, endCol: Math.max(0, cols.length - 1) }];

    const breaks = new Set<number>();
    for (const b of setup.rowBreaks || []) {
      const idx = rows.findIndex((r) => r >= b);
      if (idx > 0) breaks.add(idx);
    }

    const scaledHeights = rowHeights.map((h) => (uniformRows ? plan.rowHeight * (scale / Math.max(plan.scale, 0.0001)) : h * scale));
    const headerHeight = scaledHeights[0] || plan.rowHeight;
    const slices: RowSlice[] = uniformRows && breaks.size === 0 && Math.abs(scale - plan.scale) < 1e-9
      ? plan.slices
      : paginateRowsByHeight(scaledHeights, insets.height, setup.repeatHeaderRow, headerHeight, breaks);

    const totalPages = Math.max(1, slices.length * groups.length);
    const dateLabel = formatSheetPrintDate(printedAt, i18n.language || 'en');
    const showGrid = options.gridlines ?? setup.gridlines;

    const colLeft = (group: ColumnGroup, i: number) => {
      let x = MARGIN;
      for (let k = group.startCol; k < i; k++) x += legacyWidths[k] * scale;
      return x;
    };

    const drawRow = (page: PDFPage, rowIdx: number, group: ColumnGroup, cursorY: number, rowH: number) => {
      const absoluteRow = rows[rowIdx];
      const row = grid[absoluteRow] || [];
      for (let i = group.startCol; i <= group.endCol; i++) {
        const c = cols[i];
        const w = legacyWidths[i] * scale;
        const cellX = colLeft(group, i);
        const cell = row[c];
        // merged cells: covered cells draw nothing; origins span
        const mc = cell?.mc;
        if (mc && (mc.r !== absoluteRow || mc.c !== c) && mc.rs == null) continue;
        let spanW = w;
        let spanH = rowH;
        if (mc && mc.rs) {
          for (let k = i + 1; k < i + mc.cs && k <= group.endCol; k++) spanW += legacyWidths[k] * scale;
          const startIdx = rows.indexOf(absoluteRow);
          for (let k = 1; k < mc.rs; k++) spanH += scaledHeights[startIdx + k] ?? rowH;
        }
        const fill = typeof cell?.bg === 'string' && cell.bg.trim() ? parseColor(cell.bg) : null;
        const showBorder = Boolean(showGrid || cell?.bd);
        if (fill || showBorder) {
          page.drawRectangle({
            x: cellX,
            y: cursorY - spanH,
            width: spanW,
            height: spanH,
            color: fill || undefined,
            borderColor: showBorder ? rgb(0.85, 0.85, 0.85) : undefined,
            borderWidth: showBorder ? 0.5 : 0,
          });
        }
        const rawText = cell?.m != null ? String(cell.m) : cell?.v != null ? String(cell.v) : '';
        if (rawText.length > 0) {
          const fontColor = typeof cell?.fc === 'string' && cell.fc.trim() ? parseColor(cell.fc) || rgb(0, 0, 0) : rgb(0, 0, 0);
          const cellFont = cell?.fs ? Math.max(3, Number(cell.fs) * scale) : fontSize;
          const bold = Boolean(cell?.bl === 1);
          const italic = Boolean(cell?.it === 1);
          const family = typeof cell?.ff === 'string' ? cell.ff : undefined;
          const lines = cell?.tb === '2' || rawText.includes('\n') ? rawText.split('\n') : [rawText];
          const lineH = cellFont * 1.2;
          const textBlock = lines.length * lineH;
          lines.forEach((lineText, li) => {
            if (!lineText) return;
            const tw = fonts.measure(lineText, cellFont, bold, italic, family, record);
            let tx = cellX + 2 * scale;
            if (cell?.ht === 0) tx = cellX + Math.max(2 * scale, (spanW - tw) / 2);
            else if (cell?.ht === 2) tx = cellX + Math.max(2 * scale, spanW - tw - 2 * scale);
            let ty: number;
            if (lines.length > 1) {
              ty = cursorY - cellFont - li * lineH - 1 * scale;
            } else if (cell?.vt === 1) {
              ty = cursorY - cellFont - 1 * scale;
            } else if (cell?.vt === 0) {
              ty = cursorY - spanH + (spanH - cellFont) / 2 + cellFont * 0.2;
            } else {
              ty = cursorY - rowH + 3.5 * scale;
            }
            void textBlock;
            fonts.draw(page, lineText, { x: tx, y: ty, size: cellFont, bold, italic, family, color: fontColor }, record);
            if (cell?.un === 1) {
              page.drawLine({ start: { x: tx, y: ty - 1 }, end: { x: tx + tw, y: ty - 1 }, thickness: 0.5, color: fontColor });
            }
          });
        }
      }
      return cursorY - rowH;
    };

    const drawChrome = (page: PDFPage, pageNumber: number, pageTotal: number) => {
      if (setup.headerText) {
        fonts.draw(page, setup.headerText, { x: MARGIN, y: PAGE_HEIGHT - MARGIN - 12, size: 9, bold: false, italic: false, color: rgb(0, 0, 0) }, record);
      }
      if (!setup.footerText && !setup.pageFooter) return;
      const footerY = MARGIN + 5;
      if (setup.footerText) {
        fonts.draw(page, setup.footerText, { x: MARGIN, y: footerY, size: 9, bold: false, italic: false, color: rgb(0, 0, 0) }, record);
      }
      if (setup.pageFooter) {
        const line = t('ribbon.pageFooter', { page: pageNumber, total: pageTotal, date: dateLabel });
        const lineWidth = fonts.measure(line, 9, false, false, undefined, record);
        fonts.draw(page, line, { x: Math.max(MARGIN, PAGE_WIDTH - MARGIN - lineWidth), y: footerY, size: 9, bold: false, italic: false, color: rgb(0, 0, 0) }, record);
      }
    };

    // Charts float over the grid; they are drawn on the page that contains their anchor row.
    const charts: any[] = Array.isArray(sheet.charts) ? sheet.charts : [];
    const rowTopPx = (absRow: number) => {
      let y = 0;
      for (let r = 0; r < absRow; r++) y += sheet.config?.rowlen?.[String(r)] ? Number(sheet.config.rowlen[String(r)]) : DEFAULT_ROW_PX;
      return y;
    };
    const colLeftPx = (absCol: number) => {
      let x = 0;
      for (let c = 0; c < absCol; c++) x += sheet.config?.columnlen?.[String(c)] ? Number(sheet.config.columnlen[String(c)]) : DEFAULT_COL_PX;
      return x;
    };

    let pageNumber = 0;
    for (const slice of slices) {
      for (const group of groups) {
        pageNumber += 1;
        const page = doc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
        drawChrome(page, pageNumber, totalPages);
        let cursorY = insets.top;
        const rowTops = new Map<number, number>();
        if (slice.repeatHeader) {
          rowTops.set(0, cursorY);
          cursorY = drawRow(page, 0, group, cursorY, scaledHeights[0]);
        }
        for (let index = slice.start; index <= slice.end; index++) {
          rowTops.set(index, cursorY);
          cursorY = drawRow(page, index, group, cursorY, scaledHeights[index]);
        }

        for (const chart of charts) {
          const cx = Number(chart.x) || 0;
          const cy = Number(chart.y) || 0;
          // find anchor row/col from px offsets
          let anchorRow = 0;
          while (rowTopPx(anchorRow + 1) <= cy && anchorRow < 10000) anchorRow++;
          let anchorCol = 0;
          while (colLeftPx(anchorCol + 1) <= cx && anchorCol < 1000) anchorCol++;
          const rIdx = rows.indexOf(anchorRow);
          const cIdx = cols.indexOf(anchorCol);
          if (rIdx < slice.start || rIdx > slice.end) continue;
          if (cIdx < group.startCol || cIdx > group.endCol) continue;
          const top = rowTops.get(rIdx)! - (cy - rowTopPx(anchorRow)) * PX * scale;
          const left = colLeft(group, cIdx) + (cx - colLeftPx(anchorCol)) * PX * scale;
          drawChart(page, chart, sheet, left, top, (Number(chart.width) || 400) * PX * scale, (Number(chart.height) || 240) * PX * scale, fonts, record);
        }
      }
    }
  }
}

function drawChart(
  page: PDFPage,
  chart: any,
  sheet: any,
  x: number,
  top: number,
  w: number,
  h: number,
  fonts: PdfFontBook,
  record: (msg: string) => void,
) {
  const grid = sheet.data || [];
  const range = parseCellRange(chart.rangeRef);
  page.drawRectangle({ x, y: top - h, width: w, height: h, color: rgb(1, 1, 1), borderColor: rgb(0.8, 0.82, 0.85), borderWidth: 0.75 });
  if (!range) return;
  // First row: series names if text; first column: categories if text.
  const cellText = (r: number, c: number) => {
    const cell = grid[r]?.[c];
    return cell?.m != null ? String(cell.m) : cell?.v != null ? String(cell.v) : '';
  };
  const cellNum = (r: number, c: number): number | null => {
    const cell = grid[r]?.[c];
    const v = cell?.v;
    if (typeof v === 'number') return v;
    const n = Number(String(cell?.m ?? v ?? '').replace(/[^\d.-]/g, ''));
    return Number.isFinite(n) && String(cell?.m ?? v ?? '').trim() !== '' ? n : null;
  };
  const headerIsText = range.r2 > range.r1 && cellNum(range.r1, range.c2) == null && cellText(range.r1, range.c2) !== '';
  const firstColText = range.c2 > range.c1 && cellNum(range.r1 + (headerIsText ? 1 : 0), range.c1) == null;
  const r0 = range.r1 + (headerIsText ? 1 : 0);
  const c0 = range.c1 + (firstColText ? 1 : 0);
  const categories: string[] = [];
  for (let r = r0; r <= range.r2; r++) categories.push(firstColText ? cellText(r, range.c1) : String(r - r0 + 1));
  const series: { name: string; values: number[] }[] = [];
  for (let c = c0; c <= range.c2; c++) {
    const values: number[] = [];
    for (let r = r0; r <= range.r2; r++) values.push(cellNum(r, c) ?? 0);
    series.push({ name: headerIsText ? cellText(range.r1, c) : '', values });
  }
  const palette = ['#0f6cbd', '#107c41', '#c43e1c', '#8764b8', '#0099bc', '#ca5010'].map((c) => parseColor(c)!);
  const titleSize = Math.max(5, h * 0.06);
  if (chart.title) {
    const tw = fonts.measure(String(chart.title), titleSize, true, false, undefined, record);
    fonts.draw(page, String(chart.title), { x: x + (w - tw) / 2, y: top - titleSize - 4, size: titleSize, bold: true, italic: false, color: rgb(0.12, 0.14, 0.16) }, record);
  }
  const padL = w * 0.12;
  const padB = h * 0.12;
  const padT = titleSize + 10;
  const plotX = x + padL;
  const plotY = top - h + padB;
  const plotW = w - padL - 8;
  const plotH = h - padB - padT;
  const kind = chart.kind || 'column';

  if (kind === 'pie') {
    const values = series[0]?.values || [];
    const total = values.reduce((s, v) => s + Math.max(0, v), 0) || 1;
    const cx = x + w / 2;
    const cy = top - padT - plotH / 2 - 2;
    const radius = Math.max(4, Math.min(plotW, plotH) / 2);
    let angle = Math.PI / 2;
    values.forEach((v, i) => {
      const sweep = (Math.max(0, v) / total) * Math.PI * 2;
      const steps = Math.max(2, Math.ceil(sweep / 0.15));
      let path = 'M 0 0';
      for (let s = 0; s <= steps; s++) {
        const a = angle - (sweep * s) / steps;
        path += ' L ' + (Math.cos(a) * radius).toFixed(2) + ' ' + (Math.sin(a) * radius).toFixed(2);
      }
      path += ' Z';
      page.drawSvgPath(path, { x: cx, y: cy, color: palette[i % palette.length] });
      angle -= sweep;
    });
    return;
  }

  let maxV = 0;
  let minV = 0;
  for (const s of series) for (const v of s.values) { maxV = Math.max(maxV, v); minV = Math.min(minV, v); }
  if (maxV === minV) maxV = minV + 1;
  const yFor = (v: number) => plotY + ((v - minV) / (maxV - minV)) * plotH;
  const labelSize = Math.max(4, h * 0.04);
  for (let g = 0; g <= 4; g++) {
    const v = minV + ((maxV - minV) * g) / 4;
    const gy = yFor(v);
    page.drawLine({ start: { x: plotX, y: gy }, end: { x: plotX + plotW, y: gy }, thickness: 0.4, color: rgb(0.88, 0.89, 0.91) });
    const label = String(Math.round(v * 100) / 100);
    const lw = fonts.measure(label, labelSize, false, false, undefined, record);
    fonts.draw(page, label, { x: plotX - lw - 3, y: gy - labelSize / 3, size: labelSize, bold: false, italic: false, color: rgb(0.4, 0.45, 0.5) }, record);
  }
  const n = Math.max(1, categories.length);
  const groupW = plotW / n;
  if (kind === 'line' || kind === 'scatter') {
    series.forEach((s, si) => {
      const color = palette[si % palette.length];
      for (let i = 1; i < s.values.length; i++) {
        page.drawLine({
          start: { x: plotX + (i - 0.5) * groupW, y: yFor(s.values[i - 1]) },
          end: { x: plotX + (i + 0.5) * groupW, y: yFor(s.values[i]) },
          thickness: 1.2,
          color,
        });
      }
      if (kind === 'scatter') {
        s.values.forEach((v, i) => page.drawCircle({ x: plotX + (i + 0.5) * groupW, y: yFor(v), size: 2, color }));
      }
    });
  } else if (kind === 'bar') {
    const bandH = plotH / n;
    const barH = (bandH * 0.7) / Math.max(1, series.length);
    series.forEach((s, si) => {
      s.values.forEach((v, i) => {
        const y0 = plotY + plotH - (i + 1) * bandH + bandH * 0.15 + si * barH;
        const x0 = yFor(0) > plotX ? plotX : plotX;
        const len = Math.abs(yFor(v) - yFor(0)) * (plotW / Math.max(1, plotH)) ;
        void len;
        const vx = plotX + ((v - minV) / (maxV - minV)) * plotW;
        const zeroX = plotX + ((0 - minV) / (maxV - minV)) * plotW;
        page.drawRectangle({ x: Math.min(vx, zeroX), y: y0, width: Math.abs(vx - zeroX), height: barH, color: palette[si % palette.length] });
        void x0;
      });
    });
  } else {
    const barW = (groupW * 0.7) / Math.max(1, series.length);
    series.forEach((s, si) => {
      s.values.forEach((v, i) => {
        const bx = plotX + i * groupW + groupW * 0.15 + si * barW;
        const vy = yFor(v);
        const zeroY = yFor(0);
        page.drawRectangle({ x: bx, y: Math.min(vy, zeroY), width: barW, height: Math.abs(vy - zeroY), color: palette[si % palette.length] });
      });
    });
  }
  categories.forEach((cat, i) => {
    const label = cat.slice(0, 10);
    const lw = fonts.measure(label, labelSize, false, false, undefined, record);
    if (kind === 'bar') {
      const bandH = plotH / n;
      fonts.draw(page, label, { x: plotX - lw - 3, y: plotY + plotH - (i + 0.5) * bandH - labelSize / 3, size: labelSize, bold: false, italic: false, color: rgb(0.2, 0.25, 0.3) }, record);
    } else {
      fonts.draw(page, label, { x: plotX + (i + 0.5) * groupW - lw / 2, y: plotY - labelSize - 2, size: labelSize, bold: false, italic: false, color: rgb(0.2, 0.25, 0.3) }, record);
    }
  });
}

export { embedImageSrc, SHEET_CHROME_BAND };
