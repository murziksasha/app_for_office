export interface SheetPrintSetup {
  fitWidth: boolean;
  repeatHeaderRow: boolean;
  gridlines: boolean;
  /** Repeated at the top of every PDF page. Empty means no header band. */
  headerText: string;
  /** Left side of the footer band. Empty means no custom footer text. */
  footerText: string;
  /** Right side of the footer band: page N of M and the print date. */
  pageFooter: boolean;
  /** 0 leaves the horizontal page count unconstrained. */
  fitPagesWide: number;
  /** 0 leaves the vertical page count unconstrained. */
  fitPagesTall: number;
  /** Keep scale at 1 and drop columns that start past the right margin. */
  lockColumnWidths: boolean;
  /** Page orientation stored from the workbook. Print still uses the existing page size. */
  orientation: 'portrait' | 'landscape';
  /** Excel paper code as stored in the file (`1` Letter, `9` A4). Absent when the file has none. */
  paperSize?: number;
  /** Print area such as `A1:D20`. Absent means the used range. */
  printArea?: string;
  /** 0-based rows that start a new printed page (manual row breaks). */
  rowBreaks?: number[];
  /** Print scale in percent (Excel `scale`). Absent means 100. */
  scale?: number;
}

export const defaultPrintSetup: SheetPrintSetup = {
  fitWidth: false,
  repeatHeaderRow: false,
  gridlines: false,
  headerText: '',
  footerText: '',
  pageFooter: false,
  fitPagesWide: 0,
  fitPagesTall: 0,
  lockColumnWidths: false,
  orientation: 'portrait',
};

export const SHEET_CHROME_BAND = 18;

function wholePages(value: unknown): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.min(99, Math.floor(n));
}

function oneLine(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.replace(/[\r\n]+/g, ' ').trim();
}

function paperSizeCode(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 255) return undefined;
  return value;
}

/** Fills fields missing from setups saved before header, footer, and page-fit existed. */
export function normalizePrintSetup(raw?: Partial<SheetPrintSetup> | null): SheetPrintSetup {
  const src = raw || {};
  const setup: SheetPrintSetup = {
    fitWidth: Boolean(src.fitWidth),
    repeatHeaderRow: Boolean(src.repeatHeaderRow),
    gridlines: Boolean(src.gridlines),
    headerText: oneLine(src.headerText),
    footerText: oneLine(src.footerText),
    pageFooter: Boolean(src.pageFooter),
    fitPagesWide: wholePages(src.fitPagesWide),
    fitPagesTall: wholePages(src.fitPagesTall),
    lockColumnWidths: Boolean(src.lockColumnWidths),
    orientation: src.orientation === 'landscape' ? 'landscape' : 'portrait',
  };
  const paperSize = paperSizeCode(src.paperSize);
  if (paperSize != null) setup.paperSize = paperSize;
  if (typeof src.printArea === 'string' && src.printArea.trim()) setup.printArea = src.printArea.trim();
  if (Array.isArray(src.rowBreaks)) {
    const breaks = src.rowBreaks
      .map((b) => (typeof b === 'number' ? b : Number(b)))
      .filter((b) => Number.isInteger(b) && b > 0);
    if (breaks.length) setup.rowBreaks = Array.from(new Set(breaks)).sort((a, b) => a - b);
  }
  if (typeof src.scale === 'number' && Number.isFinite(src.scale) && src.scale > 0 && src.scale !== 100) {
    setup.scale = Math.max(10, Math.min(400, Math.round(src.scale)));
  }
  return setup;
}

export function sheetContentInsets(
  setup: Partial<SheetPrintSetup> | null | undefined,
  margin: number,
  pageHeight: number,
): { top: number; bottom: number; height: number } {
  const norm = normalizePrintSetup(setup);
  const header = norm.headerText ? SHEET_CHROME_BAND : 0;
  const footer = norm.footerText || norm.pageFooter ? SHEET_CHROME_BAND : 0;
  const top = pageHeight - margin - header;
  const bottom = margin + footer;
  return { top, bottom, height: Math.max(0, top - bottom) };
}

