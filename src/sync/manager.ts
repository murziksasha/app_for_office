import { invoke } from '@tauri-apps/api/core';
import { isDesktopPlatform } from '../platform';
import type {
  SyncConflict,
  SyncConflictResolution,
  SyncProfile,
  SyncRunResult,
  SyncStatusSummary,
} from './types';
import { getOAuthProviderConfig } from './oauth';

const PROFILES_KEY = 'folio:sync:profiles';
const CONFLICTS_KEY = 'folio:sync:conflicts';

export type SyncListener = () => void;

export type SyncRunner = (profile: SyncProfile) => Promise<SyncRunResult>;
export type ConflictResolver = (
  profile: SyncProfile,
  conflict: SyncConflict,
  resolution: SyncConflictResolution
) => Promise<void>;

async function defaultDesktopRunner(profile: SyncProfile): Promise<SyncRunResult> {
  if (profile.provider === 'onedrive' || profile.provider === 'googledrive') {
    const cfg = getOAuthProviderConfig(profile.provider);
    if (!cfg.configured) {
      throw new Error(
        `OAuth Client ID is not configured for ${profile.provider}. See docs/sync.md.`
      );
    }
    throw new Error(
      `Sign in with ${profile.provider} first to authorize access before syncing.`
    );
  }
  if (!isDesktopPlatform()) {
    throw new Error('Folder and WebDAV local-disk sync require the Folio desktop app.');
  }
  return invoke<SyncRunResult>('folio_sync_run', {
    profile: {
      id: profile.id,
      name: profile.name,
      provider: profile.provider,
      localDir: profile.localDir,
      remoteTarget: profile.remoteTarget,
      username: profile.username ?? null,
      intervalSecs: profile.intervalSecs,
      paused: profile.paused,
      enabled: profile.enabled,
    },
    passwordOverride: null,
  });
}

async function defaultDesktopResolver(
  profile: SyncProfile,
  conflict: SyncConflict,
  resolution: SyncConflictResolution
): Promise<void> {
  if (!isDesktopPlatform()) return;
  await invoke<void>('folio_sync_resolve_conflict', {
    profile: {
      id: profile.id,
      name: profile.name,
      provider: profile.provider,
      localDir: profile.localDir,
      remoteTarget: profile.remoteTarget,
      username: profile.username ?? null,
      intervalSecs: profile.intervalSecs,
      paused: profile.paused,
      enabled: profile.enabled,
    },
    conflict,
    resolution,
    passwordOverride: null,
  });
}

export class SyncManager {
  private profiles: SyncProfile[] = [];
  private conflicts: SyncConflict[] = [];
  private runningIds = new Set<string>();
  private timers = new Map<string, ReturnType<typeof setInterval>>();
  private listeners = new Set<SyncListener>();
  private lastRunAtMs: number | null = null;
  private lastError: string | null = null;
  private lastResults = new Map<string, SyncRunResult>();
  private runner: SyncRunner;
  private resolver: ConflictResolver;
  private persist: boolean;

  constructor(options?: {
    runner?: SyncRunner;
    resolver?: ConflictResolver;
    persist?: boolean;
  }) {
    this.runner = options?.runner ?? defaultDesktopRunner;
    this.resolver = options?.resolver ?? defaultDesktopResolver;
    this.persist = options?.persist ?? true;
    if (this.persist) {
      this.loadFromStorage();
      this.rescheduleAll();
    }
  }

  private loadFromStorage(): void {
    try {
      const rawProfiles = localStorage.getItem(PROFILES_KEY);
      if (rawProfiles) {
        const parsed = JSON.parse(rawProfiles);
        if (Array.isArray(parsed)) this.profiles = parsed;
      }
      const rawConflicts = localStorage.getItem(CONFLICTS_KEY);
      if (rawConflicts) {
        const parsed = JSON.parse(rawConflicts);
        if (Array.isArray(parsed)) this.conflicts = parsed;
      }
    } catch {
      // ignore storage errors
    }
  }

  private saveToStorage(): void {
    if (!this.persist) return;
    try {
      localStorage.setItem(PROFILES_KEY, JSON.stringify(this.profiles));
      localStorage.setItem(CONFLICTS_KEY, JSON.stringify(this.conflicts));
    } catch {
      // ignore storage errors
    }
  }

  private notify(): void {
    for (const fn of this.listeners) {
      try {
        fn();
      } catch {
        // ignore listener errors
      }
    }
  }

