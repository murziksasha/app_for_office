import type { FormatFilter } from '../files/session';
export type { FormatFilter };

export interface PlatformFileResult {
  file: File;
  name: string;
  handle?: FileSystemFileHandle;
  path?: string;
}

export interface PlatformSaveResult {
  success: boolean;
  handle?: FileSystemFileHandle;
  path?: string;
  newFileName: string;
}

export interface PathStatus {
  exists: boolean;
  parentExists: boolean;
  modifiedMs: number | null;
  len: number | null;
}

export interface SaveTarget {
  path?: string;
  handle?: FileSystemFileHandle;
  name: string;
}

export type PortableAssocState = 'none' | 'current' | 'partial' | 'other';

export interface PortableAssocCategoryStatus {
  id: 'documents' | 'spreadsheets' | 'presentations' | 'text' | 'pdf' | 'pictures';
  extensions: string[];
  state: PortableAssocState;
}

export interface PortableInfo {
  isPortable: boolean;
  dataDir: string | null;
  exePath: string | null;
  categories: PortableAssocCategoryStatus[];
}

export interface DriveVolume {
  path: string;
  label: string;
  freeBytes: number | null;
  totalBytes: number | null;
}

export interface DriveEntry {
  name: string;
  directory: boolean;
  size: number | null;
  modifiedMs: number | null;
  readOnly: boolean;
  link?: boolean;
  hidden?: boolean;
}

export type DriveCollision = 'overwrite' | 'skip' | 'rename' | 'fail';

export interface DriveProgress {
  jobId: string;
  doneBytes: number;
  totalBytes: number | null;
  currentName: string;
  finished: boolean;
  error: string | null;
}

export interface DriveSearchResult {
  matches: string[];
  truncated: boolean;
}

export interface DriveChecksum {
  sha256: string;
  crc32: string;
  size: number;
}

export interface DriveCommandOutput {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  truncated: boolean;
}

export interface ContentSearchMatch {
  path: string;
  snippet: string;
}

export interface ArchiveInfo {
  format: string;
  fileCount: number;
  dirCount: number;
  uncompressedBytes: number;
  compressedBytes: number;
  ratioPercent: number;
  comment: string;
  encrypted: boolean;
}

export interface ArchiveTestResult {
  ok: boolean;
  entriesChecked: number;
  error: string | null;
}

export interface ArchivePackExOptions {
  password?: string;
  level?: number;
  comment?: string;
  encryptNames?: boolean;
  volumeBytes?: number;
}

export interface RemoteProfileConfig {
  id: string;
  protocol: 'ftp' | 'ftps' | 'sftp';
  host: string;
  port: number;
  username: string;
  initialPath: string;
  passive: boolean;
}

export interface RemoteConnectResult {
  sessionId: string;
  currentPath: string;
}

export interface NetworkShareInfo {
  path: string;
  comment: string;
  kind: string;
}

export interface ZipEntryInfo {
  name: string;
  directory: boolean;
  size: number;
}

export type RecoveryKind = 'snapshots' | 'sessions';

