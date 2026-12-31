import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Copy, Link2, RefreshCw, Users, Wifi, WifiOff, X } from 'lucide-react';
import { getLocalAuthorName } from '../shell/author';
import {
  COLLAB_COLORS,
  CollabSession,
  DEFAULT_COLLAB_SERVER_URL,
  buildCollabShareUrl,
  generateRoomId,
  pickCollabColor,
  type CollabConnectionStatus,
  type CollabPeer,
  type CollabTransport,
} from './session';

interface ShareSessionDialogProps {
  activeSession: CollabSession | null;
  onStartSession: (session: CollabSession) => void;
  onLeaveSession: () => void;
  onClose: () => void;
}

export const ShareSessionDialog: React.FC<ShareSessionDialogProps> = ({
  activeSession,
  onStartSession,
  onLeaveSession,
  onClose,
}) => {
  const { t } = useTranslation();
  const defaultName = getLocalAuthorName() || 'Folio User';
  const [roomId, setRoomId] = useState(
    () => activeSession?.config.roomId ?? generateRoomId()
  );
  const [transport, setTransport] = useState<CollabTransport>(
    () => activeSession?.config.transport ?? 'websocket'
  );
  const [serverUrl, setServerUrl] = useState(
    () => activeSession?.config.serverUrl ?? DEFAULT_COLLAB_SERVER_URL
  );
  const [displayName, setDisplayName] = useState(
    () => activeSession?.config.user.name ?? defaultName
  );
  const [color, setColor] = useState(
    () => activeSession?.config.user.color ?? pickCollabColor(defaultName)
  );
  const [status, setStatus] = useState<CollabConnectionStatus>(
    () => activeSession?.getStatus() ?? 'disconnected'
  );
  const [peers, setPeers] = useState<CollabPeer[]>(() => activeSession?.getPeers() ?? []);
  const [copied, setCopied] = useState<'room' | 'url' | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!activeSession) {
      setStatus('disconnected');
      setPeers([]);
      return;
    }
    setStatus(activeSession.getStatus());
    setPeers(activeSession.getPeers());
    const unsubStatus = activeSession.onStatusChange(setStatus);
    const unsubPeers = activeSession.onPeersChange(setPeers);
    return () => {
      unsubStatus();
      unsubPeers();
    };
  }, [activeSession]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  const shareUrl = buildCollabShareUrl({ roomId, transport, serverUrl });

  const copyText = async (kind: 'room' | 'url', value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(kind);
      setTimeout(() => setCopied(null), 1600);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleStartOrJoin = async () => {
    setError(null);
    const cleanRoom = roomId.trim();
    if (!cleanRoom) {
      setError(t('collab.roomRequired'));
      return;
    }
    try {
      const session = new CollabSession({
        roomId: cleanRoom,
        transport,
        serverUrl: transport === 'websocket' ? serverUrl.trim() || DEFAULT_COLLAB_SERVER_URL : undefined,
        user: {
          name: displayName.trim() || 'Folio User',
          color,
        },
      });
      await session.connect();
      onStartSession(session);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t('collab.shareTitle')}
      data-testid="share-session-dialog"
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
          width: '480px',
          maxWidth: '94vw',
          backgroundColor: 'var(--folio-panel)',
          borderRadius: 'var(--folio-radius-lg)',
          boxShadow: 'var(--folio-shadow-paper)',
          border: '1px solid var(--folio-border)',
          overflow: 'hidden',
          display: 'flex',
          flexDirection: 'column',
        }}
      >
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
            <Users size={17} style={{ color: 'var(--folio-teal)' }} />
            <span>{t('collab.shareTitle')}</span>
            <span
              style={{
                fontSize: '10px',
                padding: '2px 6px',
                borderRadius: '999px',
                border: '1px solid var(--folio-border)',
                color: 'var(--folio-ink-muted)',
              }}
            >
              {t('collab.experimentalBadge')}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close')}
            style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--folio-ink-muted)' }}
          >
            <X size={18} />
          </button>
        </div>

        <div style={{ padding: '16px 18px', display: 'flex', flexDirection: 'column', gap: '12px', fontSize: '12px' }}>
          {/* Status & active peers */}
          {activeSession && (
            <div
              data-testid="collab-active-banner"
              style={{
                padding: '10px 12px',
                borderRadius: '8px',
                border: '1px solid var(--folio-teal)',
                backgroundColor: 'rgba(15, 118, 110, 0.08)',
                display: 'flex',
                flexDirection: 'column',
                gap: '6px',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontWeight: 600 }}>
                  {status === 'connected' ? <Wifi size={14} /> : <WifiOff size={14} />}
                  {t(`collab.status.${status}`)}
                </span>
                <button
                  type="button"
                  data-testid="collab-leave-btn"
                  onClick={onLeaveSession}
                  style={{
                    padding: '4px 10px',
                    borderRadius: '5px',
                    border: '1px solid #b91c1c',
                    background: 'transparent',
                    color: '#b91c1c',
                    cursor: 'pointer',
                    fontSize: '11px',
                  }}
                >
                  {t('collab.leaveSession')}
                </button>
              </div>
              <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                {peers.map((peer) => (
                  <span
                    key={peer.clientId}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '5px',
                      padding: '2px 8px',
                      borderRadius: '999px',
                      backgroundColor: 'var(--folio-panel)',
                      border: `1px solid ${peer.color}`,
                      fontSize: '11px',
                    }}
                  >
                    <span
                      style={{
                        width: '7px',
                        height: '7px',
                        borderRadius: '50%',
                        backgroundColor: peer.color,
                      }}
                    />
                    {peer.name}
                    {peer.isLocal ? ` (${t('collab.you')})` : ''}
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* Room ID */}
          <label style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
            <span style={{ fontWeight: 500 }}>{t('collab.roomId')}</span>
            <div style={{ display: 'flex', gap: '6px' }}>
              <input
                type="text"
                data-testid="collab-room-input"
                value={roomId}
                disabled={Boolean(activeSession)}
                onChange={(e) => setRoomId(e.target.value)}
                style={{ flex: 1, padding: '6px 8px', borderRadius: '4px', border: '1px solid var(--folio-border)' }}
              />
              {!activeSession && (
                <button
                  type="button"
                  onClick={() => setRoomId(generateRoomId())}
                  title={t('collab.regenerateRoom')}
                  style={{
                    padding: '6px 8px',
                    borderRadius: '4px',
                    border: '1px solid var(--folio-border)',
                    background: 'var(--folio-bg)',
                    cursor: 'pointer',
                  }}
                >
                  <RefreshCw size={13} />
                </button>
              )}
              <button
                type="button"
                onClick={() => void copyText('room', roomId)}
                title={t('collab.copyRoom')}
                style={{
                  padding: '6px 8px',
                  borderRadius: '4px',
                  border: '1px solid var(--folio-border)',
                  background: 'var(--folio-bg)',
                  cursor: 'pointer',
                }}
              >
                {copied === 'room' ? <Check size={13} /> : <Copy size={13} />}
              </button>
            </div>
          </label>

          {/* Share URL */}
          <label style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
            <span style={{ fontWeight: 500 }}>{t('collab.shareUrl')}</span>
            <div style={{ display: 'flex', gap: '6px' }}>
              <input
                type="text"
                readOnly
                data-testid="collab-share-url"
                value={shareUrl}
                style={{
                  flex: 1,
                  padding: '6px 8px',
                  borderRadius: '4px',
                  border: '1px solid var(--folio-border)',
                  backgroundColor: 'var(--folio-bg)',
                  color: 'var(--folio-ink-muted)',
                }}
              />
              <button
                type="button"
                onClick={() => void copyText('url', shareUrl)}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                  padding: '6px 10px',
                  borderRadius: '4px',
                  border: '1px solid var(--folio-border)',
                  background: 'var(--folio-bg)',
                  cursor: 'pointer',
                }}
              >
                {copied === 'url' ? <Check size={13} /> : <Link2 size={13} />}
                {copied === 'url' ? t('collab.copied') : t('collab.copy')}
              </button>
            </div>
          </label>

          {/* Transport & Relay URL */}
          <div style={{ display: 'flex', gap: '8px' }}>
            <label style={{ display: 'flex', flexDirection: 'column', gap: '4px', width: '150px' }}>
              <span style={{ fontWeight: 500 }}>{t('collab.transport')}</span>
              <select
                value={transport}
                disabled={Boolean(activeSession)}
                onChange={(e) => setTransport(e.target.value as CollabTransport)}
                style={{ padding: '6px 8px', borderRadius: '4px', border: '1px solid var(--folio-border)' }}
              >
                <option value="websocket">WebSocket</option>
                <option value="webrtc">WebRTC (P2P)</option>
              </select>
            </label>
            {transport === 'websocket' && (
              <label style={{ display: 'flex', flexDirection: 'column', gap: '4px', flex: 1 }}>
                <span style={{ fontWeight: 500 }}>{t('collab.relayUrl')}</span>
                <input
                  type="text"
                  disabled={Boolean(activeSession)}
                  value={serverUrl}
                  onChange={(e) => setServerUrl(e.target.value)}
                  placeholder="ws://localhost:1234"
                  style={{ padding: '6px 8px', borderRadius: '4px', border: '1px solid var(--folio-border)' }}
                />
              </label>
            )}
          </div>
          {transport === 'websocket' && (
            <div style={{ fontSize: '11px', color: 'var(--folio-ink-muted)' }}>
              {t('collab.relayHint')} <code>npm run collab:server</code>
            </div>
          )}

          {/* Presence name & color */}
          <div style={{ display: 'flex', gap: '10px', alignItems: 'flex-end' }}>
            <label style={{ display: 'flex', flexDirection: 'column', gap: '4px', flex: 1 }}>
              <span style={{ fontWeight: 500 }}>{t('collab.displayName')}</span>
              <input
                type="text"
                value={displayName}
                onChange={(e) => {
                  setDisplayName(e.target.value);
                  activeSession?.updateLocalUser({ name: e.target.value });
                }}
                style={{ padding: '6px 8px', borderRadius: '4px', border: '1px solid var(--folio-border)' }}
              />
            </label>
            <div style={{ display: 'flex', gap: '5px', paddingBottom: '4px' }}>
              {COLLAB_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  aria-label={c}
                  onClick={() => {
                    setColor(c);
                    activeSession?.updateLocalUser({ color: c });
                  }}
                  style={{
                    width: '18px',
                    height: '18px',
                    borderRadius: '50%',
                    backgroundColor: c,
                    border: color === c ? '2px solid var(--folio-ink)' : '2px solid transparent',
                    cursor: 'pointer',
                    padding: 0,
                  }}
                />
              ))}
            </div>
          </div>

          {error && <div style={{ color: '#b91c1c' }}>{error}</div>}

          {!activeSession && (
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '4px' }}>
              <button
                type="button"
                onClick={onClose}
                style={{
                  padding: '6px 12px',
                  borderRadius: '6px',
                  border: '1px solid var(--folio-border)',
                  background: 'var(--folio-bg)',
                  cursor: 'pointer',
                }}
              >
                {t('common.close')}
              </button>
              <button
                type="button"
                data-testid="collab-start-btn"
                onClick={() => void handleStartOrJoin()}
                style={{
                  padding: '6px 14px',
                  borderRadius: '6px',
                  border: 'none',
                  backgroundColor: 'var(--folio-teal)',
                  color: '#fff',
                  cursor: 'pointer',
                  fontWeight: 500,
                }}
              >
                {t('collab.startOrJoin')}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
