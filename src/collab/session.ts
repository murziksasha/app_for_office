import * as Y from 'yjs';
import {
  Awareness,
  applyAwarenessUpdate,
  encodeAwarenessUpdate,
  removeAwarenessStates,
} from 'y-protocols/awareness';
import { WebsocketProvider } from 'y-websocket';
import { IdbCollabPersistence, type CollabPersistence } from './persistence';

export const COLLAB_COLORS = [
  '#0f766e',
  '#2563eb',
  '#9333ea',
  '#db2777',
  '#ea580c',
  '#ca8a04',
  '#16a34a',
  '#0284c7',
] as const;

export const DEFAULT_COLLAB_SERVER_URL = 'ws://localhost:1234';
export const DEFAULT_WEBRTC_SIGNALING = ['wss://signaling.yjs.dev'];

export interface CollabUser {
  name: string;
  color: string;
}

export interface CollabPeer {
  clientId: number;
  name: string;
  color: string;
  isLocal: boolean;
}

export type CollabTransport = 'websocket' | 'webrtc' | 'in-memory';
export type CollabConnectionStatus = 'disconnected' | 'connecting' | 'connected';

export interface CollabSessionConfig {
  roomId: string;
  transport: CollabTransport;
  serverUrl?: string;
  signalingUrls?: string[];
  user: CollabUser;
  hub?: InMemoryCollabHub;
  persistence?: CollabPersistence | null;
}

export function pickCollabColor(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  }
  return COLLAB_COLORS[Math.abs(hash) % COLLAB_COLORS.length];
}

export function generateRoomId(): string {
  const bytes = new Uint8Array(6);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `folio-${hex.slice(0, 4)}-${hex.slice(4, 8)}-${hex.slice(8, 12)}`;
}

export function buildCollabShareUrl(config: {
  roomId: string;
  transport: CollabTransport;
  serverUrl?: string;
}): string {
  const params = new URLSearchParams();
  params.set('collabRoom', config.roomId);
  params.set('collabTransport', config.transport);
  if (config.transport === 'websocket' && config.serverUrl) {
    params.set('collabServer', config.serverUrl);
  }
  return `folio://collab?${params.toString()}`;
}

// ---------- In-Process Hub & Provider (for tests & local multi-editor sync) ----------

export class InMemoryCollabHub {
  private rooms = new Map<string, Set<InMemoryCollabProvider>>();

  join(roomId: string, provider: InMemoryCollabProvider): void {
    let set = this.rooms.get(roomId);
    if (!set) {
      set = new Set();
      this.rooms.set(roomId, set);
    }
    // Sync existing peers with the new peer
    for (const peer of set) {
      const peerUpdate = Y.encodeStateAsUpdate(peer.doc);
      if (peerUpdate.byteLength > 0) {
        provider.receiveDocUpdate(peerUpdate);
      }
      const newUpdate = Y.encodeStateAsUpdate(provider.doc);
      if (newUpdate.byteLength > 0) {
        peer.receiveDocUpdate(newUpdate);
      }
      const peerAw = encodeAwarenessUpdate(
        peer.awareness,
        Array.from(peer.awareness.getStates().keys())
      );
      provider.receiveAwarenessUpdate(peerAw);
      const newAw = encodeAwarenessUpdate(
        provider.awareness,
        Array.from(provider.awareness.getStates().keys())
      );
      peer.receiveAwarenessUpdate(newAw);
    }
    set.add(provider);
  }

  leave(roomId: string, provider: InMemoryCollabProvider): void {
    const set = this.rooms.get(roomId);
    if (!set) return;
    set.delete(provider);
    for (const peer of set) {
      removeAwarenessStates(peer.awareness, [provider.doc.clientID], 'in-memory-leave');
    }
    if (set.size === 0) {
      this.rooms.delete(roomId);
    }
  }

  broadcastDocUpdate(roomId: string, sender: InMemoryCollabProvider, update: Uint8Array): void {
    const set = this.rooms.get(roomId);
    if (!set) return;
    for (const peer of set) {
      if (peer !== sender) {
        peer.receiveDocUpdate(update);
      }
    }
  }

  broadcastAwarenessUpdate(
    roomId: string,
    sender: InMemoryCollabProvider,
    update: Uint8Array
  ): void {
    const set = this.rooms.get(roomId);
    if (!set) return;
    for (const peer of set) {
      if (peer !== sender) {
        peer.receiveAwarenessUpdate(update);
      }
    }
  }
}

