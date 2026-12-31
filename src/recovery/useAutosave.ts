import { useCallback, useEffect, useRef, useState } from 'react';
import type { EditorState } from '../types';
import type { TabRef } from '../files/session';
import { clearDraft, getAllDrafts } from '../files/drafts';
import { getRecoveryStore } from './store';
import { snapshotFromDraft, type RecoverySnapshot } from './snapshot';
import {
  currentSessionId,
  detectUncleanShutdown,
  HEARTBEAT_INTERVAL_MS,
  holdSessionLock,
  isPresenterWindow,
  liveSessionIds,
  recoverableSnapshots,
} from './session';
import { AutosaveEngine, autosaveToOriginal, canAutosaveToOriginal, CHANGE_DEBOUNCE_MS } from './controller';
import { readAutosaveSettings, subscribeAutosaveSettings, type AutosaveSettings } from './settings';

let sessionStartedInThisDocument = false;

interface UseAutosaveOptions {
  tabs: EditorState[];
  tabsRef: React.MutableRefObject<EditorState[]>;
  snapshotTabs: () => TabRef[];
  /** Restore a recovered tab into the window. */
  restoreTab: (tab: EditorState) => void;
  onAutosaved?: () => void;
  /** Replace a tab after "autosave to original file" wrote it. */
  replaceTab: (tab: EditorState) => void;
}

