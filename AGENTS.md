# Folio

Local-first office app, version 1.0.0. Windows desktop is Tauri 2 (`src-tauri`, crate `folio_lib`). The browser build is Vite on port 5188, using the File System Access API with a download fallback. There is no PWA manifest and no service worker. Files stay on the machine: no accounts, telemetry, or uploads.

`spec/` holds the longer product rules. Open a spec when the task changes that area. This file is the map of the app as it is built, and the working constraint for every edit.

## Rules

- Sanitize HTML in `src/document/sanitize.ts` (DOMPurify) before parse or render. `EditorState` holds Tiptap `JSONContent`, FortuneSheet sheets, `PresentationModel`, PDF bytes, or picture bytes. HTML stays inside adapters. SVG pictures are shown as images and are not parsed as HTML.
- Reject `.doc`, `.xls`, `.ppt`, and OLE headers (`D0 CF 11 E0`) in `src/files/detect.ts`. Do not add a binary parser. Keep the messages already in that file.
- `.docm`, `.xlsm`, `.pptm`: import the body, strip macros, set `isMacroFile`, and warn on `ImportReport`. Never execute macros. A macro path is not a safe save path and is never overwritten.
- Do not send document bytes, analytics, or identifiers over the network. Do not add remote script or font hosts. Bundled fonts live under `public/fonts`. The PDF.js worker stays bundled.
- New UI copy says Document, Spreadsheet, or Presentation. Do not add Word, Excel, PowerPoint, or Microsoft. A few dialog filters and MIME strings already use those names; do not copy them into new UI.
- User-facing strings go through `src/i18n` (`en.json` and `uk.json`). Add both languages together. Document, cell, and slide text is not translated.
- Chrome colors live in `src/styles/theme.css`. Theme changes recolor chrome only. Authored page, cell, slide, and export colors stay as written.
- No Electron. Editors (`src/document`, `src/spreadsheet`, `src/slides`, `src/pdf`, `src/image`) must not import `@tauri-apps/*` or `src/platform/desktop.ts`. Host and OS I/O go through `src/platform`.
- Desktop disk I/O goes through the Rust commands in `src-tauri/src/lib.rs`. `folio_read` and `folio_write` allow only paths added this session: open dialog, save dialog, an existing CLI file arg, a window drop, or `folio_allow_path`. `folio_write` writes `name.folio-tmp` and replaces the target with `MoveFileExW`. A failed write leaves the previous file in place.
- One full path is one open tab. On Windows the path is compared case-insensitively with slashes normalized. In the browser, identity is `FileSystemHandle.isSameEntry`. Desktop windows share that rule through `folio_register_window_paths`, `folio_find_path_owner`, and `folio_focus_window`.

## What is built

### Shell

