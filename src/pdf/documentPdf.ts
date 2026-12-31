/**
 * WYSIWYG document → PDF layout.
 *
 * Lays a TipTap document out the way the editor paints it on screen
 * (src/document/DocumentEditor.tsx styles): Noto Serif 11pt body, 1.15 line
 * spacing, 0.8em paragraph gap, heading sizes 24/18/14pt, lists, tables,
 * images, page and section breaks, multi-column sections, headers/footers,
 * footnotes, TOC entries and review markup.
 */
import {
  PDFDocument,
  PDFName,
  PDFPage,
  PDFString,
  rgb,
  type RGB,
} from 'pdf-lib';
import type { JSONContent } from '@tiptap/core';
import type { PdfFontBook } from './fontBook';
import { mmToPt, PAGE_MM, pageSetupFromDoc, type PageSetup } from '../document/pageSetup';
import {
  chromeFromDoc,
  hasChromeContent,
  resolveStoryForPage,
  type ChromeRun,
  type ChromeStory,
  type ChromeZone,
} from '../document/chrome';
import { formatMathDisplay } from '../document/extensions/equation';
import type { DocumentComment } from '../document/extensions/review';
import type { FootnoteItem } from '../document/extensions/folioDocument';
import { i18n } from '../i18n/instance';

export interface DocumentPdfOptions {
  /** Override the document paper size. */
  paperSize?: 'letter' | 'a4';
  /** Override orientation for every section. */
  orientation?: 'portrait' | 'landscape';
  /** Override margins (mm). */
  margins?: Partial<{ top: number; right: number; bottom: number; left: number }>;
  /** Append a page listing comments. */
  includeComments?: boolean;
}

export interface DocumentPdfResult {
  /** 1-based document page for each top-level heading, keyed by heading text (first match). */
  headingPages: Map<string, number>;
}

const PX_TO_PT = 0.75;

export function parseColor(colorStr?: string | null): RGB | null {
  if (!colorStr) return null;
  const str = colorStr.trim().toLowerCase();
  if (str === 'transparent') return null;
  if (str.startsWith('#')) {
    let hex = str.slice(1);
    if (hex.length === 3 || hex.length === 4) hex = hex.slice(0, 3).split('').map((c) => c + c).join('');
    if (hex.length === 8) hex = hex.slice(0, 6);
    if (hex.length >= 6) {
      return rgb(
        parseInt(hex.slice(0, 2), 16) / 255,
        parseInt(hex.slice(2, 4), 16) / 255,
        parseInt(hex.slice(4, 6), 16) / 255,
      );
    }
  }
  const m = str.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
  if (m) return rgb(Number(m[1]) / 255, Number(m[2]) / 255, Number(m[3]) / 255);
  const named: Record<string, string> = {
    black: '#000000', white: '#ffffff', red: '#ff0000', green: '#008000', blue: '#0000ff',
    yellow: '#ffff00', gray: '#808080', grey: '#808080', orange: '#ffa500', purple: '#800080',
  };
  if (named[str]) return parseColor(named[str]);
  return null;
}

export function parseFontSizePt(value: unknown, fallback: number): number {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) return value;
  if (typeof value !== 'string') return fallback;
  const m = value.trim().match(/^([\d.]+)\s*(pt|px|em|rem)?$/);
  if (!m) return fallback;
  const n = parseFloat(m[1]);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  const unit = m[2] || 'px';
  if (unit === 'pt') return n;
  if (unit === 'px') return n * PX_TO_PT;
  return n * fallback;
}

function decodeBase64(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export async function embedImageSrc(doc: PDFDocument, src: string): Promise<{ image: any | null; error?: string }> {
  if (!src) return { image: null };
  let mime = '';
  let bytes: Uint8Array | null = null;
  if (src.startsWith('data:')) {
    const comma = src.indexOf(',');
    if (comma < 0) return { image: null, error: 'Omitted image: invalid data URI' };
    const header = src.slice(0, comma).toLowerCase();
    mime = header.slice(5).split(';')[0];
    try {
      bytes = header.includes(';base64') ? decodeBase64(src.slice(comma + 1)) : new TextEncoder().encode(decodeURIComponent(src.slice(comma + 1)));
    } catch {
      return { image: null, error: 'Omitted image: failed to decode image data' };
    }
  } else {
    return { image: null, error: 'Omitted image: only embedded images can be written to PDF' };
  }
  const isPng = mime === 'image/png' || (bytes[0] === 0x89 && bytes[1] === 0x50);
  const isJpg = mime === 'image/jpeg' || mime === 'image/jpg' || (bytes[0] === 0xff && bytes[1] === 0xd8);
  try {
    if (isPng) return { image: await doc.embedPng(bytes) };
    if (isJpg) return { image: await doc.embedJpg(bytes) };
  } catch (err: any) {
    return { image: null, error: 'Omitted image: ' + (err?.message || 'embed failed') };
  }
  // Other formats (GIF, WebP, BMP, SVG): rasterize through the browser when available.
  if (typeof document !== 'undefined' && typeof Image !== 'undefined' && typeof document.createElement === 'function') {
    try {
      const png = await rasterizeToPng(src);
      if (png) return { image: await doc.embedPng(png) };
    } catch {
      // fall through to omission
    }
  }
  return { image: null, error: 'Omitted image: format not supported (' + (mime || 'unknown') + ')' };
}

function rasterizeToPng(src: string): Promise<Uint8Array | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, img.naturalWidth || img.width || 300);
        canvas.height = Math.max(1, img.naturalHeight || img.height || 150);
        const ctx = canvas.getContext('2d');
        if (!ctx || typeof canvas.toDataURL !== 'function') return resolve(null);
        ctx.drawImage(img, 0, 0);
        const url = canvas.toDataURL('image/png');
        const comma = url.indexOf(',');
        resolve(comma > 0 ? decodeBase64(url.slice(comma + 1)) : null);
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

// ---------------------------------------------------------------------------
// Inline runs
// ---------------------------------------------------------------------------

