/**
 * Safe facade over the active editor, shared by the AI assistant and by
 * plugins/macros. It exposes plain data and a small set of edits; it never
 * hands out the DOM, editor instances, or Tauri APIs.
 *
 * Every write is one undoable step in the editor that receives it:
 * - documents: one Tiptap transaction (history groups it as one step);
 * - spreadsheets: FortuneSheet API calls (setCellValue / setCellValuesByRange);
 * - presentations: one SlideEditor history snapshot.
 */
import type { JSONContent } from '@tiptap/core';
import type { EditorState, PresentationModel, Slide, SlideElement } from '../types';

export type FacadeKind = 'document' | 'spreadsheet' | 'presentation' | 'pdf' | 'image' | 'none';

export interface DocumentSelectionInfo {
  from: number;
  to: number;
  text: string;
  empty: boolean;
}

export interface SheetCellInfo {
  row: number;
  column: number;
  address: string;
  value: string;
  formula: string | null;
}

export interface SheetSelectionInfo {
  sheetName: string;
  range: string;
  row: number;
  column: number;
  rows: number;
  columns: number;
  values: string[][];
}

export interface SheetWrite {
  row: number;
  column: number;
  value: string | number | null;
}

export interface SlideSummary {
  index: number;
  title: string;
  texts: string[];
  notes: string;
}

export interface NewSlideSpec {
  title: string;
  bullets?: string[];
  notes?: string;
}

export interface EditorHost {
  getActiveTab(): EditorState | null;
  getDocumentEditor(): any | null;
  getWorkbook(): any | null;
  getSlides(): { presentation: PresentationModel | null; index: number; apply: ((next: PresentationModel) => boolean) | null };
  /** Replaces the active tab content from tab state (fallback when no live editor). One undo step via remount. */
  replaceActiveContent(partial: Partial<EditorState>): void;
  notify?(message: string): void;
}

export function columnLabel(index: number): string {
  let n = index + 1;
  let label = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    label = String.fromCharCode(65 + rem) + label;
    n = Math.floor((n - 1) / 26);
  }
  return label;
}

export function cellAddress(row: number, column: number): string {
  return columnLabel(column) + (row + 1);
}

/** Parses A1 or A1:B3 (optionally with $) into zero-based bounds. */
export function parseRange(ref: string): { r0: number; c0: number; r1: number; c1: number } | null {
  const m = ref.trim().toUpperCase().match(/^\$?([A-Z]+)\$?(\d+)(?::\$?([A-Z]+)\$?(\d+))?$/);
  if (!m) return null;
  const col = (letters: string) => letters.split('').reduce((acc, ch) => acc * 26 + (ch.charCodeAt(0) - 64), 0) - 1;
  const r0 = Number(m[2]) - 1;
  const c0 = col(m[1]);
  const r1 = m[4] ? Number(m[4]) - 1 : r0;
  const c1 = m[3] ? col(m[3]) : c0;
  return { r0: Math.min(r0, r1), c0: Math.min(c0, c1), r1: Math.max(r0, r1), c1: Math.max(c0, c1) };
}

export function textToDocumentContent(text: string): JSONContent[] {
  const paragraphs = text.replace(/\r\n?/g, '\n').split('\n');
  return paragraphs.map((line) => ({
    type: 'paragraph',
    content: line ? [{ type: 'text', text: line }] : [],
  }));
}

function cellText(cell: any): string {
  if (cell == null) return '';
  if (typeof cell !== 'object') return String(cell);
  if (cell.m != null) return String(cell.m);
  if (cell.v != null) return String(cell.v);
  return '';
}

function activeSheetOf(sheets: any[] | undefined | null): any | null {
  if (!sheets || sheets.length === 0) return null;
  return sheets.find((s) => s && s.status === 1) || sheets[0];
}

function sheetMatrix(sheet: any): any[][] {
  if (!sheet) return [];
  if (Array.isArray(sheet.data) && sheet.data.length) return sheet.data;
  if (Array.isArray(sheet.celldata)) {
    const matrix: any[][] = [];
    for (const item of sheet.celldata) {
      if (!matrix[item.r]) matrix[item.r] = [];
      matrix[item.r][item.c] = item.v;
    }
    return matrix;
  }
  return [];
}

