import {
  PDFCheckBox,
  PDFDocument,
  PDFDropdown,
  PDFTextField,
  StandardFonts,
  degrees,
  rgb,
} from 'pdf-lib';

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

export type PdfUiAction =
  | { type: 'mode'; tool: 'highlight' | 'note' | 'freetext' | 'signature' | 'browse' }
  | { type: 'open-forms' }
  | { type: 'run-ocr' };

const pdfUiListeners = new Set<(action: PdfUiAction) => void>();

export function emitPdfUiAction(action: PdfUiAction): void {
  for (const fn of pdfUiListeners) {
    try {
      fn(action);
    } catch {
      // ignore
    }
  }
}

export function onPdfUiAction(listener: (action: PdfUiAction) => void): () => void {
  pdfUiListeners.add(listener);
  return () => {
    pdfUiListeners.delete(listener);
  };
}

function hexToRgb01(hex?: string): { r: number; g: number; b: number } {
  const clean = (hex || '#fde047').replace('#', '');
  if (clean.length === 6) {
    return {
      r: (parseInt(clean.slice(0, 2), 16) || 0) / 255,
      g: (parseInt(clean.slice(2, 4), 16) || 0) / 255,
      b: (parseInt(clean.slice(4, 6), 16) || 0) / 255,
    };
  }
  return { r: 0.99, g: 0.88, b: 0.28 };
}

function dataUrlToUint8Array(dataUrl: string): Uint8Array {
  const comma = dataUrl.indexOf(',');
  const b64 = comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl;
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function isWinAnsiSafe(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code > 255) return false;
  }
  return true;
}

export async function addPdfHighlight(
  bytes: Uint8Array,
  input: { pageIndex: number; xPct: number; yPct: number; widthPct: number; heightPct: number; colorHex?: string }
): Promise<Uint8Array> {
  const doc = await loadPdf(bytes);
  const page = doc.getPage(input.pageIndex);
  if (!page) throw new PdfToolError('range');
  const { width, height } = page.getSize();
  const c = hexToRgb01(input.colorHex || '#fde047');

  const w = Math.max(12, (input.widthPct / 100) * width);
  const h = Math.max(8, (input.heightPct / 100) * height);
  const x = Math.max(0, (input.xPct / 100) * width);
  const y = Math.max(0, height - (input.yPct / 100) * height - h);

  page.drawRectangle({
    x,
    y,
    width: w,
    height: h,
    color: rgb(c.r, c.g, c.b),
    opacity: 0.35,
  });

  return copyBytes(await doc.save());
}

export async function addPdfNoteOrText(
  bytes: Uint8Array,
  input: {
    pageIndex: number;
    xPct: number;
    yPct: number;
    text: string;
    kind: 'note' | 'freetext';
    colorHex?: string;
  }
): Promise<Uint8Array> {
  const doc = await loadPdf(bytes);
  const page = doc.getPage(input.pageIndex);
  if (!page) throw new PdfToolError('range');
  const { width, height } = page.getSize();
  const c = hexToRgb01(input.colorHex || (input.kind === 'note' ? '#fef08a' : '#0f172a'));

  const x = Math.max(8, (input.xPct / 100) * width);
  const yTop = (input.yPct / 100) * height;
  const cleanText = (input.text || '').trim() || 'Note';

  if (input.kind === 'note') {
    const boxW = Math.min(220, Math.max(110, cleanText.length * 6.5 + 16));
    const boxH = 34;
    const y = Math.max(8, height - yTop - boxH);
    page.drawRectangle({
      x,
      y,
      width: boxW,
      height: boxH,
      color: rgb(c.r, c.g, c.b),
      borderColor: rgb(0.8, 0.65, 0.1),
      borderWidth: 1,
      opacity: 0.92,
    });
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const printable = isWinAnsiSafe(cleanText)
      ? cleanText
      : [...cleanText].map((ch) => (ch.charCodeAt(0) <= 0xff ? ch : '?')).join('');
    page.drawText(printable.slice(0, 48), {
      x: x + 6,
      y: y + 12,
      size: 10,
      font,
      color: rgb(0.12, 0.14, 0.18),
    });
  } else {
    const y = Math.max(12, height - yTop - 14);
    const font = await doc.embedFont(StandardFonts.HelveticaBold);
    const printable = isWinAnsiSafe(cleanText)
      ? cleanText
      : [...cleanText].map((ch) => (ch.charCodeAt(0) <= 0xff ? ch : '?')).join('');
    page.drawText(printable, {
      x,
      y,
      size: 12,
      font,
      color: rgb(c.r, c.g, c.b),
    });
  }

  return copyBytes(await doc.save());
}

export async function addPdfSignaturePng(
  bytes: Uint8Array,
  input: { pageIndex: number; xPct: number; yPct: number; widthPct: number; heightPct: number; pngDataUrl: string }
): Promise<Uint8Array> {
  const doc = await loadPdf(bytes);
  const page = doc.getPage(input.pageIndex);
  if (!page) throw new PdfToolError('range');
  const { width, height } = page.getSize();

  const imgBytes = dataUrlToUint8Array(input.pngDataUrl);
  const embedded = await doc.embedPng(imgBytes);
  const w = Math.max(40, (input.widthPct / 100) * width);
  const h = Math.max(20, (input.heightPct / 100) * height);
  const x = Math.max(0, (input.xPct / 100) * width);
  const y = Math.max(0, height - (input.yPct / 100) * height - h);

  page.drawImage(embedded, { x, y, width: w, height: h });
  return copyBytes(await doc.save());
}

export interface PdfFormFieldInfo {
  name: string;
  kind: 'text' | 'checkbox' | 'dropdown';
  value: string | boolean;
  options?: string[];
}

export async function listPdfFormFields(bytes: Uint8Array): Promise<PdfFormFieldInfo[]> {
  try {
    const doc = await loadPdf(bytes);
    const form = doc.getForm();
    const fields = form.getFields();
    const out: PdfFormFieldInfo[] = [];
    for (const f of fields) {
      if (f instanceof PDFTextField) {
        out.push({ name: f.getName(), kind: 'text', value: f.getText() || '' });
      } else if (f instanceof PDFCheckBox) {
        out.push({ name: f.getName(), kind: 'checkbox', value: f.isChecked() });
      } else if (f instanceof PDFDropdown) {
        out.push({
          name: f.getName(),
          kind: 'dropdown',
          value: f.getSelected()?.[0] || '',
          options: f.getOptions(),
        });
      }
    }
    return out;
  } catch {
    return [];
  }
}

export async function fillPdfFormFields(
  bytes: Uint8Array,
  values: Record<string, string | boolean>
): Promise<Uint8Array> {
  const doc = await loadPdf(bytes);
  const form = doc.getForm();
  for (const [name, val] of Object.entries(values)) {
    try {
      const field = form.getField(name);
      if (field instanceof PDFTextField) {
        field.setText(String(val ?? ''));
      } else if (field instanceof PDFCheckBox) {
        if (val) field.check();
        else field.uncheck();
      } else if (field instanceof PDFDropdown && typeof val === 'string' && val) {
        field.select(val);
      }
    } catch {
      // ignore missing field
    }
  }
  return copyBytes(await doc.save());
}
