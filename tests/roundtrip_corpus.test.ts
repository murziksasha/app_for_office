import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import { loadFileToEditor } from '../src/files/open';
import { saveEditorContent } from '../src/files/save';
import type { EditorState } from '../src/types';

const DIR = path.resolve(import.meta.dirname, 'fixtures/roundtrip');

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

async function open(name: string): Promise<EditorState> {
  return loadFileToEditor(toArrayBuffer(fs.readFileSync(path.join(DIR, name))), name);
}

/** import -> export -> re-import, through the same save path the app uses. */
async function roundTrip(name: string): Promise<{ first: EditorState; second: EditorState; exported: Uint8Array }> {
  const first = await open(name);
  const saved = await saveEditorContent(first, { saveAs: false, format: first.format, fileName: first.fileName });
  expect(saved.success).toBe(true);
  const exported = saved.bytes!;
  const second = await loadFileToEditor(toArrayBuffer(exported), name);
  return { first, second, exported };
}

type Node = { type?: string; text?: string; attrs?: Record<string, any>; marks?: Array<{ type: string; attrs?: any }>; content?: Node[] };

function textOf(node: Node | undefined): string {
  if (!node) return '';
  if (node.type === 'text') return node.text || '';
  return (node.content || []).map(textOf).join('');
}

function blocks(state: EditorState): Node[] {
  return (state.documentContent?.content || []) as Node[];
}

function blockSummary(state: EditorState): string[] {
  return blocks(state).map((node) => {
    if (node.type === 'bulletList' || node.type === 'orderedList') {
      return node.type + '[' + (node.content || []).map(textOf).join('|') + ']';
    }
    if (node.type === 'table') {
      return 'table[' + (node.content || []).map((row) => (row.content || []).map(textOf).join(',')).join(';') + ']';
    }
    const image = (node.content || []).some((child) => child.type === 'image');
    const kind = node.type === 'heading' ? 'heading' + node.attrs?.level + (node.attrs?.styleName === 'Title' ? ':Title' : '') : node.type;
    return kind + (image ? '[image]' : '') + ':' + textOf(node);
  });
}

function markedRuns(state: EditorState, mark: string): string[] {
  const out: string[] = [];
  const walk = (node: Node) => {
    if (node.type === 'text' && node.marks?.some((m) => m.type === mark)) out.push(node.text || '');
    (node.content || []).forEach(walk);
  };
  blocks(state).forEach(walk);
  return out;
}

function chromeText(state: EditorState, which: 'header' | 'footer'): string {
  const band = state.documentContent?.attrs?.chrome?.[which];
  if (!band) return '';
  const zones = [band.line0?.left, band.line0?.center, band.line0?.right, ...(band.lines || []).flatMap((l: any) => [l.left, l.center, l.right])];
  return zones.map((z: any) => (z?.runs || []).map((r: any) => r.text || '').join('')).join('').trim();
}

