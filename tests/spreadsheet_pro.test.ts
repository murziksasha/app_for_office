import { describe, expect, it } from 'vitest';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { exportXlsx, importXlsx, type FortuneSheetData } from '../src/spreadsheet/adapters';
import { resolveValidationList } from '../src/spreadsheet/dataValidation';
import { evaluateSheets } from '../src/spreadsheet/formula/eval';
import { dateToSerial } from '../src/spreadsheet/numberFormat';
import { duplicateActiveSheet } from '../src/spreadsheet/sheetCommands';
import { editorPayload, tabFromDraft } from '../src/files/tabs';
import { createMonthSheetData } from '../src/templates';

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
    const rules = (written as ExcelJS.Worksheet & { conditionalFormattings: ExcelJS.ConditionalFormattingOptions[] }).conditionalFormattings;
    expect(rules.length).toBeGreaterThan(0);
    const font = rules[0].rules[0].style?.font?.color;
    expect(font && 'argb' in font && font.argb ? font.argb.toLowerCase() : '').toBe('ffff0000');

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

  it('sums a sheet span in tab order, skips blanks, and recalculates after a day changes', () => {
    const sheet = (name: string, amount: number | string | null, between = false): FortuneSheetData => ({
      name,
      id: name,
      status: name === 'Свод' ? 1 : 0,
      order: 0,
      row: 2,
      column: 2,
      data: [[
        typeof amount === 'number' ? { v: amount, m: String(amount) } : amount ? { v: amount, m: String(amount) } : null,
        between ? { v: 1, m: '1' } : null,
      ]],
    });
    const sheets = [
      sheet('1', 5),
      sheet('10', 100),
      sheet('2', null),
      sheet('Свод', 0),
    ];
    sheets[3].data[0][0] = { v: 0, m: '0', f: "=SUM('1:2'!A1)" };
    sheets[3].data[0][1] = { v: 0, m: '0', f: "=SUMIF('1:2'!A1,\">0\")" };
    evaluateSheets(sheets);
    expect(sheets[3].data[0][0]?.v).toBe(105);
    expect(sheets[3].data[0][1]?.v).toBe(105);

    sheets[1].data[0][0] = { v: 3, m: '3' };
    evaluateSheets(sheets, { roots: [{ sheet: '10', r: 0, c: 0 }] });
    expect(sheets[3].data[0][0]?.v).toBe(8);
  });

  it('returns #REF! when a sheet span names a missing tab and keeps a mixed formula cached', async () => {
    const workbook = new ExcelJS.Workbook();
    workbook.addWorksheet('1');
    const total = workbook.addWorksheet('Свод');
    total.getCell('A1').value = { formula: "SUM('1:9'!A1)", result: 4 };
    total.getCell('B1').value = { formula: "SUM('1:9'!A1)+FOO('1:9'!B1)", result: 11 };
    total.getCell('C1').value = { formula: "'1:9'!A1", result: 6 };

    const imported = await importXlsx(await workbook.xlsx.writeBuffer(), 'span-miss.xlsx');
    const sheet = imported.sheets.find((item) => item.name === 'Свод')!;
    expect(sheet.data[0][0]?.v).toBe('#REF!');
    expect(sheet.data[0][1]?.v).toBe(11);
    expect(sheet.data[0][1]?.f).toBe("=SUM('1:9'!A1)+FOO('1:9'!B1)");
    expect(sheet.data[0][2]?.v).toBe(6);
    expect(imported.report.skippedFeatures).toContain('Three-dimensional references');
  });

  it('calculates lazy errors, criteria, rounding, lookup, and dates', () => {
    const sheets = [{
      name: 'S',
      id: 's',
      status: 1,
      order: 0,
      row: 4,
      column: 6,
      data: [
        [
          { v: 'Alpha', m: 'Alpha' },
          { v: 10, m: '10' },
          { v: '', m: '' },
          { v: 4, m: '4' },
          { v: 'beta', m: 'beta' },
          { f: '=IFERROR(1/0,7)', v: 0, m: '0' },
        ],
        [
          { f: '=IFERROR(3,1/0)', v: 0, m: '0' },
          { f: '=IFNA(1/0,4)', v: 0, m: '0' },
          { f: '=IFNA(F4,4)', v: 0, m: '0' },
          { f: '=SUMIFS(B1:B1,A1:A1,"Alpha")', v: 0, m: '0' },
          { f: '=COUNTIF(A1:A2,"Alpha")', v: 0, m: '0' },
          { f: '=COUNTIFS(A1:A1,"Alpha",B1:B1,">0")', v: 0, m: '0' },
        ],
        [
          { f: '=ROUND(-1.5,0)', v: 0, m: '0' },
          { f: '=ROUNDUP(1.1,0)', v: 0, m: '0' },
          { f: '=VLOOKUP("ALPHA",A1:B1,2,FALSE)', v: 0, m: '0' },
          { f: '=MATCH("BETA",E1:E1,0)', v: 0, m: '0' },
          { f: '=INDEX(A1:B1,1,2)', v: 0, m: '0' },
          { f: '=TEXT(DATE(2024,1,1),"dd.mm.yyyy")', v: 0, m: '0' },
        ],
        [
          { f: '=DAY(DATE(2024,1,1))', v: 0, m: '0' },
          { f: '=MONTH(DATE(2024,1,1))', v: 0, m: '0' },
          { f: '=YEAR(DATE(2024,1,1))', v: 0, m: '0' },
          { f: '=WEEKDAY(DATE(2024,1,1),2)', v: 0, m: '0' },
          { v: 'note', m: 'note' },
          { v: '#N/A', m: '#N/A' },
        ],
      ],
    }] as FortuneSheetData[];
    evaluateSheets(sheets);
    const rows = sheets[0].data;
    expect(rows[0][5]?.v).toBe(7);
    expect(rows[1][0]?.v).toBe(3);
    expect(rows[1][1]?.v).toBe('#DIV/0!');
    expect(rows[1][2]?.v).toBe(4);
    expect(rows[1][3]?.v).toBe(10);
    expect(rows[1][4]?.v).toBe(1);
    expect(rows[1][5]?.v).toBe(1);
    expect(rows[2][0]?.v).toBe(-2);
    expect(rows[2][1]?.v).toBe(2);
    expect(rows[2][2]?.v).toBe(10);
    expect(rows[2][3]?.v).toBe(1);
    expect(rows[2][4]?.v).toBe(10);
    expect(rows[2][5]?.v).toBe('01.01.2024');
    expect(rows[3][0]?.v).toBe(1);
    expect(rows[3][1]?.v).toBe(1);
    expect(rows[3][2]?.v).toBe(2024);
    expect(rows[3][3]?.v).toBe(1);
  });

  it('keeps a workbook range name and a constant through save', async () => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Data');
    sheet.getCell('A1').value = 6;
    sheet.getCell('A2').value = { formula: 'Amount*Rate', result: 0 };
    workbook.definedNames.add('Data!$A$1', 'Amount');
    const raw = await workbook.xlsx.writeBuffer();
    const zip = await JSZip.loadAsync(raw);
    const xml = await zip.file('xl/workbook.xml')!.async('string');
    zip.file('xl/workbook.xml', xml.replace('</workbook>', '<definedNames><definedName name="Rate">2</definedName></definedNames></workbook>'));
    const imported = await importXlsx(await zip.generateAsync({ type: 'arraybuffer' }), 'names.xlsx');
    expect(imported.names?.map((item) => item.name).sort()).toEqual(['Amount', 'Rate']);
    expect(imported.sheets[0].data[1][0]?.v).toBe(12);

    const saved = await exportXlsx(imported.sheets, imported.names);
    const again = await importXlsx(await saved.arrayBuffer(), 'names-again.xlsx');
    expect(again.sheets[0].data[1][0]?.v).toBe(12);
    expect(again.names?.find((item) => item.name === 'Rate')?.value).toBe(2);

    const payload = editorPayload({
      kind: 'spreadsheet',
      spreadsheetData: again.sheets,
      spreadsheetNames: again.names,
    });
    expect(Array.isArray(payload)).toBe(false);
    const restored = tabFromDraft({
      id: 'd1',
      name: 'names.xlsx',
      kind: 'spreadsheet',
      format: 'xlsx',
      content: [{ name: 'Only' }],
      updatedAt: 1,
    });
    expect(restored.spreadsheetNames).toBeUndefined();
    expect(restored.spreadsheetData).toEqual([{ name: 'Only' }]);

    const named = tabFromDraft({
      id: 'd2',
      name: 'names.xlsx',
      kind: 'spreadsheet',
      format: 'xlsx',
      content: {
        sheets: [{ name: 'Data' }],
        names: [{ name: 'Rate', kind: 'const', value: 2 }],
      },
      updatedAt: 1,
    });
    expect(named.spreadsheetData).toEqual([{ name: 'Data' }]);
    expect(named.spreadsheetNames).toEqual([{ name: 'Rate', kind: 'const', value: 2 }]);
  });

  it('builds a month book and duplicates a sheet without rewriting formulas', () => {
    const month = createMonthSheetData() as FortuneSheetData[];
    expect(month.map((sheet) => sheet.name)).toEqual([
      'Справочники',
      ...Array.from({ length: 31 }, (_, index) => String(index + 1)),
      'Свод',
      'Дашборд',
    ]);
    const summary = month.find((sheet) => sheet.name === 'Свод')!;
    expect(summary.data[0][1]?.f).toBe("=SUM('1:31'!B2)");
    expect(summary.data[0][1]?.v).toBe(0);
    const day = month.find((sheet) => sheet.name === '1')!;
    expect(day.dataValidations?.[0]?.source).toEqual({ kind: 'range', ref: 'Справочники!$A$2:$A$3' });
    expect(day.conditionalFormats?.[0]?.kind).toBe('equal');

    day.data[1][1] = { v: 4, m: '4', f: "='Справочники'!A1" };
    day.config = { columnlen: { 0: 80 } };
    const copy = duplicateActiveSheet(month.map((sheet) => ({ ...sheet, status: sheet.name === '1' ? 1 : 0 })));
    const duplicated = copy?.find((sheet) => sheet.name === '1 (2)');
    expect(duplicated?.data[1][1]?.f).toBe("='Справочники'!A1");
    expect(duplicated?.dataValidations).toEqual(day.dataValidations);
    expect(duplicated?.conditionalFormats).toEqual(day.conditionalFormats);
    expect(duplicated?.config?.columnlen).toEqual({ 0: 80 });
    expect(copy?.filter((sheet) => sheet.status === 1)).toHaveLength(1);
  });

  it('sums an unquoted rectangle, ignores text, returns a span error, and keeps a mixed span cached', () => {
    const cell = (value: number | string | null) => (
      value == null ? null : { v: value, m: String(value) }
    );
    const sheet = (name: string, rows: (number | string | null)[][]): FortuneSheetData => ({
      name,
      id: name,
      status: name === 'Total' ? 1 : 0,
      order: 0,
      row: 2,
      column: 4,
      data: rows.map((row) => row.map(cell)),
    });
    const sheets = [
      sheet('Day1', [[1, 2], [3, null]]),
      sheet('Mid', [['note', 7], [null, null]]),
      sheet('Day2', [[null, null], ['#DIV/0!', null]]),
      sheet('Total', [[0, 0, 0, 0]]),
    ];
    sheets[3].data = [[
      { v: 0, m: '0', f: '=SUM(Day1:Day2!A1:B1)' },
      { v: 0, m: '0', f: '=COUNT(Day1:Day2!A1)' },
      { v: 0, m: '0', f: '=SUM(Day1:Day2!A2)' },
      { v: 9, m: '9', f: '=SUM(Day1:Day2!A1+1)' },
    ]];
    const result = evaluateSheets(sheets);
    expect(sheets[3].data[0][0]?.v).toBe(10);
    expect(sheets[3].data[0][1]?.v).toBe(1);
    expect(sheets[3].data[0][2]?.v).toBe('#DIV/0!');
    expect(sheets[3].data[0][3]?.v).toBe(9);
    expect(result.threeDimensional).toBe(true);

    const kept = [{
      name: '1',
      id: '1',
      status: 1,
      order: 0,
      row: 1,
      column: 1,
      data: [[{ f: "='1:2:3'!A1", v: 4, m: '4' }]],
    }] as FortuneSheetData[];
    const odd = evaluateSheets(kept);
    expect(odd.threeDimensional).toBe(true);
    expect(kept[0].data[0][0]?.v).toBe(4);
  });

  it('marks a circular formula as #CYCLE!', () => {
    const sheets = [{
      name: 'S',
      id: 's',
      status: 1,
      order: 0,
      row: 1,
      column: 2,
      data: [[
        { f: '=B1', v: 1, m: '1' },
        { f: '=A1', v: 1, m: '1' },
      ]],
    }] as FortuneSheetData[];
    evaluateSheets(sheets);
    expect(sheets[0].data[0][0]?.v).toBe('#CYCLE!');
    expect(sheets[0].data[0][1]?.v).toBe('#CYCLE!');
  });
});
