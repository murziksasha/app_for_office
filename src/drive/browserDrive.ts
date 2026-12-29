import JSZip from 'jszip';
import type { DriveCollision, DriveEntry } from './model';
import { archiveFolderStem, archiveKind, archiveOpensInBrowser, destIsInsideSource, isBrowserDrivePath, isMultiVolumeName, joinPath, parentPath, safeZipName } from './model';
import { buildTar, gunzipBytes, gzipBytes, parseTar, type TarEntry } from './tar';

export interface BrowserDriveProgress {
  jobId: string;
  doneBytes: number;
  totalBytes: number | null;
  currentName: string;
  finished: boolean;
  error: string | null;
}

const ZIP_CAP = 64 * 1024 * 1024;

interface Root {
  handle: FileSystemDirectoryHandle;
}

function parse(path: string): { id: string; rel: string } {
  const match = /^bdrive:([^:]*):(.*)$/.exec(path);
  if (!match) throw new Error('DRIVE_GRANT_REQUIRED');
  return { id: match[1], rel: match[2] };
}

async function walk(
  directory: FileSystemDirectoryHandle,
  parts: string[],
): Promise<FileSystemDirectoryHandle | FileSystemFileHandle> {
  let current: FileSystemDirectoryHandle = directory;
  for (let index = 0; index < parts.length; index += 1) {
    const part = parts[index];
    if (!part || part === '.' || part === '..') throw new Error('That path is outside the folders you allowed.');
    const last = index === parts.length - 1;
    if (!last) {
      current = await current.getDirectoryHandle(part);
      continue;
    }
    try {
      return await current.getDirectoryHandle(part);
    } catch {
      return await current.getFileHandle(part);
    }
  }
  return current;
}

async function existsIn(directory: FileSystemDirectoryHandle, name: string): Promise<boolean> {
  try {
    await directory.getFileHandle(name);
    return true;
  } catch {
    try {
      await directory.getDirectoryHandle(name);
      return true;
    } catch {
      return false;
    }
  }
}

async function directoryAt(root: FileSystemDirectoryHandle, rel: string): Promise<FileSystemDirectoryHandle> {
  if (!rel) return root;
  const handle = await walk(root, rel.split('/').filter(Boolean));
  if (handle.kind !== 'directory') throw new Error('That path is not a folder.');
  return handle;
}

export class BrowserDrive {
  private roots = new Map<string, Root>();
  private cancel = false;
  private busy = false;

  async pickFolder(): Promise<string | null> {
    const picker = (window as unknown as { showDirectoryPicker?: (options?: { mode?: string }) => Promise<FileSystemDirectoryHandle> }).showDirectoryPicker;
    if (!picker) throw new Error('Choose a folder is not available in this browser.');
    try {
      const handle = await picker({ mode: 'readwrite' });
      const id = crypto.randomUUID();
      this.roots.set(id, { handle });
      return `bdrive:${id}:`;
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return null;
      throw err;
    }
  }

  forget(path: string): void {
    if (!isBrowserDrivePath(path)) return;
    this.roots.delete(parse(path).id);
  }

  private root(path: string): Root {
    const id = parse(path).id;
    const root = this.roots.get(id);
    if (!root) throw new Error('DRIVE_GRANT_REQUIRED');
    return root;
  }

  async list(path: string): Promise<DriveEntry[]> {
    const parsed = parse(path);
    const directory = await directoryAt(this.root(path).handle, parsed.rel);
    const entries: DriveEntry[] = [];
    for await (const [name, handle] of directory.entries()) {
      if (handle.kind === 'directory') {
        entries.push({ name, directory: true, size: null, modifiedMs: null, readOnly: false, link: false });
      } else {
        const file = await handle.getFile();
        entries.push({
          name,
          directory: false,
          size: file.size,
          modifiedMs: file.lastModified,
          readOnly: false,
          link: false,
        });
      }
    }
    return entries;
  }

  async mkdir(path: string, name: string): Promise<void> {
    const directory = await directoryAt(this.root(path).handle, parse(path).rel);
    await directory.getDirectoryHandle(name, { create: true });
  }

