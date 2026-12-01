import * as pdfjsLib from 'pdfjs-dist';

export interface PdfPageSetupHint {
  size: 'letter' | 'a4';
  orientation: 'portrait' | 'landscape';
}

export interface ExtractResult {
  html: string;
  skippedPages: number[];
  paragraphsCount: number;
  blockCount: number;
  imageCount: number;
  skippedImageCount: number;
  droppedChromeCount: number;
  columnPages: number[];
  pageSetup: PdfPageSetupHint | null;
}

interface Run {
  text: string;
  bold: boolean;
  italic: boolean;
}

interface Fragment {
  str: string;
  x: number;
  y: number;
  width: number;
  height: number;
  bold: boolean;
  italic: boolean;
}

interface LineGroup {
  y: number;
  height: number;
  fragments: Fragment[];
}

interface AssembledLine {
  runs: Run[];
  text: string;
  y: number;
  height: number;
  x: number;
  width: number;
  heights: number[];
}

interface PageImage {
  src: string;
  y: number;
}

interface PageModel {
  pageNum: number;
  width: number;
  height: number;
  lines: AssembledLine[];
  images: PageImage[];
}

type Block =
  | { type: 'p'; runs: Run[] }
  | { type: 'h'; level: 1 | 2; runs: Run[] }
  | { type: 'ul' | 'ol'; items: Run[][] }
  | { type: 'img'; src: string };

interface FlowItem {
  y: number;
  kind: 'line' | 'img';
  line?: AssembledLine;
  src?: string;
}

const KNOWN_PAGES: Array<PdfPageSetupHint & { w: number; h: number }> = [
  { size: 'letter', orientation: 'portrait', w: 612, h: 792 },
  { size: 'letter', orientation: 'landscape', w: 792, h: 612 },
  { size: 'a4', orientation: 'portrait', w: 595.28, h: 841.89 },
  { size: 'a4', orientation: 'landscape', w: 841.89, h: 595.28 },
];

const PAGE_TOLERANCE_PT = 8;

// pdf.js 6 calls Map.prototype.getOrInsertComputed. Node 24 and some WebViews do not have it yet.
function ensureMapUpsert(): void {
  const install = (proto: { has: (key: any) => boolean; get: (key: any) => any; set: (key: any, value: any) => any }) => {
    const target = proto as { getOrInsertComputed?: (key: unknown, callback: (key: unknown) => unknown) => unknown };
    if (typeof target.getOrInsertComputed === 'function') return;
    Object.defineProperty(target, 'getOrInsertComputed', {
      configurable: true,
      writable: true,
      value(key: unknown, callback: (key: unknown) => unknown) {
        if (this.has(key)) return this.get(key);
        const value = callback(key);
        this.set(key, value);
        return value;
      },
    });
  };
  install(Map.prototype);
  install(WeakMap.prototype);
}
const HEADING_RATIO = 1.4;
const H1_RATIO = 1.8;
const BAND = 0.12;
const COLUMN_GAP = 0.15;

function emptyResult(partial: Partial<ExtractResult> = {}): ExtractResult {
  return {
    html: '',
    skippedPages: [],
    paragraphsCount: 0,
    blockCount: 0,
    imageCount: 0,
    skippedImageCount: 0,
    droppedChromeCount: 0,
    columnPages: [],
    pageSetup: null,
    ...partial,
  };
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function median(values: number[]): number {
  if (values.length === 0) return 12;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid];
  return (sorted[mid - 1] + sorted[mid]) / 2;
}

function styleToken(name: string, word: string): boolean {
  const re = new RegExp(`(?:^|[^A-Za-z])${word}(?:[^A-Za-z]|MT|PS|Italic|Oblique|Bold|$)`, 'i');
  return re.test(name);
}

/**
 * pdf.js reports standard faces as "sans-serif" and keeps the weight on font.bold / font.italic.
 * A name token is the fallback when those flags are absent. Width is never a signal.
 */
