import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useLatest } from './useLatest';
import { t } from '../i18n/instance';
import type { ArchiveInfo, ArchiveTestResult, DriveCollision, DriveCommandOutput, DriveEntry, DriveProgress, DriveVolume, PlatformAdapter, PlatformFileResult, ZipEntryInfo } from '../platform';
import { FileDriveButton } from './FileDriveButton';
import { BatchRenameDialog } from './BatchRenameDialog';
import { FileTypeIcon } from './FileTypeIcon';
import { QuickViewPanel } from './QuickViewPanel';
import { TreePanel } from './TreePanel';
import { PropertiesDialog } from './PropertiesDialog';
import { TransferDialog, type TransferOptions } from './TransferDialog';
import { FileDiffDialog } from './FileDiffDialog';
import { AttributesDialog } from './AttributesDialog';
import { SplitCombineDialog } from './SplitCombineDialog';
import { AdvancedSearchDialog } from './AdvancedSearchDialog';
import { ContentSearchDialog } from './ContentSearchDialog';
import { DriveRecentDialog } from './DriveRecentDialog';
import type { RecentItem } from '../types';
import { DuplicateFinderDialog } from './DuplicateFinderDialog';
import { ArchivePackDialog, type PackSubmitPayload } from './ArchivePackDialog';
import { ArchiveUnpackDialog } from './ArchiveUnpackDialog';
import { RemoteConnectDialog } from './RemoteConnectDialog';
import { NetworkDialog } from './NetworkDialog';
import { ListerViewer, type ListerMode } from './ListerViewer';
import { TextEditorModal } from './TextEditorModal';
import { SettingsDialog } from './SettingsDialog';
import { RecycleBinDialog } from './RecycleBinDialog';
import { ChecksumFileDialog } from './ChecksumFileDialog';
import { FileListExportDialog } from './FileListExportDialog';
import { detectChecksumFormat, type ChecksumFormat } from './checksums';
import { appendToCommandLine, decodeBase64, decodeUue, encodeBase64, encodeUue, formatCopiedNames, type CopyNamesMode } from './tcUtils';
import { BUILTIN_COLUMN_SETS, extractFileMetadata, needsLazyMetadata, type CustomColumnFieldId, type CustomColumnSet, type FileMetadata } from './metadata';
import { buildUserCommandLine } from './userCommands';
import { matchesHotkey } from './settings';
import {
  DEFAULT_DRIVE_SETTINGS,
  loadDriveSettings,
  findHotkeyAction,
  isDefaultHotkeyOfConfigurableAction,
  saveDriveSettings,
  sanitizeDriveSettings,
  type DriveColumnId,
  themeStyleVars,
  type DriveColumnConfig,
  type DriveSettings,
  type HotkeyAction,
} from './settings';
import { loadDriveState, saveDriveState } from './persistence';
import {
  applySelection,
  baseName,
  buildSyncPlan,
  compareFolders,
  canOpenInFolio,
  destIsInsideSource,
  DRIVE_OPEN_LIMIT,
  DRIVE_PREVIEW_LIMIT,
  extensionOf,
  formatBytes,
  formatWhen,
  imageMime,
  isBrowserDrivePath,
  isImageName,
  isTextName,
  archiveFolderStem,
  isArchiveName,
  isHiddenEntry,
  compileQuickFilter,
  isZipName,
  joinPath,
  parentPath,
  pushHistory,
  rootPath,
  formatVolumeOption,
  wildcardMatch,
  invertSelection,
  selectAllEntries,
  selectByMask,
  sortEntries,
  zipChildEntries,
  zipFullName,
  type SortKey,
  type ViewMode,
  type SyncAction,
  type SyncDirection,
} from './model';

type Side = 'left' | 'right';

interface Pane {
  path: string;
  entries: DriveEntry[];
  zipPath: string | null;
  zipPrefix: string;
  zipEntries: ZipEntryInfo[];
  cursor: number;
  anchor: number;
  selected: string[];
  sortKey: SortKey;
  sortAsc: boolean;
  history: string[];
  historyIndex: number;
  filter: string;
  locked: boolean;
  viewMode: ViewMode;
  branchMode?: boolean;
  remoteSessionId?: string | null;
  remoteLabel?: string;
}

interface PaneTabs {
  tabs: Pane[];
  activeTab: number;
}

interface FavoriteFolder {
  label: string;
  path: string;
}

const FAVORITES_STORAGE_KEY = 'folio_drive_favorites';

function loadFavorites(): FavoriteFolder[] {
  try {
    const raw = window.localStorage.getItem(FAVORITES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is FavoriteFolder =>
        Boolean(item && typeof item.path === 'string' && typeof item.label === 'string'),
    );
  } catch {
    return [];
  }
}

function saveFavorites(list: FavoriteFolder[]) {
  try {
    window.localStorage.setItem(FAVORITES_STORAGE_KEY, JSON.stringify(list));
  } catch {
    // ignore storage quota / private mode errors
  }
}

interface NameDialog {
  kind: 'name';
  mode: 'mkdir' | 'rename' | 'newfile';
  value: string;
}

interface OverwriteChoice {
  collision: DriveCollision;
  rest: boolean;
}

type Dialog =
  | { kind: 'grant'; path: string; side: Side }
  | NameDialog
  | { kind: 'delete'; permanent: boolean }
  | { kind: 'overwrite'; name: string }
  | { kind: 'search'; pattern: string; contentMode: boolean; matches: Array<{ path: string; snippet?: string }>; truncated: boolean }
  | { kind: 'message'; text: string }
  | { kind: 'pack'; name: string; format: string; password: string }
  | { kind: 'password'; path: string; value: string; wrong: boolean }
  | { kind: 'batchRename'; names: string[]; existingNames: string[] }
  | { kind: 'checksum'; name: string; sha256: string; crc32: string; size: number }
  | { kind: 'mask'; mode: 'add' | 'remove'; value: string }
  | { kind: 'favorites' }
  | { kind: 'sync'; mode: SyncDirection; actions: SyncAction[] }
  | { kind: 'properties'; side: Side; entry: DriveEntry; fullPath: string }
  | { kind: 'cmdConfirm'; cwd: string; command: string }
  | { kind: 'cmdOutput'; cwd: string; command: string; output: DriveCommandOutput }
  | { kind: 'transfer'; transferKind: 'copy' | 'move'; side: Side; names: string[]; defaultTarget: string }
  | { kind: 'fileDiff'; leftName: string; rightName: string; leftBytes: Uint8Array; rightBytes: Uint8Array; defaultBinary: boolean }
  | { kind: 'attributes'; side: Side; paths: string[]; initialReadOnly: boolean; initialModifiedMs: number | null }
  | { kind: 'splitCombine'; mode: 'split' | 'combine'; side: Side; sourcePaths: string[]; sourceNames: string[]; defaultDest: string }
  | { kind: 'duplicates'; rootPath: string }
  | { kind: 'unpack'; archiveNames: string[]; archivePaths: string[]; defaultDest: string }
  | { kind: 'archiveInfo'; name: string; info: ArchiveInfo }
  | { kind: 'archiveTest'; name: string; result: ArchiveTestResult }
  | { kind: 'remoteConnect'; side: Side }
  | { kind: 'network'; side: Side }
  | { kind: 'settings' }
  | { kind: 'recycleBin' }
  | { kind: 'shortcut'; targetPath: string; value: string; destDir: string }
  | { kind: 'checksumFile'; mode: 'create' | 'verify'; basePath: string; fileNames: string[]; format: ChecksumFormat; verifyFileName?: string }
  | { kind: 'exportList'; basePath: string; entries: DriveEntry[] }
  | { kind: 'contentSearch'; rootPath: string }
  | { kind: 'recentFiles' }
  | null;

export interface DriveViewProps {
  controller: PlatformAdapter;
  keysEnabled: boolean;
  onOpenFile: (file: PlatformFileResult) => void;
  onClose: () => void;
  archivePath?: string | null;
  archiveNonce?: number;
  /** Reveal this file in the active pane ("Show in file manager"). */
  revealPath?: string | null;
  revealNonce?: number;
  onOpenRecent?: (item: RecentItem) => void;
  initial?: {
    leftPath: string;
    rightPath: string;
    left: DriveEntry[];
    right: DriveEntry[];
  };
}

function emptyPane(path = '', entries: DriveEntry[] = []): Pane {
  return {
    path,
    entries,
    zipPath: null,
    zipPrefix: '',
    zipEntries: [],
    cursor: 0,
    anchor: 0,
    selected: [],
    sortKey: 'name',
    sortAsc: true,
    history: path ? [path] : [],
    historyIndex: path ? 0 : -1,
    filter: '',
    locked: false,
    viewMode: 'full',
  };
}

const DRIVE_ERRORS: Record<string, string> = {
  DRIVE_LINK_ESCAPE: 'drive.linkEscape',
  DRIVE_GRANT_REQUIRED: 'drive.grantRequired',
  'That link stays where it is. Folio will not follow it.': 'drive.linkEscape',
  'That file is larger than Folio can read here.': 'drive.tooLarge',
  'Folio only opens fixed and removable drives.': 'drive.fixedDrive',
  'Choose the real folder. Folio will not grant a link.': 'drive.grantLink',
  'Folio will not delete the folder you allowed.': 'drive.keepRoot',
  'Folio will not move the folder you allowed.': 'drive.keepRoot',
  'That name is already there.': 'drive.nameTaken',
  'This archive is password-protected.': 'drive.password',
  'That password is incorrect.': 'drive.wrongPassword',
  'Folio cannot open a multi-volume archive.': 'drive.multiVolume',
  'Folio cannot save a RAR archive. Choose 7z or zip.': 'drive.rarWrite',
  'This archive format is available in the Folio desktop app.': 'drive.desktopArchive',
  'Choose one file for this archive format.': 'drive.oneFile',
  'Password-protected archives are available in the Folio desktop app.': 'drive.packPasswordDesktopOnly',
};

function rawError(error: unknown): string {
  return typeof error === 'string' ? error : error instanceof Error ? error.message : '';
}

function errorText(error: unknown): string {
  const raw = rawError(error);
  if (!raw) return t('drive.failed');
  for (const [needle, key] of Object.entries(DRIVE_ERRORS)) {
    if (raw.includes(needle)) return t(key);
  }
  return raw;
}

function needsGrant(error: unknown): boolean {
  return rawError(error).includes('DRIVE_GRANT_REQUIRED');
}

function conflictNameFromError(error: unknown): string | null {
  const raw = rawError(error);
  const idx = raw.indexOf('DRIVE_CONFLICT:');
  if (idx < 0) return null;
  return raw.slice(idx + 'DRIVE_CONFLICT:'.length).trim() || null;
}

function visibleEntries(pane: Pane, showHidden = false): DriveEntry[] {
  const source = pane.zipPath ? zipChildEntries(pane.zipEntries, pane.zipPrefix) : pane.entries;
  const matcher = pane.filter ? compileQuickFilter(pane.filter) : null;
  const filtered = source.filter((entry) => {
    if (!showHidden && isHiddenEntry(entry)) return false;
    if (matcher && !matcher(entry.name)) return false;
    return true;
  });
  return sortEntries(filtered, pane.sortKey, pane.sortAsc);
}

function rowNames(pane: Pane, showHidden = false): string[] {
  const names = visibleEntries(pane, showHidden).map((entry) => entry.name);
  const showParent = Boolean(pane.zipPath || parentPath(pane.path));
  return showParent ? ['..', ...names] : names;
}

function sameDirectory(left: string, right: string): boolean {
  return left.replace(/[\\/]+$/, '').toLowerCase() === right.replace(/[\\/]+$/, '').toLowerCase();
}

