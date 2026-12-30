import { PDFDocument, degrees } from 'pdf-lib';

export type PdfToolMode = 'merge' | 'split' | 'rotate' | 'reorder';
export type PdfTurn = 90 | 180 | 270;
export type PdfToolCode = 'protected' | 'unreadable' | 'range' | 'empty' | 'notPdf';

export class PdfToolError extends Error {
  readonly code: PdfToolCode;

  constructor(code: PdfToolCode) {
    super(code);
    this.name = 'PdfToolError';
    this.code = code;
  }
}

export function parsePageRanges(spec: string, pageCount: number): number[] {
  const trimmed = spec.trim();
  if (!trimmed || pageCount < 1) throw new PdfToolError('range');
  const indices: number[] = [];
  for (const part of trimmed.split(',')) {
    const token = part.trim();
    if (!token) throw new PdfToolError('range');
    const range = token.match(/^(\d+)\s*[-–—]\s*(\d+)$/);
    if (range) {
      const from = Number(range[1]);
      const to = Number(range[2]);
      if (!validPage(from, pageCount) || !validPage(to, pageCount) || to < from) {
        throw new PdfToolError('range');
      }
      for (let page = from; page <= to; page += 1) indices.push(page - 1);
      continue;
    }
    if (!/^\d+$/.test(token)) throw new PdfToolError('range');
    const page = Number(token);
    if (!validPage(page, pageCount)) throw new PdfToolError('range');
    indices.push(page - 1);
  }
  if (indices.length === 0) throw new PdfToolError('range');
  return indices;
}

export function isPdfHeader(bytes: Uint8Array): boolean {
  return bytes.length >= 5 && String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3], bytes[4]) === '%PDF-';
}

export async function pdfPageCount(bytes: Uint8Array): Promise<number> {
  const doc = await loadPdf(bytes);
  return doc.getPageCount();
}

export async function mergePdfs(pdfs: Uint8Array[]): Promise<Uint8Array> {
  if (pdfs.length < 2) throw new PdfToolError('empty');
  const merged = await PDFDocument.create();
  for (const bytes of pdfs) {
    const doc = await loadPdf(bytes);
    if (doc.getPageCount() === 0) throw new PdfToolError('unreadable');
    const pages = await merged.copyPages(doc, doc.getPageIndices());
    pages.forEach((page) => merged.addPage(page));
  }
  return copyBytes(await merged.save());
}

/** Pages listed in `spec` (1-based, "1-3, 5") become one new PDF, in that order. */
export async function extractPages(pdf: Uint8Array, spec: string): Promise<Uint8Array> {
  const src = await loadPdf(pdf);
  const indices = parsePageRanges(spec, src.getPageCount());
  const out = await PDFDocument.create();
  const pages = await out.copyPages(src, indices);
  pages.forEach((page) => out.addPage(page));
  return copyBytes(await out.save());
}

export async function rotatePages(pdf: Uint8Array, indices: number[], turn: PdfTurn): Promise<Uint8Array> {
  const src = await loadPdf(pdf);
  const count = src.getPageCount();
  if (indices.length === 0 || indices.some((index) => !Number.isInteger(index) || index < 0 || index >= count)) {
    throw new PdfToolError('range');
  }
  for (const index of indices) {
    const page = src.getPage(index);
    const angle = ((page.getRotation().angle % 360) + 360) % 360;
    page.setRotation(degrees((angle + turn) % 360));
  }
  return copyBytes(await src.save());
}

export async function reorderAndDeletePages(pdf: Uint8Array, pageOrder: number[]): Promise<Uint8Array> {
  if (pageOrder.length === 0) throw new PdfToolError('empty');
  const src = await loadPdf(pdf);
  const count = src.getPageCount();
  if (pageOrder.some((index) => !Number.isInteger(index) || index < 0 || index >= count)) {
    throw new PdfToolError('range');
  }
  const out = await PDFDocument.create();
  const copied = await out.copyPages(src, pageOrder);
  copied.forEach((page) => out.addPage(page));
  return copyBytes(await out.save());
}

export function derivedPdfName(sourceName: string, kind: 'merged' | 'extract'): string {
  const stem = sourceName.replace(/\.pdf$/i, '').trim() || 'Document';
  return kind === 'merged' ? `${stem} merged.pdf` : `${stem} extract.pdf`;
}

export function uniquePdfName(fileName: string, openNames: string[]): string {
  const used = new Set(openNames.map((name) => name.toLowerCase()));
  const clean = fileName.toLowerCase().endsWith('.pdf') ? fileName : `${fileName}.pdf`;
  if (!used.has(clean.toLowerCase())) return clean;
  const stem = clean.replace(/\.pdf$/i, '');
  let n = 2;
  while (used.has(`${stem} ${n}.pdf`.toLowerCase())) n += 1;
  return `${stem} ${n}.pdf`;
}

async function loadPdf(bytes: Uint8Array): Promise<PDFDocument> {
  try {
    return await PDFDocument.load(bytes);
  } catch (err) {
    const message = String((err as Error)?.message || err);
    if (/encrypt/i.test(message)) throw new PdfToolError('protected');
    throw new PdfToolError('unreadable');
  }
}

function copyBytes(bytes: Uint8Array): Uint8Array {
  return new Uint8Array(bytes);
}

function validPage(page: number, pageCount: number): boolean {
  return Number.isInteger(page) && page >= 1 && page <= pageCount;
}