async function marksForFont(page: any, fontName: string, cache: Map<string, Promise<{ bold: boolean; italic: boolean }>>): Promise<{ bold: boolean; italic: boolean }> {
  const cached = cache.get(fontName);
  if (cached) return cached;
  const pending = (async () => {
    let font: any = null;
    try {
      font = fontName && page.commonObjs?.has?.(fontName) ? page.commonObjs.get(fontName) : null;
    } catch {
      font = fontName ? await resolveObj(page.commonObjs, fontName) : null;
    }
    const loaded = `${font?.loadedName || ''} ${font?.fallbackName || ''}`;
    return {
      bold: Boolean(font?.bold || font?.black) || styleToken(loaded, 'Bold'),
      italic: Boolean(font?.italic) || styleToken(loaded, 'Italic') || styleToken(loaded, 'Oblique'),
    };
  })();
  cache.set(fontName, pending);
  return pending;
}

function matchPage(width: number, height: number): PdfPageSetupHint | null {
  for (const known of KNOWN_PAGES) {
    if (Math.abs(known.w - width) <= PAGE_TOLERANCE_PT && Math.abs(known.h - height) <= PAGE_TOLERANCE_PT) {
      return { size: known.size, orientation: known.orientation };
    }
  }
  return null;
}

function normalizeChrome(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function inBand(line: AssembledLine, pageHeight: number): boolean {
  if (pageHeight <= 0) return false;
  return line.y >= pageHeight * (1 - BAND) || line.y <= pageHeight * BAND;
}

function looksLikeColumns(lines: AssembledLine[], pageWidth: number): boolean {
  if (lines.length < 4 || pageWidth <= 0) return false;
  const ordered = [...lines].sort((a, b) => a.x - b.x);
  let bestGap = 0;
  let split = 0;
  for (let i = 1; i < ordered.length; i++) {
    const gap = ordered[i].x - ordered[i - 1].x;
    if (gap > bestGap) {
      bestGap = gap;
      split = ordered[i].x;
    }
  }
  if (bestGap < pageWidth * COLUMN_GAP) return false;
  const left = lines.filter((line) => line.x < split);
  const right = lines.filter((line) => line.x >= split);
  if (left.length < 2 || right.length < 2) return false;
  const boundary = split - bestGap / 2;
  const spanning = lines.filter((line) => line.x < boundary - 4 && line.x + line.width > boundary + 4);
  return spanning.length <= lines.length * 0.25;
}

function listMatch(text: string): { kind: 'ul' | 'ol'; prefix: number } | null {
  const tight = text.match(/^[•·\u2022\u00B7\u2013\u2014]\s*(.+)$/);
  if (tight && tight[1].trim()) return { kind: 'ul', prefix: text.length - tight[1].length };
  const loose = text.match(/^[-*]\s+(.+)$/);
  if (loose && loose[1].trim()) return { kind: 'ul', prefix: text.length - loose[1].length };
  const numbered = text.match(/^\d{1,3}[.)]\s+(.+)$/);
  if (numbered && numbered[1].trim()) return { kind: 'ol', prefix: text.length - numbered[1].length };
  return null;
}

function stripPrefix(runs: Run[], prefix: number): Run[] {
  const copy = runs.map((run) => ({ ...run }));
  let left = prefix;
  while (copy.length > 0 && left > 0) {
    if (copy[0].text.length <= left) {
      left -= copy[0].text.length;
      copy.shift();
    } else {
      copy[0] = { ...copy[0], text: copy[0].text.slice(left) };
      left = 0;
    }
  }
  if (copy[0]) copy[0] = { ...copy[0], text: copy[0].text.trimStart() };
  return copy.filter((run) => run.text.length > 0);
}

function trimRuns(runs: Run[]): Run[] {
  const copy = runs.map((run) => ({ ...run }));
  if (copy.length === 0) return copy;
  copy[0] = { ...copy[0], text: copy[0].text.trimStart() };
  const last = copy.length - 1;
  copy[last] = { ...copy[last], text: copy[last].text.trimEnd() };
  return copy.filter((run) => run.text.length > 0);
}