- Home, file tabs, and a `+` chip. Home is not a file. The ribbon and status bar stay hidden on Home. A drop opens files only when it lands on the visible Home surface. The cursor may be reported in logical or physical pixels; either reading that hits Home counts.
- In-window split view of two open tabs. On desktop, a tab can detach into its own window. The browser adapter no-ops detach.
- File ribbon, Quick Access (Save, Undo, Redo, Print), command search (`Alt+Q` / `Ctrl+Q`), Alt key tips, shortcut panel (`?`), and cross-tab search (`Ctrl+Shift+F`).
- Backstage lists properties, drafts, recents, and the template gallery (`src/templates`). The Start screen and Backstage → New show the same gallery (`src/templates/TemplateGallery.tsx`): 18 built-in templates (documents: blank, letter, cover letter, resume, report, invoice, meeting notes, contract; spreadsheets: budget, invoice, schedule, to-do, sales tracker, month; presentations: blank, pitch, report, photo album) with SVG thumbnails rendered from the template model (`src/templates/thumbnail.ts`). New templates live in `src/templates/gallery.ts` and follow the UI language for their text. "New from template" or a click on the preview opens a new dirty tab. File → Info → "Save as template" stores the current document, spreadsheet, or presentation as a user template in app data (`user_templates.json`, see below); user templates can be deleted from the gallery.
- Settings and About. Appearance is `system`, `light`, or `dark` (`folio_theme`, default `system`). Accents are Document blue `#0f6cbd`, Spreadsheet green `#107c41`, and Presentation orange `#c43e1c`. `--folio-teal` aliases the active accent. `data-theme` and `data-folio-kind` sit on the document element.
- UI language is English or Ukrainian (`folio_ui_lang`, button `EN` / `UA`). With no saved choice, the desktop build starts in Ukrainian when the Windows country is `UA`. The browser build uses `navigator.language`.
- Ribbon collapse is `folio_ribbon_collapsed`. Single click selects a tab. Double-click, `Ctrl+F1`, or the chevron toggles the tool strip.
- Drafts use IndexedDB (`idb-keyval`, key `folio_draft_*`) about 1.5s after a dirty edit. Recents are one shared list (`src/files/recent.ts`) used by the Start screen, Backstage → Open, and the file manager ("Recent Files" button). Each entry can be pinned, removed from the list, or revealed in the file manager; entries whose file is gone (parent folder still exists) are marked "Missing". The list is stored in app data: desktop `<app data>/folio-state/recent_files.json` through `folio_app_state_read` / `folio_app_state_write` (`src-tauri/src/app_store.rs`, portable builds use the portable data folder), browser IndexedDB with a localStorage fallback. The legacy IndexedDB key `folio_recent_files` is migrated on first read and kept in step. PDF and picture tabs become dirty when their bytes change.
- Save writes the existing safe path. Save As, F12, and a missing path open the save dialog. A newer disk copy asks Overwrite, Save As, or Cancel. Import loss (skipped features, warnings, or a fallback parse) requires Save a Copy. Lossy switches to txt, md, csv, or tsv warn first. New names are `DocumentN.docx`, `WorkbookN.xlsx`, and `PresentationN.pptx`.
- The window title is `Folio — {file name}` plus ` *` when the active tab is dirty, or `Folio` on Home. Closing a dirty tab asks Save, Don't save, or Cancel, then the desktop handler destroys the window.
- Print (`Ctrl+P`) uses the host print dialog. Documents, spreadsheets, and presentations open the Print / Export to PDF dialog with a live preview (page range, orientation, paper, margins, scale, comments or notes). PDFs ask for the current page or all pages when there is more than one.

Ribbon tabs (`src/shell/ribbon/tabs.ts`):

| Kind | Tabs |
| --- | --- |
| Document | File, Home, Insert, Layout, References, Review, View. Table and Picture appear while a table or picture is selected. |
| Spreadsheet | File, Home, Insert, Formulas, Layout, Data, View |
| Presentation | File, Home, Insert, Design, Transitions, Animations, Slide Show, View |
| PDF | File, Tools |
| Picture | File, View, Picture |

`src/shell/commands.ts` is the shared command list for search, key tips, and shortcuts. Many ribbon buttons call the editor handle directly and are not in that list.

### Document

Tiptap (`src/document`). Home covers clipboard, format painter, font, paragraph, styles (Normal, Title, Heading 1–3, Quote), and find. Insert covers tables, pictures, links, dividers, page breaks, section breaks, a symbol set, and a plain-text equation. Layout covers Letter and A4, margins in millimeters (inches in English, centimeters in Ukrainian), columns, headers, footers, and page numbers. References covers a table of contents and footnotes. Review covers track changes and comments. View covers the headings outline, local spell check, and zoom.

Spell check uses the bundled English and Ukrainian word lists in `src/document/spell/dictionaries.ts` plus a user dictionary. It is not a full language dictionary.

Page setup round-trips in docx. Headers and footers round-trip in docx. ODT keeps page setup and footnotes. RTF, Markdown, HTML, and plain text keep page setup for the session and for drafts; those bytes do not store a page box.

### Spreadsheet

FortuneSheet (`src/spreadsheet`). Its toolbar and sheet tabs stay hidden. Folio draws the ribbon, the formula bar, and `SheetTabBar`.

