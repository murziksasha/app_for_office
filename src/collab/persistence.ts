import { del, get, set } from 'idb-keyval';

export interface CollabPersistence {
  load(roomId: string): Promise<Uint8Array | null>;
  save(roomId: string, state: Uint8Array): Promise<void>;
  clear(roomId: string): Promise<void>;
}

const IDB_PREFIX = 'folio:collab:ydoc:';

/**
 * IndexedDB-backed Y.Doc persistence using idb-keyval so offline edits
 * survive reloads and merge conflict-free on reconnect.
 */
export class IdbCollabPersistence implements CollabPersistence {
  async load(roomId: string): Promise<Uint8Array | null> {
    try {
      const stored = await get<Uint8Array | ArrayBuffer | number[] | undefined>(
        `${IDB_PREFIX}${roomId}`
      );
      if (!stored) return null;
      if (stored instanceof Uint8Array) return stored;
      if (stored instanceof ArrayBuffer) return new Uint8Array(stored);
      if (Array.isArray(stored)) return new Uint8Array(stored);
      return null;
    } catch {
      return null;
    }
  }

  async save(roomId: string, state: Uint8Array): Promise<void> {
    try {
      await set(`${IDB_PREFIX}${roomId}`, new Uint8Array(state));
    } catch {
      // ignore persistence errors in restricted environments
    }
  }

  async clear(roomId: string): Promise<void> {
    try {
      await del(`${IDB_PREFIX}${roomId}`);
    } catch {
      // ignore
    }
  }
}

/** In-memory Y.Doc persistence for deterministic tests. */
export class MemoryCollabPersistence implements CollabPersistence {
  private map = new Map<string, Uint8Array>();

  async load(roomId: string): Promise<Uint8Array | null> {
    const val = this.map.get(roomId);
    return val ? new Uint8Array(val) : null;
  }

  async save(roomId: string, state: Uint8Array): Promise<void> {
    this.map.set(roomId, new Uint8Array(state));
  }

  async clear(roomId: string): Promise<void> {
    this.map.delete(roomId);
  }
}