export class InMemoryCollabProvider {
  readonly doc: Y.Doc;
  readonly awareness: Awareness;
  private readonly roomId: string;
  private readonly hub: InMemoryCollabHub;
  private connected = false;
  private statusListeners = new Set<(status: CollabConnectionStatus) => void>();

  private handleDocUpdate = (update: Uint8Array, origin: unknown) => {
    if (!this.connected || origin === this) return;
    this.hub.broadcastDocUpdate(this.roomId, this, update);
  };

  private handleAwarenessUpdate = (
    changed: { added: number[]; updated: number[]; removed: number[] },
    origin: unknown
  ) => {
    if (!this.connected || origin === this) return;
    const clients = [...changed.added, ...changed.updated, ...changed.removed];
    if (clients.length === 0) return;
    const encoded = encodeAwarenessUpdate(this.awareness, clients);
    this.hub.broadcastAwarenessUpdate(this.roomId, this, encoded);
  };

  constructor(hub: InMemoryCollabHub, roomId: string, doc: Y.Doc, awareness: Awareness) {
    this.hub = hub;
    this.roomId = roomId;
    this.doc = doc;
    this.awareness = awareness;
    this.doc.on('update', this.handleDocUpdate);
    this.awareness.on('update', this.handleAwarenessUpdate);
  }

  onStatus(fn: (status: CollabConnectionStatus) => void): () => void {
    this.statusListeners.add(fn);
    return () => this.statusListeners.delete(fn);
  }

  connect(): void {
    if (this.connected) return;
    this.connected = true;
    this.hub.join(this.roomId, this);
    for (const fn of this.statusListeners) fn('connected');
  }

  disconnect(): void {
    if (!this.connected) return;
    this.connected = false;
    this.hub.leave(this.roomId, this);
    for (const fn of this.statusListeners) fn('disconnected');
  }

  receiveDocUpdate(update: Uint8Array): void {
    Y.applyUpdate(this.doc, update, this);
  }

  receiveAwarenessUpdate(update: Uint8Array): void {
    applyAwarenessUpdate(this.awareness, update, this);
  }

  destroy(): void {
    this.disconnect();
    this.doc.off('update', this.handleDocUpdate);
    this.awareness.off('update', this.handleAwarenessUpdate);
    this.statusListeners.clear();
  }
}

// ---------- CollabSession ----------

interface ActiveProviderHandle {
  connect(): void;
  disconnect(): void;
  destroy(): void;
}

export class CollabSession {
  readonly ydoc: Y.Doc;
  readonly awareness: Awareness;
  readonly config: CollabSessionConfig;
  private persistence: CollabPersistence | null;
  private providerHandle: ActiveProviderHandle | null = null;
  private status: CollabConnectionStatus = 'disconnected';
  private statusListeners = new Set<(status: CollabConnectionStatus) => void>();
  private peersListeners = new Set<(peers: CollabPeer[]) => void>();
  private destroyed = false;

  private onDocUpdate = () => {
    if (this.destroyed || !this.persistence) return;
    const state = Y.encodeStateAsUpdate(this.ydoc);
    void this.persistence.save(this.config.roomId, state);
  };

  private onAwarenessChange = () => {
    const peers = this.getPeers();
    for (const fn of this.peersListeners) {
      try {
        fn(peers);
      } catch {
        // ignore
      }
    }
  };

  constructor(config: CollabSessionConfig) {
    this.config = config;
    this.ydoc = new Y.Doc();
    this.awareness = new Awareness(this.ydoc);
    this.persistence =
      config.persistence === undefined ? new IdbCollabPersistence() : config.persistence;

    this.awareness.setLocalStateField('user', {
      name: config.user.name,
      color: config.user.color,
    });
    this.ydoc.on('update', this.onDocUpdate);
    this.awareness.on('change', this.onAwarenessChange);
  }

  getStatus(): CollabConnectionStatus {
    return this.status;
  }

  private setStatus(next: CollabConnectionStatus): void {
    if (this.status === next) return;
    this.status = next;
    for (const fn of this.statusListeners) {
      try {
        fn(next);
      } catch {
        // ignore
      }
    }
  }

