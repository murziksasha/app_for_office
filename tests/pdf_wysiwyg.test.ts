import { describe, expect, it } from 'vitest';
import * as pdfjsLib from 'pdfjs-dist';
import { PDFDocument, PDFName } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { exportPdf } from '../src/pdf/exportPdf';
import { parsePageRange } from '../src/pdf/printLayout';
import { parseCellRange } from '../src/pdf/sheetPdf';
import { defaultPrintSetup } from '../src/spreadsheet/sheetPrint';
import type { EditorState } from '../src/types';

const para = (text: string, attrs: Record<string, unknown> = {}) => ({ type: 'paragraph', attrs, content: [{ type: 'text', text }] });

function docState(content: any[], attrs: Record<string, unknown> = {}): EditorState {
  return {
    kind: 'document',
    fileName: 'sample.docx',
    format: 'docx',
    isDirty: false,
    documentContent: {
      type: 'doc',
      attrs: { pageSetup: { size: 'a4', orientation: 'portrait', marginTop: 20, marginBottom: 20, marginLeft: 20, marginRight: 20 }, ...attrs },
      content,
    },
  } as EditorState;
}

async function pagesOf(bytes: Uint8Array) {
  const doc = await pdfjsLib.getDocument({ data: bytes.slice(0) }).promise;
  const pages: { width: number; height: number; text: string }[] = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const vp = page.getViewport({ scale: 1 });
    const content = await page.getTextContent();
    pages.push({ width: vp.width, height: vp.height, text: (content.items as any[]).map((i) => i.str || '').join(' ') });
  }
  return pages;
}

/** Extracts embedded TrueType fonts and checks every glyph outline decodes. */
async function embeddedFontsAreValid(bytes: Uint8Array): Promise<{ fonts: number; glyphs: number }> {
  const doc = await PDFDocument.load(bytes);
  let fonts = 0;
  let glyphs = 0;
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    const stream: any = obj;
    if (typeof stream.getContents !== 'function') continue;
    let data: Uint8Array;
    try {
      const { decodePDFRawStream } = await import('pdf-lib');
      data = decodePDFRawStream(stream).decode();
    } catch {
      continue;
    }
    const magic = String.fromCharCode(data[0], data[1], data[2], data[3]);
    const isTtf = (data[0] === 0 && data[1] === 1 && data[2] === 0 && data[3] === 0) || magic === 'true';
    if (!isTtf) continue;
    fonts++;
    const font: any = fontkit.create(data as any);
    for (let gid = 0; gid < font.numGlyphs; gid++) {
      const glyph = font.getGlyph(gid);
      // Accessing the path forces the glyf record to be decoded.
      const path = glyph.path;
      expect(path).toBeTruthy();
      glyphs++;
    }
  }
  return { fonts, glyphs };
}

