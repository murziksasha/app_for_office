import { get, set } from 'idb-keyval';
import { browserDrive } from '../drive/browserDrive';
import {
  PortableInfo,
  DriveCollision,
  DriveChecksum,
  DriveEntry,
  DriveProgress,
  DriveSearchResult,
  ContentSearchMatch,
  DriveCommandOutput,
  DriveVolume,
  FormatFilter,
  PathStatus,
  PlatformAdapter,
  PlatformFileResult,
  PlatformSaveResult,
  SaveTarget,
  ArchiveInfo,
  ArchivePackExOptions,
  ArchiveTestResult,
  ZipEntryInfo,
} from './types';

export const FORMAT_MIME_TYPES: Record<string, { description: string; mime: string; extensions: string[] }> = {
  docx: {
    description: 'Word Document (.docx)',
    mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    extensions: ['.docx'],
  },
  odt: {
    description: 'OpenDocument Text (.odt)',
    mime: 'application/vnd.oasis.opendocument.text',
    extensions: ['.odt'],
  },
  rtf: {
    description: 'Rich Text Format (.rtf)',
    mime: 'application/rtf',
    extensions: ['.rtf'],
  },
  md: {
    description: 'Markdown Document (.md)',
    mime: 'text/markdown',
    extensions: ['.md'],
  },
  html: {
    description: 'HTML Document (.html)',
    mime: 'text/html',
    extensions: ['.html', '.htm'],
  },
  txt: {
    description: 'Plain Text (.txt)',
    mime: 'text/plain',
    extensions: ['.txt'],
  },
  xlsx: {
    description: 'Excel Spreadsheet (.xlsx)',
    mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    extensions: ['.xlsx'],
  },
  csv: {
    description: 'Comma Separated Values (.csv)',
    mime: 'text/csv',
    extensions: ['.csv'],
  },
  tsv: {
    description: 'Tab Separated Values (.tsv)',
    mime: 'text/tab-separated-values',
    extensions: ['.tsv'],
  },
  pptx: {
    description: 'PowerPoint Presentation (.pptx)',
    mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    extensions: ['.pptx'],
  },
  pdf: {
    description: 'PDF Document (.pdf)',
    mime: 'application/pdf',
    extensions: ['.pdf'],
  },
  png: {
    description: 'PNG picture (.png)',
    mime: 'image/png',
    extensions: ['.png'],
  },
  jpg: {
    description: 'JPEG picture (.jpg)',
    mime: 'image/jpeg',
    extensions: ['.jpg', '.jpeg'],
  },
  gif: {
    description: 'GIF picture (.gif)',
    mime: 'image/gif',
    extensions: ['.gif'],
  },
  webp: {
    description: 'WEBP picture (.webp)',
    mime: 'image/webp',
    extensions: ['.webp'],
  },
  svg: {
    description: 'SVG picture (.svg)',
    mime: 'image/svg+xml',
    extensions: ['.svg'],
  },
  bmp: {
    description: 'BMP picture (.bmp)',
    mime: 'image/bmp',
    extensions: ['.bmp'],
  },
  tmdx: {
    description: 'Document (.tmdx)',
    mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    extensions: ['.tmdx'],
  },
  pmdx: {
    description: 'Spreadsheet (.pmdx)',
    mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    extensions: ['.pmdx'],
  },
  prdx: {
    description: 'Presentation (.prdx)',
    mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    extensions: ['.prdx'],
  },
};

export function hasFileSystemAccess(): boolean {
  return typeof window !== 'undefined' && 'showOpenFilePicker' in window;
}

export function hasSaveFilePicker(): boolean {
  return typeof window !== 'undefined' && typeof (window as any).showSaveFilePicker === 'function';
}

/** Commit only after the full blob is written. abort() drops the swap file and keeps the previous bytes. */
async function writeBlobToHandle(handle: FileSystemFileHandle, blob: Blob): Promise<void> {
  // @ts-ignore File System Access writable
  const writable = await handle.createWritable();
  try {
    await writable.write(blob);
    await writable.close();
  } catch (err) {
    try {
      await writable.abort();
    } catch {
      // The previous file stays if close() never ran.
    }
    throw err;
  }
}

