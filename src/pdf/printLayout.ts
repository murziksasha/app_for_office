import { PDFDocument } from 'pdf-lib';

/**
 * Parses a page range like "1-3, 5, 8-" into sorted unique 0-based page indexes.
 * Invalid pieces are ignored. Returns every page when nothing valid is given.
 */
export function parsePageRange(input: string, pageCount: number): number[] {
  const text = (input || '').trim();
  if (!text || pageCount <= 0) return Array.from({ length: Math.max(0, pageCount) }, (_, i) => i);
  const set = new Set<number>();
  for (const part of text.split(/[,;]/)) {
    const piece = part.trim();
    if (!piece) continue;
    const m = piece.match(/^(\d+)?\s*(-|–)?\s*(\d+)?$/);
    if (!m) continue;
    if (!m[2]) {
      const n = Number(m[1]);
      if (n >= 1 && n <= pageCount) set.add(n - 1);
      continue;
    }
    const from = m[1] ? Number(m[1]) : 1;
    const to = m[3] ? Number(m[3]) : pageCount;
    for (let n = Math.max(1, from); n <= Math.min(pageCount, to); n++) set.add(n - 1);
  }
  if (set.size === 0) return Array.from({ length: pageCount }, (_, i) => i);
  return [...set].sort((a, b) => a - b);
}

export async function selectPdfPages(doc: PDFDocument, indexes: number[]): Promise<PDFDocument> {
  const out = await PDFDocument.create();
  const copied = await out.copyPages(doc, indexes.filter((i) => i >= 0 && i < doc.getPageCount()));
  for (const p of copied) out.addPage(p);
  return out;
}

/** Scales page content around the page center, keeping the paper size. */
export async function scalePdfPages(doc: PDFDocument, factor: number): Promise<PDFDocument> {
  if (!Number.isFinite(factor) || factor <= 0 || Math.abs(factor - 1) < 1e-6) return doc;
  const out = await PDFDocument.create();
  for (let i = 0; i < doc.getPageCount(); i++) {
    const src = doc.getPage(i);
    const { width, height } = src.getSize();
    const embedded = await out.embedPage(src);
    const page = out.addPage([width, height]);
    const w = width * factor;
    const h = height * factor;
    page.drawPage(embedded, { x: (width - w) / 2, y: (height - h) / 2, width: w, height: h });
  }
  return out;
}
