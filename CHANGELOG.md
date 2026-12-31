# Changelog

All notable changes to Folio are listed here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## 2027.1 / Unreleased

Everything merged into `dev` from pull requests #29 to #35. The app version in `package.json`, `src-tauri/Cargo.toml`, and `src-tauri/tauri.conf.json` is still 1.0.0 until the next release is tagged.

### Added

- **MS Office parity (#29, `real_improvements`)**
  - Documents: review with comments and tracked changes, equations, section breaks, indents, margin ruler, and improved `.docx` import and export.
  - Spreadsheets: charts and pivot tables saved in `.xlsx`, sheet protection, named ranges, and new dialogs and commands.
  - Presentations: Presenter View and improvements to the slideshow and `.pptx` import.
  - PDF: signature stamps and new tools.
  - Shell: Settings dialog, file history, reworked Backstage and ribbons, English and Ukrainian translations.
  - Portable Windows build (`src-tauri/src/portable.rs`, `scripts/build-portable.mjs`) with optional per-user file associations.
  - Stage 1–5 tests and the `oxlint` linter.
- **Hygiene, CI, releases, and auto-update (#35)**
  - Release workflow (`.github/workflows/release.yml`): a `v*` tag builds Windows NSIS/MSI, Linux AppImage/deb, and macOS DMG (Apple Silicon and Intel) and uploads them to a draft GitHub release with the updater `latest.json`.
  - Auto-update with `tauri-plugin-updater`: Settings → About → **Check for updates** (desktop only). Checks run only on click.
  - CI matrix: web checks on Node 24 and 25, and Rust check, test, and build on Windows, Ubuntu, and macOS.
- **Autosave and crash recovery (#32)**
  - Recovery snapshots of dirty tabs, written 2 seconds after the last edit and on the Settings interval.
  - Recovery dialog after an unclean shutdown, with Restore, Discard, Restore all, Discard all, and Later.
  - Settings → Autosave and recovery: on/off, interval, and optional saving to the original file.
  - Round-trip corpus for `.docx`, `.xlsx`, and `.pptx` (`tests/fixtures/roundtrip/`, `tests/roundtrip_corpus.test.ts`).
- **Templates and file manager integration (#33)**
  - Template gallery on the Start screen and in Backstage → New: 18 built-in templates with previews, plus user templates saved with File → Info → Save as template.
  - Quick view previews for DOCX, ODT, XLSX, PPTX, and PDF, and **Open in Folio**.
  - **Show in file manager** from File → Info and from recent files.
  - One shared recent files list for the Start screen, Backstage, and the file manager, with pin, remove, and a Missing marker.
  - **Search in files**: text search inside documents in a folder, in a Web Worker, with progress and cancel.
- **Print and PDF export (#30)**
  - One Print / Export to PDF dialog with a live preview for documents, spreadsheets, and presentations.
  - PDF layout that follows the on-screen layout: page setup, sections and columns, headers and footers, TOC, footnotes, sheet print area, row breaks and scale, slide size, and notes pages.
  - Print renders the same PDF pages as the export.
- **Sync and experimental collaboration (#31)**
  - Two-way sync with Folder (disk, SMB, cloud desktop folders) and WebDAV providers; WebDAV passwords are kept in the OS keychain.
  - OneDrive and Google Drive API clients with OAuth 2.0 PKCE, enabled when the user adds their own Client ID.
  - Conflict copies and a Sync Manager with Keep local, Keep remote, and Keep both.
  - Experimental collaborative document editing with Yjs, presence, offline persistence, WebSocket (bundled LAN relay `npm run collab:server`) or WebRTC. Off by default.
  - Guides: `docs/sync.md` and `docs/collaboration.md`.
- **AI assistant and plugins (#34)**
  - Optional AI assistant, off by default: OpenAI-compatible providers (including local Ollama and LM Studio), Anthropic, and xAI. Chat with the open file, summarize, rewrite, translate, formulas from a description, and slide drafts. Every edit is previewed and applied as one undo step.
  - Sandboxed plugins and JavaScript macros with Plugin API v1, a plugin manager in Settings, and examples in `examples/plugins`. Guide: `docs/plugins.md`.

### Changed

- `origin/dev` (File drive stages 1–11, dark theme, CI) was merged into `real_improvements` before #29 (#29).
- Portable mode has one implementation in `src-tauri/src/portable.rs`: a copy is portable when built with `--features portable` or when `portable.txt` is beside the executable. `npm run portable` and `npm run desktop:portable` both run `scripts/build-portable.mjs` (#35).
- Node 24 is pinned in `.nvmrc`, and `engines` requires Node 24 or newer (#35).
- `react-hooks/exhaustive-deps` is an oxlint error (#35).
- The four oxlint errors in the File drive code were fixed before #29 was merged (`d8dfc16`).

### Fixed

- Tests on Node 25 (`localStorage.clear is not a function`) and storage leaking between parallel workers. Each test file now gets an in-memory storage (#35).
- Flaky `tests/desktop_drop.test.ts`: the tests now wait for the drop listeners with `vi.waitFor` (#35).
- Rust tests that assumed Windows paths now pass on Linux and macOS (#35).
- PDF export: embedded subset fonts rendered as empty boxes after an odd-length glyph, including Cyrillic (#30).
- Round-trip losses found by the corpus (#32): trimmed spaces in DOCX runs, lists defined by paragraph style, headings with a repeated `w:pStyle`, ordered lists exported as plain paragraphs, Excel-style xlsx packages that ExcelJS could not open, pivot field names, and numeric text runs dropped from PPTX.
- Merge fixes while bringing the 2027 branches up to date with `dev`: `sync.rs` now uses the unified `resolve_app_data_dir`, and `resolve_app_data_dir` stays `pub(crate)` for the app data store and recovery.

### Known limitations

- The release workflow and auto-update have not been run end to end yet; they need a `v*` tag and an installed build.
- Windows installers are not Authenticode-signed unless a code-signing certificate is added.
- Collaboration covers documents only. Spreadsheets and presentations are not collaborative yet.
- Known round-trip gaps: color-scale conditional formatting is not imported, and slide placeholders that inherit their position from the layout are placed at 0,0.