  async writeFile(path: string, bytes: Uint8Array): Promise<void> {
    const parsed = parse(path);
    const parts = parsed.rel.split('/').filter(Boolean);
    const fileName = parts.pop();
    if (!fileName) throw new Error('Invalid file path.');
    const parent = await directoryAt(this.root(path).handle, parts.join('/'));
    const handle = await parent.getFileHandle(fileName, { create: true });
    const writable = await handle.createWritable();
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    await writable.write(copy);
    await writable.close();
  }

  async createFile(path: string, name: string): Promise<void> {
    const directory = await directoryAt(this.root(path).handle, parse(path).rel);
    if (await existsIn(directory, name)) throw new Error('That name is already there.');
    const handle = await directory.getFileHandle(name, { create: true });
    const writable = await handle.createWritable();
    await writable.close();
  }

  async rename(path: string, name: string): Promise<void> {
    const parsed = parse(path);
    const parts = parsed.rel.split('/').filter(Boolean);
    const currentName = parts.pop();
    if (!currentName) throw new Error('That folder cannot be renamed.');
    const parent = await directoryAt(this.root(path).handle, parts.join('/'));
    if (await existsIn(parent, name)) throw new Error('That name is already there.');
    const handle = await walk(parent, [currentName]);
    const bytes = handle.kind === 'file' ? new Uint8Array(await (await handle.getFile()).arrayBuffer()) : null;
    if (handle.kind === 'file') {
      const created = await parent.getFileHandle(name, { create: true });
      const writable = await created.createWritable();
      await writable.write(bytes!.slice().buffer);
      await writable.close();
    } else {
      await this.copyDirectory(handle, await parent.getDirectoryHandle(name, { create: true }));
    }
    await parent.removeEntry(currentName, { recursive: true });
  }

  async remove(paths: string[]): Promise<void> {
    this.begin();
    try {
      for (const path of paths) {
        if (this.cancel) throw new Error('Cancelled.');
        const parsed = parse(path);
        const parts = parsed.rel.split('/').filter(Boolean);
        const name = parts.pop();
        if (!name) throw new Error('That folder cannot be deleted.');
        const parent = await directoryAt(this.root(path).handle, parts.join('/'));
        await parent.removeEntry(name, { recursive: true });
      }
    } finally {
      this.end();
    }
  }

  async size(path: string): Promise<number> {
    this.begin();
    try {
      const parsed = parse(path);
      const handle = await walk(this.root(path).handle, parsed.rel.split('/').filter(Boolean));
      return await this.measure(handle);
    } finally {
      this.end();
    }
  }

  private async measure(handle: FileSystemHandle): Promise<number> {
    if (this.cancel) throw new Error('Cancelled.');
    if (handle.kind === 'file') return (await (handle as FileSystemFileHandle).getFile()).size;
    let total = 0;
    for await (const [, child] of (handle as FileSystemDirectoryHandle).entries()) {
      total += await this.measure(child);
    }
    return total;
  }

  async read(path: string, maxBytes: number): Promise<Uint8Array> {
    const parsed = parse(path);
    const handle = await walk(this.root(path).handle, parsed.rel.split('/').filter(Boolean));
    if (handle.kind !== 'file') throw new Error('That path is a folder.');
    const file = await (handle as FileSystemFileHandle).getFile();
    if (file.size > maxBytes) throw new Error('That file is larger than Folio can read here.');
    return new Uint8Array(await file.arrayBuffer());
  }

  async search(rootPath: string, pattern: string): Promise<{ matches: string[]; truncated: boolean }> {
    this.begin();
    try {
      const { wildcardMatch } = await import('./model');
      const matches: string[] = [];
      const root = this.root(rootPath);
      const start = await directoryAt(root.handle, parse(rootPath).rel);
      const walkSearch = async (directory: FileSystemDirectoryHandle, rel: string) => {
        for await (const [name, handle] of directory.entries()) {
          if (this.cancel) throw new Error('Cancelled.');
          if (matches.length >= 5000) return;
          const next = rel ? `${rel}/${name}` : name;
          if (wildcardMatch(pattern, name)) matches.push(`bdrive:${parse(rootPath).id}:${next}`);
          if (handle.kind === 'directory' && matches.length < 5000) await walkSearch(handle, next);
        }
      };
      await walkSearch(start, parse(rootPath).rel);
      return { matches, truncated: matches.length >= 5000 };
    } finally {
      this.end();
    }
  }

