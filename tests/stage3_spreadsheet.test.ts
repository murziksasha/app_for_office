import { describe, it, expect } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import JSZip from 'jszip';
import { exportXlsx, importXlsx, type FortuneSheetData } from '../src/spreadsheet/adapters';
import {
  FUNCTION_CATALOG,
  extractFormulaPrecedents,
  removeDuplicateRowsInData,
  sheetSelectionToHtmlAndTsv,
  splitColumnValues,
} from '../src/spreadsheet/sheetTools';
import { extractChartSeries, renderChartSvgMarkup, type SheetChartModel } from '../src/spreadsheet/charts';
import { buildPivotTableGrid, createPivotSheet } from '../src/spreadsheet/pivot';
import { SheetChartOverlay } from '../src/spreadsheet/SheetChartOverlay';
import { SheetDialogs } from '../src/spreadsheet/SheetDialogs';
import '../src/i18n/instance';

describe('Stage 3: Spreadsheet Engine (Charts, Pivot Tables, Comments, Formulas, Data Tools)', () => {
  it('provides function catalog, precedent extraction, and rich cross-suite table serialization', () => {
    expect(FUNCTION_CATALOG.length).toBeGreaterThanOrEqual(40);
    expect(FUNCTION_CATALOG.some((f) => f.name === 'VLOOKUP')).toBe(true);

    const refs = extractFormulaPrecedents('=SUM(B2:B5)+AVERAGE($C$1:$C$3)');
    expect(refs).toHaveLength(2);
    expect(refs[0]).toEqual({ r0: 1, r1: 4, c0: 1, c1: 1 });
    expect(refs[1]).toEqual({ r0: 0, r1: 2, c0: 2, c1: 2 });

    const { html, tsv, rows } = sheetSelectionToHtmlAndTsv(
      [
        [{ v: 'Item', bl: 1, bg: '#0f6cbd' }, { v: 'Amount', bl: 1 }],
        [{ v: 'Hosting' }, { v: 120 }],
      ],
      0,
      1,
      0,
      1
    );
    expect(html).toContain('data-folio-table="1"');
    expect(html).toContain('<th');
    expect(tsv).toBe('Item\tAmount\nHosting\t120');
    expect(rows).toEqual([['Item', 'Amount'], ['Hosting', '120']]);
  });

  it('splits delimited text columns and removes duplicate rows in range', () => {
    const data: any[][] = [
      [{ v: 'Alice,NY,100' }],
      [{ v: 'Bob,LA,200' }],
      [{ v: 'Alice,NY,100' }],
    ];
    const splitRes = splitColumnValues(data, 0, 2, 0, ',');
    expect(splitRes.rowsUpdated).toBe(3);
    expect(splitRes.maxColumnsAdded).toBe(2);
    expect(data[0][0].v).toBe('Alice');
    expect(data[0][1].v).toBe('NY');
    expect(data[0][2].v).toBe(100);

    const removed = removeDuplicateRowsInData(data, 0, 2, 0, 2);
    expect(removed).toBe(1);
    expect(data[2][0]).toBeNull();
  });

  it('extracts chart series and renders valid SVG for all 5 chart kinds', () => {
    const sheet: FortuneSheetData = {
      name: 'Sales',
      id: 's1',
      status: 1,
      order: 0,
      row: 10,
      column: 5,
      data: [
        [{ v: 'Quarter' }, { v: 'North' }, { v: 'South' }],
        [{ v: 'Q1' }, { v: 120 }, { v: 90 }],
        [{ v: 'Q2' }, { v: 150 }, { v: 110 }],
      ],
    };

    const extracted = extractChartSeries(sheet, 'A1:C3');
    expect(extracted.categories).toEqual(['Q1', 'Q2']);
    expect(extracted.series).toHaveLength(2);
    expect(extracted.series[0].name).toBe('North');
    expect(extracted.series[0].values).toEqual([120, 150]);

    for (const kind of ['column', 'bar', 'line', 'pie', 'scatter'] as const) {
      const chart: SheetChartModel = {
        id: `c_${kind}`,
        kind,
        title: `Revenue (${kind})`,
        rangeRef: 'A1:C3',
        x: 40,
        y: 40,
        width: 360,
        height: 220,
      };
      const svg = renderChartSvgMarkup(chart, extracted, chart.width, chart.height);
      expect(svg).toContain('<svg');
      expect(svg).toContain(`Revenue (${kind})`);
    }
  });

  it('builds grouped Pivot Table matrix with Grand Totals', () => {
    const src: FortuneSheetData = {
      name: 'Orders',
      id: 'src',
      status: 1,
      order: 0,
      row: 10,
      column: 5,
      data: [
        [{ v: 'Region' }, { v: 'Category' }, { v: 'Amount' }],
        [{ v: 'East' }, { v: 'Cloud' }, { v: 100 }],
        [{ v: 'East' }, { v: 'Cloud' }, { v: 50 }],
        [{ v: 'West' }, { v: 'Support' }, { v: 200 }],
      ],
    };

    const grid = buildPivotTableGrid(src, {
      id: 'p1',
      name: 'Pivot1',
      sourceSheet: 'Orders',
      sourceRange: 'A1:C4',
      rowField: 'Region',
      colField: 'Category',
      valueField: 'Amount',
      agg: 'sum',
    });

    expect(grid[0].map((c) => c?.v)).toEqual(['Region', 'Cloud', 'Support', 'Grand Total']);
    expect(grid[1].map((c) => c?.v)).toEqual(['East', 150, 0, 150]);
    expect(grid[2].map((c) => c?.v)).toEqual(['West', 0, 200, 200]);
    expect(grid[3].map((c) => c?.v)).toEqual(['Grand Total', 150, 200, 350]);

    const pivotSheet = createPivotSheet(
      src,
      {
        id: 'p1',
        name: 'PivotSummary',
        sourceSheet: 'Orders',
        sourceRange: 'A1:C4',
        rowField: 'Region',
        valueField: 'Amount',
        agg: 'avg',
      },
      1
    );
    expect(pivotSheet.pivotConfig?.agg).toBe('avg');
    expect(pivotSheet.data[1][1]?.v).toBe(75);
  });

  it('round-trips cell comments, named ranges, sheet protection, charts, and pivot config through XLSX OOXML', async () => {
    const srcSheet: FortuneSheetData = {
      name: 'Data',
      id: 's1',
      status: 1,
      order: 0,
      row: 10,
      column: 5,
      protected: true,
      namedRanges: [{ name: 'SalesTotal', ref: 'Data!B2:B3' }],
      charts: [
        {
          id: 'ch1',
          kind: 'line',
          title: 'Growth Trend',
          rangeRef: 'A1:B3',
          x: 60,
          y: 60,
          width: 360,
          height: 240,
        },
      ],
      data: [
        [{ v: 'Month', bl: 1 }, { v: 'Sales', bl: 1, ps: { left: null, top: null, width: null, height: null, value: 'Verified total', isShow: false } }],
        [{ v: 'Jan' }, { v: 100 }],
        [{ v: 'Feb' }, { v: 200 }],
      ],
    };
    const pivotSheet = createPivotSheet(
      srcSheet,
      {
        id: 'piv1',
        name: 'Pivot1',
        sourceSheet: 'Data',
        sourceRange: 'A1:B3',
        rowField: 'Month',
        valueField: 'Sales',
        agg: 'sum',
      },
      1
    );

    const blob = await exportXlsx([srcSheet, pivotSheet]);
    const buf = await blob.arrayBuffer();

    // Verify OOXML XML entries are physically present in the zip
    const zip = await JSZip.loadAsync(buf);
    expect(zip.file('xl/charts/chart1.xml')).not.toBeNull();
    expect(zip.file('xl/drawings/drawing1.xml')).not.toBeNull();
    expect(zip.file('xl/pivotTables/pivotTable1.xml')).not.toBeNull();
    expect(zip.file('xl/pivotCache/pivotCacheDefinition1.xml')).not.toBeNull();

    const imported = await importXlsx(buf, 'analytics.xlsx');
    const dataSheet = imported.sheets.find((s) => s.name === 'Data')!;
    const pSheet = imported.sheets.find((s) => s.name === 'Pivot1')!;

    expect(dataSheet.data[0][1]?.ps?.value).toBe('Verified total');
    expect(dataSheet.protected).toBe(true);
    expect(dataSheet.namedRanges?.[0]?.name).toBe('SalesTotal');
    expect(dataSheet.namedRanges?.[0]?.ref.replace(/\$/g, '')).toBe('Data!B2:B3');
    expect(dataSheet.charts).toHaveLength(1);
    expect(dataSheet.charts?.[0].kind).toBe('line');
    expect(dataSheet.charts?.[0].title).toBe('Growth Trend');
    expect(dataSheet.charts?.[0].rangeRef).toContain('A1:B3');

    expect(pSheet.pivotConfig).toBeTruthy();
    expect(pSheet.pivotConfig?.sourceRange).toContain('A1:B3');
  });

  it('renders SheetChartOverlay (with <img> SVG) and SheetDialogs without runtime errors', () => {
    const sheet: FortuneSheetData = {
      name: 'S1',
      id: 's1',
      status: 1,
      order: 0,
      row: 5,
      column: 5,
      charts: [
        {
          id: 'c1',
          kind: 'pie',
          title: 'Mix',
          rangeRef: 'A1:B3',
          x: 20,
          y: 20,
          width: 300,
          height: 200,
        },
      ],
      data: [
        [{ v: 'Cat' }, { v: 'Val' }],
        [{ v: 'A' }, { v: 60 }],
        [{ v: 'B' }, { v: 40 }],
      ],
    };

    const overlayHtml = renderToStaticMarkup(
      React.createElement(SheetChartOverlay, {
        sheet,
        charts: sheet.charts!,
        onChangeChart: () => {},
        onDeleteChart: () => {},
      })
    );
    expect(overlayHtml).toContain('data:image/svg+xml');
    expect(overlayHtml).toContain('Mix');

    const dlgHtml = renderToStaticMarkup(
      React.createElement(SheetDialogs, {
        dialog: { kind: 'function' },
        api: null,
        sheets: [sheet],
        onClose: () => {},
        onUpdateSheets: () => {},
      })
    );
    expect(dlgHtml).toContain('SUM');
    expect(dlgHtml).toContain('VLOOKUP');
  });
});
