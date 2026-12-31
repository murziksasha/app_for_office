import { del, get, keys, set } from 'idb-keyval';
import { getPlatformAdapter, isDesktopPlatform, type RecoveryKind } from '../platform';
import { isRecoverySnapshot, type RecoverySnapshot } from './snapshot';

export interface SessionRecord {
  id: string;
  state: 'running' | 'clean';
  updatedAt: number;
}

export interface RecoveryStore {
  writeSnapshot(snapshot: RecoverySnapshot): Promise<void>;
  listSnapshots(): Promise<RecoverySnapshot[]>;
  deleteSnapshot(id: string): Promise<void>;
  writeSession(record: SessionRecord): Promise<void>;
  listSessions(): Promise<SessionRecord[]>;
  deleteSession(id: string): Promise<void>;
}

const IDB_SNAPSHOT_PREFIX = 'folio_recovery_snapshot_';
const IDB_SESSION_PREFIX = 'folio_recovery_session_';

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function isSessionRecord(value: unknown): value is SessionRecord {
  if (!value || typeof value !== 'object') return false;
  const v = value as Partial<SessionRecord>;
  return typeof v.id === 'string' && (v.state === 'running' || v.state === 'clean');
}

/** Browser: IndexedDB through idb-keyval. */
export class IndexedDbRecoveryStore implements RecoveryStore {
  private available(): boolean {
    return typeof indexedDB !== 'undefined';
  }

  async writeSnapshot(snapshot: RecoverySnapshot): Promise<void> {
    if (!this.available()) return;
    await set(IDB_SNAPSHOT_PREFIX + snapshot.id, JSON.parse(JSON.stringify(snapshot)));
  }

  async listSnapshots(): Promise<RecoverySnapshot[]> {
    if (!this.available()) return [];
    const out: RecoverySnapshot[] = [];
    for (const key of await keys()) {
      if (typeof key !== 'string' || !key.startsWith(IDB_SNAPSHOT_PREFIX)) continue;
      const value = await get(key);
      if (isRecoverySnapshot(value)) out.push(value);
    }
    return out;
  }

  async deleteSnapshot(id: string): Promise<void> {
    if (!this.available()) return;
    await del(IDB_SNAPSHOT_PREFIX + id);
  }

  async writeSession(record: SessionRecord): Promise<void> {
    if (!this.available()) return;
    await set(IDB_SESSION_PREFIX + record.id, { ...record });
  }

  async listSessions(): Promise<SessionRecord[]> {
    if (!this.available()) return [];
    const out: SessionRecord[] = [];
    for (const key of await keys()) {
      if (typeof key !== 'string' || !key.startsWith(IDB_SESSION_PREFIX)) continue;
      const value = await get(key);
      if (isSessionRecord(value)) out.push(value);
    }
    return out;
  }

  async deleteSession(id: string): Promise<void> {
    if (!this.available()) return;
    await del(IDB_SESSION_PREFIX + id);
  }
}

/** Desktop: JSON files in `<app data>/recovery`, written atomically by Rust. */
export class DesktopFileRecoveryStore implements RecoveryStore {
  private adapter() {
    return getPlatformAdapter();
  }

  private async list(kind: RecoveryKind): Promise<unknown[]> {
    const list = this.adapter().recoveryList;
    if (!list) return [];
    const rows = await list.call(this.adapter(), kind);
    return rows.map(parseJson);
  }

  async writeSnapshot(snapshot: RecoverySnapshot): Promise<void> {
    await this.adapter().recoveryWrite?.('snapshots', snapshot.id, JSON.stringify(snapshot));
  }

  async listSnapshots(): Promise<RecoverySnapshot[]> {
    return (await this.list('snapshots')).filter(isRecoverySnapshot);
  }

  async deleteSnapshot(id: string): Promise<void> {
    await this.adapter().recoveryDelete?.('snapshots', id);
  }

  async writeSession(record: SessionRecord): Promise<void> {
    await this.adapter().recoveryWrite?.('sessions', record.id, JSON.stringify(record));
  }

  async listSessions(): Promise<SessionRecord[]> {
    return (await this.list('sessions')).filter(isSessionRecord);
  }

  async deleteSession(id: string): Promise<void> {
    await this.adapter().recoveryDelete?.('sessions', id);
  }
}

/** In-memory store for tests. Serializes like the file store, so it catches non-JSON content. */
export class MemoryRecoveryStore implements RecoveryStore {
  snapshots = new Map<string, string>();
  sessions = new Map<string, string>();

  async writeSnapshot(snapshot: RecoverySnapshot): Promise<void> {
    this.snapshots.set(snapshot.id, JSON.stringify(snapshot));
  }
  async listSnapshots(): Promise<RecoverySnapshot[]> {
    return [...this.snapshots.values()].map(parseJson).filter(isRecoverySnapshot);
  }
  async deleteSnapshot(id: string): Promise<void> {
    this.snapshots.delete(id);
  }
  async writeSession(record: SessionRecord): Promise<void> {
    this.sessions.set(record.id, JSON.stringify(record));
  }
  async listSessions(): Promise<SessionRecord[]> {
    return [...this.sessions.values()].map(parseJson).filter(isSessionRecord);
  }
  async deleteSession(id: string): Promise<void> {
    this.sessions.delete(id);
  }
}

let overrideStore: RecoveryStore | null = null;
let cached: RecoveryStore | null = null;

export function setRecoveryStoreForTests(store: RecoveryStore | null): void {
  overrideStore = store;
}

export function getRecoveryStore(): RecoveryStore {
  if (overrideStore) return overrideStore;
  if (!cached) {
    const adapter = getPlatformAdapter();
    cached = isDesktopPlatform() && adapter.recoveryWrite ? new DesktopFileRecoveryStore() : new IndexedDbRecoveryStore();
  }
  return cached;
}
