/**
 * WYSIWYG presentation → PDF layout.
 *
 * One slide per page at the slide's own size (960px canvas → 720pt wide),
 * matching the on-screen slide canvas. Optional notes pages put the slide on
 * top and the speaker notes underneath.
 */
import { degrees, type PDFDocument, type PDFPage, rgb } from 'pdf-lib';
import type { EditorState, Slide, SlideElement } from '../types';
import type { PdfFontBook } from './fontBook';
import { embedImageSrc, parseColor } from './documentPdf';
import { PAPER_PT, type PaperName } from './sheetPdf';

export interface SlidePdfOptions {
  scope?: 'current' | 'all';
  slideIndex?: number;
  includeNotes?: boolean;
  /** Paper for notes pages. Default letter portrait. */
  paperSize?: PaperName;
}

const PX = 0.75;

export function slideFramePt(slideSize?: string): { width: number; height: number } {
  const heightPx = slideSize === '4:3' ? 720 : slideSize === '16:10' ? 600 : 540;
  return { width: 960 * PX, height: heightPx * PX };
}

interface Frame {
  x: number;
  y: number;
  w: number;
  h: number;
  k: number; // scale relative to the native slide frame
}

function wrapLines(
  text: string,
  maxWidth: number,
  measure: (s: string) => number,
): string[] {
  const out: string[] = [];
  for (const raw of text.split('\n')) {
    const words = raw.split(/(\s+)/);
    let cur = '';
    for (const word of words) {
      const test = cur + word;
      if (measure(test) <= maxWidth || !cur) cur = test;
      else {
        out.push(cur.trimEnd());
        cur = word.trimStart();
      }
    }
    out.push(cur);
  }
  return out;
}

