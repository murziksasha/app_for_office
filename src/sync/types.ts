export type SyncProviderKind = 'folder' | 'webdav' | 'onedrive' | 'googledrive';

export interface SyncProfile {
  id: string;
  name: string;
  provider: SyncProviderKind;
  localDir: string;
  remoteTarget: string;
  username?: string;
  /** Background sync interval in seconds (0 = manual only). */
  intervalSecs: number;
  paused: boolean;
  enabled: boolean;
}

export interface ManifestEntry {
  relPath: string;
  localMtimeMs: number;
  localSize: number;
  remoteMtimeMs: number;
  remoteSize: number;
  hash: string;
}

export interface SyncManifest {
  version: number;
  entries: Record<string, ManifestEntry>;
}

export interface SyncConflict {
  id: string;
  profileId: string;
  relPath: string;
  conflictCopyPath: string;
  localHash: string;
  remoteHash: string;
  localMtimeMs: number;
  remoteMtimeMs: number;
  detectedAtMs: number;
}

export type SyncConflictResolution = 'keep_local' | 'keep_remote' | 'keep_both';

export interface SyncRunResult {
  profileId: string;
  uploaded: string[];
  downloaded: string[];
  deletedLocal: string[];
  deletedRemote: string[];
  conflicts: SyncConflict[];
  unchanged: number;
  ranAtMs: number;
  error?: string | null;
}

export type SyncStateKind = 'idle' | 'syncing' | 'paused' | 'conflicts' | 'error';

export interface SyncStatusSummary {
  state: SyncStateKind;
  activeProfiles: number;
  pausedProfiles: number;
  conflictCount: number;
  lastRunAtMs: number | null;
  lastError: string | null;
}

export interface SyncFileMeta {
  mtimeMs: number;
  size: number;
}

export interface SyncRemote {
  listFiles(): Promise<Record<string, SyncFileMeta>>;
  readFile(relPath: string): Promise<Uint8Array>;
  writeFile(relPath: string, bytes: Uint8Array): Promise<SyncFileMeta>;
  deleteFile(relPath: string): Promise<void>;
}

export interface SyncLocalStore {
  listFiles(): Promise<Record<string, SyncFileMeta>>;
  readFile(relPath: string): Promise<Uint8Array>;
  writeFile(relPath: string, bytes: Uint8Array): Promise<SyncFileMeta>;
  deleteFile(relPath: string): Promise<void>;
}

export interface OAuthTokenSet {
  accessToken: string;
  refreshToken?: string;
  expiresAtMs: number;
  tokenType: string;
  scope?: string;
}

export interface OAuthProviderConfig {
  provider: 'onedrive' | 'googledrive';
  clientId: string;
  authorizeUrl: string;
  tokenUrl: string;
  scopes: string[];
  configured: boolean;
}
