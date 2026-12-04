import { get, set } from 'idb-keyval';
import { RecentItem } from '../types';
import { pathsMatch } from './session';

const RECENT_STORAGE_KEY = 'folio_recent_files';
const MAX_RECENT_ITEMS = 20;

function sortRecent(items: RecentItem[]): RecentItem[] {
  return [...items].sort((a, b) => {
    const pinDiff = Number(Boolean(b.pinned)) - Number(Boolean(a.pinned));
    if (pinDiff !== 0) return pinDiff;
    return b.lastOpened - a.lastOpened;
  });
}

export async function getRecentFiles(): Promise<RecentItem[]> {
  if (typeof indexedDB === 'undefined') return [];
  try {
    const list = await get<RecentItem[]>(RECENT_STORAGE_KEY);
    return Array.isArray(list) ? sortRecent(list) : [];
  } catch (err) {
    console.warn('Failed to get recent files:', err);
    return [];
  }
}

export async function addRecentFile(item: Omit<RecentItem, 'lastOpened'>): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  try {
    const existing = await getRecentFiles();
    const matched = existing.find((f) => {
      if (item.path && f.path) return pathsMatch(f.path, item.path);
      return f.id === item.id || f.name === item.name;
    });
    const updated: RecentItem = {
      ...item,
      pinned: item.pinned ?? matched?.pinned ?? false,
      lastOpened: Date.now(),
    };
    const filtered = existing.filter((f) => {
      if (item.path && f.path) return !pathsMatch(f.path, item.path);
      return f.id !== item.id && f.name !== item.name;
    });
    const pinned = filtered.filter((f) => f.pinned);
    const unpinned = filtered.filter((f) => !f.pinned);
    const combined = sortRecent([updated, ...pinned, ...unpinned]);
    const result = combined.slice(0, MAX_RECENT_ITEMS);
    await set(RECENT_STORAGE_KEY, result);
  } catch (err) {
    console.warn('Failed to add recent file:', err);
  }
}

export async function togglePinRecentFile(id: string): Promise<RecentItem[]> {
  if (typeof indexedDB === 'undefined') return [];
  try {
    const existing = await getRecentFiles();
    const updated = sortRecent(
      existing.map((item) => (item.id === id ? { ...item, pinned: !item.pinned } : item))
    );
    await set(RECENT_STORAGE_KEY, updated);
    return updated;
  } catch (err) {
    console.warn('Failed to toggle recent pin:', err);
    return [];
  }
}

export async function removeRecentFile(id: string): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  try {
    const existing = await getRecentFiles();
    const filtered = existing.filter((f) => f.id !== id);
    await set(RECENT_STORAGE_KEY, filtered);
  } catch (err) {
    console.warn('Failed to remove recent file:', err);
  }
}

export async function clearRecentFiles(): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  try {
    await set(RECENT_STORAGE_KEY, []);
  } catch (err) {
    console.warn('Failed to clear recent files:', err);
  }
}