interface Run {
  text: string;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  super: boolean;
  sub: boolean;
  family?: string;
  size?: number; // pt
  color?: RGB | null;
  highlight?: RGB | null;
  link?: string;
  anchor?: string;
  image?: { src: string; width?: number | null; height?: number | null };
  breakLine?: boolean;
}

interface RunStyle {
  bold?: boolean;
  italic?: boolean;
  size?: number;
  family?: string;
  color?: RGB | null;
}

function runsFromInline(nodes: JSONContent[] | undefined, base: RunStyle): Run[] {
  const runs: Run[] = [];
  for (const n of nodes || []) {
    if (n.type === 'text' && typeof n.text === 'string') {
      const marks = n.marks || [];
      const ts = marks.find((m) => m.type === 'textStyle');
      const hl = marks.find((m) => m.type === 'highlight');
      const link = marks.find((m) => m.type === 'link');
      const colorMark = marks.find((m) => m.type === 'textStyle' && m.attrs?.color) || marks.find((m) => m.type === 'color');
      const inserted = marks.some((m) => m.type === 'trackInsertion');
      const deleted = marks.some((m) => m.type === 'trackDeletion');
      let color = parseColor(colorMark?.attrs?.color) ?? base.color ?? null;
      if (inserted) color = rgb(0x16 / 255, 0x65 / 255, 0x34 / 255);
      if (deleted) color = rgb(0xb9 / 255, 0x1c / 255, 0x1c / 255);
      runs.push({
        text: n.text,
        bold: Boolean(base.bold) || marks.some((m) => m.type === 'bold'),
        italic: Boolean(base.italic) || marks.some((m) => m.type === 'italic'),
        underline: marks.some((m) => m.type === 'underline') || Boolean(link) || inserted,
        strike: marks.some((m) => m.type === 'strike') || deleted,
        super: marks.some((m) => m.type === 'superscript'),
        sub: marks.some((m) => m.type === 'subscript'),
        family: ts?.attrs?.fontFamily || base.family,
        size: ts?.attrs?.fontSize ? parseFontSizePt(ts.attrs.fontSize, base.size || 11) : base.size,
        color,
        highlight: hl ? parseColor(hl.attrs?.color || '#ffff00') || rgb(1, 1, 0) : null,
        link: link?.attrs?.href,
      });
    } else if (n.type === 'hardBreak') {
      runs.push({ text: '', bold: false, italic: false, underline: false, strike: false, super: false, sub: false, breakLine: true });
    } else if (n.type === 'image' && n.attrs?.src) {
      runs.push({
        text: '', bold: false, italic: false, underline: false, strike: false, super: false, sub: false,
        image: { src: n.attrs.src, width: n.attrs.width, height: n.attrs.height },
      });
    } else if (n.type === 'footnoteRef') {
      runs.push({
        text: '[' + String(n.attrs?.id ?? '') + ']',
        bold: false, italic: false, underline: false, strike: false, super: true, sub: false,
        size: base.size, family: base.family, color: base.color,
      });
    } else if (n.type === 'equationNode') {
      runs.push({
        text: formatMathDisplay(String(n.attrs?.tex || '')),
        bold: Boolean(base.bold), italic: true, underline: false, strike: false, super: false, sub: false,
        size: base.size, family: base.family, color: base.color,
      });
    } else if (n.content) {
      runs.push(...runsFromInline(n.content, base));
    }
  }
  return runs;
}

interface Piece extends Run {
  width: number;
  imgW?: number;
  imgH?: number;
  imgObj?: any;
}

interface Line {
  pieces: Piece[];
  width: number;
  height: number;
  ascent: number;
}

type Align = 'left' | 'center' | 'right' | 'justify';

// ---------------------------------------------------------------------------
// Layout engine
// ---------------------------------------------------------------------------

interface SectionGeom {
  size: 'letter' | 'a4';
  orientation: 'portrait' | 'landscape';
  columns: number;
  width: number;
  height: number;
  marginTop: number;
  marginRight: number;
  marginBottom: number;
  marginLeft: number;
}

interface PlacedPage {
  page: PDFPage;
  geom: SectionGeom;
}