  subscribe(listener: SyncListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  getProfiles(): SyncProfile[] {
    return this.profiles.map((p) => ({ ...p }));
  }

  getConflicts(): SyncConflict[] {
    return this.conflicts.map((c) => ({ ...c }));
  }

  getLastResult(profileId: string): SyncRunResult | undefined {
    return this.lastResults.get(profileId);
  }

  isRunning(profileId: string): boolean {
    return this.runningIds.has(profileId);
  }

  getStatusSummary(): SyncStatusSummary {
    const enabled = this.profiles.filter((p) => p.enabled);
    const paused = enabled.filter((p) => p.paused);
    const active = enabled.filter((p) => !p.paused);
    let state: SyncStatusSummary['state'] = 'idle';
    if (this.runningIds.size > 0) {
      state = 'syncing';
    } else if (this.conflicts.length > 0) {
      state = 'conflicts';
    } else if (this.lastError) {
      state = 'error';
    } else if (enabled.length > 0 && active.length === 0) {
      state = 'paused';
    }
    return {
      state,
      activeProfiles: active.length,
      pausedProfiles: paused.length,
      conflictCount: this.conflicts.length,
      lastRunAtMs: this.lastRunAtMs,
      lastError: this.lastError,
    };
  }

  upsertProfile(profile: SyncProfile): void {
    const idx = this.profiles.findIndex((p) => p.id === profile.id);
    if (idx >= 0) {
      this.profiles[idx] = { ...profile };
    } else {
      this.profiles.push({ ...profile });
    }
    this.saveToStorage();
    this.rescheduleProfile(profile);
    this.notify();
  }

  removeProfile(profileId: string): void {
    this.clearTimer(profileId);
    this.profiles = this.profiles.filter((p) => p.id !== profileId);
    this.conflicts = this.conflicts.filter((c) => c.profileId !== profileId);
    this.lastResults.delete(profileId);
    if (isDesktopPlatform()) {
      void invoke('folio_sync_delete_secret', { profileId }).catch(() => undefined);
    }
    this.saveToStorage();
    this.notify();
  }

  setPaused(profileId: string, paused: boolean): void {
    const p = this.profiles.find((item) => item.id === profileId);
    if (!p) return;
    p.paused = paused;
    this.saveToStorage();
    this.rescheduleProfile(p);
    this.notify();
  }

  pauseAll(): void {
    for (const p of this.profiles) {
      p.paused = true;
      this.clearTimer(p.id);
    }
    this.saveToStorage();
    this.notify();
  }

  resumeAll(): void {
    for (const p of this.profiles) {
      p.paused = false;
      this.rescheduleProfile(p);
    }
    this.saveToStorage();
    this.notify();
  }

  async syncNow(profileId: string): Promise<SyncRunResult | null> {
    const profile = this.profiles.find((p) => p.id === profileId);
    if (!profile || this.runningIds.has(profileId)) return null;

    this.runningIds.add(profileId);
    this.lastError = null;
    this.notify();
    try {
      const result = await this.runner(profile);
      this.lastRunAtMs = result.ranAtMs;
      this.lastResults.set(profileId, result);
      if (result.error) {
        this.lastError = result.error;
      }
      if (result.conflicts.length > 0) {
        for (const c of result.conflicts) {
          const exists = this.conflicts.some(
            (x) => x.profileId === c.profileId && x.conflictCopyPath === c.conflictCopyPath
          );
          if (!exists) this.conflicts.push(c);
        }
        this.saveToStorage();
      }
      return result;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.lastError = message;
      const errRes: SyncRunResult = {
        profileId,
        uploaded: [],
        downloaded: [],
        deletedLocal: [],
        deletedRemote: [],
        conflicts: [],
        unchanged: 0,
        ranAtMs: Date.now(),
        error: message,
      };
      this.lastResults.set(profileId, errRes);
      return errRes;
    } finally {
      this.runningIds.delete(profileId);
      this.notify();
    }
  }

  async resolveConflict(
    conflictId: string,
    resolution: SyncConflictResolution
  ): Promise<void> {
    const conflict = this.conflicts.find((c) => c.id === conflictId);
    if (!conflict) return;
    const profile = this.profiles.find((p) => p.id === conflict.profileId);
    if (profile) {
      await this.resolver(profile, conflict, resolution);
    }
    this.conflicts = this.conflicts.filter((c) => c.id !== conflictId);
    this.saveToStorage();
    this.notify();
  }

  async saveWebDavSecret(profileId: string, password: string): Promise<void> {
    if (!isDesktopPlatform()) return;
    await invoke<void>('folio_sync_save_secret', { profileId, password });
  }

  async testWebDavConnection(params: {
    url: string;
    username?: string;
    password?: string;
    profileId?: string;
  }): Promise<string> {
    if (!isDesktopPlatform()) {
      throw new Error('Desktop app required for OS keychain WebDAV connection test.');
    }
    return invoke<string>('folio_sync_test_webdav', {
      url: params.url,
      username: params.username ?? null,
      passwordOverride: params.password ?? null,
      profileId: params.profileId ?? null,
    });
  }

  private clearTimer(profileId: string): void {
    const existing = this.timers.get(profileId);
    if (existing !== undefined) {
      clearInterval(existing);
      this.timers.delete(profileId);
    }
  }

  private rescheduleProfile(profile: SyncProfile): void {
    this.clearTimer(profile.id);
    if (!profile.enabled || profile.paused || profile.intervalSecs <= 0) return;
    const ms = Math.max(5_000, profile.intervalSecs * 1000);
    const handle = setInterval(() => {
      void this.syncNow(profile.id);
    }, ms);
    this.timers.set(profile.id, handle);
  }

  private rescheduleAll(): void {
    for (const p of this.profiles) {
      this.rescheduleProfile(p);
    }
  }

  dispose(): void {
    for (const id of Array.from(this.timers.keys())) {
      this.clearTimer(id);
    }
    this.listeners.clear();
  }
}

export const syncManager = new SyncManager();
