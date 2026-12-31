import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  Cloud,
  FolderSync,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Server,
  Trash2,
  X,
} from 'lucide-react';
import { syncManager } from './manager';
import { getOAuthProviderConfig, saveOAuthClientId } from './oauth';
import type {
  SyncConflict,
  SyncConflictResolution,
  SyncProfile,
  SyncProviderKind,
} from './types';
import { isDesktopPlatform } from '../platform';

interface SyncDialogProps {
  onClose: () => void;
}

function makeProfileId(): string {
  return `sync-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export const SyncDialog: React.FC<SyncDialogProps> = ({ onClose }) => {
  const { t } = useTranslation();
  const [profiles, setProfiles] = useState<SyncProfile[]>(() => syncManager.getProfiles());
  const [conflicts, setConflicts] = useState<SyncConflict[]>(() => syncManager.getConflicts());
  const [status, setStatus] = useState(() => syncManager.getStatusSummary());

  // New profile form state
  const [showAdd, setShowAdd] = useState(false);
  const [provider, setProvider] = useState<SyncProviderKind>('folder');
  const [name, setName] = useState('');
  const [localDir, setLocalDir] = useState('');
  const [remoteTarget, setRemoteTarget] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [intervalSecs, setIntervalSecs] = useState(60);
  const [testMsg, setTestMsg] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  // OAuth client ID configuration
  const [oneDriveClientId, setOneDriveClientId] = useState(
    () => getOAuthProviderConfig('onedrive').clientId
  );
  const [gDriveClientId, setGDriveClientId] = useState(
    () => getOAuthProviderConfig('googledrive').clientId
  );
  const [showOAuthConfig, setShowOAuthConfig] = useState(false);

  const oneDriveCfg = getOAuthProviderConfig('onedrive');
  const gDriveCfg = getOAuthProviderConfig('googledrive');

  useEffect(() => {
    const refresh = () => {
      setProfiles(syncManager.getProfiles());
      setConflicts(syncManager.getConflicts());
      setStatus(syncManager.getStatusSummary());
    };
    const unsub = syncManager.subscribe(refresh);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      unsub();
      window.removeEventListener('keydown', onKey, true);
    };
  }, [onClose]);

  const isOAuthProvider = provider === 'onedrive' || provider === 'googledrive';
  const selectedOAuthConfigured =
    provider === 'onedrive'
      ? oneDriveCfg.configured
      : provider === 'googledrive'
        ? gDriveCfg.configured
        : true;

  const handleSaveProfile = async () => {
    setFormError(null);
    if (!name.trim() || !localDir.trim() || !remoteTarget.trim()) {
      setFormError(t('sync.validationRequired'));
      return;
    }
    if (isOAuthProvider && !selectedOAuthConfigured) {
      setFormError(t('sync.oauthMissingClientId'));
      return;
    }
    const id = makeProfileId();
    const profile: SyncProfile = {
      id,
      name: name.trim(),
      provider,
      localDir: localDir.trim(),
      remoteTarget: remoteTarget.trim(),
      username: provider === 'webdav' ? username.trim() || undefined : undefined,
      intervalSecs: Math.max(0, Number(intervalSecs) || 0),
      paused: false,
      enabled: true,
    };
    if (provider === 'webdav' && password.trim()) {
      try {
        await syncManager.saveWebDavSecret(id, password.trim());
      } catch (err) {
        setFormError(err instanceof Error ? err.message : String(err));
        return;
      }
    }
    syncManager.upsertProfile(profile);
    setName('');
    setLocalDir('');
    setRemoteTarget('');
    setUsername('');
    setPassword('');
    setTestMsg(null);
    setShowAdd(false);
  };

  const handleTestWebDav = async () => {
    setTestMsg(null);
    setFormError(null);
    if (!remoteTarget.trim()) {
      setFormError(t('sync.validationRequired'));
      return;
    }
    try {
      const msg = await syncManager.testWebDavConnection({
        url: remoteTarget.trim(),
        username: username.trim() || undefined,
        password: password.trim() || undefined,
      });
      setTestMsg(msg);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleResolve = async (conflictId: string, resolution: SyncConflictResolution) => {
    try {
      await syncManager.resolveConflict(conflictId, resolution);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleSaveOAuthIds = () => {
    saveOAuthClientId('onedrive', oneDriveClientId);
    saveOAuthClientId('googledrive', gDriveClientId);
    setShowOAuthConfig(false);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t('sync.title')}
      data-testid="sync-dialog"
      className="no-print"
      style={{
        position: 'fixed',
        inset: 0,
        backgroundColor: 'rgba(30, 32, 34, 0.45)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 1050,
        backdropFilter: 'blur(2px)',
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="animate-fade-in"
        style={{
          width: '620px',
          maxWidth: '94vw',
          maxHeight: '88vh',
          backgroundColor: 'var(--folio-panel)',
          borderRadius: 'var(--folio-radius-lg)',
          boxShadow: 'var(--folio-shadow-paper)',
          border: '1px solid var(--folio-border)',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
        }}
      >
        {/* Header */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '14px 18px',
            borderBottom: '1px solid var(--folio-border)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontWeight: 600 }}>
            <FolderSync size={18} style={{ color: 'var(--folio-teal)' }} />
            <span>{t('sync.title')}</span>
            <span
              data-testid="sync-status-badge"
              style={{
                fontSize: '11px',
                padding: '2px 8px',
                borderRadius: '999px',
                border: '1px solid var(--folio-border)',
                color:
                  status.state === 'conflicts' || status.state === 'error'
                    ? '#b91c1c'
                    : 'var(--folio-ink-muted)',
              }}
            >
              {t(`sync.state.${status.state}`)}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close')}
            style={{
              background: 'none',
              border: 'none',
              cursor: 'pointer',
              color: 'var(--folio-ink-muted)',
            }}
          >
            <X size={18} />
          </button>
        </div>

        {/* Body */}
        <div style={{ padding: '16px 18px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '14px' }}>
          {!isDesktopPlatform() && (
            <div
              style={{
                fontSize: '12px',
                padding: '8px 10px',
                borderRadius: '6px',
                backgroundColor: 'var(--folio-bg)',
                border: '1px solid var(--folio-border)',
                color: 'var(--folio-ink-muted)',
              }}
            >
              {t('sync.desktopNote')}
            </div>
          )}

          {/* Top actions */}
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
            <button
              type="button"
              data-testid="sync-add-profile-btn"
              onClick={() => setShowAdd((v) => !v)}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                padding: '6px 12px',
                borderRadius: '6px',
                border: 'none',
                backgroundColor: 'var(--folio-teal)',
                color: '#fff',
                fontSize: '12px',
                cursor: 'pointer',
              }}
            >
              <Plus size={14} />
              {t('sync.addProfile')}
            </button>
            {profiles.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={() => syncManager.pauseAll()}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '4px',
                    padding: '6px 10px',
                    borderRadius: '6px',
                    border: '1px solid var(--folio-border)',
                    background: 'var(--folio-bg)',
                    color: 'var(--folio-ink)',
                    fontSize: '12px',
                    cursor: 'pointer',
                  }}
                >
                  <Pause size={13} />
                  {t('sync.pauseAll')}
                </button>
                <button
                  type="button"
                  onClick={() => syncManager.resumeAll()}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '4px',
                    padding: '6px 10px',
                    borderRadius: '6px',
                    border: '1px solid var(--folio-border)',
                    background: 'var(--folio-bg)',
                    color: 'var(--folio-ink)',
                    fontSize: '12px',
                    cursor: 'pointer',
                  }}
                >
                  <Play size={13} />
                  {t('sync.resumeAll')}
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => setShowOAuthConfig((v) => !v)}
              style={{
                marginLeft: 'auto',
                padding: '6px 10px',
                borderRadius: '6px',
                border: '1px solid var(--folio-border)',
                background: 'var(--folio-bg)',
                color: 'var(--folio-ink-muted)',
                fontSize: '12px',
                cursor: 'pointer',
              }}
            >
              {t('sync.oauthSettings')}
            </button>
          </div>

          {/* OAuth Client ID settings */}
          {showOAuthConfig && (
            <div
              data-testid="sync-oauth-config"
              style={{
                padding: '12px',
                borderRadius: '8px',
                border: '1px solid var(--folio-border)',
                backgroundColor: 'var(--folio-bg)',
                display: 'flex',
                flexDirection: 'column',
                gap: '8px',
                fontSize: '12px',
              }}
            >
              <div style={{ fontWeight: 600 }}>{t('sync.oauthSettingsTitle')}</div>
              <div style={{ color: 'var(--folio-ink-muted)' }}>{t('sync.oauthSettingsHint')}</div>
              <label style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                <span>OneDrive Client ID (Azure App Registration)</span>
                <input
                  type="text"
                  value={oneDriveClientId}
                  onChange={(e) => setOneDriveClientId(e.target.value)}
                  placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
                  style={{ padding: '6px 8px', borderRadius: '4px', border: '1px solid var(--folio-border)' }}
                />
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                <span>Google Drive Client ID (Google Cloud OAuth)</span>
                <input
                  type="text"
                  value={gDriveClientId}
                  onChange={(e) => setGDriveClientId(e.target.value)}
                  placeholder="1234567890-xxxx.apps.googleusercontent.com"
                  style={{ padding: '6px 8px', borderRadius: '4px', border: '1px solid var(--folio-border)' }}
                />
              </label>
              <div>
                <button
                  type="button"
                  onClick={handleSaveOAuthIds}
                  style={{
                    padding: '5px 12px',
                    borderRadius: '6px',
                    border: 'none',
                    backgroundColor: 'var(--folio-teal)',
                    color: '#fff',
                    fontSize: '12px',
                    cursor: 'pointer',
                  }}
                >
                  {t('common.save')}
                </button>
              </div>
            </div>
          )}

          {/* Add profile form */}
          {showAdd && (
            <div
              data-testid="sync-add-form"
              style={{
                padding: '12px',
                borderRadius: '8px',
                border: '1px solid var(--folio-border)',
                backgroundColor: 'var(--folio-bg)',
                display: 'flex',
                flexDirection: 'column',
                gap: '8px',
                fontSize: '12px',
              }}
            >
              <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                {(
                  [
                    { id: 'folder', label: t('sync.provider.folder'), icon: FolderSync, disabled: false },
                    { id: 'webdav', label: t('sync.provider.webdav'), icon: Server, disabled: false },
                    {
                      id: 'onedrive',
                      label: `OneDrive${oneDriveCfg.configured ? '' : ` (${t('sync.addClientId')})`}`,
                      icon: Cloud,
                      disabled: !oneDriveCfg.configured,
                    },
                    {
                      id: 'googledrive',
                      label: `Google Drive${gDriveCfg.configured ? '' : ` (${t('sync.addClientId')})`}`,
                      icon: Cloud,
                      disabled: !gDriveCfg.configured,
                    },
                  ] as const
                ).map((item) => {
                  const Icon = item.icon;
                  const active = provider === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      disabled={item.disabled}
                      data-testid={`sync-provider-${item.id}`}
                      title={item.disabled ? t('sync.oauthMissingClientId') : item.label}
                      onClick={() => setProvider(item.id)}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '5px',
                        padding: '5px 10px',
                        borderRadius: '6px',
                        border: active ? '1px solid var(--folio-teal)' : '1px solid var(--folio-border)',
                        background: active ? 'var(--folio-panel)' : 'transparent',
                        color: item.disabled ? 'var(--folio-ink-muted)' : 'var(--folio-ink)',
                        opacity: item.disabled ? 0.55 : 1,
                        cursor: item.disabled ? 'not-allowed' : 'pointer',
                        fontSize: '12px',
                      }}
                    >
                      <Icon size={13} />
                      {item.label}
                    </button>
                  );
                })}
              </div>

              <input
                type="text"
                placeholder={t('sync.profileNamePlaceholder')}
                value={name}
                onChange={(e) => setName(e.target.value)}
                style={{ padding: '6px 8px', borderRadius: '4px', border: '1px solid var(--folio-border)' }}
              />
              <input
                type="text"
                placeholder={t('sync.localDirPlaceholder')}
                value={localDir}
                onChange={(e) => setLocalDir(e.target.value)}
                style={{ padding: '6px 8px', borderRadius: '4px', border: '1px solid var(--folio-border)' }}
              />
              <input
                type="text"
                placeholder={
                  provider === 'webdav'
                    ? 'https://cloud.example.com/remote.php/dav/files/user/Folio'
                    : provider === 'folder'
                      ? t('sync.targetDirPlaceholder')
                      : 'Documents/Folio'
                }
                value={remoteTarget}
                onChange={(e) => setRemoteTarget(e.target.value)}
                style={{ padding: '6px 8px', borderRadius: '4px', border: '1px solid var(--folio-border)' }}
              />

              {provider === 'webdav' && (
                <div style={{ display: 'flex', gap: '8px' }}>
                  <input
                    type="text"
                    placeholder={t('sync.usernamePlaceholder')}
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    style={{ flex: 1, padding: '6px 8px', borderRadius: '4px', border: '1px solid var(--folio-border)' }}
                  />
                  <input
                    type="password"
                    placeholder={t('sync.passwordPlaceholder')}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    style={{ flex: 1, padding: '6px 8px', borderRadius: '4px', border: '1px solid var(--folio-border)' }}
                  />
                </div>
              )}

              <label style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <span>{t('sync.intervalLabel')}</span>
                <select
                  value={intervalSecs}
                  onChange={(e) => setIntervalSecs(Number(e.target.value))}
                  style={{ padding: '4px 6px', borderRadius: '4px', border: '1px solid var(--folio-border)' }}
                >
                  <option value={0}>{t('sync.intervalManual')}</option>
                  <option value={30}>30s</option>
                  <option value={60}>1 min</option>
                  <option value={300}>5 min</option>
                  <option value={900}>15 min</option>
                </select>
              </label>

              {testMsg && <div style={{ color: 'var(--folio-teal)' }}>{testMsg}</div>}
              {formError && <div style={{ color: '#b91c1c' }}>{formError}</div>}

              <div style={{ display: 'flex', gap: '8px' }}>
                <button
                  type="button"
                  data-testid="sync-save-profile-btn"
                  onClick={() => void handleSaveProfile()}
                  style={{
                    padding: '6px 12px',
                    borderRadius: '6px',
                    border: 'none',
                    backgroundColor: 'var(--folio-teal)',
                    color: '#fff',
                    cursor: 'pointer',
                    fontSize: '12px',
                  }}
                >
                  {t('common.save')}
                </button>
                {provider === 'webdav' && (
                  <button
                    type="button"
                    onClick={() => void handleTestWebDav()}
                    style={{
                      padding: '6px 10px',
                      borderRadius: '6px',
                      border: '1px solid var(--folio-border)',
                      background: 'var(--folio-panel)',
                      color: 'var(--folio-ink)',
                      cursor: 'pointer',
                      fontSize: '12px',
                    }}
                  >
                    {t('sync.testConnection')}
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Conflicts section */}
          {conflicts.length > 0 && (
            <div
              data-testid="sync-conflicts-panel"
              style={{
                padding: '12px',
                borderRadius: '8px',
                border: '1px solid #f59e0b',
                backgroundColor: 'rgba(245, 158, 11, 0.08)',
                display: 'flex',
                flexDirection: 'column',
                gap: '8px',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontWeight: 600, fontSize: '13px' }}>
                <AlertTriangle size={15} style={{ color: '#d97706' }} />
                <span>{t('sync.conflictsTitle', { count: conflicts.length })}</span>
              </div>
              {conflicts.map((c) => (
                <div
                  key={c.id}
                  style={{
                    padding: '8px',
                    borderRadius: '6px',
                    backgroundColor: 'var(--folio-panel)',
                    border: '1px solid var(--folio-border)',
                    fontSize: '12px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '6px',
                  }}
                >
                  <div>
                    <strong>{c.relPath}</strong>
                    <div style={{ color: 'var(--folio-ink-muted)', fontSize: '11px' }}>
                      {t('sync.conflictCopyLabel')}: {c.conflictCopyPath}
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      onClick={() => void handleResolve(c.id, 'keep_local')}
                      style={{ padding: '4px 8px', borderRadius: '4px', border: '1px solid var(--folio-border)', cursor: 'pointer', fontSize: '11px' }}
                    >
                      {t('sync.keepLocal')}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleResolve(c.id, 'keep_remote')}
                      style={{ padding: '4px 8px', borderRadius: '4px', border: '1px solid var(--folio-border)', cursor: 'pointer', fontSize: '11px' }}
                    >
                      {t('sync.keepRemote')}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleResolve(c.id, 'keep_both')}
                      style={{ padding: '4px 8px', borderRadius: '4px', border: '1px solid var(--folio-border)', cursor: 'pointer', fontSize: '11px' }}
                    >
                      {t('sync.keepBoth')}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Profiles list */}
          {profiles.length === 0 ? (
            <div style={{ fontSize: '12px', color: 'var(--folio-ink-muted)', textAlign: 'center', padding: '18px 0' }}>
              {t('sync.emptyProfiles')}
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {profiles.map((p) => {
                const running = syncManager.isRunning(p.id);
                const last = syncManager.getLastResult(p.id);
                return (
                  <div
                    key={p.id}
                    data-testid={`sync-profile-${p.id}`}
                    style={{
                      padding: '10px 12px',
                      borderRadius: '8px',
                      border: '1px solid var(--folio-border)',
                      backgroundColor: 'var(--folio-bg)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '6px',
                      fontSize: '12px',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
                      <div>
                        <strong>{p.name}</strong>{' '}
                        <span style={{ color: 'var(--folio-ink-muted)' }}>({p.provider})</span>
                        {p.paused && (
                          <span style={{ marginLeft: '6px', color: '#d97706', fontSize: '11px' }}>
                            [{t('sync.state.paused')}]
                          </span>
                        )}
                      </div>
                      <div style={{ display: 'flex', gap: '6px' }}>
                        <button
                          type="button"
                          disabled={running}
                          onClick={() => void syncManager.syncNow(p.id)}
                          title={t('sync.syncNow')}
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '4px',
                            padding: '4px 8px',
                            borderRadius: '4px',
                            border: '1px solid var(--folio-border)',
                            background: 'var(--folio-panel)',
                            cursor: running ? 'wait' : 'pointer',
                            fontSize: '11px',
                          }}
                        >
                          <RefreshCw size={12} />
                          {running ? t('sync.state.syncing') : t('sync.syncNow')}
                        </button>
                        <button
                          type="button"
                          onClick={() => syncManager.setPaused(p.id, !p.paused)}
                          title={p.paused ? t('sync.resume') : t('sync.pause')}
                          style={{
                            padding: '4px 6px',
                            borderRadius: '4px',
                            border: '1px solid var(--folio-border)',
                            background: 'var(--folio-panel)',
                            cursor: 'pointer',
                          }}
                        >
                          {p.paused ? <Play size={12} /> : <Pause size={12} />}
                        </button>
                        <button
                          type="button"
                          onClick={() => syncManager.removeProfile(p.id)}
                          title={t('sync.remove')}
                          style={{
                            padding: '4px 6px',
                            borderRadius: '4px',
                            border: '1px solid var(--folio-border)',
                            background: 'var(--folio-panel)',
                            color: '#b91c1c',
                            cursor: 'pointer',
                          }}
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    </div>
                    <div style={{ color: 'var(--folio-ink-muted)', fontSize: '11px', wordBreak: 'break-all' }}>
                      {p.localDir} ↔ {p.remoteTarget}
                    </div>
                    {last && (
                      <div style={{ fontSize: '11px', color: last.error ? '#b91c1c' : 'var(--folio-ink-muted)' }}>
                        {last.error
                          ? last.error
                          : `↑ ${last.uploaded.length}  ↓ ${last.downloaded.length}  ✕ ${last.deletedLocal.length + last.deletedRemote.length}  ⚠ ${last.conflicts.length}`}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
