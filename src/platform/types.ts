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
}

