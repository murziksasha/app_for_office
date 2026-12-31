const AUTHOR_STORAGE_KEY = 'folio_author_name';
const DEFAULT_AUTHOR = 'Author';

export const AUTHOR_CHANGE_EVENT = 'folio:author-changed';

export function getLocalAuthorName(): string {
  try {
    if (typeof localStorage !== 'undefined' && typeof localStorage.getItem === 'function') {
      const stored = localStorage.getItem(AUTHOR_STORAGE_KEY);
      if (stored && stored.trim()) return stored.trim();
    }
  } catch {
    // ignore storage blocks
  }
  return DEFAULT_AUTHOR;
}

export function setLocalAuthorName(name: string): string {
  const cleaned = name.trim() || DEFAULT_AUTHOR;
  try {
    if (typeof localStorage !== 'undefined' && typeof localStorage.setItem === 'function') {
      localStorage.setItem(AUTHOR_STORAGE_KEY, cleaned);
    }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(AUTHOR_CHANGE_EVENT, { detail: cleaned }));
    }
  } catch {
    // ignore storage blocks
  }
  return cleaned;
}

