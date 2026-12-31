import JSZip from 'jszip';

/**
 * Lightweight text extraction for previews and content search.
 * Works the same on the main thread and inside a Web Worker (no DOM).
 */

export type ExtractKind = 'text' | 'docx' | 'xlsx' | 'pptx' | 'pdf' | 'odt' | 'unsupported';

export function extensionOfName(name: string): string {
  const base = name.split(/[\\/]/).pop() || name;
  const dot = base.lastIndexOf('.');
  return dot >= 0 ? base.slice(dot + 1).toLowerCase() : '';
}

export function extractKindOf(name: string): ExtractKind {
  const ext = extensionOfName(name);
  if (['txt', 'md', 'markdown', 'csv', 'tsv', 'json', 'xml', 'log', 'ini', 'yaml', 'yml', 'html', 'htm', 'rtf'].includes(ext)) return 'text';
  if (['docx', 'docm', 'tmdx', 'tmd'].includes(ext)) return 'docx';
  if (['xlsx', 'xlsm', 'pmdx', 'pmd'].includes(ext)) return 'xlsx';
  if (['pptx', 'pptm', 'prdx', 'prd'].includes(ext)) return 'pptx';
  if (ext === 'pdf') return 'pdf';
  if (ext === 'odt' || ext === 'ods' || ext === 'odp') return 'odt';
  return 'unsupported';
}

export function decodeEntities(text: string): string {
  return text
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => safeCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => safeCodePoint(parseInt(dec, 10)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&');
}

function safeCodePoint(code: number): string {
  try {
    return String.fromCodePoint(code);
  } catch {
    return '';
  }
}

export function decodeTextBytes(bytes: Uint8Array): string {
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes.subarray(2));
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes.subarray(2));
  let text = new TextDecoder('utf-8').decode(bytes);
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  return text;
}

/** WordprocessingML: paragraphs become lines, tabs and breaks are kept. */
export function docxXmlToText(xml: string): string {
  const withBreaks = xml
    .replace(/<w:tab\b[^>]*\/>/g, '\t')
    .replace(/<w:(?:br|cr)\b[^>]*\/>/g, '\n')
    .replace(/<\/w:p>/g, '\n')
    .replace(/<\/w:tc>/g, '\t')
    .replace(/<\/w:tr>/g, '\n');
  const pieces: string[] = [];
  const re = /<w:t\b[^>]*>([\s\S]*?)<\/w:t>|([\t\n])/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(withBreaks))) {
    pieces.push(m[1] !== undefined ? decodeEntities(m[1]) : m[2]);
  }
  return pieces.join('').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

function drawingMlToText(xml: string): string {
  const withBreaks = xml.replace(/<a:br\b[^>]*\/>/g, '\n').replace(/<\/a:p>/g, '\n');
  const pieces: string[] = [];
  const re = /<a:t\b[^>]*>([\s\S]*?)<\/a:t>|(\n)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(withBreaks))) {
    pieces.push(m[1] !== undefined ? decodeEntities(m[1]) : '\n');
  }
  return pieces.join('').replace(/\n{3,}/g, '\n\n').trim();
}

function odtXmlToText(xml: string): string {
  return decodeEntities(
    xml
      .replace(/<text:tab\b[^>]*\/>/g, '\t')
      .replace(/<text:line-break\b[^>]*\/>/g, '\n')
      .replace(/<\/text:(?:p|h)>/g, '\n')
      .replace(/<\/table:table-cell>/g, '\t')
      .replace(/<[^>]+>/g, ''),
  )
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function colIndex(ref: string): number {
  let n = 0;
  for (const ch of ref) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

function sharedStrings(xml: string): string[] {
  const out: string[] = [];
  const si = /<si\b[^>]*>([\s\S]*?)<\/si>|<si\b[^>]*\/>/g;
  let m: RegExpExecArray | null;
  while ((m = si.exec(xml))) {
    const inner = m[1] || '';
    let text = '';
    const t = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
    let tm: RegExpExecArray | null;
    while ((tm = t.exec(inner))) text += decodeEntities(tm[1]);
    out.push(text);
  }
  return out;
}

export function sheetXmlToRows(xml: string, strings: string[]): string[][] {
  const rows: string[][] = [];
  const rowRe = /<row\b[^>]*>([\s\S]*?)<\/row>/g;
  let rm: RegExpExecArray | null;
  while ((rm = rowRe.exec(xml))) {
    const cells: string[] = [];
    const cellRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
    let cm: RegExpExecArray | null;
    while ((cm = cellRe.exec(rm[1]))) {
      const attrs = cm[1] || '';
      const inner = cm[2] || '';
      const ref = /\br="([A-Z]+)\d+"/.exec(attrs)?.[1];
      const type = /\bt="([^"]+)"/.exec(attrs)?.[1];
      let value = '';
      if (type === 's') {
        const idx = Number(/<v>([\s\S]*?)<\/v>/.exec(inner)?.[1]);
        value = strings[idx] ?? '';
      } else if (type === 'inlineStr') {
        const t = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
        let tm: RegExpExecArray | null;
        while ((tm = t.exec(inner))) value += decodeEntities(tm[1]);
      } else {
        value = decodeEntities(/<v>([\s\S]*?)<\/v>/.exec(inner)?.[1] ?? '');
        if (type === 'b') value = value === '1' ? 'TRUE' : 'FALSE';
      }
      const col = ref ? colIndex(ref) : cells.length;
      while (cells.length < col) cells.push('');
      cells[col] = value;
    }
    rows.push(cells);
  }
  return rows;
}

