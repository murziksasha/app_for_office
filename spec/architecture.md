# Architecture Specification

## 1. System Layers

### The Rule
Folio is organized into four strictly segregated architectural tiers:

```
┌────────────────────────────────────────────────────────┐
│                   Shell Tier                           │
│  (StartScreen, Ribbon, StatusBar, Dialogs, Hotkeys)    │
└───────────────────────────┬────────────────────────────┘
                            │
┌───────────────────────────▼────────────────────────────┐
│                  Platform Tier                         │
│  (src/platform: browserAdapter vs desktopAdapter)      │
└───────────────────────────┬────────────────────────────┘
                            │
┌───────────────────────────▼────────────────────────────┐
│                   Editor Tier                          │
│  (DocumentEditor, SpreadsheetEditor, SlideEditor, PDF) │
└───────────────────────────┬────────────────────────────┘
                            │
┌───────────────────────────▼────────────────────────────┐
│                  Adapters Tier                         │
│  (docx, odt, rtf, textMdHtml, exceljs, pptxAdapter)    │
└────────────────────────────────────────────────────────┘
```

1. **Shell Tier**: Manages UI chrome, file switching, autosave draft timeouts, modal dialogs, and window state.
2. **Platform Tier**: Encapsulates all interactions with the operating system or browser host (`pickFile`, `saveFile`, `readFile`, `setWindowTitle`, `setupCloseGuard`, `setupFileDropHandler`). Editors do not register a drop target.
3. **Editor Tier**: Provides interactive canvas rendering for documents (Tiptap ProseMirror), spreadsheets (FortuneSheet), presentations (slide thumbnail grid and element inspector), and PDFs (PDF.js).
4. **Adapters Tier**: Implements format parsing and serialization, converting between raw disk/network bytes and structured in-app models.

### The Reason
Strict tier separation prevents UI editors from depending on platform-specific APIs (e.g. Tauri internals or Chromium file handles) or file format idiosyncrasies.

### The Check
Import analysis confirms that editors under `src/document/`, `src/spreadsheet/`, and `src/slides/` never import `src/platform/desktop` or `window.__TAURI_INTERNALS__`.

---

## 2. Unidirectional Data Flow

### The Rule
All file operations follow a strict, unidirectional data pipeline:

```
[Raw Bytes] 
    │
    ▼ (Format Sniffing & Validation)
[Importer] 
    │
    ▼ (Sanitization & Model Conversion)
[In-Memory Model] (Tiptap JSON / FortuneSheet / PresentationModel)
    │
    ▼ (Interactive Editing)
[Editor Canvas]
    │
    ▼ (Serialization on Save / Export)
[Exporter]
    │
    ▼ (Writing to Allowed Path or File Handle)
[Raw Bytes on Disk]
```

At no point does raw HTML sit on `EditorState` or pass between React components.

### The Reason
Treating the document as a structured model prevents state corruption, enables predictable undo/redo histories, eliminates HTML injection vulnerabilities, and ensures that saving does not depend on scraping the live DOM tree.

### The Check
TypeScript compiler verification ensures `EditorState.documentContent` is strictly typed as `JSONContent` (Tiptap JSON).

---

## 3. File Drive

### The Rule
File drive is shell and platform code. `src/drive/DriveView.tsx` calls `PlatformAdapter`. `src/platform/desktop.ts` invokes the `folio_drive_*` commands. `src/platform/browser.ts` delegates to `src/drive/browserDrive.ts`. Command bodies live in `src-tauri/src/drive.rs` and are registered from `src-tauri/src/lib.rs`. Editors under `src/document`, `src/spreadsheet`, `src/slides`, `src/pdf`, and `src/image` do not import `src/drive` or Tauri.

Opening a file from the drive returns bytes or a path into `src/files/open.ts`. The drive does not parse office packages itself.

### The Reason
The drive is host I/O plus a pane. Format rules stay in the adapters the rest of Folio already uses.

### The Check
[`file-drive.md`](./file-drive.md) names the commands and the tests. Import boundaries match section 1.

## Synchronization & Collaborative Editing
- **Sync (`src-tauri/src/sync.rs`, `src/sync/`):** Pluggable `SyncRemote` abstraction supporting local Folder mirroring, WebDAV (with `keyring` OS keychain secrets), and OAuth 2.0 PKCE cloud providers (OneDrive / Google Drive, gated behind user-supplied Client IDs). See `docs/sync.md`.
- **Collaborative Documents (`src/collab/`, `scripts/collab-server.mjs`):** Gated behind `folio:experimental:collab` (off by default). Uses `Y.Doc` + `y-prosemirror` / TipTap Collaboration extensions, `y-websocket` (with bundled LAN relay) or optional `y-webrtc`, and `idb-keyval` persistence for offline CRDT merges. See `docs/collaboration.md`.
