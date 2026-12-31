import type { EditorState } from '../types';
import { decideSave, isSafeSavePath, type TabRef } from '../files/session';
import { getPlatformAdapter, isDesktopPlatform } from '../platform';
import { saveEditorContent } from '../files/save';
import { stampClean } from '../files/tabs';
import { getRecoveryStore, type RecoveryStore } from './store';
import { snapshotFromTab, tabFingerprint } from './snapshot';
import type { AutosaveSettings } from './settings';

/** Quiet time after the last edit before an on-change snapshot is written. */
export const CHANGE_DEBOUNCE_MS = 2000;

export interface AutosaveDeps {
  getTabs: () => EditorState[];
  owner: string;
  store?: RecoveryStore;
  now?: () => number;
}

/**
 * Writes recovery snapshots of dirty tabs. Unchanged tabs (same fingerprint as the last
 * snapshot) are skipped, so periodic ticks are cheap.
 */
export class AutosaveEngine {
  private written = new Map<string, string>();
  private queue: Promise<unknown> = Promise.resolve();
  private deps: AutosaveDeps;

  constructor(deps: AutosaveDeps) {
    this.deps = deps;
  }

  private store(): RecoveryStore {
    return this.deps.store || getRecoveryStore();
  }

  private serialize<T>(job: () => Promise<T>): Promise<T> {
    const next = this.queue.then(job, job);
    this.queue = next.catch(() => undefined);
    return next;
  }

  /** Snapshot every dirty tab whose content changed since its last snapshot. Returns ids written. */
  snapshotDirtyTabs(): Promise<string[]> {
    return this.serialize(async () => {
      const written: string[] = [];
      const now = this.deps.now ? this.deps.now() : Date.now();
      for (const tab of this.deps.getTabs()) {
        if (!tab.id || !tab.isDirty) continue;
        const fingerprint = tabFingerprint(tab);
        if (this.written.get(tab.id) === fingerprint) continue;
        const snap = snapshotFromTab(tab, this.deps.owner, now);
        if (!snap) continue;
        try {
          await this.store().writeSnapshot(snap);
          this.written.set(tab.id, fingerprint);
          written.push(tab.id);
        } catch (err) {
          console.warn('Autosave snapshot failed:', err);
        }
      }
      return written;
    });
  }

  /** Forget a tab's snapshot after a normal save or close. */
  forget(id: string): Promise<void> {
    return this.serialize(async () => {
      this.written.delete(id);
      try {
        await this.store().deleteSnapshot(id);
      } catch (err) {
        console.warn('Could not remove recovery snapshot:', err);
      }
    });
  }

  /** Drop snapshots of tabs that are no longer open or no longer dirty. */
  pruneAgainst(tabs: EditorState[]): Promise<void> {
    return this.serialize(async () => {
      const dirty = new Set(tabs.filter((t) => t.isDirty && t.id).map((t) => t.id!));
      for (const id of this.written.keys()) {
        if (dirty.has(id)) continue;
        this.written.delete(id);
        try {
          await this.store().deleteSnapshot(id);
        } catch {
          // ignore
        }
      }
    });
  }

  /** Tabs whose snapshot this engine wrote and still tracks. */
  trackedIds(): string[] {
    return [...this.written.keys()];
  }
}

export interface OriginalSaveCheck {
  tab: EditorState;
  settings: AutosaveSettings;
  openTabs: TabRef[];
}

/**
 * Whether "autosave to original file" may write this tab back to its path without asking.
 * Never for new files, macro paths, files that need Save a Copy, or files changed on disk.
 */
export async function canAutosaveToOriginal(check: OriginalSaveCheck): Promise<boolean> {
  const { tab, settings } = check;
  if (!settings.enabled || !settings.saveToOriginal || !tab.isDirty) return false;
  if (tab.requiresSaveCopy) return false;
  if (isDesktopPlatform()) {
    if (!tab.filePath || !isSafeSavePath(tab.filePath)) return false;
    let status = null;
    try {
      const adapter = getPlatformAdapter();
      await adapter.allowPath(tab.filePath);
      status = await adapter.pathStatus(tab.filePath);
    } catch {
      return false;
    }
    const decision = decideSave({
      selfId: tab.id || '',
      targetPath: tab.filePath,
      status,
      stamp: tab.diskStamp,
      openTabs: check.openTabs,
    });
    return decision.kind === 'overwrite';
  }
  if (!tab.fileHandle) return false;
  try {
    // Query only: never prompt for permission from a background autosave.
    const query = (tab.fileHandle as FileSystemFileHandle & {
      queryPermission?: (d: { mode: 'readwrite' }) => Promise<PermissionState>;
    }).queryPermission;
    if (!query) return false;
    return (await query.call(tab.fileHandle, { mode: 'readwrite' })) === 'granted';
  } catch {
    return false;
  }
}

/** Saves a tab to its original path. Returns the cleaned tab, or null when nothing was written. */
export async function autosaveToOriginal(tab: EditorState): Promise<EditorState | null> {
  const result = await saveEditorContent(tab, { saveAs: false, format: tab.format, fileName: tab.fileName });
  if (!result.success || !result.updatedState) return null;
  const saved = stampClean({ ...tab, ...result.updatedState, id: tab.id });
  if (saved.filePath && isDesktopPlatform()) {
    try {
      const status = await getPlatformAdapter().pathStatus(saved.filePath);
      saved.diskStamp =
        status?.exists && status.modifiedMs != null && status.len != null
          ? { modifiedMs: status.modifiedMs, len: status.len }
          : null;
    } catch {
      saved.diskStamp = null;
    }
  }
  return saved;
}