function joinRuns(left: Run[], right: Run[]): Run[] {
  const runs = left.map((run) => ({ ...run }));
  const next = right.map((run) => ({ ...run }));
  if (runs.length === 0) return next;
  if (next.length === 0) return runs;
  const last = runs[runs.length - 1];
  const first = next[0];
  if (!last.text.endsWith(' ') && !first.text.startsWith(' ')) {
    if (last.bold === first.bold && last.italic === first.italic) last.text += ' ';
    else runs.push({ text: ' ', bold: false, italic: false });
  }
  const tail = runs[runs.length - 1];
  if (tail.bold === next[0].bold && tail.italic === next[0].italic) {
    tail.text += next[0].text;
    next.shift();
  }
  return runs.concat(next);
}

function renderRuns(runs: Run[]): string {
  let html = '';
  for (const run of runs) {
    if (!run.text) continue;
    let piece = escapeHtml(run.text);
    if (run.italic) piece = `<em>${piece}</em>`;
    if (run.bold) piece = `<strong>${piece}</strong>`;
    html += piece;
  }
  return html;
}

function isHeading(line: AssembledLine, bodySize: number, blockWidth: number): boolean {
  if (!(bodySize > 0) || line.height < bodySize * HEADING_RATIO) return false;
  const short = line.text.length <= 80;
  const narrow = blockWidth > 0 && line.width <= blockWidth * 0.7;
  return short || narrow;
}

function headingLevel(line: AssembledLine, bodySize: number): 1 | 2 {
  return line.height >= bodySize * H1_RATIO ? 1 : 2;
}

function assembleLines(fragments: Fragment[]): AssembledLine[] {
  const sorted = [...fragments].sort((a, b) => b.y - a.y);
  const groups: LineGroup[] = [];
  for (const frag of sorted) {
    const tol = Math.max(2, frag.height * 0.35);
    const match = groups.find((line) => Math.abs(line.y - frag.y) <= tol);
    if (match) {
      match.fragments.push(frag);
      if (frag.height > match.height) match.height = frag.height;
    } else {
      groups.push({ y: frag.y, height: frag.height || 12, fragments: [frag] });
    }
  }
  groups.sort((a, b) => b.y - a.y);

  const lines: AssembledLine[] = [];
  for (const group of groups) {
    group.fragments.sort((a, b) => a.x - b.x);
    const runs: Run[] = [];
    const append = (text: string, bold: boolean, italic: boolean) => {
      if (!text) return;
      const last = runs[runs.length - 1];
      if (last && last.bold === bold && last.italic === italic) last.text += text;
      else runs.push({ text, bold, italic });
    };
    for (let i = 0; i < group.fragments.length; i++) {
      const frag = group.fragments[i];
      if (i > 0) {
        const prev = group.fragments[i - 1];
        const gap = frag.x - (prev.x + prev.width);
        const acc = runs.map((run) => run.text).join('');
        if (!acc.endsWith(' ') && !frag.str.startsWith(' ') && (gap > 1 || prev.width === 0)) {
          append(' ', frag.bold, frag.italic);
        }
      }
      append(frag.str, frag.bold, frag.italic);
    }
    const trimmed = trimRuns(runs);
    const text = trimmed.map((run) => run.text).join('').trim();
    if (!text) continue;
    const minX = Math.min(...group.fragments.map((frag) => frag.x));
    const maxX = Math.max(...group.fragments.map((frag) => frag.x + frag.width));
    lines.push({
      runs: trimmed,
      text,
      y: group.y,
      height: group.height || 12,
      x: minX,
      width: Math.max(0, maxX - minX),
      heights: group.fragments.map((frag) => frag.height || 12),
    });
  }
  return lines;
}

