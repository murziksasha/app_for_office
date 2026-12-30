import { describe, it, expect } from 'vitest';
import {
  calculateFitWidthScale,
  calculateSheetPageRowSlices,
  defaultPrintSetup,
  normalizePrintSetup,
  paginateSheetRows,
  planSheetPages,
  sheetContentInsets,
} from '../src/spreadsheet/sheetPrint';

describe('Spreadsheet Print Setup Math', () => {
  it('defaultPrintSetup leaves fitting and chrome off', () => {
    expect(defaultPrintSetup).toEqual({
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
    });
  });

  it('fills chrome and page-fit fields missing from an older setup', () => {
    expect(normalizePrintSetup({ fitWidth: true })).toEqual({
      ...defaultPrintSetup,
      fitWidth: true,
    });
    expect(normalizePrintSetup(undefined)).toEqual(defaultPrintSetup);
    expect(normalizePrintSetup({ headerText: '  Q1\n', fitPagesWide: 2.8, fitPagesTall: -1 }).headerText).toBe('Q1');
    expect(normalizePrintSetup({ fitPagesWide: 2.8 }).fitPagesWide).toBe(2);
    expect(normalizePrintSetup({ fitPagesTall: -1 }).fitPagesTall).toBe(0);
  });

  describe('calculateFitWidthScale', () => {
    it('returns 1.0 when fitWidth is false regardless of widths', () => {
      expect(calculateFitWidthScale(1000, 500, false)).toBe(1.0);
      expect(calculateFitWidthScale(200, 500, false)).toBe(1.0);
    });

    it('scales down wide columns when fitWidth is true', () => {
      expect(calculateFitWidthScale(1000, 500, true)).toBeCloseTo(0.5, 3);
      expect(calculateFitWidthScale(800, 400, true)).toBeCloseTo(0.5, 3);
      expect(calculateFitWidthScale(600, 400, true)).toBeCloseTo(0.6667, 3);
    });

    it('caps scaling at 1.0 when columns are narrower than page width', () => {
      expect(calculateFitWidthScale(300, 500, true)).toBe(1.0);
      expect(calculateFitWidthScale(500, 500, true)).toBe(1.0);
    });

    it('handles zero or negative widths safely', () => {
      expect(calculateFitWidthScale(0, 500, true)).toBe(1.0);
      expect(calculateFitWidthScale(500, 0, true)).toBe(1.0);
    });
  });

  describe('calculateSheetPageRowSlices (repeatHeaderRow calculation)', () => {
    it('paginates sequentially when repeatHeaderRow is false', () => {
      const slices = calculateSheetPageRowSlices(10, 4, false);
      expect(slices).toEqual([
        { pageIndex: 0, startRow: 0, endRow: 3 },
        { pageIndex: 1, startRow: 4, endRow: 7 },
        { pageIndex: 2, startRow: 8, endRow: 9 },
      ]);
    });

    it('repeats header row 0 at the top of each page when repeatHeaderRow is true', () => {
      const slices = calculateSheetPageRowSlices(10, 4, true);
      expect(slices).toEqual([
        { pageIndex: 0, headerRow: 0, startRow: 1, endRow: 3 },
        { pageIndex: 1, headerRow: 0, startRow: 4, endRow: 6 },
        { pageIndex: 2, headerRow: 0, startRow: 7, endRow: 9 },
      ]);
    });

    it('handles single row or empty rows edge cases', () => {
      expect(calculateSheetPageRowSlices(0, 5, true)).toEqual([]);
      expect(calculateSheetPageRowSlices(1, 5, true)).toEqual([
        { pageIndex: 0, startRow: 0, endRow: 0 },
      ]);
    });

    it('handles total rows fitting exactly on one page with repeatHeaderRow', () => {
      const slices = calculateSheetPageRowSlices(4, 5, true);
      expect(slices).toEqual([
        { pageIndex: 0, headerRow: 0, startRow: 1, endRow: 3 },
      ]);
    });
  });

  describe('paginateSheetRows', () => {
    it('matches the PDF cursor when the header is repeated', () => {
      expect(paginateSheetRows(10, 4, false)).toEqual([
        { start: 0, end: 3, repeatHeader: false },
        { start: 4, end: 7, repeatHeader: false },
        { start: 8, end: 9, repeatHeader: false },
      ]);
      expect(paginateSheetRows(10, 4, true)).toEqual([
        { start: 0, end: 3, repeatHeader: false },
        { start: 4, end: 6, repeatHeader: true },
        { start: 7, end: 9, repeatHeader: true },
      ]);
    });
  });

  describe('planSheetPages', () => {
    const page = {
      rowCount: 1,
      contentWidth: 540,
      contentHeight: 720,
    };

    it('keeps a header or page footer from consuming body height until it is turned on', () => {
      expect(sheetContentInsets(defaultPrintSetup, 36, 792)).toEqual({
        top: 756,
        bottom: 36,
        height: 720,
      });
      expect(sheetContentInsets({ ...defaultPrintSetup, headerText: 'Budget', pageFooter: true }, 36, 792).height).toBe(684);
    });

    it('scales a wide sheet to one page when fit width is on and does not upscale a narrow sheet', () => {
      const wide = planSheetPages({
        ...page,
        colWidths: [1000],
        contentWidth: 500,
        setup: { ...defaultPrintSetup, fitWidth: true },
      });
      expect(wide.scale).toBeCloseTo(0.5, 3);
      expect(wide.horizontalPages).toBe(1);

      const narrow = planSheetPages({
        ...page,
        colWidths: [100],
        setup: { ...defaultPrintSetup, fitWidth: true, fitPagesWide: 3, fitPagesTall: 3 },
      });
      expect(narrow.scale).toBe(1);
      expect(narrow.horizontalPages).toBe(1);
    });

    it('fits three equal columns onto two pages without a greedy extra page', () => {
      const plan = planSheetPages({
        ...page,
        colWidths: [100, 100, 100],
        contentWidth: 150,
        setup: { ...defaultPrintSetup, fitPagesWide: 2 },
      });
      expect(plan.horizontalPages).toBe(2);
      expect(plan.pageCount).toBe(2);
      expect(plan.scale).toBeCloseTo(0.75, 2);
      expect(plan.scale).toBeLessThanOrEqual(1);
      for (const group of plan.columnGroups) {
        let sum = 0;
        for (let i = group.startCol; i <= group.endCol; i++) sum += 100;
        expect(sum * plan.scale).toBeLessThanOrEqual(150 + 0.01);
      }
    });

    it('shrinks uniformly so a tall sheet stays within the requested page count', () => {
      const plan = planSheetPages({
        colWidths: [64],
        rowCount: 80,
        contentWidth: 540,
        contentHeight: 720,
        setup: { ...defaultPrintSetup, fitPagesTall: 1 },
      });
      expect(plan.verticalPages).toBe(1);
      expect(plan.pageCount).toBe(1);
      expect(plan.scale).toBeGreaterThan(0.5);
      expect(plan.scale).toBeLessThanOrEqual(9 / 16 + 1e-6);
    });

    it('locks the scale at 1 and drops columns that start past the right margin', () => {
      const plan = planSheetPages({
        ...page,
        colWidths: [400, 400, 400],
        setup: { ...defaultPrintSetup, lockColumnWidths: true, fitWidth: true, fitPagesWide: 2 },
      });
      expect(plan.scale).toBe(1);
      expect(plan.clipsColumns).toBe(true);
      expect(plan.columnGroups).toEqual([{ startCol: 0, endCol: 1 }]);
      expect(plan.horizontalPages).toBe(1);
    });
  });
});