  private begin(): void {
    if (this.busy) throw new Error('A file job is already running.');
    this.busy = true;
    this.cancel = false;
  }

  private end(): void {
    this.busy = false;
  }

  cancelJob(): void {
    this.cancel = true;
  }

  async copy(
    sources: string[],
    destDir: string,
    collision: DriveCollision,
    onProgress?: (progress: BrowserDriveProgress) => void,
  ): Promise<void> {
    await this.transfer(sources, destDir, collision, false, onProgress);
  }

  async move(
    sources: string[],
    destDir: string,
    collision: DriveCollision,
    onProgress?: (progress: BrowserDriveProgress) => void,
  ): Promise<void> {
    await this.transfer(sources, destDir, collision, true, onProgress);
  }

  private async transfer(
    sources: string[],
    destDir: string,
    collision: DriveCollision,
    moving: boolean,
    onProgress?: (progress: BrowserDriveProgress) => void,
  ): Promise<void> {
    this.begin();
    try {
      const dest = await directoryAt(this.root(destDir).handle, parse(destDir).rel);
      for (const source of sources) {
        if (this.cancel) throw new Error('Cancelled.');
        const parsed = parse(source);
        const parts = parsed.rel.split('/').filter(Boolean);
        const name = parts[parts.length - 1];
        if (!name) continue;
        const handle = await walk(this.root(source).handle, parts);
        if (destIsInsideSource(source, destDir, handle.kind === 'directory')) {
          throw new Error('Folio cannot copy a folder into itself.');
        }
        const targetName = await this.pickName(dest, name, collision);
        if (!targetName) continue;
        onProgress?.({
          jobId: 'browser',
          doneBytes: 0,
          totalBytes: null,
          currentName: targetName,
          finished: false,
          error: null,
        });
        if (handle.kind === 'directory') {
          const created = await dest.getDirectoryHandle(targetName, { create: true });
          await this.copyDirectory(handle, created);
        } else {
          const file = await handle.getFile();
          const created = await dest.getFileHandle(targetName, { create: true });
          const writable = await created.createWritable();
          await writable.write(await file.arrayBuffer());
          await writable.close();
        }
        if (moving) {
          const parentRel = parts.slice(0, -1).join('/');
          const parent = await directoryAt(this.root(source).handle, parentRel);
          await parent.removeEntry(name, { recursive: true });
        }
      }
      onProgress?.({ jobId: 'browser', doneBytes: 0, totalBytes: null, currentName: '', finished: true, error: null });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Cancelled.';
      onProgress?.({ jobId: 'browser', doneBytes: 0, totalBytes: null, currentName: '', finished: true, error: message });
      throw err;
    } finally {
      this.end();
    }
  }

  private async pickName(directory: FileSystemDirectoryHandle, name: string, collision: DriveCollision): Promise<string | null> {
    let exists = false;
    try {
      await directory.getFileHandle(name);
      exists = true;
    } catch {
      try {
        await directory.getDirectoryHandle(name);
        exists = true;
      } catch {
        exists = false;
      }
    }
    if (!exists) return name;
    if (collision === 'fail') throw new Error(`DRIVE_CONFLICT:${name}`);
    if (collision === 'skip') return null;
    if (collision === 'overwrite') return name;
    const dot = name.lastIndexOf('.');
    const stem = dot > 0 ? name.slice(0, dot) : name;
    const ext = dot > 0 ? name.slice(dot) : '';
    for (let index = 2; index < 10000; index += 1) {
      const candidate = `${stem} (${index})${ext}`;
      try {
        await directory.getFileHandle(candidate);
      } catch {
        try {
          await directory.getDirectoryHandle(candidate);
        } catch {
          return candidate;
        }
      }
    }
    return name;
  }

  private async copyDirectory(source: FileSystemDirectoryHandle, dest: FileSystemDirectoryHandle): Promise<void> {
    for await (const [name, handle] of source.entries()) {
      if (this.cancel) throw new Error('Cancelled.');
      if (handle.kind === 'directory') {
        await this.copyDirectory(handle, await dest.getDirectoryHandle(name, { create: true }));
      } else {
        const file = await handle.getFile();
        const created = await dest.getFileHandle(name, { create: true });
        const writable = await created.createWritable();
        await writable.write(await file.arrayBuffer());
        await writable.close();
      }
    }
  }

