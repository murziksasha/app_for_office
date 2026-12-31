import type { SyncFileMeta, SyncRemote } from './types';
import { shouldIgnoreSyncPath } from './manifest';

export interface GoogleDriveRemoteOptions {
  accessToken: string;
  /** Folder name under Google Drive root (created on demand), e.g. "Folio". */
  rootFolderName: string;
  fetchImpl?: typeof fetch;
  apiBaseUrl?: string;
}

interface GDriveFile {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  modifiedTime?: string;
}

const FOLDER_MIME = 'application/vnd.google-apps.folder';

export class GoogleDriveSyncRemote implements SyncRemote {
  private readonly token: string;
  private readonly rootFolderName: string;
  private readonly fetchFn: typeof fetch;
  private readonly apiBase: string;
  private folderIdCache = new Map<string, string>();
  private fileIdCache = new Map<string, string>();

  constructor(options: GoogleDriveRemoteOptions) {
    this.token = options.accessToken;
    this.rootFolderName = options.rootFolderName.replace(/^\/+|\/+$/g, '') || 'Folio';
    this.fetchFn = options.fetchImpl ?? fetch;
    this.apiBase = (options.apiBaseUrl ?? 'https://www.googleapis.com').replace(/\/+$/, '');
  }

  private headers(extra?: Record<string, string>): Record<string, string> {
    return {
      Authorization: `Bearer ${this.token}`,
      ...extra,
    };
  }