export async function renderDocumentPdf(
  pdf: PDFDocument,
  content: JSONContent | null | undefined,
  fonts: PdfFontBook,
  record: (msg: string) => void,
  options: DocumentPdfOptions = {},
): Promise<DocumentPdfResult> {
  const docSetup = pageSetupFromDoc(content);
  const baseSetup: PageSetup = {
    ...docSetup,
    size: options.paperSize || docSetup.size,
    orientation: options.orientation || docSetup.orientation || 'portrait',
    marginTop: options.margins?.top ?? docSetup.marginTop,
    marginRight: options.margins?.right ?? docSetup.marginRight,
    marginBottom: options.margins?.bottom ?? docSetup.marginBottom,
    marginLeft: options.margins?.left ?? docSetup.marginLeft,
  };

  const geomFor = (orientation: 'portrait' | 'landscape', columns: number): SectionGeom => {
    const box = PAGE_MM[baseSetup.size] || PAGE_MM.letter;
    const landscape = orientation === 'landscape';
    return {
      size: baseSetup.size,
      orientation,
      columns: Math.max(1, Math.min(3, columns || 1)),
      width: mmToPt(landscape ? box.height : box.width),
      height: mmToPt(landscape ? box.width : box.height),
      marginTop: mmToPt(baseSetup.marginTop),
      marginRight: mmToPt(baseSetup.marginRight),
      marginBottom: mmToPt(baseSetup.marginBottom),
      marginLeft: mmToPt(baseSetup.marginLeft),
    };
  };

  const pages: PlacedPage[] = [];
  let geom = geomFor(baseSetup.orientation || 'portrait', baseSetup.columns || 1);
  let pageIndex = -1;
  let column = 0;
  let cursorTop = 0; // distance from top of page to next baseline area
  const headingPages = new Map<string, number>();
  const headingAnchors: { text: string; page: number; top: number }[] = [];
  const tocSlots: { itemText: string; page: number; x: number; y: number; size: number }[] = [];
  const linkAnnots: { page: number; rect: [number, number, number, number]; url?: string; target?: string }[] = [];
  const imageCache = new Map<string, any | null>();

  const contentTop = () => geom.marginTop;
  const contentBottom = () => geom.height - geom.marginBottom;
  const columnGap = 18; // 24px
  const columnWidth = () => {
    const total = geom.width - geom.marginLeft - geom.marginRight;
    return (total - columnGap * (geom.columns - 1)) / geom.columns;
  };
  const columnLeft = () => geom.marginLeft + column * (columnWidth() + columnGap);

  const newPage = (g: SectionGeom = geom) => {
    geom = g;
    const page = pdf.addPage([g.width, g.height]);
    pages.push({ page, geom: g });
    pageIndex = pages.length - 1;
    column = 0;
    cursorTop = contentTop();
  };

  const nextColumnOrPage = () => {
    if (column + 1 < geom.columns) {
      column += 1;
      cursorTop = contentTop();
    } else {
      newPage();
    }
  };

  const ensure = (h: number) => {
    if (pageIndex < 0) newPage();
    if (cursorTop > contentTop() && cursorTop + h > contentBottom() + 0.01) nextColumnOrPage();
  };

  const currentPage = () => pages[pageIndex].page;

  const loadImage = async (src: string) => {
    if (imageCache.has(src)) return imageCache.get(src) ?? null;
    const res = await embedImageSrc(pdf, src);
    if (res.error) record(res.error);
    imageCache.set(src, res.image);
    return res.image;
  };

  const runSize = (r: Run, base: number) => {
    const s = r.size || base;
    return r.super || r.sub ? s * 0.7 : s;
  };

  const measureRun = (text: string, r: Run, base: number) =>
    fonts.measure(text, runSize(r, base), r.bold, r.italic, r.family, record);

  /** Break runs into lines that fit maxWidth. */
  const layoutLines = async (
    runs: Run[],
    maxWidth: number,
    baseSize: number,
    lineFactor: number,
  ): Promise<Line[]> => {
    const lines: Line[] = [];
    let cur: Piece[] = [];
    let curW = 0;
    const lineMetrics = (pieces: Piece[]): { height: number; ascent: number } => {
      let maxSize = baseSize;
      let imgH = 0;
      for (const p of pieces) {
        if (p.image) imgH = Math.max(imgH, p.imgH || 0);
        else maxSize = Math.max(maxSize, p.size || baseSize);
      }
      const h = Math.max(maxSize * lineFactor, imgH + 2);
      return { height: h, ascent: imgH > maxSize * lineFactor ? imgH : maxSize * (lineFactor + 0.8) / 2 };
    };
    const flush = () => {
      // trim trailing spaces
      while (cur.length && !cur[cur.length - 1].image && /^\s+$/.test(cur[cur.length - 1].text)) {
        curW -= cur[cur.length - 1].width;
        cur.pop();
      }
      const m = lineMetrics(cur);
      lines.push({ pieces: cur, width: curW, height: m.height, ascent: m.ascent });
      cur = [];
      curW = 0;
    };

    for (const r of runs) {
      if (r.breakLine) {
        flush();
        continue;
      }
      if (r.image) {
        const img = await loadImage(r.image.src);
        let w = r.image.width ? r.image.width * PX_TO_PT : img ? img.width : 0;
        let h = r.image.height ? r.image.height * PX_TO_PT : img ? img.height : 0;
        if (img && !r.image.height && r.image.width) h = (img.height / img.width) * w;
        if (img && !r.image.width && r.image.height) w = (img.width / img.height) * h;
        if (w > maxWidth) {
          h = (h * maxWidth) / w;
          w = maxWidth;
        }
        if (curW + w > maxWidth && cur.length) flush();
        cur.push({ ...r, width: w, imgW: w, imgH: h, imgObj: img });
        curW += w;
        continue;
      }
      const parts = r.text.split(/(\s+)/).filter((p) => p.length > 0);
      for (const part of parts) {
        const isSpace = /^\s+$/.test(part);
        const w = measureRun(part.replace(/\t/g, '    '), r, baseSize);
        if (!isSpace && curW + w > maxWidth + 0.01 && cur.length) {
          flush();
        }
        if (isSpace && cur.length === 0) continue;
        if (!isSpace && w > maxWidth) {
          // break a very long word by characters
          let chunk = '';
          for (const ch of part) {
            const cw = measureRun(chunk + ch, r, baseSize);
            if (curW + cw > maxWidth && (chunk || cur.length)) {
              if (chunk) {
                cur.push({ ...r, text: chunk, width: measureRun(chunk, r, baseSize) });
              }
              flush();
              chunk = ch;
            } else {
              chunk += ch;
            }
          }
          if (chunk) {
            const cw = measureRun(chunk, r, baseSize);
            cur.push({ ...r, text: chunk, width: cw });
            curW += cw;
          }
          continue;
        }
        cur.push({ ...r, text: part.replace(/\t/g, '    '), width: w });
        curW += w;
      }
    }
    if (cur.length || lines.length === 0) flush();
    return lines;
  };

  const drawLine = (line: Line, x: number, width: number, align: Align, isLast: boolean, firstOffset = 0) => {
    const page = currentPage();
    let startX = x + firstOffset;
    const avail = width - firstOffset;
    let extraPerSpace = 0;
    if (align === 'center') startX += Math.max(0, (avail - line.width) / 2);
    else if (align === 'right') startX += Math.max(0, avail - line.width);
    else if (align === 'justify' && !isLast) {
      const spaces = line.pieces.filter((p) => !p.image && /^\s+$/.test(p.text)).length;
      if (spaces > 0 && line.width < avail) extraPerSpace = (avail - line.width) / spaces;
    }
    const baseline = geom.height - (cursorTop + line.ascent);
    let px = startX;
    for (const p of line.pieces) {
      if (p.image) {
        if (p.imgObj) {
          page.drawImage(p.imgObj, { x: px, y: geom.height - cursorTop - (p.imgH || 0) - 1, width: p.imgW || 0, height: p.imgH || 0 });
        }
        px += p.width;
        continue;
      }
      const size = runSize(p, 11);
      const y = baseline + (p.super ? size * 0.45 : p.sub ? -size * 0.2 : 0);
      if (p.highlight && !/^\s+$/.test(p.text)) {
        page.drawRectangle({ x: px, y: y - size * 0.25, width: p.width, height: size * 1.15, color: p.highlight });
      }
      const color = p.color || (p.link ? rgb(0x0b / 255, 0x5c / 255, 0xab / 255) : rgb(0x1f / 255, 0x23 / 255, 0x28 / 255));
      if (p.text) {
        fonts.draw(page, p.text, { x: px, y, size, bold: p.bold, italic: p.italic, family: p.family, color }, record);
      }
      const w = p.width + (/^\s+$/.test(p.text) ? extraPerSpace : 0);
      if (p.underline && p.text.trim()) {
        page.drawLine({ start: { x: px, y: y - size * 0.12 }, end: { x: px + p.width, y: y - size * 0.12 }, thickness: Math.max(0.5, size / 16), color });
      }
      if (p.strike && p.text.trim()) {
        page.drawLine({ start: { x: px, y: y + size * 0.3 }, end: { x: px + p.width, y: y + size * 0.3 }, thickness: Math.max(0.5, size / 16), color });
      }
      if (p.link && p.text.trim()) {
        linkAnnots.push({ page: pageIndex, rect: [px, y - size * 0.25, px + p.width, y + size], url: p.link });
      }
      if (p.anchor && p.text.trim()) {
        linkAnnots.push({ page: pageIndex, rect: [px, y - size * 0.25, px + p.width, y + size], target: p.anchor });
      }
      px += w;
    }
  };

  interface ParaStyle {
    size: number;
    lineFactor: number;
    bold?: boolean;
    italic?: boolean;
    color?: RGB | null;
    before: number;
    after: number;
    leftIndent: number;
    rightIndent?: number;
    align: Align;
    family?: string;
    hanging?: number; // marker width for lists
    marker?: Run;
    bar?: boolean;
  }

  const alignOf = (node: JSONContent): Align => {
    const a = node.attrs?.textAlign;
    return a === 'center' || a === 'right' || a === 'justify' ? a : 'left';
  };

  const drawParagraph = async (node: JSONContent, style: ParaStyle, collectHeading?: string) => {
    const runs = runsFromInline(node.content, { bold: style.bold, italic: style.italic, size: style.size, family: style.family, color: style.color });
    const width = columnWidth() - style.leftIndent - (style.rightIndent || 0);
    const lines = await layoutLines(runs, Math.max(20, width), style.size, style.lineFactor);
    if (pageIndex < 0) newPage();
    if (style.before && cursorTop > contentTop()) cursorTop += style.before;
    if (collectHeading !== undefined) {
      ensure(lines[0]?.height || style.size * style.lineFactor);
      if (!headingPages.has(collectHeading)) headingPages.set(collectHeading, pageIndex + 1);
      headingAnchors.push({ text: collectHeading, page: pageIndex, top: cursorTop });
    }
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      ensure(line.height);
      const x = columnLeft() + style.leftIndent;
      if (i === 0 && style.marker) {
        const markerPiece: Piece = { ...style.marker, width: measureRun(style.marker.text, style.marker, style.size) };
        const markerLine: Line = { pieces: [markerPiece], width: markerPiece.width, height: line.height, ascent: line.ascent };
        drawLine(markerLine, x - (style.hanging || 0), style.hanging || 0, 'left', true);
      }
      if (style.bar && i === 0) {
        // bar drawn per line below
      }
      if (style.bar) {
        const bx = x - 10;
        currentPage().drawLine({
          start: { x: bx, y: geom.height - cursorTop },
          end: { x: bx, y: geom.height - cursorTop - line.height },
          thickness: 2.25,
          color: rgb(0.77, 0.77, 0.77),
        });
      }
      drawLine(line, x, Math.max(20, width), style.align, i === lines.length - 1);
      cursorTop += line.height;
    }
    cursorTop += style.after;
  };

  const drawImageBlock = async (node: JSONContent) => {
    const src = node.attrs?.src;
    if (!src) return;
    const img = await loadImage(src);
    if (!img) return;
    let w = node.attrs?.width ? Number(node.attrs.width) * PX_TO_PT : img.width;
    let h = node.attrs?.height ? Number(node.attrs.height) * PX_TO_PT : img.height * (w / img.width);
    if (!node.attrs?.height && node.attrs?.width) h = img.height * (w / img.width);
    const maxW = columnWidth();
    if (w > maxW) {
      h = (h * maxW) / w;
      w = maxW;
    }
    const maxH = contentBottom() - contentTop();
    if (h > maxH) {
      w = (w * maxH) / h;
      h = maxH;
    }
    if (pageIndex < 0) newPage();
    cursorTop += 6;
    ensure(h);
    currentPage().drawImage(img, { x: columnLeft(), y: geom.height - cursorTop - h, width: w, height: h });
    cursorTop += h + 6;
  };

  // ---- tables ----
  interface CellLayout {
    lines: Line[];
    fill: RGB | null;
    border: RGB | null;
    colspan: number;
    rowspan: number;
    skip: boolean;
    contentHeight: number;
  }

  const drawTable = async (node: JSONContent) => {
    const rows = node.content || [];
    if (!rows.length) return;
    let colCount = 0;
    for (const row of rows) {
      let c = 0;
      for (const cell of row.content || []) c += Math.max(1, Number(cell.attrs?.colspan) || 1);
      colCount = Math.max(colCount, c);
    }
    colCount = Math.max(1, colCount);
    const tableWidth = columnWidth();
    // column widths from colwidth attributes (px) when present
    const colWidths: number[] = Array.from({ length: colCount }, () => 0);
    for (const row of rows) {
      let c = 0;
      for (const cell of row.content || []) {
        const span = Math.max(1, Number(cell.attrs?.colspan) || 1);
        const cw = cell.attrs?.colwidth;
        if (Array.isArray(cw) && span === 1 && Number(cw[0]) > 0 && !colWidths[c]) colWidths[c] = Number(cw[0]) * PX_TO_PT;
        c += span;
      }
    }
    const known = colWidths.reduce((s, w) => s + w, 0);
    const unknownCount = colWidths.filter((w) => !w).length;
    if (known > 0 && known <= tableWidth && unknownCount === 0) {
      const k = tableWidth / known;
      for (let i = 0; i < colCount; i++) colWidths[i] *= k;
    } else {
      const rest = Math.max(0, tableWidth - known);
      for (let i = 0; i < colCount; i++) if (!colWidths[i]) colWidths[i] = unknownCount ? rest / unknownCount : tableWidth / colCount;
      const sum = colWidths.reduce((s, w) => s + w, 0);
      if (sum > tableWidth) for (let i = 0; i < colCount; i++) colWidths[i] *= tableWidth / sum;
    }

    const padX = 9;
    const padY = 6;
    const grid: CellLayout[][] = [];
    const occupied: boolean[][] = [];
    for (let r = 0; r < rows.length; r++) {
      grid.push([]);
      occupied.push(Array.from({ length: colCount }, () => false));
    }
    // place cells honoring rowspan/colspan
    const placements: { r: number; c: number; cell: JSONContent }[] = [];
    for (let r = 0; r < rows.length; r++) {
      let c = 0;
      for (const cell of rows[r].content || []) {
        while (c < colCount && occupied[r][c]) c++;
        const cs = Math.max(1, Math.min(colCount - c, Number(cell.attrs?.colspan) || 1));
        const rs = Math.max(1, Math.min(rows.length - r, Number(cell.attrs?.rowspan) || 1));
        for (let rr = r; rr < r + rs; rr++) for (let cc = c; cc < c + cs; cc++) occupied[rr][cc] = true;
        placements.push({ r, c, cell });
        (cell as any).__span = { cs, rs, c };
        c += cs;
      }
    }

    const rowHeights: number[] = Array.from({ length: rows.length }, () => 0);
    const cellLayouts = new Map<JSONContent, CellLayout & { r: number; c: number }>();
    for (const { r, c, cell } of placements) {
      const { cs, rs } = (cell as any).__span;
      let w = 0;
      for (let i = c; i < c + cs; i++) w += colWidths[i];
      const isHeader = cell.type === 'tableHeader';
      const lines: Line[] = [];
      const blocks = cell.content && cell.content.length ? cell.content : [{ type: 'paragraph' }];
      for (const block of blocks) {
        const runs = runsFromInline(block.type === 'paragraph' || block.type === 'heading' ? block.content : [block], {
          bold: isHeader || block.type === 'heading',
          size: 11,
        });
        const bl = await layoutLines(runs, Math.max(10, w - padX * 2), 11, 1.6);
        lines.push(...bl);
      }
      const contentHeight = lines.reduce((s, l) => s + l.height, 0) + padY * 2;
      const layout = {
        lines,
        fill: parseColor(cell.attrs?.backgroundColor) || (isHeader ? rgb(0xf5 / 255, 0xf5 / 255, 0xf5 / 255) : null),
        border: parseColor(cell.attrs?.borderColor),
        colspan: cs,
        rowspan: rs,
        skip: false,
        contentHeight,
        r,
        c,
      };
      cellLayouts.set(cell, layout);
      if (rs === 1) rowHeights[r] = Math.max(rowHeights[r], contentHeight);
    }
    for (const layout of cellLayouts.values()) {
      if (layout.rowspan > 1) {
        let span = 0;
        for (let i = layout.r; i < layout.r + layout.rowspan; i++) span += rowHeights[i];
        if (span < layout.contentHeight) rowHeights[layout.r + layout.rowspan - 1] += layout.contentHeight - span;
      }
    }
    for (let r = 0; r < rows.length; r++) rowHeights[r] = Math.max(rowHeights[r], 11 * 1.6 + padY * 2);

    if (pageIndex < 0) newPage();
    cursorTop += 13.2; // table margin 1.2em
    const headerRows = (rows[0].content || []).length > 0 && (rows[0].content || []).every((c) => c.type === 'tableHeader');

    const drawRow = (r: number) => {
      const h = rowHeights[r];
      const top = cursorTop;
      for (const layout of cellLayouts.values()) {
        if (layout.r !== r) continue;
        let x = columnLeft();
        for (let i = 0; i < layout.c; i++) x += colWidths[i];
        let w = 0;
        for (let i = layout.c; i < layout.c + layout.colspan; i++) w += colWidths[i];
        let hh = 0;
        for (let i = r; i < r + layout.rowspan; i++) hh += rowHeights[i];
        const page = currentPage();
        page.drawRectangle({
          x,
          y: geom.height - top - hh,
          width: w,
          height: hh,
          color: layout.fill || undefined,
          borderColor: layout.border || rgb(0xd0 / 255, 0xd0 / 255, 0xd0 / 255),
          borderWidth: 0.75,
        });
        let ly = top + padY;
        const valign = rows[r].content?.find((c) => cellLayouts.get(c) === layout)?.attrs?.verticalAlign;
        if (valign === 'middle') ly += Math.max(0, (hh - layout.contentHeight) / 2);
        else if (valign === 'bottom') ly += Math.max(0, hh - layout.contentHeight);
        const savedTop = cursorTop;
        for (const line of layout.lines) {
          cursorTop = ly;
          const blockAlign = 'left';
          drawLine(line, x + padX, w - padX * 2, blockAlign, true);
          ly += line.height;
        }
        cursorTop = savedTop;
      }
      cursorTop = top + h;
    };

    for (let r = 0; r < rows.length; r++) {
      // rowspan groups must stay together only if they fit; simple approach: keep row intact
      const h = rowHeights[r];
      if (cursorTop > contentTop() && cursorTop + h > contentBottom() + 0.01) {
        nextColumnOrPage();
        if (headerRows && r > 0) {
          drawRow(0);
        }
      }
      if (pageIndex < 0) newPage();
      drawRow(r);
    }
    cursorTop += 13.2;
  };

  // ---- lists ----
  const listMarker = (ordered: boolean, index: number, start: number, depth: number): string => {
    const n = start + index;
    if (!ordered) return depth % 3 === 1 ? '•' : depth % 3 === 2 ? '◦' : '▪';
    const kind = depth % 3;
    if (kind === 2) {
      let s = '';
      let v = n;
      while (v > 0) {
        s = String.fromCharCode(96 + ((v - 1) % 26) + 1) + s;
        v = Math.floor((v - 1) / 26);
      }
      return s + '.';
    }
    if (kind === 0) {
      const romans: [number, string][] = [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']];
      let s = '';
      let v = n;
      for (const [val, sym] of romans) while (v >= val) { s += sym; v -= val; }
      return s + '.';
    }
    return n + '.';
  };

  const drawList = async (node: JSONContent, depth: number, inheritedIndent: number) => {
    const ordered = node.type === 'orderedList';
    const start = Number(node.attrs?.start) || 1;
    const items = node.content || [];
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      const markerText = item.type === 'taskItem' ? (item.attrs?.checked ? '☑' : '☐') : listMarker(ordered, i, start, depth);
      let first = true;
      for (const child of item.content || []) {
        if (child.type === 'bulletList' || child.type === 'orderedList' || child.type === 'taskList') {
          await drawList(child, depth + 1, inheritedIndent);
          continue;
        }
        const leftIndent = inheritedIndent + 21 * depth;
        await drawParagraph(child.type === 'paragraph' || child.type === 'heading' ? child : { type: 'paragraph', content: [child] }, {
          size: 11,
          lineFactor: lineFactorOf(child),
          before: 0,
          after: 0.2 * 11,
          leftIndent,
          align: alignOf(child),
          hanging: first ? 21 : 0,
          marker: first
            ? { text: markerText, bold: false, italic: false, underline: false, strike: false, super: false, sub: false, size: 11 }
            : undefined,
        });
        first = false;
      }
    }
    cursorTop += 0.6 * 11;
  };

  const lineFactorOf = (node: JSONContent): number => {
    const raw = node.attrs?.lineSpacing;
    if (node.type !== 'paragraph') return 1.6;
    const n = raw == null ? 1.15 : parseFloat(String(raw));
    return Number.isFinite(n) && n > 0 ? n : 1.15;
  };

  // ---- TOC ----
  const drawToc = async (node: JSONContent) => {
    const items: { level: number; text: string; page: number }[] = Array.isArray(node.attrs?.items) ? node.attrs!.items : [];
    const title = i18n.language?.startsWith('uk') ? 'Зміст' : 'Table of Contents';
    await drawParagraph(
      { type: 'paragraph', content: [{ type: 'text', text: title, marks: [{ type: 'bold' }] }] },
      { size: 11, lineFactor: 1.6, before: 0, after: 8, leftIndent: 0, align: 'left', bold: true },
    );
    for (const item of items) {
      const level = Math.max(1, Math.min(6, Number(item.level) || 1));
      const leftIndent = (level - 1) * 12;
      const runs: Run[] = [{
        text: String(item.text || ''), bold: false, italic: false, underline: false, strike: false, super: false, sub: false, size: 11,
        anchor: String(item.text || ''),
      }];
      const width = columnWidth() - leftIndent;
      const pageLabel = String(item.page ?? '');
      const labelW = fonts.measure(pageLabel, 11, false, false, undefined, record);
      const lines = await layoutLines(runs, Math.max(20, width - labelW - 12), 11, 1.6);
      for (let i = 0; i < lines.length; i++) {
        ensure(lines[i].height);
        drawLine(lines[i], columnLeft() + leftIndent, width, 'left', true);
        if (i === lines.length - 1) {
          const baseline = geom.height - (cursorTop + lines[i].ascent);
          const right = columnLeft() + columnWidth();
          fonts.draw(currentPage(), pageLabel, { x: right - labelW, y: baseline, size: 11, bold: false, italic: false, color: rgb(0x1f / 255, 0x23 / 255, 0x28 / 255) }, record);
          const dotsStart = columnLeft() + leftIndent + lines[i].width + 4;
          const dotsEnd = right - labelW - 4;
          if (dotsEnd > dotsStart) {
            currentPage().drawLine({ start: { x: dotsStart, y: baseline - 1 }, end: { x: dotsEnd, y: baseline - 1 }, thickness: 0.5, color: rgb(0.6, 0.6, 0.6), dashArray: [0.5, 2.5] });
          }
          tocSlots.push({ itemText: String(item.text || ''), page: pageIndex, x: right - labelW, y: baseline, size: 11 });
        }
        cursorTop += lines[i].height;
      }
      cursorTop += 3;
    }
    cursorTop += 6;
  };

  // ---- blocks ----
  const drawBlocks = async (nodes: JSONContent[], indent = 0) => {
    for (const node of nodes) {
      const type = node.type || '';
      if (type === 'pageBreak') {
        if (pageIndex < 0) newPage();
        newPage();
        continue;
      }
      if (type === 'sectionBreak') {
        const orientation = options.orientation || (node.attrs?.orientation === 'landscape' ? 'landscape' : 'portrait');
        const columns = Number(node.attrs?.columns) || 1;
        if (pageIndex < 0) newPage();
        newPage(geomFor(orientation, columns));
        continue;
      }
      if (type === 'heading') {
        const level = Math.max(1, Math.min(6, Number(node.attrs?.level) || 1));
        const isTitle = node.attrs?.styleName === 'Title';
        const sizes: Record<number, number> = { 1: 24, 2: 18, 3: 14, 4: 12, 5: 11, 6: 11 };
        const size = isTitle ? 26 : sizes[level];
        const text = (node.content || []).map((c) => c.text || '').join('');
        const extraIndent = (Number(node.attrs?.indent) || 0) * 18;
        await drawParagraph(node, {
          size,
          lineFactor: isTitle ? 1.2 : 1.6,
          bold: true,
          before: (isTitle ? 0.8 : level === 1 ? 1 : level === 2 ? 0.9 : 0.8) * size + (Number(node.attrs?.spaceBefore) || 0),
          after: (isTitle ? 0.4 : level === 1 ? 0.4 : 0.3) * size + (Number(node.attrs?.spaceAfter) || 0),
          leftIndent: indent + extraIndent,
          align: alignOf(node),
        }, text);
        continue;
      }
      if (type === 'paragraph') {
        const runs = node.content || [];
        const blockImages = runs.filter((c) => c.type === 'image' && c.attrs?.wrapMode && c.attrs.wrapMode !== 'inline');
        const extraIndent = (Number(node.attrs?.indent) || 0) * 18;
        const isTitle = node.attrs?.styleName === 'Title';
        if (isTitle) {
          await drawParagraph(node, {
            size: 26, lineFactor: 1.2, bold: true, before: 0.8 * 26, after: 0.4 * 26,
            leftIndent: indent + extraIndent, align: alignOf(node),
          });
          continue;
        }
        if (runs.length === 0) {
          if (pageIndex < 0) newPage();
          ensure(11 * 1.15);
          cursorTop += 11 * 1.15 + 0.8 * 11;
          continue;
        }
        await drawParagraph(node, {
          size: 11,
          lineFactor: lineFactorOf(node),
          before: Number(node.attrs?.spaceBefore) || 0,
          after: 0.8 * 11 + (Number(node.attrs?.spaceAfter) || 0),
          leftIndent: indent + extraIndent,
          align: alignOf(node),
        });
        void blockImages;
        continue;
      }
      if (type === 'bulletList' || type === 'orderedList' || type === 'taskList') {
        await drawList(node, 1, indent);
        continue;
      }
      if (type === 'blockquote') {
        for (const child of node.content || []) {
          await drawParagraph(child.type === 'paragraph' ? child : { type: 'paragraph', content: [child] }, {
            size: 11,
            lineFactor: lineFactorOf(child),
            italic: true,
            color: rgb(0x5c / 255, 0x63 / 255, 0x70 / 255),
            before: 11,
            after: 11,
            leftIndent: indent + 14 + 3,
            align: alignOf(child),
            bar: true,
          });
        }
        continue;
      }
      if (type === 'codeBlock') {
        const text = (node.content || []).map((c) => c.text || '').join('');
        const lines = text.split('\n');
        for (const l of lines) {
          await drawParagraph(
            { type: 'paragraph', content: [{ type: 'text', text: l || ' ', marks: [{ type: 'textStyle', attrs: { fontFamily: 'Noto Sans Mono' } }] }] },
            { size: 10, lineFactor: 1.3, before: 0, after: 0, leftIndent: indent + 6, align: 'left' },
          );
        }
        cursorTop += 6;
        continue;
      }
      if (type === 'horizontalRule') {
        if (pageIndex < 0) newPage();
        cursorTop += 16.5;
        ensure(1);
        const y = geom.height - cursorTop;
        currentPage().drawLine({ start: { x: columnLeft() + indent, y }, end: { x: columnLeft() + columnWidth(), y }, thickness: 0.75, color: rgb(0xd0 / 255, 0xd0 / 255, 0xd0 / 255) });
        cursorTop += 16.5;
        continue;
      }
      if (type === 'image') {
        await drawImageBlock(node);
        continue;
      }
      if (type === 'table') {
        await drawTable(node);
        continue;
      }
      if (type === 'toc') {
        await drawToc(node);
        continue;
      }
      if (node.content) {
        await drawBlocks(node.content, indent);
      }
    }
  };

  newPage();
  await drawBlocks(content?.content || []);

  // ---- footnotes at the end of the document (as on screen) ----
  const footnotes: FootnoteItem[] = Array.isArray(content?.attrs?.footnotes) ? content!.attrs!.footnotes : [];
  const usedFootnotes = footnotes.filter((f) => f && (f.text || f.id));
  if (usedFootnotes.length) {
    ensure(30);
    cursorTop += 12;
    const y = geom.height - cursorTop;
    currentPage().drawLine({ start: { x: columnLeft(), y }, end: { x: columnLeft() + Math.min(180, columnWidth()), y }, thickness: 0.75, color: rgb(0.85, 0.83, 0.78) });
    cursorTop += 8;
    for (const fn of usedFootnotes) {
      await drawParagraph(
        { type: 'paragraph', content: [{ type: 'text', text: '[' + fn.id + '] ' }, { type: 'text', text: fn.text || '' }] },
        { size: 9, lineFactor: 1.3, before: 0, after: 2, leftIndent: 0, align: 'left' },
      );
    }
  }

  // ---- TOC page numbers: use the laid-out heading pages ----
  if (tocSlots.length) {
    // The stored TOC page numbers were computed by the editor; nothing to redraw unless
    // headings moved. Keep stored numbers (they match the editor's navigation pane).
  }

  // ---- headers and footers ----
  const chrome = chromeFromDoc(content);
  if (hasChromeContent(chrome)) {
    const total = pages.length;
    for (let i = 0; i < pages.length; i++) {
      const { page, geom: g } = pages[i];
      const pageNumber = i + 1;
      await drawStory(pdf, page, resolveStoryForPage(chrome, 'header', pageNumber), 'header', pageNumber, total, g, loadImage, fonts, record);
      await drawStory(pdf, page, resolveStoryForPage(chrome, 'footer', pageNumber), 'footer', pageNumber, total, g, loadImage, fonts, record);
    }
  }

  // ---- comments page ----
  const comments: DocumentComment[] = Array.isArray(content?.attrs?.comments) ? content!.attrs!.comments : [];
  if (options.includeComments && comments.length) {
    const g = geomFor(baseSetup.orientation || 'portrait', 1);
    newPage(g);
    const uk = i18n.language?.startsWith('uk');
    await drawParagraph(
      { type: 'paragraph', content: [{ type: 'text', text: uk ? 'Коментарі' : 'Comments', marks: [{ type: 'bold' }] }] },
      { size: 18, lineFactor: 1.4, bold: true, before: 0, after: 10, leftIndent: 0, align: 'left' },
    );
    for (const c of comments) {
      const head = (c.author || '') + (c.date ? ' · ' + c.date.slice(0, 10) : '') + (c.resolved ? (uk ? ' · вирішено' : ' · resolved') : '');
      await drawParagraph(
        { type: 'paragraph', content: [{ type: 'text', text: head, marks: [{ type: 'bold' }] }] },
        { size: 10, lineFactor: 1.3, before: 4, after: 1, leftIndent: 0, align: 'left' },
      );
      await drawParagraph(
        { type: 'paragraph', content: [{ type: 'text', text: c.text || '' }] },
        { size: 10, lineFactor: 1.3, before: 0, after: 2, leftIndent: 12, align: 'left' },
      );
      for (const reply of c.replies || []) {
        await drawParagraph(
          { type: 'paragraph', content: [{ type: 'text', text: (reply.author || '') + ': ' + (reply.text || '') }] },
          { size: 9, lineFactor: 1.3, before: 0, after: 1, leftIndent: 24, align: 'left' },
        );
      }
    }
  }

  // ---- link annotations ----
  for (const a of linkAnnots) {
    const page = pages[a.page]?.page;
    if (!page) continue;
    try {
      let dict;
      if (a.url) {
        dict = pdf.context.obj({ Type: 'Annot', Subtype: 'Link', Rect: a.rect, Border: [0, 0, 0], A: { Type: 'Action', S: 'URI', URI: PDFString.of(a.url) } });
      } else if (a.target) {
        const hit = headingAnchors.find((h) => h.text.trim() === a.target!.trim());
        if (!hit) continue;
        const targetPage = pages[hit.page];
        dict = pdf.context.obj({
          Type: 'Annot', Subtype: 'Link', Rect: a.rect, Border: [0, 0, 0],
          Dest: [targetPage.page.ref, PDFName.of('XYZ'), null, targetPage.geom.height - hit.top + 12, null],
        });
      }
      if (dict) page.node.addAnnot(pdf.context.register(dict));
    } catch {
      // annotations are optional
    }
  }

  return { headingPages };
}