export function slideTitle(slide: Slide): string {
  if (slide.title) return slide.title;
  const first = slide.elements.find((el) => el.type === 'text' && (el.text || el.paragraphs?.length));
  return first ? elementText(first).split('\n')[0] : '';
}

export function elementText(el: SlideElement): string {
  if (el.text) return el.text;
  if (el.paragraphs?.length) return el.paragraphs.map((p: any) => (p.runs || []).map((r: any) => r.text || '').join('') || p.text || '').join('\n');
  if (el.rows?.length) return el.rows.map((row) => row.join('\t')).join('\n');
  return '';
}

let slideSeq = 0;
export function buildSlide(spec: NewSlideSpec): Slide {
  slideSeq += 1;
  const ts = Date.now().toString(36) + '_' + slideSeq;
  const bullets = (spec.bullets || []).filter((b) => b.trim().length > 0);
  const elements: SlideElement[] = [
    {
      id: 'elem_' + ts + '_title',
      type: 'text',
      x: 8,
      y: 8,
      width: 84,
      height: 14,
      text: spec.title,
      fontSize: 36,
      bold: true,
      align: 'left',
      color: '#1e2022',
    },
  ];
  if (bullets.length) {
    elements.push({
      id: 'elem_' + ts + '_content',
      type: 'text',
      x: 8,
      y: 26,
      width: 84,
      height: 64,
      text: bullets.map((b) => '• ' + b.replace(/^[•\-*]\s*/, '')).join('\n'),
      fontSize: 22,
      align: 'left',
      color: '#1e2022',
    });
  }
  const slide: Slide = { id: 'slide_' + ts, title: spec.title, elements };
  if (spec.notes) slide.notes = spec.notes;
  return slide;
}

export class EditorFacade {
  constructor(private host: EditorHost) {}

  kind(): FacadeKind {
    const tab = this.host.getActiveTab();
    return tab ? (tab.kind as FacadeKind) : 'none';
  }

  activeInfo(): { kind: FacadeKind; fileName: string } {
    const tab = this.host.getActiveTab();
    return { kind: tab ? (tab.kind as FacadeKind) : 'none', fileName: tab?.fileName || '' };
  }

  notify(message: string): void {
    this.host.notify?.(message);
  }

  // ---- documents -------------------------------------------------------

  private doc(): any {
    if (this.kind() !== 'document') throw new Error('The active tab is not a document.');
    const editor = this.host.getDocumentEditor();
    if (!editor || editor.isDestroyed) throw new Error('The document editor is not ready.');
    return editor;
  }

  documentText(): string {
    if (this.kind() !== 'document') throw new Error('The active tab is not a document.');
    const editor = this.host.getDocumentEditor();
    if (editor && !editor.isDestroyed) return editor.getText({ blockSeparator: '\n' });
    return jsonText(this.host.getActiveTab()?.documentContent);
  }

  documentSelection(): DocumentSelectionInfo {
    const editor = this.doc();
    const { from, to, empty } = editor.state.selection;
    return { from, to, text: editor.state.doc.textBetween(from, to, '\n', '\n'), empty };
  }

  /** Replaces the selection (or inserts at the cursor) as one undo step. */
  replaceDocumentSelection(text: string, range?: { from: number; to: number }): void {
    const editor = this.doc();
    const sel = range || editor.state.selection;
    const size = editor.state.doc.content.size;
    const from = Math.max(0, Math.min(sel.from, size));
    const to = Math.max(from, Math.min(sel.to, size));
    const lines = text.replace(/\r\n?/g, '\n').split('\n');
    if (lines.length === 1) {
      const chain = editor.chain().focus();
      if (lines[0]) chain.insertContentAt({ from, to }, lines[0]).run();
      else chain.deleteRange({ from, to }).run();
      return;
    }
    editor.chain().focus().insertContentAt({ from, to }, textToDocumentContent(text)).run();
  }

  insertDocumentText(text: string): void {
    const editor = this.doc();
    const { to } = editor.state.selection;
    this.replaceDocumentSelection(text, { from: to, to });
  }

  appendDocumentText(text: string): void {
    const editor = this.doc();
    const end = editor.state.doc.content.size;
    // Insert before the closing of the last block when possible.
    const last = editor.state.doc.lastChild;
    const pos = last ? end - 1 : end;
    const prefix = editor.getText().trim() ? '\n' : '';
    const lines = (prefix + text).replace(/\r\n?/g, '\n').split('\n');
    if (lines.length === 1) {
      editor.chain().focus().insertContentAt(pos, lines[0]).run();
      return;
    }
    editor.chain().focus().insertContentAt(pos, textToDocumentContent(lines.join('\n'))).run();
  }

