import type { SyncFileMeta, SyncRemote } from './types';
import { shouldIgnoreSyncPath } from './manifest';

export interface OneDriveRemoteOptions {
  accessToken: string;
  /** Remote folder path under OneDrive root, e.g. "Documents/Folio". */
  rootFolder: string;
  fetchImpl?: typeof fetch;
  graphBaseUrl?: string;
}

interface GraphDriveItem {
  id: string;
  name: string;
  size?: number;
  lastModifiedDateTime?: string;
  folder?: Record<string, unknown>;
  file?: Record<string, unknown>;
}

export class OneDriveSyncRemote implements SyncRemote {
  private readonly token: string;
  private readonly rootFolder: string;
  private readonly fetchFn: typeof fetch;
  private readonly graphBase: string;

  constructor(options: OneDriveRemoteOptions) {
    this.token = options.accessToken;
    this.rootFolder = options.rootFolder.replace(/^\/+|\/+$/g, '');
    this.fetchFn = options.fetchImpl ?? fetch;
    this.graphBase = (options.graphBaseUrl ?? 'https://graph.microsoft.com/v1.0').replace(/\/+$/, '');
  }

  private headers(extra?: Record<string, string>): Record<string, string> {
    return {
      Authorization: `Bearer ${this.token}`,
      ...extra,
    };
  }

  private fullPath(relPath: string): string {
    const clean = relPath.replace(/^\/+|\/+$/g, '');
    if (!this.rootFolder) return clean;
    if (!clean) return this.rootFolder;
    return `${this.rootFolder}/${clean}`;
  }

  private itemEndpoint(relPath: string, suffix: string): string {
    const fp = this.fullPath(relPath);
    if (!fp) {
      return `${this.graphBase}/me/drive/root${suffix}`;
    }
    const encoded = fp
      .split('/')
      .map((s) => encodeURIComponent(s))
      .join('/');
    return `${this.graphBase}/me/drive/root:/${encoded}:${suffix}`;
  }

  private async listFolder(relDir: string, out: Record<string, SyncFileMeta>): Promise<void> {
    let url: string | null = this.itemEndpoint(relDir, '/children?$select=id,name,size,lastModifiedDateTime,folder,file');
    while (url) {
      const res = await this.fetchFn(url, { headers: this.headers() });
      if (res.status === 404) return;
      if (!res.ok) {
        throw new Error(`OneDrive list failed (HTTP ${res.status})`);
      }
      const data = (await res.json()) as { value?: GraphDriveItem[]; '@odata.nextLink'?: string };
      for (const item of data.value ?? []) {
        const rel = relDir ? `${relDir}/${item.name}` : item.name;
        if (shouldIgnoreSyncPath(rel)) continue;
        if (item.folder) {
          await this.listFolder(rel, out);
        } else if (item.file) {
          out[rel] = {
            mtimeMs: item.lastModifiedDateTime ? Date.parse(item.lastModifiedDateTime) || 0 : 0,
            size: item.size ?? 0,
          };
        }
      }
      url = data['@odata.nextLink'] ?? null;
    }
  }

  async listFiles(): Promise<Record<string, SyncFileMeta>> {
    const out: Record<string, SyncFileMeta> = {};
    await this.listFolder('', out);
    return out;
  }

  async readFile(relPath: string): Promise<Uint8Array> {
    const res = await this.fetchFn(this.itemEndpoint(relPath, '/content'), {
      headers: this.headers(),
    });
    if (!res.ok) {
      throw new Error(`OneDrive download '${relPath}' failed (HTTP ${res.status})`);
    }
    return new Uint8Array(await res.arrayBuffer());
  }

  async writeFile(relPath: string, bytes: Uint8Array): Promise<SyncFileMeta> {
    const bodyCopy = new Uint8Array(bytes.byteLength);
    bodyCopy.set(bytes);
    const res = await this.fetchFn(this.itemEndpoint(relPath, '/content'), {
      method: 'PUT',
      headers: this.headers({ 'Content-Type': 'application/octet-stream' }),
      body: bodyCopy,
    });
    if (!res.ok) {
      throw new Error(`OneDrive upload '${relPath}' failed (HTTP ${res.status})`);
    }
    const item = (await res.json()) as GraphDriveItem;
    return {
      mtimeMs: item.lastModifiedDateTime ? Date.parse(item.lastModifiedDateTime) || Date.now() : Date.now(),
      size: item.size ?? bytes.byteLength,
    };
  }

  async deleteFile(relPath: string): Promise<void> {
    const res = await this.fetchFn(this.itemEndpoint(relPath, ''), {
      method: 'DELETE',
      headers: this.headers(),
    });
    if (!res.ok && res.status !== 404) {
      throw new Error(`OneDrive delete '${relPath}' failed (HTTP ${res.status})`);
    }
  }
}
