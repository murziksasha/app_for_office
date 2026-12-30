# Folio

Local-first office app. Windows desktop is Tauri 2 (`src-tauri`). The browser build is Vite on port 5188, using the File System Access API with a download fallback. There is no PWA manifest and no service worker. Files stay on the machine: no accounts, telemetry, or uploads.

`spec/` holds the long product rules. Open a spec only when the task changes that area. This file is the working constraint for every edit.

## Rules

- Sanitize HTML in `src/document/sanitize.ts` (DOMPurify) before parse or render. `EditorState` holds Tiptap `JSONContent`, FortuneSheet sheets, `PresentationModel`, or picture bytes. HTML stays inside adapters. SVG pictures are shown as images and are not parsed as HTML.
- Reject `.doc`, `.xls`, `.ppt`, and OLE headers (`D0 CF 11 E0`) in `src/files/detect.ts`. Do not add a binary parser. Keep the messages already in that file.
- `.docm`, `.xlsm`, `.pptm`: import the body, strip macros, set `isMacroFile`, and warn on `ImportReport`. Never execute macros.
- Do not send document bytes, analytics, or identifiers over the network. Do not add remote script or font hosts. The PDF.js worker stays bundled.
- New UI copy says Document, Spreadsheet, or Presentation. Do not add Word, Excel, PowerPoint, or Microsoft. A few dialog filters and MIME strings already use those names; do not copy them into new UI.
- No Electron. Editors (`src/document`, `src/spreadsheet`, `src/slides`, `src/pdf`, `src/image`) must not import `@tauri-apps/*` or `src/platform/desktop.ts`. Host and OS I/O go through `src/platform`.
- Desktop disk I/O goes through the Rust commands in `src-tauri/src/lib.rs` and `src-tauri/src/drive.rs`. `folio_read` and `folio_write` allow only paths added this session: open dialog, save dialog, an existing CLI file arg, a window drop, or `folio_allow_path`. File drive uses a separate session set, `drive_roots`, which is not written to `trusted_paths.json`. `folio_drive_allow_file` is the only drive command that adds a path to the document allow-list, and only the resolved file. The rules are in `spec/file-drive.md`.

## Where to change things

- Shell and file flow: `src/App.tsx`, `src/shell/`, `src/files/open.ts`, `src/files/save.ts`.
- File drive: `src/drive/`, `src-tauri/src/drive.rs`, `src-tauri/src/archive.rs`, and the drive methods on `PlatformAdapter`. Call them from `App.tsx` or `src/drive/`. Do not call them from an editor. Archives are browsed in File drive. Extract writes a folder named after the archive. Save as archive writes zip, 7z, tar, or a single-file stream. RAR can be opened and extracted. Folio does not write RAR.
- Platform: `src/platform/types.ts` (`PlatformAdapter`), `desktop.ts`, `browser.ts`, `index.ts`. `__TAURI_INTERNALS__` selects the desktop adapter.
- Formats: `src/files/detect.ts`, then `src/document/`, `src/spreadsheet/adapters.ts`, `src/slides/pptxAdapter.ts`, `src/pdf/PdfViewer.tsx`, `src/image/`.
- Drafts and recents use IndexedDB (`idb-keyval`). Drafts use `folio_draft_*` and save 1.5s after a dirty edit. Recents use `folio_recent_files` (browser handle or desktop path).
- Rust commands live in `src-tauri/src/lib.rs` (crate `folio_lib`). File drive commands live in `src-tauri/src/drive.rs` and are registered from `lib.rs`. `src-tauri/src/main.rs` only calls `folio_lib::run()`.

## Desktop (already built)

Window is `1280×800`, minimum `960×640`. The installer is NSIS. WebView2 uses `downloadBootstrapper`. App id is `app.folio.local`. A second launch focuses `main` and emits `folio://open-file` with the path. Startup CLI file args are allow-listed. A window drop is allow-listed in Rust. `DesktopPlatformAdapter` reads and opens it only when the drop lands on the visible Home surface. The cursor may be reported in logical or physical pixels; either reading that hits Home counts. Save writes the existing path with `folio_write` and calls `folio_pick_save` only when there is no path. The title is `Folio - {name}`, with ` *` when dirty. Closing with unsaved edits asks, then destroys the window.