describe('round-trip corpus: documents', () => {
  it('keeps headings, lists, tables, images, formatting, and headers/footers', async () => {
    const { first, second } = await roundTrip('docx-report.docx');
    expect(blockSummary(first)).toEqual([
      'heading1:Title:Quarterly Report',
      'heading1:Overview',
      'paragraph:Revenue grew by twelve percent while costs stayed flat. See underlined note.',
      'paragraph:Coloured emphasis',
      'heading2:Goals',
      'bulletList[Ship the release|Reduce defects|Improve onboarding]',
      'orderedList[Plan|Build|Verify]',
      'heading1:Results',
      'paragraph:Figure 1. Logo',
      'paragraph[image]:',
      'table[Region,Q1,Q2;North,120,135;South,98,110]',
    ]);
    expect(blockSummary(second)).toEqual(blockSummary(first));
    expect(markedRuns(second, 'bold')).toEqual(expect.arrayContaining(['twelve percent']));
    expect(markedRuns(second, 'italic')).toEqual(['flat']);
    expect(markedRuns(second, 'underline')).toEqual(['underlined note']);
    const coloured = blocks(second).flatMap((b) => b.content || []).find((n) => n.text === 'Coloured emphasis');
    expect(coloured?.marks?.find((m) => m.type === 'textStyle')?.attrs?.color?.toUpperCase()).toBe('#C00000');
    expect(chromeText(first, 'header')).toBe('Folio QA header');
    expect(chromeText(second, 'header')).toBe('Folio QA header');
    expect(chromeText(second, 'footer')).toBe('Folio QA footer');
    expect(second.documentContent?.attrs?.pageSetup?.size).toBe(first.documentContent?.attrs?.pageSetup?.size);
  });

  it('writes ordered lists as numbered lists, not plain paragraphs', async () => {
    const { exported } = await roundTrip('docx-report.docx');
    const zip = await JSZip.loadAsync(exported);
    const xml = await zip.file('word/document.xml')!.async('text');
    const plan = xml.slice(xml.indexOf('>Plan<') - 400, xml.indexOf('>Plan<'));
    expect(plan).toContain('<w:numPr>');
    const numbering = await zip.file('word/numbering.xml')!.async('text');
    expect(numbering).toContain('<w:numFmt w:val="decimal"/>');
  });

  it('keeps comments and tracked insertions and deletions', async () => {
    const { first, second } = await roundTrip('docx-review.docx');
    const comments = (state: EditorState) =>
      ((state.documentContent?.attrs?.comments || []) as any[]).map((c) => ({ author: c.author, text: c.text }));
    expect(comments(first)).toEqual([{ author: 'Reviewer One', text: 'Is Monday correct?' }]);
    expect(comments(second)).toEqual(comments(first));
    expect(markedRuns(first, 'commentMark').join('')).toContain('Monday');
    expect(markedRuns(second, 'commentMark')).toEqual(markedRuns(first, 'commentMark'));
    expect(markedRuns(second, 'trackInsertion')).toEqual([' and ends on Thursday']);
    expect(markedRuns(second, 'trackDeletion')).toEqual([' and ends on Friday']);
    const revisionAuthors = (state: EditorState, mark: string) =>
      blocks(state)
        .flatMap((b) => b.content || [])
        .filter((n) => n.marks?.some((m) => m.type === mark))
        .map((n) => n.marks!.find((m) => m.type === mark)!.attrs.author);
    expect(revisionAuthors(second, 'trackInsertion')).toEqual(['Reviewer Two']);
    expect(revisionAuthors(second, 'trackDeletion')).toEqual(['Reviewer One']);
  });
});

type Cell = { v?: unknown; f?: string; bl?: number; bg?: string; mc?: unknown; ps?: { value?: string }; ct?: { fa?: string } } | null;

function cell(state: EditorState, sheet: number, r: number, c: number): Cell {
  return (state.spreadsheetData?.[sheet]?.data?.[r]?.[c] ?? null) as Cell;
}

