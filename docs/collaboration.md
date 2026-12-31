# Folio Collaborative Editing (Experimental)

Folio includes an **experimental** real-time collaborative editing foundation for the **Document editor** powered by [Yjs](https://yjs.dev/) CRDTs and TipTap Collaboration extensions.

> **Feature flag (OFF by default):** Enable it in **Settings → Sync & Experimental Collaboration → Enable experimental collaborative editing (Documents)**. When disabled, no collaboration UI or network connections are active.

## Architecture
- **CRDT engine:** `Y.Doc` bound to TipTap via `@tiptap/extension-collaboration` and `@tiptap/extension-collaboration-caret` (`y-prosemirror`). When a collaborative session is active, `StarterKit`'s built-in `undoRedo` is replaced by Yjs's collaborative undo manager (`yUndoPlugin`).
- **Shared presence:** Each participant broadcasts their display name and cursor color over Yjs `Awareness`, rendered as live remote carets/labels in the editor and participant badges in the Share Session dialog.
- **Offline persistence:** The `Y.Doc` binary state (`Y.encodeStateAsUpdate`) is persisted locally in IndexedDB (`idb-keyval`) keyed by room ID. Offline edits survive app reloads and merge conflict-free via Yjs CRDT when reconnecting.

## Transports

### 1. WebSocket Relay (Recommended for LAN / Self-Hosting)
Folio bundles a tiny zero-config `y-websocket` relay server in `scripts/collab-server.mjs`.

Start it on your machine or a LAN server:
```bash
npm run collab:server
# Optional custom port / host:
PORT=1234 HOST=0.0.0.0 npm run collab:server
```
The server prints both `ws://localhost:1234` and your LAN IPv4 address (e.g. `ws://192.168.1.42:1234`).
Open a document in Folio, click **Share** in the status bar, choose **WebSocket**, enter the relay URL and Room ID, and share the Room ID or session link with teammates on your network.

### 2. WebRTC (Optional Peer-to-Peer)
Select **WebRTC (P2P)** in the Share Session dialog to sync directly between peers via `y-webrtc` (uses signaling servers only for initial peer discovery).

## Scope & Next Steps
Currently supported:
- **Documents (`.docx` / TipTap):** Full Yjs CRDT text/structure sync, remote carets, presence, and offline IndexedDB persistence.

Out of scope for this foundation (planned next steps):
- **Spreadsheets (FortuneSheet):** Binding cell grids and sheet tabs to `Y.Map` / `Y.Array` with cell-level selection presence.
- **Presentations (Slides):** Binding slide lists and element geometry to `Y.Array<Y.Map>` with slide-level presence indicators.
- **End-to-end room encryption & access tokens** for untrusted public relay servers.
