# Folio — Local-First Office App

**Folio** is a local-first office application for the desktop (Windows, macOS, and Linux) and the browser. It opens, edits, and saves everyday documents, spreadsheets, and presentations directly on your computer with no account, tracking, or cloud uploads. The Windows app uses Tauri 2; the browser build uses the File System Access API where available.

In Chromium-based browsers (Chrome, Edge), Folio uses the **File System Access API** to save changes back to the original file in place. Other browsers download a copy. If import notices identify features that cannot survive a save, Folio requires Save a Copy so the original stays intact.

---

## Key Features

- **Documents**:
  - Paper layout (Letter and A4 page formats, zoom, print)
  - Print / Export to PDF dialog with live preview, page range, paper, orientation, margins, and scale; PDF output follows the on-screen layout
  - Formats: Open `.docx`, `.odt`, `.rtf`, `.txt`, `.md`, `.html` / `.htm`; Save `.docx`, `.odt`, `.rtf`, `.md`, `.html`, `.txt`, plus Print (browser PDF)
  - Marks & blocks: bold, italic, underline, superscript, subscript, clear formatting, line spacing (1.0, 1.15, 1.5, 2.0), strikethrough, font family, font size, text colors, highlight, headings 1–6, alignment, bullets, numbering, links, images, tables, dividers, page breaks
  - Headings outline: Dockable left navigation pane listing document headings 1–3 with one-click caret navigation
  - Styles gallery: Ribbon gallery for quick application of Normal, Title, Heading 1–3, and Quote styles, fully round-tripped through `w:pStyle`
  - Table of Contents: Dynamic multi-level table of contents with page numbering, dot leaders, and one-click updates
  - Footnotes: Inline footnote references with dedicated editable footnotes area, serialized natively to DOCX (`word/footnotes.xml`) and ODT (`<text:note>`)
  - Orientation & columns: Portrait / landscape orientation switching and multi-column layouts (1, 2, or 3 columns)
  - Contextual ribbon tabs: Dedicated Table Layout and Picture Format tabs that appear automatically when editing tables or images
  - Offline spell check: Completely private, bundled offline spell checking for English and Ukrainian, with squiggly error marking, right-click corrections, and customizable user dictionary
  - Adaptive Mini Toolbar: Floating selection micro-toolbar for rapid text formatting (font sizes, bold, italic, underline, highlight, clear formatting, format painter) without leaving the cursor position
  - Format painter: One-click single copy or double-click locked formatting painter for text marks and paragraph attributes
  - Right-click context menus: Custom menus for text and tables with instant editing, formatting, and structural operations
  - Status bar: Live word and character count, Page N of M indicator calculated via shared pagination engine, page size, save state, and document zoom
  - Find & replace: Text-node-walking search that preserves formatting marks around replacements
  - Common shortcuts: <kbd>Ctrl+B</kbd>, <kbd>Ctrl+I</kbd>, <kbd>Ctrl+U</kbd>, <kbd>Ctrl+S</kbd>, <kbd>Ctrl+Z</kbd>, <kbd>Ctrl+Y</kbd>, <kbd>Ctrl+F</kbd>, <kbd>Ctrl+H</kbd>
  - Import report: Lists any skipped elements (comments, tracked changes, text boxes, equations, extra sections)
  - Style resolution: Resolves document defaults and named styles (Normal, Heading 1–6, Title, Subtitle) from `word/styles.xml`
  - Zero-byte & empty document support: Opens shell-created stub files and empty packages cleanly with preserved page setup
  - Mammoth safety-net fallback for non-standard `.docx` files

- **Spreadsheets**:
  - Excel-style interactive grid powered by FortuneSheet (MIT)
  - Open & save `.xlsx`, `.csv`, `.tsv`
  - Formulas (`=SUM`, `=SUMIF`, `=IF`, `=TEXT`, and other functions), cross-sheet references, multiple sheets, number formatting, bold/italic, cell background colors, text colors, column widths, freeze rows/columns
  - Extended number formats: General, Number (`0.00`), Thousands (`#,##0`), Currency (`#,##0.00`), Percent, Date (`yyyy-MM-dd`), and Time (`hh:mm`)
  - Series & Copy autofill: Automatic sequence completion for numbers and dates
  - Freeze at selection: Multi-directional freeze pane based on active cell position
  - Sheet Tab Bar: Color-coded tabs, double-click inline renaming with validation, drag-and-drop reordering, and XLSX tab color round-trip
  - Conditional formatting: Highlight greater than, less than, equal-to text, font color, and 3-color heatmap scales
  - Data validation: Dropdown lists, including a list taken from another sheet
  - Print setup & Layout tab: Page Setup group for Fit to Width scaling, Repeat Header Row, and Gridlines on print and PDF export
  - Format painter: Copy cell style and number format onto target cells
  - Right-click context menu: Clean Folio-labeled row/column insertion, deletion, and clearing operations
  - Selection statistics: Instant Count (non-empty), Sum, and Average for multi-cell ranges in the status bar
  - Find: Active sheet display text search

