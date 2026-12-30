import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { applyEdit, dirtyPdfTab, stampClean } from '../src/files/tabs';
import {
  PdfToolError,
  derivedPdfName,
  extractPages,
  mergePdfs,
  parsePageRanges,
  reorderAndDeletePages,
  rotatePages,
  uniquePdfName,
} from '../src/pdf/pdfTools';

async function makePdf(pageCount: number): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pageCount; i += 1) doc.addPage([200, 200]);
  return new Uint8Array(await doc.save());
}

describe('PDF tools', () => {
  it('parses page lists and ranges', () => {
    expect(parsePageRanges('1-3, 5, 7-9', 10)).toEqual([0, 1, 2, 4, 6, 7, 8]);
    expect(parsePageRanges('2–4', 4)).toEqual([1, 2, 3]);
    expect(() => parsePageRanges('3-1', 4)).toThrow(PdfToolError);
    expect(() => parsePageRanges('5', 4)).toThrow(PdfToolError);
    expect(() => parsePageRanges('1-3,', 4)).toThrow(PdfToolError);
    expect(() => parsePageRanges('', 4)).toThrow(PdfToolError);
  });

  it('merges and extracts pages', async () => {
    const first = await makePdf(1);
    const second = await makePdf(2);
    const merged = await mergePdfs([first, second]);
    expect((await PDFDocument.load(merged)).getPageCount()).toBe(3);

    const extracted = await extractPages(merged, '1-2, 2');
    expect((await PDFDocument.load(extracted)).getPageCount()).toBe(3);
    await expect(mergePdfs([new Uint8Array([1, 2, 3]), first])).rejects.toMatchObject({ code: 'unreadable' });
    await expect(mergePdfs([first])).rejects.toMatchObject({ code: 'empty' });
  });

  it('rotates a page by adding to the current angle', async () => {
    const src = await makePdf(1);
    const turned = await rotatePages(src, [0], 90);
    expect((await PDFDocument.load(turned)).getPage(0).getRotation().angle).toBe(90);
    const again = await rotatePages(turned, [0], 90);
    expect((await PDFDocument.load(again)).getPage(0).getRotation().angle).toBe(180);
  });

  it('names a new PDF without colliding with an open tab', () => {
    expect(derivedPdfName('Report.pdf', 'merged')).toBe('Report merged.pdf');
    expect(uniquePdfName('Report merged.pdf', ['Report merged.pdf'])).toBe('Report merged 2.pdf');
  });

  it('marks a changed PDF dirty and a saved copy clean', () => {
    const original = new Uint8Array([1, 2, 3, 4]);
    const opened = stampClean({
      kind: 'pdf',
      fileName: 'Notes.pdf',
      format: 'pdf',
      isDirty: true,
      pdfData: original,
    });
    expect(opened.isDirty).toBe(false);

    const same = applyEdit(opened, { pdfData: new Uint8Array([1, 2, 3, 4]) });
    expect(same.isDirty).toBe(false);

    const turned = applyEdit(opened, { pdfData: new Uint8Array([1, 2, 3, 5]) });
    expect(turned.isDirty).toBe(true);

    const created = dirtyPdfTab('Report extract.pdf', original);
    expect(created.isDirty).toBe(true);
    expect(created.filePath).toBeUndefined();
    expect(stampClean(created).isDirty).toBe(false);
  });

  it('reorders and deletes pages and rejects invalid page orders', async () => {
    const doc = await PDFDocument.create();
    doc.addPage([100, 100]);
    doc.addPage([200, 200]);
    doc.addPage([300, 300]);
    const pdf = new Uint8Array(await doc.save());

    const reordered = await reorderAndDeletePages(pdf, [2, 0]);
    const loaded = await PDFDocument.load(reordered);
    expect(loaded.getPageCount()).toBe(2);
    expect(loaded.getPage(0).getWidth()).toBe(300);
    expect(loaded.getPage(1).getWidth()).toBe(100);

    await expect(reorderAndDeletePages(pdf, [])).rejects.toMatchObject({ code: 'empty' });
    await expect(reorderAndDeletePages(pdf, [0, 5])).rejects.toMatchObject({ code: 'range' });
  });
});