function buildBlocks(lines: AssembledLine[], images: PageImage[]): Block[] {
  const bodySize = median(lines.flatMap((line) => line.heights));
  const blockWidth = lines.reduce((max, line) => Math.max(max, line.width), 0);
  const flow: FlowItem[] = [
    ...lines.map((line) => ({ y: line.y, kind: 'line' as const, line })),
    ...images.map((image) => ({ y: image.y, kind: 'img' as const, src: image.src })),
  ];
  flow.sort((a, b) => b.y - a.y);

  const blocks: Block[] = [];
  let index = 0;
  const classify = (line: AssembledLine): 'h' | 'ul' | 'ol' | 'p' => {
    if (listMatch(line.text)) return listMatch(line.text)!.kind;
    if (isHeading(line, bodySize, blockWidth)) return 'h';
    return 'p';
  };

  while (index < flow.length) {
    const item = flow[index];
    if (item.kind === 'img' && item.src) {
      blocks.push({ type: 'img', src: item.src });
      index += 1;
      continue;
    }
    const line = item.line;
    if (!line) {
      index += 1;
      continue;
    }
    const kind = classify(line);
    if (kind === 'h') {
      blocks.push({ type: 'h', level: headingLevel(line, bodySize), runs: line.runs });
      index += 1;
      continue;
    }
    if (kind === 'ul' || kind === 'ol') {
      const items: Run[][] = [];
      while (index < flow.length && flow[index].kind === 'line' && flow[index].line && classify(flow[index].line!) === kind) {
        const current = flow[index].line!;
        const match = listMatch(current.text);
        const runs = match ? stripPrefix(current.runs, match.prefix) : current.runs;
        if (runs.length > 0) items.push(runs);
        index += 1;
      }
      if (items.length > 0) blocks.push({ type: kind, items });
      continue;
    }

    let runs = line.runs.map((run) => ({ ...run }));
    let prev = line;
    index += 1;
    while (index < flow.length && flow[index].kind === 'line' && flow[index].line && classify(flow[index].line!) === 'p') {
      const curr = flow[index].line!;
      const gap = prev.y - curr.y;
      const refHeight = (prev.height + curr.height) / 2 || 12;
      if (gap > refHeight * 1.45) break;
      runs = joinRuns(runs, curr.runs);
      prev = curr;
      index += 1;
    }
    blocks.push({ type: 'p', runs });
  }
  return blocks;
}

function renderBlocks(blocks: Block[]): { html: string; paragraphsCount: number; blockCount: number } {
  const parts: string[] = [];
  let paragraphsCount = 0;
  for (const block of blocks) {
    if (block.type === 'p') {
      const inner = renderRuns(block.runs);
      if (!inner.trim()) continue;
      parts.push(`<p>${inner}</p>`);
      paragraphsCount += 1;
    } else if (block.type === 'h') {
      const inner = renderRuns(block.runs);
      if (!inner.trim()) continue;
      parts.push(`<h${block.level}>${inner}</h${block.level}>`);
    } else if (block.type === 'ul' || block.type === 'ol') {
      const items = block.items
        .map((runs) => renderRuns(runs))
        .filter((html) => html.trim().length > 0)
        .map((html) => `<li>${html}</li>`)
        .join('');
      if (!items) continue;
      parts.push(`<${block.type}>${items}</${block.type}>`);
    } else if (block.type === 'img') {
      parts.push(`<img src="${escapeHtml(block.src)}" alt="">`);
    }
  }
  return { html: parts.join(''), paragraphsCount, blockCount: parts.length };
}

function multiplyMatrix(current: number[], incoming: number[]): number[] {
  const [a1, b1, c1, d1, e1, f1] = current;
  const [a2, b2, c2, d2, e2, f2] = incoming;
  return [
    a1 * a2 + c1 * b2,
    b1 * a2 + d1 * b2,
    a1 * c2 + c1 * d2,
    b1 * c2 + d1 * d2,
    a1 * e2 + c1 * f2 + e1,
    b1 * e2 + d1 * f2 + f1,
  ];
}

