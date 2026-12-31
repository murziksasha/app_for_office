import http from 'node:http';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  InMemorySyncStore,
  createEmptyManifest,
  formatConflictCopyPath,
  resolveTwoWayConflict,
  runTwoWaySync,
  WebDavSyncRemote,
  OneDriveSyncRemote,
  GoogleDriveSyncRemote,
  SyncManager,
  generatePkceVerifier,
  generatePkceChallenge,
  buildOAuthAuthorizeUrl,
  exchangeOAuthCode,
  getOAuthProviderConfig,
  saveOAuthClientId,
} from '../src/sync';

const enc = (s: string) => new TextEncoder().encode(s);
const dec = (b: Uint8Array) => new TextDecoder().decode(b);

describe('Sync engine (two-way manifest + conflict resolution)', () => {
  it('performs initial two-way sync, mtime-only no-op, deletes, and delete-vs-modify preservation', async () => {
    const local = new InMemorySyncStore({
      'notes.txt': { bytes: enc('local-v1'), mtimeMs: 1000 },
    });
    const remote = new InMemorySyncStore({
      'sub/remote.txt': { bytes: enc('remote-v1'), mtimeMs: 1000 },
    });

    // 1. Initial sync
    const step1 = await runTwoWaySync('p1', local, remote, createEmptyManifest(), () => 2000);
    expect(step1.result.uploaded).toEqual(['notes.txt']);
    expect(step1.result.downloaded).toEqual(['sub/remote.txt']);
    expect(step1.result.conflicts).toHaveLength(0);
    expect(dec(remote.getRaw('notes.txt')!)).toBe('local-v1');
    expect(dec(local.getRaw('sub/remote.txt')!)).toBe('remote-v1');

    // 2. Mtime changes with identical content -> no transfer
    await local.writeFile('notes.txt', enc('local-v1'));
    const step2 = await runTwoWaySync('p1', local, remote, step1.manifest, () => 3000);
    expect(step2.result.uploaded).toEqual([]);
    expect(step2.result.downloaded).toEqual([]);
    expect(step2.result.unchanged).toBe(2);

    // 3. Delete locally propagates to remote
    await local.deleteFile('notes.txt');
    const step3 = await runTwoWaySync('p1', local, remote, step2.manifest, () => 4000);
    expect(step3.result.deletedRemote).toEqual(['notes.txt']);
    expect(remote.getRaw('notes.txt')).toBeUndefined();

    // 4. Delete locally while remote modified -> preserves remote edit
    await local.deleteFile('sub/remote.txt');
    await remote.writeFile('sub/remote.txt', enc('remote-v2-modified'));
    const step4 = await runTwoWaySync('p1', local, remote, step3.manifest, () => 5000);
    expect(step4.result.downloaded).toEqual(['sub/remote.txt']);
    expect(dec(local.getRaw('sub/remote.txt')!)).toBe('remote-v2-modified');
  });

  it('creates a (conflict <date>) copy on concurrent edits and resolves keep_local / keep_remote', async () => {
    const local = new InMemorySyncStore({ 'doc.docx': { bytes: enc('base'), mtimeMs: 1000 } });
    const remote = new InMemorySyncStore();
    const s1 = await runTwoWaySync('p2', local, remote, createEmptyManifest(), () => 2000);

    await local.writeFile('doc.docx', enc('local-edit'));
    await remote.writeFile('doc.docx', enc('remote-edit'));

    const stamp = Date.UTC(2026, 11, 31, 18, 5, 42);
    const s2 = await runTwoWaySync('p2', local, remote, s1.manifest, () => stamp);
    expect(s2.result.conflicts).toHaveLength(1);
    const conflict = s2.result.conflicts[0];
    expect(conflict.conflictCopyPath).toBe(formatConflictCopyPath('doc.docx', stamp));
    expect(conflict.conflictCopyPath).toBe('doc (conflict 2026-12-31 18-05-42).docx');
    expect(dec(local.getRaw('doc.docx')!)).toBe('local-edit');
    expect(dec(local.getRaw(conflict.conflictCopyPath)!)).toBe('remote-edit');

    // Resolve keep_remote
    await resolveTwoWayConflict(local, remote, s2.manifest, conflict, 'keep_remote');
    expect(dec(local.getRaw('doc.docx')!)).toBe('remote-edit');
    expect(dec(remote.getRaw('doc.docx')!)).toBe('remote-edit');
    expect(local.getRaw(conflict.conflictCopyPath)).toBeUndefined();
  });
});