  /** Replaces the whole document body as one undo step. */
  replaceDocumentText(text: string): void {
    const editor = this.doc();
    editor.chain().focus().setContent({ type: 'doc', content: textToDocumentContent(text) }).run();
  }

  // ---- spreadsheets ----------------------------------------------------

  private sheets(): any[] {
    const tab = this.host.getActiveTab();
    if (!tab || tab.kind !== 'spreadsheet') throw new Error('The active tab is not a spreadsheet.');
    const api = this.host.getWorkbook();
    try {
      const live = api?.getAllSheets?.();
      if (Array.isArray(live) && live.length) return live;
    } catch {
      // fall back to tab state
    }
    return tab.spreadsheetData || [];
  }

  private workbook(): any {
    this.sheets();
    const api = this.host.getWorkbook();
    if (!api) throw new Error('The spreadsheet is not ready.');
    return api;
  }

  sheetNames(): string[] {
    return this.sheets().map((s) => String(s.name || ''));
  }

  sheetCell(row: number, column: number): SheetCellInfo {
    const sheet = activeSheetOf(this.sheets());
    const cell = sheetMatrix(sheet)[row]?.[column];
    return {
      row,
      column,
      address: cellAddress(row, column),
      value: cellText(cell),
      formula: cell && typeof cell === 'object' && cell.f ? String(cell.f) : null,
    };
  }

  sheetSelection(): SheetSelectionInfo {
    const sheets = this.sheets();
    const sheet = activeSheetOf(sheets);
    let bounds = { r0: 0, c0: 0, r1: 0, c1: 0 };
    const api = this.host.getWorkbook();
    try {
      const sel = api?.getSelection?.()?.[0];
      // FortuneSheet can report a null end for a single-cell selection.
      const rows = (sel?.row || []).filter((n: unknown) => Number.isInteger(n) && (n as number) >= 0) as number[];
      const cols = (sel?.column || []).filter((n: unknown) => Number.isInteger(n) && (n as number) >= 0) as number[];
      if (rows.length && cols.length) {
        bounds = {
          r0: Math.min(...rows),
          r1: Math.max(...rows),
          c0: Math.min(...cols),
          c1: Math.max(...cols),
        };
      }
    } catch {
      // keep default
    }
    const matrix = sheetMatrix(sheet);
    const values: string[][] = [];
    for (let r = bounds.r0; r <= bounds.r1; r += 1) {
      const row: string[] = [];
      for (let c = bounds.c0; c <= bounds.c1; c += 1) row.push(cellText(matrix[r]?.[c]));
      values.push(row);
    }
    const start = cellAddress(bounds.r0, bounds.c0);
    const end = cellAddress(bounds.r1, bounds.c1);
    return {
      sheetName: String(sheet?.name || ''),
      range: start === end ? start : start + ':' + end,
      row: bounds.r0,
      column: bounds.c0,
      rows: bounds.r1 - bounds.r0 + 1,
      columns: bounds.c1 - bounds.c0 + 1,
      values,
    };
  }

  /** Used cells of the active sheet as TSV, limited in size. */
  sheetText(maxRows = 200, maxCols = 40): string {
    const sheet = activeSheetOf(this.sheets());
    const matrix = sheetMatrix(sheet);
    const lines: string[] = [];
    for (let r = 0; r < Math.min(matrix.length, maxRows); r += 1) {
      const row = matrix[r] || [];
      const cells: string[] = [];
      for (let c = 0; c < Math.min(row.length, maxCols); c += 1) {
        const cell = row[c];
        const f = cell && typeof cell === 'object' && cell.f ? String(cell.f) : '';
        cells.push(f ? f + ' [' + cellText(cell) + ']' : cellText(cell));
      }
      lines.push(cells.join('\t'));
    }
    return lines.join('\n').replace(/\n+$/, '');
  }

