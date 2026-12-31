import type { RecoverySnapshot } from './snapshot';
import type { SessionRecord } from './store';

/** A running session whose heartbeat is older than this is treated as crashed when locks are unavailable. */
export const HEARTBEAT_STALE_MS = 45_000;
export const HEARTBEAT_INTERVAL_MS = 10_000;

const LOCK_PREFIX = 'folio-recovery-session-';

/** Id of this window's session. Desktop windows use their Tauri label; browser tabs use sessionStorage. */
export function currentSessionId(): string {
  if (typeof window === 'undefined') return 'main';
  const params = new URLSearchParams(window.location.search);
  const detached = params.get('window');
  if (detached && /^[A-Za-z0-9_-]+$/.test(detached)) return detached;
  if ('__TAURI_INTERNALS__' in window) return 'main';
  try {
    let id = sessionStorage.getItem('folio_recovery_owner');
    if (!id) {
      id = `tab-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
      sessionStorage.setItem('folio_recovery_owner', id);
    }
    return id;
  } catch {
    return 'tab-unknown';
  }
}

export function isPresenterWindow(): boolean {
  return typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('mode') === 'presenter';
}

/**
 * Holds a Web Lock for the lifetime of this document. The browser releases it when the
 * document goes away (close, crash, reload), so another window can tell live sessions apart.
 */
export function holdSessionLock(id: string): boolean {
  const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
  if (!locks?.request) return false;
  void locks.request(LOCK_PREFIX + id, { mode: 'exclusive' }, () => new Promise<void>(() => {}));
  return true;
}

/** Ids of sessions that are alive right now, or null when the Web Locks API is unavailable. */
export async function liveSessionIds(): Promise<Set<string> | null> {
  const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
  if (!locks?.query) return null;
  try {
    const state = await locks.query();
    const ids = new Set<string>();
    for (const lock of state.held || []) {
      if (lock.name?.startsWith(LOCK_PREFIX)) ids.add(lock.name.slice(LOCK_PREFIX.length));
    }
    return ids;
  } catch {
    return null;
  }
}

export interface UncleanInput {
  selfId: string;
  sessions: SessionRecord[];
  /** Live sessions, or null when unknown (then heartbeats decide). */
  live: Set<string> | null;
  now: number;
  staleMs?: number;
}

export interface UncleanResult {
  /** True when a previous run of this app ended without a clean shutdown. */
  unclean: boolean;
  /** Session ids that ended uncleanly (includes this id when it was reloaded after a crash). */
  deadOwners: Set<string>;
  /** Session ids that belong to windows still open. */
  liveOwners: Set<string>;
}

export function detectUncleanShutdown(input: UncleanInput): UncleanResult {
  const staleMs = input.staleMs ?? HEARTBEAT_STALE_MS;
  const deadOwners = new Set<string>();
  const liveOwners = new Set<string>();
  for (const session of input.sessions) {
    if (session.state === 'clean') continue;
    if (session.id !== input.selfId) {
      const alive = input.live ? input.live.has(session.id) : input.now - session.updatedAt < staleMs;
      if (alive) {
        liveOwners.add(session.id);
        continue;
      }
    }
    deadOwners.add(session.id);
  }
  return { unclean: deadOwners.size > 0, deadOwners, liveOwners };
}

export interface RecoverableInput {
  snapshots: RecoverySnapshot[];
  detection: UncleanResult;
  /** Sessions known to the store, to tell "owner crashed" from "owner record missing". */
  sessions: SessionRecord[];
  /** Ids of tabs open in this window right now. */
  openTabIds: Set<string>;
  /** Include older IndexedDB drafts (they predate session tracking). */
  legacyDrafts?: RecoverySnapshot[];
}

/**
 * Snapshots worth offering after startup. Snapshots of windows that are still open are left
 * alone. When the previous shutdown was clean, nothing is offered.
 */
export function recoverableSnapshots(input: RecoverableInput): RecoverySnapshot[] {
  const known = new Map(input.sessions.map((s) => [s.id, s]));
  const out: RecoverySnapshot[] = [];
  const seen = new Set<string>();
  for (const snap of input.snapshots) {
    if (input.openTabIds.has(snap.id) || seen.has(snap.id)) continue;
    if (input.detection.liveOwners.has(snap.owner)) continue;
    const owner = known.get(snap.owner);
    const ownerCrashed = input.detection.deadOwners.has(snap.owner);
    const ownerGone = !owner;
    if (!ownerCrashed && !ownerGone) continue;
    seen.add(snap.id);
    out.push(snap);
  }
  if (input.detection.unclean || input.sessions.length === 0) {
    for (const draft of input.legacyDrafts || []) {
      if (input.openTabIds.has(draft.id) || seen.has(draft.id)) continue;
      seen.add(draft.id);
      out.push(draft);
    }
  }
  return out.sort((a, b) => b.updatedAt - a.updatedAt);
}
