import JSZip from 'jszip';
import { XMLParser } from 'fast-xml-parser';
import type { FortuneSheetData } from './adapters';
import { extractChartSeries, parseChartRangeRef, type SheetChartKind, type SheetChartModel } from './charts';
import { extractPivotFields, type PivotConfig } from './pivot';

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  removeNSPrefix: true,
});

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function toColLetters(idx: number): string {
  let n = idx + 1;
  let out = '';
  while (n > 0) {
    const r = (n - 1) % 26;
    out = String.fromCharCode(65 + r) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

function absoluteRangeFormula(sheetName: string, rangeRef: string, colOffset: number, rowStartOffset: number): string {
  const b = parseChartRangeRef(rangeRef);
  if (!b) return `'${sheetName}'!$A$1:$A$1`;
  const c = Math.min(b.c1, b.c0 + colOffset);
  const rStart = Math.min(b.r1, b.r0 + rowStartOffset);
  const col = toColLetters(c);
  return `'${sheetName.replace(/'/g, "''")}'!$${col}$${rStart + 1}:$${col}$${b.r1 + 1}`;
}

function buildChartXml(sheet: FortuneSheetData, chart: SheetChartModel): string {
  const data = extractChartSeries(sheet, chart.rangeRef);
  const sheetName = sheet.name || 'Sheet1';
  const catFormula = absoluteRangeFormula(sheetName, chart.rangeRef, 0, data.categories.length > 0 ? 1 : 0);

  const serXml = data.series
    .map((s, idx) => {
      const valFormula = absoluteRangeFormula(sheetName, chart.rangeRef, idx + 1, 1);
      const ptsCat = data.categories
        .map((cat, i) => `<c:pt idx="${i}"><c:v>${escapeXml(cat)}</c:v></c:pt>`)
        .join('');
      const ptsVal = s.values
        .map((v, i) => `<c:pt idx="${i}"><c:v>${v}</c:v></c:pt>`)
        .join('');
      if (chart.kind === 'scatter') {
        return `<c:ser><c:idx val="${idx}"/><c:order val="${idx}"/><c:tx><c:v>${escapeXml(s.name)}</c:v></c:tx><c:xVal><c:numRef><c:f>${escapeXml(catFormula)}</c:f></c:numRef></c:xVal><c:yVal><c:numRef><c:f>${escapeXml(valFormula)}</c:f><c:numCache><c:ptCount val="${s.values.length}"/>${ptsVal}</c:numCache></c:numRef></c:yVal></c:ser>`;
      }
      return `<c:ser><c:idx val="${idx}"/><c:order val="${idx}"/><c:tx><c:v>${escapeXml(s.name)}</c:v></c:tx><c:cat><c:strRef><c:f>${escapeXml(catFormula)}</c:f><c:strCache><c:ptCount val="${data.categories.length}"/>${ptsCat}</c:strCache></c:strRef></c:cat><c:val><c:numRef><c:f>${escapeXml(valFormula)}</c:f><c:numCache><c:ptCount val="${s.values.length}"/>${ptsVal}</c:numCache></c:numRef></c:val></c:ser>`;
    })
    .join('');

  let plotInner = '';
  if (chart.kind === 'bar' || chart.kind === 'column') {
    const dir = chart.kind === 'bar' ? 'bar' : 'col';
    plotInner = `<c:barChart><c:barDir val="${dir}"/><c:grouping val="clustered"/>${serXml}<c:axId val="1"/><c:axId val="2"/></c:barChart><c:catAx><c:axId val="1"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:axPos val="b"/><c:crossAx val="2"/></c:catAx><c:valAx><c:axId val="2"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:axPos val="l"/><c:crossAx val="1"/></c:valAx>`;
  } else if (chart.kind === 'line') {
    plotInner = `<c:lineChart><c:grouping val="standard"/>${serXml}<c:axId val="1"/><c:axId val="2"/></c:lineChart><c:catAx><c:axId val="1"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:axPos val="b"/><c:crossAx val="2"/></c:catAx><c:valAx><c:axId val="2"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:axPos val="l"/><c:crossAx val="1"/></c:valAx>`;
  } else if (chart.kind === 'pie') {
    plotInner = `<c:pieChart><c:varyColors val="1"/>${serXml}</c:pieChart>`;
  } else {
    plotInner = `<c:scatterChart><c:scatterStyle val="lineMarker"/>${serXml}<c:axId val="1"/><c:axId val="2"/></c:scatterChart><c:valAx><c:axId val="1"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:axPos val="b"/><c:crossAx val="2"/></c:valAx><c:valAx><c:axId val="2"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:axPos val="l"/><c:crossAx val="1"/></c:valAx>`;
  }

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <c:chart>
    <c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>${escapeXml(chart.title || 'Chart')}</a:t></a:r></a:p></c:rich></c:tx></c:title>
    <c:plotArea><c:layout/>${plotInner}</c:plotArea>
    <c:legend><c:legendPos val="b"/></c:legend>
  </c:chart>
</c:chartSpace>`;
}

function buildPivotXml(sheet: FortuneSheetData, config: PivotConfig, cacheId: number): {
  pivotXml: string;
  cacheDefXml: string;
  pivotRelsXml: string;
} {
  const fields = extractPivotFields(sheet, config.sourceRange);
  const fieldTags = fields.map((f) => `<pivotField name="${escapeXml(f)}" showAll="0"/>`).join('');
  const cacheFields = fields.map((f) => `<cacheField name="${escapeXml(f)}" numFmtId="0"/>`).join('');
  const b = parseChartRangeRef(config.sourceRange);
  const refA1 = b ? `${toColLetters(b.c0)}${b.r0 + 1}:${toColLetters(b.c1)}${b.r1 + 1}` : 'A1:C10';
  const rowIdx = Math.max(0, fields.indexOf(config.rowField));
  const colIdx = config.colField ? fields.indexOf(config.colField) : -1;
  const valIdx = Math.max(0, fields.indexOf(config.valueField));
  const subtotal = config.agg === 'avg' ? 'average' : config.agg;

  const pivotXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<pivotTableDefinition xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" name="${escapeXml(config.name)}" cacheId="${cacheId}" dataCaption="Values">
  <location ref="A1:D10" firstHeaderRow="1" firstDataRow="1" firstDataCol="1"/>
  <pivotFields count="${fields.length}">${fieldTags}</pivotFields>
  <rowFields count="1"><field x="${rowIdx}"/></rowFields>
  ${colIdx >= 0 ? `<colFields count="1"><field x="${colIdx}"/></colFields>` : ''}
  <dataFields count="1"><dataField name="${escapeXml(config.valueField)}" fld="${valIdx}" subtotal="${subtotal}"/></dataFields>
</pivotTableDefinition>`;

  const cacheDefXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<pivotCacheDefinition xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <cacheSource type="worksheet"><worksheetSource ref="${refA1}" sheet="${escapeXml(config.sourceSheet)}"/></cacheSource>
  <cacheFields count="${fields.length}">${cacheFields}</cacheFields>
</pivotCacheDefinition>`;

  const pivotRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/pivotCacheDefinition" Target="../pivotCache/pivotCacheDefinition${cacheId}.xml"/>
</Relationships>`;

  return { pivotXml, cacheDefXml, pivotRelsXml };
}

/**
 * Post-processes an ExcelJS XLSX Blob to embed native OOXML Charts and PivotTables via JSZip.
 */
export async function injectChartsAndPivotsToXlsx(xlsxBlob: Blob, sheets: FortuneSheetData[]): Promise<Blob> {
  const hasExtras = sheets.some((s) => (s.charts && s.charts.length > 0) || s.pivotConfig);
  if (!hasExtras) return xlsxBlob;

  const zip = await JSZip.loadAsync(await xlsxBlob.arrayBuffer());
  const ctFile = zip.file('[Content_Types].xml');
  let contentTypes = ctFile ? await ctFile.async('text') : '';
  const extraOverrides: string[] = [];

  let chartSeq = 1;
  let drawingSeq = 1;
  let pivotSeq = 1;

  for (let sIdx = 0; sIdx < sheets.length; sIdx++) {
    const sheet = sheets[sIdx];
    const sheetNum = sIdx + 1;
    const sheetPath = `xl/worksheets/sheet${sheetNum}.xml`;
    const sheetRelsPath = `xl/worksheets/_rels/sheet${sheetNum}.xml.rels`;
    const sheetXmlFile = zip.file(sheetPath);
    if (!sheetXmlFile) continue;

    let sheetXml = await sheetXmlFile.async('text');
    let sheetRelsXml =
      (await zip.file(sheetRelsPath)?.async('text')) ||
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>`;

    if (sheet.charts && sheet.charts.length > 0) {
      const drawingNum = drawingSeq++;
      const anchors: string[] = [];
      const drawingRels: string[] = [];

      sheet.charts.forEach((chart, idx) => {
        const cNum = chartSeq++;
        const rId = `rId${idx + 1}`;
        zip.file(`xl/charts/chart${cNum}.xml`, buildChartXml(sheet, chart));
        extraOverrides.push(`<Override PartName="/xl/charts/chart${cNum}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/>`);
        drawingRels.push(`<Relationship Id="${rId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="../charts/chart${cNum}.xml"/>`);

        const colFrom = Math.max(0, Math.round(chart.x / 72));
        const rowFrom = Math.max(0, Math.round(chart.y / 20));
        anchors.push(`<xdr:twoCellAnchor><xdr:from><xdr:col>${colFrom}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${rowFrom}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:to><xdr:col>${colFrom + 6}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${rowFrom + 13}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to><xdr:graphicFrame><xdr:nvGraphicFramePr><xdr:cNvPr id="${cNum}" name="${escapeXml(chart.title || `Chart ${cNum}`)}"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:id="${rId}"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor>`);
      });

      const drawingXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">${anchors.join('')}</xdr:wsDr>`;
      zip.file(`xl/drawings/drawing${drawingNum}.xml`, drawingXml);
      zip.file(
        `xl/drawings/_rels/drawing${drawingNum}.xml.rels`,
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${drawingRels.join('')}</Relationships>`
      );
      extraOverrides.push(`<Override PartName="/xl/drawings/drawing${drawingNum}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>`);

      const drawRid = `rIdDraw${drawingNum}`;
      sheetRelsXml = sheetRelsXml.replace(
        '</Relationships>',
        `<Relationship Id="${drawRid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing${drawingNum}.xml"/></Relationships>`
      );
      if (!sheetXml.includes('<drawing ')) {
        sheetXml = sheetXml.replace('</worksheet>', `<drawing r:id="${drawRid}"/></worksheet>`);
      }
    }

    if (sheet.pivotConfig) {
      const pNum = pivotSeq++;
      const srcSheet = sheets.find((s) => s.name === sheet.pivotConfig!.sourceSheet) || sheets[0];
      const { pivotXml, cacheDefXml, pivotRelsXml } = buildPivotXml(srcSheet, sheet.pivotConfig, pNum);
      zip.file(`xl/pivotTables/pivotTable${pNum}.xml`, pivotXml);
      zip.file(`xl/pivotTables/_rels/pivotTable${pNum}.xml.rels`, pivotRelsXml);
      zip.file(`xl/pivotCache/pivotCacheDefinition${pNum}.xml`, cacheDefXml);
      extraOverrides.push(
        `<Override PartName="/xl/pivotTables/pivotTable${pNum}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.pivotTable+xml"/>`,
        `<Override PartName="/xl/pivotCache/pivotCacheDefinition${pNum}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.pivotCacheDefinition+xml"/>`
      );
      const pRid = `rIdPivot${pNum}`;
      sheetRelsXml = sheetRelsXml.replace(
        '</Relationships>',
        `<Relationship Id="${pRid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/pivotTable" Target="../pivotTables/pivotTable${pNum}.xml"/></Relationships>`
      );
    }

    zip.file(sheetPath, sheetXml);
    zip.file(sheetRelsPath, sheetRelsXml);
  }

  if (contentTypes && extraOverrides.length > 0) {
    contentTypes = contentTypes.replace('</Types>', `${extraOverrides.join('')}</Types>`);
    zip.file('[Content_Types].xml', contentTypes);
  }

  return await zip.generateAsync({
    type: 'blob',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
}

function extractFormulaFromNode(node: any): string | undefined {
  if (!node || typeof node !== 'object') return undefined;
  const f = node.f ?? node.numRef?.f ?? node.strRef?.f ?? node.numLit?.f;
  if (typeof f === 'string') return f;
  if (typeof f?.['#text'] === 'string') return f['#text'];
  return undefined;
}

function parseRangeFromFormula(formula?: string): string | null {
  if (!formula) return null;
  const afterBang = formula.split('!').pop()?.replace(/\$/g, '') || '';
  return /^[A-Z]+\d+:[A-Z]+\d+$/i.test(afterBang) ? afterBang : null;
}

function parseSheetNameFromFormula(formula?: string): string | null {
  if (!formula || !formula.includes('!')) return null;
  return formula.split('!')[0].replace(/^'|'$/g, '').replace(/''/g, "'");
}

function parseSingleChartXml(xml: string, fallbackIdx: number): { sheetName: string | null; model: SheetChartModel } | null {
  try {
    const parsed = xmlParser.parse(xml);
    const space = parsed?.chartSpace;
    const chart = space?.chart;
    if (!chart?.plotArea) return null;
    const pa = chart.plotArea;
    let kind: SheetChartKind = 'column';
    let chartNode: any = pa.barChart;
    if (pa.barChart) {
      kind = pa.barChart.barDir?.['@_val'] === 'bar' ? 'bar' : 'column';
      chartNode = pa.barChart;
    } else if (pa.lineChart) {
      kind = 'line';
      chartNode = pa.lineChart;
    } else if (pa.pieChart) {
      kind = 'pie';
      chartNode = pa.pieChart;
    } else if (pa.scatterChart) {
      kind = 'scatter';
      chartNode = pa.scatterChart;
    } else {
      return null;
    }

    const serRaw = chartNode.ser;
    const serList = Array.isArray(serRaw) ? serRaw : serRaw ? [serRaw] : [];
    if (serList.length === 0) return null;

    const firstSer = serList[0];
    const catF = extractFormulaFromNode(firstSer.cat || firstSer.xVal);
    const lastSer = serList[serList.length - 1];
    const valF = extractFormulaFromNode(lastSer.val || lastSer.yVal);

    const catRange = parseRangeFromFormula(catF);
    const valRange = parseRangeFromFormula(valF);
    const sheetName = parseSheetNameFromFormula(valF || catF);

    let rangeRef = 'A1:B5';
    if (catRange && valRange) {
      const b1 = parseChartRangeRef(catRange);
      const b2 = parseChartRangeRef(valRange);
      if (b1 && b2) {
        const startRow = Math.max(0, Math.min(b1.r0, b2.r0) - 1);
        const endRow = Math.max(b1.r1, b2.r1);
        const startCol = Math.min(b1.c0, b2.c0);
        const endCol = Math.max(b1.c1, b2.c1);
        rangeRef = `${toColLetters(startCol)}${startRow + 1}:${toColLetters(endCol)}${endRow + 1}`;
      }
    } else if (valRange) {
      rangeRef = valRange;
    }

    let title = `Chart ${fallbackIdx}`;
    const tNode = chart.title?.tx?.rich?.p?.r?.t ?? chart.title?.tx?.strRef?.strCache?.pt?.v;
    if (typeof tNode === 'string' && tNode.trim()) title = tNode.trim();
    else if (typeof tNode?.['#text'] === 'string') title = tNode['#text'].trim();

    return {
      sheetName,
      model: {
        id: `chart_imp_${fallbackIdx}_${Date.now()}`,
        kind,
        title,
        rangeRef,
        x: 340,
        y: 30 + (fallbackIdx - 1) * 270,
        width: 420,
        height: 250,
      },
    };
  } catch {
    return null;
  }
}

export async function extractChartsAndPivotsFromXlsx(
  zip: JSZip,
  sheets: FortuneSheetData[]
): Promise<{ parsedCharts: number; unparsedCharts: number; parsedPivots: number }> {
  let parsedCharts = 0;
  let unparsedCharts = 0;
  let parsedPivots = 0;

  const chartFiles = Object.keys(zip.files).filter((p) => /^xl\/charts\/chart\d+\.xml$/i.test(p));
  for (let i = 0; i < chartFiles.length; i++) {
    const file = zip.file(chartFiles[i]);
    if (!file) continue;
    const xml = await file.async('text');
    const res = parseSingleChartXml(xml, i + 1);
    if (!res) {
      unparsedCharts++;
      continue;
    }
    parsedCharts++;
    const targetSheet = (res.sheetName && sheets.find((s) => s.name === res.sheetName)) || sheets[0];
    if (targetSheet) {
      targetSheet.charts = [...(targetSheet.charts || []), res.model];
    }
  }

  const pivotFiles = Object.keys(zip.files).filter((p) => /^xl\/pivotTables\/pivotTable\d+\.xml$/i.test(p));
  for (let i = 0; i < pivotFiles.length; i++) {
    const pFile = zip.file(pivotFiles[i]);
    if (!pFile) continue;
    try {
      const pXml = await pFile.async('text');
      const parsed = xmlParser.parse(pXml);
      const def = parsed?.pivotTableDefinition;
      if (!def) continue;
      const cacheId = def['@_cacheId'];
      const cFile = zip.file(`xl/pivotCache/pivotCacheDefinition${cacheId}.xml`);
      let sourceSheet = sheets[0]?.name || 'Sheet1';
      let sourceRange = 'A1:C10';
      if (cFile) {
        const cParsed = xmlParser.parse(await cFile.async('text'));
        const wsSrc = cParsed?.pivotCacheDefinition?.cacheSource?.worksheetSource;
        if (wsSrc) {
          sourceSheet = wsSrc['@_sheet'] || sourceSheet;
          sourceRange = wsSrc['@_ref'] || sourceRange;
        }
      }
      const pFieldsRaw = def.pivotFields?.pivotField || [];
      let pFields = (Array.isArray(pFieldsRaw) ? pFieldsRaw : [pFieldsRaw]).map((f: any) => f['@_name'] || '');
      // Excel stores field names in the cache definition, not on pivotField.
      if (cFile && pFields.some((name: string) => !name)) {
        const cParsed = xmlParser.parse(await cFile.async('text'));
        const rawCache = cParsed?.pivotCacheDefinition?.cacheFields?.cacheField || [];
        const cacheNames = (Array.isArray(rawCache) ? rawCache : [rawCache]).map((f: any) => String(f?.['@_name'] ?? ''));
        pFields = pFields.map((name: string, idx: number) => name || cacheNames[idx] || '');
      }
      const rowFldIdx = Number(def.rowFields?.field?.['@_x'] ?? def.rowFields?.field?.[0]?.['@_x'] ?? 0);
      const colFldNode = def.colFields?.field;
      const colFldIdx = colFldNode !== undefined ? Number(Array.isArray(colFldNode) ? colFldNode[0]?.['@_x'] : colFldNode['@_x']) : -1;
      const dfNode = Array.isArray(def.dataFields?.dataField) ? def.dataFields.dataField[0] : def.dataFields?.dataField;
      const valFldIdx = Number(dfNode?.['@_fld'] ?? 0);
      const sub = String(dfNode?.['@_subtotal'] || 'sum');
      const agg = sub === 'average' ? 'avg' : (['sum', 'count', 'avg', 'min', 'max'].includes(sub) ? sub : 'sum') as any;

      const config: PivotConfig = {
        id: `pivot_imp_${i + 1}`,
        name: String(def['@_name'] || `Pivot${i + 1}`),
        sourceSheet,
        sourceRange,
        rowField: pFields[rowFldIdx] || pFields[0] || 'Field 1',
        colField: colFldIdx >= 0 ? pFields[colFldIdx] : undefined,
        valueField: pFields[valFldIdx] || pFields[pFields.length - 1] || 'Value',
        agg,
      };
      const targetSheet = sheets.find((s) => s.name === config.name) || sheets[sheets.length - 1];
      if (targetSheet) {
        targetSheet.pivotConfig = config;
        parsedPivots++;
      }
    } catch {
      // keep going
    }
  }

  return { parsedCharts, unparsedCharts, parsedPivots };
}