async function drawSlide(
  doc: PDFDocument,
  page: PDFPage,
  slide: Slide,
  frame: Frame,
  fonts: PdfFontBook,
  record: (msg: string) => void,
) {
  const bg = slide.background ? parseColor(slide.background) : rgb(1, 1, 1);
  page.drawRectangle({ x: frame.x, y: frame.y, width: frame.w, height: frame.h, color: bg || rgb(1, 1, 1) });

  for (const elem of (slide.elements || []) as SlideElement[]) {
    const elemW = (elem.width / 100) * frame.w;
    const elemH = (elem.height / 100) * frame.h;
    const elemX = frame.x + (elem.x / 100) * frame.w;
    const elemY = frame.y + frame.h - (elem.y / 100) * frame.h - elemH;
    const k = frame.k;
    const rotate = elem.rotation ? degrees(-elem.rotation) : undefined;
    const opacity = elem.opacity != null ? Math.max(0, Math.min(1, elem.opacity)) : undefined;

    if (elem.type === 'rect') {
      const shape = elem.shape || 'rect';
      const fill = elem.fill ? parseColor(elem.fill) || undefined : undefined;
      const borderColor = elem.borderColor ? parseColor(elem.borderColor) || undefined : undefined;
      const borderWidth = elem.borderWidth || (borderColor ? 1 : 0);

      if (shape === 'line') {
        page.drawLine({
          start: { x: elemX, y: elemY + elemH / 2 },
          end: { x: elemX + elemW, y: elemY + elemH / 2 },
          thickness: (elem.borderWidth || 2) * k,
          color: borderColor || fill || parseColor('#0f766e')!,
        });
      } else if (shape === 'ellipse') {
        page.drawEllipse({
          x: elemX + elemW / 2,
          y: elemY + elemH / 2,
          xScale: elemW / 2,
          yScale: elemH / 2,
          color: fill ?? parseColor('#d6f3ef')!,
          borderColor,
          borderWidth: borderWidth * k,
          opacity,
          rotate,
        });
      } else if (shape === 'triangle') {
        page.drawSvgPath('M ' + elemW / 2 + ' 0 L ' + elemW + ' ' + elemH + ' L 0 ' + elemH + ' Z', {
          x: elemX,
          y: elemY + elemH,
          color: fill ?? parseColor('#d6f3ef')!,
          borderColor,
          borderWidth: borderWidth * k,
          opacity,
        });
      } else if (shape === 'roundRect') {
        const r = Math.min(12 * PX * k, elemW / 4, elemH / 4);
        const path = 'M ' + r + ' 0 L ' + (elemW - r) + ' 0 Q ' + elemW + ' 0 ' + elemW + ' ' + r + ' L ' + elemW + ' ' + (elemH - r) + ' Q ' + elemW + ' ' + elemH + ' ' + (elemW - r) + ' ' + elemH + ' L ' + r + ' ' + elemH + ' Q 0 ' + elemH + ' 0 ' + (elemH - r) + ' L 0 ' + r + ' Q 0 0 ' + r + ' 0 Z';
        page.drawSvgPath(path, {
          x: elemX,
          y: elemY + elemH,
          color: fill ?? parseColor('#d6f3ef')!,
          borderColor,
          borderWidth: borderWidth * k,
          opacity,
        });
      } else {
        page.drawRectangle({
          x: elemX,
          y: elemY,
          width: elemW,
          height: elemH,
          color: fill ?? parseColor('#e2ded6')!,
          borderColor,
          borderWidth: borderWidth * k,
          opacity,
          rotate,
        });
      }

      if (elem.text && shape !== 'line') {
        const textColor = elem.color ? parseColor(elem.color) || rgb(0, 0, 0) : parseColor('#1e2022')!;
        const fontSize = Math.max(4, (elem.fontSize || 18) * PX * k);
        const lineHeight = fontSize * 1.3;
        const pad = 8 * PX * k;
        const lines = wrapLines(elem.text, Math.max(4, elemW - pad * 2), (s) =>
          fonts.measure(s, fontSize, Boolean(elem.bold), Boolean(elem.italic), elem.fontFamily, record));
        const totalH = lines.length * lineHeight;
        let textY = elemY + (elemH + totalH) / 2 - fontSize;
        for (const line of lines) {
          const lw = fonts.measure(line, fontSize, Boolean(elem.bold), Boolean(elem.italic), elem.fontFamily, record);
          let lineX = elemX + (elemW - lw) / 2;
          if (elem.align === 'left') lineX = elemX + pad;
          else if (elem.align === 'right') lineX = elemX + elemW - lw - pad;
          fonts.draw(page, line, { x: lineX, y: textY, size: fontSize, bold: Boolean(elem.bold), italic: Boolean(elem.italic), family: elem.fontFamily, color: textColor }, record);
          if (elem.underline && line.trim()) {
            page.drawLine({ start: { x: lineX, y: textY - fontSize * 0.12 }, end: { x: lineX + lw, y: textY - fontSize * 0.12 }, thickness: 0.6, color: textColor });
          }
          textY -= lineHeight;
        }
      }
      continue;
    }

    if (elem.type === 'table' && elem.rows && elem.rows.length > 0) {
      const numRows = elem.rows.length;
      const numCols = elem.rows[0]?.length || 1;
      const cellW = elemW / numCols;
      const cellH = elemH / numRows;
      for (let r = 0; r < numRows; r++) {
        for (let c = 0; c < numCols; c++) {
          const cellX = elemX + c * cellW;
          const cellY = elemY + elemH - (r + 1) * cellH;
          page.drawRectangle({ x: cellX, y: cellY, width: cellW, height: cellH, color: rgb(1, 1, 1), borderColor: rgb(0, 0, 0), borderWidth: 0.75 });
          const rawText = elem.rows[r]?.[c] || '';
          if (rawText) {
            const fontSize = Math.max(4, 12 * PX * k);
            const pad = 4 * PX * k;
            const lines = wrapLines(rawText, Math.max(2, cellW - pad * 2), (s) => fonts.measure(s, fontSize, Boolean(elem.bold), Boolean(elem.italic), elem.fontFamily, record));
            let ty = cellY + cellH - pad - fontSize;
            for (const line of lines) {
              if (ty < cellY) break;
              fonts.draw(page, line, { x: cellX + pad, y: ty, size: fontSize, bold: Boolean(elem.bold), italic: Boolean(elem.italic), family: elem.fontFamily, color: rgb(0, 0, 0) }, record);
              ty -= fontSize * 1.25;
            }
          }
        }
      }
      continue;
    }

    if (elem.type === 'video') {
      record('A slide video was left out of the PDF.');
      continue;
    }

    if (elem.type === 'image' && elem.src) {
      const embedded = await embedImageSrc(doc, elem.src);
      if (embedded.error) {
        record(embedded.error);
        continue;
      }
      if (embedded.image) {
        page.drawImage(embedded.image, { x: elemX, y: elemY, width: elemW, height: elemH, opacity, rotate });
      }
      continue;
    }

    if (elem.type === 'text' && elem.text) {
      const textColor = elem.color ? parseColor(elem.color) || rgb(0, 0, 0) : parseColor('#1e2022')!;
      const fontSize = Math.max(4, (elem.fontSize || 18) * PX * k);
      const lineHeight = fontSize * 1.3;
      const lines = wrapLines(elem.text, Math.max(4, elemW), (s) =>
        fonts.measure(s, fontSize, Boolean(elem.bold), Boolean(elem.italic), elem.fontFamily, record));
      let textY = elemY + elemH - fontSize;
      for (const line of lines) {
        const lw = fonts.measure(line, fontSize, Boolean(elem.bold), Boolean(elem.italic), elem.fontFamily, record);
        let lineX = elemX;
        if (elem.align === 'center') lineX = elemX + (elemW - lw) / 2;
        else if (elem.align === 'right') lineX = elemX + elemW - lw;
        fonts.draw(page, line, { x: lineX, y: textY, size: fontSize, bold: Boolean(elem.bold), italic: Boolean(elem.italic), family: elem.fontFamily, color: textColor, ...(rotate ? { rotate } : {}) } as any, record);
        if (elem.underline && line.trim()) {
          page.drawLine({ start: { x: lineX, y: textY - fontSize * 0.12 }, end: { x: lineX + lw, y: textY - fontSize * 0.12 }, thickness: 0.6, color: textColor });
        }
        textY -= lineHeight;
      }
    }
  }
}

