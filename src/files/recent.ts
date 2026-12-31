import { get, set } from 'idb-keyval';
import { RecentItem } from '../types';
import { pathsMatch } from './session';
import { notifyAppDataChanged, onAppDataChanged, readAppData, writeAppData } from './appData';

const RECENT_STORAGE_KEY = 'folio_recent_files';
const APP_DATA_NAME = 'recent_files.json' as const;
const MAX_RECENT_ITEMS = 40;

export type RecentEntry = RecentItem & { missing?: boolean };

function sortRecent(items: RecentItem[]): RecentItem[] {
  return [...items].sort((a, b) => {
    const pinDiff = Number(Boolean(b.pinned)) - Number(Boolean(a.pinned));
    if (pinDiff !== 0) return pinDiff;
    return b.lastOpened - a.lastOpened;
  });
}

function sameFile(a: Pick<RecentItem, 'id' | 'name' | 'path'>, b: Pick<RecentItem, 'id' | 'name' | 'path'>): boolean {
  if (a.path && b.path) return pathsMatch(a.path, b.path);
  return a.id === b.id || (!a.path && !b.path && a.name === b.name);
}

function sanitize(list: unknown): RecentItem[] {
  if (!Array.isArray(list)) return [];
  return list
    .filter((item): item is RecentItem => Boolean(item && typeof item === 'object' && typeof (item as RecentItem).name === 'string'))
    .map((item) => ({ ...item, id: item.id || `file_${item.path || item.name}`, lastOpened: Number(item.lastOpened) || 0 }));
}

async function readLegacy(): Promise<RecentItem[]> {
  if (typeof indexedDB === 'undefined') return [];
  try {
    return sanitize(await get<RecentItem[]>(RECENT_STORAGE_KEY));
  } catch {
    return [];
  }
}

async function writeAll(items: RecentItem[]): Promise<void> {
  const clean = items.map(({ ...item }) => {
    delete (item as RecentEntry).missing;
    return item;
  });
  await writeAppData(APP_DATA_NAME, clean);
  if (typeof indexedDB !== 'undefined') {
    // Keep the legacy key in step so older builds still see the list.
    try {
      await set(RECENT_STORAGE_KEY, clean.filter((item) => !item.path?.startsWith('bdrive:')));
    } catch {
      // ignore
    }
  }
  notifyAppDataChanged(APP_DATA_NAME);
}

export async function getRecentFiles(): Promise<RecentItem[]> {
  try {
    const stored = await readAppData<unknown>(APP_DATA_NAME);
    if (stored !== null) return sortRecent(sanitize(stored));
    const legacy = await readLegacy();
    if (legacy.length) await writeAppData(APP_DATA_NAME, legacy);
    return sortRecent(legacy);
  } catch (err) {
    console.warn('Failed to get recent files:', err);
    return [];
  }
}

/** Subscribe to changes made anywhere in the app (Start screen, Backstage, file manager). */
export function onRecentFilesChanged(listener: () => void): () => void {
  return onAppDataChanged(APP_DATA_NAME, listener);
}

export async function addRecentFile(item: Omit<RecentItem, 'lastOpened'>): Promise<void> {
  try {
    const existing = await getRecentFiles();
    const matched = existing.find((f) => sameFile(f, item));
    const updated: RecentItem = {
      ...matched,
      ...item,
      id: matched?.id ?? item.id,
      pinned: item.pinned ?? matched?.pinned ?? false,
      lastOpened: Date.now(),
    };
    const filtered = existing.filter((f) => !sameFile(f, item));
    const combined = sortRecent([updated, ...filtered]);
    const pinned = combined.filter((f) => f.pinned);
    const unpinned = combined.filter((f) => !f.pinned).slice(0, Math.max(0, MAX_RECENT_ITEMS - pinned.length));
    await writeAll(sortRecent([...pinned, ...unpinned]));
  } catch (err) {
    console.warn('Failed to add recent file:', err);
  }
}

export async function togglePinRecentFile(id: string): Promise<RecentItem[]> {
  try {
    const existing = await getRecentFiles();
    const updated = sortRecent(existing.map((item) => (item.id === id ? { ...item, pinned: !item.pinned } : item)));
    await writeAll(updated);
    return updated;
  } catch (err) {
    console.warn('Failed to toggle recent pin:', err);
    return [];
  }
}

export async function removeRecentFile(id: string): Promise<void> {
  try {
    const existing = await getRecentFiles();
    await writeAll(existing.filter((f) => f.id !== id));
  } catch (err) {
    console.warn('Failed to remove recent file:', err);
  }
}

export async function clearRecentFiles(): Promise<void> {
  try {
    await writeAll([]);
  } catch (err) {
    console.warn('Failed to clear recent files:', err);
  }
}

export interface MissingCheckDeps {
  isDesktop: boolean;
  allowPath(path: string): Promise<void>;
  pathStatus(path: string): Promise<{ exists: boolean; parentExists: boolean } | null>;
}

/**
 * Marks entries whose file is gone. Desktop checks the path on disk; a path whose
 * parent folder is also missing (unplugged drive, offline share) is not marked,
 * matching `shouldRemoveRecent`. Browser entries backed by a file handle are
 * checked by reading the handle; entries without a handle stay unmarked.
 */
export async function detectMissingRecentFiles(items: RecentItem[], deps: MissingCheckDeps): Promise<RecentEntry[]> {
  const out: RecentEntry[] = [];
  for (const item of items) {
    let missing = false;
    try {
      if (deps.isDesktop && item.path) {
        await deps.allowPath(item.path);
        const status = await deps.pathStatus(item.path);
        missing = Boolean(status && !status.exists && status.parentExists);
      } else if (item.handle) {
        try {
          await item.handle.getFile();
        } catch (err) {
          missing = err instanceof DOMException ? err.name === 'NotFoundError' : (err as { name?: string })?.name === 'NotFoundError';
        }
      }
    } catch {
      missing = false;
    }
    out.push({ ...item, missing });
  }
  return out;
}

