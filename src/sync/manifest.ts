import type {
  SyncConflict,
  SyncConflictResolution,
  SyncFileMeta,
  SyncLocalStore,
  SyncManifest,
  SyncRemote,
  SyncRunResult,
} from './types';

export const SYNC_MANIFEST_VERSION = 1;

export function createEmptyManifest(): SyncManifest {
  return { version: SYNC_MANIFEST_VERSION, entries: {} };
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await crypto.subtle.digest('SHA-256', copy.buffer);
  const view = new Uint8Array(digest);
  let out = '';
  for (let i = 0; i < view.length; i++) {
    out += view[i].toString(16).padStart(2, '0');
  }
  return out;
}

export function formatConflictStamp(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}-${pad(d.getUTCMinutes())}-${pad(d.getUTCSeconds())}`;
}

export function formatConflictCopyPath(relPath: string, detectedAtMs: number): string {
  const stamp = formatConflictStamp(detectedAtMs);
  const slashIdx = relPath.lastIndexOf('/');
  const dir = slashIdx >= 0 ? relPath.slice(0, slashIdx) : '';
  const fileName = slashIdx >= 0 ? relPath.slice(slashIdx + 1) : relPath;
  const dotIdx = fileName.lastIndexOf('.');
  const conflictName =
    dotIdx > 0
      ? `${fileName.slice(0, dotIdx)} (conflict ${stamp})${fileName.slice(dotIdx)}`
      : `${fileName} (conflict ${stamp})`;
  return dir ? `${dir}/${conflictName}` : conflictName;
}

export function shouldIgnoreSyncPath(relPath: string): boolean {
  const parts = relPath.split('/');
  return parts.some(
    (name) =>
      name === '.git' ||
      name === '.DS_Store' ||
      name === 'Thumbs.db' ||
      name.startsWith('.folio-sync') ||
      name.startsWith('~$') ||
      name.endsWith('.tmp')
  );
}

export async function runTwoWaySync(
  profileId: string,
  local: SyncLocalStore,
  remote: SyncRemote,
  manifest: SyncManifest,
  nowMs: () => number = () => Date.now()
): Promise<{ result: SyncRunResult; manifest: SyncManifest }> {
  const nextManifest: SyncManifest = {
    version: SYNC_MANIFEST_VERSION,
    entries: { ...manifest.entries },
  };
  const localFiles = await local.listFiles();
  const remoteFiles = await remote.listFiles();

  const allPaths = new Set<string>([
    ...Object.keys(localFiles),
    ...Object.keys(remoteFiles),
    ...Object.keys(nextManifest.entries),
  ]);

  const uploaded: string[] = [];
  const downloaded: string[] = [];
  const deletedLocal: string[] = [];
  const deletedRemote: string[] = [];
  const conflicts: SyncConflict[] = [];
  let unchanged = 0;

  for (const relPath of Array.from(allPaths).sort()) {
    if (shouldIgnoreSyncPath(relPath)) continue;
    const lm = localFiles[relPath];
    const rm = remoteFiles[relPath];
    const prev = nextManifest.entries[relPath];

    if (lm && !rm && !prev) {
      const bytes = await local.readFile(relPath);
      const hash = await sha256Hex(bytes);
      const newRm = await remote.writeFile(relPath, bytes);
      nextManifest.entries[relPath] = {
        relPath,
        localMtimeMs: lm.mtimeMs,
        localSize: lm.size,
        remoteMtimeMs: newRm.mtimeMs,
        remoteSize: newRm.size,
        hash,
      };
      uploaded.push(relPath);
    } else if (!lm && rm && !prev) {
      const bytes = await remote.readFile(relPath);
      const hash = await sha256Hex(bytes);
      const newLm = await local.writeFile(relPath, bytes);
      nextManifest.entries[relPath] = {
        relPath,
        localMtimeMs: newLm.mtimeMs,
        localSize: newLm.size,
        remoteMtimeMs: rm.mtimeMs,
        remoteSize: rm.size,
        hash,
      };
      downloaded.push(relPath);
    } else if (lm && rm && !prev) {
      const localBytes = await local.readFile(relPath);
      const remoteBytes = await remote.readFile(relPath);
      const localHash = await sha256Hex(localBytes);
      const remoteHash = await sha256Hex(remoteBytes);
      if (localHash === remoteHash) {
        nextManifest.entries[relPath] = {
          relPath,
          localMtimeMs: lm.mtimeMs,
          localSize: lm.size,
          remoteMtimeMs: rm.mtimeMs,
          remoteSize: rm.size,
          hash: localHash,
        };
        unchanged++;
      } else {
        const detectedAt = nowMs();
        const conflictCopy = formatConflictCopyPath(relPath, detectedAt);
        const copyLm = await local.writeFile(conflictCopy, remoteBytes);
        const copyRm = await remote.writeFile(conflictCopy, remoteBytes);
        const updatedRm = await remote.writeFile(relPath, localBytes);
        nextManifest.entries[relPath] = {
          relPath,
          localMtimeMs: lm.mtimeMs,
          localSize: lm.size,
          remoteMtimeMs: updatedRm.mtimeMs,
          remoteSize: updatedRm.size,
          hash: localHash,
        };
        nextManifest.entries[conflictCopy] = {
          relPath: conflictCopy,
          localMtimeMs: copyLm.mtimeMs,
          localSize: copyLm.size,
          remoteMtimeMs: copyRm.mtimeMs,
          remoteSize: copyRm.size,
          hash: remoteHash,
        };
        conflicts.push({
          id: `${profileId}:${relPath}:${detectedAt}`,
          profileId,
          relPath,
          conflictCopyPath: conflictCopy,
          localHash,
          remoteHash,
          localMtimeMs: lm.mtimeMs,
          remoteMtimeMs: rm.mtimeMs,
          detectedAtMs: detectedAt,
        });
      }
    } else if (!lm && !rm && prev) {
      delete nextManifest.entries[relPath];
    } else if (!lm && rm && prev) {
      const remoteMetaChanged =
        rm.mtimeMs !== prev.remoteMtimeMs || rm.size !== prev.remoteSize;
      let remoteChanged = false;
      let remoteBytes: Uint8Array | null = null;
      let remoteHash = prev.hash;
      if (remoteMetaChanged) {
        remoteBytes = await remote.readFile(relPath);
        remoteHash = await sha256Hex(remoteBytes);
        remoteChanged = remoteHash !== prev.hash;
      }
      if (remoteChanged && remoteBytes) {
        const newLm = await local.writeFile(relPath, remoteBytes);
        nextManifest.entries[relPath] = {
          relPath,
          localMtimeMs: newLm.mtimeMs,
          localSize: newLm.size,
          remoteMtimeMs: rm.mtimeMs,
          remoteSize: rm.size,
          hash: remoteHash,
        };
        downloaded.push(relPath);
      } else {
        await remote.deleteFile(relPath);
        delete nextManifest.entries[relPath];
        deletedRemote.push(relPath);
      }
    } else if (lm && !rm && prev) {
      const localMetaChanged =
        lm.mtimeMs !== prev.localMtimeMs || lm.size !== prev.localSize;
      let localChanged = false;
      let localBytes: Uint8Array | null = null;
      let localHash = prev.hash;
      if (localMetaChanged) {
        localBytes = await local.readFile(relPath);
        localHash = await sha256Hex(localBytes);
        localChanged = localHash !== prev.hash;
      }
      if (localChanged && localBytes) {
        const newRm = await remote.writeFile(relPath, localBytes);
        nextManifest.entries[relPath] = {
          relPath,
          localMtimeMs: lm.mtimeMs,
          localSize: lm.size,
          remoteMtimeMs: newRm.mtimeMs,
          remoteSize: newRm.size,
          hash: localHash,
        };
        uploaded.push(relPath);
      } else {
        await local.deleteFile(relPath);
        delete nextManifest.entries[relPath];
        deletedLocal.push(relPath);
      }
    } else if (lm && rm && prev) {
      const localMetaChanged =
        lm.mtimeMs !== prev.localMtimeMs || lm.size !== prev.localSize;
      const remoteMetaChanged =
        rm.mtimeMs !== prev.remoteMtimeMs || rm.size !== prev.remoteSize;

      if (!localMetaChanged && !remoteMetaChanged) {
        unchanged++;
        continue;
      }

      let localChanged = false;
      let localBytes: Uint8Array | null = null;
      let localHash = prev.hash;
      if (localMetaChanged) {
        localBytes = await local.readFile(relPath);
        localHash = await sha256Hex(localBytes);
        localChanged = localHash !== prev.hash;
      }

      let remoteChanged = false;
      let remoteBytes: Uint8Array | null = null;
      let remoteHash = prev.hash;
      if (remoteMetaChanged) {
        remoteBytes = await remote.readFile(relPath);
        remoteHash = await sha256Hex(remoteBytes);
        remoteChanged = remoteHash !== prev.hash;
      }

      if (!localChanged && !remoteChanged) {
        nextManifest.entries[relPath] = {
          relPath,
          localMtimeMs: lm.mtimeMs,
          localSize: lm.size,
          remoteMtimeMs: rm.mtimeMs,
          remoteSize: rm.size,
          hash: prev.hash,
        };
        unchanged++;
      } else if (localChanged && !remoteChanged) {
        const bytes = localBytes ?? (await local.readFile(relPath));
        const newRm = await remote.writeFile(relPath, bytes);
        nextManifest.entries[relPath] = {
          relPath,
          localMtimeMs: lm.mtimeMs,
          localSize: lm.size,
          remoteMtimeMs: newRm.mtimeMs,
          remoteSize: newRm.size,
          hash: localHash,
        };
        uploaded.push(relPath);
      } else if (!localChanged && remoteChanged) {
        const bytes = remoteBytes ?? (await remote.readFile(relPath));
        const newLm = await local.writeFile(relPath, bytes);
        nextManifest.entries[relPath] = {
          relPath,
          localMtimeMs: newLm.mtimeMs,
          localSize: newLm.size,
          remoteMtimeMs: rm.mtimeMs,
          remoteSize: rm.size,
          hash: remoteHash,
        };
        downloaded.push(relPath);
      } else if (localHash === remoteHash) {
        nextManifest.entries[relPath] = {
          relPath,
          localMtimeMs: lm.mtimeMs,
          localSize: lm.size,
          remoteMtimeMs: rm.mtimeMs,
          remoteSize: rm.size,
          hash: localHash,
        };
        unchanged++;
      } else {
        const lBytes = localBytes ?? (await local.readFile(relPath));
        const rBytes = remoteBytes ?? (await remote.readFile(relPath));
        const detectedAt = nowMs();
        const conflictCopy = formatConflictCopyPath(relPath, detectedAt);
        const copyLm = await local.writeFile(conflictCopy, rBytes);
        const copyRm = await remote.writeFile(conflictCopy, rBytes);
        const updatedRm = await remote.writeFile(relPath, lBytes);
        nextManifest.entries[relPath] = {
          relPath,
          localMtimeMs: lm.mtimeMs,
          localSize: lm.size,
          remoteMtimeMs: updatedRm.mtimeMs,
          remoteSize: updatedRm.size,
          hash: localHash,
        };
        nextManifest.entries[conflictCopy] = {
          relPath: conflictCopy,
          localMtimeMs: copyLm.mtimeMs,
          localSize: copyLm.size,
          remoteMtimeMs: copyRm.mtimeMs,
          remoteSize: copyRm.size,
          hash: remoteHash,
        };
        conflicts.push({
          id: `${profileId}:${relPath}:${detectedAt}`,
          profileId,
          relPath,
          conflictCopyPath: conflictCopy,
          localHash,
          remoteHash,
          localMtimeMs: lm.mtimeMs,
          remoteMtimeMs: rm.mtimeMs,
          detectedAtMs: detectedAt,
        });
      }
    }
  }

  return {
    result: {
      profileId,
      uploaded,
      downloaded,
      deletedLocal,
      deletedRemote,
      conflicts,
      unchanged,
      ranAtMs: nowMs(),
      error: null,
    },
    manifest: nextManifest,
  };
}

export async function resolveTwoWayConflict(
  local: SyncLocalStore,
  remote: SyncRemote,
  manifest: SyncManifest,
  conflict: SyncConflict,
  resolution: SyncConflictResolution
): Promise<SyncManifest> {
  const next: SyncManifest = {
    version: manifest.version,
    entries: { ...manifest.entries },
  };
  if (resolution === 'keep_local') {
    await local.deleteFile(conflict.conflictCopyPath);
    await remote.deleteFile(conflict.conflictCopyPath).catch(() => undefined);
    delete next.entries[conflict.conflictCopyPath];
    const bytes = await local.readFile(conflict.relPath);
    const hash = await sha256Hex(bytes);
    const rm = await remote.writeFile(conflict.relPath, bytes);
    const lm = (await local.listFiles())[conflict.relPath] ?? {
      mtimeMs: Date.now(),
      size: bytes.byteLength,
    };
    next.entries[conflict.relPath] = {
      relPath: conflict.relPath,
      localMtimeMs: lm.mtimeMs,
      localSize: lm.size,
      remoteMtimeMs: rm.mtimeMs,
      remoteSize: rm.size,
      hash,
    };
  } else if (resolution === 'keep_remote') {
    let bytes: Uint8Array;
    try {
      bytes = await local.readFile(conflict.conflictCopyPath);
    } catch {
      bytes = await remote.readFile(conflict.conflictCopyPath);
    }
    const hash = await sha256Hex(bytes);
    const lm = await local.writeFile(conflict.relPath, bytes);
    const rm = await remote.writeFile(conflict.relPath, bytes);
    await local.deleteFile(conflict.conflictCopyPath);
    await remote.deleteFile(conflict.conflictCopyPath).catch(() => undefined);
    delete next.entries[conflict.conflictCopyPath];
    next.entries[conflict.relPath] = {
      relPath: conflict.relPath,
      localMtimeMs: lm.mtimeMs,
      localSize: lm.size,
      remoteMtimeMs: rm.mtimeMs,
      remoteSize: rm.size,
      hash,
    };
  }
  return next;
}

/** In-memory SyncLocalStore & SyncRemote implementation for browser fallback and tests. */
export class InMemorySyncStore implements SyncLocalStore, SyncRemote {
  private files = new Map<string, { bytes: Uint8Array; mtimeMs: number }>();

  constructor(initial?: Record<string, { bytes: Uint8Array; mtimeMs?: number }>) {
    if (initial) {
      for (const [k, v] of Object.entries(initial)) {
        this.files.set(k, {
          bytes: new Uint8Array(v.bytes),
          mtimeMs: v.mtimeMs ?? Date.now(),
        });
      }
    }
  }

  async listFiles(): Promise<Record<string, SyncFileMeta>> {
    const out: Record<string, SyncFileMeta> = {};
    for (const [k, v] of this.files.entries()) {
      out[k] = { mtimeMs: v.mtimeMs, size: v.bytes.byteLength };
    }
    return out;
  }

  async readFile(relPath: string): Promise<Uint8Array> {
    const item = this.files.get(relPath);
    if (!item) throw new Error(`File not found: ${relPath}`);
    return new Uint8Array(item.bytes);
  }

  async writeFile(relPath: string, bytes: Uint8Array): Promise<SyncFileMeta> {
    const mtimeMs = Date.now();
    this.files.set(relPath, { bytes: new Uint8Array(bytes), mtimeMs });
    return { mtimeMs, size: bytes.byteLength };
  }

  async deleteFile(relPath: string): Promise<void> {
    this.files.delete(relPath);
  }

  getRaw(relPath: string): Uint8Array | undefined {
    return this.files.get(relPath)?.bytes;
  }
}