export function useAutosave(options: UseAutosaveOptions) {
  const { tabs, tabsRef } = options;
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const ownerRef = useRef<string>('');
  if (!ownerRef.current) ownerRef.current = currentSessionId();
  const engineRef = useRef<AutosaveEngine | null>(null);
  if (!engineRef.current) {
    engineRef.current = new AutosaveEngine({ getTabs: () => tabsRef.current, owner: ownerRef.current });
  }
  const engine = engineRef.current;
  const [settings, setSettings] = useState<AutosaveSettings>(() => readAutosaveSettings());
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const [recoveryItems, setRecoveryItems] = useState<RecoverySnapshot[]>([]);
  const [recoveryOpen, setRecoveryOpen] = useState(false);
  const startedRef = useRef(false);
  const cleanRef = useRef(false);

  useEffect(() => subscribeAutosaveSettings(setSettings), []);

  const writeSession = useCallback(async (state: 'running' | 'clean') => {
    try {
      await getRecoveryStore().writeSession({ id: ownerRef.current, state, updatedAt: Date.now() });
    } catch (err) {
      console.warn('Could not update recovery session:', err);
    }
  }, []);

  // Startup: detect an unclean previous shutdown, then mark this session running.
  useEffect(() => {
    if (isPresenterWindow() || startedRef.current) return;
    startedRef.current = true;
    const selfId = ownerRef.current;
    holdSessionLock(selfId);
    void (async () => {
      const store = getRecoveryStore();
      try {
        const skipDetection = sessionStartedInThisDocument;
        sessionStartedInThisDocument = true;
        const [sessions, snapshots, drafts] = await Promise.all([
          store.listSessions(),
          store.listSnapshots(),
          getAllDrafts().catch(() => []),
        ]);
        if (!skipDetection) {
          const live = await liveSessionIds();
          const detection = detectUncleanShutdown({ selfId, sessions, live, now: Date.now() });
          const snapshotIds = new Set(snapshots.map((s) => s.id));
          const items = recoverableSnapshots({
            snapshots,
            detection,
            sessions,
            openTabIds: new Set(tabsRef.current.map((t) => t.id || '')),
            legacyDrafts: drafts.filter((d) => !snapshotIds.has(d.id)).map(snapshotFromDraft),
          });
          // Sessions that crashed and left nothing behind can be forgotten.
          for (const id of detection.deadOwners) {
            if (id !== selfId && !snapshots.some((s) => s.owner === id)) void store.deleteSession(id).catch(() => undefined);
          }
          if (items.length) {
            setRecoveryItems(items);
            setRecoveryOpen(true);
          }
        }
      } catch (err) {
        console.warn('Recovery check failed:', err);
      }
      cleanRef.current = false;
      await writeSession('running');
    })();
  }, [tabsRef, writeSession]);

  // Heartbeat, so windows without Web Locks can still tell live sessions from crashed ones.
  useEffect(() => {
    if (isPresenterWindow()) return;
    const timer = window.setInterval(() => {
      if (!cleanRef.current) void writeSession('running');
    }, HEARTBEAT_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [writeSession]);

  // Browser: leaving a page with no unsaved changes is a clean exit. With unsaved changes the
  // session stays "running", so the next start offers recovery.
  useEffect(() => {
    if (isPresenterWindow() || typeof window === 'undefined') return;
    if ('__TAURI_INTERNALS__' in window) return;
    const onHide = () => {
      if (tabsRef.current.some((tab) => tab.isDirty)) return;
      cleanRef.current = true;
      void writeSession('clean');
    };
    window.addEventListener('pagehide', onHide);
    return () => window.removeEventListener('pagehide', onHide);
  }, [tabsRef, writeSession]);

  // On-change snapshots, debounced.
  useEffect(() => {
    if (!settings.enabled || isPresenterWindow()) return;
    const delay = Math.min(CHANGE_DEBOUNCE_MS, settings.intervalSec * 1000);
    const timer = window.setTimeout(() => {
      void engine.pruneAgainst(tabsRef.current);
      void engine.snapshotDirtyTabs().then((ids) => {
        if (ids.length) optionsRef.current.onAutosaved?.();
      });
    }, delay);
    return () => window.clearTimeout(timer);
  }, [tabs, settings.enabled, settings.intervalSec, engine, tabsRef]);

  // Periodic snapshots and optional save to the original file.
  useEffect(() => {
    if (!settings.enabled || isPresenterWindow()) return;
    const timer = window.setInterval(() => {
      void (async () => {
        await engine.snapshotDirtyTabs();
        if (!settingsRef.current.saveToOriginal) return;
        for (const tab of tabsRef.current) {
          const current = tabsRef.current.find((item) => item.id === tab.id);
          if (!current) continue;
          const ok = await canAutosaveToOriginal({
            tab: current,
            settings: settingsRef.current,
            openTabs: optionsRef.current.snapshotTabs(),
          });
          if (!ok) continue;
          try {
            const saved = await autosaveToOriginal(current);
            if (!saved) continue;
            // Only apply if the tab did not change while it was being written.
            const latest = tabsRef.current.find((item) => item.id === current.id);
            if (!latest || latest.contentHash !== current.contentHash) continue;
            optionsRef.current.replaceTab(saved);
            if (saved.id) {
              await engine.forget(saved.id);
              await clearDraft(saved.id);
            }
            optionsRef.current.onAutosaved?.();
          } catch (err) {
            console.warn('Autosave to original file failed:', err);
          }
        }
      })();
    }, settings.intervalSec * 1000);
    return () => window.clearInterval(timer);
  }, [settings.enabled, settings.intervalSec, engine, tabsRef]);

  // Tabs that were saved or closed lose their snapshot.
  const previousDirty = useRef<Map<string, boolean>>(new Map());
  useEffect(() => {
    const before = previousDirty.current;
    const now = new Map<string, boolean>();
    for (const tab of tabs) if (tab.id) now.set(tab.id, Boolean(tab.isDirty));
    for (const [id, wasDirty] of before) {
      const stillOpen = now.has(id);
      if ((wasDirty && stillOpen && !now.get(id)) || (!stillOpen && wasDirty)) {
        void engine.forget(id);
      }
    }
    previousDirty.current = now;
  }, [tabs, engine]);

  const forgetRecovery = useCallback(
    async (id: string) => {
      await engine.forget(id);
      await clearDraft(id).catch(() => undefined);
    },
    [engine]
  );

  const removeItem = (id: string) => {
    setRecoveryItems((items) => {
      const next = items.filter((item) => item.id !== id);
      if (!next.length) setRecoveryOpen(false);
      return next;
    });
  };

  const restoreRecovery = useCallback(
    async (item: RecoverySnapshot) => {
      const { tabFromSnapshot } = await import('./snapshot');
      optionsRef.current.restoreTab(tabFromSnapshot(item));
      removeItem(item.id);
    },
    []
  );

  const discardRecovery = useCallback(
    async (item: RecoverySnapshot) => {
      await forgetRecovery(item.id);
      removeItem(item.id);
    },
    [forgetRecovery]
  );

  const restoreAllRecovery = useCallback(async () => {
    const { tabFromSnapshot } = await import('./snapshot');
    for (const item of recoveryItems) optionsRef.current.restoreTab(tabFromSnapshot(item));
    setRecoveryItems([]);
    setRecoveryOpen(false);
  }, [recoveryItems]);

  const discardAllRecovery = useCallback(async () => {
    for (const item of recoveryItems) await forgetRecovery(item.id);
    setRecoveryItems([]);
    setRecoveryOpen(false);
  }, [recoveryItems, forgetRecovery]);

  /** Called when the window closes normally (after the save prompts). */
  const markCleanShutdown = useCallback(async () => {
    cleanRef.current = true;
    for (const tab of tabsRef.current) {
      if (tab.id && tab.isDirty) await engine.forget(tab.id);
    }
    await writeSession('clean');
  }, [engine, tabsRef, writeSession]);

  return {
    recoveryItems,
    recoveryOpen,
    setRecoveryOpen,
    restoreRecovery,
    discardRecovery,
    restoreAllRecovery,
    discardAllRecovery,
    forgetRecovery,
    markCleanShutdown,
    autosaveSettings: settings,
  };
}
