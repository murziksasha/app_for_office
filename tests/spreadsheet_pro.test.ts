import { describe, expect, it } from 'vitest';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { exportXlsx, importXlsx, type FortuneSheetData } from '../src/spreadsheet/adapters';
import { resolveValidationList } from '../src/spreadsheet/dataValidation';
import { evaluateSheets } from '../src/spreadsheet/formula/eval';
import { dateToSerial } from '../src/spreadsheet/numberFormat';

function countFormulas(sheets: { data?: ({ f?: string } | null)[][] }[]): number {
  return sheets.reduce((total, sheet) => (
    total + (sheet.data || []).reduce((sum, row) => sum + (row || []).filter((cell) => cell?.f).length, 0)
  ), 0);
}

describe('complex spreadsheet workbooks', () => {
  it('keeps sheets, formulas, lists, rules, formats, and recalculates across sheets', async () => {
    const workbook = new ExcelJS.Workbook();
    const dashboard = workbook.addWorksheet('Дашборд');
    workbook.addWorksheet('Расчеты');
    const summary = workbook.addWorksheet('Свод');
    const payroll = workbook.addWorksheet('ЗП и обязательные');
    const lookup = workbook.addWorksheet('Справочники');
    for (let day = 1; day <= 31; day += 1) workbook.addWorksheet(String(day));
    workbook.views = [{ activeTab: 2 } as ExcelJS.WorkbookView];

    const monday = new Date(Date.UTC(2024, 0, 1));
    lookup.getCell('A1').value = monday;
    lookup.getCell('A1').numFmt = 'yyyy-mm-dd';
    lookup.getCell('B1').value = { formula: 'TEXT(A1,"ddd")', result: 'Mon' };
    lookup.getCell('C6').value = 'Alpha';
    lookup.getCell('C7').value = 'Beta';
    lookup.getCell('C8').value = 'Gamma';
    lookup.getCell('D6').value = 5;
    lookup.getCell('D7').value = 9;
    lookup.getCell('E1').value = { formula: 'SUMIF(C6:C8,"Alpha",D6:D8)', result: 5 };
    lookup.getCell('F1').value = { formula: 'AND(1=1,2>1)', result: true };
    lookup.getCell('G1').value = { formula: 'OR(1=2,2>1)', result: true };
    lookup.getCell('H1').value = { formula: 'MAX(1,4,2)', result: 4 };
    lookup.getCell('B6').value = null;
    lookup.getCell('C1').value = 3;
    lookup.getCell('I1').value = { formula: 'IF(B6="","",B6-C1)', result: '' };
    lookup.getCell('J1').value = 22.7099999999991;
    lookup.getCell('J1').numFmt = '#,##0.00';
    lookup.getCell('K1').value = 0.227;
    lookup.getCell('K1').numFmt = '0.0%';
    lookup.mergeCells('A2:B2');

    const firstDay = workbook.getWorksheet('1')!;
    firstDay.getCell('A4').value = 10;
    firstDay.getCell('A10').value = -4;
    const secondDay = workbook.getWorksheet('2')!;
    secondDay.getCell('A2').value = { formula: "'1'!A4", result: 10 };
    summary.getCell('B5').value = { formula: "'1'!A4+'2'!A2", result: 20 };

    dashboard.getCell('F10').value = -5;
    dashboard.addConditionalFormatting({
      ref: 'F10:F16',
      rules: [{
        type: 'cellIs',
        operator: 'lessThan',
        formulae: ['0'],
        priority: 1,
        style: { font: { color: { argb: 'FFFF0000' } } },
      }],
    });
    payroll.getCell('E6').value = 'Выплачено';
    payroll.addConditionalFormatting({
      ref: 'E6:E8',
      rules: [{
        type: 'cellIs',
        operator: 'equal',
        formulae: ['"Выплачено"'],
        priority: 1,
        style: {
          fill: { type: 'pattern', pattern: 'solid', bgColor: { argb: 'FFC6EFCE' } },
        },
      }],
    });

    const lists = firstDay as ExcelJS.Worksheet & {
      dataValidations: { add: (address: string, rule: ExcelJS.DataValidation) => void };
    };
    lists.dataValidations.add('U7:U10', {
      type: 'list',
      allowBlank: true,
      formulae: ['Справочники!$C$6:$C$8'],
    });
    lists.dataValidations.add('W7:W10', {
      type: 'list',
      allowBlank: true,
      formulae: ['"Сверено,Ожидает"'],
      errorStyle: 'stop',
    });
    firstDay.pageSetup = {
      orientation: 'landscape',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 1,
    };

    const raw = await workbook.xlsx.writeBuffer();
    const first = await importXlsx(raw, 'pro.xlsx');

    expect(first.sheets).toHaveLength(36);
    expect(first.sheets.map((sheet) => sheet.name)).toContain('Дашборд');
    expect(first.sheets.map((sheet) => sheet.name)).toContain('ЗП и обязательные');
    expect(first.sheets.find((sheet) => sheet.name === 'Свод')?.status).toBe(1);
    expect(countFormulas(first.sheets)).toBeGreaterThan(0);

    const ref = first.sheets.find((sheet) => sheet.name === 'Справочники')!;
    expect(ref.data[0][0]?.v).toBe(dateToSerial(monday));
    expect(ref.data[0][0]?.m).toBe('2024-01-01');
    expect(ref.data[0][1]?.v).toBe('Mon');
    expect(ref.data[0][4]?.v).toBe(5);
    expect(ref.data[0][5]?.v).toBe(true);
    expect(ref.data[0][6]?.v).toBe(true);
    expect(ref.data[0][7]?.v).toBe(4);
    expect(ref.data[0][8]?.v).toBe('');
    expect(ref.data[0][9]?.m).toBe('22.71');
    expect(ref.data[0][10]?.m).toBe('22.7%');

    const day = first.sheets.find((sheet) => sheet.name === '1')!;
    const next = first.sheets.find((sheet) => sheet.name === '2')!;
    expect(next.data[1][0]?.f).toBe("='1'!A4");
    expect(next.data[1][0]?.v).toBe(10);
    expect(day.config?.merge).toBeUndefined();
    expect(ref.config?.merge?.['1_0']).toMatchObject({ r: 1, c: 0, rs: 1, cs: 2 });

    const listRule = day.dataValidations?.find((rule) => rule.source?.kind === 'range');
    const literal = day.dataValidations?.find((rule) => rule.list.includes('Сверено'));
    expect(listRule?.source).toEqual({ kind: 'range', ref: 'Справочники!$C$6:$C$8' });
    expect(listRule?.range.row).toEqual([6, 9]);
    expect(literal?.list).toEqual(['Сверено', 'Ожидает']);
    expect(literal?.errorStyle).toBe('stop');
    expect(resolveValidationList(listRule!, first.sheets)).toEqual(['Alpha', 'Beta', 'Gamma']);

    expect(dashboard && first.sheets.find((sheet) => sheet.name === 'Дашборд')?.data[9][5]?.fc?.toLowerCase()).toBe('#ff0000');
    expect(first.sheets.find((sheet) => sheet.name === 'ЗП и обязательные')?.data[5][4]?.bg?.toLowerCase()).toBe('#c6efce');
    expect(day.printSetup?.orientation).toBe('landscape');
    expect(day.printSetup?.fitPagesWide).toBe(1);
    expect(day.printSetup?.fitPagesTall).toBe(1);

    day.data[3][0]!.v = 12;
    day.data[3][0]!.m = '12';
    evaluateSheets(first.sheets);
    expect(next.data[1][0]?.v).toBe(12);
    expect(first.sheets.find((sheet) => sheet.name === 'Свод')?.data[4][1]?.v).toBe(24);

    const saved = await exportXlsx(first.sheets);
    const second = await importXlsx(await saved.arrayBuffer(), 'pro-again.xlsx');
    expect(second.sheets).toHaveLength(36);
    expect(countFormulas(second.sheets)).toBe(countFormulas(first.sheets));
    expect(second.sheets.find((sheet) => sheet.name === '1')?.dataValidations?.length)
      .toBe(first.sheets.find((sheet) => sheet.name === '1')?.dataValidations?.length);
    expect(second.sheets.find((sheet) => sheet.name === 'Дашборд')?.conditionalFormats?.length)
      .toBe(first.sheets.find((sheet) => sheet.name === 'Дашборд')?.conditionalFormats?.length);
    expect(second.sheets.find((sheet) => sheet.name === '2')?.data[1][0]?.f).toBe("='1'!A4");
    expect(second.sheets.find((sheet) => sheet.name === '2')?.data[1][0]?.v).toBe(12);
    expect(second.sheets.find((sheet) => sheet.name === '1')?.printSetup?.orientation).toBe('landscape');
  });

  it('sums SUMIF from another sheet and skips blank cells', async () => {
    const workbook = new ExcelJS.Workbook();
    const source = workbook.addWorksheet('1');
    const total = workbook.addWorksheet('2');
    source.getCell('U7').value = 'Alpha';
    source.getCell('V7').value = 10;
    source.getCell('V8').value = 50;
    source.getCell('U9').value = 'Alpha';
    source.getCell('V9').value = 4;
    source.getCell('V10').value = 9;
    total.getCell('A1').value = {
      formula: `SUMIF('1'!$U$7:$U$10,"Alpha",'1'!$V$7:$V$10)`,
      result: 0,
    };

    const imported = await importXlsx(await workbook.xlsx.writeBuffer(), 'sumif.xlsx');
    const sheet = imported.sheets.find((item) => item.name === '2')!;
    expect(sheet.data[0][0]?.f).toBe(`=SUMIF('1'!$U$7:$U$10,"Alpha",'1'!$V$7:$V$10)`);
    expect(sheet.data[0][0]?.v).toBe(14);
  });

  it('keeps a three-dimensional cache when another cell changes', async () => {
    const workbook = new ExcelJS.Workbook();
    workbook.addWorksheet('1');
    const sheet = workbook.addWorksheet('2');
    workbook.addWorksheet('3');
    sheet.getCell('A1').value = { formula: `'1:3'!A1`, result: 7 };
    sheet.getCell('B1').value = 1;

    const imported = await importXlsx(await workbook.xlsx.writeBuffer(), 'span.xlsx');
    const target = imported.sheets.find((item) => item.name === '2')!;
    expect(target.data[0][0]?.v).toBe(7);
    expect(target.data[0][0]?.f).toBe(`='1:3'!A1`);
    expect(imported.report.skippedFeatures).toContain('Three-dimensional references');

    target.data[0][1]!.v = 2;
    evaluateSheets(imported.sheets, { roots: [{ sheet: '2', r: 0, c: 1 }] });
    expect(target.data[0][0]?.v).toBe(7);
    expect(target.data[0][0]?.f).toBe(`='1:3'!A1`);
  });

  it('reads theme colors from the workbook scheme and does not invent a palette', async () => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Theme');
    sheet.getCell('A1').value = 1;
    sheet.getCell('A1').fill = { type: 'pattern', pattern: 'solid', fgColor: { theme: 4 } };
    sheet.getCell('B1').border = {
      left: { style: 'thin', color: { theme: 5 } },
      right: { style: 'dashed', color: { theme: 40 } },
    };
    const raw = await workbook.xlsx.writeBuffer();
    const zip = await JSZip.loadAsync(raw);
    const themeFile = zip.file('xl/theme/theme1.xml');
    const themeXml = themeFile ? await themeFile.async('string') : '';
    const custom = themeXml.replace('val="4F81BD"', 'val="AABBCC"').replace('val="C0504D"', 'val="112233"');
    zip.file('xl/theme/theme1.xml', custom);
    const themed = await importXlsx(await zip.generateAsync({ type: 'arraybuffer' }), 'theme.xlsx');
    const painted = themed.sheets[0];
    expect(painted.data[0][0]?.bg?.toLowerCase()).toBe('#aabbcc');
    const border = painted.config?.borderInfo?.find((item) => item.value?.col_index === 1);
    expect(border?.value?.l?.style).toBe(1);
    expect(border?.value?.l?.color?.toLowerCase()).toBe('#112233');
    expect(border?.value?.r?.style).toBe(4);
    expect(border?.value?.r?.color).toBeUndefined();

    const bare = await JSZip.loadAsync(raw);
    bare.remove('xl/theme/theme1.xml');
    const stripped = await importXlsx(await bare.generateAsync({ type: 'arraybuffer' }), 'no-theme.xlsx');
    const plain = stripped.sheets[0];
    expect(plain.data[0][0]?.bg).toBeUndefined();
    const plainBorder = plain.config?.borderInfo?.find((item) => item.value?.col_index === 1);
    expect(plainBorder?.value?.l?.style).toBe(1);
    expect(plainBorder?.value?.l?.color).toBeUndefined();
    expect(plainBorder?.value?.r?.color).toBeUndefined();
  });

  it('keeps an unknown number format display and the known format codes', async () => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Formats');
    const monday = new Date(Date.UTC(2024, 0, 1));
    sheet.getCell('A1').value = monday;
    sheet.getCell('A1').numFmt = 'dd.mm.yyyy';
    sheet.getCell('B1').value = 22.7099999999991;
    sheet.getCell('B1').numFmt = '#,##0.00';
    sheet.getCell('C1').value = 0.227;
    sheet.getCell('C1').numFmt = '0.0%';
    sheet.getCell('D1').value = monday;
    sheet.getCell('D1').numFmt = 'yyyy-mm-dd';
    sheet.getCell('E1').value = { formula: 'TEXT(D1,"ddd")', result: 'Mon' };
    sheet.getCell('F1').value = 1.5;
    sheet.getCell('F1').numFmt = '0.000';

    const raw = await workbook.xlsx.writeBuffer();
    const probe = new ExcelJS.Workbook();
    await probe.xlsx.load(raw);
    const imported = await importXlsx(raw, 'formats.xlsx');
    const row = imported.sheets[0].data[0];
    expect(row[0]?.ct?.fa).toBe('dd.mm.yyyy');
    expect(row[0]?.m).toBe(probe.getWorksheet('Formats')!.getCell('A1').text);
    expect(row[0]?.m).not.toBe('2024-01-01');
    expect(row[1]?.m).toBe('22.71');
    expect(row[1]?.ct?.fa).toBe('#,##0.00');
    expect(row[2]?.m).toBe('22.7%');
    expect(row[3]?.m).toBe('2024-01-01');
    expect(row[3]?.ct?.fa).toBe('yyyy-mm-dd');
    expect(row[4]?.v).toBe('Mon');
    expect(row[5]?.ct?.fa).toBe('0.000');
    expect(row[5]?.m).toBe(probe.getWorksheet('Formats')!.getCell('F1').text);

    row[5]!.f = '=1.5';
    evaluateSheets(imported.sheets, { roots: [{ sheet: 'Formats', r: 0, c: 5 }] });
    expect(row[5]?.v).toBe(1.5);
    expect(row[5]?.m).toBe('1.5');
  });

  it('round-trips paper size with landscape and fit-to-page', async () => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Page');
    sheet.getCell('A1').value = 1;
    sheet.pageSetup = {
      orientation: 'landscape',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 1,
      paperSize: 9,
    };
    const imported = await importXlsx(await workbook.xlsx.writeBuffer(), 'paper.xlsx');
    expect(imported.sheets[0].printSetup?.paperSize).toBe(9);
    expect(imported.sheets[0].printSetup?.orientation).toBe('landscape');
    expect(imported.sheets[0].printSetup?.fitPagesWide).toBe(1);
    expect(imported.sheets[0].printSetup?.fitPagesTall).toBe(1);

    const saved = await exportXlsx(imported.sheets);
    const again = new ExcelJS.Workbook();
    await again.xlsx.load(await saved.arrayBuffer());
    const page = again.getWorksheet('Page')!.pageSetup;
    expect(page.paperSize).toBe(9);
    expect(page.orientation).toBe('landscape');
    expect(page.fitToPage).toBe(true);
    const reloaded = await importXlsx(await saved.arrayBuffer(), 'paper-again.xlsx');
    expect(reloaded.sheets[0].printSetup?.paperSize).toBe(9);
    expect(reloaded.sheets[0].printSetup?.orientation).toBe('landscape');
    expect(reloaded.sheets[0].printSetup?.fitPagesWide).toBe(1);
    expect(reloaded.sheets[0].printSetup?.fitPagesTall).toBe(1);
  });

  it('writes a conditional font color on the rule and not on the cell', async () => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Дашборд');
    sheet.getCell('F10').value = -5;
    sheet.addConditionalFormatting({
      ref: 'F10:F10',
      rules: [{
        type: 'cellIs',
        operator: 'lessThan',
        formulae: ['0'],
        priority: 1,
        style: { font: { color: { argb: 'FFFF0000' } } },
      }],
    });
    const imported = await importXlsx(await workbook.xlsx.writeBuffer(), 'rule.xlsx');
    expect(imported.sheets[0].data[9][5]?.fc?.toLowerCase()).toBe('#ff0000');

    const saved = await exportXlsx(imported.sheets);
    const again = new ExcelJS.Workbook();
    await again.xlsx.load(await saved.arrayBuffer());
    const written = again.getWorksheet('Дашборд')!;
    expect(written.getCell('F10').font?.color).toBeFalsy();
    const rules = written.conditionalFormattings;
    expect(rules.length).toBeGreaterThan(0);
    const font = rules[0].rules[0].style?.font?.color;
    expect(font && 'argb' in font ? font.argb.toLowerCase() : '').toBe('ffff0000');

    const reloaded = await importXlsx(await saved.arrayBuffer(), 'rule-again.xlsx');
    expect(reloaded.sheets[0].data[9][5]?.fc?.toLowerCase()).toBe('#ff0000');
    expect(reloaded.sheets[0].conditionalFormats?.[0]?.kind).toBe('less');
  });

  it('recalculates dependents and leaves an unrelated stale formula', () => {
    const sheets = [{
      name: '1',
      id: 's1',
      status: 1,
      order: 0,
      row: 1,
      column: 3,
      data: [[
        { v: 1, m: '1' },
        { f: '=A1', v: 1, m: '1' },
        { f: '=99', v: 0, m: '0' },
      ]],
    }] as FortuneSheetData[];
    sheets[0].data[0][0]!.v = 2;
    evaluateSheets(sheets, { roots: [{ sheet: '1', r: 0, c: 0 }] });
    expect(sheets[0].data[0][1]?.v).toBe(2);
    expect(sheets[0].data[0][2]?.v).toBe(0);
    evaluateSheets(sheets);
    expect(sheets[0].data[0][2]?.v).toBe(99);
  });
});