Home covers font, fill, alignment, wrap, merge, number formats (General, number, percent, thousands, currency, date, time), borders, conditional formatting, format-as-table, format painter, comments, and row or column insert, delete, and clear. Insert covers a pivot table, charts (column, bar, line, pie, scatter), and a new sheet. Formulas covers the function list, AutoSum, names, precedent traces, and show-formulas. Data covers sort, filter, fill series or copy, validation lists, text to columns, remove duplicates, and a sheet-protection flag. Layout covers print setup: fit to width, repeat header row, and gridlines. View covers freeze and unfreeze, including freeze at the selection. The status bar shows count, sum, and average for the selection.

Charts and pivots are local. Pivot aggregations are sum, count, average, min, and max. `ooxmlChartsPivot.ts` writes their xlsx parts back on save. CSV and TSV write the active sheet's displayed values.

### Presentation

`src/slides`. Slide sizes are 16:9, 16:10, and 4:3. Layouts include blank, title, title and content, and two content. The thumbnail rail stays in the editor.

Objects are text boxes, tables, pictures, shapes (rectangle, rounded rectangle, oval, triangle, diamond, arrow, star, callout, line), and one local mp4 per slide. A second video on the same slide is refused. Non-mp4 video is refused. Playback pauses when the slide changes. The playhead is not saved. There is no transcode, online video, volume, or loop.

Arrange covers align, distribute, z-order, group, ungroup, shadow, snap to grid, and center guides. Undo and redo keep a stack of content snapshots (about 40). Design covers size, slide master, and the Paper, Ink, and Teal palettes. Transitions are none, fade, push, wipe, and split, with Apply to All. Animations on a selected object are appear, fade in, fly in, and zoom. There is no transition sound. Slide Show starts from the beginning (F5) or the current slide (Shift+F5). Presenter View opens a desktop aux window, and opens inside the same window in the browser. Speaker notes sit under the canvas. Find covers objects, table cells, and notes.

### PDF

`pdfjs-dist` renders pages. Search, zoom, and page navigation live on the viewer. Tools (`src/pdf/pdfTools.ts`, pdf-lib) merge files, extract a page range, rotate pages, add a highlight, a note, or free text, stamp a signature PNG, and fill existing form fields. Those edits replace the tab bytes. Merge and extract can also open a new dirty PDF tab with no path.

Save as PDF (`src/pdf/exportPdf.ts`) writes a new PDF from a Document, Spreadsheet, or Presentation and does not retarget that tab. It opens the same Print / Export to PDF dialog, and its output matches Print. Layout lives in `src/pdf/documentPdf.ts`, `sheetPdf.ts`, and `slidePdf.ts`; see `spec/file-pipelines.md` section 11. `src/pdf/fontkitSafe.ts` keeps subset glyph offsets even so embedded glyphs render. Edit as Document extracts selectable text and embedded rasters into a new dirty docx tab. The PDF tab stays open.

OCR calls Windows OCR through `folio_ocr_image_bytes`. The browser adapter throws. There is no native PDF vector editor.

### Pictures

`src/image`. Open png, jpg, jpeg, gif, webp, bmp, and svg. The Picture tab rotates, flips, crops, and changes brightness. An edit stores one PNG frame. GIF, BMP, and SVG keep their original bytes until that edit. Save can write PNG, JPEG, or WEBP.

### Fonts

Bundled OFL families are indexed by `src/fonts/catalog.json` and served from `public/fonts`. The user can import `.ttf` and `.otf`. Desktop stores them with `folio_font_list`, `folio_font_put`, `folio_font_read`, and `folio_font_remove`. The browser stores them in IndexedDB under `folio_custom_fonts`.

### AI assistant and plugins