export interface PlatformAdapter {
  readonly isDesktop: boolean;
  pickFile(): Promise<PlatformFileResult | null>;
  pickFiles(): Promise<PlatformFileResult[]>;
  pickSaveTarget(fileName: string, filters: FormatFilter[]): Promise<SaveTarget | null>;
  saveFile(
    data: Blob | ArrayBuffer | Uint8Array | string,
    fileName: string,
    format: string,
    options?: { handle?: FileSystemFileHandle; path?: string }
  ): Promise<PlatformSaveResult>;
  readFile(path: string): Promise<PlatformFileResult>;
  pathStatus(path: string): Promise<PathStatus | null>;
  allowPath(path: string): Promise<void>;
  takeLaunchPaths(): Promise<string[]>;
  choose(title: string, message: string, buttons: string[]): Promise<string | null>;
  setWindowTitle(title: string): Promise<void>;
  setupCloseGuard(isDirty: () => boolean, confirmClose?: () => Promise<boolean>): () => void;
  setupFileDropHandler(onFiles: (files: PlatformFileResult[]) => void): () => void;
  setupOpenRequestHandler(onOpen: (paths: string[]) => void): () => void;
  userRegion(): Promise<string | null>;
  pickFontFiles(): Promise<PlatformFileResult[]>;
  fontList(): Promise<string>;
  fontPut(indexJson: string, files: Array<{ fileName: string; bytes: Uint8Array }>): Promise<void>;
  fontRead(fileName: string): Promise<Uint8Array>;
  fontRemove(family: string): Promise<void>;
  registerOpenPaths(paths: string[]): Promise<void>;
  findPathOwner(path: string): Promise<string | null>;
  focusWindow(label: string, path?: string): Promise<boolean>;
  detachTab(payloadJson: string, title: string): Promise<string | null>;
  takeDetachedPayload(): Promise<string | null>;
  createAuxWindow(mode: string, title: string, payloadJson: string, fullscreen?: boolean): Promise<string | null>;
  emitSyncEvent(channel: string, payload: unknown): Promise<void>;
  onSyncEvent(channel: string, handler: (payload: unknown) => void): () => void;
  ocrImageBytes(bytes: Uint8Array): Promise<string>;
  getPortableInfo(): Promise<PortableInfo>;
  applyPortableAssociations(categories: string[]): Promise<PortableInfo>;
  removePortableAssociations(): Promise<PortableInfo>;
  openDataDirectory(): Promise<void>;
  driveVolumes(): Promise<DriveVolume[] | null>;
  drivePickFolder(): Promise<string | null>;
  drivePrepare(path: string): Promise<string>;
  driveGrant(path: string): Promise<string>;
  driveAllowFile(path: string): Promise<string>;
  driveList(path: string): Promise<DriveEntry[]>;
  driveMkdir(path: string, name: string): Promise<void>;
  driveCreateFile(path: string, name: string): Promise<void>;
  driveRename(path: string, name: string): Promise<void>;
  driveCopy(sources: string[], destDir: string, collision: DriveCollision, onProgress?: (progress: DriveProgress) => void): Promise<void>;
  driveMove(sources: string[], destDir: string, collision: DriveCollision, onProgress?: (progress: DriveProgress) => void): Promise<void>;
  driveCancel(): Promise<void>;
  driveDelete(paths: string[], permanent: boolean): Promise<void>;
  driveSearch(root: string, pattern: string): Promise<DriveSearchResult>;
  driveSize(path: string): Promise<number>;
  driveRead(path: string, maxBytes: number): Promise<Uint8Array>;
  driveWriteFile?(path: string, bytes: Uint8Array): Promise<void>;
  driveZipList(path: string): Promise<ZipEntryInfo[]>;
  driveZipRead(path: string, name: string, maxBytes: number): Promise<Uint8Array>;
  driveZipExtract(path: string, names: string[], destDir: string, collision: DriveCollision): Promise<void>;
  driveZipAdd(path: string, prefix: string, sources: string[]): Promise<void>;
  driveZipRemove(path: string, names: string[]): Promise<void>;
  driveArchiveList(path: string, password?: string): Promise<ZipEntryInfo[]>;
  driveArchiveRead(path: string, name: string, maxBytes: number, password?: string): Promise<Uint8Array>;
  driveArchiveExtract(path: string, names: string[], destDir: string, collision: DriveCollision, intoStem: boolean, password?: string): Promise<void>;
  driveArchivePack(destPath: string, sources: string[], password?: string): Promise<void>;
  driveArchivePackEx?(destPath: string, sources: string[], options?: ArchivePackExOptions): Promise<void>;
  driveArchiveTest?(path: string, password?: string): Promise<ArchiveTestResult>;
  driveArchiveInfo?(path: string, password?: string): Promise<ArchiveInfo>;
  driveChecksum(path: string): Promise<DriveChecksum>;
  driveBatchRename(items: Array<[string, string]>): Promise<void>;
  driveContentSearch(root: string, query: string): Promise<ContentSearchMatch[]>;
  driveRunCommand?(cwd: string, command: string): Promise<DriveCommandOutput>;
  driveBranchList?(root: string): Promise<DriveEntry[]>;
  driveSetAttributes?(paths: string[], readOnly: boolean | null, modifiedMs: number | null): Promise<void>;
  driveSplitFile?(source: string, destDir: string, chunkBytes: number): Promise<string[]>;
  driveCombineFiles?(sources: string[], destPath: string): Promise<void>;
  driveRemoteSaveSecret?(profileId: string, password: string): Promise<void>;
  driveRemoteDeleteSecret?(profileId: string): Promise<void>;
  driveRemoteConnect?(config: RemoteProfileConfig, password?: string): Promise<RemoteConnectResult>;
  driveRemoteDisconnect?(sessionId: string): Promise<void>;
  driveRemoteList?(sessionId: string, path: string): Promise<DriveEntry[]>;
  driveRemoteMkdir?(sessionId: string, path: string): Promise<void>;
  driveRemoteDelete?(sessionId: string, path: string, directory: boolean): Promise<void>;
  driveRemoteRename?(sessionId: string, from: string, to: string): Promise<void>;
  driveRemoteDownload?(sessionId: string, remotePath: string, localDestPath: string, resume?: boolean): Promise<void>;
  driveRemoteUpload?(sessionId: string, localSourcePath: string, remoteDestPath: string): Promise<void>;
  driveNetListShares?(): Promise<NetworkShareInfo[]>;
  driveNetMapDrive?(letter: string, uncPath: string): Promise<void>;
  driveNetUnmapDrive?(letter: string): Promise<void>;
  driveClipboardCopy?(paths: string[], cut: boolean): Promise<void>;
  driveClipboardRead?(): Promise<ClipboardFilesInfo>;
  driveClipboardPaste?(destDir: string, collision: DriveCollision): Promise<number>;
  driveOpenExternal?(path: string): Promise<void>;
  driveOpenWith?(path: string): Promise<void>;
  driveCreateShortcut?(target: string, destDir: string, name: string, description?: string): Promise<string>;
  driveShellContextMenu?(paths: string[]): Promise<void>;
  driveRecycleList?(): Promise<RecycleBinItem[]>;
  driveRecycleRestore?(ids: string[]): Promise<number>;
  driveRecycleEmpty?(): Promise<void>;
  driveRecycleOpen?(): Promise<void>;
  driveSetDropActive?(active: boolean): Promise<void>;
  driveCopyDropped?(paths: string[], destDir: string, collision: DriveCollision): Promise<number>;
  driveStartDragOut?(paths: string[]): Promise<string>;
  onDriveExternalDrop?(handler: (paths: string[]) => void): () => void;
  driveSettingsRead?(): Promise<string | null>;
  driveSettingsWrite?(json: string): Promise<void>;
  /** Autosave recovery store in the app data folder. Desktop only; browser uses IndexedDB. */
  recoveryWrite?(kind: RecoveryKind, id: string, json: string): Promise<void>;
  recoveryRead?(kind: RecoveryKind, id: string): Promise<string | null>;
  recoveryList?(kind: RecoveryKind): Promise<string[]>;
  recoveryDelete?(kind: RecoveryKind, id: string): Promise<void>;
  listenDriveProgress(onProgress: (progress: DriveProgress) => void): Promise<() => void>;
}

export interface ClipboardFilesInfo {
  paths: string[];
  mode: 'copy' | 'cut' | 'none';
}

export interface RecycleBinItem {
  id: string;
  originalPath: string;
  name: string;
  size: number;
  deletedMs: number;
  directory: boolean;
}

