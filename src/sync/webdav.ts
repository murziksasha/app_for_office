import { XMLParser } from 'fast-xml-parser';
import type { SyncFileMeta, SyncRemote } from './types';
import { shouldIgnoreSyncPath } from './manifest';

export interface WebDavOptions {
  baseUrl: string;
  username?: string;
  password?: string;
  fetchImpl?: typeof fetch;
}

const xmlParser = new XMLParser({
  ignoreAttributes: true,
  removeNSPrefix: true,
  trimValues: true,
});

function toBasicAuth(username?: string, password?: string): string | null {
  if (!username) return null;
  const raw = `${username}:${password ?? ''}`;
  if (typeof btoa === 'function') {
    return `Basic ${btoa(unescape(encodeURIComponent(raw)))}`;
  }
  return `Basic ${Buffer.from(raw, 'utf8').toString('base64')}`;
}

function encodeRelPath(relPath: string): string {
  return relPath
    .split('/')
    .filter(Boolean)
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

function parseLastModified(raw: unknown): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return raw < 10_000_000_000 ? raw * 1000 : raw;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (/^\d+$/.test(trimmed)) {
      const n = Number(trimmed);
      return n < 10_000_000_000 ? n * 1000 : n;
    }
    const parsed = Date.parse(trimmed);
    if (!Number.isNaN(parsed)) return parsed;
  }
  return 0;
}

interface ParsedDavEntry {
  relPath: string;
  isCollection: boolean;
  size: number;
  mtimeMs: number;
}

export function parseWebDavMultistatus(xml: string, basePath: string): ParsedDavEntry[] {
  const parsed = xmlParser.parse(xml) as Record<string, any>;
  const ms = parsed?.multistatus;
  if (!ms) return [];
  const responses = Array.isArray(ms.response)
    ? ms.response
    : ms.response
      ? [ms.response]
      : [];

  const normBase = basePath.replace(/\/+$/, '');
  const out: ParsedDavEntry[] = [];

  for (const resp of responses) {
    const hrefRaw = String(resp?.href ?? '');
    let pathname = hrefRaw;
    try {
      if (hrefRaw.startsWith('http://') || hrefRaw.startsWith('https://')) {
        pathname = new URL(hrefRaw).pathname;
      }
    } catch {
      // keep raw
    }
    let decoded = pathname;
    try {
      decoded = decodeURIComponent(pathname);
    } catch {
      // keep undecoded
    }
    const stripped =
      normBase && decoded.startsWith(normBase) ? decoded.slice(normBase.length) : decoded;
    const relPath = stripped.replace(/^\/+|\/+$/g, '');

    const propstat = Array.isArray(resp?.propstat) ? resp.propstat[0] : resp?.propstat;
    const prop = propstat?.prop ?? {};
    const resourceType = prop?.resourcetype;
    const isCollection =
      Boolean(resourceType && typeof resourceType === 'object' && 'collection' in resourceType);
    const size = Number(prop?.getcontentlength ?? 0) || 0;
    const mtimeMs = parseLastModified(prop?.getlastmodified);

    out.push({ relPath, isCollection, size, mtimeMs });
  }
  return out;
}

export class WebDavSyncRemote implements SyncRemote {
  private readonly baseUrl: string;
  private readonly basePath: string;
  private readonly authHeader: string | null;
  private readonly fetchFn: typeof fetch;

  constructor(options: WebDavOptions) {
    this.baseUrl = options.baseUrl.trim().replace(/\/+$/, '');
    this.basePath = new URL(this.baseUrl).pathname.replace(/\/+$/, '');
    this.authHeader = toBasicAuth(options.username, options.password);
    this.fetchFn = options.fetchImpl ?? fetch;
  }

  private headers(extra?: Record<string, string>): Record<string, string> {
    const h: Record<string, string> = { ...extra };
    if (this.authHeader) {
      h['Authorization'] = this.authHeader;
    }
    return h;
  }

  private urlFor(relPath: string): string {
    if (!relPath) return `${this.baseUrl}/`;
    return `${this.baseUrl}/${encodeRelPath(relPath)}`;
  }