/** Locale date for the sheet footer. `timeZone: 'UTC'` keeps tests stable. */
export function formatSheetPrintDate(date: Date, locale: string): string {
  try {
    return new Intl.DateTimeFormat(locale || 'en', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      timeZone: 'UTC',
    }).format(date);
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

/**
 * Calculates scaling factor for fitting spreadsheet columns to page width.
 * If fitWidth is false, returns 1.0 (unscaled).
 * If fitWidth is true and totalColsWidth > availableWidth, scales down to fit availableWidth.
 * Scaling never exceeds 1.0 (will not upscale narrow sheets).
 */
export function calculateFitWidthScale(
  totalColsWidth: number,
  availableWidth: number,
  fitWidth: boolean
): number {
  if (!fitWidth) return 1.0;
  if (totalColsWidth <= 0 || availableWidth <= 0) return 1.0;
  return Math.min(1.0, availableWidth / totalColsWidth);
}

export interface SheetPageSlice {
  pageIndex: number;
  headerRow?: number;
  startRow: number;
  endRow: number;
}

/**
 * Calculates page row slices for printing / PDF export.
 * When repeatHeaderRow is true:
 * - Row 0 is the header row.
 * - Page 0 has header row 0 followed by data rows up to rowsPerPage.
 * - Page 1+ repeats header row 0 at the top, leaving (rowsPerPage - 1) slots for data rows.
 */
export function calculateSheetPageRowSlices(
  totalRows: number,
  rowsPerPage: number,
  repeatHeaderRow: boolean
): SheetPageSlice[] {
  if (totalRows <= 0) return [];
  if (rowsPerPage <= 0) rowsPerPage = 1;

  const slices: SheetPageSlice[] = [];

  if (!repeatHeaderRow || totalRows <= 1) {
    let current = 0;
    let pageIdx = 0;
    while (current < totalRows) {
      const end = Math.min(totalRows - 1, current + rowsPerPage - 1);
      slices.push({
        pageIndex: pageIdx++,
        startRow: current,
        endRow: end,
      });
      current = end + 1;
    }
    return slices;
  }

  const firstPageDataCapacity = Math.max(1, rowsPerPage - 1);
  const page0End = Math.min(totalRows - 1, 1 + firstPageDataCapacity - 1);
  slices.push({
    pageIndex: 0,
    headerRow: 0,
    startRow: 1,
    endRow: Math.max(0, page0End),
  });

  let current = page0End + 1;
  let pageIdx = 1;
  const subsequentCapacity = Math.max(1, rowsPerPage - 1);

  while (current < totalRows) {
    const end = Math.min(totalRows - 1, current + subsequentCapacity - 1);
    slices.push({
      pageIndex: pageIdx++,
      headerRow: 0,
      startRow: current,
      endRow: end,
    });
    current = end + 1;
  }

  return slices;
}

export interface ColumnGroup {
  startCol: number;
  endCol: number;
}

export interface SheetRowSlice {
  /** Inclusive index into the used-row span. The PDF adds the header row separately when repeatHeader is set. */
  start: number;
  end: number;
  repeatHeader: boolean;
}

export interface SheetPagePlan {
  scale: number;
  fontSize: number;
  rowHeight: number;
  columnGroups: ColumnGroup[];
  slices: SheetRowSlice[];
  horizontalPages: number;
  verticalPages: number;
  pageCount: number;
  clipsColumns: boolean;
}

export interface PlanSheetPagesInput {
  colWidths: number[];
  rowCount: number;
  contentWidth: number;
  contentHeight: number;
  setup: Partial<SheetPrintSetup> | null | undefined;
  baseRowHeight?: number;
  minRowHeight?: number;
  baseFontSize?: number;
  minFontSize?: number;
}

/**
 * Row bands for the PDF cursor.
 * Page 1 draws `rowsPerPage` data rows and no extra header.
 * Later pages, when repeating, spend one slot on the header and the rest on data.
 * A single-slot page still advances one data row so the loop cannot stall.
 */
export function paginateSheetRows(
  rowCount: number,
  rowsPerPage: number,
  repeatHeaderRow: boolean,
): SheetRowSlice[] {
  if (rowCount <= 0) return [];
  const capacity = Math.max(1, Math.floor(rowsPerPage));
  const slices: SheetRowSlice[] = [];
  let cursor = 0;
  while (cursor < rowCount) {
    const repeating = repeatHeaderRow && cursor > 0 && capacity >= 2;
    const dataSlots = repeating ? capacity - 1 : capacity;
    const end = Math.min(rowCount - 1, cursor + dataSlots - 1);
    slices.push({ start: cursor, end, repeatHeader: repeating });
    cursor = end + 1;
  }
  return slices;
}

function canSplit(widths: number[], groups: number, maxSum: number): boolean {
  let used = 1;
  let sum = 0;
  for (const w of widths) {
    if (w > maxSum + 1e-6) return false;
    if (sum > 0 && sum + w > maxSum + 1e-6) {
      used++;
      sum = w;
      if (used > groups) return false;
    } else {
      sum += w;
    }
  }
  return true;
}

function groupsForMax(widths: number[], maxSum: number): ColumnGroup[] {
  if (!widths.length) return [];
  const groups: ColumnGroup[] = [];
  let start = 0;
  let sum = 0;
  for (let i = 0; i < widths.length; i++) {
    const w = widths[i];
    if (i > start && sum + w > maxSum + 1e-6) {
      groups.push({ startCol: start, endCol: i - 1 });
      start = i;
      sum = w;
    } else {
      sum += w;
    }
  }
  groups.push({ startCol: start, endCol: widths.length - 1 });
  return groups;
}

/** Smallest maximum group width that covers `widths` with at most `groups` contiguous groups. */
function minMaxGroupWidth(widths: number[], groups: number): number {
  let lo = 0;
  let hi = 0;
  for (const w of widths) {
    lo = Math.max(lo, w);
    hi += w;
  }
  if (groups <= 1) return hi;
  for (let i = 0; i < 32; i++) {
    const mid = (lo + hi) / 2;
    if (canSplit(widths, groups, mid)) hi = mid;
    else lo = mid;
  }
  return hi;
}

function clipColumns(widths: number[], contentWidth: number): { group: ColumnGroup; clipped: boolean } {
  if (!widths.length) return { group: { startCol: 0, endCol: -1 }, clipped: false };
  let x = 0;
  let end = -1;
  for (let i = 0; i < widths.length; i++) {
    if (x >= contentWidth - 0.01) break;
    end = i;
    x += widths[i];
  }
  if (end < 0) end = 0;
  return {
    group: { startCol: 0, endCol: end },
    clipped: end < widths.length - 1,
  };
}

/**
 * Uniform scale, never above 1.
 * Fit-to-width keeps one horizontal page.
 * Fit-to-W-pages picks the contiguous column groups that give the largest scale
 * while staying within W pages, so a greedy pack cannot spill onto an extra page.
 * Fit-to-H-pages then lowers that scale until the row bands fit, or until the
 * row-height floor makes further shrinking useless.
 * Lock wins over both and clips columns that start past the right margin.
 */
export function planSheetPages(input: PlanSheetPagesInput): SheetPagePlan {
  const setup = normalizePrintSetup(input.setup);
  const widths = input.colWidths;
  const baseRow = input.baseRowHeight ?? 16;
  const minRow = input.minRowHeight ?? 8;
  const baseFont = input.baseFontSize ?? 9;
  const minFont = input.minFontSize ?? 4;
  const contentWidth = input.contentWidth;
  const contentHeight = input.contentHeight;

  let scale = 1;
  let columnGroups: ColumnGroup[] = widths.length ? [{ startCol: 0, endCol: widths.length - 1 }] : [];
  let clipsColumns = false;

  if (setup.lockColumnWidths) {
    const clipped = clipColumns(widths, contentWidth);
    columnGroups = clipped.group.endCol >= clipped.group.startCol ? [clipped.group] : [];
    clipsColumns = clipped.clipped;
    scale = 1;
  } else if (setup.fitPagesWide > 0 && widths.length > 0 && contentWidth > 0) {
    const maxK = Math.min(setup.fitPagesWide, widths.length);
    let bestScale = -1;
    let bestGroups: ColumnGroup[] = columnGroups;
    for (let k = 1; k <= maxK; k++) {
      const maxSum = minMaxGroupWidth(widths, k);
      const nextScale = maxSum <= 0 ? 1 : Math.min(1, contentWidth / maxSum);
      const groups = groupsForMax(widths, maxSum);
      const betterScale = nextScale > bestScale + 1e-6;
      const sameScaleFewerPages = Math.abs(nextScale - bestScale) <= 1e-6 && groups.length < bestGroups.length;
      if (betterScale || sameScaleFewerPages) {
        bestScale = nextScale;
        bestGroups = groups;
      }
    }
    scale = bestScale < 0 ? 1 : bestScale;
    columnGroups = bestGroups;
  } else if (setup.fitWidth) {
    const total = widths.reduce((sum, w) => sum + w, 0);
    scale = calculateFitWidthScale(total, contentWidth, true);
  }

  const rowHeightFor = (next: number) => Math.max(minRow, baseRow * next);
  const pagesFor = (next: number) => {
    if (input.rowCount <= 0) return 1;
    const capacity = Math.max(1, Math.floor(contentHeight / rowHeightFor(next)));
    return paginateSheetRows(input.rowCount, capacity, setup.repeatHeaderRow).length;
  };

  if (!setup.lockColumnWidths && setup.fitPagesTall > 0 && input.rowCount > 0 && contentHeight > 0) {
    if (pagesFor(scale) > setup.fitPagesTall) {
      const floorScale = Math.min(scale, minRow / baseRow);
      if (pagesFor(floorScale) > setup.fitPagesTall) {
        scale = floorScale;
      } else {
        let lo = floorScale;
        let hi = scale;
        for (let i = 0; i < 24; i++) {
          const mid = (lo + hi) / 2;
          if (pagesFor(mid) <= setup.fitPagesTall) lo = mid;
          else hi = mid;
        }
        scale = lo;
      }
    }
  }

  const rowHeight = rowHeightFor(scale);
  const fontSize = Math.max(minFont, baseFont * scale);
  const capacity = Math.max(1, Math.floor((contentHeight > 0 ? contentHeight : rowHeight) / rowHeight));
  const slices = paginateSheetRows(input.rowCount, capacity, setup.repeatHeaderRow);
  const horizontalPages = Math.max(1, columnGroups.length);
  const verticalPages = Math.max(1, slices.length);
  const pageCount = slices.length === 0 ? 1 : slices.length * Math.max(1, columnGroups.length);

  return {
    scale,
    fontSize,
    rowHeight,
    columnGroups,
    slices,
    horizontalPages,
    verticalPages,
    pageCount,
    clipsColumns,
  };
}
