import { get, set } from 'idb-keyval';
import type { EditorState, VersionSnapshot } from '../types';
import { getLocalAuthorName } from '../shell/author';
import { editorPayload } from './tabs';

const HISTORY_PREFIX = 'folio_history_';
const MAX_SNAPSHOTS_PER_FILE = 20;

export function historyKeyForTab(tab: Pick<EditorState, 'id' | 'filePath' | 'path' | 'fileName'>): string {
  const path = tab.filePath || tab.path;
  if (path) return `path:${path.replace(/\\/g, '/').toLowerCase()}`;
  if (tab.id) return `tab:${tab.id}`;
  return `name:${tab.fileName.toLowerCase()}`;
}

function clonePayload(value: unknown): unknown {
  if (value === undefined || value === null) return value;
  try {
    return structuredClone(value);
  } catch {
    return JSON.parse(JSON.stringify(value));
  }
}

export async function saveVersionSnapshot(
  tab: EditorState,
  summary = 'Saved snapshot'
): Promise<VersionSnapshot | null> {
  if (tab.kind !== 'document' && tab.kind !== 'spreadsheet' && tab.kind !== 'presentation') {
    return null;
  }
  const payload = editorPayload(tab);
  if (!payload) return null;

  const fileKey = historyKeyForTab(tab);
  const snapshot: VersionSnapshot = {
    id: `ver_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    fileKey,
    fileName: tab.fileName,
    kind: tab.kind,
    format: tab.format,
    savedAt: Date.now(),
    author: tab.metadata?.author || getLocalAuthorName(),
    summary,
    content: clonePayload(payload),
  };

  if (typeof indexedDB === 'undefined') {
    memoryHistory.set(fileKey, [snapshot, ...(memoryHistory.get(fileKey) || [])].slice(0, MAX_SNAPSHOTS_PER_FILE));
    return snapshot;
  }

  try {
    const existing = await getVersionHistory(fileKey);
    const updated = [snapshot, ...existing].slice(0, MAX_SNAPSHOTS_PER_FILE);
    await set(`${HISTORY_PREFIX}${fileKey}`, updated);
    return snapshot;
  } catch (err) {
    console.warn('Failed to save version snapshot:', err);
    return null;
  }
}

const memoryHistory = new Map<string, VersionSnapshot[]>();

export async function getVersionHistory(fileKey: string): Promise<VersionSnapshot[]> {
  if (typeof indexedDB === 'undefined') {
    return memoryHistory.get(fileKey) || [];
  }
  try {
    const list = await get<VersionSnapshot[]>(`${HISTORY_PREFIX}${fileKey}`);
    return Array.isArray(list) ? list : [];
  } catch (err) {
    console.warn('Failed to read version history:', err);
    return [];
  }
}

export async function deleteVersionSnapshot(fileKey: string, snapshotId: string): Promise<VersionSnapshot[]> {
  const existing = await getVersionHistory(fileKey);
  const filtered = existing.filter((s) => s.id !== snapshotId);
  if (typeof indexedDB === 'undefined') {
    memoryHistory.set(fileKey, filtered);
    return filtered;
  }
  try {
    await set(`${HISTORY_PREFIX}${fileKey}`, filtered);
    return filtered;
  } catch {
    return existing;
  }
}

