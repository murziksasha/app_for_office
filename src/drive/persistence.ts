import type { SortKey, ViewMode } from './model';

export interface PersistedTab {
  path: string;
  locked: boolean;
  sortKey: SortKey;
  sortAsc: boolean;
  viewMode: ViewMode;
}

export interface PersistedSide {
  tabs: PersistedTab[];
  activeTab: number;
}

export interface PersistedDriveState {
  left: PersistedSide;
  right: PersistedSide;
  showHidden: boolean;
  treeVisible: boolean;
  quickView: boolean;
}

const STORAGE_KEY = 'folio_drive_state_v1';

const VALID_SORT: Set<string> = new Set(['name', 'ext', 'size', 'date']);
const VALID_VIEW: Set<string> = new Set(['brief', 'full', 'thumbnails']);

function sanitizeTab(raw: unknown): PersistedTab | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.path !== 'string') return null;
  return {
    path: obj.path,
    locked: Boolean(obj.locked),
    sortKey: VALID_SORT.has(String(obj.sortKey)) ? (obj.sortKey as SortKey) : 'name',
    sortAsc: obj.sortAsc === undefined ? true : Boolean(obj.sortAsc),
    viewMode: VALID_VIEW.has(String(obj.viewMode)) ? (obj.viewMode as ViewMode) : 'full',
  };
}

function sanitizeSide(raw: unknown): PersistedSide | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (!Array.isArray(obj.tabs)) return null;
  const tabs = obj.tabs.map(sanitizeTab).filter((t): t is PersistedTab => t !== null);
  if (!tabs.length) return null;
  const activeTab = typeof obj.activeTab === 'number' && Number.isFinite(obj.activeTab)
    ? Math.max(0, Math.min(tabs.length - 1, Math.floor(obj.activeTab)))
    : 0;
  return { tabs, activeTab };
}

export function loadDriveState(): PersistedDriveState | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const left = sanitizeSide(parsed.left);
    const right = sanitizeSide(parsed.right);
    if (!left || !right) return null;
    return {
      left,
      right,
      showHidden: Boolean(parsed.showHidden),
      treeVisible: Boolean(parsed.treeVisible),
      quickView: Boolean(parsed.quickView),
    };
  } catch {
    return null;
  }
}

export function saveDriveState(state: PersistedDriveState): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // ignore storage quota or private mode errors
  }
}