  onStatusChange(fn: (status: CollabConnectionStatus) => void): () => void {
    this.statusListeners.add(fn);
    return () => this.statusListeners.delete(fn);
  }

  onPeersChange(fn: (peers: CollabPeer[]) => void): () => void {
    this.peersListeners.add(fn);
    return () => this.peersListeners.delete(fn);
  }

  getPeers(): CollabPeer[] {
    const out: CollabPeer[] = [];
    for (const [clientId, state] of this.awareness.getStates().entries()) {
      const user = (state as { user?: CollabUser })?.user;
      if (!user) continue;
      out.push({
        clientId,
        name: user.name || 'Anonymous',
        color: user.color || COLLAB_COLORS[0],
        isLocal: clientId === this.ydoc.clientID,
      });
    }
    return out;
  }

  updateLocalUser(user: Partial<CollabUser>): void {
    this.config.user = { ...this.config.user, ...user };
    this.awareness.setLocalStateField('user', {
      name: this.config.user.name,
      color: this.config.user.color,
    });
  }

  getShareUrl(): string {
    return buildCollabShareUrl({
      roomId: this.config.roomId,
      transport: this.config.transport,
      serverUrl: this.config.serverUrl ?? DEFAULT_COLLAB_SERVER_URL,
    });
  }

  /** Provider-like object accepted by @tiptap/extension-collaboration-caret. */
  getCaretProvider(): { awareness: Awareness } {
    return { awareness: this.awareness };
  }

  async hydrateFromPersistence(): Promise<boolean> {
    if (!this.persistence) return false;
    const saved = await this.persistence.load(this.config.roomId);
    if (saved && saved.byteLength > 0) {
      Y.applyUpdate(this.ydoc, saved, 'persistence');
      return true;
    }
    return false;
  }

  async connect(): Promise<void> {
    if (this.destroyed) return;
    await this.hydrateFromPersistence();

    if (this.providerHandle) {
      this.providerHandle.connect();
      return;
    }

    if (this.config.transport === 'in-memory') {
      if (!this.config.hub) {
        throw new Error('InMemoryCollabHub is required for in-memory collab transport');
      }
      const p = new InMemoryCollabProvider(
        this.config.hub,
        this.config.roomId,
        this.ydoc,
        this.awareness
      );
      p.onStatus((s) => this.setStatus(s));
      this.providerHandle = p;
      p.connect();
      return;
    }

    if (this.config.transport === 'websocket') {
      this.setStatus('connecting');
      const serverUrl = this.config.serverUrl || DEFAULT_COLLAB_SERVER_URL;
      const wsProvider = new WebsocketProvider(serverUrl, this.config.roomId, this.ydoc, {
        awareness: this.awareness,
        connect: true,
      });
      wsProvider.on('status', (ev: { status: string }) => {
        if (ev.status === 'connected') this.setStatus('connected');
        else if (ev.status === 'connecting') this.setStatus('connecting');
        else this.setStatus('disconnected');
      });
      this.providerHandle = {
        connect: () => wsProvider.connect(),
        disconnect: () => wsProvider.disconnect(),
        destroy: () => wsProvider.destroy(),
      };
      return;
    }

    if (this.config.transport === 'webrtc') {
      this.setStatus('connecting');
      const mod = await import('y-webrtc');
      const WebrtcProviderCtor = mod.WebrtcProvider;
      const rtcProvider = new WebrtcProviderCtor(this.config.roomId, this.ydoc, {
        awareness: this.awareness,
        signaling: this.config.signalingUrls ?? DEFAULT_WEBRTC_SIGNALING,
      });
      this.setStatus('connected');
      this.providerHandle = {
        connect: () => {
          rtcProvider.connect();
          this.setStatus('connected');
        },
        disconnect: () => {
          rtcProvider.disconnect();
          this.setStatus('disconnected');
        },
        destroy: () => rtcProvider.destroy(),
      };
    }
  }

  disconnect(): void {
    this.providerHandle?.disconnect();
    this.setStatus('disconnected');
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.providerHandle?.destroy();
    this.providerHandle = null;
    this.ydoc.off('update', this.onDocUpdate);
    this.awareness.off('change', this.onAwarenessChange);
    this.awareness.destroy();
    this.ydoc.destroy();
    this.statusListeners.clear();
    this.peersListeners.clear();
    this.status = 'disconnected';
  }
}