export async function renderPresentationPdf(
  doc: PDFDocument,
  state: EditorState,
  fonts: PdfFontBook,
  record: (msg: string) => void,
  options: SlidePdfOptions = {},
): Promise<void> {
  const scope = options.scope || 'all';
  const slides = state.presentationData?.slides || [];
  const target: Slide[] =
    scope === 'current'
      ? [slides[options.slideIndex ?? 0] || slides[0] || ({ id: 'slide1', elements: [] } as Slide)]
      : slides.length > 0
        ? slides
        : [{ id: 'slide1', elements: [] } as Slide];
  const native = slideFramePt(state.presentationData?.slideSize);

  if (!options.includeNotes) {
    for (const slide of target) {
      const page = doc.addPage([native.width, native.height]);
      await drawSlide(doc, page, slide, { x: 0, y: 0, w: native.width, h: native.height, k: 1 }, fonts, record);
    }
    return;
  }

  const paper = PAPER_PT[options.paperSize || 'letter'];
  const margin = 36;
  for (let i = 0; i < target.length; i++) {
    const slide = target[i];
    const page = doc.addPage([paper.width, paper.height]);
    const maxW = paper.width - margin * 2;
    const maxH = (paper.height - margin * 2) * 0.5;
    const k = Math.min(maxW / native.width, maxH / native.height);
    const w = native.width * k;
    const h = native.height * k;
    const x = (paper.width - w) / 2;
    const y = paper.height - margin - h;
    await drawSlide(doc, page, slide, { x, y, w, h, k }, fonts, record);
    page.drawRectangle({ x, y, width: w, height: h, borderColor: rgb(0.7, 0.72, 0.75), borderWidth: 0.75 });

    const notes = slide.notes?.trim() || '';
    const size = 12;
    const lineH = size * 1.35;
    const lines = notes ? wrapLines(notes, paper.width - margin * 2, (s) => fonts.measure(s, size, false, false, undefined, record)) : [];
    let ty = y - 28;
    for (const line of lines) {
      if (ty < margin) break;
      fonts.draw(page, line, { x: margin, y: ty, size, bold: false, italic: false, color: rgb(0.12, 0.14, 0.16) }, record);
      ty -= lineH;
    }
    const label = String(i + 1);
    fonts.draw(page, label, { x: paper.width - margin - 12, y: margin / 2, size: 9, bold: false, italic: false, color: rgb(0.4, 0.4, 0.4) }, record);
  }
}