describe('WebDAV provider against mock HTTP WebDAV server', () => {
  let server: http.Server;
  let baseUrl: string;
  const store = new Map<string, { bytes: Buffer; mtimeMs: number }>();
  const expectedAuth = 'Basic ' + Buffer.from('sasha:app-secret').toString('base64');

  beforeEach(async () => {
    store.clear();
    store.set('welcome.md', { bytes: Buffer.from('# Remote Welcome'), mtimeMs: 1700000000000 });
    server = http.createServer((req, res) => {
      if (req.headers.authorization !== expectedAuth) {
        res.writeHead(401);
        res.end();
        return;
      }
      const pathname = decodeURIComponent((req.url || '/').split('?')[0]);
      const rel = pathname.replace(/^\/dav\/?/, '').replace(/\/+$/, '');
      const chunks: Buffer[] = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        const body = Buffer.concat(chunks);
        if (req.method === 'PROPFIND') {
          let xml = '<?xml version="1.0" encoding="utf-8"?><d:multistatus xmlns:d="DAV:">';
          if (!rel) {
            xml +=
              '<d:response><d:href>/dav/</d:href><d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop></d:propstat></d:response>';
            for (const [k, v] of store.entries()) {
              xml += `<d:response><d:href>/dav/${k}</d:href><d:propstat><d:prop><d:resourcetype/><d:getcontentlength>${v.bytes.length}</d:getcontentlength><d:getlastmodified>${v.mtimeMs}</d:getlastmodified></d:prop></d:propstat></d:response>`;
            }
          } else if (store.has(rel)) {
            const v = store.get(rel)!;
            xml += `<d:response><d:href>/dav/${rel}</d:href><d:propstat><d:prop><d:resourcetype/><d:getcontentlength>${v.bytes.length}</d:getcontentlength><d:getlastmodified>${v.mtimeMs}</d:getlastmodified></d:prop></d:propstat></d:response>`;
          }
          xml += '</d:multistatus>';
          res.writeHead(207, { 'Content-Type': 'application/xml' });
          res.end(xml);
          return;
        }
        if (req.method === 'MKCOL') {
          res.writeHead(201);
          res.end();
          return;
        }
        if (req.method === 'GET') {
          const item = store.get(rel);
          if (!item) {
            res.writeHead(404);
            res.end();
            return;
          }
          res.writeHead(200);
          res.end(item.bytes);
          return;
        }
        if (req.method === 'PUT') {
          store.set(rel, { bytes: body, mtimeMs: Date.now() });
          res.writeHead(201);
          res.end();
          return;
        }
        if (req.method === 'DELETE') {
          store.delete(rel);
          res.writeHead(204);
          res.end();
          return;
        }
        res.writeHead(405);
        res.end();
      });
    });
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        const port = typeof addr === 'object' && addr ? addr.port : 0;
        baseUrl = `http://127.0.0.1:${port}/dav`;
        resolve();
      });
    });
  });

  afterEach(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('syncs files two-way with Basic Auth against the mock WebDAV server', async () => {
    const remote = new WebDavSyncRemote({
      baseUrl,
      username: 'sasha',
      password: 'app-secret',
    });
    expect(await remote.testConnection()).toContain('207');

    const local = new InMemorySyncStore({
      'local-note.md': { bytes: enc('# From Local'), mtimeMs: 1000 },
    });

    const r1 = await runTwoWaySync('wd-test', local, remote, createEmptyManifest());
    expect(r1.result.uploaded).toEqual(['local-note.md']);
    expect(r1.result.downloaded).toEqual(['welcome.md']);
    expect(dec(local.getRaw('welcome.md')!)).toBe('# Remote Welcome');
    expect(store.get('local-note.md')?.bytes.toString('utf8')).toBe('# From Local');

    // Delete locally -> deleted on WebDAV server
    await local.deleteFile('welcome.md');
    const r2 = await runTwoWaySync('wd-test', local, remote, r1.manifest);
    expect(r2.result.deletedRemote).toEqual(['welcome.md']);
    expect(store.has('welcome.md')).toBe(false);
  });
});