export async function verifyPermission(
  fileHandle: FileSystemFileHandle,
  readWrite = true
): Promise<boolean> {
  const options: FileSystemHandlePermissionDescriptor = {
    mode: readWrite ? 'readwrite' : 'read',
  };
  // @ts-ignore
  if ((await fileHandle.queryPermission?.(options)) === 'granted') {
    return true;
  }
  // @ts-ignore
  if ((await fileHandle.requestPermission?.(options)) === 'granted') {
    return true;
  }
  return false;
}

export function downloadBlob(blob: Blob, fileName: string): void {
  if (typeof document === 'undefined') return;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export class BrowserPlatformAdapter implements PlatformAdapter {
  readonly isDesktop = false;

  async pickFiles(): Promise<PlatformFileResult[]> {
    if (hasFileSystemAccess()) {
      try {
        // @ts-ignore
        const handles = await window.showOpenFilePicker({
          multiple: true,
          types: [
            {
              description: 'All Supported Office Files',
              accept: {
                'application/*': ['.docx', '.odt', '.xlsx', '.pptx', '.pdf', '.tmdx', '.pmdx', '.prdx', '.tmd', '.pmd', '.prd'],
                'text/*': ['.rtf', '.txt', '.md', '.html', '.htm', '.csv', '.tsv'],
                'image/*': ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.bmp'],
              },
            },
          ],
        });
        const opened: PlatformFileResult[] = [];
        for (const handle of handles || []) {
          const file = await handle.getFile();
          opened.push({ file, name: file.name, handle });
        }
        return opened;
      } catch (err: any) {
        if (err.name === 'AbortError') return [];
        console.warn('showOpenFilePicker failed, falling back to input:', err);
      }
    }

    return new Promise((resolve) => {
      if (typeof document === 'undefined') {
        resolve([]);
        return;
      }
      const input = document.createElement('input');
      input.type = 'file';
      input.multiple = true;
      input.accept =
        '.docx,.odt,.rtf,.txt,.md,.html,.htm,.xlsx,.csv,.tsv,.pptx,.pdf,.png,.jpg,.jpeg,.gif,.webp,.svg,.bmp,.tmdx,.pmdx,.prdx,.tmd,.pmd,.prd,.doc,.xls,.ppt,.docm,.xlsm,.pptm';
      input.onchange = () => {
        const files = input.files ? Array.from(input.files) : [];
        resolve(files.map((file) => ({ file, name: file.name })));
      };
      input.oncancel = () => resolve([]);
      input.click();
    });
  }

  async pickFile(): Promise<PlatformFileResult | null> {
    const files = await this.pickFiles();
    return files[0] ?? null;
  }

  async pickSaveTarget(fileName: string, filters: FormatFilter[]): Promise<SaveTarget | null> {
    if (!hasSaveFilePicker()) return null;
    try {
      const types = (filters || []).map((f) => {
        const mime = (f.format && FORMAT_MIME_TYPES[f.format]?.mime) || 'application/octet-stream';
        const exts = f.extensions.map((ext: string) => (ext.startsWith('.') ? ext : `.${ext}`));
        return {
          description: f.label,
          accept: { [mime]: exts },
        };
      });
      // @ts-ignore
      const handle = await window.showSaveFilePicker({
        suggestedName: fileName,
        types: types.length ? types : undefined,
      });
      return { handle, name: handle.name };
    } catch (err: any) {
      if (err.name === 'AbortError') return null;
      return null;
    }
  }

  async pathStatus(_path: string): Promise<PathStatus | null> {
    return null;
  }

  async allowPath(_path: string): Promise<void> {}

  async takeLaunchPaths(): Promise<string[]> {
    return [];
  }

  async choose(): Promise<string | null> {
    return null;
  }

  async saveFile(
    data: Blob | ArrayBuffer | Uint8Array | string,
    fileName: string,
    format: string,
    options?: { handle?: FileSystemFileHandle; path?: string }
  ): Promise<PlatformSaveResult> {
    const mime = FORMAT_MIME_TYPES[format]?.mime || 'application/octet-stream';
    const blob =
      data instanceof Blob
        ? data
        : new Blob([data as any], { type: mime });

    // 1. If we have an existing handle, write directly to it
    if (options?.handle) {
      try {
        const permitted = await verifyPermission(options.handle, true);
        if (permitted) {
          await writeBlobToHandle(options.handle, blob);
          return { success: true, handle: options.handle, newFileName: fileName };
        }
      } catch (err) {
        console.warn('Failed writing to existing handle, falling back to picker:', err);
      }
    }

    // 2. Try File System Access save picker if available
    if (hasFileSystemAccess()) {
      try {
        const typeConfig = FORMAT_MIME_TYPES[format];
        const types = typeConfig
          ? [
              {
                description: typeConfig.description,
                accept: { [typeConfig.mime]: typeConfig.extensions },
              },
            ]
          : undefined;

        // @ts-ignore
        const handle = await window.showSaveFilePicker({
          suggestedName: fileName,
          types,
        });

        await writeBlobToHandle(handle, blob);
        return { success: true, handle, newFileName: handle.name };
      } catch (err: any) {
        if (err.name === 'AbortError') {
          // User cancelled
          return { success: false, newFileName: fileName };
        }
        console.warn('showSaveFilePicker failed, falling back to download:', err);
      }
    }

    // 3. Fallback: Browser download
    downloadBlob(blob, fileName);
    return { success: true, newFileName: fileName };
  }

  async readFile(path: string): Promise<PlatformFileResult> {
    throw new Error(`Direct file reading by path (${path}) is not supported in browser environment.`);
  }

  async setWindowTitle(title: string): Promise<void> {
    if (typeof document !== 'undefined') {
      document.title = title;
    }
  }

  setupCloseGuard(isDirty: () => boolean, _confirmClose?: () => Promise<boolean>): () => void {
    if (typeof window === 'undefined') return () => {};
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (isDirty()) {
        e.preventDefault();
        e.returnValue = 'You have unsaved changes. Are you sure you want to leave?';
        return e.returnValue;
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }

  setupFileDropHandler(_onFiles: (files: PlatformFileResult[]) => void): () => void {
    // In browser, drag & drop is handled via DOM drop events in the React tree
    return () => {};
  }

  setupOpenRequestHandler(_onOpen: (paths: string[]) => void): () => void {
    return () => {};
  }

  async userRegion(): Promise<string | null> {
    return null;
  }

  async pickFontFiles(): Promise<PlatformFileResult[]> {
    if (hasFileSystemAccess()) {
      try {
        // @ts-ignore
        const handles = await window.showOpenFilePicker({
          multiple: true,
          types: [
            {
              description: 'Fonts',
              accept: {
                'font/ttf': ['.ttf'],
                'font/otf': ['.otf'],
              },
            },
          ],
        });
        const opened: PlatformFileResult[] = [];
        for (const handle of handles || []) {
          const file = await handle.getFile();
          opened.push({ file, name: file.name, handle });
        }
        return opened;
      } catch (err: any) {
        if (err.name === 'AbortError') return [];
      }
    }
    return new Promise((resolve) => {
      if (typeof document === 'undefined') {
        resolve([]);
        return;
      }
      const input = document.createElement('input');
      input.type = 'file';
      input.multiple = true;
      input.accept = '.ttf,.otf';
      input.onchange = () => {
        const files = input.files ? Array.from(input.files) : [];
        resolve(files.map((file) => ({ file, name: file.name })));
      };
      input.oncancel = () => resolve([]);
      input.click();
    });
  }

  async fontList(): Promise<string> {
    const stored = await get<{ families?: unknown[] }>(BROWSER_FONT_KEY);
    return JSON.stringify({ families: stored?.families || [] });
  }

  async fontPut(indexJson: string, files: Array<{ fileName: string; bytes: Uint8Array }>): Promise<void> {
    const parsed = JSON.parse(indexJson) as { families?: unknown[] };
    const previous = (await get<{ files?: Record<string, Uint8Array> }>(BROWSER_FONT_KEY)) || {};
    const storedFiles = { ...previous.files };
    for (const file of files) storedFiles[file.fileName] = file.bytes;
    await set(BROWSER_FONT_KEY, { families: parsed.families || [], files: storedFiles });
  }

  async fontRead(fileName: string): Promise<Uint8Array> {
    const stored = await get<{ files?: Record<string, Uint8Array> }>(BROWSER_FONT_KEY);
    const bytes = stored?.files?.[fileName];
    if (!bytes) throw new Error('The stored font is missing.');
    return bytes;
  }

  async driveVolumes(): Promise<DriveVolume[] | null> {
    return null;
  }

  async drivePickFolder(): Promise<string | null> {
    return browserDrive.pickFolder();
  }

  drivePrepare(path: string): Promise<string> {
    return Promise.resolve(path);
  }

  driveGrant(path: string): Promise<string> {
    return Promise.resolve(path);
  }

  driveAllowFile(path: string): Promise<string> {
    return Promise.resolve(path);
  }

  driveList(path: string): Promise<DriveEntry[]> {
    return browserDrive.list(path);
  }

  driveMkdir(path: string, name: string): Promise<void> {
    return browserDrive.mkdir(path, name);
  }

  driveCreateFile(path: string, name: string): Promise<void> {
    return browserDrive.createFile(path, name);
  }

  driveRename(path: string, name: string): Promise<void> {
    return browserDrive.rename(path, name);
  }

  driveCopy(sources: string[], destDir: string, collision: DriveCollision, onProgress?: (progress: DriveProgress) => void): Promise<void> {
    return browserDrive.copy(sources, destDir, collision, onProgress);
  }

  driveMove(sources: string[], destDir: string, collision: DriveCollision, onProgress?: (progress: DriveProgress) => void): Promise<void> {
    return browserDrive.move(sources, destDir, collision, onProgress);
  }

  driveCancel(): Promise<void> {
    browserDrive.cancelJob();
    return Promise.resolve();
  }

  driveDelete(paths: string[], permanent: boolean): Promise<void> {
    if (!permanent) return Promise.reject(new Error('This action is available in the desktop app.'));
    return browserDrive.remove(paths);
  }

  driveSearch(root: string, pattern: string): Promise<DriveSearchResult> {
    return browserDrive.search(root, pattern);
  }

  driveSize(path: string): Promise<number> {
    return browserDrive.size(path);
  }

  driveWriteFile(path: string, bytes: Uint8Array): Promise<void> {
    return browserDrive.writeFile(path, bytes);
  }

  driveRead(path: string, maxBytes: number): Promise<Uint8Array> {
    return browserDrive.read(path, maxBytes);
  }

  driveZipList(path: string): Promise<ZipEntryInfo[]> {
    return browserDrive.zipList(path);
  }

  driveZipRead(path: string, name: string, maxBytes: number): Promise<Uint8Array> {
    return browserDrive.zipRead(path, name, maxBytes);
  }

  driveZipExtract(path: string, names: string[], destDir: string, collision: DriveCollision): Promise<void> {
    return browserDrive.zipExtract(path, names, destDir, collision);
  }

  driveZipAdd(path: string, prefix: string, sources: string[]): Promise<void> {
    return browserDrive.zipAdd(path, prefix, sources);
  }

  driveZipRemove(path: string, names: string[]): Promise<void> {
    return browserDrive.zipRemove(path, names);
  }

  driveArchiveList(path: string, _password?: string): Promise<ZipEntryInfo[]> {
    return browserDrive.archiveList(path);
  }

  driveArchiveRead(path: string, name: string, maxBytes: number, _password?: string): Promise<Uint8Array> {
    return browserDrive.archiveRead(path, name, maxBytes);
  }

  driveArchiveExtract(path: string, names: string[], destDir: string, collision: DriveCollision, intoStem: boolean, _password?: string): Promise<void> {
    return browserDrive.archiveExtract(path, names, destDir, collision, intoStem);
  }

  driveArchivePackEx(destPath: string, sources: string[], options?: ArchivePackExOptions): Promise<void> {
    if (options?.password?.trim() || options?.volumeBytes || options?.encryptNames) {
      return Promise.reject(new Error('This archive format is available in the Folio desktop app.'));
    }
    return browserDrive.archivePack(destPath, sources);
  }

  driveArchiveTest(): Promise<ArchiveTestResult> {
    return Promise.reject(new Error('This action is available in the desktop app.'));
  }

  driveArchiveInfo(): Promise<ArchiveInfo> {
    return Promise.reject(new Error('This action is available in the desktop app.'));
  }

  driveArchivePack(destPath: string, sources: string[], password?: string): Promise<void> {
    if (password?.trim()) {
      return Promise.reject(new Error('Password-protected archives are available in the Folio desktop app.'));
    }
    return browserDrive.archivePack(destPath, sources);
  }

  driveChecksum(path: string): Promise<DriveChecksum> {
    return browserDrive.checksum(path);
  }

  driveBatchRename(items: Array<[string, string]>): Promise<void> {
    return browserDrive.batchRename(items);
  }

  driveContentSearch(root: string, query: string): Promise<ContentSearchMatch[]> {
    return browserDrive.contentSearch(root, query);
  }

  driveRunCommand(_cwd: string, _command: string): Promise<DriveCommandOutput> {
    return Promise.reject(new Error('This action is available in the desktop app.'));
  }

  async driveBranchList(root: string): Promise<DriveEntry[]> {
    const out: DriveEntry[] = [];
    const walk = async (dir: string, prefix: string) => {
      if (out.length >= 5000) return;
      const entries = await browserDrive.list(dir);
      for (const e of entries) {
        if (out.length >= 5000) break;
        const rel = prefix ? `${prefix}/${e.name}` : e.name;
        if (e.directory) {
          await walk(`${dir}/${e.name}`, rel);
        } else {
          out.push({ ...e, name: rel });
        }
      }
    };
    await walk(root, '');
    return out;
  }

  driveSetAttributes(): Promise<void> {
    return Promise.reject(new Error('This action is available in the desktop app.'));
  }

  driveSplitFile(): Promise<string[]> {
    return Promise.reject(new Error('This action is available in the desktop app.'));
  }

  driveCombineFiles(): Promise<void> {
    return Promise.reject(new Error('This action is available in the desktop app.'));
  }

  listenDriveProgress(): Promise<() => void> {
    return Promise.resolve(() => {});
  }

  async fontRemove(family: string): Promise<void> {
    const stored = (await get<{ families?: Array<{ family: string; faces?: Array<{ file: string }> }>; files?: Record<string, Uint8Array> }>(BROWSER_FONT_KEY)) || {};
    const families = (stored.families || []).filter((item) => item.family.toLowerCase() !== family.toLowerCase());
    const keep = new Set(families.flatMap((item) => (item.faces || []).map((face) => face.file)));
    const files = { ...stored.files };
    for (const name of Object.keys(files)) {
      if (!keep.has(name)) delete files[name];
    }
    await set(BROWSER_FONT_KEY, { families, files });
  }

  async registerOpenPaths(_paths: string[]): Promise<void> {}

  async findPathOwner(_path: string): Promise<string | null> {
    return null;
  }

  async focusWindow(_label: string, _path?: string): Promise<boolean> {
    return false;
  }

  async detachTab(_payloadJson: string, _title: string): Promise<string | null> {
    return null;
  }

  async takeDetachedPayload(): Promise<string | null> {
    return null;
  }

  async createAuxWindow(_mode: string, _title: string, _payloadJson: string, _fullscreen?: boolean): Promise<string | null> {
    return null;
  }

  async emitSyncEvent(channel: string, payload: unknown): Promise<void> {
    const subs = syncListeners.get(channel);
    if (subs) {
      for (const fn of subs) {
        try {
          fn(payload);
        } catch {
          // ignore
        }
      }
    }
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        const bc = new BroadcastChannel(`folio_sync_${channel}`);
        bc.postMessage(payload);
        bc.close();
      }
    } catch {
      // ignore
    }
  }

  onSyncEvent(channel: string, handler: (payload: unknown) => void): () => void {
    let subs = syncListeners.get(channel);
    if (!subs) {
      subs = new Set();
      syncListeners.set(channel, subs);
    }
    subs.add(handler);

    let bc: BroadcastChannel | null = null;
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        bc = new BroadcastChannel(`folio_sync_${channel}`);
        bc.onmessage = (ev) => handler(ev.data);
      }
    } catch {
      bc = null;
    }

    return () => {
      subs?.delete(handler);
      bc?.close();
    };
  }

  async ocrImageBytes(_bytes: Uint8Array): Promise<string> {
    throw new Error('Offline OCR requires the Folio desktop app (Windows OCR).');
  }

  async getPortableInfo(): Promise<PortableInfo> {
    return { isPortable: false, dataDir: null, exePath: null, categories: [] };
  }

  async applyPortableAssociations(_categories: string[]): Promise<PortableInfo> {
    throw new Error('Portable file associations require the Folio portable desktop build.');
  }

  async removePortableAssociations(): Promise<PortableInfo> {
    throw new Error('Portable file associations require the Folio portable desktop build.');
  }

  async openDataDirectory(): Promise<void> {
    throw new Error('Opening data folder requires the Folio desktop app.');
  }
}

const syncListeners = new Map<string, Set<(payload: unknown) => void>>();

const BROWSER_FONT_KEY = 'folio_custom_fonts';

export const browserAdapter = new BrowserPlatformAdapter();

