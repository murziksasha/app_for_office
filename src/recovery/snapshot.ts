import type { DraftItem, EditorState } from '../types';
import { contentHash, bytesHash } from '../files/session';
import { draftContent, tabFromDraft } from '../files/tabs';

export const SNAPSHOT_VERSION = 1;

/** One recoverable copy of a dirty tab. */
export interface RecoverySnapshot {
  version: number;
  id: string;
  /** Window/session that wrote it, used to tell live windows from crashed ones. */
  owner: string;
  name: string;
  kind: EditorState['kind'];
  format: EditorState['format'];
  updatedAt: number;
  path?: string;
  cleanHash?: string;
  contentHash: string;
  diskStamp?: { modifiedMs: number; len: number } | null;
  importReport?: EditorState['importReport'];
  requiresSaveCopy?: boolean;
  metadata?: EditorState['metadata'];
  /** Document JSON, sheets (or {sheets, names}), or presentation model. */
  content?: unknown;
  /** PDF or picture bytes, base64. */
  bytesBase64?: string;
  /** True when this came from the older IndexedDB draft store. */
  legacyDraft?: boolean;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function base64ToBytes(text: string): Uint8Array {
  const binary = atob(text);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

export function isRecoverableKind(kind: EditorState['kind']): boolean {
  return kind === 'document' || kind === 'spreadsheet' || kind === 'presentation' || kind === 'pdf' || kind === 'image';
}

/** Hash of what a snapshot stores, so unchanged tabs are not rewritten. */
export function tabFingerprint(tab: EditorState): string {
  if (tab.kind === 'pdf') return bytesHash(tab.pdfData || new Uint8Array());
  if (tab.kind === 'image') return bytesHash(tab.imageData || new Uint8Array());
  return contentHash({ payload: draftContent(tab), name: tab.fileName, path: tab.filePath || null });
}

export function snapshotFromTab(tab: EditorState, owner: string, now = Date.now()): RecoverySnapshot | null {
  if (!tab.id || !isRecoverableKind(tab.kind)) return null;
  const snap: RecoverySnapshot = {
    version: SNAPSHOT_VERSION,
    id: tab.id,
    owner,
    name: tab.fileName,
    kind: tab.kind,
    format: tab.format,
    updatedAt: now,
    path: tab.filePath,
    cleanHash: tab.cleanHash,
    contentHash: tabFingerprint(tab),
    diskStamp: tab.diskStamp ?? null,
    importReport: tab.importReport ?? null,
    requiresSaveCopy: tab.requiresSaveCopy,
    metadata: tab.metadata,
  };
  if (tab.kind === 'pdf') snap.bytesBase64 = bytesToBase64(tab.pdfData || new Uint8Array());
  else if (tab.kind === 'image') snap.bytesBase64 = bytesToBase64(tab.imageData || new Uint8Array());
  else snap.content = draftContent(tab);
  return snap;
}

export function isRecoverySnapshot(value: unknown): value is RecoverySnapshot {
  if (!value || typeof value !== 'object') return false;
  const v = value as Partial<RecoverySnapshot>;
  return typeof v.id === 'string' && typeof v.kind === 'string' && typeof v.name === 'string';
}

/** Rebuilds a dirty tab from a snapshot. */
export function tabFromSnapshot(snap: RecoverySnapshot): EditorState {
  if (snap.kind === 'pdf' || snap.kind === 'image') {
    const bytes = snap.bytesBase64 ? base64ToBytes(snap.bytesBase64) : new Uint8Array();
    return {
      id: snap.id,
      kind: snap.kind,
      fileName: snap.name,
      format: snap.format,
      filePath: snap.path,
      isDirty: true,
      cleanHash: snap.cleanHash || '',
      diskStamp: snap.diskStamp,
      importReport: snap.importReport,
      requiresSaveCopy: snap.requiresSaveCopy,
      metadata: snap.metadata,
      pdfData: snap.kind === 'pdf' ? bytes : undefined,
      imageData: snap.kind === 'image' ? bytes : undefined,
    };
  }
  const draft: DraftItem = {
    id: snap.id,
    name: snap.name,
    kind: snap.kind,
    format: snap.format,
    content: snap.content,
    updatedAt: snap.updatedAt,
    path: snap.path,
    cleanHash: snap.cleanHash,
    diskStamp: snap.diskStamp,
    importReport: snap.importReport,
    requiresSaveCopy: snap.requiresSaveCopy,
  };
  const tab = tabFromDraft(draft);
  return { ...tab, isDirty: true, metadata: snap.metadata ?? tab.metadata };
}

/** Older drafts (IndexedDB `folio_draft_*`) shown as recovery entries. */
export function snapshotFromDraft(draft: DraftItem): RecoverySnapshot {
  return {
    version: 0,
    id: draft.id,
    owner: 'legacy',
    name: draft.name,
    kind: draft.kind,
    format: draft.format,
    updatedAt: draft.updatedAt,
    path: draft.path,
    cleanHash: draft.cleanHash,
    contentHash: '',
    diskStamp: draft.diskStamp,
    importReport: draft.importReport,
    requiresSaveCopy: draft.requiresSaveCopy,
    content: draft.content,
    legacyDraft: true,
  };
}

export function snapshotToDraft(snap: RecoverySnapshot): DraftItem {
  return {
    id: snap.id,
    name: snap.name,
    kind: snap.kind,
    format: snap.format,
    content: snap.content,
    updatedAt: snap.updatedAt,
    path: snap.path,
    cleanHash: snap.cleanHash,
    diskStamp: snap.diskStamp,
    importReport: snap.importReport,
    requiresSaveCopy: snap.requiresSaveCopy,
  };
}