describe('round-trip corpus: spreadsheets', () => {
  it('opens a workbook with charts, comments, and a pivot table (Excel-style package layout)', async () => {
    const state = await open('xlsx-analysis.xlsx');
    expect(state.spreadsheetData?.map((s: any) => s.name)).toEqual(['Sales', 'Regions', 'Pivot']);
  });

  it('keeps values, formulas, styles, number formats, merges, comments, and conditional formatting', async () => {
    const { first, second } = await roundTrip('xlsx-analysis.xlsx');
    for (const state of [first, second]) {
      expect(cell(state, 0, 0, 0)?.v).toBe('Product');
      expect(cell(state, 0, 0, 0)?.bl).toBe(1);
      expect(cell(state, 0, 0, 0)?.bg?.toUpperCase()).toBe('#107C41');
      expect(cell(state, 0, 1, 1)?.v).toBe(10);
      expect(cell(state, 0, 1, 3)?.f).toBe('=B2*C2');
      expect(cell(state, 0, 1, 3)?.v).toBe(15);
      expect(cell(state, 0, 5, 1)?.f).toBe('=SUM(B2:B5)');
      expect(cell(state, 0, 5, 1)?.v).toBe(33);
      expect(cell(state, 0, 5, 3)?.f).toBe('=SUM(D2:D5)');
      expect(cell(state, 0, 2, 2)?.ct?.fa).toBe('0.00');
      expect(cell(state, 0, 7, 0)?.v).toBe('Merged title across four columns');
      expect(state.spreadsheetData?.[0]?.config?.merge?.['7_0']).toMatchObject({ rs: 1, cs: 4 });
      expect(cell(state, 0, 1, 0)?.ps?.value).toBe('Best seller this quarter');
      expect(state.spreadsheetData?.[0]?.conditionalFormats).toEqual([
        expect.objectContaining({ kind: 'greater', value: 6, colors: ['#FFC7CE'] }),
      ]);
      expect(cell(state, 1, 3, 2)?.v).toBe(120);
    }
  });

  it('keeps charts and the pivot table definition', async () => {
    const { first, second } = await roundTrip('xlsx-analysis.xlsx');
    for (const state of [first, second]) {
      const sales = state.spreadsheetData![0] as any;
      expect((sales.charts || []).map((c: any) => [c.kind, c.title])).toEqual([
        ['column', 'Units by product'],
        ['line', 'Total by product'],
      ]);
      const regions = state.spreadsheetData![1] as any;
      expect((regions.charts || []).map((c: any) => [c.kind, c.title])).toEqual([['pie', 'Amount by row']]);
      const pivot = (state.spreadsheetData![2] as any).pivotConfig;
      expect(pivot).toMatchObject({ name: 'RegionSummary', sourceSheet: 'Regions', sourceRange: 'A1:C6', rowField: 'Region', valueField: 'Amount', agg: 'sum' });
    }
  });

  it.todo('keeps color-scale conditional formatting (not imported today)');
});

function slideTexts(state: EditorState): string[][] {
  return (state.presentationData?.slides || []).map((slide) =>
    slide.elements.flatMap((el) => (el.type === 'table' ? (el.rows || []).flat() : el.text ? [el.text] : []))
  );
}

describe('round-trip corpus: presentations', () => {
  it('keeps slide count, text from several layouts, tables, shapes, pictures, and notes', async () => {
    const { first, second } = await roundTrip('pptx-deck.pptx');
    expect(first.presentationData?.slides).toHaveLength(5);
    expect(second.presentationData?.slides).toHaveLength(5);
    expect(slideTexts(first)).toEqual([
      ['Annual Strategy', 'Prepared by Folio QA'],
      ['Agenda', 'Market overview\nProduct roadmap\nFinancial plan'],
      ['Comparison', 'Option A is cheaper', 'Option B is faster'],
      ['Numbers', 'Key takeaway', 'Metric', 'Value', 'Users', '1200', 'Retention', '87%'],
      ['Thank you'],
    ]);
    expect(slideTexts(second)).toEqual(slideTexts(first));
    expect(second.presentationData?.slides.map((s) => s.notes || '')).toEqual(first.presentationData?.slides.map((s) => s.notes || ''));
    expect(first.presentationData?.slides[0].notes).toBe('Welcome everyone and introduce the agenda.');
    const kinds = (state: EditorState, i: number) => state.presentationData!.slides[i].elements.map((e) => e.type).sort();
    expect(kinds(second, 3)).toEqual(kinds(first, 3));
    expect(kinds(first, 3)).toEqual(['rect', 'table', 'text']);
    expect(kinds(first, 4)).toEqual(['image', 'text']);
    expect(kinds(second, 4)).toEqual(['image', 'text']);
    expect(second.presentationData?.slideSize).toBe('16:9');
  });

  it.todo('keeps placeholder positions inherited from slide layouts (imported at 0,0 with a default size)');
});