- The optional AI assistant is off by default (`src/ai/`). Provider settings (preset, protocol, base URL, model) live in `folio_ai_settings`. The API key goes to the OS credential store on desktop (`folio_ai_secret_*`, service `folio-ai`) and stays in page memory in the browser. It is never written to `localStorage`. Desktop requests go through Rust (`src-tauri/src/ai.rs`, `ureq`) and stream back over a Tauri channel; the browser uses `fetch`. Only an explicit user action sends text, and only to the configured endpoint.
- AI edits are shown in a preview first and applied as one undoable step through `src/extensions/facade.ts`. Documents use one Tiptap transaction, sheets use the FortuneSheet API, and slides use `replacePresentation` on the slide editor handle.
- Plugins and macros (`src/plugins/`) use Plugin API v1 from `src/plugins/api.ts`. They run in `<iframe sandbox="allow-scripts">` frames with `connect-src 'none'`, talk over postMessage RPC, and are limited by the permission manifest (`src/plugins/host.ts`). See `docs/plugins.md`. Examples are in `examples/plugins`. This does not change the rule that Office VBA macros are stripped and never run.
- `ExtensionsHost` (`src/extensions/ExtensionsHost.tsx`) adds the bar under the ribbon with the AI toggle, Macros, and plugin buttons, and portals the AI panel into `.folio-workspace`.

### File manager and editors

- Quick view (`Ctrl+Q`) previews images, text, DOCX/ODT (text), XLSX (sheet tabs and a cell grid), PPTX (text per slide), and PDF (embedded viewer plus extracted text). Extractors are in `src/drive/textExtract.ts` and use JSZip and pdf.js. "Open in Folio" is in the quick view header and in the row context menu.
- "Show in file manager" in File → Info, and the folder icon on recent entries, opens the file manager at the file's folder, puts the cursor on the file, and turns quick view on (`revealPath` / `revealNonce` on `DriveView`).
- "Search in files" in the file manager toolbar searches text inside DOCX, XLSX, PPTX, ODT, PDF, TXT, MD, CSV, TSV, RTF, and HTML in the active folder, optionally with subfolders and case matching. Extraction runs in a Web Worker (`src/drive/contentSearch.worker.ts`) with progress and cancel; results show a highlighted snippet, match count, "Open in Folio", and "Show in folder". The search loop is `src/drive/contentSearchCore.ts`; the worker client is `src/drive/contentSearchClient.ts`. The older Alt+F7 content search stays as it was.

### Sync and experimental collaboration
- Sync engine (`src-tauri/src/sync.rs`, `src/sync/`, `docs/sync.md`): Two-way manifest-based sync (`mtime + size + SHA-256`) with conflict copies (`(conflict <date>)`) and UI resolution (`SyncDialog`). Supports **Folder sync** (disk, SMB, cloud desktop folders), **WebDAV** (OS keychain credentials via `keyring`), and **OneDrive / Google Drive** OAuth 2.0 PKCE clients (disabled in UI until the user configures their own OAuth Client ID).
- Collaborative editing (`src/collab/`, `scripts/collab-server.mjs`, `docs/collaboration.md`): Behind an experimental feature flag in Settings (`folio:experimental:collab`, off by default). Binds TipTap documents to Yjs (`@tiptap/extension-collaboration` + `@tiptap/extension-collaboration-caret`) with shared presence, IndexedDB offline persistence (`idb-keyval`), optional WebRTC, and a bundled LAN WebSocket relay (`npm run collab:server`). Spreadsheets and slides collaboration are out of scope for now.

### Autosave and crash recovery

- `src/recovery/` keeps recovery snapshots of dirty tabs: documents, spreadsheets, presentations, and edited PDF or picture tabs. Snapshots are written 2s after the last edit and again on the interval from Settings. Unchanged tabs are not rewritten.
- Desktop snapshots are JSON files in `<app data>/recovery/snapshots/`, written by `folio_recovery_write` in `src-tauri/src/recovery.rs` (temporary file, then rename). Browser snapshots are in IndexedDB under `folio_recovery_snapshot_*`. The older IndexedDB drafts (`folio_draft_*`) are still written and are offered as well.
- Each window records a session in `recovery/sessions/` (`running`, with a heartbeat, or `clean`). On startup, snapshots of sessions that ended `running` and are not alive (Web Locks, or a stale heartbeat) are listed in the Recovery dialog with Restore and Discard. Snapshots of windows that are still open are left alone. A normal window close marks the session `clean`.
- A snapshot is removed when its tab is saved, closed, or no longer dirty. Settings (`folio_autosave`): on/off, interval 10–3600 s, and "Also save to the original file". That option writes only files that already have a path or handle, never prompts, and skips files changed on disk, macro paths, and files that need Save a Copy.

