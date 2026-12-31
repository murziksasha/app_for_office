import { describe, it, expect, beforeEach } from 'vitest';
import * as Y from 'yjs';
import WebSocket from 'ws';
import { WebsocketProvider } from 'y-websocket';
import {
  COLLAB_FLAG_EVENT,
  CollabSession,
  InMemoryCollabHub,
  MemoryCollabPersistence,
  isCollabEnabled,
  setCollabEnabled,
} from '../src/collab';
import { createDocumentExtensions, documentExtensions } from '../src/document/model';
// @ts-expect-error ESM script module without .d.ts
import { startCollabServer } from '../scripts/collab-server.mjs';

describe('Experimental collaborative editing feature flag', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('is disabled by default and emits COLLAB_FLAG_EVENT when toggled', () => {
    expect(isCollabEnabled()).toBe(false);

    const events: boolean[] = [];
    const listener = (e: Event) => {
      events.push(Boolean((e as CustomEvent<{ enabled: boolean }>).detail?.enabled));
    };
    window.addEventListener(COLLAB_FLAG_EVENT, listener);

    setCollabEnabled(true);
    expect(isCollabEnabled()).toBe(true);

    setCollabEnabled(false);
    expect(isCollabEnabled()).toBe(false);

    window.removeEventListener(COLLAB_FLAG_EVENT, listener);
    expect(events).toEqual([true, false]);
  });
});

describe('Yjs CollabSession sync, presence, offline persistence, and conflict-free merge', () => {
  it('syncs two Y.Docs in-process, shares presence, and merges concurrent offline edits without conflicts', async () => {
    const hub = new InMemoryCollabHub();
    const persistA = new MemoryCollabPersistence();
    const persistB = new MemoryCollabPersistence();

    const sessionA = new CollabSession({
      roomId: 'room-1',
      transport: 'in-memory',
      hub,
      persistence: persistA,
      user: { name: 'Sasha', color: '#0f766e' },
    });
    const sessionB = new CollabSession({
      roomId: 'room-1',
      transport: 'in-memory',
      hub,
      persistence: persistB,
      user: { name: 'Olena', color: '#2563eb' },
    });

    await sessionA.connect();
    await sessionB.connect();

    // Shared presence (both peers visible to each other)
    expect(sessionA.getPeers().map((p) => p.name).sort()).toEqual(['Olena', 'Sasha']);
    expect(sessionB.getPeers().map((p) => p.name).sort()).toEqual(['Olena', 'Sasha']);

    // Online edit syncs immediately
    const textA = sessionA.ydoc.getText('body');
    const textB = sessionB.ydoc.getText('body');
    textA.insert(0, 'Hello ');
    expect(textB.toString()).toBe('Hello ');

    // Simulate offline concurrent edits
    sessionA.disconnect();
    textA.insert(textA.length, 'from Sasha. ');
    textB.insert(textB.length, 'from Olena. ');

    // Diverged while offline
    expect(textA.toString()).toBe('Hello from Sasha. ');
    expect(textB.toString()).toBe('Hello from Olena. ');

    // Reconnect -> CRDT merges both edits conflict-free
    await sessionA.connect();
    expect(textA.toString()).toBe(textB.toString());
    expect(textA.toString()).toContain('from Sasha.');
    expect(textA.toString()).toContain('from Olena.');

    // Verify persistence saved the merged state and a fresh session hydrates it
    sessionA.destroy();
    const reloadedA = new CollabSession({
      roomId: 'room-1',
      transport: 'in-memory',
      hub,
      persistence: persistA,
      user: { name: 'Sasha', color: '#0f766e' },
    });
    const hydrated = await reloadedA.hydrateFromPersistence();
    expect(hydrated).toBe(true);
    expect(reloadedA.ydoc.getText('body').toString()).toBe(textB.toString());

    reloadedA.destroy();
    sessionB.destroy();
  });

  it('builds TipTap Collaboration + CollaborationCaret extensions only when a CollabSession is provided', () => {
    expect(createDocumentExtensions()).toBe(documentExtensions);
    expect(createDocumentExtensions({ collab: null })).toBe(documentExtensions);

    const hub = new InMemoryCollabHub();
    const session = new CollabSession({
      roomId: 'room-ext',
      transport: 'in-memory',
      hub,
      persistence: null,
      user: { name: 'Sasha', color: '#0f766e' },
    });

    const exts = createDocumentExtensions({ collab: session });
    const names = exts.map((e) => (e as { name?: string }).name);
    expect(names).toContain('collaboration');
    expect(names).toContain('collaborationCaret');

    session.destroy();
  });

  it('syncs two Y.Docs through the bundled Node y-websocket relay server (scripts/collab-server.mjs)', async () => {
    const relay = await startCollabServer({ port: 0, host: '127.0.0.1', quiet: true });
    const doc1 = new Y.Doc();
    const doc2 = new Y.Doc();
    const p1 = new WebsocketProvider(`ws://127.0.0.1:${relay.port}`, 'lan-room', doc1, {
      WebSocketPolyfill: WebSocket as unknown as typeof globalThis.WebSocket,
    });
    const p2 = new WebsocketProvider(`ws://127.0.0.1:${relay.port}`, 'lan-room', doc2, {
      WebSocketPolyfill: WebSocket as unknown as typeof globalThis.WebSocket,
    });

    try {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Relay sync timeout')), 5000);
        const check = () => {
          if (doc2.getText('shared').toString() === 'Synced over LAN relay!') {
            clearTimeout(timer);
            resolve();
          }
        };
        doc2.on('update', check);
        p1.on('status', (ev: { status: string }) => {
          if (ev.status === 'connected' && doc1.getText('shared').length === 0) {
            doc1.getText('shared').insert(0, 'Synced over LAN relay!');
          }
        });
      });
      expect(doc2.getText('shared').toString()).toBe('Synced over LAN relay!');
    } finally {
      p1.destroy();
      p2.destroy();
      doc1.destroy();
      doc2.destroy();
      await relay.close();
    }
  });
});
