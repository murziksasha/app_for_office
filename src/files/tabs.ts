import { DocumentKind, DraftItem, EditorState, SupportedFormat } from '../types';
import type { DefinedName } from '../spreadsheet/names';
import { defaultDocumentModel } from '../document/model';
import { createEmptySheet } from '../spreadsheet/adapters';
import { createEmptySlide } from '../slides/pptxAdapter';
import { bytesHash, contentHash, nextFileName } from './session';
import { tinyPngBytes } from '../image/bytes';
export { nextFileName };

function binaryHash(kind: 'pdf' | 'image', data?: Uint8Array): string {
  if (!data || data.byteLength === 0) return kind === 'pdf' ? 'pdf-empty' : 'image-empty';
  return bytesHash(data);
}

export function editorPayload(
  state: Pick<EditorState, 'kind' | 'documentContent' | 'spreadsheetData' | 'presentationData' | 'spreadsheetNames'>
): unknown {
  if (state.kind === 'document') return state.documentContent ?? null;
  if (state.kind === 'spreadsheet') {
    const sheets = state.spreadsheetData ?? null;
    if (!state.spreadsheetNames?.length) return sheets;
    return { sheets, names: state.spreadsheetNames };
  }
  if (state.kind === 'presentation') return state.presentationData ?? null;
  return null;
}

export function sheetsFromDraft(content: unknown): { sheets?: any[]; names?: DefinedName[] } {
  if (Array.isArray(content)) return { sheets: content };
  if (content && typeof content === 'object' && Array.isArray((content as { sheets?: unknown }).sheets)) {
    const book = content as { sheets: any[]; names?: DefinedName[] };
    return { sheets: book.sheets, names: book.names };
  }
  return {};
}

export function newTabId(): string {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  return `tab_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

export function stampClean(state: EditorState, id = state.id || newTabId()): EditorState {
  if (state.kind === 'pdf' || state.kind === 'image') {
    const hash = binaryHash(state.kind, state.kind === 'pdf' ? state.pdfData : state.imageData);
    return { ...state, id, cleanHash: hash, contentHash: hash, isDirty: false };
  }
  const hash = contentHash(editorPayload(state));
  return { ...state, id, cleanHash: hash, contentHash: hash, isDirty: false };
}

export function applyEdit(state: EditorState, partial: Partial<EditorState>): EditorState {
  const next = { ...state, ...partial };
  if (next.kind === 'pdf' || next.kind === 'image') {
    const hash = binaryHash(next.kind, next.kind === 'pdf' ? next.pdfData : next.imageData);
    return { ...next, contentHash: hash, isDirty: hash !== (next.cleanHash || '') };
  }
  const hash = contentHash(editorPayload(next));
  return { ...next, contentHash: hash, isDirty: hash !== (next.cleanHash || '') };
}

/** A PDF result with no save path. Closing it asks before the bytes are dropped. */
export function dirtyPdfTab(fileName: string, pdfData: Uint8Array): EditorState {
  const bytes = new Uint8Array(pdfData);
  return {
    id: newTabId(),
    kind: 'pdf',
    fileName,
    format: 'pdf',
    pdfData: bytes,
    isDirty: true,
    cleanHash: '',
    contentHash: binaryHash('pdf', bytes),
  };
}

export function dirtyImageTab(fileName: string, imageData: Uint8Array, format: SupportedFormat): EditorState {
  const bytes = new Uint8Array(imageData);
  return {
    id: newTabId(),
    kind: 'image',
    fileName,
    format,
    imageData: bytes,
    isDirty: true,
    cleanHash: '',
    contentHash: binaryHash('image', bytes),
  };
}

function nextPictureName(openNames: string[]): string {
  const used = new Set(openNames.map((name) => name.toLowerCase()));
  let n = 1;
  while (used.has(`picture${n}.png`)) n += 1;
  return `Picture${n}.png`;
}

export function blankTab(kind: DocumentKind, openNames: string[]): EditorState {
  if (kind === 'image') {
    const imageData = tinyPngBytes();
    return stampClean({
      kind: 'image',
      fileName: nextPictureName(openNames),
      format: 'png',
      isDirty: false,
      imageData,
    });
  }
  const fileName = nextFileName(kind === 'pdf' ? 'document' : kind, openNames);
  const format: SupportedFormat = kind === 'spreadsheet' ? 'xlsx' : kind === 'presentation' ? 'pptx' : 'docx';
  const base: EditorState = {
    kind: kind === 'pdf' ? 'document' : kind,
    fileName,
    format,
    isDirty: false,
    documentContent: kind === 'document' || kind === 'pdf' ? defaultDocumentModel : undefined,
    spreadsheetData: kind === 'spreadsheet' ? [createEmptySheet('Sheet1')] : undefined,
    presentationData:
      kind === 'presentation'
        ? { title: fileName.replace(/\.pptx$/i, ''), slides: [createEmptySlide(1)] }
        : undefined,
  };
  return stampClean(base);
}

export function tabFromDraft(draft: DraftItem): EditorState {
  const base: EditorState = {
    id: draft.id || newTabId(),
    kind: draft.kind,
    fileName: draft.name,
    format: draft.format,
    filePath: draft.path,
    isDirty: true,
    cleanHash: draft.cleanHash || '',
    diskStamp: draft.diskStamp,
    importReport: draft.importReport,
    requiresSaveCopy: draft.requiresSaveCopy,
    documentContent: draft.kind === 'document' ? draft.content : undefined,
    spreadsheetData: draft.kind === 'spreadsheet' ? sheetsFromDraft(draft.content).sheets : undefined,
    spreadsheetNames: draft.kind === 'spreadsheet' ? sheetsFromDraft(draft.content).names : undefined,
    presentationData: draft.kind === 'presentation' ? draft.content : undefined,
  };
  const hash =
    base.kind === 'pdf' || base.kind === 'image'
      ? binaryHash(base.kind, base.kind === 'pdf' ? base.pdfData : base.imageData)
      : contentHash(editorPayload(base));
  const dirty = !draft.cleanHash || hash !== draft.cleanHash;
  return { ...base, contentHash: hash, isDirty: dirty };
}

export function draftContent(state: EditorState): unknown {
  return editorPayload(state);
}
