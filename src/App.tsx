import React, { useCallback, useEffect, useRef, useState } from 'react';
import { DraftItem, DocumentKind, EditorState, FileMetadata, ImportReport, RecentItem, SupportedFormat, VersionSnapshot } from './types';
import {
  detachTab,
  findPathOwner,
  focusWindow,
  getPlatformAdapter,
  hasSaveFilePicker,
  isDesktopPlatform,
  pickFilesToOpen,
  readFileFromPath,
  registerOpenPaths,
  setWindowTitle,
  setupCloseGuard,
  setupFileDropHandler,
  setupOpenRequestHandler,
  takeDetachedPayload,
  verifyPermission,
  type PlatformFileResult,
} from './platform';
import { finishOpenedTab, loadFileToEditor } from './files/open';
import { isArchiveName } from './drive/model';
import { i18n, t } from './i18n/instance';
import { saveEditorContent } from './files/save';
import { clearDraft, getAllDrafts, saveDraft } from './files/drafts';
import { useAutosave } from './recovery/useAutosave';
import { RecoveryDialog } from './shell/RecoveryDialog';
import { saveVersionSnapshot } from './files/history';
import { addRecentFile, getRecentFiles, removeRecentFile } from './files/recent';
import {
  CONFLICT_BUTTONS,
  DRAFT_OPEN_BUTTONS,
  DRAFT_REPLACE_BUTTONS,
  RELOAD_BUTTONS,
  SAVE_BUTTONS,
  closeContinues,
  contentHash,
  decideSave,
  findTabByHandle,
  getActiveSheet,
  isDiskNewer,
  isLossySave,
  isSafeSavePath,
  lossyWarningMessage,
  nextDirtyIndex,
  nextFileName,
  pathsMatch,
  planOpenBatch,
  printButtons,
  printScopeFromChoice,
  printScopeNeeded,
  resolvePickedName,
  saveFiltersForKind,
  shouldRemoveRecent,
  suggestedSaveName,
  type OpenCandidate,
  type PathStatus,
  type TabRef,
} from './files/session';
import { htmlToDocument } from './document/model';
import { applyPageSetup, clampPageSetup } from './document/pageSetup';
import { markdownToHtml, plainTextToHtml } from './document/textMdHtml';
import { importCsvTsv } from './spreadsheet/adapters';
import { applyEdit, blankTab, dirtyImageTab, dirtyPdfTab, draftContent, newTabId, stampClean, tabFromDraft, editorPayload, sheetsFromDraft } from './files/tabs';
import { getTemplateById } from './templates';
import { getGalleryTemplateById } from './templates/gallery';
import { getUserTemplates, isUserTemplateId, saveUserTemplate } from './templates/userTemplates';
import { SaveTemplateDialog } from './templates/SaveTemplateDialog';
import { PdfToolsDialog } from './pdf/PdfToolsDialog';
import { DiffModal } from './document/DiffModal';
import { MailMergeDialog } from './document/MailMergeDialog';
import { HandoutDialog } from './slides/HandoutDialog';
import { uniquePdfName, type PdfToolMode } from './pdf/pdfTools';
import { extractTextFromPdf } from './pdf/extractText';
import { StartScreen } from './shell/StartScreen';
import { SettingsDialog } from './shell/SettingsDialog';
import { ExtensionsHost } from './extensions/ExtensionsHost';
import { SyncDialog, syncManager, type SyncStatusSummary } from './sync';
import {
  COLLAB_FLAG_EVENT,
  CollabSession,
  ShareSessionDialog,
  isCollabEnabled,
} from './collab';
import { ShortcutPanel } from './shell/ShortcutPanel';
import { Ribbon } from './shell/Ribbon';
import { StatusBar } from './shell/StatusBar';
import type { SheetSelectionStats } from './spreadsheet/sheetCommands';
import { ImportReportDialog } from './shell/ImportReportDialog';
import { SaveAsDialog } from './shell/SaveAsDialog';
import { ChoiceDialog } from './shell/ChoiceDialog';
import { TabSearchDialog } from './shell/TabSearchDialog';
import type { EditorFindRequest, TabSearchHit } from './shell/tabSearch';
import { TabStrip } from './shell/TabStrip';
import { DriveView } from './drive/DriveView';
import { PrintView } from './shell/PrintView';
import { PrintExportDialog, type PrintDialogMode, type PrintExportRequest } from './shell/PrintExportDialog';
import { printRenderedPages, renderPdfForPrint } from './pdf/printPages';
import type { SlideCommandState, SlideEditorHandle } from './slides/SlideEditor';
import type { ImageEditorHandle } from './image/ImageViewer';
import type { WorkbookInstance } from '@fortune-sheet/react';
const DocumentEditor = React.lazy(() => import('./document/DocumentEditor').then((module) => ({ default: module.DocumentEditor })));
const SpreadsheetEditor = React.lazy(() => import('./spreadsheet/SpreadsheetEditor').then((module) => ({ default: module.SpreadsheetEditor })));
const SlideEditor = React.lazy(() => import('./slides/SlideEditor').then((module) => ({ default: module.SlideEditor })));
const Slideshow = React.lazy(() => import('./slides/Slideshow').then((module) => ({ default: module.Slideshow })));
const PresenterView = React.lazy(() => import('./slides/PresenterView').then((module) => ({ default: module.PresenterView })));
const PdfViewer = React.lazy(() => import('./pdf/PdfViewer').then((module) => ({ default: module.PdfViewer })));
const ImageViewer = React.lazy(() => import('./image/ImageViewer').then((module) => ({ default: module.ImageViewer })));
const emptySlideCommandState: SlideCommandState = { canUndo: false, slideCount: 0, slideIndex: 0, element: null, slideSize: '16:9' };
import { applyStoredTheme, readThemePreference, watchSystemTheme } from './shell/theme';
import { familiesInState, defaultFontFor, missingFontNames } from './fonts/collect';
import { ensureFamilies, getFontPackState, retryFontPackCache, startFontPackCache, subscribeFontPack } from './fonts/load';
import { loadCustomFonts, subscribeFonts } from './fonts/registry';

interface ChoiceState {
  title: string;
  message: string;
  buttons: string[];
}

interface Incoming extends OpenCandidate {
  name: string;
  file?: File;
  handle?: FileSystemFileHandle;
  draft?: DraftItem;
}

type SaveOutcome = 'ok' | 'cancelled' | 'failed';