- **Presentations (Slides)**:
  - Open & save `.pptx`
  - 16:9 responsive slide canvas
  - Slide layouts: Blank, Title Slide, Title and Content, and Two Content selectable from New Slide dropdown
  - Slide thumbnails navigation: add, duplicate, reorder, delete slides
  - Add and position text boxes, headings, body text, and images with font sizes and colors
  - Fullscreen plain slideshow: F5 from beginning, Shift+F5 from current slide, left/right mouse and arrow navigation
  - Arrange objects: Align (Left, Center, Right, Top, Middle, Bottom), Distribute (Horizontally, Vertically), and Z-Order (Bring Forward, Send Backward, Bring to Front, Send to Back)
  - Snap and center guides: 2% coordinate grid snapping, automatic 1% slide center snapping with visual red dashed guide lines, and ribbon Snap to Grid toggle
  - Right-click context menu: Duplicate, Delete, Bring Forward, and Send Backward on selected slide objects
  - Slide sorter view: responsive overview grid of all slides with quick selection and navigation
  - Offline palettes: Paper, Ink, and Teal styling palettes to transform presentation theme colors locally without remote dependencies
  - Find: Full presentation search over elements, table cells, and speaker notes
  - Presenter Laser Pointer: Interactive glowing red laser pointer dot during fullscreen slideshow, toggled via `L` key or presentation HUD button

- **PDF Viewer**:
  - Read `.pdf` documents using `pdfjs-dist`
  - Page-by-page navigation, zoom in/out, and text search across pages