describe('WYSIWYG PDF export', () => {
  it('uses the document paper size and landscape orientation', async () => {
    const portrait = await exportPdf(docState([para('Портрет')]));
    const [p] = await pagesOf(portrait.bytes);
    expect(Math.round(p.width)).toBe(595);
    expect(Math.round(p.height)).toBe(842);

    const landscape = await exportPdf(
      docState([para('Альбомна орієнтація')], {
        pageSetup: { size: 'a4', orientation: 'landscape', marginTop: 20, marginBottom: 20, marginLeft: 20, marginRight: 20 },
      }),
    );
    const [l] = await pagesOf(landscape.bytes);
    expect(Math.round(l.width)).toBe(842);
    expect(Math.round(l.height)).toBe(595);

    const letter = await exportPdf(docState([para('Letter')]), { paperSize: 'letter' });
    const [lt] = await pagesOf(letter.bytes);
    expect(Math.round(lt.width)).toBe(612);
    expect(Math.round(lt.height)).toBe(792);
  });

  it('embeds subset fonts whose Cyrillic glyphs render (even glyph offsets)', async () => {
    const { bytes } = await exportPdf(docState([
      { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'Заголовок документа' }] },
      para('Привіт, світе! Ґанок, єнот, їжак та інші літери: ж ф щ ю я.'),
    ]));
    const [page] = await pagesOf(bytes);
    expect(page.text).toContain('Заголовок документа');
    expect(page.text).toContain('Привіт, світе!');
    expect(page.text).toContain('їжак');
    const check = await embeddedFontsAreValid(bytes);
    expect(check.fonts).toBeGreaterThan(0);
    expect(check.glyphs).toBeGreaterThan(10);
    expect(bytes.length).toBeLessThan(400_000);
  });

  it('starts a new page and applies orientation at section breaks', async () => {
    const { bytes } = await exportPdf(docState([
      para('Перша секція'),
      { type: 'sectionBreak', attrs: { orientation: 'landscape', columns: 1 } },
      para('Друга секція'),
    ]));
    const pages = await pagesOf(bytes);
    expect(pages.length).toBe(2);
    expect(pages[0].width).toBeLessThan(pages[0].height);
    expect(pages[1].width).toBeGreaterThan(pages[1].height);
    expect(pages[1].text).toContain('Друга секція');
  });

  it('flows a two-column section into columns', async () => {
    const items = Array.from({ length: 70 }, (_, i) => para('Колонка абзац ' + i));
    const { bytes } = await exportPdf(docState([
      { type: 'sectionBreak', attrs: { orientation: 'portrait', columns: 2 } },
      ...items,
    ]));
    const doc = await pdfjsLib.getDocument({ data: bytes.slice(0) }).promise;
    const page = await doc.getPage(2);
    const content = await page.getTextContent();
    const xs = (content.items as any[]).filter((i) => i.str?.includes('Колонка')).map((i) => i.transform[4]);
    const left = xs.filter((x) => x < 250).length;
    const right = xs.filter((x) => x >= 250).length;
    expect(left).toBeGreaterThan(0);
    expect(right).toBeGreaterThan(0);
  });

  it('renders headers, footers, page numbers, TOC entries, tables and footnotes', async () => {
    const { bytes } = await exportPdf(docState(
      [
        { type: 'toc', attrs: { items: [{ level: 1, text: 'Розділ', page: 1 }] } },
        { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'Розділ' }] },
        {
          type: 'table',
          content: [
            { type: 'tableRow', content: [{ type: 'tableHeader', content: [para('Назва')] }, { type: 'tableHeader', content: [para('Ціна')] }] },
            { type: 'tableRow', content: [{ type: 'tableCell', content: [para('Яблуко')] }, { type: 'tableCell', content: [para('12')] }] },
          ],
        },
        { type: 'paragraph', content: [{ type: 'text', text: 'Текст' }, { type: 'footnoteRef', attrs: { id: '1' } }] },
      ],
      {
        footnotes: [{ id: '1', text: 'Виноска внизу' }],
        comments: [{ id: 'c1', author: 'Саша', text: 'Коментар для друку', date: '2026-12-01' }],
        chrome: {
          header: { line0: { left: { runs: [{ type: 'text', text: 'Верхній колонтитул' }] }, center: { runs: [] }, right: { runs: [] } }, lines: [] },
          footer: { line0: { left: { runs: [] }, center: { runs: [{ type: 'field', field: 'page' }] }, right: { runs: [] } }, lines: [] },
        },
      },
    ));
    const [page] = await pagesOf(bytes);
    for (const s of ['Верхній колонтитул', 'Розділ', 'Назва', 'Яблуко', 'Виноска внизу', '[1]']) {
      expect(page.text).toContain(s);
    }
    expect(page.text).not.toContain('Коментар для друку');

    const withComments = await exportPdf(
      docState([para('Текст')], { comments: [{ id: 'c1', author: 'Саша', text: 'Коментар для друку', date: '2026-12-01' }] }),
      { includeComments: true },
    );
    const pages = await pagesOf(withComments.bytes);
    expect(pages.length).toBe(2);
    expect(pages[1].text).toContain('Коментар для друку');
  });

  it('applies page ranges and keeps links', async () => {
    const content: any[] = [];
    for (let i = 0; i < 4; i++) {
      if (i > 0) content.push({ type: 'pageBreak' });
      content.push(para('Сторінка номер ' + (i + 1)));
    }
    content.push({ type: 'paragraph', content: [{ type: 'text', text: 'Сайт', marks: [{ type: 'link', attrs: { href: 'https://example.com' } }] }] });
    const all = await exportPdf(docState(content));
    expect((await pagesOf(all.bytes)).length).toBe(4);
    const ranged = await exportPdf(docState(content), { pageRange: '2-3' });
    const pages = await pagesOf(ranged.bytes);
    expect(pages.length).toBe(2);
    expect(pages[0].text).toContain('номер 2');
    expect(pages[1].text).toContain('номер 3');
    expect(ranged.totalPages).toBe(4);
    const loaded = await PDFDocument.load(all.bytes);
    const annots = loaded.getPage(3).node.lookup(PDFName.of('Annots')) as any;
    expect(annots?.size()).toBe(1);
    expect(annots.lookup(0).toString()).toContain('https://example.com');
  });

  it('parses page ranges', () => {
    expect(parsePageRange('1-3,5', 6)).toEqual([0, 1, 2, 4]);
    expect(parsePageRange('3-', 4)).toEqual([2, 3]);
    expect(parsePageRange('', 2)).toEqual([0, 1]);
    expect(parsePageRange('abc', 2)).toEqual([0, 1]);
    expect(parseCellRange('B2:D5')).toEqual({ r1: 1, c1: 1, r2: 4, c2: 3 });
    expect(parseCellRange('Sheet1!$A$1:$C$3')).toEqual({ r1: 0, c1: 0, r2: 2, c2: 2 });
  });

  const sheetState = (printSetup: Record<string, unknown>, rows = 60, cols = 3): EditorState => ({
    kind: 'spreadsheet',
    fileName: 'sheet.xlsx',
    format: 'xlsx',
    isDirty: false,
    spreadsheetData: [{
      name: 'Аркуш', id: '1', status: 1,
      data: Array.from({ length: rows }, (_, r) => Array.from({ length: cols }, (_, c) => ({ v: r, m: r === 0 ? 'Шапка' + c : 'Значення' + r + '_' + c }))),
      printSetup: { ...defaultPrintSetup, ...printSetup },
    }],
  } as EditorState);

  it('honours sheet orientation, paper size, print area and manual row breaks', async () => {
    const landscape = await exportPdf(sheetState({ orientation: 'landscape', paperSize: 9 }));
    const [l] = await pagesOf(landscape.bytes);
    expect(Math.round(l.width)).toBe(842);
    expect(Math.round(l.height)).toBe(595);

    const area = await exportPdf(sheetState({ printArea: 'A1:B3' }));
    const areaPages = await pagesOf(area.bytes);
    expect(areaPages.length).toBe(1);
    expect(areaPages[0].text).toContain('Значення2_1');
    expect(areaPages[0].text).not.toContain('Значення2_2');
    expect(areaPages[0].text).not.toContain('Значення3_0');

    const breaks = await exportPdf(sheetState({ rowBreaks: [10] }, 20));
    const breakPages = await pagesOf(breaks.bytes);
    expect(breakPages.length).toBe(2);
    expect(breakPages[0].text).toContain('Значення9_0');
    expect(breakPages[0].text).not.toContain('Значення10_0');
    expect(breakPages[1].text).toContain('Значення10_0');

    const repeated = await exportPdf(sheetState({ repeatHeaderRow: true, rowBreaks: [10] }, 20));
    const repeatedPages = await pagesOf(repeated.bytes);
    expect(repeatedPages[1].text).toContain('Шапка0');
  });

  it('scales sheet output by percent', async () => {
    const normal = await exportPdf(sheetState({}, 10));
    const scaled = await exportPdf(sheetState({}, 10), { scalePercent: 50 });
    const sizeOf = async (bytes: Uint8Array) => {
      const doc = await pdfjsLib.getDocument({ data: bytes.slice(0) }).promise;
      const content = await (await doc.getPage(1)).getTextContent();
      return (content.items as any[]).find((i) => i.str?.includes('Шапка')).transform[0];
    };
    const a = await sizeOf(normal.bytes);
    const b = await sizeOf(scaled.bytes);
    expect(b / a).toBeGreaterThan(0.45);
    expect(b / a).toBeLessThan(0.55);
  });

  it('exports slides one per page at the slide size, with optional notes pages', async () => {
    const pres: EditorState = {
      kind: 'presentation', fileName: 'deck.pptx', format: 'pptx', isDirty: false,
      presentationData: {
        title: 'Презентація',
        slides: [1, 2].map((n) => ({
          id: 's' + n,
          notes: 'Нотатки слайда ' + n,
          elements: [{ id: 't' + n, type: 'text', x: 10, y: 10, width: 80, height: 20, text: 'Слайд номер ' + n, fontSize: 28 }],
        })),
      },
    } as EditorState;
    const plain = await exportPdf(pres);
    const pages = await pagesOf(plain.bytes);
    expect(pages.length).toBe(2);
    expect(Math.round(pages[0].width)).toBe(720);
    expect(Math.round(pages[0].height)).toBe(405);
    expect(pages[0].text).toContain('Слайд номер 1');
    expect(pages[0].text).not.toContain('Нотатки');

    const notes = await exportPdf(pres, { includeNotes: true });
    const notePages = await pagesOf(notes.bytes);
    expect(notePages.length).toBe(2);
    expect(notePages[0].height).toBeGreaterThan(notePages[0].width);
    expect(notePages[1].text).toContain('Нотатки слайда 2');
    expect(notePages[1].text).toContain('Слайд номер 2');
  });
});