  private async fileBytes(path: string): Promise<{ name: string; bytes: Uint8Array }> {
    const parsed = parse(path);
    const parts = parsed.rel.split('/').filter(Boolean);
    const name = parts[parts.length - 1] || 'file';
    const handle = await walk(this.root(path).handle, parts);
    if (handle.kind !== 'file') throw new Error('Choose files to add to the zip.');
    const file = await handle.getFile();
    if (file.size > ZIP_CAP) throw new Error('Zip folders larger than 64 MB need the desktop app.');
    return { name, bytes: new Uint8Array(await file.arrayBuffer()) };
  }

  private async zipFile(path: string): Promise<{ handle: FileSystemFileHandle; file: File; zip: JSZip }> {
    const parsed = parse(path);
    const parts = parsed.rel.split('/').filter(Boolean);
    const parent = await directoryAt(this.root(path).handle, parts.slice(0, -1).join('/'));
    const name = parts[parts.length - 1];
    const handle = await parent.getFileHandle(name);
    const file = await handle.getFile();
    if (file.size > ZIP_CAP) throw new Error('Zip folders larger than 64 MB need the desktop app.');
    const zip = await JSZip.loadAsync(await file.arrayBuffer());
    return { handle, file, zip };
  }

  async zipList(path: string): Promise<Array<{ name: string; directory: boolean; size: number }>> {
    const { zip } = await this.zipFile(path);
    const entries: Array<{ name: string; directory: boolean; size: number }> = [];
    zip.forEach((relative, entry) => {
      const safe = safeZipName(relative);
      if (!safe) return;
      entries.push({
        name: entry.dir ? `${safe}/` : safe,
        directory: entry.dir,
        size: (entry as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize || 0,
      });
    });
    return entries;
  }

  async zipRead(path: string, name: string, maxBytes: number): Promise<Uint8Array> {
    const wanted = safeZipName(name);
    if (!wanted) throw new Error('That archive entry is not a safe path.');
    const { zip } = await this.zipFile(path);
    const entry = zip.file(wanted);
    if (!entry) throw new Error('That archive entry is not there.');
    const bytes = await entry.async('uint8array');
    if (bytes.byteLength > maxBytes) throw new Error('That file is larger than Folio can read here.');
    return bytes;
  }

  async zipExtract(path: string, names: string[], destDir: string, collision: DriveCollision): Promise<void> {
    this.begin();
    try {
      const { zip } = await this.zipFile(path);
      const dest = await directoryAt(this.root(destDir).handle, parse(destDir).rel);
      const wanted = names.map((name) => safeZipName(name)).filter((name): name is string => Boolean(name));
      const selected: Array<{ safe: string; entry: JSZip.JSZipObject }> = [];
      zip.forEach((relative, entry) => {
        const safe = safeZipName(relative);
        if (!safe) return;
        const match = wanted.some((name) => safe === name.replace(/\/$/, '') || safe.startsWith(name.endsWith('/') ? name : `${name}/`));
        if (match) selected.push({ safe, entry });
      });
      const tops = new Map<string, string | null>();
      for (const item of selected) {
        if (this.cancel) throw new Error('Cancelled.');
        const top = item.safe.split('/')[0];
        if (!tops.has(top)) {
          const exists = await existsIn(dest, top);
          if (!exists) tops.set(top, top);
          else if (collision === 'skip') tops.set(top, null);
          else if (collision === 'overwrite') tops.set(top, top);
          else tops.set(top, await this.pickName(dest, top, 'rename'));
        }
        const planned = tops.get(top);
        if (!planned || item.entry.dir) {
          if (planned && item.entry.dir) {
            const rest = item.safe.slice(top.length).replace(/^\//, '');
            let folder = dest;
            const parts = [planned, ...rest.split('/').filter(Boolean)];
            for (const part of parts) folder = await folder.getDirectoryHandle(part, { create: true });
          }
          continue;
        }
        const rest = item.safe.slice(top.length).replace(/^\//, '');
        const parts = rest ? rest.split('/').filter(Boolean) : [];
        const fileName = parts.pop() || planned;
        let folder = dest;
        if (!rest) {
          folder = dest;
        } else {
          folder = await dest.getDirectoryHandle(planned, { create: true });
          for (const part of parts) folder = await folder.getDirectoryHandle(part, { create: true });
        }
        const bytes = await item.entry.async('uint8array');
        const created = await folder.getFileHandle(fileName, { create: true });
        const writable = await created.createWritable();
        await writable.write(bytes.slice().buffer);
        await writable.close();
      }
    } finally {
      this.end();
    }
  }

  async zipAdd(path: string, prefix: string, sources: string[]): Promise<void> {
    this.begin();
    try {
      const loaded = await this.zipFile(path);
      const lead = prefix.replace(/^\/+|\/+$/g, '');
      for (const source of sources) {
        if (this.cancel) throw new Error('Cancelled.');
        const file = await this.fileBytes(source);
        const name = safeZipName(lead ? `${lead}/${file.name}` : file.name);
        if (!name) throw new Error('That archive entry is not a safe path.');
        loaded.zip.file(name, file.bytes);
      }
      await this.writeZip(loaded.handle, loaded.zip);
    } finally {
      this.end();
    }
  }

  async zipRemove(path: string, names: string[]): Promise<void> {
    this.begin();
    try {
      const loaded = await this.zipFile(path);
      const wanted = names.map((name) => safeZipName(name)).filter((name): name is string => Boolean(name));
      const remove: string[] = [];
      loaded.zip.forEach((relative) => {
        const safe = safeZipName(relative);
        if (!safe) return;
        if (wanted.some((name) => safe === name || safe.startsWith(`${name}/`))) remove.push(relative);
      });
      for (const name of remove) loaded.zip.remove(name);
      await this.writeZip(loaded.handle, loaded.zip);
    } finally {
      this.end();
    }
  }

  private async writeZip(handle: FileSystemFileHandle, zip: JSZip): Promise<void> {
    const bytes = await zip.generateAsync({ type: 'uint8array' });
    if (bytes.byteLength > ZIP_CAP) throw new Error('Zip folders larger than 64 MB need the desktop app.');
    const writable = await handle.createWritable();
    await writable.write(bytes.slice().buffer);
    await writable.close();
  }

  private desktopOnly(path: string): void {
    const base = path.split(/[\\/]/).pop() || path;
    if (isMultiVolumeName(base)) throw new Error('Folio cannot open a multi-volume archive.');
    if (!archiveKind(base)) throw new Error('Folio cannot open this type.');
    if (!archiveOpensInBrowser(base)) throw new Error('This archive format is available in the Folio desktop app.');
  }

  private async archiveBytes(path: string): Promise<{ handle: FileSystemFileHandle; bytes: Uint8Array }> {
    this.desktopOnly(path);
    const parsed = parse(path);
    const parts = parsed.rel.split('/').filter(Boolean);
    const parent = await directoryAt(this.root(path).handle, parts.slice(0, -1).join('/'));
    const name = parts[parts.length - 1];
    const handle = await parent.getFileHandle(name);
    const file = await handle.getFile();
    if (file.size > ZIP_CAP) throw new Error('Zip folders larger than 64 MB need the desktop app.');
    return { handle, bytes: new Uint8Array(await file.arrayBuffer()) };
  }

  private async tarEntries(path: string): Promise<TarEntry[]> {
    const { bytes } = await this.archiveBytes(path);
    const kind = archiveKind(path.split(/[\\/]/).pop() || path);
    const raw = kind === 'tar.gz' ? await gunzipBytes(bytes) : bytes;
    if (raw.byteLength > ZIP_CAP) throw new Error('Zip folders larger than 64 MB need the desktop app.');
    return parseTar(raw);
  }

  async archiveList(path: string): Promise<Array<{ name: string; directory: boolean; size: number }>> {
    const kind = archiveKind(path.split(/[\\/]/).pop() || path);
    if (kind === 'zip') return this.zipList(path);
    const entries = await this.tarEntries(path);
    return entries.map((entry) => ({ name: entry.name, directory: entry.directory, size: entry.bytes.byteLength }));
  }

  async archiveRead(path: string, name: string, maxBytes: number): Promise<Uint8Array> {
    const kind = archiveKind(path.split(/[\\/]/).pop() || path);
    if (kind === 'zip') return this.zipRead(path, name, maxBytes);
    const wanted = safeZipName(name);
    if (!wanted) throw new Error('That archive entry is not a safe path.');
    const entry = (await this.tarEntries(path)).find((item) => safeZipName(item.name) === wanted && !item.directory);
    if (!entry) throw new Error('That archive entry is not there.');
    if (entry.bytes.byteLength > maxBytes) throw new Error('That file is larger than Folio can read here.');
    return entry.bytes;
  }

  async archiveExtract(path: string, names: string[], destDir: string, collision: DriveCollision, intoStem: boolean): Promise<void> {
    const base = path.split(/[\\/]/).pop() || path;
    let target = destDir;
    if (intoStem) {
      const stem = archiveFolderStem(base);
      const parent = await directoryAt(this.root(destDir).handle, parse(destDir).rel);
      const exists = await existsIn(parent, stem);
      if (exists && collision === 'fail') throw new Error(`DRIVE_CONFLICT:${stem}`);
      if (exists && collision === 'skip') return;
      let folderName = stem;
      if (exists && collision === 'rename') {
        const picked = await this.pickName(parent, stem, 'rename');
        if (!picked) throw new Error('That name is already there.');
        folderName = picked;
      }
      await parent.getDirectoryHandle(folderName, { create: true });
      target = joinPath(destDir, folderName);
    }
    const kind = archiveKind(base);
    if (kind === 'zip') {
      await this.zipExtract(path, names, target, collision);
      return;
    }
    this.begin();
    try {
      const entries = await this.tarEntries(path);
      const dest = await directoryAt(this.root(target).handle, parse(target).rel);
      const wanted = names.map((name) => safeZipName(name)).filter((name): name is string => Boolean(name));
      const selected = entries.filter((entry) => {
        const safe = safeZipName(entry.name);
        if (!safe) return false;
        if (!wanted.length) return true;
        return wanted.some((name) => safe === name.replace(/\/$/, '') || safe.startsWith(`${name.replace(/\/$/, '')}/`));
      });
      for (const entry of selected) {
        if (this.cancel) throw new Error('Cancelled.');
        const safe = safeZipName(entry.name);
        if (!safe) continue;
        const parts = safe.split('/').filter(Boolean);
        if (!parts.length) continue;
        if (entry.directory) {
          let folder = dest;
          for (const part of parts) folder = await folder.getDirectoryHandle(part, { create: true });
          continue;
        }
        const fileName = parts.pop() as string;
        let folder = dest;
        for (const part of parts) folder = await folder.getDirectoryHandle(part, { create: true });
        const created = await folder.getFileHandle(fileName, { create: true });
        const writable = await created.createWritable();
        await writable.write(entry.bytes.slice().buffer);
        await writable.close();
      }
    } finally {
      this.end();
    }
  }

  private async collectPack(path: string, entryName: string, out: TarEntry[], total: { bytes: number }): Promise<void> {
    const parsed = parse(path);
    const parts = parsed.rel.split('/').filter(Boolean);
    const handle = await walk(this.root(path).handle, parts);
    const safe = safeZipName(entryName);
    if (!safe) throw new Error('That archive entry is not a safe path.');
    if (handle.kind === 'directory') {
      out.push({ name: `${safe}/`, directory: true, bytes: new Uint8Array() });
      for await (const [childName] of handle.entries()) {
        if (this.cancel) throw new Error('Cancelled.');
        await this.collectPack(joinPath(path, childName), `${safe}/${childName}`, out, total);
      }
      return;
    }
    const file = await (handle as FileSystemFileHandle).getFile();
    total.bytes += file.size;
    if (total.bytes > ZIP_CAP) throw new Error('Zip folders larger than 64 MB need the desktop app.');
    out.push({ name: safe, directory: false, bytes: new Uint8Array(await file.arrayBuffer()) });
  }

  async archivePack(destPath: string, sources: string[]): Promise<void> {
    const base = destPath.split(/[\\/]/).pop() || destPath;
    if (isMultiVolumeName(base) || archiveKind(base) === 'rar') throw new Error('Folio cannot save a RAR archive. Choose 7z or zip.');
    if (!archiveOpensInBrowser(base)) throw new Error('This archive format is available in the Folio desktop app.');
    this.begin();
    try {
      const packed: TarEntry[] = [];
      const total = { bytes: 0 };
      for (const source of sources) {
        const name = source.split(/[\\/]/).pop() || 'file';
        await this.collectPack(source, name, packed, total);
      }
      let bytes = archiveKind(base) === 'tar' || archiveKind(base) === 'tar.gz'
        ? buildTar(packed)
        : await this.zipFromEntries(packed);
      if (archiveKind(base) === 'tar.gz') bytes = await gzipBytes(bytes);
      if (bytes.byteLength > ZIP_CAP) throw new Error('Zip folders larger than 64 MB need the desktop app.');
      const parsed = parse(destPath);
      const parts = parsed.rel.split('/').filter(Boolean);
      const parent = await directoryAt(this.root(destPath).handle, parts.slice(0, -1).join('/'));
      const handle = await parent.getFileHandle(parts[parts.length - 1], { create: true });
      const writable = await handle.createWritable();
      await writable.write(bytes.slice().buffer);
      await writable.close();
    } finally {
      this.end();
    }
  }

  private async zipFromEntries(entries: TarEntry[]): Promise<Uint8Array> {
    const zip = new JSZip();
    for (const entry of entries) {
      if (entry.directory) zip.folder(entry.name.replace(/\/$/, ''));
      else zip.file(entry.name, entry.bytes);
    }
    return zip.generateAsync({ type: 'uint8array' });
  }

  parent(path: string): string | null {
    return parentPath(path);
  }

  child(path: string, name: string): string {
    return joinPath(path, name);
  }

  async checksum(path: string): Promise<{ sha256: string; crc32: string; size: number }> {
    const bytes = await this.read(path, ZIP_CAP);
    const digest = await crypto.subtle.digest('SHA-256', bytes.slice().buffer);
    const sha256 = Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
    let crc = 0xffffffff;
    for (let i = 0; i < bytes.length; i += 1) {
      crc ^= bytes[i];
      for (let k = 0; k < 8; k += 1) {
        crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
      }
    }
    const crc32 = ((crc ^ 0xffffffff) >>> 0).toString(16).padStart(8, '0');
    return { sha256, crc32, size: bytes.length };
  }

  async batchRename(items: Array<[string, string]>): Promise<void> {
    for (const [src, nextName] of items) {
      await this.rename(src, nextName);
    }
  }

  async contentSearch(rootPath: string, query: string): Promise<Array<{ path: string; snippet: string }>> {
    const needle = query.trim().toLowerCase();
    if (!needle) return [];
    const results: Array<{ path: string; snippet: string }> = [];
    const root = this.root(rootPath);
    const parsed = parse(rootPath);
    const startDir = await directoryAt(root.handle, parsed.rel);

    const walk = async (dir: FileSystemDirectoryHandle, relPrefix: string) => {
      if (results.length >= 100) return;
      for await (const [name, handle] of dir.entries()) {
        if (results.length >= 100) break;
        const rel = relPrefix ? `${relPrefix}/${name}` : name;
        if (handle.kind === 'directory') {
          await walk(handle as FileSystemDirectoryHandle, rel);
        } else {
          const lower = name.toLowerCase();
          if (!/\.(txt|md|csv|tsv|html|htm|json|xml|rtf)$/.test(lower)) continue;
          const file = await (handle as FileSystemFileHandle).getFile();
          if (file.size > 4 * 1024 * 1024) continue;
          const text = await file.text();
          const idx = text.toLowerCase().indexOf(needle);
          if (idx >= 0) {
            const snippet = text.slice(Math.max(0, idx - 24), Math.min(text.length, idx + 60)).replace(/[\r\n]+/g, ' ').trim();
            results.push({ path: `bdrive:${parsed.id}:${rel}`, snippet });
          }
        }
      }
    };
    await walk(startDir, parsed.rel);
    return results;
  }
}

export const browserDrive = new BrowserDrive();