export interface SheetPreview {
  name: string;
  rows: string[][];
}

export interface ExtractedDocument {
  kind: ExtractKind;
  text: string;
  /** pptx: one entry per slide. */
  slides?: string[];
  /** xlsx: rows per sheet (capped). */
  sheets?: SheetPreview[];
}

const MAX_PREVIEW_ROWS = 200;
const MAX_PREVIEW_COLS = 30;

async function zipText(zip: JSZip, path: string): Promise<string | null> {
  const file = zip.file(path);
  return file ? file.async('string') : null;
}

function numericSuffix(name: string): number {
  const m = /(\d+)\.xml$/.exec(name);
  return m ? Number(m[1]) : 0;
}

async function extractDocx(zip: JSZip): Promise<ExtractedDocument> {
  const main = (await zipText(zip, 'word/document.xml')) ?? (await zipText(zip, 'content.xml')) ?? '';
  const parts: string[] = [];
  const headers = Object.keys(zip.files).filter((n) => /^word\/header\d+\.xml$/.test(n)).sort();
  for (const h of headers) parts.push(docxXmlToText((await zipText(zip, h)) || ''));
  parts.push(docxXmlToText(main));
  const footers = Object.keys(zip.files).filter((n) => /^word\/footer\d+\.xml$/.test(n)).sort();
  for (const f of footers) parts.push(docxXmlToText((await zipText(zip, f)) || ''));
  return { kind: 'docx', text: parts.filter(Boolean).join('\n') };
}

async function extractPptx(zip: JSZip): Promise<ExtractedDocument> {
  const slideNames = Object.keys(zip.files)
    .filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n))
    .sort((a, b) => numericSuffix(a) - numericSuffix(b));
  const slides: string[] = [];
  for (const name of slideNames) slides.push(drawingMlToText((await zipText(zip, name)) || ''));
  const text = slides.map((s, i) => `${i + 1}. ${s}`).join('\n\n');
  return { kind: 'pptx', text, slides };
}

async function extractXlsx(zip: JSZip): Promise<ExtractedDocument> {
  const strings = sharedStrings((await zipText(zip, 'xl/sharedStrings.xml')) || '');
  const workbook = (await zipText(zip, 'xl/workbook.xml')) || '';
  const rels = (await zipText(zip, 'xl/_rels/workbook.xml.rels')) || '';
  const relMap = new Map<string, string>();
  const relRe = /<Relationship\b([^>]*)\/>/g;
  let r: RegExpExecArray | null;
  while ((r = relRe.exec(rels))) {
    const id = /\bId="([^"]+)"/.exec(r[1])?.[1];
    const target = /\bTarget="([^"]+)"/.exec(r[1])?.[1];
    if (id && target) relMap.set(id, target.replace(/^\/?xl\//, '').replace(/^\//, ''));
  }
  const sheetEntries: Array<{ name: string; path: string }> = [];
  const sheetRe = /<sheet\b([^>]*)\/>/g;
  let s: RegExpExecArray | null;
  while ((s = sheetRe.exec(workbook))) {
    const name = decodeEntities(/\bname="([^"]*)"/.exec(s[1])?.[1] || '');
    const rid = /\br:id="([^"]+)"/.exec(s[1])?.[1];
    const target = rid ? relMap.get(rid) : undefined;
    if (target) sheetEntries.push({ name, path: `xl/${target}` });
  }
  if (!sheetEntries.length) {
    Object.keys(zip.files)
      .filter((n) => /^xl\/worksheets\/sheet\d+\.xml$/.test(n))
      .sort((a, b) => numericSuffix(a) - numericSuffix(b))
      .forEach((path, i) => sheetEntries.push({ name: `Sheet${i + 1}`, path }));
  }
  const sheets: SheetPreview[] = [];
  for (const entry of sheetEntries) {
    const xml = (await zipText(zip, entry.path)) || '';
    const rows = sheetXmlToRows(xml, strings)
      .slice(0, MAX_PREVIEW_ROWS)
      .map((row) => row.slice(0, MAX_PREVIEW_COLS));
    sheets.push({ name: entry.name, rows });
  }
  const text = sheets
    .map((sheet) => `${sheet.name}\n${sheet.rows.map((row) => row.filter((c) => c !== '').join('\t')).join('\n')}`)
    .join('\n\n');
  return { kind: 'xlsx', text, sheets };
}

