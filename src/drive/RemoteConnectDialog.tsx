import React, { useState } from 'react';
import { t } from '../i18n/instance';
import type { RemoteProfileConfig } from '../platform/types';

export interface SavedRemoteProfile extends RemoteProfileConfig {
  label: string;
}

const PROFILES_KEY = 'folio_drive_remote_profiles_v1';

function loadProfiles(): SavedRemoteProfile[] {
  try {
    const raw = window.localStorage.getItem(PROFILES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveProfiles(list: SavedRemoteProfile[]) {
  try {
    // Only non-secret metadata is saved here; passwords go to OS Credential Manager via keyring.
    window.localStorage.setItem(PROFILES_KEY, JSON.stringify(list));
  } catch {
    // ignore
  }
}

interface RemoteConnectDialogProps {
  onConnect: (config: RemoteProfileConfig, password: string, savePassword: boolean) => Promise<void>;
  onDeleteSecret: (profileId: string) => Promise<void>;
  onClose: () => void;
}

export const RemoteConnectDialog: React.FC<RemoteConnectDialogProps> = ({
  onConnect,
  onDeleteSecret,
  onClose,
}) => {
  const [profiles, setProfiles] = useState<SavedRemoteProfile[]>(() => loadProfiles());
  const [selectedId, setSelectedId] = useState<string>('');
  const [label, setLabel] = useState('');
  const [protocol, setProtocol] = useState<'ftp' | 'ftps' | 'sftp'>('ftps');
  const [host, setHost] = useState('');
  const [port, setPort] = useState('21');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [savePassword, setSavePassword] = useState(true);
  const [initialPath, setInitialPath] = useState('/');
  const [passive, setPassive] = useState(true);
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selectProfile = (p: SavedRemoteProfile) => {
    setSelectedId(p.id);
    setLabel(p.label);
    setProtocol(p.protocol);
    setHost(p.host);
    setPort(String(p.port));
    setUsername(p.username);
    setInitialPath(p.initialPath || '/');
    setPassive(p.passive);
    setPassword('');
  };

  const saveCurrentProfile = () => {
    if (!host.trim()) return;
    const id = selectedId || `prof-${Date.now()}`;
    const item: SavedRemoteProfile = {
      id,
      label: label.trim() || `${protocol.toUpperCase()} ${host.trim()}`,
      protocol,
      host: host.trim(),
      port: Number(port) || (protocol === 'sftp' ? 22 : 21),
      username: username.trim(),
      initialPath: initialPath.trim() || '/',
      passive,
    };
    const next = [...profiles.filter((p) => p.id !== id), item];
    setProfiles(next);
    saveProfiles(next);
    setSelectedId(id);
  };

  const removeProfile = (id: string) => {
    const next = profiles.filter((p) => p.id !== id);
    setProfiles(next);
    saveProfiles(next);
    void onDeleteSecret(id);
    if (selectedId === id) setSelectedId('');
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!host.trim()) return;
    setConnecting(true);
    setError(null);
    const id = selectedId || `prof-${host.trim()}-${protocol}`;
    try {
      await onConnect(
        {
          id,
          protocol,
          host: host.trim(),
          port: Number(port) || (protocol === 'sftp' ? 22 : 21),
          username: username.trim(),
          initialPath: initialPath.trim() || '/',
          passive,
        },
        password,
        savePassword,
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setConnecting(false);
    }
  };

  return (
    <div
      data-testid="drive-remote-dialog"
      style={{ position: 'fixed', inset: 0, background: 'rgba(15, 23, 42, 0.35)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 90 }}
    >
      <div style={{ width: 640, maxWidth: '94vw', background: 'var(--folio-panel, var(--folio-bg))', border: '1px solid var(--folio-border)', borderRadius: 8, padding: 16, display: 'grid', gridTemplateColumns: '200px 1fr', gap: 14, fontSize: 12 }}>
        <div style={{ borderRight: '1px solid var(--folio-border-light)', paddingRight: 10, display: 'flex', flexDirection: 'column', gap: 6 }}>
          <strong>{t('drive.savedConnections')}</strong>
          <div style={{ flex: 1, overflow: 'auto', display: 'flex', flexDirection: 'column', gap: 4 }}>
            {!profiles.length && <span style={{ color: 'var(--folio-ink-muted)', fontSize: 11 }}>{t('drive.noSavedConnections')}</span>}
            {profiles.map((p) => (
              <div key={p.id} style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <button
                  type="button"
                  onClick={() => selectProfile(p)}
                  style={{ ...qBtn, flex: 1, textAlign: 'left', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontWeight: selectedId === p.id ? 700 : 400 }}
                >
                  {p.label}
                </button>
                <button type="button" onClick={() => removeProfile(p.id)} style={{ ...qBtn, padding: '2px 6px' }}>×</button>
              </div>
            ))}
          </div>
          <button type="button" onClick={saveCurrentProfile} style={qBtn}>{t('drive.saveConnection')}</button>
        </div>
        <form onSubmit={(e) => void submit(e)} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <h3 style={{ margin: 0, fontSize: 15 }}>{t('drive.remoteConnectTitle')} (Ctrl+F)</h3>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 110px', gap: 8 }}>
            <label>
              {t('drive.connectionName')}
              <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="My Server" style={inp} />
            </label>
            <label>
              {t('drive.protocol')}
              <select
                data-testid="drive-remote-protocol"
                value={protocol}
                onChange={(e) => {
                  const next = e.target.value as 'ftp' | 'ftps' | 'sftp';
                  setProtocol(next);
                  setPort(next === 'sftp' ? '22' : '21');
                }}
                style={inp}
              >
                <option value="ftps">FTPS (TLS)</option>
                <option value="ftp">FTP</option>
                <option value="sftp">SFTP (SSH)</option>
              </select>
            </label>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 80px', gap: 8 }}>
            <label>
              {t('drive.host')}
              <input data-testid="drive-remote-host" value={host} onChange={(e) => setHost(e.target.value)} placeholder="ftp.example.com" style={inp} />
            </label>
            <label>
              {t('drive.port')}
              <input type="number" value={port} onChange={(e) => setPort(e.target.value)} style={inp} />
            </label>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            <label>
              {t('drive.username')}
              <input data-testid="drive-remote-user" value={username} onChange={(e) => setUsername(e.target.value)} placeholder="anonymous" style={inp} />
            </label>
            <label>
              {t('drive.passwordLabel')}
              <input type="password" data-testid="drive-remote-password" value={password} onChange={(e) => setPassword(e.target.value)} style={inp} />
            </label>
          </div>
          <label>
            {t('drive.initialPath')}
            <input value={initialPath} onChange={(e) => setInitialPath(e.target.value)} style={inp} />
          </label>
          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
            {protocol !== 'sftp' && (
              <label style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                <input type="checkbox" checked={passive} onChange={(e) => setPassive(e.target.checked)} />
                {t('drive.passiveMode')}
              </label>
            )}
            <label style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
              <input type="checkbox" checked={savePassword} onChange={(e) => setSavePassword(e.target.checked)} />
              {t('drive.saveInKeychain')}
            </label>
          </div>
          {error && <div style={{ color: 'var(--folio-danger, #dc2626)' }}>{error}</div>}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 6 }}>
            <button type="button" onClick={onClose} style={qBtn}>{t('drive.cancel')}</button>
            <button type="submit" data-testid="drive-remote-submit" disabled={connecting || !host.trim()} style={pBtn}>
              {connecting ? t('drive.loading') : t('drive.connect')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

const inp: React.CSSProperties = { width: '100%', padding: '4px 8px', borderRadius: 4, border: '1px solid var(--folio-border)', background: 'var(--folio-bg)', color: 'var(--folio-ink)', fontSize: 12, marginTop: 2 };
const qBtn: React.CSSProperties = { padding: '4px 10px', borderRadius: 4, border: '1px solid var(--folio-border)', background: 'var(--folio-bg)', color: 'var(--folio-ink)', fontSize: 12, cursor: 'pointer' };
const pBtn: React.CSSProperties = { ...qBtn, background: 'var(--folio-accent)', color: 'var(--folio-accent-contrast, white)', borderColor: 'var(--folio-accent)' };
