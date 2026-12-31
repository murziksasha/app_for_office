#!/usr/bin/env node
/**
 * Folio Collaboration Relay Server (y-websocket compatible)
 *
 * Lightweight LAN / self-hosted WebSocket relay for Folio's experimental Yjs
 * collaborative document editing.
 *
 * Usage:
 *   npm run collab:server
 *   PORT=1234 HOST=0.0.0.0 node scripts/collab-server.mjs
 */

import http from 'node:http';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import * as Y from 'yjs';
import * as encoding from 'lib0/encoding';
import * as decoding from 'lib0/decoding';
import * as syncProtocol from 'y-protocols/sync';
import * as awarenessProtocol from 'y-protocols/awareness';

const MESSAGE_SYNC = 0;
const MESSAGE_AWARENESS = 1;

function createRoom(name) {
  const doc = new Y.Doc();
  const awareness = new awarenessProtocol.Awareness(doc);
  const conns = new Map(); // ws -> Set<clientId>

  awareness.on('update', ({ added, updated, removed }, origin) => {
    const changed = added.concat(updated, removed);
    if (origin && conns.has(origin)) {
      const controlled = conns.get(origin);
      for (const id of added) controlled.add(id);
      for (const id of removed) controlled.delete(id);
    }
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, MESSAGE_AWARENESS);
    encoding.writeVarUint8Array(
      encoder,
      awarenessProtocol.encodeAwarenessUpdate(awareness, changed)
    );
    const buff = encoding.toUint8Array(encoder);
    for (const ws of conns.keys()) {
      if (ws.readyState === 1) {
        ws.send(buff);
      }
    }
  });

  doc.on('update', (update, origin) => {
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, MESSAGE_SYNC);
    syncProtocol.writeUpdate(encoder, update);
    const buff = encoding.toUint8Array(encoder);
    for (const ws of conns.keys()) {
      if (ws !== origin && ws.readyState === 1) {
        ws.send(buff);
      }
    }
  });

  return { name, doc, awareness, conns };
}

export function startCollabServer({ port = 1234, host = '0.0.0.0', quiet = false } = {}) {
  const rooms = new Map();

  function getRoom(roomName) {
    let room = rooms.get(roomName);
    if (!room) {
      room = createRoom(roomName);
      rooms.set(roomName, room);
    }
    return room;
  }

  const server = http.createServer((req, res) => {
    if (req.url === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, rooms: rooms.size }));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end('Folio Collaboration Relay Server (y-websocket)\n');
  });

  const wss = new WebSocketServer({ server });

  wss.on('connection', (ws, req) => {
    const rawPath = (req.url || '/default').split('?')[0];
    const roomName = decodeURIComponent(rawPath.replace(/^\/+/, '')) || 'default';
    const room = getRoom(roomName);
    room.conns.set(ws, new Set());

    // Send Sync Step 1
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, MESSAGE_SYNC);
    syncProtocol.writeSyncStep1(encoder, room.doc);
    ws.send(encoding.toUint8Array(encoder));

    // Send current awareness states
    const awStates = room.awareness.getStates();
    if (awStates.size > 0) {
      const awEncoder = encoding.createEncoder();
      encoding.writeVarUint(awEncoder, MESSAGE_AWARENESS);
      encoding.writeVarUint8Array(
        awEncoder,
        awarenessProtocol.encodeAwarenessUpdate(room.awareness, Array.from(awStates.keys()))
      );
      ws.send(encoding.toUint8Array(awEncoder));
    }

    ws.on('message', (data) => {
      try {
        const message = new Uint8Array(data);
        const decoder = decoding.createDecoder(message);
        const messageType = decoding.readVarUint(decoder);
        if (messageType === MESSAGE_SYNC) {
          const respEncoder = encoding.createEncoder();
          encoding.writeVarUint(respEncoder, MESSAGE_SYNC);
          syncProtocol.readSyncMessage(decoder, respEncoder, room.doc, ws);
          if (encoding.length(respEncoder) > 1 && ws.readyState === 1) {
            ws.send(encoding.toUint8Array(respEncoder));
          }
        } else if (messageType === MESSAGE_AWARENESS) {
          awarenessProtocol.applyAwarenessUpdate(
            room.awareness,
            decoding.readVarUint8Array(decoder),
            ws
          );
        }
      } catch (err) {
        if (!quiet) console.error('[collab-server] message error:', err);
      }
    });

    ws.on('close', () => {
      const controlled = room.conns.get(ws);
      room.conns.delete(ws);
      if (controlled && controlled.size > 0) {
        awarenessProtocol.removeAwarenessStates(
          room.awareness,
          Array.from(controlled),
          null
        );
      }
      if (room.conns.size === 0) {
        room.awareness.destroy();
        room.doc.destroy();
        rooms.delete(roomName);
      }
    });
  });

  return new Promise((resolve) => {
    server.listen(port, host, () => {
      const addr = server.address();
      const actualPort = typeof addr === 'object' && addr ? addr.port : port;
      if (!quiet) {
        console.log(`Folio Collaboration Relay listening on ws://localhost:${actualPort}`);
        const nets = os.networkInterfaces();
        for (const list of Object.values(nets)) {
          for (const net of list || []) {
            if (net.family === 'IPv4' && !net.internal) {
              console.log(`  LAN: ws://${net.address}:${actualPort}`);
            }
          }
        }
      }
      resolve({
        port: actualPort,
        server,
        wss,
        close: () =>
          new Promise((res) => {
            for (const client of wss.clients) client.terminate();
            wss.close(() => server.close(() => res()));
          }),
      });
    });
  });
}

// Run directly as CLI
const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const portArgIdx = process.argv.indexOf('--port');
  const hostArgIdx = process.argv.indexOf('--host');
  const port = Number(
    (portArgIdx >= 0 ? process.argv[portArgIdx + 1] : undefined) || process.env.PORT || 1234
  );
  const host =
    (hostArgIdx >= 0 ? process.argv[hostArgIdx + 1] : undefined) || process.env.HOST || '0.0.0.0';
  void startCollabServer({ port, host });
}