  async testConnection(): Promise<string> {
    const res = await this.fetchFn(this.urlFor(''), {
      method: 'PROPFIND',
      headers: this.headers({ Depth: '0' }),
    });
    if (res.status === 207 || res.status === 200 || res.status === 204) {
      return `Connected (HTTP ${res.status})`;
    }
    throw new Error(`WebDAV server returned HTTP ${res.status}`);
  }

  private async propfindDir(relDir: string, out: Record<string, SyncFileMeta>): Promise<void> {
    const body =
      '<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:"><d:prop><d:resourcetype/><d:getcontentlength/><d:getlastmodified/></d:prop></d:propfind>';
    const res = await this.fetchFn(this.urlFor(relDir), {
      method: 'PROPFIND',
      headers: this.headers({
        Depth: '1',
        'Content-Type': 'application/xml; charset=utf-8',
      }),
      body,
    });
    if (res.status === 404) return;
    if (res.status !== 207 && res.status !== 200) {
      throw new Error(`WebDAV PROPFIND '${relDir}' returned HTTP ${res.status}`);
    }
    const xml = await res.text();
    const entries = parseWebDavMultistatus(xml, this.basePath);
    const current = relDir.replace(/^\/+|\/+$/g, '');
    for (const entry of entries) {
      if (!entry.relPath || entry.relPath === current) continue;
      if (shouldIgnoreSyncPath(entry.relPath)) continue;
      if (entry.isCollection) {
        await this.propfindDir(entry.relPath, out);
      } else {
        out[entry.relPath] = { mtimeMs: entry.mtimeMs, size: entry.size };
      }
    }
  }

  private async ensureParentDirs(relPath: string): Promise<void> {
    const parts = relPath.split('/').filter(Boolean);
    if (parts.length <= 1) return;
    let prefix = '';
    for (let i = 0; i < parts.length - 1; i++) {
      prefix = prefix ? `${prefix}/${parts[i]}` : parts[i];
      const res = await this.fetchFn(this.urlFor(prefix), {
        method: 'MKCOL',
        headers: this.headers(),
      });
      if (![200, 201, 301, 302, 405].includes(res.status)) {
        throw new Error(`WebDAV MKCOL '${prefix}' returned HTTP ${res.status}`);
      }
    }
  }

  async listFiles(): Promise<Record<string, SyncFileMeta>> {
    const out: Record<string, SyncFileMeta> = {};
    await this.propfindDir('', out);
    return out;
  }

  async readFile(relPath: string): Promise<Uint8Array> {
    const res = await this.fetchFn(this.urlFor(relPath), {
      method: 'GET',
      headers: this.headers(),
    });
    if (!res.ok) {
      throw new Error(`WebDAV GET '${relPath}' returned HTTP ${res.status}`);
    }
    return new Uint8Array(await res.arrayBuffer());
  }

  async writeFile(relPath: string, bytes: Uint8Array): Promise<SyncFileMeta> {
    await this.ensureParentDirs(relPath);
    const bodyCopy = new Uint8Array(bytes.byteLength);
    bodyCopy.set(bytes);
    const res = await this.fetchFn(this.urlFor(relPath), {
      method: 'PUT',
      headers: this.headers({ 'Content-Type': 'application/octet-stream' }),
      body: bodyCopy,
    });
    if (!res.ok) {
      throw new Error(`WebDAV PUT '${relPath}' returned HTTP ${res.status}`);
    }
    try {
      const pf = await this.fetchFn(this.urlFor(relPath), {
        method: 'PROPFIND',
        headers: this.headers({ Depth: '0' }),
      });
      if (pf.ok || pf.status === 207) {
        const items = parseWebDavMultistatus(await pf.text(), this.basePath);
        if (items[0] && items[0].mtimeMs > 0) {
          return {
            mtimeMs: items[0].mtimeMs,
            size: items[0].size || bytes.byteLength,
          };
        }
      }
    } catch {
      // fall through
    }
    return { mtimeMs: Date.now(), size: bytes.byteLength };
  }

  async deleteFile(relPath: string): Promise<void> {
    const res = await this.fetchFn(this.urlFor(relPath), {
      method: 'DELETE',
      headers: this.headers(),
    });
    if (res.status !== 200 && res.status !== 204 && res.status !== 404) {
      throw new Error(`WebDAV DELETE '${relPath}' returned HTTP ${res.status}`);
    }
  }
}