Shell associations, and no others: `docx odt rtf txt md html htm xlsx csv tsv pptx pdf png jpg jpeg gif webp svg bmp zip 7z rar tar gz tgz bz2 tbz2 tbz xz txz zst`.

Document IPC: `folio_pick_open`, `folio_pick_save`, `folio_read`, `folio_write`, `folio_allow_path`, `folio_user_region`. File drive IPC is the `folio_drive_*` commands in `src-tauri/src/drive.rs`. `folio_drive_read` and `folio_drive_zip_read` return raw bytes. `folio_read` stays a JSON byte list.

### Adding a desktop feature

1. Add the command in `src-tauri/src/lib.rs`, or in `src-tauri/src/drive.rs` for File drive, and register it in `generate_handler!`. A document path checks `AppState::is_allowed`. A File drive path checks `drive_roots` in `drive.rs`.
2. Add the method on `PlatformAdapter`. Implement it in `desktop.ts` with `tauriInvoke`. Give `browser.ts` a real fallback or an explicit no-op. Export it from `src/platform/index.ts`.
3. Call it from `App.tsx` or `src/shell/`. Do not call Tauri from an editor.
4. Do not add a plugin that phones home. `app.security.csp` is null; do not open it to the network.
5. Register file types only in `src-tauri/tauri.conf.json` `bundle.fileAssociations`, and only for formats Folio already opens.

## Formats

| Ext | In | Out | Engine |
| --- | --- | --- | --- |
| docx | yes | yes | JSZip + fast-xml-parser; mammoth if that parse fails; write with `docx` |
| odt | yes | yes | ZIP/XML (`content.xml`) |
| rtf | yes | yes | tokenizer / writer |
| txt, md, html | yes | yes | text; markdown-it + DOMPurify in, turndown out |
| xlsx, csv, tsv | yes | yes | ExcelJS ↔ FortuneSheet; RFC 4180 for csv/tsv |
| pptx | yes | yes | slide XML in; pptxgenjs out |
| tmdx, tmd | yes | yes (as tmdx) | same pipeline as docx; `.tmd` opens as a dirty `.tmdx` with no save path |
| pmdx, pmd | yes | yes (as pmdx) | same pipeline as xlsx; `.pmd` opens as a dirty `.pmdx` with no save path |
| prdx, prd | yes | yes (as prdx) | same pipeline as pptx; `.prd` opens as a dirty `.prdx` with no save path |
| pdf | yes | no | pdfjs-dist (viewer in, original bytes out; Edit as Document extracts to new docx; Save as PDF writes from editors) |
| png, jpg, jpeg, gif, webp, bmp, svg | yes | yes | picture bytes in; canvas writes PNG, JPEG, and WEBP. GIF, BMP, and SVG keep their bytes until an edit, which stores one PNG frame. SVG is not parsed as HTML |

To add a format: sniff it in `detect.ts`, import into the in-app model, export from that model, add a fixture under `fixtures/`, and add a Vitest file under `tests/`. Open and save go through `src/files/open.ts` and `save.ts` only.

## Commands

`npm run dev` (port 5188) · `npm test` · `npm run test:e2e` · `npm run build` · `npm run desktop` · `npm run desktop:build` (NSIS under `src-tauri/target/release/bundle/nsis/`) · `npm run desktop:portable` (zip under `src-tauri/target/release/bundle/portable/`). A folder with `portable.txt` beside the executable stores fonts, trusted paths, and the WebView profile in `data` next to that executable and uses instance id `app.folio.portable`. The `@` alias maps to `src/`.

## Out of scope

Collaboration and cloud sync. Pivot tables and live charts. Slide animation and transition sound. One embedded mp4 per slide, with sound, is supported. Native PDF vector editing, annotations, and OCR (Edit as Document and Save as PDF are supported). Office 97–2003 binary parsers. Macro runtimes. Total Commander binary plugins (WCX/WFX). Opening a file with another program is supported only as an explicit desktop File drive action (`Shift+Enter`, "Open with"). Desktop File drive supports explicit user-initiated UNC/mapped network shares and FTP/FTPS/SFTP sessions with OS Credential Manager storage; browser builds hide all network/FTP UI.