  private async findChild(parentId: string, name: string, isFolder: boolean): Promise<GDriveFile | null> {
    const safeName = name.replace(/'/g, "\\'");
    const mimeClause = isFolder ? `mimeType = '${FOLDER_MIME}'` : `mimeType != '${FOLDER_MIME}'`;
    const q = `'${parentId}' in parents and name = '${safeName}' and ${mimeClause} and trashed = false`;
    const url = `${this.apiBase}/drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id,name,mimeType,size,modifiedTime)`;
    const res = await this.fetchFn(url, { headers: this.headers() });
    if (!res.ok) throw new Error(`Google Drive query failed (HTTP ${res.status})`);
    const data = (await res.json()) as { files?: GDriveFile[] };
    return data.files?.[0] ?? null;
  }

  private async ensureFolder(relDir: string): Promise<string> {
    const full = relDir ? `${this.rootFolderName}/${relDir}` : this.rootFolderName;
    const cached = this.folderIdCache.get(full);
    if (cached) return cached;

    let parentId = 'root';
    let prefix = '';
    for (const seg of full.split('/').filter(Boolean)) {
      prefix = prefix ? `${prefix}/${seg}` : seg;
      const hit = this.folderIdCache.get(prefix);
      if (hit) {
        parentId = hit;
        continue;
      }
      const existing = await this.findChild(parentId, seg, true);
      if (existing) {
        this.folderIdCache.set(prefix, existing.id);
        parentId = existing.id;
      } else {
        const res = await this.fetchFn(`${this.apiBase}/drive/v3/files`, {
          method: 'POST',
          headers: this.headers({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ name: seg, mimeType: FOLDER_MIME, parents: [parentId] }),
        });
        if (!res.ok) throw new Error(`Google Drive folder create failed (HTTP ${res.status})`);
        const created = (await res.json()) as GDriveFile;
        this.folderIdCache.set(prefix, created.id);
        parentId = created.id;
      }
    }
    return parentId;
  }

  private async walkFolder(folderId: string, relDir: string, out: Record<string, SyncFileMeta>): Promise<void> {
    let pageToken: string | undefined;
    do {
      const q = `'${folderId}' in parents and trashed = false`;
      let url = `${this.apiBase}/drive/v3/files?q=${encodeURIComponent(q)}&fields=nextPageToken,files(id,name,mimeType,size,modifiedTime)`;
      if (pageToken) url += `&pageToken=${encodeURIComponent(pageToken)}`;
      const res = await this.fetchFn(url, { headers: this.headers() });
      if (!res.ok) throw new Error(`Google Drive list failed (HTTP ${res.status})`);
      const data = (await res.json()) as { files?: GDriveFile[]; nextPageToken?: string };
      for (const f of data.files ?? []) {
        const rel = relDir ? `${relDir}/${f.name}` : f.name;
        if (shouldIgnoreSyncPath(rel)) continue;
        if (f.mimeType === FOLDER_MIME) {
          this.folderIdCache.set(`${this.rootFolderName}/${rel}`, f.id);
          await this.walkFolder(f.id, rel, out);
        } else {
          this.fileIdCache.set(rel, f.id);
          out[rel] = {
            mtimeMs: f.modifiedTime ? Date.parse(f.modifiedTime) || 0 : 0,
            size: Number(f.size ?? 0) || 0,
          };
        }
      }
      pageToken = data.nextPageToken;
    } while (pageToken);
  }

  async listFiles(): Promise<Record<string, SyncFileMeta>> {
    const rootId = await this.ensureFolder('');
    const out: Record<string, SyncFileMeta> = {};
    await this.walkFolder(rootId, '', out);
    return out;
  }

  private async resolveFileId(relPath: string): Promise<string | null> {
    const cached = this.fileIdCache.get(relPath);
    if (cached) return cached;
    const idx = relPath.lastIndexOf('/');
    const dir = idx >= 0 ? relPath.slice(0, idx) : '';
    const name = idx >= 0 ? relPath.slice(idx + 1) : relPath;
    const parentId = await this.ensureFolder(dir);
    const found = await this.findChild(parentId, name, false);
    if (found) {
      this.fileIdCache.set(relPath, found.id);
      return found.id;
    }
    return null;
  }

  async readFile(relPath: string): Promise<Uint8Array> {
    const id = await this.resolveFileId(relPath);
    if (!id) throw new Error(`Google Drive file not found: ${relPath}`);
    const res = await this.fetchFn(`${this.apiBase}/drive/v3/files/${encodeURIComponent(id)}?alt=media`, {
      headers: this.headers(),
    });
    if (!res.ok) throw new Error(`Google Drive download '${relPath}' failed (HTTP ${res.status})`);
    return new Uint8Array(await res.arrayBuffer());
  }

  async writeFile(relPath: string, bytes: Uint8Array): Promise<SyncFileMeta> {
    const existingId = await this.resolveFileId(relPath);
    const bodyCopy = new Uint8Array(bytes.byteLength);
    bodyCopy.set(bytes);

    if (existingId) {
      const res = await this.fetchFn(
        `${this.apiBase}/upload/drive/v3/files/${encodeURIComponent(existingId)}?uploadType=media&fields=id,size,modifiedTime`,
        {
          method: 'PATCH',
          headers: this.headers({ 'Content-Type': 'application/octet-stream' }),
          body: bodyCopy,
        }
      );
      if (!res.ok) throw new Error(`Google Drive update '${relPath}' failed (HTTP ${res.status})`);
      const updated = (await res.json()) as GDriveFile;
      return {
        mtimeMs: updated.modifiedTime ? Date.parse(updated.modifiedTime) || Date.now() : Date.now(),
        size: Number(updated.size ?? bytes.byteLength) || bytes.byteLength,
      };
    }

    const idx = relPath.lastIndexOf('/');
    const dir = idx >= 0 ? relPath.slice(0, idx) : '';
    const name = idx >= 0 ? relPath.slice(idx + 1) : relPath;
    const parentId = await this.ensureFolder(dir);

    const boundary = 'folio_sync_boundary_2027';
    const metaJson = JSON.stringify({ name, parents: [parentId] });
    const enc = new TextEncoder();
    const part1 = enc.encode(
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metaJson}\r\n--${boundary}\r\nContent-Type: application/octet-stream\r\n\r\n`
    );
    const part2 = enc.encode(`\r\n--${boundary}--`);
    const combined = new Uint8Array(part1.length + bytes.length + part2.length);
    combined.set(part1, 0);
    combined.set(bytes, part1.length);
    combined.set(part2, part1.length + bytes.length);

    const res = await this.fetchFn(
      `${this.apiBase}/upload/drive/v3/files?uploadType=multipart&fields=id,size,modifiedTime`,
      {
        method: 'POST',
        headers: this.headers({ 'Content-Type': `multipart/related; boundary=${boundary}` }),
        body: combined,
      }
    );
    if (!res.ok) throw new Error(`Google Drive upload '${relPath}' failed (HTTP ${res.status})`);
    const created = (await res.json()) as GDriveFile;
    this.fileIdCache.set(relPath, created.id);
    return {
      mtimeMs: created.modifiedTime ? Date.parse(created.modifiedTime) || Date.now() : Date.now(),
      size: Number(created.size ?? bytes.byteLength) || bytes.byteLength,
    };
  }

  async deleteFile(relPath: string): Promise<void> {
    const id = await this.resolveFileId(relPath);
    if (!id) return;
    const res = await this.fetchFn(`${this.apiBase}/drive/v3/files/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: this.headers(),
    });
    if (!res.ok && res.status !== 404) {
      throw new Error(`Google Drive delete '${relPath}' failed (HTTP ${res.status})`);
    }
    this.fileIdCache.delete(relPath);
  }
}