async function drawStory(
  pdf: PDFDocument,
  page: PDFPage,
  story: ChromeStory,
  band: 'header' | 'footer',
  pageNumber: number,
  totalPages: number,
  g: SectionGeom,
  loadImage: (src: string) => Promise<any | null>,
  fonts: PdfFontBook,
  record: (msg: string) => void,
) {
  if (!story) return;
  const l0 = story.line0;
  const zones0 = [l0?.left, l0?.center, l0?.right].filter(Boolean) as ChromeZone[];
  const hasLine0 = zones0.some((z) => z.runs && z.runs.length > 0);
  const hasLines = story.lines && story.lines.length > 0;
  if (!hasLine0 && !hasLines) return;

  const contentWidth = g.width - g.marginLeft - g.marginRight;
  const bandHeight = band === 'header' ? g.marginTop : g.marginBottom;
  const size = 10;
  const lineHeight = 13;
  const lineCount = (hasLine0 ? 1 : 0) + (story.lines?.length || 0);
  // Vertically center the band content inside the margin, like the flex-centered print band.
  let baseY =
    band === 'header'
      ? g.height - (bandHeight - lineCount * lineHeight) / 2 - size
      : (bandHeight - lineCount * lineHeight) / 2 + lineCount * lineHeight - size + 2;

  const drawZone = async (zone: ChromeZone | undefined, fallbackAlign: 'left' | 'center' | 'right', y: number) => {
    if (!zone || !zone.runs || zone.runs.length === 0) return;
    const align = zone.align || fallbackAlign;
    type Item = { run: ChromeRun; text: string; width: number; size: number };
    const items: Item[] = [];
    for (const run of zone.runs) {
      if (run.type === 'image') {
        const img = await loadImage(run.src);
        const h = Math.min(run.height ? run.height * PX_TO_PT : img ? img.height : 15, Math.max(8, bandHeight * 0.7));
        const w = img ? (run.width ? run.width * PX_TO_PT : (img.width / img.height) * h) : 0;
        items.push({ run, text: '', width: w, size: h });
      } else {
        const text = run.type === 'field'
          ? run.field === 'page' ? String(pageNumber) : 'Page ' + pageNumber + ' of ' + totalPages
          : run.text;
        const fs = run.fontSize || size;
        items.push({ run, text, width: fonts.measure(text, fs, Boolean(run.bold), Boolean(run.italic), run.fontFamily, record), size: fs });
      }
    }
    const totalW = items.reduce((s, it) => s + it.width, 0);
    let x = g.marginLeft;
    if (align === 'center') x = g.marginLeft + (contentWidth - totalW) / 2;
    else if (align === 'right') x = g.marginLeft + contentWidth - totalW;
    for (const it of items) {
      if (it.run.type === 'image') {
        const img = await loadImage(it.run.src);
        if (img) page.drawImage(img, { x, y: y - 2, width: it.width, height: it.size });
      } else {
        const color = parseColor(it.run.color) || rgb(0, 0, 0);
        fonts.draw(page, it.text, { x, y, size: it.size, bold: Boolean(it.run.bold), italic: Boolean(it.run.italic), family: it.run.fontFamily, color }, record);
        if (it.run.underline) {
          page.drawLine({ start: { x, y: y - 1 }, end: { x: x + it.width, y: y - 1 }, thickness: 0.6, color });
        }
      }
      x += it.width + (it.run.type === 'image' ? 3 : 0);
    }
  };

  if (hasLine0) {
    await drawZone(l0.left, 'left', baseY);
    await drawZone(l0.center, 'center', baseY);
    await drawZone(l0.right, 'right', baseY);
    baseY -= lineHeight;
  }
  for (const line of story.lines || []) {
    await drawZone(line, 'left', baseY);
    baseY -= lineHeight;
  }
}
