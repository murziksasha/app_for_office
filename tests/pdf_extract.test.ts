import { describe, expect, it } from 'vitest';
import { PDFDocument, PDFFont, PDFPage, StandardFonts } from 'pdf-lib';
import * as pdfjsLib from 'pdfjs-dist';
import { extractTextFromPdf } from '../src/pdf/extractText';
import { htmlToDocument } from '../src/document/model';
import { applyPageSetup, clampPageSetup } from '../src/document/pageSetup';
import { exportPdf } from '../src/pdf/exportPdf';
import type { EditorState } from '../src/types';

const TINY_PNG = Uint8Array.from(
  atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='),
  (char) => char.charCodeAt(0),
);

function drawBody(page: PDFPage, font: PDFFont, startY = 520): void {
  const lines = [
    'Body line one stays a paragraph.',
    'Body line two stays a paragraph.',
    'Body line three stays a paragraph.',
    'Body line four stays a paragraph.',
  ];
  lines.forEach((line, index) => {
    page.drawText(line, { x: 54, y: startY - index * 28, size: 12, font });
  });
}

describe('PDF text extraction', () => {
  it('extracts paragraphs in order, keeps header text, and skips empty pages', async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);

    // Page 1: Header + 2 paragraphs
    const page1 = doc.addPage([612, 792]);
    // Header
    page1.drawText('Document Header', { x: 54, y: 750, size: 10, font });
    // Paragraph 1: two lines close together (vertical gap ~14pt with 12pt font)
    page1.drawText('First paragraph first line', { x: 54, y: 700, size: 12, font });
    page1.drawText('First paragraph second line', { x: 54, y: 686, size: 12, font });
    // Paragraph 2: clearly larger vertical gap (> 12 * 1.45 = 17.4pt, e.g. gap = 46pt)
    page1.drawText('Second paragraph line here', { x: 54, y: 640, size: 12, font });

    // Page 2: Empty page (no selectable text)
    doc.addPage([612, 792]);

    // Page 3: Paragraph on third page
    const page3 = doc.addPage([612, 792]);
    page3.drawText('Third page text content', { x: 54, y: 700, size: 12, font });

    const pdfBytes = await doc.save();
    const result = await extractTextFromPdf(pdfBytes);

    expect(result.skippedPages).toEqual([2]);
    expect(result.paragraphsCount).toBe(4);
    expect(result.html).toContain('Document Header');
    expect(result.html).toContain('First paragraph first line First paragraph second line');
    expect(result.html).toContain('Second paragraph line here');
    expect(result.html).toContain('Third page text content');

    // Assert paragraph order
    const p1Idx = result.html.indexOf('Document Header');
    const p2Idx = result.html.indexOf('First paragraph first line');
    const p3Idx = result.html.indexOf('Second paragraph line here');
    const p4Idx = result.html.indexOf('Third page text content');
    expect(p1Idx).toBeLessThan(p2Idx);
    expect(p2Idx).toBeLessThan(p3Idx);
    expect(p3Idx).toBeLessThan(p4Idx);
  });

  it('keeps hyphens at the end of a line', async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const page = doc.addPage([612, 792]);

    page.drawText('This is a hyphen-', { x: 54, y: 700, size: 12, font });
    page.drawText('separated sentence', { x: 54, y: 686, size: 12, font });

    const pdfBytes = await doc.save();
    const result = await extractTextFromPdf(pdfBytes);

    expect(result.html).toContain('This is a hyphen- separated sentence');
  });

  it('refuses empty files and unreadable data', async () => {
    await expect(extractTextFromPdf(new Uint8Array(0))).rejects.toThrow('This PDF is protected or unreadable');
    await expect(extractTextFromPdf(new Uint8Array([1, 2, 3, 4, 5, 6]))).rejects.toThrow('This PDF is protected or unreadable');
  });

  it('reports empty result when every page has no selectable text', async () => {
    const doc = await PDFDocument.create();
    doc.addPage([612, 792]);
    doc.addPage([612, 792]);

    const pdfBytes = await doc.save();
    const result = await extractTextFromPdf(pdfBytes);

    expect(result.paragraphsCount).toBe(0);
    expect(result.html).toBe('');
    expect(result.skippedPages).toEqual([1, 2]);
    expect(result.blockCount).toBe(0);
  });

  it('promotes a short large line and leaves a long large line as a paragraph', async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const bold = await doc.embedFont(StandardFonts.HelveticaBold);
    const page = doc.addPage([612, 792]);
    page.drawText('Chapter', { x: 54, y: 640, size: 24, font: bold });
    page.drawText('Section', { x: 54, y: 600, size: 18, font });
    drawBody(page, font, 540);
    page.drawText('i'.repeat(100), { x: 54, y: 300, size: 20, font });

    const result = await extractTextFromPdf(await doc.save());

    expect(result.html).toContain('<h1><strong>Chapter</strong></h1>');
    expect(result.html).toContain('<h2>Section</h2>');
    expect(result.html).toContain(`<p>${'i'.repeat(100)}</p>`);
    expect(result.html).not.toContain(`<h1>${'i'.repeat(20)}`);
    expect(result.html).not.toContain(`<h2>${'i'.repeat(20)}`);
    expect(result.pageSetup).toEqual({ size: 'letter', orientation: 'portrait' });
  });

  it('builds lists only from a real marker and keeps an italic line', async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const oblique = await doc.embedFont(StandardFonts.HelveticaOblique);
    const page = doc.addPage([612, 792]);
    drawBody(page, font, 640);
    page.drawText('• First bullet', { x: 54, y: 400, size: 12, font });
    page.drawText('- Second bullet', { x: 54, y: 380, size: 12, font });
    page.drawText('1. First number', { x: 54, y: 340, size: 12, font });
    page.drawText('2. Second number', { x: 54, y: 320, size: 12, font });
    page.drawText('An italic sentence.', { x: 54, y: 280, size: 12, font: oblique });

    const result = await extractTextFromPdf(await doc.save());

    expect(result.html).toContain('<ul><li>First bullet</li><li>Second bullet</li></ul>');
    expect(result.html).toContain('<ol><li>First number</li><li>Second number</li></ol>');
    expect(result.html).toContain('<p><em>An italic sentence.</em></p>');
    expect(result.html).not.toContain('• First bullet');
  });

  it('drops a repeated header and page numbers, and keeps a one-page address', async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const bodies = ['Unique alpha', 'Unique beta', 'Unique gamma'];
    for (let index = 0; index < 3; index++) {
      const page = doc.addPage([612, 792]);
      page.drawText('Running Header', { x: 54, y: 760, size: 10, font });
      if (index === 0) page.drawText('Acme Ltd', { x: 54, y: 740, size: 10, font });
      page.drawText(bodies[index], { x: 54, y: 500, size: 12, font });
      page.drawText(String(index + 1), { x: 300, y: 30, size: 10, font });
    }

    const result = await extractTextFromPdf(await doc.save());

    expect(result.html).toContain('Acme Ltd');
    expect(result.html).toContain('Unique alpha');
    expect(result.html).toContain('Unique beta');
    expect(result.html).toContain('Unique gamma');
    expect(result.html).not.toContain('Running Header');
    expect(result.html).not.toContain('<p>1</p>');
    expect(result.html).not.toContain('<p>2</p>');
    expect(result.html).not.toContain('<p>3</p>');
    expect(result.droppedChromeCount).toBe(6);
  });

  it('places a raster image between the lines around it', async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const page = doc.addPage([612, 792]);
    page.drawText('Above the picture', { x: 54, y: 640, size: 12, font });
    const image = await doc.embedPng(TINY_PNG);
    page.drawImage(image, { x: 54, y: 500, width: 40, height: 40 });
    page.drawText('Below the picture', { x: 54, y: 400, size: 12, font });

    const result = await extractTextFromPdf(await doc.save());

    const above = result.html.indexOf('Above the picture');
    const img = result.html.indexOf('<img ');
    const below = result.html.indexOf('Below the picture');
    expect(above).toBeGreaterThanOrEqual(0);
    expect(img).toBeGreaterThan(above);
    expect(below).toBeGreaterThan(img);
    expect(result.imageCount).toBe(1);
    expect(result.skippedImageCount).toBe(0);
    expect(result.blockCount).toBeGreaterThan(0);
    expect(result.paragraphsCount).toBe(2);
  });

  it('opens an image-only page and skips a page with neither text nor an image', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([612, 792]);
    const image = await doc.embedPng(TINY_PNG);
    page.drawImage(image, { x: 54, y: 500, width: 40, height: 40 });
    doc.addPage([612, 792]);

    const result = await extractTextFromPdf(await doc.save());

    expect(result.paragraphsCount).toBe(0);
    expect(result.blockCount).toBe(1);
    expect(result.html).toContain('<img ');
    expect(result.skippedPages).toEqual([2]);
  });

  it('flags a two-column page without reading the columns apart', async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const page = doc.addPage([612, 792]);
    ['Left alpha line', 'Left beta line', 'Left gamma line'].forEach((line, index) => {
      page.drawText(line, { x: 54, y: 500 - index * 28, size: 12, font });
    });
    ['Right alpha line', 'Right beta line', 'Right gamma line'].forEach((line, index) => {
      page.drawText(line, { x: 340, y: 486 - index * 28, size: 12, font });
    });

    const result = await extractTextFromPdf(await doc.save());

    expect(result.columnPages).toEqual([1]);
    expect(result.html.indexOf('Right alpha line')).toBeLessThan(result.html.indexOf('Left beta line'));
  });

  it('uses A4 when every page is A4 and leaves a mixed size unset', async () => {
    const a4 = await PDFDocument.create();
    const font = await a4.embedFont(StandardFonts.Helvetica);
    const page = a4.addPage([595.28, 841.89]);
    page.drawText('A4 body line', { x: 54, y: 700, size: 12, font });
    const a4Result = await extractTextFromPdf(await a4.save());
    expect(a4Result.pageSetup).toEqual({ size: 'a4', orientation: 'portrait' });

    const mixed = await PDFDocument.create();
    const mixedFont = await mixed.embedFont(StandardFonts.Helvetica);
    const letter = mixed.addPage([612, 792]);
    letter.drawText('Letter page', { x: 54, y: 700, size: 12, font: mixedFont });
    const other = mixed.addPage([595.28, 841.89]);
    other.drawText('A4 page', { x: 54, y: 700, size: 12, font: mixedFont });
    const mixedResult = await extractTextFromPdf(await mixed.save());
    expect(mixedResult.pageSetup).toBeNull();

    const odd = await PDFDocument.create();
    const oddFont = await odd.embedFont(StandardFonts.Helvetica);
    const square = odd.addPage([400, 400]);
    square.drawText('Odd page', { x: 40, y: 200, size: 12, font: oddFont });
    const oddResult = await extractTextFromPdf(await odd.save());
    expect(oddResult.pageSetup).toBeNull();
  });

  it('round-trips a heading and a list through Save as PDF', async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const bold = await doc.embedFont(StandardFonts.HelveticaBold);
    const page = doc.addPage([612, 792]);
    page.drawText('Chapter One', { x: 54, y: 640, size: 24, font: bold });
    drawBody(page, font, 560);
    page.drawText('• First item', { x: 54, y: 400, size: 12, font });
    page.drawText('1. Numbered item', { x: 54, y: 360, size: 12, font });
    const image = await doc.embedPng(TINY_PNG);
    page.drawImage(image, { x: 54, y: 300, width: 24, height: 24 });

    const extracted = await extractTextFromPdf(await doc.save());
    expect(extracted.html).toContain('<h1>');
    expect(extracted.html).toContain('Chapter One');
    expect(extracted.html).toContain('<li>First item</li>');
    expect(extracted.html).toContain('<li>Numbered item</li>');
    expect(extracted.html).toContain('<img ');

    let model = htmlToDocument(extracted.html);
    if (extracted.pageSetup) model = applyPageSetup(model, clampPageSetup(extracted.pageSetup));
    const state: EditorState = {
      kind: 'document',
      fileName: 'round.docx',
      format: 'docx',
      isDirty: true,
      documentContent: model,
    };
    const { bytes, omissions } = await exportPdf(state);
    expect(omissions.filter((item) => item.startsWith('Omitted image'))).toEqual([]);
    const loadingTask = pdfjsLib.getDocument({ data: bytes, useSystemFonts: true });
    const out = await loadingTask.promise;
    let text = '';
    let images = 0;
    for (let pageNum = 1; pageNum <= out.numPages; pageNum++) {
      const outPage = await out.getPage(pageNum);
      const content = await outPage.getTextContent();
      text += (content.items || []).map((item: any) => item.str || '').join(' ');
      const ops = await outPage.getOperatorList();
      images += ops.fnArray.filter((fn: number) => fn === pdfjsLib.OPS.paintImageXObject).length;
    }
    expect(text).toContain('Chapter One');
    expect(text).toContain('First item');
    expect(text).toContain('Numbered item');
    expect(images).toBeGreaterThan(0);
  });
});