async function extractOdt(zip: JSZip): Promise<ExtractedDocument> {
  const xml = (await zipText(zip, 'content.xml')) || '';
  return { kind: 'odt', text: odtXmlToText(xml) };
}

type PdfExtractor = (bytes: Uint8Array) => Promise<string>;
let pdfExtractor: PdfExtractor | null = null;

/** Allows tests or hosts to override PDF extraction. */
export function setPdfTextExtractor(fn: PdfExtractor | null): void {
  pdfExtractor = fn;
}

async function defaultPdfText(bytes: Uint8Array): Promise<string> {
  const pdfjs = await import('pdfjs-dist');
  const task = pdfjs.getDocument({ data: bytes.slice(), useSystemFonts: true, isEvalSupported: false } as never);
  const doc = await task.promise;
  const pages: string[] = [];
  try {
    const limit = Math.min(doc.numPages, 500);
    for (let i = 1; i <= limit; i++) {
      const page = await doc.getPage(i);
      const content = await page.getTextContent();
      let line = '';
      for (const item of content.items as Array<{ str?: string; hasEOL?: boolean }>) {
        if (typeof item.str !== 'string') continue;
        line += item.str;
        line += item.hasEOL ? '\n' : ' ';
      }
      pages.push(line.replace(/[ \t]+\n/g, '\n').trim());
      page.cleanup();
    }
  } finally {
    await task.destroy();
  }
  return pages.join('\n\n');
}

export async function extractDocumentText(name: string, bytes: Uint8Array): Promise<ExtractedDocument> {
  const kind = extractKindOf(name);
  switch (kind) {
    case 'text': {
      let text = decodeTextBytes(bytes);
      const ext = extensionOfName(name);
      if (ext === 'html' || ext === 'htm') {
        text = decodeEntities(text.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, '').replace(/<\/?(?:p|div|br|li|h\d|tr)\b[^>]*>/gi, '\n').replace(/<[^>]+>/g, ''));
      }
      return { kind, text };
    }
    case 'docx':
      return extractDocx(await JSZip.loadAsync(bytes));
    case 'pptx':
      return extractPptx(await JSZip.loadAsync(bytes));
    case 'xlsx':
      return extractXlsx(await JSZip.loadAsync(bytes));
    case 'odt':
      return extractOdt(await JSZip.loadAsync(bytes));
    case 'pdf':
      return { kind, text: await (pdfExtractor ?? defaultPdfText)(bytes) };
    default:
      return { kind: 'unsupported', text: '' };
  }
}

export interface Snippet {
  snippet: string;
  /** Offset of the match inside the snippet. */
  offset: number;
  length: number;
}

export function findSnippet(text: string, query: string, caseSensitive = false, radius = 60): Snippet | null {
  if (!query) return null;
  const hay = caseSensitive ? text : text.toLocaleLowerCase();
  const needle = caseSensitive ? query : query.toLocaleLowerCase();
  const pos = hay.indexOf(needle);
  if (pos < 0) return null;
  const start = Math.max(0, pos - radius);
  const end = Math.min(text.length, pos + needle.length + radius);
  const body = text.slice(start, end).replace(/\s+/g, ' ');
  const lead = start > 0 ? '…' : '';
  const tail = end < text.length ? '…' : '';
  const before = text.slice(start, pos).replace(/\s+/g, ' ');
  return { snippet: `${lead}${body}${tail}`, offset: lead.length + before.length, length: needle.length };
}

export function countOccurrences(text: string, query: string, caseSensitive = false): number {
  if (!query) return 0;
  const hay = caseSensitive ? text : text.toLocaleLowerCase();
  const needle = caseSensitive ? query : query.toLocaleLowerCase();
  let count = 0;
  let pos = hay.indexOf(needle);
  while (pos >= 0 && count < 10000) {
    count++;
    pos = hay.indexOf(needle, pos + needle.length);
  }
  return count;
}