export const App: React.FC = () => {
  const [tabs, setTabs] = useState<EditorState[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [splitTabId, setSplitTabId] = useState<string | null>(null);
  const [homeOpen, setHomeOpen] = useState(false);
  const [driveOpen, setDriveOpen] = useState(false);
  const [archiveRequest, setArchiveRequest] = useState<string | null>(null);
  const [revealRequest, setRevealRequest] = useState<string | null>(null);
  const [revealNonce, setRevealNonce] = useState(0);
  const [templateNameDraft, setTemplateNameDraft] = useState<string | null>(null);
  const [archiveNonce, setArchiveNonce] = useState(0);
  const [documentEditorInstance, setDocumentEditorInstance] = useState<any>(null);
  const [zoom, setZoom] = useState<number>(100);
  const [showSaveAs, setShowSaveAs] = useState(false);
  const [showImportReport, setShowImportReport] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [syncOpen, setSyncOpen] = useState(false);
  const [syncStatus, setSyncStatus] = useState<SyncStatusSummary>(() => syncManager.getStatusSummary());
  const [collabEnabled, setCollabEnabledState] = useState<boolean>(() => isCollabEnabled());
  const [shareSessionOpen, setShareSessionOpen] = useState(false);
  const [collabSession, setCollabSession] = useState<CollabSession | null>(null);
  const [collabPeerCount, setCollabPeerCount] = useState(0);
  const [collabConnected, setCollabConnected] = useState(false);

  useEffect(() => {
    const unsubSync = syncManager.subscribe(() => {
      setSyncStatus(syncManager.getStatusSummary());
    });
    const onCollabFlag = () => {
      const enabled = isCollabEnabled();
      setCollabEnabledState(enabled);
      if (!enabled) {
        setShareSessionOpen(false);
        setCollabSession((prev) => {
          prev?.destroy();
          return null;
        });
      }
    };
    window.addEventListener(COLLAB_FLAG_EVENT, onCollabFlag);
    return () => {
      unsubSync();
      window.removeEventListener(COLLAB_FLAG_EVENT, onCollabFlag);
    };
  }, []);

  useEffect(() => {
    if (!collabSession) {
      setCollabPeerCount(0);
      setCollabConnected(false);
      return;
    }
    setCollabPeerCount(collabSession.getPeers().length);
    setCollabConnected(collabSession.getStatus() === 'connected');
    const unsubStatus = collabSession.onStatusChange((st) => setCollabConnected(st === 'connected'));
    const unsubPeers = collabSession.onPeersChange((peers) => setCollabPeerCount(peers.length));
    return () => {
      unsubStatus();
      unsubPeers();
    };
  }, [collabSession]);
  const [recentFiles, setRecentFiles] = useState<RecentItem[]>([]);
  const [drafts, setDrafts] = useState<DraftItem[]>([]);
  const [listsRevision, setListsRevision] = useState(0);
  const [choice, setChoice] = useState<ChoiceState | null>(null);
  const [slideIndex, setSlideIndex] = useState(0);
  const [pdfPage, setPdfPage] = useState(1);
  const [pdfCount, setPdfCount] = useState(1);
  const [pdfTool, setPdfTool] = useState<PdfToolMode | null>(null);
  const [compareOpen, setCompareOpen] = useState(false);
  const [mailMergeOpen, setMailMergeOpen] = useState(false);
  const [handoutOpen, setHandoutOpen] = useState(false);
  const [printJob, setPrintJob] = useState<{ tab: EditorState; scope: 'current' | 'all' } | null>(null);
  const [printDialog, setPrintDialog] = useState<{ tab: EditorState; mode: PrintDialogMode } | null>(null);
  const [findSignal, setFindSignal] = useState(0);
  const [tabSearchOpen, setTabSearchOpen] = useState(false);
  const [pendingFind, setPendingFind] = useState<(EditorFindRequest & { tabId: string }) | null>(null);
  const [pdfFocus, setPdfFocus] = useState<{ tabId: string; page: number; query: string; token: number } | null>(null);
  const findTokenRef = useRef(0);
  const [slideState, setSlideState] = useState<SlideCommandState>(emptySlideCommandState);
  const [docPageInfo, setDocPageInfo] = useState<{ page: number; totalPages: number } | undefined>();
  const [sheetStats, setSheetStats] = useState<SheetSelectionStats | null>(null);
  const [slideshowState, setSlideshowState] = useState<{ active: boolean; mode: 'beginning' | 'current'; channelId?: string } | null>(null);
  const [presenterOpen, setPresenterOpen] = useState<{ channelId: string; title: string; slides: any[]; masters?: any[]; slideSize?: '16:9' | '16:10' | '4:3'; initialIndex: number } | null>(null);
  const [presenterAuxPayload, setPresenterAuxPayload] = useState<{ channelId: string; title: string; slides: any[]; masters?: any[]; slideSize?: '16:9' | '16:10' | '4:3'; initialIndex: number } | null>(null);
  const isPresenterWindow = typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('mode') === 'presenter';
  const [showOutline, setShowOutline] = useState(false);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [lastSavedTime, setLastSavedTime] = useState<string | null>(null);
  const [uiLanguage, setUiLanguage] = useState(i18n.language);
  const [fontPack, setFontPack] = useState(getFontPackState);
  const [fontRevision, setFontRevision] = useState(0);
  const slideCommands = useRef<SlideEditorHandle>(null);
  const imageCommands = useRef<ImageEditorHandle>(null);
  const sheetApi = useRef<WorkbookInstance | null>(null);
  const handleWorkbookReady = useCallback((api: WorkbookInstance | null) => {
    sheetApi.current = api;
  }, []);

  const tabsRef = useRef<EditorState[]>([]);
  const activeRef = useRef<string | null>(null);
  const homeOpenRef = useRef(false);
  const lastFileIdRef = useRef<string | null>(null);
  const choiceRef = useRef<((value: string | null) => void) | null>(null);
  const busyRef = useRef(false);
  const lastDropRef = useRef({ key: '', at: 0 });
  const actionsRef = useRef({
    confirmClose: async () => true,
    openPaths: async (_paths: string[]) => {},
    openFiles: async (_files: PlatformFileResult[]) => {},
    saveActive: async () => {},
    saveAsActive: async () => {},
    savePdfActive: async () => {},
    editAsDocumentActive: async () => {},
    closeActive: async () => {},
    printActive: async () => {},
    newActive: () => {},
    cycle: (_backward: boolean) => {},
  });

  const setHomeOpenState = (open: boolean) => {
    homeOpenRef.current = open;
    setHomeOpen(open);
  };

  useEffect(() => {
    homeOpenRef.current = homeOpen;
  }, [homeOpen]);

  const commit = (next: EditorState[], active?: string | null) => {
    tabsRef.current = next;
    setTabs(next);
    if (next.length === 0) {
      setHomeOpenState(false);
      lastFileIdRef.current = null;
      activeRef.current = null;
      setActiveId(null);
      return;
    }
    if (active !== undefined) {
      activeRef.current = active;
      setActiveId(active);
      if (active !== null) {
        lastFileIdRef.current = active;
      }
    }
  };

  const openOrFocusHome = () => {
    setDriveOpen(false);
    if (!homeOpenRef.current) {
      setHomeOpenState(true);
    }
    commit(tabsRef.current, null);
  };

  const openDrive = () => {
    setDriveOpen(true);
    setHomeOpenState(false);
    if (tabsRef.current.length) commit(tabsRef.current, null);
  };

  const requestArchive = (path: string) => {
    setArchiveRequest(path);
    setArchiveNonce((value) => value + 1);
    openDrive();
  };

  const closeDrive = () => {
    setDriveOpen(false);
    if (activeRef.current === null && tabsRef.current.length) {
      const targetId =
        lastFileIdRef.current && tabsRef.current.some((tab) => tab.id === lastFileIdRef.current)
          ? lastFileIdRef.current
          : tabsRef.current[tabsRef.current.length - 1]?.id || null;
      commit(tabsRef.current, targetId);
    }
  };

  const closeHome = () => {
    setHomeOpenState(false);
    if (activeRef.current === null) {
      const targetId =
        lastFileIdRef.current && tabsRef.current.some((t) => t.id === lastFileIdRef.current)
          ? lastFileIdRef.current
          : tabsRef.current[tabsRef.current.length - 1]?.id || null;
      commit(tabsRef.current, targetId);
    }
  };

  const autosave = useAutosave({
    tabs,
    tabsRef,
    snapshotTabs: () => snapshotTabs(),
    restoreTab: (tab) => {
      if (tabsRef.current.some((item) => item.id === tab.id)) return;
      commit([...tabsRef.current, tab]);
    },
    replaceTab: (saved) => {
      commit(tabsRef.current.map((item) => (item.id === saved.id ? saved : item)));
    },
    onAutosaved: () => {
      void refreshLists();
      setLastSavedTime(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
    },
  });

  const refreshLists = useCallback(async () => {
    setRecentFiles(await getRecentFiles());
    setDrafts(await getAllDrafts());
    setListsRevision((value) => value + 1);
  }, []);

  const ask = useCallback((title: string, message: string, buttons: string[]) => {
    if (isDesktopPlatform()) return getPlatformAdapter().choose(title, message, buttons);
    return new Promise<string | null>((resolve) => {
      choiceRef.current = resolve;
      setChoice({ title, message, buttons });
    });
  }, []);

  const resolveChoice = (value: string | null) => {
    setChoice(null);
    const resolve = choiceRef.current;
    choiceRef.current = null;
    resolve?.(value);
  };

  const activeTab = tabs.find((tab) => tab.id === activeId) || null;

  useEffect(() => {
    applyStoredTheme();
    return watchSystemTheme(() => {
      if (readThemePreference() === 'system') applyStoredTheme();
    });
  }, []);

  useEffect(() => {
    void loadCustomFonts().then(() => startFontPackCache());
    return subscribeFontPack(() => setFontPack(getFontPackState()));
  }, []);

  useEffect(() => subscribeFonts(() => setFontRevision((value) => value + 1)), []);

  const activeFontKey = activeTab
    ? `${activeTab.id}:${defaultFontFor(activeTab.kind)}:${familiesInState(activeTab).join('\n')}`
    : '';

  useEffect(() => {
    if (!activeFontKey || !activeTab) return;
    void ensureFamilies([defaultFontFor(activeTab.kind), ...familiesInState(activeTab)]);
  }, [activeFontKey, activeTab]);

  useEffect(() => {
    document.documentElement.dataset.folioKind = activeTab?.kind || 'home';
  }, [activeTab?.kind]);

  useEffect(() => {
    const title = activeTab ? `Folio — ${activeTab.fileName}${activeTab.isDirty ? ' *' : ''}` : 'Folio';
    setWindowTitle(title);
  }, [activeTab?.fileName, activeTab?.isDirty, activeTab]);

  useEffect(() => {
    refreshLists();
  }, [refreshLists]);

  useEffect(() => {
    if (!choice) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      resolveChoice(null);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [choice]);

  useEffect(() => {
    const dirtyTabs = tabs.filter(
      (tab) => tab.isDirty && tab.id && (tab.kind === 'document' || tab.kind === 'spreadsheet' || tab.kind === 'presentation')
    );
    if (dirtyTabs.length === 0 || !autosave.autosaveSettings.enabled) return;
    const timers = dirtyTabs.map((tab) =>
      window.setTimeout(() => {
        saveDraft({
          id: tab.id!,
          name: tab.fileName,
          kind: tab.kind,
          format: tab.format,
          content: draftContent(tab),
          updatedAt: Date.now(),
          path: tab.filePath,
          cleanHash: tab.cleanHash,
          diskStamp: tab.diskStamp,
          importReport: tab.importReport,
          requiresSaveCopy: tab.requiresSaveCopy,
        }).then(() => {
          refreshLists();
          setLastSavedTime(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
        });
      }, 1500)
    );
    return () => timers.forEach((timer) => window.clearTimeout(timer));
  }, [tabs, refreshLists, autosave.autosaveSettings.enabled]);

  const snapshotTabs = (): TabRef[] =>
    tabsRef.current
      .filter((tab) => tab.id)
      .map((tab) => ({ id: tab.id!, path: tab.filePath, dirty: Boolean(tab.isDirty) }));

  const rememberStamp = async (path?: string): Promise<EditorState['diskStamp']> => {
    if (!path || !isDesktopPlatform()) return null;
    try {
      const status = await getPlatformAdapter().pathStatus(path);
      if (status?.exists && status.modifiedMs != null && status.len != null) {
        return { modifiedMs: status.modifiedMs, len: status.len };
      }
    } catch {
      return null;
    }
    return null;
  };

  const openLoaded = async (item: Incoming): Promise<{ id?: string; error?: string }> => {
    try {
      let file = item.file;
      let name = item.name;
      let handle = item.handle;
      if (!file && item.path) {
        const read = await readFileFromPath(item.path);
        file = read.file;
        name = read.name;
        handle = read.handle;
      }
      if (!file) return { error: t('dialog.couldNotRead') };
      const originalName = name || file.name;
      const loaded = await loadFileToEditor(file, originalName, handle, item.path);
      const tab = finishOpenedTab(loaded, originalName);
      tab.diskStamp = await rememberStamp(tab.filePath);
      commit([...tabsRef.current, tab]);
      return { id: tab.id };
    } catch (err: any) {
      return { error: err?.message || t('dialog.couldNotOpen') };
    }
  };

  const insertDraft = (draft: DraftItem, replaceId?: string): string => {
    const tab = tabFromDraft({ ...draft, id: replaceId || draft.id });
    if (replaceId) {
      commit(tabsRef.current.map((item) => (item.id === replaceId ? { ...tab, id: replaceId } : item)));
      return replaceId;
    }
    const already = tabsRef.current.find((item) => item.id === tab.id);
    if (already?.id) return already.id;
    commit([...tabsRef.current, tab]);
    return tab.id!;
  };

  const writeTab = async (tab: EditorState): Promise<SaveOutcome> => {
    try {
      const result = await saveEditorContent(tab, {
        saveAs: false,
        format: tab.format,
        fileName: tab.fileName,
      });
      if (!result.success || !result.updatedState) return 'cancelled';
      const saved = stampClean({ ...tab, ...result.updatedState, id: tab.id });
      saved.diskStamp = await rememberStamp(saved.filePath);
      commit(tabsRef.current.map((item) => (item.id === tab.id ? saved : item)));
      if (tab.id) await clearDraft(tab.id);
      await saveVersionSnapshot(saved, 'Saved to disk');
      if (saved.filePath || saved.fileHandle) {
        await addRecentFile({
          id: `file_${saved.filePath || saved.fileName}_${Date.now()}`,
          name: saved.fileName,
          kind: saved.kind,
          format: saved.format,
          handle: saved.fileHandle,
          path: saved.filePath,
        });
      }
      await refreshLists();
      return 'ok';
    } catch (err: any) {
      await ask(t('dialog.saveFailed'), err?.message || t('dialog.couldNotSave'), ['OK']);
      return 'failed';
    }
  };

  const executeSaveTarget = async (
    tab: EditorState,
    target: { path?: string; handle?: FileSystemFileHandle; rawName: string; formatHint?: SupportedFormat }
  ): Promise<SaveOutcome> => {
    if (tab.requiresSaveCopy && (
      (target.path && tab.filePath && pathsMatch(target.path, tab.filePath)) ||
      (target.handle && tab.fileHandle && await target.handle.isSameEntry(tab.fileHandle))
    )) {
      await ask(t('dialog.cannotSave'), t('dialog.sourceLossOriginal'), ['OK']);
      return 'failed';
    }
    const resolved = resolvePickedName(target.rawName, tab.kind, tab.fileName, target.formatHint || tab.format);
    if (!resolved.ok) {
      await ask(t('dialog.cannotSave'), resolved.message, ['OK']);
      return 'failed';
    }

    if (target.path) {
      const conflict = tabsRef.current.find((t) => t.id !== tab.id && pathsMatch(t.filePath, target.path));
      if (conflict) {
        await ask(t('dialog.alreadyOpen'), t('dialog.alreadyOpenNamed', { name: resolved.fileName }), ['OK']);
        return 'failed';
      }
    }
    if (target.handle) {
      const owner = await findTabByHandle(
        tabsRef.current.filter((t) => t.id && t.id !== tab.id),
        target.handle
      );
      if (owner) {
        await ask(t('dialog.alreadyOpen'), t('dialog.alreadyOpenThat'), ['OK']);
        return 'failed';
      }
    }

    const lossy = isLossySave(tab.format, resolved.format);
    if (lossy) {
      const activeSheet = getActiveSheet(tab.spreadsheetData);
      const msg = lossyWarningMessage(resolved.format, activeSheet?.name);
      const choice = await ask(t('dialog.saveAs'), msg, ['Save', 'Cancel']);
      if (choice !== 'Save') {
        return 'cancelled';
      }
    }

    try {
      const isDownloadFallback = !target.path && !target.handle;
      const result = await saveEditorContent(
        {
          ...tab,
          filePath: target.path,
          fileHandle: target.handle,
        },
        {
          saveAs: isDownloadFallback,
          format: resolved.format,
          fileName: resolved.fileName,
        }
      );

      if (!result.success || !result.updatedState) return 'cancelled';

      let updatedTab: EditorState = {
        ...tab,
        ...result.updatedState,
        id: tab.id,
        filePath: target.path,
        fileHandle: target.handle,
        fileName: resolved.fileName,
        format: resolved.format,
        requiresSaveCopy: false,
      };

      if (lossy && result.bytes) {
        const text = new TextDecoder('utf-8').decode(result.bytes);
        if (resolved.format === 'txt') {
          updatedTab.documentContent = htmlToDocument(plainTextToHtml(text));
        } else if (resolved.format === 'md') {
          updatedTab.documentContent = htmlToDocument(markdownToHtml(text));
        } else if (resolved.format === 'csv') {
          const { sheets } = importCsvTsv(text, resolved.fileName, false);
          updatedTab.spreadsheetData = sheets;
        } else if (resolved.format === 'tsv') {
          const { sheets } = importCsvTsv(text, resolved.fileName, true);
          updatedTab.spreadsheetData = sheets;
        }
        updatedTab.historyEpoch = (tab.historyEpoch || 0) + 1;
      }

      updatedTab = stampClean(updatedTab);
      setLastSavedTime(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
      updatedTab.diskStamp = await rememberStamp(updatedTab.filePath);
      commit(tabsRef.current.map((item) => (item.id === tab.id ? updatedTab : item)));

      if (tab.id) await clearDraft(tab.id);
      await saveVersionSnapshot(updatedTab, 'Saved as copy / disk');

      if (updatedTab.filePath || updatedTab.fileHandle) {
        await addRecentFile({
          id: `file_${updatedTab.filePath || updatedTab.fileName}_${Date.now()}`,
          name: updatedTab.fileName,
          kind: updatedTab.kind,
          format: updatedTab.format,
          handle: updatedTab.fileHandle,
          path: updatedTab.filePath,
        });
      }
      await refreshLists();
      return 'ok';
    } catch (err: any) {
      await ask(t('dialog.saveFailed'), err?.message || t('dialog.couldNotSave'), ['OK']);
      return 'failed';
    }
  };

  const pickAndSave = async (tab: EditorState): Promise<SaveOutcome> => {
    const canPick = isDesktopPlatform() || hasSaveFilePicker();
    if (!canPick) {
      setShowSaveAs(true);
      return 'cancelled';
    }

    const suggested = suggestedSaveName(tab.fileName, tab.format);
    const filters = saveFiltersForKind(tab.kind, tab.format);

    const picked = await getPlatformAdapter().pickSaveTarget(suggested, filters);
    if (!picked || (!picked.path && !picked.handle)) {
      return 'cancelled';
    }

    return executeSaveTarget(tab, {
      path: picked.path,
      handle: picked.handle,
      rawName: picked.name,
      formatHint: tab.format,
    });
  };

  const saveTab = async (
    tab: EditorState,
    mode: 'save' | 'save-as' = 'save',
    arg3?: any,
    arg4?: any,
    arg5?: boolean
  ): Promise<SaveOutcome> => {
    const held = typeof arg3 === 'boolean' ? arg3 : Boolean(arg5);
    if (!held) {
      if (busyRef.current) return 'cancelled';
      busyRef.current = true;
    }
    try {
      const current = tabsRef.current.find((item) => item.id === tab.id) || tab;
      const hasSafe = current.filePath ? isSafeSavePath(current.filePath) : Boolean(current.fileHandle);

      if (current.requiresSaveCopy && mode === 'save') {
        const items = current.importReport?.skippedFeatures.slice(0, 4).join(', ') ||
          current.importReport?.warnings.slice(0, 4).map((warning) => warning.item).join(', ') ||
          t('import.fallback');
        const choice = await ask(t('dialog.saveAs'), t('dialog.sourceLossCopy', { items }), ['Save a Copy', 'Cancel']);
        if (choice !== 'Save a Copy') return 'cancelled';
      }
      if (mode === 'save-as' || !hasSafe || current.requiresSaveCopy) {
        return pickAndSave(current);
      }

      if (current.filePath && isDesktopPlatform()) {
        let status: PathStatus | null = null;
        try {
          await getPlatformAdapter().allowPath(current.filePath);
          status = await getPlatformAdapter().pathStatus(current.filePath);
        } catch {
          status = null;
        }
        const decision = decideSave({
          selfId: current.id || '',
          targetPath: current.filePath,
          status,
          stamp: current.diskStamp,
          openTabs: snapshotTabs(),
        });
        if (decision.kind === 'already-open') {
          await ask(t('dialog.alreadyOpen'), t('dialog.alreadyOpenThat'), ['OK']);
          return 'failed';
        }
        if (decision.kind === 'save-as') return pickAndSave(current);
        if (decision.kind === 'conflict') {
          const choice = await ask(
            t('dialog.fileChanged'),
            t('dialog.changedOverwrite', { name: current.fileName }),
            [...CONFLICT_BUTTONS]
          );
          if (choice === 'Overwrite') return writeTab(current);
          if (choice === 'Save As') return pickAndSave(current);
          return 'cancelled';
        }
      }

      return writeTab(current);
    } finally {
      if (!held) busyRef.current = false;
    }
  };

  const runOpen = async (items: Incoming[], held = false) => {
    if (!held) {
      if (busyRef.current) return;
      busyRef.current = true;
    }
    try {
    const draftsNow = drafts.length ? drafts : await getAllDrafts();
    const prepared = await Promise.all(
      items.map(async (item) => {
        const next = { ...item };
        if (next.handle && !next.existingTabId) {
          const match = await findTabByHandle(tabsRef.current, next.handle);
          if (match) next.existingTabId = match;
        }
        if (next.path) {
          if (next.hasDraft == null) {
            next.hasDraft = draftsNow.some((draft) => draft.path && pathsMatch(draft.path, next.path));
            next.draft = next.draft || draftsNow.find((draft) => draft.path && pathsMatch(draft.path, next.path));
          }
        }
        return next;
      })
    );

    const hadActive = Boolean(activeRef.current);
    const plan = planOpenBatch(prepared, snapshotTabs(), hadActive);
    const failures: { name: string; message: string }[] = [];
    let opened = false;

    for (const step of plan.actions) {
      const item = prepared.find((entry) => entry.key === step.key);
      if (!item) continue;
      const action = step.action;
      if (action.type === 'ignore' || action.type === 'skip') continue;
      if (action.type === 'fail') {
        failures.push({ name: item.name || item.key, message: action.message });
        continue;
      }
      if (action.type === 'focus' || action.type === 'focus-dirty') {
        commit(tabsRef.current, action.tabId);
        if (action.type === 'focus-dirty') {
          await ask(t('dialog.alreadyOpen'), action.message, ['OK']);
        }
        continue;
      }
      if (action.type === 'ask-reload') {
        commit(tabsRef.current, action.tabId);
        const choice = await ask(t('dialog.fileChanged'), t('dialog.changedReload', { name: item.name }), [...RELOAD_BUTTONS]);
        if (choice === 'Reload') {
          const loaded = await openLoaded({ ...item, path: undefined });
          const fresh = loaded.id ? tabsRef.current.find((tab) => tab.id === loaded.id) : undefined;
          const previous = tabsRef.current.find((tab) => tab.id === action.tabId);
          if (!loaded.id || !fresh || !previous) {
            failures.push({ name: item.name, message: loaded.error || t('dialog.couldNotReload') });
            if (fresh) commit(tabsRef.current.filter((tab) => tab.id !== fresh.id), action.tabId);
          } else {
            const replaced = {
              ...fresh,
              id: previous.id,
              filePath: previous.filePath || fresh.filePath,
              fileHandle: previous.fileHandle || fresh.fileHandle,
            };
            replaced.diskStamp = await rememberStamp(replaced.filePath);
            commit(
              tabsRef.current.filter((tab) => tab.id !== fresh.id).map((tab) => (tab.id === previous.id ? replaced : tab)),
              previous.id
            );
          }
        }
        continue;
      }
      if (action.type === 'ask-draft') {
        const choice = await ask(
          t('dialog.recovered'),
          t('dialog.recoveredAsk', { name: item.name }),
          [...DRAFT_OPEN_BUTTONS]
        );
        if (choice === 'Restore' && item.draft) {
          const id = insertDraft(item.draft);
          if (!hadActive && !opened) commit(tabsRef.current, id);
          opened = true;
        } else {
          const loaded = await openLoaded(item);
          if (loaded.id) {
            if (!hadActive && !opened) commit(tabsRef.current, loaded.id);
            opened = true;
          } else failures.push({ name: item.name, message: loaded.error || t('dialog.couldNotOpen') });
        }
        continue;
      }
      if (action.type === 'ask-replace') {
        const choice = await ask(
          t('dialog.recovered'),
          t('dialog.replaceAsk', { name: item.name }),
          [...DRAFT_REPLACE_BUTTONS]
        );
        if (choice === 'Replace' && item.draft) insertDraft(item.draft, action.tabId);
        commit(tabsRef.current, action.tabId);
        continue;
      }
      if (item.intent === 'draft' && item.draft) {
        const id = insertDraft(item.draft);
        if (!hadActive && !opened) commit(tabsRef.current, id);
        opened = true;
        continue;
      }
      const loaded = await openLoaded(item);
      if (loaded.id) {
        if (!hadActive && !opened) commit(tabsRef.current, loaded.id);
        opened = true;
      } else failures.push({ name: item.name, message: loaded.error || t('dialog.couldNotOpen') });
    }

    if (failures.length) {
      await ask(t('dialog.someFailed'), failures.map((failure) => `${failure.name}: ${failure.message}`).join('\n'), ['OK']);
    }
    await refreshLists();
    } finally {
      if (!held) busyRef.current = false;
    }
  };

  const filesToIncoming = async (files: PlatformFileResult[]): Promise<Incoming[]> => {
    const knownDrafts = await getAllDrafts();
    const incoming: Incoming[] = [];
    for (const file of files) {
      let diskNewer = false;
      if (file.path && isDesktopPlatform()) {
        try {
          await getPlatformAdapter().allowPath(file.path);
          const status = await getPlatformAdapter().pathStatus(file.path);
          const tab = tabsRef.current.find((item) => item.filePath && pathsMatch(item.filePath, file.path));
          diskNewer = isDiskNewer(tab?.diskStamp, status);
        } catch {
          diskNewer = false;
        }
      }
      const draft = file.path ? knownDrafts.find((item) => item.path && pathsMatch(item.path, file.path)) : undefined;
      incoming.push({
        key: file.path || `${file.name}-${incoming.length}`,
        path: file.path,
        name: file.name,
        file: file.file,
        handle: file.handle,
        hasDraft: Boolean(draft),
        draft,
        diskNewer,
      });
    }
    return incoming;
  };

  const openPicked = async (files: PlatformFileResult[], held = false) => {
    if (!files.length) return;
    const key = files.map((file) => file.name).join('\0');
    const now = Date.now();
    if (key && key === lastDropRef.current.key && now - lastDropRef.current.at < 1000) return;
    lastDropRef.current = { key, at: now };
    const archives = files.filter((file) => file.path && isArchiveName(file.name));
    const loose = files.filter((file) => !file.path && isArchiveName(file.name));
    const documents = files.filter((file) => !isArchiveName(file.name));
    if (archives[0]?.path) requestArchive(archives[0].path);
    if (loose.length) await ask(t('drive.title'), t('drive.desktopArchive'), ['OK']);
    if (documents.length) await runOpen(await filesToIncoming(documents), held);
  };

  const openPaths = async (paths: string[], held = false) => {
    const archive = paths.find((path) => isArchiveName(path.split(/[\\/]/).pop() || path));
    const rest = paths.filter((path) => !isArchiveName(path.split(/[\\/]/).pop() || path));
    if (archive) requestArchive(archive);
    if (!rest.length) return;
    const files: PlatformFileResult[] = [];
    const failures: Incoming[] = [];
    for (const path of rest) {
      try {
        if (isDesktopPlatform()) {
          const alreadyLocal = tabsRef.current.some((t) => t.filePath && pathsMatch(t.filePath, path));
          if (!alreadyLocal) {
            const owner = await findPathOwner(path);
            if (owner) {
              await focusWindow(owner, path);
              continue;
            }
          }
          await getPlatformAdapter().allowPath(path);
        }
        files.push(await readFileFromPath(path));
      } catch (err: any) {
        failures.push({ key: path, path, name: path.split(/[\\/]/).pop() || path, error: err?.message || t('dialog.couldNotOpen') });
      }
    }
    if (files.length === 0 && failures.length === 0) return;
    await runOpen([...(await filesToIncoming(files)), ...failures], held);
  };

  const openRecent = async (item: RecentItem) => {
    if (busyRef.current) return;
    busyRef.current = true;
    try {
    if (isDesktopPlatform() && item.path) {
      try {
        await getPlatformAdapter().allowPath(item.path);
        const status = await getPlatformAdapter().pathStatus(item.path);
        if (status && !status.exists) {
          await ask(t('dialog.cannotFind'), t('dialog.cannotFindBody', { name: item.name }), ['OK']);
          if (shouldRemoveRecent(status)) await removeRecentFile(item.id);
          await refreshLists();
          return;
        }
      } catch (err: any) {
        if (String(err?.message || err).includes('native file action')) {
          await openPicked(await pickFilesToOpen(), true);
          return;
        }
        await ask(t('dialog.cannotOpen'), err?.message || t('dialog.couldNotOpen'), ['OK']);
        return;
      }
      await openPaths([item.path], true);
      return;
    }
    if (item.handle) {
      const permitted = await verifyPermission(item.handle, false);
      if (permitted) {
        const file = await item.handle.getFile();
        await openPicked([{ file, name: file.name, handle: item.handle }], true);
        return;
      }
    }
    const picked = await pickFilesToOpen();
    await openPicked(picked, true);
    } finally {
      busyRef.current = false;
    }
  };

  const closeTab = async (id: string, quitting = false, held = false): Promise<boolean> => {
    if (!held) {
      if (busyRef.current) return false;
      busyRef.current = true;
    }
    try {
      const tab = tabsRef.current.find((item) => item.id === id);
      if (!tab) return true;
      if (tab.isDirty) {
        commit(tabsRef.current, id);
        const choice = await ask(t('dialog.saveChanges'), t('dialog.saveChangesBody', { name: tab.fileName }), [...SAVE_BUTTONS]);
        if (choice === 'Save') {
          const outcome = await saveTab(tab, 'save', undefined, undefined, true);
          if (!closeContinues('Save', outcome)) {
            commit(tabsRef.current, id);
            return false;
          }
        } else if (!closeContinues(choice)) {
          commit(tabsRef.current, id);
          return false;
        } else {
          if (tab.id) await clearDraft(tab.id);
          commit(tabsRef.current.map((item) => (item.id === id ? { ...item, isDirty: false } : item)));
        }
      }
      if (!quitting) {
        const remaining = tabsRef.current.filter((item) => item.id !== id);
        if (remaining.length === 0) {
          setHomeOpenState(false);
          lastFileIdRef.current = null;
          commit([], null);
        } else {
          let nextActive = activeRef.current;
          if (activeRef.current === id) {
            nextActive = remaining[remaining.length - 1]?.id || null;
          }
          if (lastFileIdRef.current === id) {
            lastFileIdRef.current = nextActive && nextActive !== id ? nextActive : remaining[remaining.length - 1]?.id || null;
          }
          commit(remaining, nextActive);
        }
      }
      await refreshLists();
      return true;
    } finally {
      if (!held) busyRef.current = false;
    }
  };

  const confirmClose = async () => {
    if (busyRef.current) return false;
    busyRef.current = true;
    try {
      let index = 0;
      while (index < tabsRef.current.length) {
        const dirtyAt = nextDirtyIndex(
          tabsRef.current.map((tab) => ({ dirty: Boolean(tab.isDirty) })),
          index
        );
        if (dirtyAt < 0) break;
        const tab = tabsRef.current[dirtyAt];
        const closed = await closeTab(tab.id!, true, true);
        if (!closed) return false;
        if (tabsRef.current.some((item) => item.id === tab.id && item.isDirty)) return false;
        index = dirtyAt + 1;
      }
      for (const tab of tabsRef.current) {
        if (tab.id) await clearDraft(tab.id);
      }
      await autosave.markCleanShutdown();
      return true;
    } finally {
      busyRef.current = false;
    }
  };

  useEffect(() => {
    const bump = (lng: string) => setUiLanguage(lng);
    i18n.on('languageChanged', bump);
    return () => {
      i18n.off('languageChanged', bump);
    };
  }, []);

  useEffect(() => {
    const stopClose = setupCloseGuard(
      () => tabsRef.current.some((tab) => tab.isDirty),
      () => actionsRef.current.confirmClose()
    );
    const stopDrop = setupFileDropHandler((files) => {
      void actionsRef.current.openFiles(files);
    });
    const stopOpen = setupOpenRequestHandler((paths) => {
      void actionsRef.current.openPaths(paths);
    });
    if (isDesktopPlatform()) {
      void takeDetachedPayload()
        .then((raw) => {
          if (!raw) return;
          try {
            const parsed = JSON.parse(raw) as any;
            if (isPresenterWindow) {
              setPresenterAuxPayload(parsed);
              return;
            }
            const hydrated: EditorState = {
              ...parsed,
              pdfData: parsed.pdfBytes ? new Uint8Array(parsed.pdfBytes) : undefined,
              imageData: parsed.imageBytes ? new Uint8Array(parsed.imageBytes) : undefined,
            };
            delete (hydrated as any).pdfBytes;
            delete (hydrated as any).imageBytes;
            const id = hydrated.id || newTabId();
            hydrated.id = id;
            commit([...tabsRef.current, hydrated], id);
          } catch {
            // ignore malformed payload
          }
        })
        .catch(() => undefined);
      getPlatformAdapter()
        .takeLaunchPaths()
        .then((paths) => {
          if (paths.length) void actionsRef.current.openPaths(paths);
        })
        .catch(() => undefined);
    }
    return () => {
      stopClose();
      stopDrop();
      stopOpen();
    };
  }, [isPresenterWindow]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const blocked = Boolean(choice) || showSaveAs || showImportReport || busyRef.current;
      const hasActiveTab = Boolean(activeRef.current);
      const isF12 = event.key === 'F12';
      const isF5 = event.key === 'F5';
      const mod = event.ctrlKey || event.metaKey;
      const isCtrlShiftS = Boolean(mod && event.shiftKey && event.key.toLowerCase() === 's');
      if (mod && event.shiftKey && !event.altKey && event.key.toLowerCase() === 'f') {
        event.preventDefault();
        if (!blocked) setTabSearchOpen((open) => !open);
        return;
      }
      const isPromptOpen = blocked || tabSearchOpen;

      if (event.key === '?' && !mod && !event.altKey) {
        const target = event.target as HTMLElement | null;
        const isEditing = target && (
          target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable ||
          Boolean(target.closest('.ProseMirror')) ||
          Boolean(target.closest('.luckysheet-input-box'))
        );
        if (!isEditing && !isPromptOpen) {
          event.preventDefault();
          setShowShortcuts((prev) => !prev);
          return;
        }
      }

      if (isF5 && !mod && !event.altKey) {
        const currentTab = tabsRef.current.find((t) => t.id === activeRef.current);
        if (currentTab?.kind === 'presentation') {
          event.preventDefault();
          setSlideshowState({ active: true, mode: event.shiftKey ? 'current' : 'beginning' });
          return;
        }
      }

      if (isF12 || isCtrlShiftS) {
        event.preventDefault();
        if (isPromptOpen || !hasActiveTab) return;
        void actionsRef.current.saveAsActive();
        return;
      }

      if (!mod) return;
      const key = event.key.toLowerCase();
      const handled = key === 's' || key === 'w' || key === 'o' || key === 'p' || key === 'n' || key === 'tab';
      if (!handled) return;
      event.preventDefault();
      if (busyRef.current || isPromptOpen) return;
      if (key === 's') {
        if (!event.shiftKey) void actionsRef.current.saveActive();
      } else if (key === 'w') {
        void actionsRef.current.closeActive();
      } else if (key === 'o') {
        void pickFilesToOpen().then((files) => actionsRef.current.openFiles(files));
      } else if (key === 'p') {
        void actionsRef.current.printActive();
      } else if (key === 'n') {
        actionsRef.current.newActive();
      } else {
        actionsRef.current.cycle(event.shiftKey);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [choice, showSaveAs, showImportReport, tabSearchOpen]);

  const createFromUserTemplate = async (templateId: string, kind: DocumentKind) => {
    const template = (await getUserTemplates()).find((item) => item.id === templateId);
    if (!template) {
      createNew(kind);
      return;
    }
    const fileName = nextFileName(
      template.kind,
      tabsRef.current.map((item) => item.fileName),
    );
    const format = template.kind === 'spreadsheet' ? 'xlsx' : template.kind === 'presentation' ? 'pptx' : 'docx';
    const book = template.kind === 'spreadsheet' ? sheetsFromDraft(template.content) : {};
    const tab: EditorState = {
      id: newTabId(),
      kind: template.kind,
      fileName,
      format,
      isDirty: true,
      documentContent: template.kind === 'document' ? (structuredClone(template.content) as any) : undefined,
      spreadsheetData: template.kind === 'spreadsheet' ? (structuredClone(book.sheets ?? []) as any) : undefined,
      spreadsheetNames: template.kind === 'spreadsheet' && book.names ? structuredClone(book.names) : undefined,
      presentationData: template.kind === 'presentation' ? (structuredClone(template.content) as any) : undefined,
    };
    commit([...tabsRef.current, tab], tab.id || null);
  };

  const saveActiveAsTemplate = async () => {
    const tab = tabsRef.current.find((item) => item.id === activeRef.current);
    if (!tab || (tab.kind !== 'document' && tab.kind !== 'spreadsheet' && tab.kind !== 'presentation')) return;
    setTemplateNameDraft(tab.fileName.replace(/\.[^.]+$/, ''));
  };

  const confirmSaveAsTemplate = async (name: string) => {
    setTemplateNameDraft(null);
    const tab = tabsRef.current.find((item) => item.id === activeRef.current);
    if (!tab || (tab.kind !== 'document' && tab.kind !== 'spreadsheet' && tab.kind !== 'presentation')) return;
    let content: unknown = editorPayload(tab);
    if (tab.kind === 'spreadsheet' && Array.isArray(content)) content = structuredClone(content);
    try {
      await saveUserTemplate({ kind: tab.kind, name, content });
      await ask(t('templates.saveAsTemplate'), t('templates.savedAsTemplate', { name: name.trim() }), ['OK']);
    } catch (err: any) {
      await ask(t('templates.saveAsTemplate'), err?.message || String(err), ['OK']);
    }
  };

  const showInDrive = (path: string | undefined) => {
    if (!path) return;
    setRevealRequest(path);
    setRevealNonce((value) => value + 1);
    openDrive();
  };

  const createNew = (kind: DocumentKind, templateId?: string) => {
    if (templateId && isUserTemplateId(templateId)) {
      void createFromUserTemplate(templateId, kind);
      return;
    }
    let tab: EditorState;
    if (templateId) {
      const template = getGalleryTemplateById(templateId) ?? getTemplateById(templateId);
      if (template) {
        const fileName = nextFileName(
          template.kind,
          tabsRef.current.map((item) => item.fileName),
        );
        const format =
          template.kind === 'spreadsheet'
            ? 'xlsx'
            : template.kind === 'presentation'
              ? 'pptx'
              : 'docx';
        const content = template.getContent();
        tab = {
          id: newTabId(),
          kind: template.kind,
          fileName,
          format,
          isDirty: true,
          documentContent: template.kind === 'document' ? (content as any) : undefined,
          spreadsheetData: template.kind === 'spreadsheet' ? (content as any) : undefined,
          presentationData: template.kind === 'presentation' ? (content as any) : undefined,
        };
      } else {
        tab = blankTab(kind, tabsRef.current.map((item) => item.fileName));
      }
    } else {
      tab = blankTab(kind, tabsRef.current.map((item) => item.fileName));
    }
    commit([...tabsRef.current, tab], tab.id || null);
  };

  useEffect(() => {
    if (!isDesktopPlatform()) return;
    const paths = tabs.map((t) => t.filePath).filter((p): p is string => Boolean(p));
    void registerOpenPaths(paths).catch(() => undefined);
  }, [tabs]);

  const updateActive = (partial: Partial<EditorState>) => {
    const id = activeRef.current;
    if (!id) return;
    commit(tabsRef.current.map((tab) => (tab.id === id ? applyEdit(tab, partial) : tab)));
  };

  const updateActiveMetadata = (meta: Partial<FileMetadata>) => {
    const id = activeRef.current;
    if (!id) return;
    const current = tabsRef.current.find((t) => t.id === id);
    if (!current) return;
    updateActive({ metadata: { ...current.metadata, ...meta } });
  };

  const restoreSnapshotToActive = (snap: VersionSnapshot) => {
    const id = activeRef.current;
    if (!id) return;
    const current = tabsRef.current.find((t) => t.id === id);
    if (!current) return;
    const partial: Partial<EditorState> = {
      historyEpoch: (current.historyEpoch || 0) + 1,
    };
    if (current.kind === 'document') partial.documentContent = snap.content;
    else if (current.kind === 'spreadsheet') partial.spreadsheetData = snap.content;
    else if (current.kind === 'presentation') partial.presentationData = snap.content;
    updateActive(partial);
  };

  const handleDetachTab = async (id: string) => {
    if (!isDesktopPlatform()) return;
    const target = tabsRef.current.find((t) => t.id === id);
    if (!target) return;
    const serializable: Record<string, unknown> = {
      ...target,
      fileHandle: undefined,
      pdfData: undefined,
      imageData: undefined,
      pdfBytes: target.pdfData ? Array.from(target.pdfData) : undefined,
      imageBytes: target.imageData ? Array.from(target.imageData) : undefined,
    };
    const label = await detachTab(JSON.stringify(serializable), `Folio — ${target.fileName}`);
    if (!label) return;
    if (splitTabId === id) setSplitTabId(null);
    const remaining = tabsRef.current.filter((item) => item.id !== id);
    if (remaining.length === 0) {
      setHomeOpenState(false);
      lastFileIdRef.current = null;
      commit([], null);
    } else {
      const nextActive = activeRef.current === id ? remaining[remaining.length - 1]?.id || null : activeRef.current;
      commit(remaining, nextActive);
    }
  };

  const handleToggleSplit = (id: string) => {
    setSplitTabId((prev) => (prev === id ? null : id));
  };

  const printActive = async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    try {
      const tab = tabsRef.current.find((item) => item.id === activeRef.current);
      if (!tab) return;
      const count = tab.kind === 'spreadsheet' ? tab.spreadsheetData?.length || 1 : tab.kind === 'presentation' ? tab.presentationData?.slides.length || 1 : tab.kind === 'pdf' ? pdfCount : 1;
      let scope: 'current' | 'all' = tab.kind === 'spreadsheet' ? 'current' : 'all';
      if (tab.kind === 'pdf' && printScopeNeeded(tab.kind, count)) {
        const selected = printScopeFromChoice(await ask(t('dialog.print'), t('dialog.printBody', { name: tab.fileName }), printButtons(tab.kind)));
        if (selected === 'cancel') return;
        scope = selected;
      }
      if (tab.kind === 'document' || tab.kind === 'spreadsheet' || tab.kind === 'presentation') {
        setPrintDialog({ tab, mode: 'print' });
        return;
      }
      setPrintJob({ tab, scope });
    } finally {
      busyRef.current = false;
    }
  };

  const savePdfActive = async () => {
    const tab = tabsRef.current.find((item) => item.id === activeRef.current);
    if (!tab || tab.kind === 'pdf' || tab.kind === 'image') return;
    setPrintDialog({ tab, mode: 'export' });
  };

  const savePdfBytes = async (tab: EditorState, bytes: Uint8Array, omissions: string[]) => {
    const baseName = tab.fileName.replace(/\.[^/.]+$/, '');
    const suggested = `${baseName}.pdf`;
    let saveName = suggested;
    let saveHandle: FileSystemFileHandle | undefined;
    let savePath: string | undefined;
    if (isDesktopPlatform() || hasSaveFilePicker()) {
      const picked = await getPlatformAdapter().pickSaveTarget(suggested, [
        { format: 'pdf', label: 'PDF Document', extensions: ['pdf'] },
      ]);
      if (!picked || (!picked.path && !picked.handle)) return;
      saveName = picked.name || suggested;
      saveHandle = picked.handle;
      savePath = picked.path;
    }
    try {
      const saveRes = await getPlatformAdapter().saveFile(bytes, saveName, 'pdf', { handle: saveHandle, path: savePath });
      if (!saveRes.success) {
        await ask(t('dialog.exportFailed'), t('dialog.exportDisk'), ['OK']);
        return;
      }
      if (omissions.length > 0) {
        await ask(t('dialog.exportNotices'), t('dialog.exportNoticesBody', { items: Array.from(new Set(omissions)).join('\n') }), ['OK']);
      }
    } catch (err: any) {
      await ask(t('dialog.exportFailed'), err?.message || t('dialog.exportError'), ['OK']);
    }
  };

  const confirmPrintDialog = async (request: PrintExportRequest, mode: PrintDialogMode) => {
    const job = printDialog;
    setPrintDialog(null);
    if (!job) return;
    if (mode === 'export') {
      await savePdfBytes(job.tab, request.bytes, request.omissions);
      return;
    }
    try {
      const pages = await renderPdfForPrint(request.bytes);
      printRenderedPages(pages, () => {});
    } catch (err: any) {
      await ask(t('dialog.exportFailed'), err?.message || t('dialog.exportError'), ['OK']);
    }
  };

  const editAsDocumentActive = async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    try {
      const tab = tabsRef.current.find((item) => item.id === activeRef.current);
      if (!tab || tab.kind !== 'pdf' || !tab.pdfData) return;

      let result;
      try {
        result = await extractTextFromPdf(tab.pdfData);
      } catch {
        await ask(t('dialog.editFailed'), t('dialog.protected'), ['OK']);
        return;
      }

      if (result.blockCount === 0) {
        await ask(t('dialog.nothing'), t('dialog.nothingBody'), ['OK']);
        return;
      }

      const openNames = tabsRef.current.map((t) => t.fileName);
      const docTitle = nextFileName('document', openNames, tab.fileName);
      let docModel = htmlToDocument(result.html);
      if (result.pageSetup) docModel = applyPageSetup(docModel, clampPageSetup(result.pageSetup));

      const warnings: ImportReport['warnings'] = [
        {
          item: t('dialog.layoutItem'),
          reason: t('dialog.layoutDiscarded'),
        },
      ];
      if (result.skippedPages.length > 0) {
        warnings.push({
          item: t('dialog.skippedEmpty'),
          reason: t('dialog.skippedPages', { pages: result.skippedPages.join(', ') }),
        });
      }
      if (result.columnPages.length > 0) {
        warnings.push({
          item: t('dialog.columnsItem'),
          reason: t('dialog.columnsKept', { pages: result.columnPages.join(', ') }),
        });
      }
      if (result.droppedChromeCount > 0) {
        warnings.push({
          item: t('dialog.chromeItem'),
          reason: t('dialog.chromeDropped', { count: result.droppedChromeCount }),
        });
      }
      if (result.skippedImageCount > 0) {
        warnings.push({
          item: t('dialog.imagesItem'),
          reason: t('dialog.imagesSkipped', { count: result.skippedImageCount }),
        });
      }
      if (!result.pageSetup) {
        warnings.push({
          item: t('dialog.pageSizeItem'),
          reason: t('dialog.pageSizeDefault'),
        });
      }

      const report: ImportReport = {
        fileName: docTitle,
        format: 'docx',
        importedAt: new Date().toISOString(),
        warnings,
        skippedFeatures: [
          t('dialog.skipLayout'),
          t('dialog.skipColumns'),
          t('dialog.skipTables'),
        ],
      };

      const newTab: EditorState = {
        id: newTabId(),
        kind: 'document',
        fileName: docTitle,
        format: 'docx',
        isDirty: true,
        cleanHash: '',
        contentHash: contentHash(docModel),
        documentContent: docModel,
        importReport: report,
        lastSavedAt: new Date(),
      };

      commit([...tabsRef.current, newTab], newTab.id);
      setShowImportReport(true);
    } finally {
      busyRef.current = false;
    }
  };

  actionsRef.current = {
    confirmClose,
    openPaths,
    openFiles: openPicked,
    saveActive: async () => {
      const tab = tabsRef.current.find((item) => item.id === activeRef.current);
      if (tab) await saveTab(tab, 'save');
    },
    saveAsActive: async () => {
      const tab = tabsRef.current.find((item) => item.id === activeRef.current);
      if (tab) await saveTab(tab, 'save-as');
    },
    savePdfActive,
    editAsDocumentActive,
    closeActive: async () => {
      if (homeOpenRef.current && activeRef.current === null) {
        closeHome();
        return;
      }
      if (activeRef.current) await closeTab(activeRef.current);
    },
    printActive,
    newActive: () => {
      if (busyRef.current) return;
      const current = tabsRef.current.find((item) => item.id === activeRef.current);
      createNew(current?.kind && current.kind !== 'pdf' ? current.kind : 'document');
    },
    cycle: (backward: boolean) => {
      if (busyRef.current) return;
      const fileTabs = tabsRef.current;
      const cycleIds: (string | null)[] = fileTabs.map((t) => t.id!);
      if (homeOpenRef.current) {
        cycleIds.push(null);
      }
      if (cycleIds.length < 2) return;

      let index: number;
      if (activeRef.current === null) {
        index = homeOpenRef.current ? cycleIds.length - 1 : 0;
      } else {
        const found = cycleIds.indexOf(activeRef.current);
        index = found >= 0 ? found : 0;
      }

      const nextIndex = backward
        ? (index - 1 + cycleIds.length) % cycleIds.length
        : (index + 1) % cycleIds.length;
      const nextId = cycleIds[nextIndex];
      commit(fileTabs, nextId);
    },
  };

  const onBrowserDrop = async (files: File[]) => {
    await openPicked(files.map((file) => ({ file, name: file.name })));
  };

  const launchPresenterView = async (channelId: string, startIdx: number) => {
    const pres = tabsRef.current.find((t) => t.id === activeRef.current)?.presentationData;
    if (!pres) return;
    const payload = {
      channelId,
      title: pres.title || 'Presentation',
      slides: pres.slides || [],
      masters: pres.masters,
      slideSize: pres.slideSize || '16:9',
      initialIndex: startIdx,
    };
    if (isDesktopPlatform()) {
      const label = await getPlatformAdapter().createAuxWindow(
        'presenter',
        `${pres.title || 'Presentation'} - ${t('ribbon.presenterView')}`,
        JSON.stringify(payload),
        false
      );
      if (label) return;
    }
    setPresenterOpen(payload);
  };

  if (isPresenterWindow) {
    return (
      <div style={{ width: '100vw', height: '100vh', overflow: 'hidden' }}>
        {presenterAuxPayload ? (
          <React.Suspense fallback={null}>
            <PresenterView
              presentation={{
                title: presenterAuxPayload.title || 'Presentation',
                slides: presenterAuxPayload.slides,
                masters: presenterAuxPayload.masters,
                slideSize: presenterAuxPayload.slideSize,
              }}
              initialIndex={presenterAuxPayload.initialIndex}
              syncChannel={presenterAuxPayload.channelId}
              standaloneWindow
              onExit={() => window.close()}
            />
          </React.Suspense>
        ) : (
          <div style={{ padding: 24, color: '#fff', background: '#0f172a', height: '100%' }}>
            {t('loading')}
          </div>
        )}
      </div>
    );
  }

  return (
    <div data-ui-lang={uiLanguage} style={{ display: 'flex', flexDirection: 'column', height: '100vh', width: '100vw', overflow: 'hidden' }}>
      <input
        type="file"
        multiple
        data-testid="global-file-input"
        style={{ display: 'none' }}
        onChange={(event) => {
          const files = event.target.files ? Array.from(event.target.files) : [];
          event.target.value = '';
          if (files.length) void onBrowserDrop(files);
        }}
      />
      {tabs.length > 0 && (
        <TabStrip
          tabs={tabs}
          activeId={activeId || undefined}
          splitId={splitTabId}
          homeOpen={homeOpen}
          onSelect={(id) => {
            if (splitTabId === id) setSplitTabId(null);
            commit(tabsRef.current, id);
          }}
          onClose={(id) => {
            if (splitTabId === id) setSplitTabId(null);
            void closeTab(id);
          }}
          onDetachTab={isDesktopPlatform() ? (id) => void handleDetachTab(id) : undefined}
          onToggleSplit={handleToggleSplit}
          onSelectHome={() => {
            setDriveOpen(false);
            openOrFocusHome();
          }}
          onCloseHome={closeHome}
          onNewTab={openOrFocusHome}
        />
      )}
      {driveOpen && (
        <div style={{ display: driveOpen && !activeId ? 'flex' : 'none', flex: 1, minHeight: 0, flexDirection: 'column' }}>
          <DriveView
            controller={getPlatformAdapter()}
            keysEnabled={Boolean(driveOpen && !activeId)}
            onOpenFile={(file) => void openPicked([file])}
            onClose={closeDrive}
            archivePath={archiveRequest}
            archiveNonce={archiveNonce}
            revealPath={revealRequest}
            revealNonce={revealNonce}
            onOpenRecent={(item) => void openRecent(item)}
          />
        </div>
      )}
      {(tabs.length === 0 || !activeTab) && !(driveOpen && !activeId) ? (
        <StartScreen
          onNew={createNew}
          onOpen={() => void pickFilesToOpen().then((files) => openPicked(files))}
          onOpenRecent={(item) => void openRecent(item)}
          onRestoreDraft={(draft) => void runOpen([{ key: draft.id, name: draft.name, path: draft.path, intent: 'draft', draft }])}
          onDismissDraft={(draft) => void clearDraft(draft.id).then(() => refreshLists())}
          onFileDrop={(files) => void onBrowserDrop(files)}
          onOpenSettings={() => setSettingsOpen(true)}
          onOpenDrive={openDrive}
          listsRevision={listsRevision}
          onShowInDrive={(item) => showInDrive(item.path)}
        />
      ) : activeTab && !(driveOpen && !activeId) ? (
        <>
          <Ribbon
            editorState={activeTab}
            documentEditor={documentEditorInstance}
            zoom={zoom}
            onZoomChange={setZoom}
            onSave={() => void actionsRef.current.saveActive()}
            onSaveAs={() => void actionsRef.current.saveAsActive()}
            onSavePdf={() => void actionsRef.current.savePdfActive()}
            onEditAsDocument={() => void actionsRef.current.editAsDocumentActive()}
            onOpenPdfTools={setPdfTool}
            onCompareDocument={() => setCompareOpen(true)}
            onMailMerge={() => setMailMergeOpen(true)}
            onExportHandout={() => setHandoutOpen(true)}
            onPrint={() => void printActive()}
            onCloseFile={() => activeTab.id && void closeTab(activeTab.id)}
            onNew={createNew}
            onOpen={() => void pickFilesToOpen().then((files) => openPicked(files))}
            onOpenReport={() => setShowImportReport(true)}
            recentFiles={recentFiles}
            drafts={drafts}
            onOpenRecent={(item) => void openRecent(item)}
            onRestoreDraft={(draft) => void runOpen([{ key: draft.id, name: draft.name, path: draft.path, intent: 'draft', draft }])}
            onDismissDraft={(draft) => void clearDraft(draft.id).then(() => refreshLists())}
            onFind={() => setFindSignal((n) => n + 1)}
            onOpenTabSearch={() => setTabSearchOpen(true)}
            onOpenSettings={() => setSettingsOpen(true)}
            onUpdateMetadata={updateActiveMetadata}
            onRestoreSnapshot={restoreSnapshotToActive}
            onOpenDrive={openDrive}
            onSaveAsTemplate={() => void saveActiveAsTemplate()}
            onShowInDrive={() => {
              const tab = tabsRef.current.find((item) => item.id === activeRef.current);
              showInDrive(tab?.filePath || tab?.path);
            }}
            onRevealRecent={(item) => showInDrive(item.path)}
            slideCommands={slideCommands}
            imageCommands={imageCommands}
            slideState={slideState}
            sheetApi={sheetApi}
            showOutline={showOutline}
            onToggleOutline={() => setShowOutline((prev) => !prev)}
            onStartSlideshow={(mode) => setSlideshowState({ active: true, mode, channelId: `pres_${Date.now()}` })}
            onStartPresenter={() => {
              const ch = `pres_${Date.now()}`;
              setSlideshowState({ active: true, mode: 'current', channelId: ch });
              void launchPresenterView(ch, slideIndex);
            }}
            docPageInfo={docPageInfo}
          />
          <ExtensionsHost
            tabsRef={tabsRef}
            activeRef={activeRef}
            activeTab={activeTab}
            documentEditor={documentEditorInstance}
            sheetApi={sheetApi}
            slideCommands={slideCommands}
            slideIndex={slideIndex}
            commitContent={(tabId, partial) => {
              const current = tabsRef.current.find((tab) => tab.id === tabId);
              if (!current) return;
              commit(
                tabsRef.current.map((tab) =>
                  tab.id === tabId ? applyEdit(tab, { ...partial, historyEpoch: (current.historyEpoch || 0) + 1 }) : tab
                )
              );
            }}
            onOpenSettings={() => setSettingsOpen(true)}
          />
          <main className="folio-workspace" style={{ flex: 1, display: 'flex', overflow: 'hidden', position: 'relative' }}>
            <React.Suspense fallback={<div role="status" style={{ padding: 24 }}>{t('loading')}</div>}>
            {activeTab.kind === 'document' && (
              <DocumentEditor
                key={`${activeTab.id}-${activeTab.historyEpoch || 0}`}
                content={activeTab.documentContent || { type: 'doc', content: [{ type: 'paragraph' }] }}
                zoom={zoom}
                onChange={(doc) => updateActive({ documentContent: doc })}
                onEditorReady={setDocumentEditorInstance}
                onSaveShortcut={() => void actionsRef.current.saveActive()}
                findSignal={findSignal}
                findRequest={pendingFind && pendingFind.tabId === activeTab.id ? pendingFind : null}
                onFindRequestHandled={() => setPendingFind(null)}
                onPageInfoChange={setDocPageInfo}
                collabSession={collabEnabled ? collabSession : null}
                showOutline={showOutline}
                onToggleOutline={() => setShowOutline((prev) => !prev)}
              />
            )}
            {activeTab.kind === 'spreadsheet' && (
              <SpreadsheetEditor
                key={`${activeTab.id}-${activeTab.historyEpoch || 0}`}
                sheets={activeTab.spreadsheetData || []}
                names={activeTab.spreadsheetNames}
                onChange={(sheets) => updateActive({ spreadsheetData: sheets })}
                onSaveShortcut={() => void actionsRef.current.saveActive()}
                onWorkbookReady={handleWorkbookReady}
                findSignal={findSignal}
                findRequest={pendingFind && pendingFind.tabId === activeTab.id ? pendingFind : null}
                onFindRequestHandled={() => setPendingFind(null)}
                onSelectionChange={setSheetStats}
              />
            )}
            {activeTab.kind === 'presentation' && (
              <SlideEditor
                key={`${activeTab.id}-${activeTab.historyEpoch || 0}`}
                ref={slideCommands}
                presentation={activeTab.presentationData || { title: activeTab.fileName, slides: [] }}
                onChange={(presentation) => updateActive({ presentationData: presentation })}
                onSaveShortcut={() => void actionsRef.current.saveActive()}
                onActiveSlideChange={setSlideIndex}
                onSelectionChange={setSlideState}
                findSignal={findSignal}
                findRequest={pendingFind && pendingFind.tabId === activeTab.id ? pendingFind : null}
                onFindRequestHandled={() => setPendingFind(null)}
              />
            )}
            {activeTab.kind === 'image' && activeTab.imageData && (
              <ImageViewer
                key={activeTab.id}
                ref={imageCommands}
                imageData={activeTab.imageData}
                format={activeTab.format}
                fileName={activeTab.fileName}
                zoom={zoom}
                onZoomChange={setZoom}
                onCommit={(partial) => updateActive(partial)}
                onSave={() => void actionsRef.current.saveActive()}
                onPasteImage={(bytes, format) => {
                  const ext = format === 'jpg' ? 'jpg' : format;
                  const names = tabsRef.current.map((tab) => tab.fileName);
                  let n = 1;
                  while (names.some((name) => name.toLowerCase() === `picture${n}.${ext}`)) n += 1;
                  const tab = dirtyImageTab(`Picture${n}.${ext}`, bytes, format);
                  commit([...tabsRef.current, tab], tab.id || null);
                }}
              />
            )}
            {activeTab.kind === 'pdf' && activeTab.pdfData && (
              <PdfViewer
                key={activeTab.id}
                pdfData={activeTab.pdfData}
                onPageInfo={({ page, pages }) => {
                  setPdfPage(page);
                  setPdfCount(pages);
                }}
                onEditAsDocument={() => void actionsRef.current.editAsDocumentActive()}
                onOpenTools={() => setPdfTool('merge')}
                onCommitPdf={(nextBytes) => updateActive({ pdfData: nextBytes })}
                onCreateOcrDocument={(text) => {
                  const paragraphs = text
                    .split(/\r?\n/)
                    .map((line) => ({
                      type: 'paragraph',
                      content: line ? [{ type: 'text', text: line }] : [],
                    }));
                  const fileName = nextFileName(
                    'document',
                    tabsRef.current.map((t) => t.fileName),
                    activeTab.fileName
                  );
                  const tab: EditorState = {
                    id: newTabId(),
                    kind: 'document',
                    fileName,
                    format: 'docx',
                    isDirty: true,
                    documentContent: {
                      type: 'doc',
                      content: paragraphs.length ? paragraphs : [{ type: 'paragraph' }],
                    },
                  };
                  commit([...tabsRef.current, tab], tab.id || null);
                }}
                focusRequest={pdfFocus && pdfFocus.tabId === activeTab.id ? pdfFocus : null}
                onFocusHandled={() => setPdfFocus(null)}
              />
            )}
            </React.Suspense>
            {(() => {
              const splitTab = splitTabId && splitTabId !== activeTab.id ? tabs.find((t) => t.id === splitTabId) : null;
              if (!splitTab) return null;
              return (
                <div
                  data-testid="folio-split-pane"
                  style={{
                    flex: '0 0 46%',
                    display: 'flex',
                    flexDirection: 'column',
                    borderLeft: '2px solid var(--folio-accent)',
                    overflow: 'hidden',
                    background: 'var(--folio-bg)',
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      padding: '4px 10px',
                      background: 'var(--folio-ribbon-bg)',
                      borderBottom: '1px solid var(--folio-border-light)',
                      fontSize: 12,
                      fontWeight: 600,
                      color: 'var(--folio-ink)',
                    }}
                  >
                    <span>{splitTab.fileName}</span>
                    <div style={{ display: 'flex', gap: 8 }}>
                      <button
                        type="button"
                        onClick={() => {
                          setSplitTabId(activeTab.id || null);
                          commit(tabsRef.current, splitTab.id || null);
                        }}
                        style={{ background: 'transparent', border: 'none', color: 'var(--folio-teal)', fontSize: 11, cursor: 'pointer' }}
                      >
                        Focus
                      </button>
                      <button
                        type="button"
                        onClick={() => setSplitTabId(null)}
                        style={{ background: 'transparent', border: 'none', color: 'var(--folio-ink-muted)', fontSize: 11, cursor: 'pointer' }}
                      >
                        ×
                      </button>
                    </div>
                  </div>
                  <div style={{ flex: 1, display: 'flex', overflow: 'hidden' }}>
                    <React.Suspense fallback={<div role="status" style={{ padding: 24 }}>{t('loading')}</div>}>
                      {splitTab.kind === 'document' && (
                        <DocumentEditor
                          key={`split-${splitTab.id}-${splitTab.historyEpoch || 0}`}
                          content={splitTab.documentContent || { type: 'doc', content: [{ type: 'paragraph' }] }}
                          zoom={zoom}
                          onChange={(doc) => {
                            commit(tabsRef.current.map((item) => (item.id === splitTab.id ? applyEdit(item, { documentContent: doc }) : item)));
                          }}
                        />
                      )}
                      {splitTab.kind === 'spreadsheet' && (
                        <SpreadsheetEditor
                          key={`split-${splitTab.id}-${splitTab.historyEpoch || 0}`}
                          sheets={splitTab.spreadsheetData || []}
                          onChange={(sheets) => {
                            commit(tabsRef.current.map((item) => (item.id === splitTab.id ? applyEdit(item, { spreadsheetData: sheets }) : item)));
                          }}
                        />
                      )}
                      {splitTab.kind === 'presentation' && (
                        <SlideEditor
                          key={`split-${splitTab.id}-${splitTab.historyEpoch || 0}`}
                          presentation={splitTab.presentationData || { title: splitTab.fileName, slides: [] }}
                          onChange={(presentation) => {
                            commit(tabsRef.current.map((item) => (item.id === splitTab.id ? applyEdit(item, { presentationData: presentation }) : item)));
                          }}
                        />
                      )}
                      {splitTab.kind === 'pdf' && splitTab.pdfData && (
                        <PdfViewer key={`split-${splitTab.id}`} pdfData={splitTab.pdfData} />
                      )}
                    </React.Suspense>
                  </div>
                </div>
              );
            })()}
          </main>
          <StatusBar
            editorState={activeTab}
            documentEditor={documentEditorInstance}
            pageInfo={docPageInfo}
            sheetStats={sheetStats}
            zoom={zoom}
            syncStatus={syncStatus}
            onOpenSync={() => setSyncOpen(true)}
            collabEnabled={collabEnabled}
            collabPeerCount={collabPeerCount}
            collabConnected={collabConnected}
            onOpenCollab={() => setShareSessionOpen(true)}
            onZoomChange={setZoom}
            lastSavedTime={lastSavedTime}
            missingFonts={fontRevision >= 0 ? missingFontNames(familiesInState(activeTab)) : []}
            fontPack={fontPack}
            onRetryFontPack={retryFontPackCache}
          />
        </>
      ) : null}

      {showImportReport && activeTab?.importReport && (
        <ImportReportDialog report={activeTab.importReport} onClose={() => setShowImportReport(false)} />
      )}
      {showSaveAs && activeTab && (
        <SaveAsDialog
          currentKind={activeTab.kind}
          currentFormat={activeTab.format}
          currentFileName={activeTab.fileName}
          onSave={(format, name) => {
            setShowSaveAs(false);
            void executeSaveTarget(activeTab, { rawName: name, formatHint: format });
          }}
          onClose={() => setShowSaveAs(false)}
        />
      )}
      {pdfTool && activeTab?.kind === 'pdf' && activeTab.pdfData && activeTab.id && (
        <PdfToolsDialog
          mode={pdfTool}
          fileName={activeTab.fileName}
          pdfData={activeTab.pdfData}
          currentPage={pdfPage}
          onClose={() => setPdfTool(null)}
          onReplace={(bytes) => {
            const id = activeTab.id!;
            commit(
              tabsRef.current.map((tab) => (tab.id === id ? applyEdit(tab, { pdfData: bytes }) : tab)),
              id
            );
            setPdfTool(null);
          }}
          onCreate={(name, bytes) => {
            const fileName = uniquePdfName(name, tabsRef.current.map((tab) => tab.fileName));
            const tab = dirtyPdfTab(fileName, bytes);
            commit([...tabsRef.current, tab], tab.id || null);
            setPdfTool(null);
          }}
        />
      )}
      {compareOpen && activeTab?.kind === 'document' && activeTab.documentContent && (
        <DiffModal
          currentName={activeTab.fileName}
          currentDoc={activeTab.documentContent}
          canCompareDisk={Boolean(activeTab.filePath || activeTab.fileHandle)}
          onLoadDisk={async () => {
            let loaded: EditorState;
            if (activeTab.filePath) {
              const res = await readFileFromPath(activeTab.filePath);
              loaded = await loadFileToEditor(res.file, res.name, res.handle, res.path);
            } else if (activeTab.fileHandle) {
              const file = await activeTab.fileHandle.getFile();
              loaded = await loadFileToEditor(file, file.name, activeTab.fileHandle);
            } else {
              throw new Error(t('diff.notDocument'));
            }
            if (loaded.kind !== 'document' || !loaded.documentContent) {
              throw new Error(t('diff.notDocument'));
            }
            return { name: loaded.fileName, doc: loaded.documentContent };
          }}
          onPickOther={async () => {
            const picked = await getPlatformAdapter().pickFile();
            if (!picked) return null;
            const loaded = await loadFileToEditor(picked.file, picked.name, picked.handle, picked.path);
            if (loaded.kind !== 'document' || !loaded.documentContent) {
              throw new Error(t('diff.notDocument'));
            }
            return { name: loaded.fileName, doc: loaded.documentContent };
          }}
          onClose={() => setCompareOpen(false)}
        />
      )}
      {mailMergeOpen && activeTab?.kind === 'document' && activeTab.documentContent && (
        <MailMergeDialog
          fileName={activeTab.fileName}
          docContent={activeTab.documentContent}
          onPickDataFile={async () => {
            const picked = await getPlatformAdapter().pickFile();
            if (!picked) return null;
            return { name: picked.name, bytes: new Uint8Array(await picked.file.arrayBuffer()) };
          }}
          onSaveExport={async (bytes, suggestedName, format) => {
            await getPlatformAdapter().saveFile(bytes, suggestedName, format);
          }}
          onClose={() => setMailMergeOpen(false)}
        />
      )}
      {handoutOpen && activeTab?.kind === 'presentation' && activeTab.presentationData && (
        <HandoutDialog
          fileName={activeTab.fileName}
          presentation={activeTab.presentationData}
          onSaveExport={async (bytes, suggestedName, format) => {
            await getPlatformAdapter().saveFile(bytes, suggestedName, format);
          }}
          onClose={() => setHandoutOpen(false)}
        />
      )}
      {choice && <ChoiceDialog title={choice.title} message={choice.message} buttons={choice.buttons} onChoose={resolveChoice} />}
      {settingsOpen && (
        <SettingsDialog
          onClose={() => setSettingsOpen(false)}
          onOpenSync={() => setSyncOpen(true)}
        />
      )}
      {syncOpen && <SyncDialog onClose={() => setSyncOpen(false)} />}
      {collabEnabled && shareSessionOpen && (
        <ShareSessionDialog
          activeSession={collabSession}
          onStartSession={(next) => {
            collabSession?.destroy();
            setCollabSession(next);
          }}
          onLeaveSession={() => {
            collabSession?.destroy();
            setCollabSession(null);
          }}
          onClose={() => setShareSessionOpen(false)}
        />
      )}
      {templateNameDraft !== null && (
        <SaveTemplateDialog initialName={templateNameDraft} onSave={(name) => void confirmSaveAsTemplate(name)} onCancel={() => setTemplateNameDraft(null)} />
      )}
      {autosave.recoveryOpen && autosave.recoveryItems.length > 0 && (
        <RecoveryDialog
          items={autosave.recoveryItems}
          onRestore={(item) => void autosave.restoreRecovery(item)}
          onDiscard={(item) => void autosave.discardRecovery(item)}
          onRestoreAll={() => void autosave.restoreAllRecovery()}
          onDiscardAll={() => void autosave.discardAllRecovery()}
          onClose={() => autosave.setRecoveryOpen(false)}
        />
      )}
      <ShortcutPanel
        open={showShortcuts}
        onClose={() => setShowShortcuts(false)}
        activeKind={activeTab?.kind}
      />
      <TabSearchDialog
        open={tabSearchOpen}
        tabs={tabs}
        onClose={() => setTabSearchOpen(false)}
        onSelect={(hit: TabSearchHit, query, matchCase) => {
          const token = ++findTokenRef.current;
          commit(tabsRef.current, hit.tabId);
          setTabSearchOpen(false);
          if (hit.kind === 'pdf') {
            setPendingFind(null);
            setPdfFocus({ tabId: hit.tabId, page: hit.pdfPage || 1, query, token });
            return;
          }
          setPdfFocus(null);
          setPendingFind({
            tabId: hit.tabId,
            token,
            query,
            matchCase,
            sheetId: hit.sheetId,
            slideIndex: hit.slideIndex,
          });
        }}
      />
      {printDialog && (
        <PrintExportDialog
          tab={printDialog.tab}
          mode={printDialog.mode}
          slideIndex={slideIndex}
          onCancel={() => setPrintDialog(null)}
          onConfirm={confirmPrintDialog}
        />
      )}
      {printJob && (
        <PrintView
          tab={printJob.tab}
          scope={printJob.scope}
          slideIndex={slideIndex}
          pdfPage={pdfPage}
          onDone={() => setPrintJob(null)}
        />
      )}
      {slideshowState?.active && activeTab?.kind === 'presentation' && (
        <React.Suspense fallback={null}><Slideshow
          slides={activeTab.presentationData?.slides || []}
          masters={activeTab.presentationData?.masters}
          slideSize={activeTab.presentationData?.slideSize}
          mode={slideshowState.mode}
          initialIndex={slideIndex}
          presenterChannel={slideshowState.channelId}
          onOpenPresenter={(ch, idx) => void launchPresenterView(ch, idx)}
          onExit={() => {
            setSlideshowState(null);
            setPresenterOpen(null);
          }}
        /></React.Suspense>
      )}
      {presenterOpen && (
        <React.Suspense fallback={null}><PresenterView
          presentation={{
            title: presenterOpen.title || 'Presentation',
            slides: presenterOpen.slides,
            masters: presenterOpen.masters,
            slideSize: presenterOpen.slideSize,
          }}
          initialIndex={presenterOpen.initialIndex}
          syncChannel={presenterOpen.channelId}
          onExit={() => setPresenterOpen(null)}
        /></React.Suspense>
      )}
    </div>
  );
};