export const DriveView: React.FC<DriveViewProps> = ({ controller, keysEnabled, onOpenFile, onClose, initial, archivePath, archiveNonce = 0, revealPath, revealNonce = 0, onOpenRecent }) => {
  const persistedInit = useRef(initial ? null : loadDriveState());
  const [tabState, setTabState] = useState<{ left: PaneTabs; right: PaneTabs }>(() => {
    const p = persistedInit.current;
    if (p) {
      return {
        left: {
          tabs: p.left.tabs.map((tab) => ({ ...emptyPane(tab.path), locked: tab.locked, sortKey: tab.sortKey, sortAsc: tab.sortAsc, viewMode: tab.viewMode })),
          activeTab: p.left.activeTab,
        },
        right: {
          tabs: p.right.tabs.map((tab) => ({ ...emptyPane(tab.path), locked: tab.locked, sortKey: tab.sortKey, sortAsc: tab.sortAsc, viewMode: tab.viewMode })),
          activeTab: p.right.activeTab,
        },
      };
    }
    return {
      left: { tabs: [emptyPane(initial?.leftPath || '', initial?.left || [])], activeTab: 0 },
      right: { tabs: [emptyPane(initial?.rightPath || '', initial?.right || [])], activeTab: 0 },
    };
  });
  const panes = {
    left: tabState.left.tabs[tabState.left.activeTab] || tabState.left.tabs[0],
    right: tabState.right.tabs[tabState.right.activeTab] || tabState.right.tabs[0],
  };
  const [favorites, setFavorites] = useState<FavoriteFolder[]>(() => loadFavorites());
  const [activeSide, setActiveSide] = useState<Side>('left');
  const [volumes, setVolumes] = useState<DriveVolume[] | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [job, setJob] = useState<DriveProgress | null>(null);
  const [viewer, setViewer] = useState<{
    side: Side;
    name: string;
    mode: ListerMode;
    bytes: Uint8Array;
    url?: string;
  } | null>(null);
  const [textEditor, setTextEditor] = useState<{
    side: Side;
    name: string;
    fullPath: string;
    bytes: Uint8Array;
  } | null>(null);
  const [showHidden, setShowHidden] = useState(() => persistedInit.current?.showHidden ?? false);
  const [treeVisible, setTreeVisible] = useState(() => persistedInit.current?.treeVisible ?? false);
  const [quickView, setQuickView] = useState(() => persistedInit.current?.quickView ?? false);
  const [historyMenu, setHistoryMenu] = useState<Side | null>(null);
  const [startMenuOpen, setStartMenuOpen] = useState(false);
  const [paneColumnSetId, setPaneColumnSetId] = useState<{ left: string; right: string }>({ left: 'standard', right: 'standard' });
  const [cmdInput, setCmdInput] = useState('');
  const cmdInputRef = useRef<HTMLInputElement | null>(null);
  const [queueItems, setQueueItems] = useState<Array<{
    id: string;
    kind: 'copy' | 'move';
    side: Side;
    names: string[];
    targetDir: string;
    mask: string;
    verify: boolean;
    resume?: boolean;
    progress?: { done: number; total: number; current: string };
    status: 'queued' | 'running' | 'done' | 'error' | 'cancelled';
    startedAt?: number;
    speedBps?: number;
    etaSec?: number;
    error?: string;
  }>>([]);
  const [queuePaused, setQueuePaused] = useState(false);
  const queuePausedRef = useRef(false);
  queuePausedRef.current = queuePaused;
  const queueCancelIdsRef = useRef<Set<string>>(new Set());
  const queueRunningRef = useRef(false);
  const [lastRenameUndo, setLastRenameUndo] = useState<Array<[string, string]> | null>(null);
  const [syncByContent, setSyncByContent] = useState(false);
  const [driveSettings, setDriveSettings] = useState<DriveSettings>(() => (initial ? structuredClone(DEFAULT_DRIVE_SETTINGS) : loadDriveSettings()));
  const settingsRef = useRef(driveSettings);
  settingsRef.current = driveSettings;

  const persistDriveSettings = (next: DriveSettings) => {
    setDriveSettings(next);
    saveDriveSettings(next);
    if (controller.isDesktop && controller.driveSettingsWrite) {
      void controller.driveSettingsWrite(JSON.stringify(next, null, 2)).catch(() => {});
    }
  };

  // Stage 10: load settings from disk on desktop, migrating localStorage on first run
  const openedWithInitialPanes = useRef(Boolean(initial)).current;
  useEffect(() => {
    if (!controller.isDesktop || !controller.driveSettingsRead || openedWithInitialPanes) return undefined;
    let alive = true;
    void (async () => {
      try {
        const diskJson = await controller.driveSettingsRead!();
        if (!alive) return;
        if (diskJson) {
          const parsed = sanitizeDriveSettings(JSON.parse(diskJson));
          setDriveSettings(parsed);
          saveDriveSettings(parsed);
        } else if (controller.driveSettingsWrite) {
          const local = loadDriveSettings();
          await controller.driveSettingsWrite(JSON.stringify(local, null, 2));
        }
      } catch {
        // fall back to localStorage settings
      }
    })();
    return () => {
      alive = false;
    };
  }, [controller, openedWithInitialPanes]);

  const handleResizeColumn = (colId: DriveColumnId, nextWidth: number) => {
    const clamped = Number(Math.max(0.2, Math.min(4, nextWidth)).toFixed(2));
    const current = settingsRef.current;
    const nextCols = current.columns.map((c) => (c.id === colId ? { ...c, width: clamped } : c));
    persistDriveSettings({ ...current, columns: nextCols });
  };
  const driveSelectRefs = useRef<{ left: HTMLSelectElement | null; right: HTMLSelectElement | null }>({ left: null, right: null });
  const showHiddenRef = useRef(showHidden);
  useEffect(() => {
    if (initial) return;
    saveDriveState({
      left: {
        tabs: tabState.left.tabs.map((tab) => ({ path: tab.path, locked: tab.locked, sortKey: tab.sortKey, sortAsc: tab.sortAsc, viewMode: tab.viewMode })),
        activeTab: tabState.left.activeTab,
      },
      right: {
        tabs: tabState.right.tabs.map((tab) => ({ path: tab.path, locked: tab.locked, sortKey: tab.sortKey, sortAsc: tab.sortAsc, viewMode: tab.viewMode })),
        activeTab: tabState.right.activeTab,
      },
      showHidden,
      treeVisible,
      quickView,
    });
  }, [initial, tabState, showHidden, treeVisible, quickView]);
  const [contextMenu, setContextMenu] = useState<{ side: Side; name: string; x: number; y: number } | null>(null);
  const [dropTargetSide, setDropTargetSide] = useState<Side | null>(null);
  const dragSourceRef = useRef<{ side: Side; names: string[] } | null>(null);
  showHiddenRef.current = showHidden;
  const filterInputRefs = useRef<{ left: HTMLInputElement | null; right: HTMLInputElement | null }>({ left: null, right: null });
  const panesRef = useRef(panes);
  const activeRef = useRef(activeSide);
  const dialogRef = useRef(dialog);
  const viewerRef = useRef(viewer);
  const overwriteRef = useRef<((choice: OverwriteChoice | null) => void) | null>(null);
  const passwordPromptRef = useRef<((password: string | null) => void) | null>(null);
  const archivePasswordsRef = useRef<Map<string, string>>(new Map());
  const pendingArchive = useRef<string | null>(null);
  const typed = useRef({ text: '', at: 0 });
  const paneHeightsRef = useRef<{ left: number; right: number }>({ left: 280, right: 280 });
  panesRef.current = panes;
  activeRef.current = activeSide;
  dialogRef.current = dialog;
  viewerRef.current = viewer;

  useEffect(() => {
    let stop = () => {};
    let alive = true;
    void controller.driveVolumes().then((list) => {
      if (alive) setVolumes(list);
    }).catch(() => {
      if (alive) setVolumes(null);
    });
    void controller.listenDriveProgress((progress) => setJob(progress)).then((unlisten) => {
      stop = unlisten;
    });
    return () => {
      alive = false;
      stop();
    };
  }, [controller]);

  const update = (side: Side, recipe: (pane: Pane) => Pane) => {
    setTabState((current) => {
      const group = current[side];
      const nextTabs = group.tabs.map((tab, idx) => (idx === group.activeTab ? recipe(tab) : tab));
      return { ...current, [side]: { ...group, tabs: nextTabs } };
    });
  };

  const addTab = (side: Side) => {
    setTabState((current) => {
      const group = current[side];
      const activePane = group.tabs[group.activeTab] || emptyPane();
      const copy: Pane = {
        ...activePane,
        selected: [],
        filter: '',
        history: activePane.path ? [activePane.path] : [],
        historyIndex: activePane.path ? 0 : -1,
      };
      const nextTabs = [...group.tabs, copy];
      return { ...current, [side]: { tabs: nextTabs, activeTab: nextTabs.length - 1 } };
    });
  };

  const closeTab = (side: Side, index?: number) => {
    setTabState((current) => {
      const group = current[side];
      if (group.tabs.length <= 1) return current;
      const target = index ?? group.activeTab;
      if (group.tabs[target]?.locked) return current;
      const nextTabs = group.tabs.filter((_, idx) => idx !== target);
      const nextActive = Math.min(group.activeTab >= target && group.activeTab > 0 ? group.activeTab - 1 : group.activeTab, nextTabs.length - 1);
      return { ...current, [side]: { tabs: nextTabs, activeTab: nextActive } };
    });
  };

  const toggleLockTab = (side: Side, index: number) => {
    setTabState((current) => {
      const group = current[side];
      const nextTabs = group.tabs.map((tab, idx) => (idx === index ? { ...tab, locked: !tab.locked } : tab));
      return { ...current, [side]: { ...group, tabs: nextTabs } };
    });
  };

  const swapPanes = () => {
    setTabState((current) => ({ left: current.right, right: current.left }));
  };

  const navigateHistory = (side: Side, targetIndex: number) => {
    const pane = panesRef.current[side];
    if (targetIndex < 0 || targetIndex >= pane.history.length) return;
    setHistoryMenu(null);
    void loadDirectory(side, pane.history[targetIndex], 'jump').then((ok) => {
      if (ok) update(side, (current) => ({ ...current, historyIndex: targetIndex }));
    });
  };

  const goRoot = (side: Side) => {
    const pane = panesRef.current[side];
    if (pane.zipPath) {
      update(side, (current) => ({ ...current, zipPrefix: '', cursor: 0, anchor: 0, selected: [] }));
      return;
    }
    const root = rootPath(pane.path);
    if (root && !sameDirectory(root, pane.path)) {
      void loadDirectory(side, root, 'push');
    }
  };

  const openCursorInTargetSide = (targetSide: Side) => {
    const srcSide = activeRef.current;
    const srcPane = panesRef.current[srcSide];
    const names = rowNames(srcPane, showHiddenRef.current);
    const name = names[srcPane.cursor];
    if (!srcPane.path) return;
    if (name && name !== '..') {
      const entry = entryAt(srcPane, name);
      if (entry?.directory && !entry.link && !srcPane.zipPath) {
        void loadDirectory(targetSide, joinPath(srcPane.path, name), 'push');
        return;
      }
      if (!entry?.directory && !srcPane.zipPath && isArchiveName(name)) {
        void openZip(targetSide, joinPath(srcPane.path, name));
        return;
      }
    }
    void loadDirectory(targetSide, srcPane.path, 'push');
  };


  const selectedOrCursorNames = (side: Side, explicitName?: string): string[] => {
    if (explicitName && explicitName !== '..') return [explicitName];
    const pane = panesRef.current[side];
    if (pane.selected.length > 0) return pane.selected.filter((n) => n !== '..');
    const cur = rowNames(pane, showHiddenRef.current)[pane.cursor];
    return cur && cur !== '..' ? [cur] : [];
  };

  const refreshLocalPanes = async () => {
    const leftPane = panesRef.current.left;
    const rightPane = panesRef.current.right;
    if (leftPane.path && !leftPane.zipPath && !leftPane.remoteSessionId) {
      await loadDirectory('left', leftPane.path, 'keep');
    }
    if (rightPane.path && !rightPane.zipPath && !rightPane.remoteSessionId) {
      await loadDirectory('right', rightPane.path, 'keep');
    }
  };

  const latestPaneActions = useLatest({ refreshLocalPanes });

  useEffect(() => {
    if (!controller.isDesktop) return undefined;
    void controller.driveSetDropActive?.(true);
    const unsub = controller.onDriveExternalDrop?.((paths) => {
      const side = activeRef.current;
      const pane = panesRef.current[side];
      if (!pane.path || pane.zipPath || pane.remoteSessionId || !controller.driveCopyDropped) return;
      void (async () => {
        try {
          const count = await controller.driveCopyDropped!(paths, pane.path, 'rename');
          setDialog({ kind: 'message', text: t('drive.externalDropCopied', { count }) });
          await latestPaneActions.current.refreshLocalPanes();
        } catch (err) {
          showError(err);
        }
      })();
    });
    return () => {
      unsub?.();
      void controller.driveSetDropActive?.(false);
    };
  }, [controller, latestPaneActions]);

  const clipboardCopyOrCut = async (side: Side, cut: boolean, explicitName?: string) => {
    if (!controller.driveClipboardCopy) return;
    const pane = panesRef.current[side];
    if (!pane.path || pane.zipPath || pane.remoteSessionId) return;
    const names = selectedOrCursorNames(side, explicitName);
    if (names.length === 0) return;
    try {
      await controller.driveClipboardCopy(
        names.map((n) => joinPath(pane.path, n)),
        cut,
      );
      setDialog({
        kind: 'message',
        text: t(cut ? 'drive.clipboardCutCount' : 'drive.clipboardCopiedCount', { count: names.length }),
      });
    } catch (err) {
      showError(err);
    }
  };

  const clipboardPaste = async (side: Side) => {
    if (!controller.driveClipboardPaste) return;
    const pane = panesRef.current[side];
    if (!pane.path || pane.zipPath || pane.remoteSessionId) return;
    try {
      const count = await controller.driveClipboardPaste(pane.path, 'rename');
      setDialog({ kind: 'message', text: t('drive.clipboardPastedCount', { count }) });
      await refreshLocalPanes();
    } catch (err) {
      showError(err);
    }
  };

  const openExternal = async (side: Side, explicitName?: string) => {
    if (!controller.driveOpenExternal) return;
    const pane = panesRef.current[side];
    if (!pane.path || pane.zipPath || pane.remoteSessionId) return;
    const names = selectedOrCursorNames(side, explicitName);
    if (names.length === 0) return;
    try {
      await controller.driveOpenExternal(joinPath(pane.path, names[0]));
    } catch (err) {
      showError(err);
    }
  };

  const openWithExternal = async (side: Side, explicitName?: string) => {
    if (!controller.driveOpenWith) return;
    const pane = panesRef.current[side];
    if (!pane.path || pane.zipPath || pane.remoteSessionId) return;
    const names = selectedOrCursorNames(side, explicitName);
    if (names.length === 0) return;
    try {
      await controller.driveOpenWith(joinPath(pane.path, names[0]));
    } catch (err) {
      showError(err);
    }
  };

  const openShellContextMenu = async (side: Side, explicitName?: string) => {
    if (!controller.driveShellContextMenu) return;
    const pane = panesRef.current[side];
    if (!pane.path || pane.zipPath || pane.remoteSessionId) return;
    const names = selectedOrCursorNames(side, explicitName);
    if (names.length === 0) return;
    try {
      await controller.driveShellContextMenu(names.map((n) => joinPath(pane.path, n)));
    } catch (err) {
      showError(err);
    }
  };

  const openCreateShortcut = (side: Side, explicitName?: string) => {
    if (!controller.driveCreateShortcut) return;
    const pane = panesRef.current[side];
    if (!pane.path || pane.zipPath || pane.remoteSessionId) return;
    const names = selectedOrCursorNames(side, explicitName);
    if (names.length === 0) return;
    const otherPane = panesRef.current[side === 'left' ? 'right' : 'left'];
    const destDir = otherPane.path && !otherPane.zipPath && !otherPane.remoteSessionId ? otherPane.path : pane.path;
    const base = names[0].replace(/\.[^.]+$/, '');
    setDialog({
      kind: 'shortcut',
      targetPath: joinPath(pane.path, names[0]),
      value: `${base}.lnk`,
      destDir,
    });
  };

  const startDragOut = async (side: Side, explicitName?: string) => {
    if (!controller.driveStartDragOut) return;
    const pane = panesRef.current[side];
    if (!pane.path || pane.zipPath || pane.remoteSessionId) return;
    const names = selectedOrCursorNames(side, explicitName);
    if (names.length === 0) return;
    try {
      const outcome = await controller.driveStartDragOut(names.map((n) => joinPath(pane.path, n)));
      if (outcome === 'move') await refreshLocalPanes();
    } catch (err) {
      showError(err);
    }
  };


  const copyNamesToClipboard = async (side: Side, mode: CopyNamesMode) => {
    const pane = panesRef.current[side];
    if (!pane.path) return;
    const names = selectedOrCursorNames(side);
    const allVisible = visibleEntries(pane, showHiddenRef.current);
    const chosen = names.length > 0
      ? allVisible.filter((e) => names.includes(e.name))
      : allVisible;
    if (chosen.length === 0) return;
    const text = formatCopiedNames(chosen, pane.path, mode);
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // ignore clipboard denial in headless test environments
    }
    setDialog({ kind: 'message', text: t('drive.copiedNamesCount', { count: chosen.length }) });
  };

  const measureAllFolders = async (side: Side) => {
    const pane = panesRef.current[side];
    if (!pane.path || pane.zipPath || pane.remoteSessionId) return;
    const dirs = visibleEntries(pane, showHiddenRef.current).filter((e) => e.directory && !e.link);
    if (dirs.length === 0) return;
    try {
      for (const dir of dirs) {
        const size = await controller.driveSize(fullPath(pane, dir.name));
        update(side, (current) => ({
          ...current,
          entries: current.entries.map((entry) => (entry.name === dir.name ? { ...entry, size } : entry)),
        }));
      }
    } catch (err) {
      showError(err);
    }
  };

  const openCreateChecksumFile = (side: Side) => {
    const pane = panesRef.current[side];
    if (!pane.path || pane.zipPath || pane.remoteSessionId) return;
    const names = selectedOrCursorNames(side).filter((name) => {
      const entry = entryAt(pane, name);
      return entry && !entry.directory;
    });
    if (names.length === 0) return;
    setDialog({ kind: 'checksumFile', mode: 'create', basePath: pane.path, fileNames: names, format: 'sha256' });
  };

  const openVerifyChecksumFile = (side: Side, explicitName?: string) => {
    const pane = panesRef.current[side];
    if (!pane.path || pane.zipPath || pane.remoteSessionId) return;
    const name = explicitName || rowNames(pane, showHiddenRef.current)[pane.cursor];
    if (!name || name === '..') return;
    const detected = detectChecksumFormat(name) ?? 'sha256';
    setDialog({ kind: 'checksumFile', mode: 'verify', basePath: pane.path, fileNames: [], format: detected, verifyFileName: name });
  };

  const encodeOrDecodeFile = async (side: Side, op: 'b64enc' | 'b64dec' | 'uueenc' | 'uuedec', explicitName?: string) => {
    const pane = panesRef.current[side];
    if (!pane.path || pane.zipPath || pane.remoteSessionId || !controller.driveWriteFile) return;
    const name = explicitName || rowNames(pane, showHiddenRef.current)[pane.cursor];
    if (!name || name === '..') return;
    try {
      const bytes = await controller.driveRead(fullPath(pane, name), DRIVE_OPEN_LIMIT);
      if (op === 'b64enc') {
        const out = new TextEncoder().encode(encodeBase64(bytes));
        await controller.driveWriteFile(joinPath(pane.path, `${name}.b64`), out);
      } else if (op === 'b64dec') {
        const out = decodeBase64(new TextDecoder('utf-8').decode(bytes));
        const destName = name.toLowerCase().endsWith('.b64') ? name.slice(0, -4) : `${name}.decoded`;
        await controller.driveWriteFile(joinPath(pane.path, destName), out);
      } else if (op === 'uueenc') {
        const out = new TextEncoder().encode(encodeUue(bytes, name));
        await controller.driveWriteFile(joinPath(pane.path, `${name}.uue`), out);
      } else {
        const decoded = decodeUue(new TextDecoder('utf-8').decode(bytes));
        await controller.driveWriteFile(joinPath(pane.path, decoded.filename), decoded.bytes);
      }
      await loadDirectory(side, pane.path, 'keep');
    } catch (err) {
      showError(err);
    }
  };

  const allColumnSets: CustomColumnSet[] = [...BUILTIN_COLUMN_SETS, ...driveSettings.customColumnSets];

  const runUserCommandItem = (item: { command: string; params: string; startPath: string }) => {
    if (!controller.isDesktop || !controller.driveRunCommand) return;
    const side = activeRef.current;
    const pane = panesRef.current[side];
    const otherPane = panesRef.current[side === 'left' ? 'right' : 'left'];
    if (!pane.path) return;
    const cursorName = rowNames(pane, showHiddenRef.current)[pane.cursor] || '';
    const { cwd, commandLine } = buildUserCommandLine(item, {
      activePath: pane.path,
      targetPath: otherPane.path || '',
      cursorName,
      selectedNames: pane.selected,
    });
    if (!commandLine) return;
    setDialog({ kind: 'cmdConfirm', cwd: cwd || pane.path, command: commandLine });
  };

  const openProperties = (side: Side, explicitName?: string) => {
    const pane = panesRef.current[side];
    const name = explicitName || rowNames(pane, showHiddenRef.current)[pane.cursor];
    if (!name || name === '..') return;
    const entry = entryAt(pane, name);
    if (!entry) return;
    const targetFull = pane.zipPath ? `${pane.zipPath}/${zipFullName(pane.zipPrefix, name, entry.directory)}` : fullPath(pane, name);
    setDialog({ kind: 'properties', side, entry, fullPath: targetFull });
  };

  const runShellCommand = async (cwd: string, command: string) => {
    if (!controller.driveRunCommand) return;
    try {
      const output = await controller.driveRunCommand(cwd, command);
      setDialog({ kind: 'cmdOutput', cwd, command, output });
      void loadDirectory(activeRef.current, cwd, 'keep');
    } catch (error) {
      showError(error);
    }
  };

  const switchTab = (side: Side, index: number) => {
    setTabState((current) => {
      const group = current[side];
      if (!group.tabs.length) return current;
      const nextActive = ((index % group.tabs.length) + group.tabs.length) % group.tabs.length;
      return { ...current, [side]: { ...group, activeTab: nextActive } };
    });
  };

  const addCurrentFavorite = () => {
    const pane = panesRef.current[activeRef.current];
    if (!pane.path) return;
    setFavorites((prev) => {
      if (prev.some((f) => sameDirectory(f.path, pane.path))) return prev;
      const next = [...prev, { label: baseName(pane.path) || pane.path, path: pane.path }];
      saveFavorites(next);
      return next;
    });
  };

  const removeFavorite = (path: string) => {
    setFavorites((prev) => {
      const next = prev.filter((f) => !sameDirectory(f.path, path));
      saveFavorites(next);
      return next;
    });
  };

  const compareBothPanes = () => {
    const leftEntries = visibleEntries(panesRef.current.left, showHiddenRef.current);
    const rightEntries = visibleEntries(panesRef.current.right, showHiddenRef.current);
    const diff = compareFolders(leftEntries, rightEntries);
    update('left', (current) => ({ ...current, selected: diff.leftMarked }));
    update('right', (current) => ({ ...current, selected: diff.rightMarked }));
  };

  const toggleBranchView = async (side: Side) => {
    const pane = panesRef.current[side];
    if (!pane.path || pane.zipPath) return;
    if (pane.branchMode) {
      update(side, (cur) => ({ ...cur, branchMode: false }));
      await loadDirectory(side, pane.path, 'keep');
      return;
    }
    if (!controller.driveBranchList) return;
    try {
      const flat = await controller.driveBranchList(pane.path);
      update(side, (cur) => ({ ...cur, entries: flat, branchMode: true, cursor: 0, anchor: 0, selected: [] }));
    } catch (error) {
      showError(error);
    }
  };

  const openTransferDialog = (kind: 'copy' | 'move', overrideSide?: Side, overrideNames?: string[]) => {
    const side = overrideSide ?? activeRef.current;
    const sourcePane = panesRef.current[side];
    const destPane = panesRef.current[otherSide(side)];
    const names = overrideNames ?? selectedOrCursor(side);
    if (!names.length || !sourcePane.path) return;
    if (sourcePane.remoteSessionId || destPane.remoteSessionId) {
      void (async () => {
        try {
          if (sourcePane.remoteSessionId && !destPane.remoteSessionId && destPane.path && controller.driveRemoteDownload) {
            await withJob('download', names[0], async () => {
              for (const n of names) {
                await controller.driveRemoteDownload!(sourcePane.remoteSessionId!, remoteJoin(sourcePane.path, n), joinPath(destPane.path, n), true);
                if (kind === 'move' && controller.driveRemoteDelete) {
                  const e = entryAt(sourcePane, n);
                  await controller.driveRemoteDelete(sourcePane.remoteSessionId!, remoteJoin(sourcePane.path, n), Boolean(e?.directory));
                }
              }
            });
            await loadDirectory(otherSide(side), destPane.path, 'keep');
            if (kind === 'move') await loadRemoteDirectory(side, sourcePane.remoteSessionId, sourcePane.path);
          } else if (!sourcePane.remoteSessionId && destPane.remoteSessionId && controller.driveRemoteUpload) {
            await withJob('upload', names[0], async () => {
              for (const n of names) {
                await controller.driveRemoteUpload!(destPane.remoteSessionId!, fullPath(sourcePane, n), remoteJoin(destPane.path, n));
                if (kind === 'move') await controller.driveDelete([fullPath(sourcePane, n)], false);
              }
            });
            await loadRemoteDirectory(otherSide(side), destPane.remoteSessionId, destPane.path);
            if (kind === 'move') await loadDirectory(side, sourcePane.path, 'keep');
          }
        } catch (err) {
          showError(err);
        }
      })();
      return;
    }
    if (destPane.zipPath || sourcePane.zipPath) {
      void transfer(kind, side, names);
      return;
    }
    setDialog({
      kind: 'transfer',
      transferKind: kind,
      side,
      names,
      defaultTarget: destPane.path || sourcePane.path,
    });
  };

  const executeTransferWithOptions = async (
    kind: 'copy' | 'move',
    side: Side,
    names: string[],
    opts: TransferOptions & { queueItemId?: string; resume?: boolean },
  ) => {
    const filtered = names.filter((n) => wildcardMatch(opts.mask, n));
    if (!filtered.length) return;
    const srcPane = panesRef.current[side];
    const destSide = otherSide(side);
    const destPane = panesRef.current[destSide];
    const srcRemote = Boolean(srcPane.remoteSessionId);
    const dstRemote = Boolean(destPane.remoteSessionId);

    // Stage 10: FTP/SFTP transfers through queue with per-file progress, pause, cancel, and resume
    if (srcRemote !== dstRemote) {
      let done = 0;
      const total = filtered.length;
      for (const name of filtered) {
        if (opts.queueItemId && queueCancelIdsRef.current.has(opts.queueItemId)) {
          throw new Error('Cancelled.');
        }
        while (queuePausedRef.current) {
          if (opts.queueItemId && queueCancelIdsRef.current.has(opts.queueItemId)) {
            throw new Error('Cancelled.');
          }
          await new Promise((r) => setTimeout(r, 80));
        }
        if (opts.queueItemId) {
          setQueueItems((prev) =>
            prev.map((it) => (it.id === opts.queueItemId ? { ...it, progress: { done, total, current: name } } : it)),
          );
        }
        if (srcRemote && srcPane.remoteSessionId && controller.driveRemoteDownload) {
          const targetBase = opts.targetDir || destPane.path;
          await controller.driveRemoteDownload(
            srcPane.remoteSessionId,
            remoteJoin(srcPane.path, name),
            joinPath(targetBase, name),
            Boolean(opts.resume),
          );
          if (kind === 'move' && controller.driveRemoteDelete) {
            const entry = entryAt(srcPane, name);
            await controller.driveRemoteDelete(srcPane.remoteSessionId, remoteJoin(srcPane.path, name), Boolean(entry?.directory));
          }
        } else if (dstRemote && destPane.remoteSessionId && controller.driveRemoteUpload) {
          await controller.driveRemoteUpload(
            destPane.remoteSessionId,
            fullPath(srcPane, name),
            remoteJoin(opts.targetDir || destPane.path, name),
          );
          if (kind === 'move') {
            await controller.driveDelete([fullPath(srcPane, name)], true);
          }
        }
        done += 1;
        if (opts.queueItemId) {
          setQueueItems((prev) =>
            prev.map((it) => (it.id === opts.queueItemId ? { ...it, progress: { done, total, current: name } } : it)),
          );
        }
      }
      if (srcPane.remoteSessionId) await loadRemoteDirectory(side, srcPane.remoteSessionId, srcPane.path, srcPane.remoteLabel);
      else await loadDirectory(side, srcPane.path, 'keep');
      if (destPane.remoteSessionId) await loadRemoteDirectory(destSide, destPane.remoteSessionId, destPane.path, destPane.remoteLabel);
      else await loadDirectory(destSide, destPane.path, 'keep');
      return;
    }
    const useCustomDest = opts.targetDir && !sameDirectory(opts.targetDir, destPane.path);
    if (useCustomDest) {
      try {
        const sources = filtered.map((n) => fullPath(srcPane, n));
        await withJob(kind, filtered[0], async () => {
          if (kind === 'copy') await controller.driveCopy(sources, opts.targetDir, 'overwrite');
          else await controller.driveMove(sources, opts.targetDir, 'overwrite');
        });
        await loadDirectory(side, srcPane.path, 'keep');
      } catch (error) {
        showError(error);
        return;
      }
    } else {
      await transfer(kind, side, filtered);
    }
    if (kind === 'copy' && opts.verify && opts.targetDir) {
      try {
        for (const name of filtered) {
          const entry = entryAt(srcPane, name);
          if (entry?.directory) continue;
          const [a, b] = await Promise.all([
            controller.driveChecksum(fullPath(srcPane, name)),
            controller.driveChecksum(joinPath(opts.targetDir, name)),
          ]);
          if (a.sha256 !== b.sha256) {
            setDialog({ kind: 'message', text: t('drive.verifyMismatch', { name }) });
            return;
          }
        }
      } catch (error) {
        showError(error);
      }
    }
  };

  const latestQueueActions = useLatest({ executeTransferWithOptions });

  useEffect(() => {
    if (queuePaused || queueRunningRef.current) return;
    const next = queueItems.find((item) => item.status === 'queued');
    if (!next) return;
    queueRunningRef.current = true;
    const startedAt = Date.now();
    setQueueItems((prev) => prev.map((it) => (it.id === next.id ? { ...it, status: 'running', startedAt } : it)));
    void latestQueueActions.current.executeTransferWithOptions(next.kind, next.side, next.names, {
      targetDir: next.targetDir,
      mask: next.mask,
      verify: next.verify,
      queue: false,
      queueItemId: next.id,
      resume: next.resume,
    })
      .then(() => {
        setQueueItems((prev) => prev.map((it) => (it.id === next.id ? { ...it, status: 'done' } : it)));
      })
      .catch((err) => {
        const wasCancelled = queueCancelIdsRef.current.has(next.id);
        setQueueItems((prev) =>
          prev.map((it) =>
            it.id === next.id
              ? { ...it, status: wasCancelled ? 'cancelled' : 'error', error: wasCancelled ? undefined : errorText(err) }
              : it,
          ),
        );
      })
      .finally(() => {
        queueRunningRef.current = false;
      });
  }, [queueItems, queuePaused, latestQueueActions]);

  const compareFileContents = async () => {
    const side = activeRef.current;
    const other = otherSide(side);
    const pane = panesRef.current[side];
    const oPane = panesRef.current[other];
    const sel = selectedOrCursor(side);
    let leftPath = '';
    let rightPath = '';
    let leftName = '';
    let rightName = '';

    if (sel.length >= 2 && pane.path && !pane.zipPath) {
      leftName = sel[0];
      rightName = sel[1];
      leftPath = fullPath(pane, leftName);
      rightPath = fullPath(pane, rightName);
    } else if (sel.length === 1 && pane.path && oPane.path && !pane.zipPath && !oPane.zipPath) {
      leftName = sel[0];
      leftPath = fullPath(pane, leftName);
      const otherNames = rowNames(oPane, showHiddenRef.current);
      const otherCursor = otherNames[oPane.cursor];
      rightName = otherCursor && otherCursor !== '..' ? otherCursor : leftName;
      rightPath = fullPath(oPane, rightName);
    } else {
      return;
    }

    try {
      const [leftBytes, rightBytes] = await Promise.all([
        controller.driveRead(leftPath, DRIVE_PREVIEW_LIMIT),
        controller.driveRead(rightPath, DRIVE_PREVIEW_LIMIT),
      ]);
      const defaultBinary = !isTextName(leftName) || !isTextName(rightName);
      setDialog({ kind: 'fileDiff', leftName, rightName, leftBytes, rightBytes, defaultBinary });
    } catch (error) {
      showError(error);
    }
  };

  const openAttributes = (side: Side) => {
    const pane = panesRef.current[side];
    if (!pane.path || pane.zipPath) return;
    const names = selectedOrCursor(side);
    if (!names.length) return;
    const first = entryAt(pane, names[0]);
    setDialog({
      kind: 'attributes',
      side,
      paths: names.map((n) => fullPath(pane, n)),
      initialReadOnly: Boolean(first?.readOnly),
      initialModifiedMs: first?.modifiedMs ?? null,
    });
  };

  const openSplitCombine = (mode: 'split' | 'combine', side: Side) => {
    const pane = panesRef.current[side];
    const destPane = panesRef.current[otherSide(side)];
    if (!pane.path || pane.zipPath) return;
    const names = selectedOrCursor(side);
    if (!names.length) return;
    const sortedNames = mode === 'combine' ? [...names].sort((a, b) => a.localeCompare(b)) : [names[0]];
    const defaultDest = mode === 'split'
      ? (destPane.path || pane.path)
      : joinPath(destPane.path || pane.path, sortedNames[0].replace(/\.\d{3}$/, '') || 'combined.bin');
    setDialog({
      kind: 'splitCombine',
      mode,
      side,
      sourcePaths: sortedNames.map((n) => fullPath(pane, n)),
      sourceNames: sortedNames,
      defaultDest,
    });
  };

  const openSync = (mode: SyncDirection = 'leftToRight', byContent = syncByContent) => {
    const left = panesRef.current.left;
    const right = panesRef.current.right;
    if (!left.path || !right.path || left.zipPath || right.zipPath) return;
    const leftEntries = visibleEntries(left, showHiddenRef.current);
    const rightEntries = visibleEntries(right, showHiddenRef.current);
    const actions = buildSyncPlan(leftEntries, rightEntries, mode);
    setDialog({ kind: 'sync', mode, actions });
    if (byContent) {
      void (async () => {
        const rightMap = new Map(rightEntries.filter((e) => !e.directory && !e.link).map((e) => [e.name.toLowerCase(), e]));
        const extra: SyncAction[] = [];
        for (const l of leftEntries) {
          if (l.directory || l.link) continue;
          const r = rightMap.get(l.name.toLowerCase());
          if (!r || l.size !== r.size) continue;
          if (actions.some((a) => a.name.toLowerCase() === l.name.toLowerCase())) continue;
          try {
            const [la, ra] = await Promise.all([
              controller.driveChecksum(joinPath(left.path, l.name)),
              controller.driveChecksum(joinPath(right.path, r.name)),
            ]);
            if (la.sha256 !== ra.sha256) {
              extra.push({
                name: l.name,
                direction: mode === 'rightToLeft' ? 'rightToLeft' : 'leftToRight',
                reason: 'different',
                existsAtDest: true,
                selected: true,
              });
            }
          } catch {
            // ignore checksum errors
          }
        }
        if (extra.length) {
          setDialog((cur) => (cur?.kind === 'sync' ? { ...cur, actions: [...cur.actions, ...extra] } : cur));
        }
      })();
    }
  };

  const applySync = async (actions: SyncAction[]) => {
    const left = panesRef.current.left;
    const right = panesRef.current.right;
    if (!left.path || !right.path || left.zipPath || right.zipPath) return;
    const chosen = actions.filter((a) => a.selected);
    if (!chosen.length) return;
    try {
      try {
        for (const item of chosen) {
          const fromPane = item.direction === 'leftToRight' ? left : right;
          const toPane = item.direction === 'leftToRight' ? right : left;
          if (fromPane.remoteSessionId && !toPane.remoteSessionId && controller.driveRemoteDownload) {
            await controller.driveRemoteDownload(
              fromPane.remoteSessionId,
              remoteJoin(fromPane.path, item.name),
              joinPath(toPane.path, item.name),
              false,
            );
          } else if (!fromPane.remoteSessionId && toPane.remoteSessionId && controller.driveRemoteUpload) {
            await controller.driveRemoteUpload(
              toPane.remoteSessionId,
              fullPath(fromPane, item.name),
              remoteJoin(toPane.path, item.name),
            );
          } else if (!fromPane.remoteSessionId && !toPane.remoteSessionId) {
            const src = fullPath(fromPane, item.name);
            const col: DriveCollision = item.existsAtDest ? 'overwrite' : 'fail';
            await controller.driveCopy([src], toPane.path, col, setJob);
          }
        }
      } finally {
        if (left.remoteSessionId) await loadRemoteDirectory('left', left.remoteSessionId, left.path, left.remoteLabel);
        else await loadDirectory('left', left.path, 'keep');
        if (right.remoteSessionId) await loadRemoteDirectory('right', right.remoteSessionId, right.path, right.remoteLabel);
        else await loadDirectory('right', right.path, 'keep');
      }
    } catch (error) {
      showError(error);
    }
  };

  const changeSort = (side: Side, sortKey: SortKey) => {
    update(side, (current) => {
      const currentName = rowNames(current, showHiddenRef.current)[current.cursor];
      const nextPane: Pane = {
        ...current,
        sortKey,
        sortAsc: current.sortKey === sortKey ? !current.sortAsc : true,
      };
      const nextNames = rowNames(nextPane, showHiddenRef.current);
      const nextCursor = currentName ? nextNames.indexOf(currentName) : -1;
      return {
        ...nextPane,
        cursor: nextCursor >= 0 ? nextCursor : Math.min(current.cursor, Math.max(0, nextNames.length - 1)),
      };
    });
  };

  const showError = (error: unknown) => setDialog({ kind: 'message', text: errorText(error) });

  const prepareGrant = async (side: Side, path: string) => {
    try {
      const canonical = await controller.drivePrepare(path);
      setDialog({ kind: 'grant', path: canonical, side });
    } catch (error) {
      showError(error);
    }
  };

  const remoteJoin = (dir: string, name: string): string => {
    const clean = dir.replace(/\/+$/, '');
    return clean ? `${clean}/${name}` : `/${name}`;
  };

  const loadRemoteDirectory = async (side: Side, sessionId: string, remotePath: string, label?: string) => {
    if (!controller.driveRemoteList) return false;
    try {
      const entries = await controller.driveRemoteList(sessionId, remotePath);
      update(side, (cur) => ({
        ...cur,
        path: remotePath,
        entries,
        zipPath: null,
        zipPrefix: '',
        zipEntries: [],
        branchMode: false,
        remoteSessionId: sessionId,
        remoteLabel: label ?? cur.remoteLabel,
        cursor: 0,
        anchor: 0,
        selected: [],
      }));
      return true;
    } catch (error) {
      showError(error);
      return false;
    }
  };

  const disconnectRemote = async (side: Side) => {
    const pane = panesRef.current[side];
    if (!pane.remoteSessionId) return;
    const sid = pane.remoteSessionId;
    try {
      if (controller.driveRemoteDisconnect) await controller.driveRemoteDisconnect(sid);
    } finally {
      update(side, (cur) => ({
        ...emptyPane(),
        locked: cur.locked,
        viewMode: cur.viewMode,
      }));
    }
  };

  const loadDirectory = async (
    side: Side,
    path: string,
    historyMode: 'push' | 'keep' | 'jump',
    offerGrant = false,
  ): Promise<boolean> => {
    try {
      const entries = await controller.driveList(path);
      update(side, (pane) => {
        let history = pane.history;
        let historyIndex = pane.historyIndex;
        if (historyMode === 'push') {
          const next = pushHistory(pane.history, pane.historyIndex, path);
          history = next.history;
          historyIndex = next.index;
        }
        return {
          ...pane,
          path,
          entries,
          zipPath: null,
          zipPrefix: '',
          zipEntries: [],
          selected: [],
          cursor: 0,
          anchor: 0,
          history,
          historyIndex,
          filter: '',
        };
      });
      return true;
    } catch (error) {
      if (offerGrant && needsGrant(error)) {
        await prepareGrant(side, path);
        return false;
      }
      showError(error);
      return false;
    }
  };

  const grantAndOpen = async (side: Side, path: string) => {
    try {
      const granted = await controller.driveGrant(path);
      setDialog(null);
      const opened = await loadDirectory(side, granted, 'push');
      const archive = pendingArchive.current;
      const parent = archive ? parentPath(archive) : null;
      if (opened && archive && parent && sameDirectory(parent, granted)) {
        pendingArchive.current = null;
        await openZip(side, archive);
      }
    } catch (error) {
      showError(error);
    }
  };

  const chooseFolder = async (side: Side) => {
    try {
      const picked = await controller.drivePickFolder();
      if (!picked) return;
      await prepareGrant(side, picked);
    } catch (error) {
      showError(error);
    }
  };

  const askArchivePassword = (archivePath: string, wrong: boolean) =>
    new Promise<string | null>((resolve) => {
      passwordPromptRef.current = resolve;
      setDialog({ kind: 'password', path: archivePath, value: '', wrong });
    });

  const finishArchivePassword = (value: string | null) => {
    const resolve = passwordPromptRef.current;
    passwordPromptRef.current = null;
    setDialog(null);
    resolve?.(value);
  };

  const withArchivePassword = async <T,>(
    archivePath: string,
    work: (password?: string) => Promise<T>,
  ): Promise<{ cancelled: true } | { cancelled: false; value: T }> => {
    let pw = archivePasswordsRef.current.get(archivePath);
    while (true) {
      try {
        return { cancelled: false, value: await work(pw) };
      } catch (error) {
        const msg = rawError(error);
        const needsPw = msg.includes('This archive is password-protected.');
        const wrongPw = msg.includes('That password is incorrect.');
        if (!needsPw && !wrongPw) throw error;
        if (wrongPw) archivePasswordsRef.current.delete(archivePath);
        const entered = await askArchivePassword(archivePath, wrongPw);
        if (entered == null) return { cancelled: true };
        archivePasswordsRef.current.set(archivePath, entered);
        pw = entered;
      }
    }
  };

  const openZip = async (side: Side, zipPath: string) => {
    try {
      const result = await withArchivePassword(zipPath, (pw) => controller.driveArchiveList(zipPath, pw));
      if (result.cancelled) return;
      update(side, (pane) => ({ ...pane, zipPath, zipPrefix: '', zipEntries: result.value, selected: [], cursor: 0, anchor: 0 }));
    } catch (error) {
      showError(error);
    }
  };

  const submitPath = async (side: Side, raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) return;
    const pane = panesRef.current[side];
    if (pane.zipPath) {
      const normZip = pane.zipPath.replace(/[\\/]+$/, '');
      const normInput = trimmed.replace(/[\\/]+$/, '');
      if (normInput.toLowerCase() === normZip.toLowerCase()) {
        update(side, (current) => ({ ...current, zipPrefix: '', selected: [], cursor: 0 }));
        return;
      }
      const lowerTrimmed = trimmed.toLowerCase();
      const lowerZip = normZip.toLowerCase();
      if (lowerTrimmed.startsWith(lowerZip + '/') || lowerTrimmed.startsWith(lowerZip + '\\')) {
        const inner = trimmed.slice(normZip.length + 1).replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
        update(side, (current) => ({ ...current, zipPrefix: inner ? inner + '/' : '', selected: [], cursor: 0 }));
        return;
      }
    }
    if (isArchiveName(trimmed)) {
      await openZip(side, trimmed);
      return;
    }
    await loadDirectory(side, trimmed, 'push', true);
  };

  const latestArchiveActions = useLatest({ loadDirectory, openZip });

  useEffect(() => {
    if (!archivePath) return;
    let cancelled = false;
    pendingArchive.current = archivePath;
    const parent = parentPath(archivePath);
    if (!parent) return;
    void (async () => {
      const opened = await latestArchiveActions.current.loadDirectory('left', parent, 'push', true);
      if (cancelled) return;
      if (opened) {
        pendingArchive.current = null;
        await latestArchiveActions.current.openZip('left', archivePath);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [archivePath, archiveNonce, latestArchiveActions]);

  const revealFile = async (filePath: string) => {
    const parent = parentPath(filePath);
    if (!parent) return;
    const name = baseName(filePath);
    const side = activeRef.current;
    setActiveSide(side);
    const opened = await loadDirectory(side, parent, 'push', true);
    if (!opened) return;
    // Entries arrive through state; select on the next tick once the pane holds them.
    window.setTimeout(() => {
      update(side, (pane) => {
        const names = rowNames(pane, showHiddenRef.current);
        const index = names.findIndex((n) => n.toLowerCase() === name.toLowerCase());
        if (index < 0) return pane;
        return { ...pane, cursor: index, anchor: index, selected: [] };
      });
      setQuickView(true);
    }, 0);
  };

  useEffect(() => {
    if (!revealPath) return;
    void revealFile(revealPath);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revealPath, revealNonce]);

  const openPathInFolio = async (filePath: string) => {
    const name = filePath.split(/[\\/]/).pop() || filePath;
    await openBytes(null, filePath, name);
  };

  const goUp = (side: Side) => {
    const pane = panesRef.current[side];
    if (pane.remoteSessionId) {
      const trimmed = pane.path.replace(/\/+$/, '');
      const idx = trimmed.lastIndexOf('/');
      const up = idx > 0 ? trimmed.slice(0, idx) : '/';
      void loadRemoteDirectory(side, pane.remoteSessionId, up);
      return;
    }
    if (pane.zipPath) {
      const prefix = pane.zipPrefix.replace(/\/$/, '');
      const slash = prefix.lastIndexOf('/');
      if (prefix) {
        update(side, (current) => ({ ...current, zipPrefix: slash >= 0 ? `${prefix.slice(0, slash)}/` : '', selected: [], cursor: 0 }));
        return;
      }
      update(side, (current) => ({ ...current, zipPath: null, zipPrefix: '', zipEntries: [], selected: [], cursor: 0 }));
      return;
    }
    const parent = parentPath(pane.path);
    if (parent) void loadDirectory(side, parent, 'push');
  };

  const selectedOrCursor = (side: Side): string[] => {
    const pane = panesRef.current[side];
    if (pane.selected.length) return pane.selected;
    const name = rowNames(pane, showHiddenRef.current)[pane.cursor];
    return name && name !== '..' ? [name] : [];
  };

  const entryAt = (pane: Pane, name: string): DriveEntry | undefined => {
    return visibleEntries(pane, showHiddenRef.current).find((entry) => entry.name === name);
  };

  const fullPath = (pane: Pane, name: string): string => joinPath(pane.path, name);

  const activate = async (side: Side, name: string) => {
    const pane = panesRef.current[side];
    if (name === '..') {
      goUp(side);
      return;
    }
    const entry = entryAt(pane, name);
    if (!entry) return;
    if (entry.link) {
      setDialog({ kind: 'message', text: t('drive.linkEscape') });
      return;
    }
    if (pane.zipPath) {
      if (entry.directory) {
        update(side, (current) => ({
          ...current,
          zipPrefix: zipFullName(current.zipPrefix, name, true),
          selected: [],
          cursor: 0,
        }));
        return;
      }
      await openBytes(pane.zipPath, zipFullName(pane.zipPrefix, name, false), name);
      return;
    }
    const path = fullPath(pane, name);
    if (entry.directory) {
      await loadDirectory(side, path, 'push');
      return;
    }
    if (isArchiveName(name)) {
      await openZip(side, path);
      return;
    }
    await openBytes(null, path, name);
  };

  const openBytes = async (zipPath: string | null, pathOrName: string, name: string) => {
    if (!canOpenInFolio(name)) {
      setDialog({ kind: 'message', text: t('drive.cannotOpen') });
      return;
    }
    try {
      if (zipPath || !controller.isDesktop || isBrowserDrivePath(pathOrName)) {
        const bytes = zipPath
          ? await (async () => {
              const res = await withArchivePassword(zipPath, (pw) => controller.driveArchiveRead(zipPath, pathOrName, DRIVE_OPEN_LIMIT, pw));
              if (res.cancelled) return null;
              return res.value;
            })()
          : await controller.driveRead(pathOrName, DRIVE_OPEN_LIMIT);
        if (!bytes) return;
        const file = new File([bytes.slice().buffer], name);
        onOpenFile({ file, name });
        return;
      }
      const allowed = await controller.driveAllowFile(pathOrName);
      onOpenFile(await controller.readFile(allowed));
    } catch (error) {
      showError(error);
    }
  };

  const showViewer = (next: NonNullable<typeof viewer>) => {
    const previous = viewerRef.current?.url;
    if (previous && previous !== next.url) URL.revokeObjectURL(previous);
    setViewer(next);
  };

  const editTextFile = async (side: Side, explicitName?: string) => {
    const pane = panesRef.current[side];
    const name = explicitName ?? rowNames(pane, showHiddenRef.current)[pane.cursor];
    if (!name || name === '..') return;
    const entry = entryAt(pane, name);
    if (!entry) return;
    if (entry.link) {
      setDialog({ kind: 'message', text: t('drive.linkEscape') });
      return;
    }
    if (!entry.directory && !pane.zipPath && !pane.remoteSessionId && isTextName(name) && controller.driveWriteFile) {
      try {
        const targetPath = fullPath(pane, name);
        const bytes = await controller.driveRead(targetPath, DRIVE_PREVIEW_LIMIT);
        setTextEditor({ side, name, fullPath: targetPath, bytes });
        return;
      } catch (error) {
        showError(error);
        return;
      }
    }
    await activate(side, name);
  };

  const preview = async (side: Side, explicitName?: string) => {
    const pane = panesRef.current[side];
    const name = explicitName ?? selectedOrCursor(side)[0];
    if (!name) return;
    const entry = entryAt(pane, name);
    if (!entry || entry.directory || entry.link) {
      if (entry?.link) setDialog({ kind: 'message', text: t('drive.linkEscape') });
      return;
    }
    try {
      const bytes = pane.zipPath
        ? await (async () => {
            const res = await withArchivePassword(pane.zipPath!, (pw) =>
              controller.driveArchiveRead(pane.zipPath!, zipFullName(pane.zipPrefix, name, false), DRIVE_PREVIEW_LIMIT, pw),
            );
            if (res.cancelled) return null;
            return res.value;
          })()
        : await controller.driveRead(fullPath(pane, name), DRIVE_PREVIEW_LIMIT);
      if (!bytes) return;
      if (extensionOf(name) === 'pdf') {
        showViewer({ side, name, mode: 'pdf', bytes });
        return;
      }
      if (isImageName(name)) {
        const url = URL.createObjectURL(new Blob([bytes.slice().buffer], { type: imageMime(name) }));
        showViewer({ side, name, mode: 'image', bytes, url });
        return;
      }
      if (isTextName(name)) {
        showViewer({ side, name, mode: 'text', bytes });
        return;
      }
      showViewer({ side, name, mode: 'hex', bytes });
    } catch (error) {
      showError(error);
    }
  };

  const stepViewer = (delta: -1 | 1) => {
    const current = viewerRef.current;
    if (!current) return;
    const pane = panesRef.current[current.side];
    const files = visibleEntries(pane, showHiddenRef.current).filter((e) => !e.directory && !e.link);
    if (files.length <= 1) return;
    const idx = files.findIndex((e) => e.name === current.name);
    if (idx < 0) return;
    const nextFile = files[(idx + delta + files.length) % files.length];
    if (!nextFile) return;
    const names = rowNames(pane, showHiddenRef.current);
    const nextRow = names.indexOf(nextFile.name);
    if (nextRow >= 0) update(current.side, (p) => ({ ...p, cursor: nextRow }));
    void preview(current.side, nextFile.name);
  };

  const askOverwrite = (name: string) => new Promise<OverwriteChoice | null>((resolve) => {
    overwriteRef.current = resolve;
    setDialog({ kind: 'overwrite', name });
  });

  const finishOverwrite = (choice: OverwriteChoice | null) => {
    const resolve = overwriteRef.current;
    overwriteRef.current = null;
    setDialog(null);
    resolve?.(choice);
  };

  const withJob = async (jobId: string, currentName: string, work: () => Promise<void>) => {
    setJob({ jobId, doneBytes: 0, totalBytes: null, currentName, finished: false, error: null });
    try {
      await work();
    } finally {
      setJob((current) => (current?.jobId === jobId ? null : current));
    }
  };

  const otherSide = (side: Side): Side => (side === 'left' ? 'right' : 'left');

  const transfer = async (kind: 'copy' | 'move', overrideSide?: Side, overrideNames?: string[]) => {
    const side = overrideSide ?? activeRef.current;
    const source = panesRef.current[side];
    const destSide = otherSide(side);
    const dest = panesRef.current[destSide];
    const names = overrideNames && overrideNames.length ? overrideNames : selectedOrCursor(side);
    if (!names.length) return;
    if (source.zipPath && dest.zipPath) {
      setDialog({ kind: 'message', text: t('drive.cannotOpen') });
      return;
    }
    if (!dest.path || dest.zipPath && !source.zipPath && kind === 'move') {
      if (!dest.zipPath) return;
    }
    try {
      if (source.zipPath) {
        if (!dest.path || dest.zipPath) return;
        const inner = names.map((name) => zipFullName(source.zipPrefix, name, Boolean(entryAt(source, name)?.directory)));
        const freshDest = await controller.driveList(dest.path).catch(() => dest.entries);
        let collision: DriveCollision = 'fail';
        const conflict = names.find((name) => freshDest.some((entry) => entry.name.toLowerCase() === name.replace(/\/$/, '').toLowerCase()));
        if (conflict) {
          const choice = await askOverwrite(conflict);
          if (!choice) return;
          if (choice.collision === 'skip') return;
          collision = choice.collision;
        }
        const runExtract = (col: DriveCollision) =>
          withJob('extract', names[0] || '', async () => {
            await withArchivePassword(source.zipPath!, (pw) =>
              pw !== undefined
                ? controller.driveArchiveExtract(source.zipPath!, inner, dest.path, col, false, pw)
                : controller.driveArchiveExtract(source.zipPath!, inner, dest.path, col, false),
            );
          });
        try {
          try {
            await runExtract(collision);
          } catch (err) {
            const cname = conflictNameFromError(err);
            if (!cname || collision !== 'fail') throw err;
            const choice = await askOverwrite(cname);
            if (!choice || choice.collision === 'skip') return;
            await runExtract(choice.collision);
          }
        } finally {
          await loadDirectory(destSide, dest.path, 'keep');
        }
        return;
      }
      if (dest.zipPath) {
        if (kind === 'move' || !isZipName(dest.zipPath)) {
          setDialog({ kind: 'message', text: kind === 'move' || isZipName(dest.zipPath) ? t('drive.copyIntoZip') : t('drive.packInstead') });
          return;
        }
        const sources = names.map((name) => fullPath(source, name));
        await withJob('zip', names[0] || '', () => controller.driveZipAdd(dest.zipPath!, dest.zipPrefix.replace(/\/$/, ''), sources));
        await openZip(destSide, dest.zipPath);
        return;
      }
      if (!source.path || !dest.path) return;
      if (kind === 'move' && names.length === 1 && source.path === dest.path) {
        setDialog({ kind: 'name', mode: 'rename', value: names[0] });
        return;
      }
      for (const name of names) {
        const entry = entryAt(source, name);
        if (entry && destIsInsideSource(fullPath(source, name), dest.path, entry.directory)) {
          setDialog({ kind: 'message', text: t('drive.copyIntoSelf') });
          return;
        }
      }
      const freshDest = await controller.driveList(dest.path).catch(() => dest.entries);
      let policy: DriveCollision | null = null;
      try {
        for (const name of names) {
          const conflict = freshDest.some((entry) => entry.name.toLowerCase() === name.toLowerCase());
          let collision: DriveCollision = 'fail';
          if (conflict) {
            if (policy) collision = policy;
            else {
              const choice = await askOverwrite(name);
              if (!choice) return;
              collision = choice.collision;
              if (choice.rest) policy = collision;
            }
          }
          if (collision === 'skip') continue;
          const sources = [fullPath(source, name)];
          const execOne = (col: DriveCollision) =>
            kind === 'copy'
              ? controller.driveCopy(sources, dest.path, col, setJob)
              : controller.driveMove(sources, dest.path, col, setJob);
          try {
            await execOne(collision);
          } catch (err) {
            const cname = conflictNameFromError(err);
            if (!cname || collision !== 'fail') throw err;
            if (policy) {
              if (policy !== 'skip') await execOne(policy);
            } else {
              const choice = await askOverwrite(cname);
              if (!choice) return;
              if (choice.rest) policy = choice.collision;
              if (choice.collision !== 'skip') await execOne(choice.collision);
            }
          }
        }
      } finally {
        await loadDirectory(destSide, dest.path, 'keep');
        await loadDirectory(side, source.path, 'keep');
      }
    } catch (error) {
      showError(error);
    }
  };

  const createFolder = async (name: string) => {
    const side = activeRef.current;
    const pane = panesRef.current[side];
    if (pane.remoteSessionId && controller.driveRemoteMkdir && name.trim()) {
      await controller.driveRemoteMkdir(pane.remoteSessionId, remoteJoin(pane.path, name.trim()));
      await loadRemoteDirectory(side, pane.remoteSessionId, pane.path);
      return;
    }
    if (!name || !pane.path || pane.zipPath) return;
    await controller.driveMkdir(pane.path, name);
    const ok = await loadDirectory(side, pane.path, 'keep');
    if (ok) {
      update(side, (current) => {
        const idx = rowNames(current, showHiddenRef.current).indexOf(name);
        return idx >= 0 ? { ...current, cursor: idx } : current;
      });
    }
  };

  const createFile = async (name: string) => {
    const side = activeRef.current;
    const pane = panesRef.current[side];
    if (!name || !pane.path || pane.zipPath) return;
    await controller.driveCreateFile(pane.path, name);
    const ok = await loadDirectory(side, pane.path, 'keep');
    if (ok) {
      update(side, (current) => {
        const idx = rowNames(current, showHiddenRef.current).indexOf(name);
        return idx >= 0 ? { ...current, cursor: idx } : current;
      });
    }
  };

  const renameEntry = async (name: string) => {
    const side = activeRef.current;
    const pane = panesRef.current[side];
    if (pane.remoteSessionId && controller.driveRemoteRename && name.trim()) {
      const target = selectedOrCursor(side)[0];
      if (!target) return;
      await controller.driveRemoteRename(pane.remoteSessionId, remoteJoin(pane.path, target), remoteJoin(pane.path, name.trim()));
      await loadRemoteDirectory(side, pane.remoteSessionId, pane.path);
      return;
    }
    const current = selectedOrCursor(side)[0];
    if (!name || !current || !pane.path || pane.zipPath) return;
    await controller.driveRename(fullPath(pane, current), name);
    const ok = await loadDirectory(side, pane.path, 'keep');
    if (ok) {
      update(side, (cur) => {
        const idx = rowNames(cur, showHiddenRef.current).indexOf(name);
        return idx >= 0 ? { ...cur, cursor: idx } : cur;
      });
    }
  };

  const removeSelected = async (permanent: boolean) => {
    const side = activeRef.current;
    const pane = panesRef.current[side];
    if (pane.remoteSessionId && controller.driveRemoteDelete) {
      const names = selectedOrCursor(side);
      for (const n of names) {
        const e = entryAt(pane, n);
        await controller.driveRemoteDelete(pane.remoteSessionId, remoteJoin(pane.path, n), Boolean(e?.directory));
      }
      await loadRemoteDirectory(side, pane.remoteSessionId, pane.path);
      return;
    }
    const names = selectedOrCursor(side);
    if (!names.length) return;
    if (!controller.isDesktop && !permanent) {
      setDialog({ kind: 'message', text: t('drive.desktopOnly') });
      return;
    }
    try {
      if (pane.zipPath) {
        if (!isZipName(pane.zipPath)) {
          setDialog({ kind: 'message', text: t('drive.packInstead') });
          return;
        }
        const inner = names.map((name) => zipFullName(pane.zipPrefix, name, Boolean(entryAt(pane, name)?.directory)));
        await withJob('zip', names[0] || '', () => controller.driveZipRemove(pane.zipPath!, inner));
        await openZip(side, pane.zipPath);
        return;
      }
      await withJob('delete', names[0] || '', () => controller.driveDelete(names.map((name) => fullPath(pane, name)), permanent || !controller.isDesktop));
      await loadDirectory(side, pane.path, 'keep');
    } catch (error) {
      showError(error);
    }
  };

  const extractSelected = async () => {
    const side = activeRef.current;
    const pane = panesRef.current[side];
    const names = selectedOrCursor(side);
    if (!names.length) return;
    try {
      if (pane.zipPath) {
        const destSide = otherSide(side);
        const dest = panesRef.current[destSide];
        if (!dest.path || dest.zipPath) return;
        const inner = names.map((name) => zipFullName(pane.zipPrefix, name, Boolean(entryAt(pane, name)?.directory)));
        const freshDest = await controller.driveList(dest.path).catch(() => dest.entries);
        let collision: DriveCollision = 'fail';
        const conflict = names.find((name) => freshDest.some((entry) => entry.name.toLowerCase() === name.replace(/\/$/, '').toLowerCase()));
        if (conflict) {
          const choice = await askOverwrite(conflict);
          if (!choice) return;
          if (choice.collision === 'skip') return;
          collision = choice.collision;
        }
        const runExtract = (col: DriveCollision) =>
          withJob('extract', names[0] || '', async () => {
            await withArchivePassword(pane.zipPath!, (pw) =>
              pw !== undefined
                ? controller.driveArchiveExtract(pane.zipPath!, inner, dest.path, col, false, pw)
                : controller.driveArchiveExtract(pane.zipPath!, inner, dest.path, col, false),
            );
          });
        try {
          try {
            await runExtract(collision);
          } catch (err) {
            const cname = conflictNameFromError(err);
            if (!cname || collision !== 'fail') throw err;
            const choice = await askOverwrite(cname);
            if (!choice || choice.collision === 'skip') return;
            await runExtract(choice.collision);
          }
        } finally {
          await loadDirectory(destSide, dest.path, 'keep');
        }
        return;
      }
      if (!pane.path) return;
      const archives = names.filter((name) => isArchiveName(name));
      if (!archives.length) {
        setDialog({ kind: 'message', text: t('drive.selectArchive') });
        return;
      }
      const freshPane = await controller.driveList(pane.path).catch(() => pane.entries);
      try {
        for (const name of archives) {
          const stem = archiveFolderStem(name);
          let collision: DriveCollision = 'fail';
          if (freshPane.some((entry) => entry.name.toLowerCase() === stem.toLowerCase())) {
            const choice = await askOverwrite(stem);
            if (!choice) return;
            if (choice.collision === 'skip') continue;
            collision = choice.collision;
          }
          const runStem = (col: DriveCollision) =>
            withJob('extract', name, async () => {
              const archiveFull = fullPath(pane, name);
              await withArchivePassword(archiveFull, (pw) =>
                pw !== undefined
                  ? controller.driveArchiveExtract(archiveFull, [], pane.path, col, true, pw)
                  : controller.driveArchiveExtract(archiveFull, [], pane.path, col, true),
              );
            });
          try {
            await runStem(collision);
          } catch (err) {
            const cname = conflictNameFromError(err);
            if (!cname || collision !== 'fail') throw err;
            const choice = await askOverwrite(cname);
            if (!choice) return;
            if (choice.collision !== 'skip') await runStem(choice.collision);
          }
        }
      } finally {
        await loadDirectory(side, pane.path, 'keep');
      }
    } catch (error) {
      showError(error);
    }
  };

  const openUnpackDialog = () => {
    const side = activeRef.current;
    const pane = panesRef.current[side];
    const dest = panesRef.current[otherSide(side)];
    if (!pane.path || pane.zipPath) return;
    const names = selectedOrCursor(side).filter((n) => isArchiveName(n));
    if (!names.length) {
      setDialog({ kind: 'message', text: t('drive.selectArchive') });
      return;
    }
    setDialog({
      kind: 'unpack',
      archiveNames: names,
      archivePaths: names.map((n) => fullPath(pane, n)),
      defaultDest: dest.path || pane.path,
    });
  };

  const testSelectedArchive = async () => {
    const side = activeRef.current;
    const pane = panesRef.current[side];
    const name = selectedOrCursor(side)[0];
    if (!pane.path || !name || !isArchiveName(name) || !controller.driveArchiveTest) return;
    const archivePath = fullPath(pane, name);
    try {
      const res = await withArchivePassword(archivePath, (pw) => controller.driveArchiveTest!(archivePath, pw));
      if (!res.cancelled) setDialog({ kind: 'archiveTest', name, result: res.value });
    } catch (error) {
      showError(error);
    }
  };

  const showArchiveInfo = async () => {
    const side = activeRef.current;
    const pane = panesRef.current[side];
    const name = selectedOrCursor(side)[0];
    if (!pane.path || !name || !isArchiveName(name) || !controller.driveArchiveInfo) return;
    const archivePath = fullPath(pane, name);
    try {
      const res = await withArchivePassword(archivePath, (pw) => controller.driveArchiveInfo!(archivePath, pw));
      if (!res.cancelled) setDialog({ kind: 'archiveInfo', name, info: res.value });
    } catch (error) {
      showError(error);
    }
  };

  const saveArchiveEx = async (payload: PackSubmitPayload) => {
    const side = activeRef.current;
    const pane = panesRef.current[side];
    const destSide = otherSide(side);
    const dest = panesRef.current[destSide];
    const targetDir = pane.path;
    const names = selectedOrCursor(side);
    if (!pane.path || !targetDir || !names.length) return;
    const sources = names.map((n) => fullPath(pane, n));
    const suffix = `.${payload.format}`;
    const opts = {
      password: payload.password.trim() || undefined,
      level: payload.level,
      comment: payload.comment.trim() || undefined,
      encryptNames: payload.encryptNames,
      volumeBytes: payload.volumeMb ? Math.round(payload.volumeMb * 1024 * 1024) : undefined,
    };
    try {
      await withJob('pack', payload.name, async () => {
        if (payload.eachSeparate && sources.length > 1) {
          for (let i = 0; i < sources.length; i += 1) {
            const stem = names[i].replace(/\.[^.]+$/, '') || names[i];
            const outPath = joinPath(targetDir, `${stem}${suffix}`);
            if (controller.driveArchivePackEx) {
              await controller.driveArchivePackEx(outPath, [sources[i]], opts);
            } else {
              if (opts.password) await controller.driveArchivePack(outPath, [sources[i]], opts.password); else await controller.driveArchivePack(outPath, [sources[i]]);
            }
          }
        } else {
          const fileName = payload.name.toLowerCase().endsWith(suffix) ? payload.name : `${payload.name}${suffix}`;
          const outPath = joinPath(targetDir, fileName);
          if (controller.driveArchivePackEx) {
            await controller.driveArchivePackEx(outPath, sources, opts);
          } else {
            if (opts.password) await controller.driveArchivePack(outPath, sources, opts.password); else await controller.driveArchivePack(outPath, sources);
          }
        }
        if (payload.moveToArchive) {
          await controller.driveDelete(sources, false);
        }
      });
      await loadDirectory(side, targetDir, 'keep');
      if (dest.path && sameDirectory(dest.path, targetDir)) await loadDirectory(destSide, dest.path, 'keep');
    } catch (error) {
      showError(error);
    }
  };

  const openPack = () => {
    const pane = panesRef.current[activeRef.current];
    const names = selectedOrCursor(activeRef.current);
    if (!pane.path || pane.zipPath || !names.length) {
      setDialog({ kind: 'message', text: t('drive.selectArchive') });
      return;
    }
    const base = names.length === 1 ? archiveFolderStem(names[0]) : 'archive';
    setDialog({ kind: 'pack', name: base, format: 'zip', password: '' });
  };

  const measure = async (side: Side, name: string) => {
    const pane = panesRef.current[side];
    if (pane.zipPath || !pane.path) return;
    try {
      await withJob('size', name, async () => {
        const size = await controller.driveSize(fullPath(pane, name));
        update(side, (current) => ({
          ...current,
          entries: current.entries.map((entry) => (entry.name === name ? { ...entry, size } : entry)),
        }));
      });
    } catch (error) {
      showError(error);
    }
  };

  const runHotkeyAction = (action: HotkeyAction, side: Side, pane: Pane, names: string[], shiftKey: boolean) => {
    switch (action) {
      case 'view':
        void preview(side);
        break;
      case 'edit':
        void editTextFile(side, names[pane.cursor] || '');
        break;
      case 'copy':
        openTransferDialog('copy');
        break;
      case 'move':
        openTransferDialog('move');
        break;
      case 'mkdir':
        setDialog({ kind: 'name', mode: 'mkdir', value: '' });
        break;
      case 'del':
        setDialog({ kind: 'delete', permanent: shiftKey || !controller.isDesktop });
        break;
      case 'search':
        setDialog({ kind: 'search', pattern: '*', contentMode: false, matches: [], truncated: false });
        break;
      case 'swapPanes':
        swapPanes();
        break;
      case 'quickView':
        setQuickView((prev) => !prev);
        break;
      case 'treeView':
        setTreeVisible((prev) => !prev);
        break;
      case 'branchView':
        void toggleBranchView(side);
        break;
      case 'multiRename':
        openBatchRename();
        break;
      case 'remoteConnect':
        setDialog({ kind: 'remoteConnect', side });
        break;
      default:
        break;
    }
  };

  const onKey = (event: KeyboardEvent) => {
    const target = event.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
    if (event.key === 'Escape' && contextMenu) {
      event.preventDefault();
      setContextMenu(null);
      return;
    }
    if (textEditor) return;
    if (dialogRef.current || viewerRef.current) {
      if (event.key === 'Escape') {
        event.preventDefault();
        if (viewerRef.current?.url) URL.revokeObjectURL(viewerRef.current.url);
        setViewer(null);
        if (dialogRef.current?.kind === 'overwrite') finishOverwrite(null);
        else if (dialogRef.current?.kind === 'password') finishArchivePassword(null);
        else setDialog(null);
        return;
      }
      return;
    }
    const side = activeRef.current;
    const pane = panesRef.current[side];
    const names = rowNames(pane, showHiddenRef.current);
    const moveCursor = (next: number, mode: 'replace' | 'toggle' | 'range' | 'keep') => {
      const index = Math.max(0, Math.min(names.length - 1, next));
      if (mode === 'keep') {
        update(side, (current) => ({ ...current, cursor: index }));
        return;
      }
      const selection = applySelection(names, pane.selected, pane.anchor, index, mode === 'range' ? 'range' : mode);
      update(side, (current) => ({ ...current, ...selection }));
    };
    if (event.key === 'Tab') {
      event.preventDefault();
      if (event.ctrlKey) {
        setTabState((current) => {
          const group = current[side];
          if (group.tabs.length <= 1) return current;
          const delta = event.shiftKey ? -1 : 1;
          const nextActive = ((group.activeTab + delta) % group.tabs.length + group.tabs.length) % group.tabs.length;
          return { ...current, [side]: { ...group, activeTab: nextActive } };
        });
      } else {
        setActiveSide(otherSide(side));
      }
      return;
    }
    if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 't') {
      event.preventDefault();
      addTab(side);
      return;
    }
    if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'w') {
      event.preventDefault();
      closeTab(side);
      return;
    }
    if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'd') {
      event.preventDefault();
      setDialog({ kind: 'favorites' });
      return;
    }
    if (event.altKey && event.key === 'ArrowLeft') {
      event.preventDefault();
      const next = pane.historyIndex - 1;
      if (next >= 0) {
        void loadDirectory(side, pane.history[next], 'jump').then((ok) => {
          if (ok) update(side, (current) => ({ ...current, historyIndex: next }));
        });
      }
      return;
    }
    if (event.altKey && event.key === 'ArrowDown') {
      event.preventDefault();
      setHistoryMenu((prev) => (prev === side ? null : side));
      return;
    }
    if (event.altKey && event.key === 'F1') {
      event.preventDefault();
      driveSelectRefs.current.left?.focus();
      return;
    }
    if (event.altKey && event.key === 'F2') {
      event.preventDefault();
      driveSelectRefs.current.right?.focus();
      return;
    }
    if (event.altKey && event.key === 'F4') {
      event.preventDefault();
      onClose();
      return;
    }
    if (event.altKey && !event.shiftKey && event.key === 'Enter') {
      event.preventDefault();
      openProperties(side);
      return;
    }
    if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key === 'F1') {
      event.preventDefault();
      update(side, (current) => ({ ...current, viewMode: 'thumbnails' }));
      return;
    }
    if ((event.ctrlKey || event.metaKey) && !event.shiftKey && event.key === 'F1') {
      event.preventDefault();
      update(side, (current) => ({ ...current, viewMode: 'brief' }));
      return;
    }
    if ((event.ctrlKey || event.metaKey) && !event.shiftKey && event.key === 'F2') {
      event.preventDefault();
      update(side, (current) => ({ ...current, viewMode: 'full' }));
      return;
    }
    if (controller.isDesktop && (event.ctrlKey || event.metaKey) && event.shiftKey && !event.altKey && event.key.toLowerCase() === 'f') {
      event.preventDefault();
      void disconnectRemote(side);
      return;
    }
    if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key === ',') {
      event.preventDefault();
      setDialog({ kind: 'settings' });
      return;
    }
    const configuredAction = findHotkeyAction(event, settingsRef.current.hotkeys);
    if (configuredAction) {
      if (configuredAction === 'remoteConnect' && !controller.isDesktop) return;
      event.preventDefault();
      runHotkeyAction(configuredAction, side, pane, names, event.shiftKey);
      return;
    }
    // A default combo of a configurable action that was rebound to something else must not fire the old action.
    if (isDefaultHotkeyOfConfigurableAction(event)) return;
    if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key === 'ArrowLeft') {
      event.preventDefault();
      openCursorInTargetSide('left');
      return;
    }
    if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key === 'ArrowRight') {
      event.preventDefault();
      openCursorInTargetSide('right');
      return;
    }
    if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key === '\\') {
      event.preventDefault();
      goRoot(side);
      return;
    }
    if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key === 'PageUp') {
      event.preventDefault();
      goUp(side);
      return;
    }
        if (event.altKey && event.key === 'ArrowRight') {
      event.preventDefault();
      const next = pane.historyIndex + 1;
      if (next < pane.history.length) {
        void loadDirectory(side, pane.history[next], 'jump').then((ok) => {
          if (ok) update(side, (current) => ({ ...current, historyIndex: next }));
        });
      }
      return;
    }
    if (event.ctrlKey && ['F3', 'F4', 'F5', 'F6'].includes(event.key)) {
      event.preventDefault();
      const sortKey: SortKey = event.key === 'F4' ? 'ext' : event.key === 'F5' ? 'date' : event.key === 'F6' ? 'size' : 'name';
      changeSort(side, sortKey);
      return;
    }
    if (event.altKey && event.key === 'F5') {
      event.preventDefault();
      openPack();
      return;
    }
    if (event.altKey && event.key === 'F9') {
      event.preventDefault();
      openUnpackDialog();
      return;
    }
    if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key === 'Enter') {
      event.preventDefault();
      const curName = names[pane.cursor];
      if (curName && curName !== '..') {
        const token = event.shiftKey ? fullPath(pane, curName) : curName;
        setCmdInput((prev) => appendToCommandLine(prev, token));
        cmdInputRef.current?.focus();
      }
      return;
    }
    if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'p') {
      event.preventDefault();
      if (pane.path) {
        setCmdInput((prev) => appendToCommandLine(prev, pane.path));
        cmdInputRef.current?.focus();
      }
      return;
    }
    if (controller.isDesktop && driveSettings.startMenu.length > 0) {
      const matchedStart = driveSettings.startMenu.find((item) => item.hotkey && matchesHotkey(event, item.hotkey));
      if (matchedStart) {
        event.preventDefault();
        runUserCommandItem(matchedStart);
        return;
      }
    }
    if (event.altKey && event.shiftKey && !event.ctrlKey && !event.metaKey && event.key === 'Enter') {
      event.preventDefault();
      void measureAllFolders(side);
      return;
    }
    if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'c' && controller.driveClipboardCopy) {
      event.preventDefault();
      void clipboardCopyOrCut(side, false);
      return;
    }
    if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'x' && controller.driveClipboardCopy) {
      event.preventDefault();
      void clipboardCopyOrCut(side, true);
      return;
    }
    if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'v' && controller.driveClipboardPaste) {
      event.preventDefault();
      void clipboardPaste(side);
      return;
    }
    if ((event.ctrlKey || event.metaKey) && event.shiftKey && !event.altKey && event.key.toLowerCase() === 'l' && controller.driveCreateShortcut) {
      event.preventDefault();
      openCreateShortcut(side);
      return;
    }
    if (event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey && event.key === 'Enter' && controller.driveOpenExternal) {
      event.preventDefault();
      void openExternal(side);
      return;
    }
    if (event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey && event.key === 'F10' && controller.driveShellContextMenu) {
      event.preventDefault();
      void openShellContextMenu(side);
      return;
    }
    if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'h') {
      event.preventDefault();
      setShowHidden((prev) => !prev);
      return;
    }
    if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 's') {
      event.preventDefault();
      filterInputRefs.current[side]?.focus();
      return;
    }
    if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'a') {
      event.preventDefault();
      update(side, (current) => ({ ...current, selected: selectAllEntries(rowNames(current, showHiddenRef.current)) }));
      return;
    }
    if (event.code === 'NumpadAdd' || (!event.ctrlKey && !event.altKey && !event.metaKey && event.key === '+')) {
      event.preventDefault();
      setDialog({ kind: 'mask', mode: 'add', value: '*.*' });
      return;
    }
    if (event.code === 'NumpadSubtract' || (!event.ctrlKey && !event.altKey && !event.metaKey && event.key === '-')) {
      event.preventDefault();
      setDialog({ kind: 'mask', mode: 'remove', value: '*.*' });
      return;
    }
    if (event.code === 'NumpadMultiply' || (!event.ctrlKey && !event.altKey && !event.metaKey && event.key === '*')) {
      event.preventDefault();
      update(side, (current) => ({ ...current, selected: invertSelection(rowNames(current, showHiddenRef.current), current.selected) }));
      return;
    }
    if (event.key.length === 1 && !event.ctrlKey && !event.altKey && !event.metaKey && event.key !== ' ') {
      const now = Date.now();
      const text = now - typed.current.at < 700 ? `${typed.current.text}${event.key}` : event.key;
      typed.current = { text, at: now };
      const found = names.findIndex((name) => name !== '..' && name.toLowerCase().startsWith(text.toLowerCase()));
      if (found >= 0) moveCursor(found, 'keep');
      return;
    }
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        moveCursor(pane.cursor + 1, event.shiftKey ? 'range' : 'keep');
        break;
      case 'ArrowUp':
        event.preventDefault();
        moveCursor(pane.cursor - 1, event.shiftKey ? 'range' : 'keep');
        break;
      case 'Home':
        event.preventDefault();
        moveCursor(0, event.shiftKey ? 'range' : 'keep');
        break;
      case 'End':
        event.preventDefault();
        moveCursor(names.length - 1, event.shiftKey ? 'range' : 'keep');
        break;
      case 'PageUp': {
        event.preventDefault();
        const pageRows = Math.max(1, Math.floor((paneHeightsRef.current[side] || 280) / rowHeightOf(driveSettings.fontSize)));
        moveCursor(pane.cursor - pageRows, event.shiftKey ? 'range' : 'keep');
        break;
      }
      case 'PageDown': {
        event.preventDefault();
        const pageRows = Math.max(1, Math.floor((paneHeightsRef.current[side] || 280) / rowHeightOf(driveSettings.fontSize)));
        moveCursor(pane.cursor + pageRows, event.shiftKey ? 'range' : 'keep');
        break;
      }
      case 'Enter':
        event.preventDefault();
        void activate(side, names[pane.cursor] || '');
        break;
      case 'Backspace':
        event.preventDefault();
        goUp(side);
        break;
      case 'Insert':
        event.preventDefault();
        moveCursor(pane.cursor, 'toggle');
        moveCursor(pane.cursor + 1, 'keep');
        break;
      case ' ':
        event.preventDefault();
        moveCursor(pane.cursor, 'toggle');
        {
          const name = names[pane.cursor];
          const entry = name ? entryAt(pane, name) : undefined;
          if (name && entry?.directory) void measure(side, name);
        }
        break;
      case 'F2':
        event.preventDefault();
        if (event.shiftKey) {
          compareBothPanes();
        } else if (pane.zipPath) void openZip(side, pane.zipPath);
        else if (pane.path) void loadDirectory(side, pane.path, 'keep');
        break;
      case 'F3':
        break;
      case 'F4':
        if (!event.shiftKey) break;
        event.preventDefault();
        if (event.shiftKey) {
          if (pane.path && !pane.zipPath) setDialog({ kind: 'name', mode: 'newfile', value: '' });
        } else {
          void editTextFile(side, names[pane.cursor] || '');
        }
        break;
      case 'F5':
        break;
      case 'F6':
        if (!event.shiftKey) break;
        event.preventDefault();
        if (event.shiftKey) {
          const current = selectedOrCursor(side)[0];
          if (current && pane.path && !pane.zipPath) setDialog({ kind: 'name', mode: 'rename', value: current });
        } else {
          openTransferDialog('move');
        }
        break;
      case 'F7':
        break;
      case 'F8':
        break;
      case 'Delete':
        event.preventDefault();
        setDialog({ kind: 'delete', permanent: event.shiftKey || !controller.isDesktop });
        break;
      default:
        break;
    }
  };

  useEffect(() => {
    if (!contextMenu) return undefined;
    const close = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest('[data-testid="drive-context-menu"]')) return;
      setContextMenu(null);
    };
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
  }, [contextMenu]);

  useEffect(() => {
    if (!keysEnabled) return undefined;
    const listener = (event: KeyboardEvent) => onKey(event);
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  });

  const openBatchRename = () => {
    const pane = panesRef.current[activeRef.current];
    const names = selectedOrCursor(activeRef.current);
    if (!pane.path || pane.zipPath || !names.length) return;
    setDialog({
      kind: 'batchRename',
      names,
      existingNames: pane.entries.map((e) => e.name),
    });
  };

  const applyBatchRename = async (items: Array<{ from: string; to: string }>) => {
    const side = activeRef.current;
    const pane = panesRef.current[side];
    if (!pane.path || pane.zipPath || !items.length) return;
    try {
      await withJob('rename', items[0].to, () =>
        controller.driveBatchRename(items.map(({ from, to }) => [fullPath(pane, from), to])),
      );
      await loadDirectory(side, pane.path, 'keep');
    } catch (error) {
      showError(error);
    }
  };

  const showChecksum = async () => {
    const pane = panesRef.current[activeRef.current];
    const name = selectedOrCursor(activeRef.current)[0];
    if (!pane.path || pane.zipPath || !name) return;
    const entry = entryAt(pane, name);
    if (!entry || entry.directory) return;
    try {
      await withJob('checksum', name, async () => {
        const result = await controller.driveChecksum(fullPath(pane, name));
        setDialog({ kind: 'checksum', name, ...result });
      });
    } catch (error) {
      showError(error);
    }
  };

  const jumpToMatch = (match: string) => {
    const side = activeRef.current;
    const parent = parentPath(match);
    const name = baseName(match);
    setDialog(null);
    if (!parent) return;
    void loadDirectory(side, parent, 'push').then(() => {
      update(side, (pane) => ({ ...pane, selected: [name], cursor: Math.max(0, rowNames({ ...pane, path: parent }, showHiddenRef.current).indexOf(name)) }));
    });
  };

  return (
    <div data-testid="drive-view" data-drive-theme={driveSettings.theme} style={{ ...themeStyleVars(driveSettings), display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, background: 'var(--folio-bg)', color: 'var(--folio-ink)' }}>
      <header style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 12px', borderBottom: '1px solid var(--folio-border)', background: 'var(--folio-ribbon-bg)' }}>
        <FileDriveButton active onClick={onClose} />
        <strong style={{ fontSize: 13 }}>{t('drive.title')}</strong>
        <button
          type="button"
          data-testid="drive-toggle-hidden"
          onClick={() => setShowHidden((prev) => !prev)}
          style={{ ...quietButton, background: showHidden ? 'var(--folio-accent)' : quietButton.background, color: showHidden ? 'var(--folio-accent-contrast, white)' : quietButton.color }}
        >
          {showHidden ? t('drive.hideHidden') : t('drive.showHidden')}
        </button>
        <button
          type="button"
          data-testid="drive-favorites-btn"
          onClick={() => setDialog({ kind: 'favorites' })}
          style={quietButton}
        >
          ★ {t('drive.favorites')}
        </button>
        <button
          type="button"
          data-testid="drive-compare-btn"
          title="Shift+F2"
          onClick={compareBothPanes}
          style={quietButton}
        >
          {t('drive.compare')}
        </button>
        <button
          type="button"
          data-testid="drive-sync-btn"
          onClick={() => openSync('leftToRight')}
          style={quietButton}
        >
          {t('drive.sync')}
        </button>
        <button
          type="button"
          data-testid="drive-swap-btn"
          title="Ctrl+U"
          onClick={swapPanes}
          style={quietButton}
        >
          ⇄
        </button>
        <button
          type="button"
          data-testid="drive-view-brief"
          title="Ctrl+F1"
          onClick={() => update(activeSide, (cur) => ({ ...cur, viewMode: 'brief' }))}
          style={{ ...quietButton, background: panes[activeSide].viewMode === 'brief' ? 'var(--folio-accent)' : quietButton.background, color: panes[activeSide].viewMode === 'brief' ? 'var(--folio-accent-contrast, white)' : quietButton.color }}
        >
          {t('drive.viewBrief')}
        </button>
        <button
          type="button"
          data-testid="drive-view-full"
          title="Ctrl+F2"
          onClick={() => update(activeSide, (cur) => ({ ...cur, viewMode: 'full' }))}
          style={{ ...quietButton, background: panes[activeSide].viewMode === 'full' ? 'var(--folio-accent)' : quietButton.background, color: panes[activeSide].viewMode === 'full' ? 'var(--folio-accent-contrast, white)' : quietButton.color }}
        >
          {t('drive.viewFull')}
        </button>
        <button
          type="button"
          data-testid="drive-view-thumbs"
          title="Ctrl+Shift+F1"
          onClick={() => update(activeSide, (cur) => ({ ...cur, viewMode: 'thumbnails' }))}
          style={{ ...quietButton, background: panes[activeSide].viewMode === 'thumbnails' ? 'var(--folio-accent)' : quietButton.background, color: panes[activeSide].viewMode === 'thumbnails' ? 'var(--folio-accent-contrast, white)' : quietButton.color }}
        >
          {t('drive.viewThumbnails')}
        </button>
        <button
          type="button"
          data-testid="drive-tree-toggle"
          title="Ctrl+F8"
          onClick={() => setTreeVisible((prev) => !prev)}
          style={{ ...quietButton, background: treeVisible ? 'var(--folio-accent)' : quietButton.background, color: treeVisible ? 'var(--folio-accent-contrast, white)' : quietButton.color }}
        >
          {t('drive.treeView')}
        </button>
        <button
          type="button"
          data-testid="drive-branch-toggle"
          title="Ctrl+B"
          onClick={() => void toggleBranchView(activeSide)}
          style={{ ...quietButton, background: panes[activeSide].branchMode ? 'var(--folio-accent)' : quietButton.background, color: panes[activeSide].branchMode ? 'var(--folio-accent-contrast, white)' : quietButton.color }}
        >
          {t('drive.branchView')}
        </button>
        <button
          type="button"
          data-testid="drive-diff-btn"
          onClick={() => void compareFileContents()}
          style={quietButton}
        >
          {t('drive.compareContents')}
        </button>
        <button
          type="button"
          data-testid="drive-dups-btn"
          onClick={() => panes[activeSide].path && setDialog({ kind: 'duplicates', rootPath: panes[activeSide].path })}
          style={quietButton}
        >
          {t('drive.duplicateFinder')}
        </button>
        {controller.isDesktop && (
          <>
            <button
              type="button"
              data-testid="drive-remote-btn"
              title="Ctrl+F"
              onClick={() => setDialog({ kind: 'remoteConnect', side: activeSide })}
              style={quietButton}
            >
              FTP / SFTP
            </button>
            {panes[activeSide].remoteSessionId && (
              <button
                type="button"
                data-testid="drive-remote-disconnect-btn"
                title="Ctrl+Shift+F"
                onClick={() => void disconnectRemote(activeSide)}
                style={quietButton}
              >
                {t('drive.disconnect')}
              </button>
            )}
            <button
              type="button"
              data-testid="drive-network-btn"
              onClick={() => setDialog({ kind: 'network', side: activeSide })}
              style={quietButton}
            >
              {t('drive.network')}
            </button>
            {controller.driveRecycleList && (
              <button
                type="button"
                data-testid="drive-recycle-btn"
                onClick={() => setDialog({ kind: 'recycleBin' })}
                style={quietButton}
              >
                {t('drive.recycleBin')}
              </button>
            )}
            <div style={{ position: 'relative' }}>
              <button
                type="button"
                data-testid="drive-start-menu-btn"
                onClick={() => setStartMenuOpen((prev) => !prev)}
                style={quietButton}
              >
                {t('drive.startMenu')} ▾
              </button>
              {startMenuOpen && (
                <div
                  data-testid="drive-start-menu-dropdown"
                  style={{
                    position: 'absolute',
                    top: '100%',
                    left: 0,
                    zIndex: 80,
                    minWidth: 200,
                    background: 'var(--folio-panel, var(--folio-bg))',
                    border: '1px solid var(--folio-border)',
                    borderRadius: 6,
                    boxShadow: '0 6px 18px rgba(0,0,0,0.2)',
                    padding: 4,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 2,
                  }}
                >
                  {driveSettings.startMenu.length === 0 ? (
                    <div style={{ padding: '4px 8px', fontSize: 11, color: 'var(--folio-ink-muted)' }}>
                      {t('drive.startMenuEmpty')}
                    </div>
                  ) : (
                    (() => {
                      const grouped = new Map<string, typeof driveSettings.startMenu>();
                      for (const item of driveSettings.startMenu) {
                        const key = item.submenu.trim();
                        const list = grouped.get(key) ?? [];
                        list.push(item);
                        grouped.set(key, list);
                      }
                      return Array.from(grouped.entries()).map(([sub, items]) => (
                        <div key={sub || '__root'}>
                          {sub && (
                            <div style={{ padding: '3px 8px', fontSize: 10, fontWeight: 700, color: 'var(--folio-ink-muted)', textTransform: 'uppercase' }}>
                              {sub}
                            </div>
                          )}
                          {items.map((item) => (
                            <button
                              key={item.id}
                              type="button"
                              data-testid={`drive-start-item-${item.id}`}
                              onClick={() => {
                                setStartMenuOpen(false);
                                runUserCommandItem(item);
                              }}
                              style={{ ...quietButton, border: 'none', width: '100%', display: 'flex', justifyContent: 'space-between', gap: 12, padding: '4px 8px', textAlign: 'left' }}
                            >
                              <span>{item.label}</span>
                              {item.hotkey && <span style={{ fontSize: 10, color: 'var(--folio-ink-muted)' }}>{item.hotkey}</span>}
                            </button>
                          ))}
                        </div>
                      ));
                    })()
                  )}
                </div>
              )}
            </div>
          </>
        )}
        <button
          type="button"
          data-testid="drive-content-search-btn"
          onClick={() => {
            const p = panesRef.current[activeRef.current];
            if (p.path) setDialog({ kind: 'contentSearch', rootPath: p.path });
          }}
          style={quietButton}
        >
          {t('drive.contentSearchTitle')}
        </button>
        <button
          type="button"
          data-testid="drive-recent-btn"
          onClick={() => setDialog({ kind: 'recentFiles' })}
          style={quietButton}
        >
          {t('start.recent')}
        </button>
        <button
          type="button"
          data-testid="drive-export-list-btn"
          onClick={() => {
            const p = panesRef.current[activeRef.current];
            if (p.path) setDialog({ kind: 'exportList', basePath: p.path, entries: visibleEntries(p, showHiddenRef.current) });
          }}
          style={quietButton}
        >
          {t('drive.exportList')}
        </button>
        <button
          type="button"
          data-testid="drive-settings-btn"
          title="Ctrl+,"
          onClick={() => setDialog({ kind: 'settings' })}
          style={quietButton}
        >
          ⚙ {t('drive.settingsTitle')}
        </button>
        <button
          type="button"
          data-testid="drive-quickview-toggle"
          title="Ctrl+Q"
          onClick={() => setQuickView((prev) => !prev)}
          style={{ ...quietButton, background: quickView ? 'var(--folio-accent)' : quietButton.background, color: quickView ? 'var(--folio-accent-contrast, white)' : quietButton.color }}
        >
          {t('drive.quickView')}
        </button>
        {job && !job.finished && (
          <span style={{ marginLeft: 'auto', display: 'flex', gap: 8, alignItems: 'center', fontSize: 12 }}>
            <span>{job.currentName}</span>
            <button type="button" onClick={() => void controller.driveCancel()} style={quietButton}>{t('drive.cancelJob')}</button>
          </span>
        )}
      </header>
      {controller.isDesktop && driveSettings.userButtons.length > 0 && (
        <div
          data-testid="drive-user-button-bar"
          style={{
            display: 'flex',
            gap: 4,
            flexWrap: 'wrap',
            padding: '4px 10px',
            borderBottom: '1px solid var(--folio-border-light)',
            background: 'var(--folio-panel, var(--folio-bg))',
          }}
        >
          {driveSettings.userButtons.map((btn) => (
            <button
              key={btn.id}
              type="button"
              data-testid={`drive-user-btn-${btn.id}`}
              title={btn.tooltip || `${btn.command} ${btn.params}`.trim()}
              onClick={() => runUserCommandItem(btn)}
              style={{ ...quietButton, fontSize: 11, padding: '2px 8px' }}
            >
              {btn.icon ? `${btn.icon} ` : ''}{btn.label || btn.command}
            </button>
          ))}
        </div>
      )}
      <div style={{ display: 'flex', flex: 1, minHeight: 0 }}>
        {treeVisible && (
          <TreePanel
            controller={controller}
            currentPath={panes[activeSide].path}
            onSelectPath={(path) => void loadDirectory(activeSide, path, 'push')}
            onClose={() => setTreeVisible(false)}
          />
        )}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', flex: 1, minHeight: 0 }}>
        {(['left', 'right'] as Side[]).map((side) => {
          if (quickView && side !== activeSide) {
            const srcPane = panes[activeSide];
            const srcName = rowNames(srcPane, showHidden)[srcPane.cursor];
            const srcEntry = srcName ? entryAt(srcPane, srcName) ?? null : null;
            return (
              <QuickViewPanel
                key={side}
                controller={controller}
                path={srcPane.path}
                entry={srcEntry}
                zipPath={srcPane.zipPath}
                zipPrefix={srcPane.zipPrefix}
                onClose={() => setQuickView(false)}
                onOpenInFolio={() => {
                  if (srcName) void activate(activeSide, srcName);
                }}
              />
            );
          }
          return (
          <PaneView
            key={side}
            side={side}
            pane={panes[side]}
            tabs={tabState[side].tabs}
            activeTab={tabState[side].activeTab}
            onAddTab={() => addTab(side)}
            onCloseTab={(idx) => closeTab(side, idx)}
            onSwitchTab={(idx) => switchTab(side, idx)}
            onToggleLockTab={(idx) => toggleLockTab(side, idx)}
            onBack={() => navigateHistory(side, panes[side].historyIndex - 1)}
            onForward={() => navigateHistory(side, panes[side].historyIndex + 1)}
            onRoot={() => goRoot(side)}
            onUp={() => goUp(side)}
            historyOpen={historyMenu === side}
            onToggleHistory={() => setHistoryMenu((prev) => (prev === side ? null : side))}
            onJumpHistory={(idx) => navigateHistory(side, idx)}
            driveSelectRef={(el) => { driveSelectRefs.current[side] = el; }}
            controller={controller}
            columns={driveSettings.columns}
            columnSetId={paneColumnSetId[side]}
            allColumnSets={allColumnSets}
            onChangeColumnSet={(id) => setPaneColumnSetId((prev) => ({ ...prev, [side]: id }))}
            onResizeColumn={handleResizeColumn}
            fontSize={driveSettings.fontSize}
            active={activeSide === side}
            volumes={volumes}
            desktop={controller.isDesktop}
            showHidden={showHidden}
            onFilter={(value) => update(side, (current) => ({ ...current, filter: value, cursor: 0 }))}
            filterInputRef={(el) => { filterInputRefs.current[side] = el; }}
            onFocus={() => setActiveSide(side)}
            onVolume={(path) => void prepareGrant(side, path)}
            onChoose={() => void chooseFolder(side)}
            onPath={(path) => void submitPath(side, path)}
            onSort={(sortKey) => changeSort(side, sortKey)}
            onHeightChange={(h) => { paneHeightsRef.current[side] = h; }}
            onRow={(index, mode) => {
              const names = rowNames(panes[side], showHidden);
              const selection = applySelection(names, panes[side].selected, panes[side].anchor, index, mode);
              update(side, (pane) => ({ ...pane, ...selection }));
            }}
            onOpen={(name) => void activate(side, name)}
            dropTarget={dropTargetSide === side}
            onDragStartRow={(name) => {
              const pane = panesRef.current[side];
              const names = pane.selected.includes(name) ? pane.selected : [name];
              dragSourceRef.current = { side, names };
            }}
            onDragEndRow={() => {
              dragSourceRef.current = null;
              setDropTargetSide(null);
            }}
            onPaneDragOver={(event) => {
              if (dragSourceRef.current && dragSourceRef.current.side !== side) {
                event.preventDefault();
                if (event.dataTransfer) event.dataTransfer.dropEffect = event.shiftKey ? 'move' : 'copy';
                if (dropTargetSide !== side) setDropTargetSide(side);
              }
            }}
            onPaneDragLeave={() => {
              if (dropTargetSide === side) setDropTargetSide(null);
            }}
            onPaneDrop={(event) => {
              const drag = dragSourceRef.current;
              dragSourceRef.current = null;
              setDropTargetSide(null);
              if (!drag || drag.side === side) return;
              event.preventDefault();
              setActiveSide(drag.side);
              void transfer(event.shiftKey ? 'move' : 'copy', drag.side, drag.names);
            }}
            onRowContextMenu={(index, name, x, y) => {
              setActiveSide(side);
              update(side, (current) => ({
                ...current,
                cursor: index,
                selected: current.selected.includes(name) ? current.selected : current.selected,
              }));
              setContextMenu({ side, name, x, y });
            }}
          />
          );
        })}
      </div>
      </div>
      {queueItems.length > 0 && (
        <div
          data-testid="drive-queue-bar"
          style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '4px 10px', borderTop: '1px solid var(--folio-border-light)', background: 'var(--folio-panel, var(--folio-bg))', fontSize: 11, flexWrap: 'wrap' }}
        >
          <strong>{t('drive.queueTitle')} ({queueItems.filter((q) => q.status === 'queued' || q.status === 'running').length})</strong>
          {queueItems.slice(-3).map((q) => (
            <span key={q.id} style={{ padding: '1px 6px', borderRadius: 3, border: '1px solid var(--folio-border)' }}>
              {q.kind === 'copy' ? t('drive.copy') : t('drive.move')} {q.progress ? `${q.progress.done}/${q.progress.total}` : q.names.length} → {baseName(q.targetDir) || q.targetDir} [{q.status}]
              {(q.status === 'queued' || q.status === 'running') && (
                <button
                  type="button"
                  data-testid={`drive-queue-cancel-${q.id}`}
                  onClick={() => {
                    queueCancelIdsRef.current.add(q.id);
                    if (q.status === 'queued') {
                      setQueueItems((prev) => prev.map((it) => (it.id === q.id ? { ...it, status: 'cancelled' } : it)));
                    }
                  }}
                  style={{ ...quietButton, marginLeft: 4, padding: '0 4px', fontSize: 10 }}
                >
                  ×
                </button>
              )}
              {(q.status === 'error' || q.status === 'cancelled') && (
                <button
                  type="button"
                  data-testid={`drive-queue-resume-${q.id}`}
                  onClick={() => {
                    queueCancelIdsRef.current.delete(q.id);
                    setQueueItems((prev) => prev.map((it) => (it.id === q.id ? { ...it, status: 'queued', resume: true, error: undefined } : it)));
                  }}
                  style={{ ...quietButton, marginLeft: 4, padding: '0 4px', fontSize: 10 }}
                >
                  ↻
                </button>
              )}
            </span>
          ))}
          <button type="button" data-testid="drive-queue-pause" onClick={() => setQueuePaused((p) => !p)} style={quietButton}>
            {queuePaused ? t('drive.resume') : t('drive.pause')}
          </button>
          <button type="button" onClick={() => setQueueItems((prev) => prev.filter((q) => q.status === 'queued' || q.status === 'running'))} style={quietButton}>
            {t('drive.clearDone')}
          </button>
        </div>
      )}
      {controller.isDesktop && (
        <form
          data-testid="drive-cmdline-form"
          onSubmit={(event) => {
            event.preventDefault();
            const cmd = cmdInput.trim();
            const cwd = panes[activeSide].path;
            if (!cmd || !cwd) return;
            setDialog({ kind: 'cmdConfirm', cwd, command: cmd });
          }}
          style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '4px 8px', borderTop: '1px solid var(--folio-border-light)', background: 'var(--folio-bg)' }}
        >
          <span
            title={panes[activeSide].path}
            style={{ fontSize: 11, fontFamily: 'monospace', color: 'var(--folio-ink-muted)', maxWidth: 260, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
          >
            {panes[activeSide].path || '.'}&gt;
          </span>
          <input
            data-testid="drive-cmdline-input"
            ref={cmdInputRef}
            aria-label={t('drive.commandLine')}
            placeholder={t('drive.commandLinePlaceholder')}
            value={cmdInput}
            onChange={(event) => setCmdInput(event.target.value)}
            style={{ ...fieldStyle, flex: 1, fontFamily: 'monospace', fontSize: 12 }}
          />
          <button type="submit" data-testid="drive-cmdline-run" style={quietButton}>{t('drive.run')}</button>
        </form>
      )}
      <footer style={{ display: 'flex', gap: 6, padding: 8, flexWrap: 'wrap', borderTop: '1px solid var(--folio-border)', background: 'var(--folio-ribbon-bg)' }}>
        {driveSettings.buttonBar.map((id) => {
          switch (id) {
            case 'f3':
              return <KeyButton key={id} testId="drive-key-f3" label={driveSettings.hotkeys.view} title={t('drive.view')} onClick={() => void preview(activeSide)} />;
            case 'f4':
              return <KeyButton key={id} testId="drive-key-f4" label={driveSettings.hotkeys.edit} title={t('drive.edit')} onClick={() => void editTextFile(activeSide, rowNames(panes[activeSide], showHidden)[panes[activeSide].cursor] || '')} />;
            case 'f5':
              return <KeyButton key={id} testId="drive-key-f5" label={driveSettings.hotkeys.copy} title={t('drive.copy')} onClick={() => openTransferDialog('copy')} />;
            case 'f6':
              return <KeyButton key={id} testId="drive-key-f6" label={driveSettings.hotkeys.move} title={t('drive.move')} onClick={() => openTransferDialog('move')} />;
            case 'f7':
              return <KeyButton key={id} testId="drive-key-f7" label={driveSettings.hotkeys.mkdir} title={t('drive.newFolder')} onClick={() => setDialog({ kind: 'name', mode: 'mkdir', value: '' })} />;
            case 'f8':
              return <KeyButton key={id} testId="drive-key-f8" label={driveSettings.hotkeys.del} title={t('drive.delete')} onClick={() => setDialog({ kind: 'delete', permanent: !controller.isDesktop })} />;
            case 'exit':
              return <KeyButton key={id} testId="drive-key-exit" label="Alt+F4" title={t('drive.exit')} onClick={onClose} />;
            case 'extract':
              return <KeyButton key={id} testId="drive-extract" label={t('drive.extract')} title={t('drive.extract')} onClick={() => void extractSelected()} />;
            case 'pack':
              return <KeyButton key={id} testId="drive-pack" label={t('drive.saveArchive')} title={t('drive.saveArchive')} onClick={openPack} />;
            case 'batchRename':
              return <KeyButton key={id} testId="drive-batch-rename" label={t('drive.batchRename')} title={t('drive.batchRename')} onClick={openBatchRename} />;
            case 'checksum':
              return <KeyButton key={id} testId="drive-checksum" label={t('drive.checksum')} title={t('drive.checksum')} onClick={() => void showChecksum()} />;
            case 'search':
              return <KeyButton key={id} testId="drive-search-btn" label={t('drive.search')} title={t('drive.search')} onClick={() => setDialog({ kind: 'search', pattern: '', contentMode: false, matches: [], truncated: false })} />;
            default:
              return null;
          }
        })}
      </footer>
      {dialog?.kind === 'grant' && (
        <Modal title={t('drive.grantTitle')} testId="drive-grant">
          <p style={copyStyle}>{t('drive.grantBody', { path: dialog.path })}</p>
          <DialogButtons
            confirm={t('drive.allow')}
            onCancel={() => setDialog(null)}
            onConfirm={() => void grantAndOpen(dialog.side, dialog.path)}
          />
        </Modal>
      )}
      {dialog?.kind === 'name' && (
        <Modal
          title={dialog.mode === 'mkdir' ? t('drive.newFolder') : dialog.mode === 'newfile' ? t('drive.newFile') : t('drive.rename')}
          testId="drive-name"
        >
          <input
            data-testid="drive-name-input"
            value={dialog.value}
            autoFocus
            onChange={(event) => setDialog({ ...dialog, value: event.target.value })}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                const value = dialog.value.trim();
                const mode = dialog.mode;
                setDialog(null);
                void (mode === 'mkdir' ? createFolder(value) : mode === 'newfile' ? createFile(value) : renameEntry(value)).catch(showError);
              }
            }}
            style={{ ...fieldStyle, width: '100%', marginBottom: 12 }}
          />
          <DialogButtons
            confirm={dialog.mode === 'rename' ? t('drive.rename') : t('drive.create')}
            onCancel={() => setDialog(null)}
            onConfirm={() => {
              const value = dialog.value.trim();
              const mode = dialog.mode;
              setDialog(null);
              void (mode === 'mkdir' ? createFolder(value) : mode === 'newfile' ? createFile(value) : renameEntry(value)).catch(showError);
            }}
          />
        </Modal>
      )}
      {dialog?.kind === 'delete' && (
        <Modal title={t('drive.confirmDelete')} testId="drive-delete">
          <p style={copyStyle}>{dialog.permanent ? t('drive.deletePermanent', { count: selectedOrCursor(activeSide).length }) : t('drive.deleteBody', { count: selectedOrCursor(activeSide).length })}</p>
          <DialogButtons confirm={t('drive.delete')} onCancel={() => setDialog(null)} onConfirm={() => { setDialog(null); void removeSelected(dialog.permanent); }} />
        </Modal>
      )}
      {dialog?.kind === 'overwrite' && (
        <OverwriteDialog name={dialog.name} onChoose={finishOverwrite} />
      )}
        {dialog?.kind === 'contentSearch' && (
          <ContentSearchDialog
            controller={controller}
            rootPath={dialog.rootPath}
            onOpen={(p) => {
              setDialog(null);
              void openPathInFolio(p);
            }}
            onReveal={(p) => {
              setDialog(null);
              void revealFile(p);
            }}
            onClose={() => setDialog(null)}
          />
        )}
        {dialog?.kind === 'recentFiles' && (
          <DriveRecentDialog
            onOpen={(item: RecentItem) => {
              if (onOpenRecent) onOpenRecent(item);
              else if (item.path) void openPathInFolio(item.path);
            }}
            onReveal={(item: RecentItem) => {
              if (item.path) void revealFile(item.path);
            }}
            onClose={() => setDialog(null)}
          />
        )}
      {dialog?.kind === 'search' && (
        <AdvancedSearchDialog
          controller={controller}
          rootPath={panes[activeSide].path}
          onJump={(p) => jumpToMatch(p)}
          onFeedToPanel={(entries) => {
            update(activeSide, (cur) => ({ ...cur, entries, branchMode: true, cursor: 0, anchor: 0, selected: [] }));
          }}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'batchRename' && (
        <BatchRenameDialog
          names={dialog.names}
          existingNames={dialog.existingNames}
          onClose={() => setDialog(null)}
          canUndo={Boolean(lastRenameUndo?.length)}
          onUndo={() => {
            if (!lastRenameUndo?.length) return;
            const pairs = lastRenameUndo;
            setLastRenameUndo(null);
            setDialog(null);
            void controller.driveBatchRename(pairs).then(() => {
              const p = panesRef.current[activeRef.current];
              if (p.path) void loadDirectory(activeRef.current, p.path, 'keep');
            }).catch(showError);
          }}
          onApply={(items) => {
            setDialog(null);
            void applyBatchRename(items);
          }}
        />
      )}
      {dialog?.kind === 'checksum' && (
        <Modal title={t('drive.checksumTitle')} testId="drive-checksum-dialog">
          <p style={copyStyle}><strong>{dialog.name}</strong> ({formatBytes(dialog.size)})</p>
          <div style={{ fontSize: 12, fontFamily: 'monospace', wordBreak: 'break-all', display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div><strong>SHA-256:</strong> {dialog.sha256}</div>
            <div><strong>CRC32:</strong> {dialog.crc32}</div>
          </div>
          <DialogButtons confirm={t('drive.close')} onCancel={() => setDialog(null)} onConfirm={() => setDialog(null)} />
        </Modal>
      )}
      {dialog?.kind === 'pack' && (
        <ArchivePackDialog
          defaultName={dialog.name}
          sourceCount={selectedOrCursor(activeSide).length}
          singleFileAllowed={selectedOrCursor(activeSide).length === 1 && !entryAt(panes[activeSide], selectedOrCursor(activeSide)[0])?.directory}
          isDesktop={controller.isDesktop}
          onClose={() => setDialog(null)}
          onPack={(payload) => {
            setDialog(null);
            void saveArchiveEx(payload);
          }}
        />
      )}
      {dialog?.kind === 'unpack' && (
        <ArchiveUnpackDialog
          archiveNames={dialog.archiveNames}
          defaultDest={dialog.defaultDest}
          onClose={() => setDialog(null)}
          onUnpack={(destDir, intoSeparateFolders, password) => {
            const paths = dialog.archivePaths;
            setDialog(null);
            void (async () => {
              try {
                await withJob('extract', dialog.archiveNames[0], async () => {
                  for (const p of paths) {
                    await controller.driveArchiveExtract(p, [], destDir, 'overwrite', intoSeparateFolders, password);
                  }
                });
                const destSide = otherSide(activeRef.current);
                if (panesRef.current[destSide].path) await loadDirectory(destSide, panesRef.current[destSide].path, 'keep');
              } catch (err) {
                showError(err);
              }
            })();
          }}
        />
      )}
      {dialog?.kind === 'archiveInfo' && (
        <Modal title={`${t('drive.archiveProperties')} — ${dialog.name}`} testId="drive-archive-info">
          <div style={{ display: 'grid', gridTemplateColumns: '140px 1fr', gap: '6px 10px', fontSize: 12, marginBottom: 12 }}>
            <span style={{ color: 'var(--folio-ink-muted)' }}>{t('drive.packFormat')}:</span><span>{dialog.info.format}</span>
            <span style={{ color: 'var(--folio-ink-muted)' }}>{t('drive.filesCount')}:</span><span>{dialog.info.fileCount} ({dialog.info.dirCount} {t('drive.folderType').toLowerCase()})</span>
            <span style={{ color: 'var(--folio-ink-muted)' }}>{t('drive.uncompressedSize')}:</span><span>{formatBytes(dialog.info.uncompressedBytes)}</span>
            <span style={{ color: 'var(--folio-ink-muted)' }}>{t('drive.compressedSize')}:</span><span>{formatBytes(dialog.info.compressedBytes)} ({dialog.info.ratioPercent}%)</span>
            <span style={{ color: 'var(--folio-ink-muted)' }}>{t('drive.encryptedLabel')}:</span><span>{dialog.info.encrypted ? 'Yes' : 'No'}</span>
            {dialog.info.comment && (
              <>
                <span style={{ color: 'var(--folio-ink-muted)' }}>{t('drive.archiveComment')}:</span>
                <span style={{ whiteSpace: 'pre-wrap' }}>{dialog.info.comment}</span>
              </>
            )}
          </div>
          <DialogButtons confirm={t('drive.close')} onCancel={() => setDialog(null)} onConfirm={() => setDialog(null)} />
        </Modal>
      )}
      {dialog?.kind === 'archiveTest' && (
        <Modal title={`${t('drive.testArchive')} — ${dialog.name}`} testId="drive-archive-test">
          <p style={copyStyle}>
            {dialog.result.ok
              ? t('drive.archiveTestOk', { count: dialog.result.entriesChecked })
              : t('drive.archiveTestFailed', { error: dialog.result.error || 'Unknown error' })}
          </p>
          <DialogButtons confirm={t('drive.close')} onCancel={() => setDialog(null)} onConfirm={() => setDialog(null)} />
        </Modal>
      )}
      {dialog?.kind === 'password' && (
        <Modal title={t('drive.passwordPromptTitle')} testId="drive-password-dialog">
          <p style={copyStyle}>{t('drive.passwordPromptBody', { name: baseName(dialog.path) })}</p>
          {dialog.wrong && <p style={{ ...copyStyle, color: 'var(--folio-danger, #c93c37)' }}>{t('drive.wrongPassword')}</p>}
          <label style={{ ...copyStyle, display: 'block' }}>{t('drive.passwordLabel')}</label>
          <input
            type="password"
            data-testid="drive-password-input"
            value={dialog.value}
            autoFocus
            onChange={(event) => setDialog({ ...dialog, value: event.target.value })}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                finishArchivePassword(dialog.value);
              } else if (event.key === 'Escape') {
                event.preventDefault();
                finishArchivePassword(null);
              }
            }}
            style={{ ...fieldStyle, width: '100%', marginBottom: 12 }}
          />
          <DialogButtons
            confirm={t('drive.unlock')}
            onCancel={() => finishArchivePassword(null)}
            onConfirm={() => finishArchivePassword(dialog.value)}
          />
        </Modal>
      )}
      {dialog?.kind === 'sync' && (
        <Modal title={t('drive.syncTitle')} testId="drive-sync">
          <div style={{ display: 'flex', gap: 6, marginBottom: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <label style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 4, marginLeft: 'auto' }}>
              <input
                type="checkbox"
                data-testid="drive-sync-by-content"
                checked={syncByContent}
                onChange={(e) => {
                  const checked = e.target.checked;
                  setSyncByContent(checked);
                  openSync(dialog.mode, checked);
                }}
              />
              {t('drive.syncByContent')}
            </label>
          </div>
          <div style={{ display: 'flex', gap: 6, marginBottom: 10 }}>
            {(['leftToRight', 'rightToLeft', 'twoWay'] as SyncDirection[]).map((mode) => (
              <button
                key={mode}
                type="button"
                data-testid={`drive-sync-mode-${mode}`}
                onClick={() => openSync(mode)}
                style={{
                  ...quietButton,
                  background: dialog.mode === mode ? 'var(--folio-accent)' : quietButton.background,
                  color: dialog.mode === mode ? 'var(--folio-accent-contrast, white)' : quietButton.color,
                }}
              >
                {mode === 'leftToRight' ? t('drive.syncLeftToRight') : mode === 'rightToLeft' ? t('drive.syncRightToLeft') : t('drive.syncTwoWay')}
              </button>
            ))}
          </div>
          {!dialog.actions.length ? (
            <p style={copyStyle}>{t('drive.syncEmpty')}</p>
          ) : (
            <div style={{ maxHeight: 240, overflow: 'auto', display: 'flex', flexDirection: 'column', gap: 4 }}>
              {dialog.actions.map((action, idx) => (
                <label
                  key={`${action.direction}-${action.name}`}
                  data-testid={`drive-sync-row-${idx}`}
                  style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 12, padding: '3px 4px', borderBottom: '1px solid var(--folio-border-light)' }}
                >
                  <input
                    type="checkbox"
                    checked={action.selected}
                    onChange={(event) => {
                      const checked = event.target.checked;
                      setDialog({
                        ...dialog,
                        actions: dialog.actions.map((item, i) => (i === idx ? { ...item, selected: checked } : item)),
                      });
                    }}
                  />
                  <span style={{ fontWeight: 600 }}>{action.direction === 'leftToRight' ? 'L → R' : 'R → L'}</span>
                  <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{action.name}</span>
                  <span style={{ fontSize: 11, color: 'var(--folio-ink-muted)' }}>
                    {action.reason === 'missing' ? t('drive.syncMissing') : action.reason === 'newer' ? t('drive.syncNewer') : t('drive.syncDifferent')}
                  </span>
                </label>
              ))}
            </div>
          )}
          <DialogButtons
            confirm={t('drive.syncApply')}
            onCancel={() => setDialog(null)}
            onConfirm={() => {
              const items = dialog.actions;
              setDialog(null);
              void applySync(items);
            }}
          />
        </Modal>
      )}
      {dialog?.kind === 'favorites' && (
        <Modal title={t('drive.favoritesTitle')} testId="drive-favorites">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
            <span style={{ fontSize: 12, color: 'var(--folio-ink-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {panes[activeSide].path || t('drive.emptyTab')}
            </span>
            <button
              type="button"
              data-testid="drive-fav-add"
              disabled={!panes[activeSide].path}
              onClick={addCurrentFavorite}
              style={primaryButton}
            >
              + {t('drive.addFavorite')}
            </button>
          </div>
          {!favorites.length && <p style={copyStyle}>{t('drive.noFavorites')}</p>}
          <div style={{ maxHeight: 220, overflow: 'auto', display: 'flex', flexDirection: 'column', gap: 4 }}>
            {favorites.map((fav, idx) => (
              <div key={fav.path} style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                <button
                  type="button"
                  data-testid={`drive-fav-item-${idx}`}
                  onClick={() => {
                    setDialog(null);
                    void loadDirectory(activeRef.current, fav.path, 'push', true);
                  }}
                  style={{ ...quietButton, flex: 1, textAlign: 'left', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                >
                  <strong>{fav.label}</strong> <span style={{ color: 'var(--folio-ink-muted)', fontSize: 11 }}>{fav.path}</span>
                </button>
                <button
                  type="button"
                  data-testid={`drive-fav-remove-${idx}`}
                  onClick={() => removeFavorite(fav.path)}
                  style={quietButton}
                >
                  {t('drive.remove')}
                </button>
              </div>
            ))}
          </div>
          <DialogButtons confirm={t('drive.close')} onCancel={() => setDialog(null)} onConfirm={() => setDialog(null)} />
        </Modal>
      )}
      {dialog?.kind === 'mask' && (
        <Modal
          title={dialog.mode === 'add' ? t('drive.selectMaskTitle') : t('drive.deselectMaskTitle')}
          testId="drive-mask"
        >
          <label style={{ ...copyStyle, display: 'block' }}>{t('drive.maskHint')}</label>
          <input
            data-testid="drive-mask-input"
            value={dialog.value}
            autoFocus
            onChange={(event) => setDialog({ ...dialog, value: event.target.value })}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                const { mode, value } = dialog;
                setDialog(null);
                update(activeRef.current, (current) => ({
                  ...current,
                  selected: selectByMask(rowNames(current, showHiddenRef.current), current.selected, value, mode),
                }));
              }
            }}
            style={{ ...fieldStyle, width: '100%', marginBottom: 12 }}
          />
          <DialogButtons
            confirm={t('drive.apply')}
            onCancel={() => setDialog(null)}
            onConfirm={() => {
              const { mode, value } = dialog;
              setDialog(null);
              update(activeRef.current, (current) => ({
                ...current,
                selected: selectByMask(rowNames(current, showHiddenRef.current), current.selected, value, mode),
              }));
            }}
          />
        </Modal>
      )}
      {dialog?.kind === 'message' && (
        <Modal title={t('drive.title')} testId="drive-message">
          <p style={copyStyle}>{dialog.text}</p>
          <DialogButtons confirm={t('drive.close')} onCancel={() => setDialog(null)} onConfirm={() => setDialog(null)} />
        </Modal>
      )}
      {viewer && (
        <ListerViewer
          name={viewer.name}
          bytes={viewer.bytes}
          imageUrl={viewer.url}
          initialMode={viewer.mode}
          onStep={(delta) => stepViewer(delta)}
          onClose={() => {
            if (viewer.url) URL.revokeObjectURL(viewer.url);
            setViewer(null);
          }}
        />
      )}
      {textEditor && (
        <TextEditorModal
          name={textEditor.name}
          fullPath={textEditor.fullPath}
          initialBytes={textEditor.bytes}
          onSave={async (bytes) => {
            if (!controller.driveWriteFile) throw new Error(t('drive.failed'));
            await controller.driveWriteFile(textEditor.fullPath, bytes);
            const p = panesRef.current[textEditor.side];
            if (p.path) await loadDirectory(textEditor.side, p.path, 'keep');
          }}
          onOpenInFolio={() => {
            const { side, name } = textEditor;
            setTextEditor(null);
            void activate(side, name);
          }}
          onClose={() => setTextEditor(null)}
        />
      )}
      {dialog?.kind === 'transfer' && (
        <TransferDialog
          kind={dialog.transferKind}
          count={dialog.names.length}
          defaultTarget={dialog.defaultTarget}
          onClose={() => setDialog(null)}
          onConfirm={(opts) => {
            const { transferKind, side, names } = dialog;
            setDialog(null);
            if (opts.queue) {
              setQueueItems((prev) => [
                ...prev,
                {
                  id: `q-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                  kind: transferKind,
                  side,
                  names,
                  targetDir: opts.targetDir,
                  mask: opts.mask,
                  verify: opts.verify,
                  status: 'queued',
                },
              ]);
            } else {
              void executeTransferWithOptions(transferKind, side, names, opts);
            }
          }}
        />
      )}
      {dialog?.kind === 'fileDiff' && (
        <FileDiffDialog
          leftName={dialog.leftName}
          rightName={dialog.rightName}
          leftBytes={dialog.leftBytes}
          rightBytes={dialog.rightBytes}
          defaultBinary={dialog.defaultBinary}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'attributes' && (
        <AttributesDialog
          count={dialog.paths.length}
          initialReadOnly={dialog.initialReadOnly}
          initialModifiedMs={dialog.initialModifiedMs}
          onClose={() => setDialog(null)}
          onApply={(ro, ms) => {
            const { paths, side } = dialog;
            setDialog(null);
            if (!controller.driveSetAttributes) return;
            void controller.driveSetAttributes(paths, ro, ms).then(() => {
              const p = panesRef.current[side];
              if (p.path) void loadDirectory(side, p.path, 'keep');
            }).catch(showError);
          }}
        />
      )}
      {dialog?.kind === 'splitCombine' && (
        <SplitCombineDialog
          mode={dialog.mode}
          sourceNames={dialog.sourceNames}
          defaultDest={dialog.defaultDest}
          onClose={() => setDialog(null)}
          onSplit={(destDir, chunkBytes) => {
            const { sourcePaths, side } = dialog;
            setDialog(null);
            if (!controller.driveSplitFile) return;
            void controller.driveSplitFile(sourcePaths[0], destDir, chunkBytes).then(() => {
              const p = panesRef.current[otherSide(side)];
              if (p.path) void loadDirectory(otherSide(side), p.path, 'keep');
            }).catch(showError);
          }}
          onCombine={(destPath) => {
            const { sourcePaths, side } = dialog;
            setDialog(null);
            if (!controller.driveCombineFiles) return;
            void controller.driveCombineFiles(sourcePaths, destPath).then(() => {
              const p = panesRef.current[otherSide(side)];
              if (p.path) void loadDirectory(otherSide(side), p.path, 'keep');
            }).catch(showError);
          }}
        />
      )}
      {dialog?.kind === 'duplicates' && (
        <DuplicateFinderDialog
          controller={controller}
          rootPath={dialog.rootPath}
          onDeletePaths={async (paths) => {
            await controller.driveDelete(paths, !controller.isDesktop);
            const p = panesRef.current[activeRef.current];
            if (p.path) await loadDirectory(activeRef.current, p.path, 'keep');
          }}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'remoteConnect' && controller.isDesktop && (
        <RemoteConnectDialog
          onClose={() => setDialog(null)}
          onDeleteSecret={async (id) => {
            if (controller.driveRemoteDeleteSecret) await controller.driveRemoteDeleteSecret(id);
          }}
          onConnect={async (config, password, savePw) => {
            if (!controller.driveRemoteConnect) throw new Error(t('drive.desktopOnly'));
            if (savePw && password && controller.driveRemoteSaveSecret) {
              await controller.driveRemoteSaveSecret(config.id, password);
            }
            const res = await controller.driveRemoteConnect(config, password || undefined);
            await loadRemoteDirectory(dialog.side, res.sessionId, res.currentPath, `${config.protocol}://${config.host}`);
          }}
        />
      )}
      {dialog?.kind === 'network' && controller.isDesktop && (
        <NetworkDialog
          controller={controller}
          onOpenUnc={(uncPath) => void prepareGrant(dialog.side, uncPath)}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'settings' && (
        <SettingsDialog
          settings={driveSettings}
          onSave={(next) => {
            const clean = sanitizeDriveSettings(next);
            setDriveSettings(clean);
            if (!initial) saveDriveSettings(clean);
          }}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'properties' && (
        <PropertiesDialog
          entry={dialog.entry}
          fullPath={dialog.fullPath}
          onClose={() => setDialog(null)}
          onChecksum={!dialog.entry.directory ? () => {
            setDialog(null);
            void showChecksum();
          } : undefined}
        />
      )}
      {dialog?.kind === 'cmdConfirm' && (
        <Modal title={t('drive.commandConfirmTitle')} testId="drive-cmd-confirm">
          <p style={copyStyle}>{t('drive.commandConfirmBody')}</p>
          <div style={{ fontSize: 12, fontFamily: 'monospace', background: 'var(--folio-bg)', border: '1px solid var(--folio-border)', borderRadius: 4, padding: 8, marginBottom: 12, wordBreak: 'break-all' }}>
            <div><strong>{t('drive.path')}:</strong> {dialog.cwd}</div>
            <div><strong>{t('drive.commandLine')}:</strong> {dialog.command}</div>
          </div>
          <DialogButtons
            confirm={t('drive.run')}
            onCancel={() => setDialog(null)}
            onConfirm={() => {
              const { cwd, command } = dialog;
              setDialog(null);
              setCmdInput('');
              void runShellCommand(cwd, command);
            }}
          />
        </Modal>
      )}
      {dialog?.kind === 'recycleBin' && controller.driveRecycleList && controller.driveRecycleRestore && controller.driveRecycleEmpty && (
        <RecycleBinDialog
          onList={() => controller.driveRecycleList!()}
          onRestore={async (ids) => {
            const count = await controller.driveRecycleRestore!(ids);
            await refreshLocalPanes();
            return count;
          }}
          onEmpty={() => controller.driveRecycleEmpty!()}
          onOpenExplorer={controller.driveRecycleOpen ? () => controller.driveRecycleOpen!() : undefined}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'shortcut' && (
        <Modal title={t('drive.createShortcutTitle')} testId="drive-shortcut-dialog">
          <div style={{ fontSize: 12, color: 'var(--folio-ink-muted)', marginBottom: 8, wordBreak: 'break-all' }}>
            <div><strong>{t('drive.shortcutTarget')}:</strong> {dialog.targetPath}</div>
            <div><strong>{t('drive.shortcutDest')}:</strong> {dialog.destDir}</div>
          </div>
          <input
            type="text"
            autoFocus
            data-testid="drive-shortcut-name"
            value={dialog.value}
            onChange={(e) => setDialog({ ...dialog, value: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && controller.driveCreateShortcut) {
                const { targetPath, destDir, value } = dialog;
                setDialog(null);
                void controller.driveCreateShortcut(targetPath, destDir, value)
                  .then(() => refreshLocalPanes())
                  .catch(showError);
              }
            }}
            style={{ width: '100%', padding: '6px 8px', marginBottom: 12 }}
          />
          <DialogButtons
            confirm={t('drive.create')}
            onCancel={() => setDialog(null)}
            onConfirm={() => {
              if (!controller.driveCreateShortcut) return;
              const { targetPath, destDir, value } = dialog;
              setDialog(null);
              void controller.driveCreateShortcut(targetPath, destDir, value)
                .then(() => refreshLocalPanes())
                .catch(showError);
            }}
          />
        </Modal>
      )}
      {dialog?.kind === 'checksumFile' && (
        <ChecksumFileDialog
          mode={dialog.mode}
          basePath={dialog.basePath}
          fileNames={dialog.fileNames}
          initialFormat={dialog.format}
          verifyFileName={dialog.verifyFileName}
          readFile={(p, max) => controller.driveRead(p, max)}
          writeFile={controller.driveWriteFile ? (p, bytes) => controller.driveWriteFile!(p, bytes) : undefined}
          onSaved={() => void refreshLocalPanes()}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'exportList' && (
        <FileListExportDialog
          basePath={dialog.basePath}
          entries={dialog.entries}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'cmdOutput' && (
        <Modal title={`${t('drive.commandOutputTitle')} (${dialog.output.exitCode ?? '—'})`} testId="drive-cmd-output">
          <div style={{ fontSize: 11, fontFamily: 'monospace', color: 'var(--folio-ink-muted)', marginBottom: 6 }}>
            {dialog.cwd}&gt; {dialog.command}
          </div>
          <pre style={{ maxHeight: 260, overflow: 'auto', fontSize: 11, fontFamily: 'monospace', background: 'var(--folio-bg)', border: '1px solid var(--folio-border)', borderRadius: 4, padding: 8, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
            {dialog.output.stdout || dialog.output.stderr || t('drive.commandNoOutput')}
            {dialog.output.stdout && dialog.output.stderr ? `\n--- stderr ---\n${dialog.output.stderr}` : ''}
            {dialog.output.truncated ? '\n[output truncated]' : ''}
          </pre>
          <DialogButtons confirm={t('drive.close')} onCancel={() => setDialog(null)} onConfirm={() => setDialog(null)} />
        </Modal>
      )}
      {contextMenu && (
        <div
          role="menu"
          data-testid="drive-context-menu"
          style={{
            position: 'fixed',
            top: Math.min(contextMenu.y, (typeof window !== 'undefined' ? window.innerHeight : 600) - 240),
            left: Math.min(contextMenu.x, (typeof window !== 'undefined' ? window.innerWidth : 800) - 200),
            minWidth: 190,
            background: 'var(--folio-panel)',
            border: '1px solid var(--folio-border)',
            borderRadius: 6,
            boxShadow: '0 6px 20px rgba(0,0,0,0.18)',
            padding: 4,
            zIndex: 90,
            display: 'flex',
            flexDirection: 'column',
            gap: 2,
          }}
        >
          {[
            { id: 'open', label: t('drive.open'), run: () => void activate(contextMenu.side, contextMenu.name) },
            { id: 'openInFolio', label: t('drive.openInFolio'), run: () => void activate(contextMenu.side, contextMenu.name) },
            ...(controller.driveOpenExternal ? [{ id: 'openExternal', label: `Shift+Enter · ${t('drive.openExternal')}`, run: () => void openExternal(contextMenu.side, contextMenu.name) }] : []),
            ...(controller.driveOpenWith ? [{ id: 'openWith', label: t('drive.openWith'), run: () => void openWithExternal(contextMenu.side, contextMenu.name) }] : []),
            ...(controller.driveClipboardCopy ? [
              { id: 'clipCopy', label: `Ctrl+C · ${t('drive.clipboardCopy')}`, run: () => void clipboardCopyOrCut(contextMenu.side, false, contextMenu.name) },
              { id: 'clipCut', label: `Ctrl+X · ${t('drive.clipboardCut')}`, run: () => void clipboardCopyOrCut(contextMenu.side, true, contextMenu.name) },
            ] : []),
            ...(controller.driveClipboardPaste ? [{ id: 'clipPaste', label: `Ctrl+V · ${t('drive.clipboardPaste')}`, run: () => void clipboardPaste(contextMenu.side) }] : []),
            ...(controller.driveCreateShortcut ? [{ id: 'shortcut', label: `Ctrl+Shift+L · ${t('drive.createShortcut')}`, run: () => openCreateShortcut(contextMenu.side, contextMenu.name) }] : []),
            ...(controller.driveStartDragOut ? [{ id: 'dragOut', label: t('drive.dragToExplorer'), run: () => void startDragOut(contextMenu.side, contextMenu.name) }] : []),
            ...(controller.driveShellContextMenu ? [{ id: 'shellMenu', label: `Shift+F10 · ${t('drive.explorerMenu')}`, run: () => void openShellContextMenu(contextMenu.side, contextMenu.name) }] : []),
            { id: 'view', label: `F3 · ${t('drive.view')}`, run: () => void preview(contextMenu.side) },
            { id: 'copy', label: `F5 · ${t('drive.copy')}`, run: () => void transfer('copy', contextMenu.side) },
            { id: 'move', label: `F6 · ${t('drive.move')}`, run: () => void transfer('move', contextMenu.side) },
            {
              id: 'rename',
              label: `Shift+F6 · ${t('drive.rename')}`,
              run: () => {
                const p = panesRef.current[contextMenu.side];
                if (p.path && !p.zipPath) setDialog({ kind: 'name', mode: 'rename', value: contextMenu.name });
              },
            },
            {
              id: 'delete',
              label: `F8 · ${t('drive.delete')}`,
              run: () => setDialog({ kind: 'delete', permanent: !controller.isDesktop }),
            },
            { id: 'pack', label: `Alt+F5 · ${t('drive.saveArchive')}`, run: () => openPack() },
            { id: 'unpack', label: `Alt+F9 · ${t('drive.extract')}`, run: () => openUnpackDialog() },
            { id: 'testArchive', label: t('drive.testArchive'), run: () => void testSelectedArchive() },
            { id: 'archiveInfo', label: t('drive.archiveProperties'), run: () => void showArchiveInfo() },
            { id: 'diff', label: t('drive.compareContents'), run: () => void compareFileContents() },
            { id: 'attributes', label: t('drive.changeAttributesTitle'), run: () => openAttributes(contextMenu.side) },
            { id: 'split', label: t('drive.splitFile'), run: () => openSplitCombine('split', contextMenu.side) },
            { id: 'combine', label: t('drive.combineFiles'), run: () => openSplitCombine('combine', contextMenu.side) },
            { id: 'properties', label: `Alt+Enter · ${t('drive.propertiesTitle')}`, run: () => openProperties(contextMenu.side, contextMenu.name) },
            { id: 'copyNames', label: t('drive.copyNames'), run: () => void copyNamesToClipboard(contextMenu.side, 'names') },
            { id: 'copyPaths', label: t('drive.copyFullPaths'), run: () => void copyNamesToClipboard(contextMenu.side, 'paths') },
            { id: 'copyDetails', label: t('drive.copyWithDetails'), run: () => void copyNamesToClipboard(contextMenu.side, 'details') },
            { id: 'checksum', label: t('drive.propertiesChecksum'), run: () => void showChecksum() },
            { id: 'createChecksumFile', label: t('drive.checksumCreateTitle'), run: () => openCreateChecksumFile(contextMenu.side) },
            { id: 'verifyChecksumFile', label: t('drive.checksumVerifyTitle'), run: () => openVerifyChecksumFile(contextMenu.side, contextMenu.name) },
            ...(controller.driveWriteFile ? [
              { id: 'b64enc', label: t('drive.encodeBase64'), run: () => void encodeOrDecodeFile(contextMenu.side, 'b64enc', contextMenu.name) },
              { id: 'b64dec', label: t('drive.decodeBase64'), run: () => void encodeOrDecodeFile(contextMenu.side, 'b64dec', contextMenu.name) },
              { id: 'uueenc', label: t('drive.encodeUue'), run: () => void encodeOrDecodeFile(contextMenu.side, 'uueenc', contextMenu.name) },
              { id: 'uuedec', label: t('drive.decodeUue'), run: () => void encodeOrDecodeFile(contextMenu.side, 'uuedec', contextMenu.name) },
            ] : []),
          ].map((item) => (
            <button
              key={item.id}
              type="button"
              role="menuitem"
              data-testid={`drive-ctx-${item.id}`}
              onClick={() => {
                setContextMenu(null);
                item.run();
              }}
              style={{ ...quietButton, border: 'none', textAlign: 'left', width: '100%', padding: '5px 8px' }}
            >
              {item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
};

function PaneView({
  side,
  pane,
  tabs,
  activeTab,
  onAddTab,
  onCloseTab,
  onSwitchTab,
  onToggleLockTab,
  onBack,
  onForward,
  onRoot,
  onUp,
  historyOpen,
  onToggleHistory,
  onJumpHistory,
  driveSelectRef,
  controller,
  columns,
  columnSetId,
  allColumnSets,
  onChangeColumnSet,
  onResizeColumn,
  fontSize,
  active,
  volumes,
  desktop,
  showHidden,
  onFilter,
  filterInputRef,
  onFocus,
  onVolume,
  onChoose,
  onPath,
  onSort,
  onRow,
  onOpen,
  onHeightChange,
  dropTarget,
  onDragStartRow,
  onDragEndRow,
  onPaneDragOver,
  onPaneDragLeave,
  onPaneDrop,
  onRowContextMenu,
}: {
  side: Side;
  pane: Pane;
  tabs: Pane[];
  activeTab: number;
  onAddTab: () => void;
  onCloseTab: (index: number) => void;
  onSwitchTab: (index: number) => void;
  onToggleLockTab: (index: number) => void;
  onBack: () => void;
  onForward: () => void;
  onRoot: () => void;
  onUp: () => void;
  historyOpen: boolean;
  onToggleHistory: () => void;
  onJumpHistory: (index: number) => void;
  driveSelectRef: (el: HTMLSelectElement | null) => void;
  controller: PlatformAdapter;
  columns: DriveColumnConfig[];
  columnSetId: string;
  allColumnSets: CustomColumnSet[];
  onChangeColumnSet: (id: string) => void;
  onResizeColumn: (id: DriveColumnId, width: number) => void;
  fontSize: number;
  active: boolean;
  volumes: DriveVolume[] | null;
  desktop: boolean;
  showHidden: boolean;
  onFilter: (value: string) => void;
  filterInputRef: (el: HTMLInputElement | null) => void;
  onFocus: () => void;
  onVolume: (path: string) => void;
  onChoose: () => void;
  onPath: (path: string) => void;
  onSort: (key: SortKey) => void;
  onRow: (index: number, mode: 'replace' | 'toggle' | 'range') => void;
  onOpen: (name: string) => void;
  onHeightChange: (height: number) => void;
  dropTarget: boolean;
  onDragStartRow: (name: string) => void;
  onDragEndRow: () => void;
  onPaneDragOver: (event: React.DragEvent) => void;
  onPaneDragLeave: () => void;
  onPaneDrop: (event: React.DragEvent) => void;
  onRowContextMenu: (index: number, name: string, x: number, y: number) => void;
}) {
  const entries = useMemo(
    () => visibleEntries(pane, showHidden),
    [pane, showHidden],
  );
  const names = useMemo(() => {
    const list = entries.map((entry) => entry.name);
    const showParent = Boolean(pane.zipPath || parentPath(pane.path));
    return showParent ? ['..', ...list] : list;
  }, [entries, pane.zipPath, pane.path]);
  const byName = useMemo(() => new Map(entries.map((entry) => [entry.name, entry])), [entries]);
  const selectedSet = useMemo(() => new Set(pane.selected), [pane.selected]);
  const [scroll, setScroll] = useState(0);
  const [height, setHeight] = useState(280);
  const scroller = useRef<HTMLDivElement>(null);
  const [draftPath, setDraftPath] = useState(pane.zipPath ? `${pane.zipPath}${pane.zipPrefix ? `/${pane.zipPrefix}` : ''}` : pane.path);
  useEffect(() => {
    setDraftPath(pane.zipPath ? `${pane.zipPath}${pane.zipPrefix ? `/${pane.zipPrefix}` : ''}` : pane.path);
  }, [pane.path, pane.zipPath, pane.zipPrefix]);
  const rowHeight = rowHeightOf(fontSize);
  const latestHeightChange = useLatest(onHeightChange);
  useEffect(() => {
    const node = scroller.current;
    if (!node || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(() => {
      const nextH = node.clientHeight || 280;
      setHeight(nextH);
      latestHeightChange.current(nextH);
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [latestHeightChange]);
  useEffect(() => {
    const node = scroller.current;
    if (!node) return;
    const top = pane.cursor * rowHeight;
    const bottom = top + rowHeight;
    const viewHeight = node.clientHeight || height;
    if (top < node.scrollTop) {
      node.scrollTop = top;
      setScroll(top);
    } else if (bottom > node.scrollTop + viewHeight) {
      const next = Math.max(0, bottom - viewHeight);
      node.scrollTop = next;
      setScroll(next);
    }
  }, [pane.cursor, height, rowHeight]);
  const start = Math.max(0, Math.floor(scroll / rowHeight) - 4);
  const end = Math.min(names.length, start + Math.ceil(height / rowHeight) + 8);
  const selectedBytes = useMemo(
    () => pane.selected.reduce((sum, name) => sum + (byName.get(name)?.size || 0), 0),
    [pane.selected, byName],
  );
  const totalBytes = useMemo(
    () => entries.reduce((sum, entry) => sum + (entry.size || 0), 0),
    [entries],
  );
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const activeColSet = allColumnSets.find((s) => s.id === columnSetId) ?? allColumnSets[0];
  const isCustomColMode = activeColSet && activeColSet.id !== 'standard';
  const [metaMap, setMetaMap] = useState<Record<string, FileMetadata>>({});
  useEffect(() => {
    if (!isCustomColMode || !pane.path || pane.zipPath || pane.remoteSessionId) return undefined;
    if (!needsLazyMetadata(activeColSet.fields)) return undefined;
    let alive = true;
    const files = entries.filter((e) => !e.directory).slice(0, 60);
    void (async () => {
      for (const file of files) {
        if (!alive) break;
        const key = `${pane.path}::${file.name}::${file.modifiedMs ?? 0}`;
        try {
          const bytes = await controller.driveRead(joinPath(pane.path, file.name), 64 * 1024);
          if (!alive) break;
          const meta = extractFileMetadata(bytes, file.name);
          if (Object.keys(meta).length > 0) {
            setMetaMap((prev) => ({ ...prev, [key]: meta }));
          }
        } catch {
          // ignore unreadable metadata
        }
      }
    })();
    return () => {
      alive = false;
    };
  }, [isCustomColMode, activeColSet, pane.path, pane.zipPath, pane.remoteSessionId, entries, controller]);
  useEffect(() => {
    if (pane.viewMode !== 'thumbnails' || !pane.path || pane.zipPath) return undefined;
    let alive = true;
    const urls: string[] = [];
    const imageEntries = entries.filter((e) => !e.directory && isImageName(e.name)).slice(0, 30);
    void (async () => {
      for (const img of imageEntries) {
        if (!alive) break;
        try {
          const bytes = await controller.driveRead(joinPath(pane.path, img.name), 512 * 1024);
          if (!alive) break;
          const copy = new Uint8Array(bytes.byteLength);
          copy.set(bytes);
          const url = URL.createObjectURL(new Blob([copy]));
          urls.push(url);
          setThumbs((prev) => ({ ...prev, [`${pane.path}::${img.name}`]: url }));
        } catch {
          // ignore unreadable thumbnails
        }
      }
    })();
    return () => {
      alive = false;
      for (const u of urls) URL.revokeObjectURL(u);
    };
  }, [pane.viewMode, pane.path, pane.zipPath, entries, controller]);
  const volume = volumes?.find((item) => pane.path.toLowerCase().startsWith(item.path.toLowerCase()));
  return (
    <section
      data-testid={`drive-pane-${side}`}
      data-drop-target={dropTarget ? 'true' : undefined}
      onMouseDown={onFocus}
      onDragOver={onPaneDragOver}
      onDragLeave={onPaneDragLeave}
      onDrop={onPaneDrop}
      style={{
        display: 'flex',
        flexDirection: 'column',
        minWidth: 0,
        minHeight: 0,
        borderRight: side === 'left' ? '1px solid var(--folio-border)' : undefined,
        outline: dropTarget ? '2px dashed var(--folio-accent)' : active ? '1px solid var(--folio-accent)' : undefined,
        background: dropTarget ? 'color-mix(in srgb, var(--folio-accent) 8%, transparent)' : undefined,
      }}
    >
      <div
        data-testid={`drive-tabs-${side}`}
        style={{ display: 'flex', gap: 2, padding: '4px 6px 0', borderBottom: '1px solid var(--folio-border-light)', overflowX: 'auto', alignItems: 'center' }}
      >
        {tabs.map((tab, idx) => {
          const isActiveTab = idx === activeTab;
          const label = baseName(tab.path) || tab.path || t('drive.emptyTab');
          return (
            <div
              key={idx}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 4,
                padding: '2px 6px',
                borderRadius: '4px 4px 0 0',
                border: '1px solid var(--folio-border)',
                borderBottom: isActiveTab ? '1px solid var(--folio-bg)' : '1px solid var(--folio-border)',
                background: isActiveTab ? 'var(--folio-bg)' : 'var(--folio-ribbon-bg)',
                fontSize: 11,
                fontWeight: isActiveTab ? 600 : 400,
              }}
            >
              <button
                type="button"
                data-testid={`drive-tab-lock-${side}-${idx}`}
                title={tab.locked ? t('drive.unlockTab') : t('drive.lockTab')}
                onClick={() => onToggleLockTab(idx)}
                style={{ background: 'transparent', border: 'none', padding: 0, color: tab.locked ? 'var(--folio-accent)' : 'var(--folio-ink-muted)', cursor: 'pointer', fontSize: 10 }}
              >
                {tab.locked ? '🔒' : '🔓'}
              </button>
              <button
                type="button"
                data-testid={`drive-tab-${side}-${idx}`}
                onClick={() => onSwitchTab(idx)}
                style={{ background: 'transparent', border: 'none', padding: 0, color: 'inherit', font: 'inherit', cursor: 'pointer', maxWidth: 120, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
              >
                {label}
              </button>
              {tabs.length > 1 && !tab.locked && (
                <button
                  type="button"
                  data-testid={`drive-tab-close-${side}-${idx}`}
                  title={t('drive.closeTab')}
                  onClick={() => onCloseTab(idx)}
                  style={{ background: 'transparent', border: 'none', padding: 0, color: 'var(--folio-ink-muted)', cursor: 'pointer', fontSize: 11 }}
                >
                  ×
                </button>
              )}
            </div>
          );
        })}
        <button
          type="button"
          data-testid={`drive-tab-add-${side}`}
          title={t('drive.newTab')}
          onClick={onAddTab}
          style={{ ...quietButton, padding: '1px 6px', fontSize: 11 }}
        >
          +
        </button>
      </div>
      <div style={{ display: 'flex', gap: 4, padding: 6, flexWrap: 'wrap', alignItems: 'center', position: 'relative' }}>
        <button
          type="button"
          data-testid={`drive-back-${side}`}
          title={`${t('drive.back')} (Alt+←)`}
          disabled={pane.historyIndex <= 0}
          onClick={onBack}
          onContextMenu={(e) => { e.preventDefault(); onToggleHistory(); }}
          style={{ ...quietButton, opacity: pane.historyIndex <= 0 ? 0.45 : 1, padding: '3px 7px' }}
        >
          ←
        </button>
        <button
          type="button"
          data-testid={`drive-forward-${side}`}
          title={`${t('drive.forward')} (Alt+→)`}
          disabled={pane.historyIndex < 0 || pane.historyIndex >= pane.history.length - 1}
          onClick={onForward}
          onContextMenu={(e) => { e.preventDefault(); onToggleHistory(); }}
          style={{ ...quietButton, opacity: pane.historyIndex < 0 || pane.historyIndex >= pane.history.length - 1 ? 0.45 : 1, padding: '3px 7px' }}
        >
          →
        </button>
        <button
          type="button"
          data-testid={`drive-history-${side}`}
          title={`${t('drive.history')} (Alt+↓)`}
          disabled={pane.history.length === 0}
          onClick={onToggleHistory}
          style={{ ...quietButton, opacity: pane.history.length === 0 ? 0.45 : 1, padding: '3px 6px' }}
        >
          ▾
        </button>
        <button
          type="button"
          data-testid={`drive-root-${side}`}
          title={`${t('drive.root')} (Ctrl+\\)`}
          disabled={!pane.path}
          onClick={onRoot}
          style={{ ...quietButton, opacity: !pane.path ? 0.45 : 1, padding: '3px 7px', fontFamily: 'monospace' }}
        >
          \
        </button>
        <button
          type="button"
          data-testid={`drive-up-${side}`}
          title={`${t('drive.parent')} (Ctrl+PgUp)`}
          disabled={!pane.zipPath && !parentPath(pane.path)}
          onClick={onUp}
          style={{ ...quietButton, opacity: !pane.zipPath && !parentPath(pane.path) ? 0.45 : 1, padding: '3px 7px', fontFamily: 'monospace' }}
        >
          ..
        </button>
        {desktop && volumes && volumes.length > 0 && (
          <select
            ref={driveSelectRef}
            data-testid={`drive-volume-select-${side}`}
            aria-label={t('drive.driveSelect')}
            value={volume?.path || ''}
            onChange={(event) => {
              if (event.target.value) onVolume(event.target.value);
            }}
            style={{ ...fieldStyle, maxWidth: 210, fontSize: 11, padding: '3px 6px' }}
          >
            <option value="">{t('drive.driveSelect')}</option>
            {volumes.map((item) => (
              <option key={item.path} value={item.path}>
                {formatVolumeOption(item.path, item.label, item.freeBytes, item.freeBytes != null ? t('drive.free', { bytes: formatBytes(item.freeBytes) }) : '')}
              </option>
            ))}
          </select>
        )}
        <button type="button" onClick={onChoose} style={quietButton}>{t('drive.chooseFolder')}</button>
        {historyOpen && (
          <div
            data-testid={`drive-history-menu-${side}`}
            style={{
              position: 'absolute',
              top: '100%',
              left: 6,
              zIndex: 60,
              minWidth: 240,
              maxWidth: 380,
              maxHeight: 220,
              overflow: 'auto',
              background: 'var(--folio-panel, var(--folio-bg))',
              border: '1px solid var(--folio-border)',
              borderRadius: 6,
              boxShadow: '0 6px 18px rgba(0,0,0,0.18)',
              padding: 4,
              display: 'flex',
              flexDirection: 'column',
              gap: 2,
            }}
          >
            {pane.history.length === 0 ? (
              <div style={{ padding: '4px 8px', fontSize: 11, color: 'var(--folio-ink-muted)' }}>{t('drive.historyEmpty')}</div>
            ) : (
              pane.history.map((histPath, idx) => (
                <button
                  key={`${idx}-${histPath}`}
                  type="button"
                  data-testid={`drive-history-item-${side}-${idx}`}
                  onClick={() => onJumpHistory(idx)}
                  style={{
                    ...quietButton,
                    border: 'none',
                    textAlign: 'left',
                    fontWeight: idx === pane.historyIndex ? 700 : 400,
                    background: idx === pane.historyIndex ? 'color-mix(in srgb, var(--folio-accent) 16%, transparent)' : 'transparent',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {histPath}
                </button>
              ))
            )}
          </div>
        )}
      </div>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          onPath(draftPath);
        }}
        style={{ padding: '0 6px 6px' }}
      >
        <input aria-label={t('drive.path')} value={draftPath} onChange={(event) => setDraftPath(event.target.value)} style={{ ...fieldStyle, width: '100%' }} />
      </form>
      <div style={{ display: 'flex', gap: 4, padding: '0 6px 6px' }}>
        <input
          ref={filterInputRef}
          data-testid={`drive-filter-${side}`}
          aria-label={t('drive.filterPlaceholder')}
          placeholder={t('drive.filterPlaceholder')}
          value={pane.filter}
          onChange={(event) => onFilter(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.preventDefault();
              onFilter('');
              event.currentTarget.blur();
            }
          }}
          style={{ ...fieldStyle, flex: 1, fontSize: 11, padding: '2px 6px' }}
        />
        <select
          data-testid={`drive-colset-${side}`}
          aria-label={t('drive.columnSet')}
          value={columnSetId}
          onChange={(e) => onChangeColumnSet(e.target.value)}
          style={{ ...fieldStyle, fontSize: 11, padding: '2px 4px', maxWidth: 115 }}
        >
          {allColumnSets.map((s) => (
            <option key={s.id} value={s.id}>{s.name}</option>
          ))}
        </select>
        {pane.filter && (
          <button
            type="button"
            data-testid={`drive-filter-clear-${side}`}
            title={t('drive.clearFilter')}
            onClick={() => onFilter('')}
            style={{ ...quietButton, padding: '2px 6px', fontSize: 11 }}
          >
            ×
          </button>
        )}
      </div>
      {pane.viewMode === 'full' && (() => {
        if (isCustomColMode) {
          const gridCols = activeColSet.fields.map((f) => (f === 'name' ? '1.5fr' : '0.8fr')).join(' ');
          return (
            <div data-testid={`drive-colheader-${side}`} style={{ display: 'grid', gridTemplateColumns: gridCols, gap: 4, padding: '0 8px 4px', fontSize: Math.max(10, fontSize - 1), color: 'var(--folio-ink-muted)' }}>
              {activeColSet.fields.map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => {
                    if (f === 'name' || f === 'ext' || f === 'size' || f === 'date') onSort(f);
                  }}
                  style={headerButton}
                >
                  {f === 'name' || f === 'ext' || f === 'size' || f === 'date' ? t(`drive.${f}`) : f}
                </button>
              ))}
            </div>
          );
        }
        const visCols = columns.filter((c) => c.visible);
        const gridCols = visCols.map((c) => `${c.width}fr`).join(' ');
        return (
          <div data-testid={`drive-colheader-${side}`} style={{ display: 'grid', gridTemplateColumns: gridCols, gap: 4, padding: '0 8px 4px', fontSize: Math.max(10, fontSize - 1), color: 'var(--folio-ink-muted)' }}>
            {visCols.map((c, colIdx) => (
              <div key={c.id} style={{ display: 'flex', alignItems: 'center', minWidth: 0, position: 'relative' }}>
                <button type="button" onClick={() => onSort(c.id)} style={{ ...headerButton, flex: 1 }}>
                  {t(`drive.${c.id}`)}
                </button>
                {colIdx < visCols.length - 1 && (
                  <span
                    role="separator"
                    aria-orientation="vertical"
                    data-testid={`drive-col-resize-${side}-${c.id}`}
                    onMouseDown={(downEvent) => {
                      downEvent.preventDefault();
                      const startX = downEvent.clientX;
                      const startWidth = c.width;
                      const onMove = (moveEvent: MouseEvent) => {
                        const deltaFr = (moveEvent.clientX - startX) / 120;
                        onResizeColumn(c.id, startWidth + deltaFr);
                      };
                      const onUp = () => {
                        window.removeEventListener('mousemove', onMove);
                        window.removeEventListener('mouseup', onUp);
                      };
                      window.addEventListener('mousemove', onMove);
                      window.addEventListener('mouseup', onUp);
                    }}
                    style={{
                      width: 6,
                      alignSelf: 'stretch',
                      cursor: 'col-resize',
                      borderRight: '1px solid var(--folio-border)',
                      flexShrink: 0,
                    }}
                  />
                )}
              </div>
            ))}
          </div>
        );
      })()}
      <div ref={scroller} data-testid={`drive-scroller-${side}`} data-view-mode={pane.viewMode} onScroll={(event) => setScroll(event.currentTarget.scrollTop)} style={{ flex: 1, overflow: 'auto', minHeight: 0 }}>
        {pane.viewMode === 'brief' ? (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: 2, padding: 4 }}>
            {names.map((name, index) => {
              const entry = byName.get(name);
              const isMarked = selectedSet.has(name);
              const isCursor = pane.cursor === index;
              const rowBg = isMarked && isCursor
                ? 'var(--folio-accent)'
                : isMarked
                  ? 'color-mix(in srgb, var(--folio-accent) 22%, transparent)'
                  : isCursor && active
                    ? 'var(--folio-hover, rgba(128, 128, 128, 0.16))'
                    : 'transparent';
              const rowColor = isMarked && isCursor
                ? 'var(--folio-accent-contrast, white)'
                : isMarked
                  ? 'var(--folio-accent)'
                  : 'var(--folio-ink)';
              return (
                <button
                  key={name}
                  type="button"
                  data-testid={`drive-row-${side}-${name}`}
                  data-cursor={isCursor ? 'true' : undefined}
                  data-marked={isMarked ? 'true' : undefined}
                  onClick={(event) => onRow(index, event.shiftKey ? 'range' : event.ctrlKey || event.metaKey ? 'toggle' : 'replace')}
                  onDoubleClick={() => onOpen(name)}
                  onContextMenu={(event) => {
                    if (name === '..') return;
                    event.preventDefault();
                    onRowContextMenu(index, name, event.clientX, event.clientY);
                  }}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 6,
                    height: 26,
                    padding: '0 6px',
                    border: 'none',
                    borderRadius: 3,
                    outline: isCursor && active ? '1px solid var(--folio-accent)' : 'none',
                    background: rowBg,
                    color: rowColor,
                    fontWeight: isMarked ? 600 : 400,
                    fontSize,
                    cursor: 'pointer',
                    textAlign: 'left',
                    overflow: 'hidden',
                  }}
                >
                  <FileTypeIcon name={name} directory={Boolean(entry?.directory)} size={14} />
                  <span style={{ display: 'flex', alignItems: 'center', gap: 6, overflow: 'hidden' }}><FileTypeIcon name={name} directory={Boolean(entry?.directory)} size={14} /><span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{name === '..' ? t('drive.parent') : name}</span></span>
                </button>
              );
            })}
          </div>
        ) : pane.viewMode === 'thumbnails' ? (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(108px, 1fr))', gap: 8, padding: 8 }}>
            {names.map((name, index) => {
              const entry = byName.get(name);
              const isMarked = selectedSet.has(name);
              const isCursor = pane.cursor === index;
              const thumbUrl = thumbs[`${pane.path}::${name}`];
              return (
                <button
                  key={name}
                  type="button"
                  data-testid={`drive-row-${side}-${name}`}
                  data-cursor={isCursor ? 'true' : undefined}
                  data-marked={isMarked ? 'true' : undefined}
                  onClick={(event) => onRow(index, event.shiftKey ? 'range' : event.ctrlKey || event.metaKey ? 'toggle' : 'replace')}
                  onDoubleClick={() => onOpen(name)}
                  onContextMenu={(event) => {
                    if (name === '..') return;
                    event.preventDefault();
                    onRowContextMenu(index, name, event.clientX, event.clientY);
                  }}
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 6,
                    padding: 8,
                    height: 100,
                    borderRadius: 6,
                    border: isCursor && active ? '1px solid var(--folio-accent)' : '1px solid var(--folio-border-light)',
                    background: isMarked ? 'color-mix(in srgb, var(--folio-accent) 22%, transparent)' : 'var(--folio-panel, var(--folio-bg))',
                    color: 'var(--folio-ink)',
                    fontSize: 11,
                    cursor: 'pointer',
                    overflow: 'hidden',
                  }}
                >
                  {thumbUrl ? (
                    <img src={thumbUrl} alt={name} style={{ width: 64, height: 52, objectFit: 'cover', borderRadius: 4 }} />
                  ) : (
                    <FileTypeIcon name={name} directory={Boolean(entry?.directory)} size={28} />
                  )}
                  <span style={{ maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {name === '..' ? t('drive.parent') : name}
                  </span>
                </button>
              );
            })}
          </div>
        ) : (
        <div style={{ height: names.length * rowHeight, position: 'relative' }}>
          {names.slice(start, end).map((name, offset) => {
            const index = start + offset;
            const entry = byName.get(name);
            const isMarked = selectedSet.has(name);
            const isCursor = pane.cursor === index;
            const rowBg = isMarked && isCursor
              ? 'var(--folio-accent)'
              : isMarked
                ? 'color-mix(in srgb, var(--folio-accent) 22%, transparent)'
                : isCursor && active
                  ? 'var(--folio-hover, rgba(128, 128, 128, 0.16))'
                  : 'transparent';
            const rowColor = isMarked && isCursor
              ? 'var(--folio-accent-contrast, white)'
              : isMarked
                ? 'var(--folio-accent)'
                : 'var(--folio-ink)';
            const rowOutline = isCursor
              ? isMarked
                ? '2px solid var(--folio-ink)'
                : active
                  ? '1px solid var(--folio-accent)'
                  : '1px dashed var(--folio-border)'
              : 'none';
            return (
              <button
                key={`${name}-${index}`}
                type="button"
                data-testid={`drive-row-${side}-${name}`}
                data-cursor={isCursor ? 'true' : undefined}
                data-marked={isMarked ? 'true' : undefined}
                draggable={name !== '..'}
                onDragStart={(event) => {
                  if (name === '..') return;
                  if (event.dataTransfer) {
                    event.dataTransfer.setData('application/x-folio-drive', JSON.stringify({ side, name }));
                    event.dataTransfer.effectAllowed = 'copyMove';
                  }
                  onDragStartRow(name);
                }}
                onDragEnd={onDragEndRow}
                onContextMenu={(event) => {
                  if (name === '..') return;
                  event.preventDefault();
                  onRowContextMenu(index, name, event.clientX, event.clientY);
                }}
                onClick={(event) => onRow(index, event.shiftKey ? 'range' : event.ctrlKey || event.metaKey ? 'toggle' : 'replace')}
                onDoubleClick={() => onOpen(name)}
                style={{
                  position: 'absolute',
                  top: index * rowHeight,
                  left: 0,
                  right: 0,
                  height: rowHeight,
                  display: 'grid',
                  gridTemplateColumns: isCustomColMode
                    ? activeColSet.fields.map((f) => (f === 'name' ? '1.5fr' : '0.8fr')).join(' ')
                    : columns.filter((c) => c.visible).map((c) => `${c.width}fr`).join(' '),
                  gap: 4,
                  alignItems: 'center',
                  padding: '0 8px',
                  border: 'none',
                  outline: rowOutline,
                  outlineOffset: isMarked && isCursor ? -2 : -1,
                  background: rowBg,
                  color: rowColor,
                  fontWeight: isMarked ? 600 : 400,
                  textAlign: 'left',
                  fontSize,
                  cursor: 'pointer',
                }}
              >
                {(isCustomColMode ? activeColSet.fields : columns.filter((c) => c.visible).map((c) => c.id as CustomColumnFieldId)).map((fieldId) => {
                  const meta = entry ? metaMap[`${pane.path}::${entry.name}::${entry.modifiedMs ?? 0}`] : undefined;
                  switch (fieldId) {
                    case 'name':
                      return <span key={fieldId} style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{name === '..' ? t('drive.parent') : name}</span>;
                    case 'ext':
                      return <span key={fieldId}>{name === '..' || entry?.directory ? '' : extensionOf(name)}</span>;
                    case 'size':
                      return <span key={fieldId} data-testid={`drive-size-${side}-${name}`}>{name === '..' ? '' : entry?.directory ? (entry.size != null ? formatBytes(entry.size) : '') : formatBytes(entry?.size)}</span>;
                    case 'date':
                      return <span key={fieldId} style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{formatWhen(entry?.modifiedMs ?? null)}</span>;
                    case 'attributes':
                      return <span key={fieldId} style={{ fontFamily: 'monospace' }}>{name === '..' || !entry ? '' : `${entry.directory ? 'd' : '-'}${entry.readOnly ? 'r' : '-'}${entry.hidden ? 'h' : '-'}`}</span>;
                    case 'dimensions':
                      return <span key={fieldId} data-testid={`drive-meta-dimensions-${side}-${name}`}>{meta?.dimensions ?? ''}</span>;
                    case 'exifDate':
                      return <span key={fieldId}>{meta?.exifDate ?? ''}</span>;
                    case 'exifCamera':
                      return <span key={fieldId} style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{meta?.exifCamera ?? ''}</span>;
                    case 'audioTitle':
                      return <span key={fieldId} style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{meta?.audioTitle ?? ''}</span>;
                    case 'audioArtist':
                      return <span key={fieldId} style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{meta?.audioArtist ?? ''}</span>;
                    case 'audioDuration':
                      return <span key={fieldId}>{meta?.audioDuration ?? ''}</span>;
                    case 'fileVersion':
                      return <span key={fieldId}>{meta?.fileVersion ?? ''}</span>;
                    default:
                      return null;
                  }
                })}
              </button>
            );
          })}
        </div>
        )}
      </div>
      <div data-testid={`drive-status-${side}`} style={{ padding: '4px 8px', fontSize: 11, color: 'var(--folio-ink-muted)', borderTop: '1px solid var(--folio-border-light)' }}>
        {t('drive.statusSelected', { selected: pane.selected.length, total: entries.length, bytes: formatBytes(pane.selected.length ? selectedBytes : totalBytes) })}
        {volume?.freeBytes != null ? ` · ${t('drive.free', { bytes: formatBytes(volume.freeBytes) })}` : ''}
      </div>
    </section>
  );
}

function KeyButton({ label, title, onClick, testId }: { label: string; title: string; onClick: () => void; testId: string }) {
  return (
    <button type="button" data-testid={testId} title={title} onClick={onClick} style={{ ...quietButton, minWidth: 88 }}>
      <strong>{label}</strong> {title}
    </button>
  );
}

function Modal({ title, children, testId }: { title: string; children: React.ReactNode; testId: string }) {
  return (
    <div role="dialog" aria-modal="true" aria-label={title} data-testid={testId} style={{ position: 'fixed', inset: 0, background: 'rgba(31, 35, 40, 0.35)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 80 }}>
      <div style={{ width: 'min(480px, calc(100vw - 32px))', background: 'var(--folio-panel)', border: '1px solid var(--folio-border)', borderRadius: 10, padding: 20 }}>
        <h2 style={{ fontSize: 16, marginBottom: 8 }}>{title}</h2>
        {children}
      </div>
    </div>
  );
}

function DialogButtons({ confirm, onConfirm, onCancel }: { confirm: string; onConfirm: () => void; onCancel: () => void }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 12 }}>
      <button type="button" onClick={onCancel} style={quietButton}>{t('drive.cancel')}</button>
      <button type="button" onClick={onConfirm} style={primaryButton}>{confirm}</button>
    </div>
  );
}

function OverwriteDialog({ name, onChoose }: { name: string; onChoose: (choice: OverwriteChoice | null) => void }) {
  const [rest, setRest] = useState(false);
  return (
    <Modal title={t('drive.overwriteTitle')} testId="drive-overwrite">
      <p style={copyStyle}>{t('drive.overwriteBody', { name })}</p>
      <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 12 }}>
        <input type="checkbox" checked={rest} onChange={(event) => setRest(event.target.checked)} />
        {t('drive.remaining')}
      </label>
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
        <button type="button" onClick={() => onChoose(null)} style={quietButton}>{t('drive.cancel')}</button>
        <button type="button" onClick={() => onChoose({ collision: 'skip', rest })} style={quietButton}>{t('drive.skip')}</button>
        <button type="button" onClick={() => onChoose({ collision: 'rename', rest })} style={quietButton}>{t('drive.rename')}</button>
        <button type="button" onClick={() => onChoose({ collision: 'overwrite', rest })} style={primaryButton}>{t('drive.overwrite')}</button>
      </div>
    </Modal>
  );
}

const quietButton: React.CSSProperties = {
  padding: '4px 8px',
  borderRadius: 4,
  border: '1px solid var(--folio-border)',
  background: 'var(--folio-bg)',
  color: 'var(--folio-ink)',
  fontSize: 12,
  fontWeight: 500,
  cursor: 'pointer',
};

const primaryButton: React.CSSProperties = {
  ...quietButton,
  background: 'var(--folio-accent)',
  color: 'var(--folio-accent-contrast, white)',
  borderColor: 'var(--folio-accent)',
};

const fieldStyle: React.CSSProperties = {
  padding: '4px 8px',
  borderRadius: 4,
  border: '1px solid var(--folio-border)',
  background: 'var(--folio-bg)',
  color: 'var(--folio-ink)',
  fontSize: 12,
};

const headerButton: React.CSSProperties = {
  background: 'transparent',
  border: 'none',
  padding: 0,
  textAlign: 'left',
  color: 'inherit',
  fontSize: 11,
  fontWeight: 650,
  cursor: 'pointer',
};

const copyStyle: React.CSSProperties = { fontSize: 13, lineHeight: 1.5, marginBottom: 8 };

function rowHeightOf(fontSize: number): number {
  return Math.max(28, fontSize + 16);
}