## Where to change things

- Shell and file flow: `src/App.tsx`, `src/shell/`, `src/files/open.ts`, `src/files/save.ts`, `src/files/session.ts`, `src/files/tabs.ts`.
- Ribbon: `src/shell/Ribbon.tsx` and `src/shell/ribbon/`.
- Platform: `src/platform/types.ts` (`PlatformAdapter`), `desktop.ts`, `browser.ts`, `index.ts`. `__TAURI_INTERNALS__` selects the desktop adapter.
- Formats: `src/files/detect.ts`, then `src/document/`, `src/spreadsheet/adapters.ts`, `src/slides/pptxAdapter.ts`, `src/pdf/`, `src/image/`.
- Rust commands live in `src-tauri/src/lib.rs`. `src-tauri/src/main.rs` only calls `folio_lib::run()`.

- Desktop disk I/O goes through the Rust commands in `src-tauri/src/lib.rs` and `src-tauri/src/drive.rs`. `folio_read` and `folio_write` allow only paths added this session: open dialog, save dialog, an existing CLI file arg, a window drop, or `folio_allow_path`. File drive uses a separate session set, `drive_roots`, which is not written to `trusted_paths.json`. `folio_drive_allow_file` is the only drive command that adds a path to the document allow-list, and only the resolved file. The rules are in `spec/file-drive.md`.

## Desktop

Window is `1280×800`, minimum `960×640`. The installer is NSIS. WebView2 uses `downloadBootstrapper`. App id is `app.folio.local`. A second launch focuses `main` and emits `folio://open-file` with the path. Startup CLI file args are allow-listed. A window drop is allow-listed in Rust. `DesktopPlatformAdapter` reads and opens it only when the drop lands on the visible Home surface.

Shell associations, and no others: `docx odt rtf txt md html htm xlsx csv tsv pptx pdf png jpg jpeg gif webp svg bmp zip 7z rar tar gz tgz bz2 tbz2 tbz xz txz zst`. SoftMaker extensions are not registered.

Document IPC: `folio_pick_open`, `folio_pick_save`, `folio_read`, `folio_write`, `folio_allow_path`, `folio_path_status`, `folio_take_launch_paths`, `folio_choose`, `folio_user_region`, `folio_pick_fonts`, `folio_font_list`, `folio_font_put`, `folio_font_read`, `folio_font_remove`, `folio_register_window_paths`, `folio_find_path_owner`, `folio_focus_window`, `folio_detach_tab`, `folio_take_window_payload`, `folio_create_aux_window`, `folio_ocr_image_bytes`, `folio_portable_info`, `folio_portable_apply_associations`, `folio_portable_remove_associations`, `folio_open_data_dir`. File drive IPC is the `folio_drive_*` commands in `src-tauri/src/drive.rs`, `src-tauri/src/win_shell.rs`, and `src-tauri/src/network.rs`. `folio_drive_read` and `folio_drive_zip_read` return raw bytes. `folio_read` stays a JSON byte list.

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
| txt, md, html | yes | yes | text; markdown-it + DOMPurify in, turndown out. `.markdown` sniffs as md and is not a shell association |
| xlsx, csv, tsv | yes | yes | ExcelJS ↔ FortuneSheet; RFC 4180 for csv/tsv |
| pptx | yes | yes | slide XML in; pptxgenjs out |
| tmdx, tmd | yes | yes (as tmdx) | same pipeline as docx; `.tmd` opens as a dirty `.tmdx` with no save path |
| pmdx, pmd | yes | yes (as pmdx) | same pipeline as xlsx; `.pmd` opens as a dirty `.pmdx` with no save path |
| prdx, prd | yes | yes (as prdx) | same pipeline as pptx; `.prd` opens as a dirty `.prdx` with no save path |
| pdf | yes | yes (edited bytes) | pdfjs-dist in; pdf-lib for tools; original bytes until a tool changes them. Save as PDF from the other editors is a separate file |
| png, jpg, jpeg, gif, webp, bmp, svg | yes | yes | picture bytes in; canvas writes PNG, JPEG, and WEBP. GIF, BMP, and SVG keep their bytes until an edit, which stores one PNG frame |