- **Shell & Security**:
  - Quick Access Toolbar: Persistent Save, Undo, Redo, and Print buttons above the ribbon
  - Centralized command registry: Unified command model backing ribbon, context menus, quick access, and shortcuts
  - Backstage File Pane: Full-window view for document properties, live statistics (word/page/sheet/slide counts), template selection, and file lifecycle
  - Template gallery on the Start screen and in Backstage: 18 built-in templates with previews (documents, spreadsheets, presentations), plus your own templates saved with File → Info → Save as template
  - File manager integration: quick preview of DOCX, XLSX, PPTX, PDF, images, and text, "Open in Folio", "Show in file manager" from editors, a shared recent files list (pin, remove, missing-file marker), and "Search in files" across document text with progress and cancel
  - Command Search: "Tell me what you want to do" search bar (`Alt+Q` / `Ctrl+Q`) in the ribbon title bar with keyboard navigation and execution
  - Key Tips: Comprehensive keyboard ribbon navigation via `Alt` key badges (F, H, I, L, V), command triggers, and multi-level Escape dismissal
  - Keyboard Shortcut Reference Palette: Global shortcut reference modal (`?`) searchable by action and category
  - Zoom presets popover: Status bar zoom scrubber with popover menu for 50%–200%, Page Width, and Whole Page viewing
  - Live autosave timestamp: Reactive status bar indicators showing active saving animation, unsaved edits alert, and clean save timestamp (`Saved at HH:MM`)
  - Warm paper aesthetic: cream canvas, ink text (`#1f2328`), and teal accent (`#0f766e`)
  - Start screen with New cards, Open button, drag-and-drop zone, and Recent files list with IndexedDB handle persistence
  - Unsaved edits guard (`beforeunload`) to prevent accidental tab closing
  - Local IndexedDB autosave drafts so work is never lost on refresh
  - Autosave and crash recovery: recovery copies of unsaved documents, spreadsheets, presentations, PDFs, and pictures; after an unclean shutdown a Recovery dialog offers Restore or Discard. Interval, on/off, and optional saving to the original file are in Settings.
  - Security default: DOMPurify sanitizes every HTML fragment before rendering; macro files (`.docm`, `.xlsm`, `.pptm`) never run code; legacy binary files (`.doc`, `.xls`, `.ppt`) are recognized and rejected with guidance to convert to modern Open XML formats.
  - **File drive (Total Commander-lite)**: two local folders side by side. Stages 1–11 (PRs #13–#24, merged into `likeTotalCommander`) add:
  - Navigation and UI: Back/Forward history buttons, history dropdown, root and parent buttons, bottom function-key bar, command line, drive list with free space, Brief / Full / Thumbnails views, tree, Quick View, swap panes, tabs and favorites, pinned tabs, Properties.
  - File operations: background transfer queue with pause and resume, destination masks, multi-rename, branch view, attributes, file comparison, split and combine, advanced search, duplicate finder, folder compare and sync.
  - Archiver: pack (`Alt+F5`) and unpack (`Alt+F9`) for ZIP, 7z, TAR, GZ, BZ2, XZ, and ZST; RAR reading; compression levels; multi-volume ZIP; AES passwords and 7z encrypted names; archive test.
  - Network (desktop only): UNC folders, mapped network drives, FTP / FTPS / SFTP, saved connections, passwords in Windows Credential Manager.
  - Viewer and editor: F3 text, hex, Unicode, image, and PDF with encoding choice and search; F4 built-in text editor.
  - Settings (`Ctrl+,`): File drive themes, accent, fonts, columns, rebindable hotkeys, button bar, JSON import/export. Desktop settings are stored in `drive_settings.json`.
  - Windows integration (desktop only): Explorer clipboard, native context menu, Recycle Bin, `.lnk` shortcuts, open with external programs, drag and drop with Explorer.
  - Extras: command-line path insertion, copy names, folder sizes, checksum files, file-list export and print, Base64/UUEncode, user buttons, Start menu, custom column sets.
  - Reliability: large listings stay responsive; Playwright e2e and GitHub Actions CI.
  - User guide: [English](docs/file-drive-guide.md) and [Ukrainian](docs/file-drive-guide.uk.md). Full shortcut table: `spec/file-drive.md`.


## Features added in 2027

- **Templates**: the Start screen and Backstage → New share one gallery with 18 built-in templates (documents, spreadsheets, presentations) and previews. File → Info → **Save as template** stores your own templates.
- **File manager and editors**: quick view (`Ctrl+Q`) previews DOCX, ODT, XLSX, PPTX, PDF, images, and text. **Open in Folio** opens a file in its editor, and **Show in file manager** (File → Info) jumps from an open file to its folder. **Search in files** searches text inside documents in a folder, with progress and cancel. Recent files are one shared list (pin, remove, "Missing" marker) for the Start screen, Backstage, and the file manager.
- **Autosave and crash recovery**: recovery copies of unsaved documents, spreadsheets, presentations, PDFs, and pictures. After an unclean shutdown the Recovery dialog offers Restore or Discard. See Settings → Autosave and recovery.
- **Print and PDF**: one Print / Export to PDF dialog with a live preview for documents, spreadsheets, and presentations. The PDF matches the on-screen layout, and Print uses the same pages.
- **AI assistant** (optional, off by default), **plugins and macros**, **sync**, and **experimental collaboration**: see the sections below.

---

## File Pipelines

| Format | Read Engine | Write Engine |
| --- | --- | --- |
| **DOCX** | `JSZip` + `fast-xml-parser` over `word/document.xml`, `styles.xml`, `numbering.xml`, and rels (with `mammoth` fallback) | `docx` (dolanmiu) |
| **ODT** | `JSZip` over `content.xml` & `styles.xml` | Minimal valid ODT package generator |
| **RTF** | RTF control token parser (unicode escapes, styles, color table) | RTF writer |
| **Markdown** | `markdown-it` + `DOMPurify` | `turndown` with table support |
| **HTML** | `DOMPurify` sanitization | Standard standalone HTML document |
| **TXT** | Paragraphs split on blank lines | Plain text extractor |
| **XLSX** | `ExcelJS` → FortuneSheet cell model | FortuneSheet cell model → `ExcelJS` |
| **CSV / TSV** | RFC 4180 parser with quoted fields | RFC 4180 serializer |
| **PPTX** | `JSZip` over `ppt/slides/slideN.xml` & rels | `pptxgenjs` from slide model |
| **PDF** | `pdfjs-dist` page rendering + text search | — |

---

## How to Run

1. **Install dependencies**:
   ```bash
   npm install
   ```

2. **Start development server**:
   ```bash
   npm run dev
   ```
   Open the shown local URL (`http://localhost:5188`) in Chrome or Edge.

3. **Run unit tests** (Vitest):
   ```bash
   npm test
   ```

4. **Run End-to-End smoke tests** (Playwright):
   ```bash
   npx playwright install chromium
   npm run test:e2e
   ```
   File drive browser flows are in `e2e/drive.spec.ts`. Desktop WebDriver tests are described in `wdio.tauri.conf.mjs`.

   **CI**: `.github/workflows/ci.yml` runs on pull requests and on pushes to `dev`. It runs typecheck, lint, unit tests, and the web build on Node 24 and Node 25, and the Rust check, tests, and build on Windows, Ubuntu, and macOS. See [Development, CI, and releases](#development-ci-and-releases).

   **Desktop development**:
   ```bash
   npm run desktop
   ```

   To check private real-world files locally, place at least one `.docx`, `.xlsx`, and `.pptx` in a folder outside the repository, set `FOLIO_COMPAT_DIR` to that folder, and run `npx vitest run tests/compatibility_corpus.test.ts`. The test reads the files in memory and does not upload or rewrite them.

5. **Build for production**:
   ```bash
   npm run build
   ```

6. **Windows installer and portable folder**:
   ```bash
   npm run desktop:build
   ```
   The installer is `src-tauri/target/release/bundle/nsis/Folio_*_x64-setup.exe`. It can run in English or Ukrainian and registers file associations.

   ```bash
   npm run desktop:portable
   ```
   `npm run portable` does the same thing. Both build the installer and a portable `Folio.exe`, then write a zip at `src-tauri/target/release/bundle/portable/`. Unzip it and run `Folio.exe`. Keep `portable.txt` beside that file. Fonts, drafts, and recent files stay in the `data` folder next to it, so the folder can move to another PC. It does not focus an installed Folio window. File associations are optional and can be applied from Settings. Windows 11 already includes the WebView2 runtime. If it is missing, Folio offers to download it.

   Signing uses your own Authenticode certificate. Set `FOLIO_SIGN_THUMBPRINT` and run `scripts/sign-desktop.ps1` after the build. The script timestamps the signature. Folio itself makes no network request.

## Development, CI, and releases

- Use Node 24 (`.nvmrc`; `nvm use`). Node 25 also works: the Vitest setup installs an in-memory `localStorage` for every test file.
- `npm run lint` runs oxlint; `react-hooks/exhaustive-deps` is an error.
- CI (`.github/workflows/ci.yml`) runs typecheck, lint, tests, and the web build on Node 24 and 25, and Rust check, test, and build on Windows, Ubuntu, and macOS.
- Releases (`.github/workflows/release.yml`) start on a `v*` tag. They build Windows NSIS/MSI, Linux AppImage/deb, and macOS DMG for Apple Silicon and Intel, and upload them to a draft GitHub release together with the signed `latest.json` used by auto-update.
- Auto-update: Settings -> About -> **Check for updates** (desktop only). Updates are verified with the public key in `src-tauri/tauri.conf.json` `plugins.updater.pubkey`. The release workflow needs the repository secrets `TAURI_SIGNING_PRIVATE_KEY` (contents of the updater private key) and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` (empty if the key has no password). Without them installers are still built, but unsigned for updates.
- Windows Authenticode signing is optional. Add `WINDOWS_CERTIFICATE` (base64 `.pfx`) and `WINDOWS_CERTIFICATE_PASSWORD` secrets, which requires a purchased code-signing certificate. Without them Windows installers are unsigned.

## AI assistant and plugins

- **AI assistant** (optional, off by default): enable it in Settings and choose a provider. Any OpenAI-compatible endpoint works, including local Ollama (`http://localhost:11434/v1`) and LM Studio, plus Anthropic and xAI presets. On desktop the API key is kept in the OS credential store and requests are sent by the Rust side. In the browser the key lasts for the session only. The side panel chats with the open file as context. Documents can be summarized, and the selection can be rewritten, shortened, or translated (EN/UK/RU), or the text continued. Spreadsheets can turn a description into a formula for the selected cell and explain a formula. Presentations can be drafted from a prompt. Every change is previewed and applied as one undo step.
- **Plugins and macros**: Settings has a plugin manager (install from a folder or zip, enable, disable, remove). Plugins run sandboxed and can add buttons through the versioned Plugin API v1. The **Macros** button opens a small editor for JavaScript macros that use the same API. See [docs/plugins.md](docs/plugins.md) and [examples/plugins](examples/plugins).

## Sync

- **File sync** ([docs/sync.md](docs/sync.md)): two-way sync between a local folder and another folder (another disk, an SMB share, or the local folder of a OneDrive, Google Drive, or Dropbox desktop client) or a WebDAV server. WebDAV passwords are stored in the OS keychain. Native OneDrive and Google Drive API sync works once you add your own OAuth Client ID. When both sides changed a file, Folio keeps a conflict copy (`name (conflict date).ext`) and the Sync Manager lets you keep local, keep remote, or keep both.
- Open it from Settings → Sync & Experimental Collaboration → **Open Sync Manager**.

## Collaboration (experimental)

- **Collaborative document editing** ([docs/collaboration.md](docs/collaboration.md)) is off by default. Turn it on in Settings → Sync & Experimental Collaboration. It uses Yjs for documents, shows other people's cursors, keeps offline edits in IndexedDB, and connects over WebSocket (a small LAN relay is bundled: `npm run collab:server`) or optionally WebRTC. Spreadsheets and presentations are not collaborative yet.
- Start or join a session from the status bar on a document tab (**Share**).

## Changelog

See [CHANGELOG.md](CHANGELOG.md).