function imageTopY(matrix: number[]): number {
  const yOf = (x: number, y: number) => matrix[1] * x + matrix[3] * y + matrix[5];
  return Math.max(yOf(0, 0), yOf(1, 0), yOf(0, 1), yOf(1, 1));
}

function resolveObj(bucket: any, name: string): Promise<any | null> {
  if (!bucket || typeof bucket.get !== 'function' || typeof name !== 'string') return Promise.resolve(null);
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value: any) => {
      if (settled) return;
      settled = true;
      resolve(value ?? null);
    };
    const timer = setTimeout(() => finish(null), 2000);
    try {
      bucket.get(name, (value: any) => {
        clearTimeout(timer);
        finish(value);
      });
    } catch {
      clearTimeout(timer);
      finish(null);
    }
  });
}

function toRgba(data: Uint8Array, width: number, height: number, kind: number): Uint8Array | null {
  const pixels = width * height;
  if (!pixels || pixels > 8_000_000) return null;
  const rgbaKind = (pdfjsLib as any).ImageKind?.RGBA_32BPP;
  const rgbKind = (pdfjsLib as any).ImageKind?.RGB_24BPP;
  if (kind === rgbaKind || data.length === pixels * 4) {
    if (data.length < pixels * 4) return null;
    return data.length === pixels * 4 ? data : data.subarray(0, pixels * 4);
  }
  if (kind === rgbKind || data.length === pixels * 3) {
    if (data.length < pixels * 3) return null;
    const rgba = new Uint8Array(pixels * 4);
    for (let i = 0; i < pixels; i++) {
      const src = i * 3;
      const dest = i * 4;
      rgba[dest] = data[src];
      rgba[dest + 1] = data[src + 1];
      rgba[dest + 2] = data[src + 2];
      rgba[dest + 3] = 255;
    }
    return rgba;
  }
  return null;
}

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc ^= bytes[i];
    for (let bit = 0; bit < 8; bit++) {
      crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function adler32(bytes: Uint8Array): number {
  let a = 1;
  let b = 0;
  for (let i = 0; i < bytes.length; i++) {
    a = (a + bytes[i]) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
}

function concatBytes(parts: Uint8Array[]): Uint8Array {
  const length = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out[4] = type.charCodeAt(0);
  out[5] = type.charCodeAt(1);
  out[6] = type.charCodeAt(2);
  out[7] = type.charCodeAt(3);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

function zlibStore(raw: Uint8Array): Uint8Array {
  const parts: Uint8Array[] = [new Uint8Array([0x78, 0x01])];
  let offset = 0;
  if (raw.length === 0) {
    parts.push(new Uint8Array([0x01, 0x00, 0x00, 0xff, 0xff]));
  }
  while (offset < raw.length) {
    const len = Math.min(65535, raw.length - offset);
    const last = offset + len >= raw.length;
    const block = new Uint8Array(5 + len);
    block[0] = last ? 0x01 : 0x00;
    block[1] = len & 255;
    block[2] = (len >> 8) & 255;
    const nlen = len ^ 0xffff;
    block[3] = nlen & 255;
    block[4] = (nlen >> 8) & 255;
    block.set(raw.subarray(offset, offset + len), 5);
    parts.push(block);
    offset += len;
  }
  const tail = new Uint8Array(4);
  new DataView(tail.buffer).setUint32(0, adler32(raw));
  parts.push(tail);
  return concatBytes(parts);
}

function encodePng(width: number, height: number, rgba: Uint8Array): Uint8Array {
  const stride = width * 4;
  const raw = new Uint8Array((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const dest = y * (stride + 1);
    raw[dest] = 0;
    raw.set(rgba.subarray(y * stride, (y + 1) * stride), dest + 1);
  }
  const ihdr = new Uint8Array(13);
  const view = new DataView(ihdr.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const signature = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  return concatBytes([signature, pngChunk('IHDR', ihdr), pngChunk('IDAT', zlibStore(raw)), pngChunk('IEND', new Uint8Array())]);
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function bitmapToDataUri(obj: any): string | null {
  const width = obj?.width;
  const height = obj?.height;
  const source = obj?.data;
  if (!width || !height || !source) return null;
  const data = source instanceof Uint8Array ? source : new Uint8Array(source);
  const rgba = toRgba(data, width, height, obj.kind);
  if (!rgba) return null;
  return `data:image/png;base64,${bytesToBase64(encodePng(width, height, rgba))}`;
}

async function imageObject(page: any, arg: any): Promise<any | null> {
  if (arg && typeof arg === 'object' && !Array.isArray(arg) && arg.data && arg.width) return arg;
  const list = Array.isArray(arg) ? arg : [arg];
  const first = list[0];
  if (first && typeof first === 'object' && first.data && first.width) return first;
  if (typeof first !== 'string') return null;
  const fromPage = await resolveObj(page.objs, first);
  if (fromPage?.data) return fromPage;
  return resolveObj(page.commonObjs, first);
}

async function extractPageImages(page: any): Promise<{ images: PageImage[]; skipped: number }> {
  const images: PageImage[] = [];
  let skipped = 0;
  let opList: { fnArray: number[]; argsArray: any[] };
  try {
    opList = await page.getOperatorList();
  } catch (err) {
    if (!(globalThis as any).__folioImgLogged) {
      (globalThis as any).__folioImgLogged = true;
      console.log('OP LIST ERR', err);
    }
    return { images, skipped };
  }
  const ops = (pdfjsLib as any).OPS;
  let ctm = [1, 0, 0, 1, 0, 0];
  const stack: number[][] = [];
  const paintOps = new Set([ops.paintImageXObject, ops.paintInlineImageXObject, ops.paintImageXObjectRepeat]);
  const skipOps = new Set([
    ops.paintImageMaskXObject,
    ops.paintImageMaskXObjectGroup,
    ops.paintImageMaskXObjectRepeat,
    ops.paintSolidColorImageMask,
    ops.paintInlineImageXObjectGroup,
  ]);

  for (let i = 0; i < opList.fnArray.length; i++) {
    const fn = opList.fnArray[i];
    const arg = opList.argsArray[i];
    if (fn === ops.save) {
      stack.push(ctm.slice());
      continue;
    }
    if (fn === ops.restore) {
      ctm = stack.pop() ?? [1, 0, 0, 1, 0, 0];
      continue;
    }
    if (fn === ops.transform && Array.isArray(arg) && arg.length >= 6) {
      ctm = multiplyMatrix(ctm, arg.slice(0, 6).map((value: any) => Number(value) || 0));
      continue;
    }
    if (skipOps.has(fn)) {
      skipped += 1;
      continue;
    }
    if (!paintOps.has(fn)) continue;
    try {
      const obj = await imageObject(page, arg);
      const src = obj ? bitmapToDataUri(obj) : null;
      if (!src) {
        skipped += 1;
        continue;
      }
      images.push({ src, y: imageTopY(ctm) });
    } catch {
      skipped += 1;
    }
  }
  return { images, skipped };
}

/**
 * Pure function over PDF bytes.
 * Digital text becomes headings, lists, and paragraphs. Raster images are placed by vertical position.
 * Repeated running headers, footers, and page numbers are left out. Tables and column order are not reconstructed.
 */
export async function extractTextFromPdf(pdfBytes: Uint8Array): Promise<ExtractResult> {
  ensureMapUpsert();
  if (!pdfBytes || pdfBytes.length === 0) {
    throw new Error('This PDF is protected or unreadable');
  }

  let doc: any;
  try {
    const loadingTask = pdfjsLib.getDocument({
      data: pdfBytes.slice(),
      useSystemFonts: true,
    });
    doc = await loadingTask.promise;
  } catch {
    throw new Error('This PDF is protected or unreadable');
  }

  const numPages = doc.numPages || 0;
  if (numPages === 0) return emptyResult();

  const pages: PageModel[] = [];
  const skippedPages: number[] = [];
  let skippedImageCount = 0;
  let pageSetup: PdfPageSetupHint | null = null;
  let pageSetupKnown = true;

  for (let pageNum = 1; pageNum <= numPages; pageNum++) {
    let page: any;
    try {
      page = await doc.getPage(pageNum);
    } catch {
      skippedPages.push(pageNum);
      pageSetupKnown = false;
      continue;
    }

    const view = page.getViewport({ scale: 1 });
    const matched = matchPage(view.width, view.height);
    if (!matched) pageSetupKnown = false;
    else if (!pageSetup) pageSetup = matched;
    else if (pageSetup.size !== matched.size || pageSetup.orientation !== matched.orientation) pageSetupKnown = false;

    let images: PageImage[] = [];
    try {
      const extracted = await extractPageImages(page);
      images = extracted.images;
      skippedImageCount += extracted.skipped;
    } catch {
      images = [];
    }

    const fontCache = new Map<string, Promise<{ bold: boolean; italic: boolean }>>();
    let fragments: Fragment[] = [];
    try {
      const content = await page.getTextContent();
      const items = (content.items || []) as any[];
      for (const item of items) {
        if (!item || typeof item.str !== 'string' || item.str.length === 0) continue;
        const marks = await marksForFont(page, item.fontName || '', fontCache);
        const height = item.height || (item.transform ? Math.abs(item.transform[3]) : 12);
        fragments.push({
          str: item.str,
          x: item.transform ? item.transform[4] : 0,
          y: item.transform ? item.transform[5] : 0,
          width: item.width || 0,
          height: height || 12,
          bold: marks.bold,
          italic: marks.italic,
        });
      }
    } catch {
      fragments = [];
    }

    const lines = fragments.length > 0 ? assembleLines(fragments) : [];
    if (lines.length === 0 && images.length === 0) {
      skippedPages.push(pageNum);
      continue;
    }
    pages.push({
      pageNum,
      width: view.width,
      height: view.height,
      lines,
      images,
    });
  }

  const bandCounts = new Map<string, number>();
  for (const page of pages) {
    const seen = new Set<string>();
    for (const line of page.lines) {
      if (!inBand(line, page.height)) continue;
      const key = normalizeChrome(line.text);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      bandCounts.set(key, (bandCounts.get(key) || 0) + 1);
    }
  }
  const repeated = new Set(
    [...bandCounts.entries()].filter(([, count]) => count >= 2).map(([key]) => key),
  );

  let droppedChromeCount = 0;
  const columnPages: number[] = [];
  const blocks: Block[] = [];

  for (const page of pages) {
    const kept: AssembledLine[] = [];
    for (const line of page.lines) {
      const key = normalizeChrome(line.text);
      const drop = inBand(line, page.height) && (repeated.has(key) || /^\d{1,4}$/.test(key));
      if (drop) {
        droppedChromeCount += 1;
        continue;
      }
      kept.push(line);
    }
    if (kept.length === 0 && page.images.length === 0) {
      skippedPages.push(page.pageNum);
      continue;
    }
    if (looksLikeColumns(kept, page.width)) columnPages.push(page.pageNum);
    blocks.push(...buildBlocks(kept, page.images));
  }

  skippedPages.sort((a, b) => a - b);
  const rendered = renderBlocks(blocks);
  return {
    html: rendered.html,
    skippedPages,
    paragraphsCount: rendered.paragraphsCount,
    blockCount: rendered.blockCount,
    imageCount: blocks.filter((block) => block.type === 'img').length,
    skippedImageCount,
    droppedChromeCount,
    columnPages,
    pageSetup: pageSetupKnown ? pageSetup : null,
  };
}