  sheetRangeValues(ref: string): string[][] {
    const bounds = parseRange(ref);
    if (!bounds) throw new Error('Invalid range: ' + ref);
    const matrix = sheetMatrix(activeSheetOf(this.sheets()));
    const out: string[][] = [];
    for (let r = bounds.r0; r <= bounds.r1; r += 1) {
      const row: string[] = [];
      for (let c = bounds.c0; c <= bounds.c1; c += 1) row.push(cellText(matrix[r]?.[c]));
      out.push(row);
    }
    return out;
  }

  private cellPayload(value: string | number | null): any {
    if (value == null || value === '') return null;
    if (typeof value === 'number') return { v: value, m: String(value) };
    const text = String(value);
    if (text.startsWith('=')) return text;
    if (/^-?\d+(\.\d+)?$/.test(text.trim())) return { v: Number(text), m: text.trim() };
    return { v: text, m: text };
  }

  setSheetCell(row: number, column: number, value: string | number | null): void {
    if (!Number.isInteger(row) || !Number.isInteger(column) || row < 0 || column < 0) throw new Error('Invalid cell position.');
    const api = this.workbook();
    api.setCellValue(row, column, this.cellPayload(value));
  }

  /** Writes several cells as one undo step when the workbook supports batching. */
  setSheetCells(writes: SheetWrite[]): void {
    if (!writes.length) return;
    const api = this.workbook();
    if (writes.length > 1 && typeof api.batchCallApis === 'function') {
      api.batchCallApis(writes.map((w) => ({ name: 'setCellValue', args: [w.row, w.column, this.cellPayload(w.value)] })));
      return;
    }
    for (const w of writes) api.setCellValue(w.row, w.column, this.cellPayload(w.value));
  }

  setSheetRange(ref: string, values: (string | number | null)[][]): void {
    const bounds = parseRange(ref);
    if (!bounds) throw new Error('Invalid range: ' + ref);
    const api = this.workbook();
    const data = values.map((row) => row.map((v) => this.cellPayload(v)));
    api.setCellValuesByRange(data, { row: [bounds.r0, bounds.r1], column: [bounds.c0, bounds.c1] });
  }

  // ---- presentations ---------------------------------------------------

  private presentation(): { model: PresentationModel; index: number; apply: (next: PresentationModel) => boolean } {
    const tab = this.host.getActiveTab();
    if (!tab || tab.kind !== 'presentation') throw new Error('The active tab is not a presentation.');
    const live = this.host.getSlides();
    const model = live.presentation || tab.presentationData || { title: tab.fileName, slides: [] };
    return { model, index: live.index, apply: live.apply || (() => false) };
  }

  slidesOutline(): SlideSummary[] {
    const { model } = this.presentation();
    return (model.slides || []).map((slide, index) => ({
      index,
      title: slideTitle(slide),
      texts: slide.elements.filter((el) => el.type !== 'image').map(elementText).filter(Boolean),
      notes: slide.notes || '',
    }));
  }

  activeSlideIndex(): number {
    return this.presentation().index;
  }

  /** Appends slides as one undo step. Returns the number added. */
  appendSlides(specs: NewSlideSpec[]): number {
    const { model, apply } = this.presentation();
    const added = specs.filter((s) => s && typeof s.title === 'string').map(buildSlide);
    if (!added.length) return 0;
    const next: PresentationModel = { ...model, slides: [...(model.slides || []), ...added] };
    if (!apply(next)) {
      this.host.replaceActiveContent({ presentationData: next });
    }
    return added.length;
  }

  // ---- context for AI --------------------------------------------------

  /** Plain-text view of the active file for AI context, capped. */
  contextText(limit = 12000): string {
    const kind = this.kind();
    let text = '';
    try {
      if (kind === 'document') text = this.documentText();
      else if (kind === 'spreadsheet') text = this.sheetText();
      else if (kind === 'presentation') {
        text = this.slidesOutline()
          .map((s) => 'Slide ' + (s.index + 1) + ': ' + s.title + '\n' + s.texts.join('\n') + (s.notes ? '\nNotes: ' + s.notes : ''))
          .join('\n\n');
      }
    } catch {
      text = '';
    }
    return text.length > limit ? text.slice(0, limit) + '\n…[truncated]' : text;
  }
}

function jsonText(node: JSONContent | undefined): string {
  if (!node) return '';
  if (node.type === 'text') return node.text || '';
  const inner = (node.content || []).map(jsonText).join('');
  return node.content && node.type !== 'paragraph' && node.type !== 'heading' ? inner : inner + '\n';
}