To add a format: sniff it in `detect.ts`, import into the in-app model, export from that model, add a fixture under `fixtures/`, and add a Vitest file under `tests/`. Open and save go through `src/files/open.ts` and `save.ts` only.

## Commands

`npm run dev` (port 5188) · `npm test` · `npm run test:e2e` · `npm run lint` · `npm run typecheck` · `npm run build` · `npm run desktop` · `npm run desktop:build` (NSIS under `src-tauri/target/release/bundle/nsis/`) · `npm run portable` · `npm run desktop:portable` (zip under `src-tauri/target/release/bundle/portable/`). A folder with `portable.txt` beside the executable (or a build with `--features portable`) stores fonts, trusted paths, and the WebView profile in `data` next to that executable. The `@` alias maps to `src/`.

Vitest lives in `tests/`. Playwright lives in `e2e/`. A private compatibility corpus is `tests/compatibility_corpus.test.ts` with `FOLIO_COMPAT_DIR` set outside the repository. That test reads files in memory and does not upload or rewrite them.

## Tooling, CI, and updates (2027)

- Node 24 is pinned in `.nvmrc` and `engines`. The Vitest setup (`tests/fixtures_setup.ts`) installs a fresh in-memory `localStorage`/`sessionStorage` per test file, so `npm test` passes on Node 24 and 25 and storage does not leak between parallel workers.
- `react-hooks/exhaustive-deps` is an oxlint error. Use `src/drive/useLatest.ts` to read the latest callback inside an effect without re-running it.
- Portable mode lives in `src-tauri/src/portable.rs`: portable = `--features portable` or `portable.txt` beside the executable. See `spec/desktop-windows.md` section 6.
- CI runs on Windows, Ubuntu, and macOS. `.github/workflows/release.yml` builds installers on `v*` tags and publishes updater signatures when `TAURI_SIGNING_PRIVATE_KEY` is set.
- Auto-update uses `tauri-plugin-updater` and `tauri-plugin-process`. The UI is in Settings -> About (`src/shell/SettingsDialog.tsx`) and calls `src/platform/updater.ts`, which loads the plugins lazily and only in the desktop app. Checks happen only when the user clicks. The endpoint is the latest GitHub release `latest.json`. The updater private key is not in the repository.

## Round-trip corpus

- `tests/fixtures/roundtrip/` holds `docx-report.docx`, `docx-review.docx`, `xlsx-analysis.xlsx`, and `pptx-deck.pptx`, generated by `scripts/generate-roundtrip-fixtures.py` (python-docx, openpyxl, python-pptx). The files are committed.
- `tests/roundtrip_corpus.test.ts` runs import, export, and re-import through `loadFileToEditor` and `saveEditorContent`, and compares content. Known gaps are `it.todo`: color-scale conditional formatting, and placeholder positions inherited from slide layouts.
- `src/spreadsheet/xlsxCompat.ts` rewrites xlsx packages into the layout ExcelJS reads (prefixed drawing namespaces, `xl/commentsN.xml`, `xl/drawings/vmlDrawingN.vml`, comment text in runs) before `importXlsx` loads them.

## Out of scope

Folio-hosted collaboration or sync servers and Folio accounts (sync and the experimental collaboration use the user's own folder, WebDAV server, OAuth client, or LAN relay). Office VBA execution (Folio's own JavaScript plugins and macros run sandboxed instead; see `docs/plugins.md`). Office 97–2003 binary parsers. Total Commander binary plugins (WCX/WFX). Opening a file with another program is supported only as an explicit desktop File drive action (`Shift+Enter`, "Open with"). Desktop File drive supports explicit user-initiated UNC/mapped network shares and FTP/FTPS/SFTP sessions with OS Credential Manager storage; browser builds hide all network/FTP UI.