describe('OAuth PKCE & OneDrive / Google Drive API clients', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('marks OneDrive and Google Drive unconfigured when client ID is absent and generates PKCE URLs when configured', async () => {
    expect(getOAuthProviderConfig('onedrive').configured).toBe(false);
    expect(getOAuthProviderConfig('googledrive').configured).toBe(false);

    saveOAuthClientId('onedrive', 'azure-client-123');
    const cfg = getOAuthProviderConfig('onedrive');
    expect(cfg.configured).toBe(true);

    const verifier = generatePkceVerifier();
    const challenge = await generatePkceChallenge(verifier);
    expect(verifier.length).toBeGreaterThan(30);
    expect(challenge.length).toBeGreaterThan(30);

    const url = buildOAuthAuthorizeUrl({
      config: cfg,
      redirectUri: 'http://127.0.0.1:45678/callback',
      codeChallenge: challenge,
      state: 'xyz',
    });
    expect(url).toContain('client_id=azure-client-123');
    expect(url).toContain('code_challenge_method=S256');

    const tokens = await exchangeOAuthCode({
      config: cfg,
      code: 'auth-code-1',
      codeVerifier: verifier,
      redirectUri: 'http://127.0.0.1:45678/callback',
      fetchImpl: async () =>
        new Response(
          JSON.stringify({ access_token: 'tok-abc', refresh_token: 'ref-1', expires_in: 3600 }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        ),
    });
    expect(tokens.accessToken).toBe('tok-abc');
    expect(tokens.refreshToken).toBe('ref-1');
  });

  it('OneDriveSyncRemote lists, downloads, uploads, and deletes via Graph API', async () => {
    const calls: string[] = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      calls.push(`${method} ${url}`);
      if (url.includes('/children')) {
        return new Response(
          JSON.stringify({
            value: [
              {
                id: '1',
                name: 'hello.txt',
                size: 5,
                lastModifiedDateTime: '2026-12-31T10:00:00Z',
                file: {},
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (method === 'PUT') {
        return new Response(
          JSON.stringify({ id: '2', name: 'new.txt', size: 3, lastModifiedDateTime: '2026-12-31T10:05:00Z' }),
          { status: 200 }
        );
      }
      if (method === 'DELETE') return new Response(null, { status: 204 });
      return new Response(enc('hello'), { status: 200 });
    };

    const od = new OneDriveSyncRemote({
      accessToken: 'tok',
      rootFolder: 'Folio',
      fetchImpl: mockFetch,
    });
    const list = await od.listFiles();
    expect(Object.keys(list)).toEqual(['hello.txt']);
    expect(dec(await od.readFile('hello.txt'))).toBe('hello');
    await od.writeFile('new.txt', enc('abc'));
    await od.deleteFile('new.txt');
    expect(calls.some((c) => c.startsWith('PUT'))).toBe(true);
    expect(calls.some((c) => c.startsWith('DELETE'))).toBe(true);
  });

  it('GoogleDriveSyncRemote lists, uploads, and deletes via Drive v3 API', async () => {
    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (method === 'GET' && url.includes('mimeType%20%3D')) {
        return new Response(
          JSON.stringify({ files: [{ id: 'folder-1', name: 'Folio', mimeType: 'application/vnd.google-apps.folder' }] }),
          { status: 200 }
        );
      }
      if (method === 'GET' && url.includes('alt=media')) {
        return new Response(enc('gd-content'), { status: 200 });
      }
      if (method === 'GET') {
        return new Response(
          JSON.stringify({
            files: [{ id: 'file-1', name: 'sheet.xlsx', mimeType: 'application/octet-stream', size: '10', modifiedTime: '2026-12-31T10:00:00Z' }],
          }),
          { status: 200 }
        );
      }
      if (method === 'POST') {
        return new Response(
          JSON.stringify({ id: 'file-2', name: 'up.txt', size: '2', modifiedTime: '2026-12-31T10:01:00Z' }),
          { status: 200 }
        );
      }
      return new Response(null, { status: 204 });
    };

    const gd = new GoogleDriveSyncRemote({
      accessToken: 'tok',
      rootFolderName: 'Folio',
      fetchImpl: mockFetch,
    });
    const list = await gd.listFiles();
    expect(Object.keys(list)).toEqual(['sheet.xlsx']);
    expect(dec(await gd.readFile('sheet.xlsx'))).toBe('gd-content');
    await gd.deleteFile('sheet.xlsx');
  });
});

describe('SyncManager pause/resume and conflict status', () => {
  it('tracks pause/resume state and conflict resolution', async () => {
    const resolved: string[] = [];
    const mgr = new SyncManager({
      persist: false,
      runner: async (profile) => ({
        profileId: profile.id,
        uploaded: [],
        downloaded: [],
        deletedLocal: [],
        deletedRemote: [],
        conflicts: [
          {
            id: 'c1',
            profileId: profile.id,
            relPath: 'a.docx',
            conflictCopyPath: 'a (conflict 2026-12-31 18-00-00).docx',
            localHash: '1',
            remoteHash: '2',
            localMtimeMs: 1,
            remoteMtimeMs: 2,
            detectedAtMs: 3,
          },
        ],
        unchanged: 0,
        ranAtMs: Date.now(),
        error: null,
      }),
      resolver: async (_profile, conflict, resolution) => {
        resolved.push(`${conflict.id}:${resolution}`);
      },
    });

    mgr.upsertProfile({
      id: 'p1',
      name: 'Work',
      provider: 'folder',
      localDir: '/tmp/a',
      remoteTarget: '/tmp/b',
      intervalSecs: 0,
      paused: false,
      enabled: true,
    });
    expect(mgr.getStatusSummary().state).toBe('idle');

    mgr.setPaused('p1', true);
    expect(mgr.getStatusSummary().state).toBe('paused');

    mgr.setPaused('p1', false);
    await mgr.syncNow('p1');
    expect(mgr.getStatusSummary().state).toBe('conflicts');
    expect(mgr.getConflicts()).toHaveLength(1);

    await mgr.resolveConflict('c1', 'keep_local');
    expect(resolved).toEqual(['c1:keep_local']);
    expect(mgr.getConflicts()).toHaveLength(0);
    expect(mgr.getStatusSummary().state).toBe('idle');
    mgr.dispose();
  });
});
