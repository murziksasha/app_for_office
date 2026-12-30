# Total Commander-Lite Implementation Plan (File Drive)

Target branch: `feat/total-commander-lite` → PR into `likeTotalCommander`.

## Work Items

### Item 0: Fix TypeScript build & test baseline
- **Status**: Done
- **Goal**: Make `tsc --noEmit`, `npm run build`, `oxlint`, and `npm test` pass cleanly.
- **Files**: `src/spreadsheet/adapters.ts` (add optional `celldata` to `FortuneSheetData`), `tests/spreadsheet_pro.test.ts` (type `conditionalFormattings` properly without `any`), `tests/detect.test.ts` (slice Node `Buffer` to exact byte range).
- **Acceptance**: `npm run typecheck`, `npm run lint`, `npm run build`, and `npm test` exit 0.

### Item 1: Keyboard navigation & cursor stability
- **Status**: Done
- **Goal**: Smooth keyboard navigation matching Total Commander.
- **UX / Keys**:
  - Auto-scroll virtualized list container so cursor row stays visible on every cursor move.
  - `Home` (first row), `End` (last row), `PageUp` / `PageDown` (jump by visible page size).
  - Preserve cursor on the same entry name after changing sort column/direction (`Ctrl+F3..F6` or column header click).
- **Files**: `src/drive/DriveView.tsx`, `tests/drive_view.test.tsx`.
- **Acceptance**: Cursor stays visible when moving past viewport; Home/End/PgUp/PgDn work; sort change keeps cursor on same item.

### Item 2: Folder size display & cursor vs. marked row styling
- **Status**: Done
- **Goal**: Display measured folder sizes and visually distinguish cursor from marked rows.
- **UX / Keys**:
  - `Space` on a folder measures its size and displays formatted bytes in the Size column (instead of empty).
  - Distinct CSS/Tailwind styling for: (a) cursor-only row (focus ring / outline / subtle tint), (b) marked-only row (highlight color + bold/accent), (c) cursor + marked row (both visible).
- **Files**: `src/drive/DriveView.tsx`, `tests/drive_view.test.tsx`.
- **Acceptance**: Measured folder size appears in Size column; cursor and marked rows have distinct visual classes.

### Item 3: Safe overwrite, atomic replace & honest browser archive passwords
- **Status**: Done
- **Goal**: Never silently overwrite files or lose data on failed overwrite; refresh panes reliably; don't silently ignore archive passwords in browser mode.
- **UX / Behavior**:
  - Check conflicts against fresh destination listing before copy/move/extract (never trust stale UI state); backend (`drive.rs` & `browserDrive.ts`) also checks conflicts when collision is not `overwrite`.
  - `src-tauri/src/drive.rs`: atomic/safe replace in `copy_file` (backup existing destination before rename, restore backup if rename fails, remove backup on success; never unlink destination before rename).
  - Always refresh both panes in `finally` after partial, failed, or cancelled transfers, and refresh source pane after copy too.
  - Browser mode: hide password input in Pack dialog (and reject non-empty password in `browser.ts` `driveArchivePack`) with a clear note that encrypted archives require Desktop mode.
- **Files**: `src/drive/DriveView.tsx`, `src/drive/browserDrive.ts`, `src/platform/browser.ts`, `src-tauri/src/drive.rs`, `src/i18n/locales/en.json`, `src/i18n/locales/uk.json`, `tests/drive_view.test.tsx`.
- **Acceptance**: Stale listing still triggers conflict prompt; partial/cancelled transfer refreshes panes; browser pack dialog hides password with note and rejects password at adapter level.

### Item 4: In-place rename (`Shift+F6`) & new file (`Shift+F4`)
- **Status**: Done
- **Goal**: Rename a single item in place without needing both panes in the same folder; create a new empty file.
- **UX / Keys**:
  - `Shift+F6`: opens rename prompt pre-filled with cursor entry's name, calls `driveRename`, keeps cursor on renamed item.
  - `Shift+F4`: prompts for new file name, creates an empty file in the active pane's folder (desktop + browser), refreshes pane and moves cursor to it.
- **Files**: `src/drive/DriveView.tsx`, `src/platform/types.ts`, `src/platform/browser.ts`, `src/platform/desktop.ts`, `src/drive/browserDrive.ts`, `src-tauri/src/drive.rs`, `src-tauri/src/lib.rs`, `src/i18n/locales/{en,uk}.json`, `tests/drive_view.test.tsx`.
- **Acceptance**: `Shift+F6` renames in any folder; `Shift+F4` creates a new file and selects it; i18n in en + uk.

### Item 5: Select/deselect by mask & Select All
- **Status**: Done
- **Goal**: Total Commander-style batch selection by wildcard mask.
- **UX / Keys**:
  - `NumpadAdd` (or `+`): prompt for wildcard mask (default `*.*`), mark matching entries using `wildcardMatch`.
  - `NumpadSubtract` (or `-`): prompt for wildcard mask, unmark matching entries.
  - `NumpadMultiply` (or `*`): invert selection of all entries (excluding `..`).
  - `Ctrl+A`: select all entries (excluding `..`).
- **Files**: `src/drive/model.ts`, `src/drive/DriveView.tsx`, `src/i18n/locales/{en,uk}.json`, `tests/drive_view.test.tsx`.
- **Acceptance**: Mask add/subtract, invert, and Ctrl+A work and have unit + UI tests.

### Item 6: Quick filter & show/hide hidden files
- **Status**: Done
- **Goal**: Filter current folder listing in place and toggle visibility of hidden files.
- **UX / Keys**:
  - `Ctrl+S` (or filter toolbar button / input): live quick-filter bar per pane (substring or wildcard) with clear button and `Escape` to clear.
  - `Ctrl+H` (or toolbar toggle): show/hide hidden files (dot-prefixed files on all platforms, plus Windows `FILE_ATTRIBUTE_HIDDEN` reported as `hidden?: boolean` on `DriveEntry` from `drive.rs`).
- **Files**: `src/drive/model.ts`, `src/drive/DriveView.tsx`, `src-tauri/src/drive.rs`, `src/i18n/locales/{en,uk}.json`, `tests/drive_view.test.tsx`.
- **Acceptance**: Quick filter narrows displayed rows without leaving folder; `Ctrl+H` toggles hidden entries; `DriveEntry.hidden` populated in Rust.

### Item 7: Per-pane directory tabs & favorite folders
- **Status**: Done
- **Goal**: Multi-tab browsing per pane and quick-jump directory hotlist.
- **UX / Keys**:
  - `Ctrl+T`: duplicate/open new tab in active pane.
  - `Ctrl+W`: close active tab (if > 1 tab).
  - `Ctrl+Tab` / `Ctrl+Shift+Tab`: switch tabs in active pane.
  - Tab strip rendered above each pane with click-to-switch, `+` button, and close `×`.
  - `Ctrl+D`: Favorite folders (Directory Hotlist) menu — add current folder, remove favorite, jump to favorite (persisted in `localStorage`; desktop jumps go through existing session grant check `prepare` / `grant`, browser handles stay session-aware).
- **Files**: `src/drive/DriveView.tsx`, `src/i18n/locales/{en,uk}.json`, `tests/drive_view.test.tsx`.
- **Acceptance**: Tabs create/switch/close per pane; favorites persist and respect session grant flow.

### Item 8: Drag-and-drop between panes & right-click context menu
- **Status**: Done
- **Goal**: Mouse-driven file management matching Total Commander.
- **UX / Behavior**:
  - Drag rows from one pane and drop onto the other pane: copy by default, hold `Shift` to move. Visual drop-target highlight.
  - Right-click context menu on a row: Open (`Enter`/`F4`), View (`F3`), Copy (`F5`), Move (`F6`), Rename (`Shift+F6`), Delete (`F8`), Pack archive, Properties / Checksum. Closes on Escape or outside click.
- **Files**: `src/drive/DriveView.tsx`, `src/i18n/locales/{en,uk}.json`, `tests/drive_view.test.tsx`.
- **Acceptance**: Drag-drop triggers copy/move; context menu renders all actions and dispatches them.

### Item 9: F3 viewer enhancements (Hex mode & Prev/Next file)
- **Status**: Done
- **Goal**: Make the built-in F3 viewer more capable like Total Commander Lister.
- **UX / Keys**:
  - Toggle between Text/Image and Hex dump view (offset, 16 hex bytes, ASCII column) for any file up to `DRIVE_PREVIEW_LIMIT`.
  - `Prev` / `Next` buttons and keyboard shortcuts (`ArrowLeft`/`ArrowRight` or `[`/`]` / `N`/`P`) to step through files in the current pane without closing the viewer.
- **Files**: `src/drive/model.ts` (hex formatter helper), `src/drive/DriveView.tsx`, `src/i18n/locales/{en,uk}.json`, `tests/drive_view.test.tsx`.
- **Acceptance**: Hex view renders formatted hex+ASCII; next/prev navigates sibling files cleanly.

### Item 10: Compare folders & Synchronize dialog
- **Status**: Done
- **Goal**: Compare left and right panes and synchronize differences safely.
- **UX / Keys**:
  - Compare Folders (`Shift+F2` or toolbar button): marks entries in each pane that are missing from the other pane or differ in size / newer mtime.
  - Synchronize Directories dialog (toolbar button): computes diff plan between left and right panes, supports One-way (Left→Right, Right→Left) and Two-way (copy newer), shows preview table with per-item checkboxes and action badges, and executes via safe `driveCopy`.
- **Files**: `src/drive/model.ts` (pure `compareFolders` & `buildSyncPlan` functions), `src/drive/DriveView.tsx`, `src/i18n/locales/{en,uk}.json`, `tests/drive_view.test.tsx`.
- **Acceptance**: Pure comparison/sync logic unit-tested; UI marks diffs and previews/applies sync safely.

### Item 11: Minor bug fixes
- **Status**: Done
- **Goal**: Fix remaining rough edges found in audit.
- **Fixes**:
  - Path bar submit while inside an archive cleanly exits the archive and navigates to the entered path.
  - Pressing `Escape` (or closing) in the archive password dialog resolves the pending promise with `null` instead of hanging.
  - Quick-search typing moves the cursor without clearing existing marked selection.
- **Files**: `src/drive/DriveView.tsx`, `tests/drive_view.test.tsx`.
- **Acceptance**: All three cases covered by tests in `tests/drive_view.test.tsx`.

### Item 12: Documentation & keyboard shortcut reference
- **Status**: Done
- **Goal**: Keep `spec/file-drive.md` and `README.md` accurate and complete.
- **Files**: `spec/file-drive.md`, `README.md`, `spec/total-commander-plan.md`.
- **Acceptance**: Outdated statements corrected (e.g. archive passwords in browser vs desktop), all new features documented, full keyboard shortcut table included.

---

## Stage 1: Navigation & UI Parity (`feat/tc-stage-1-navigation`)
- **Status**: Done
- **Goal**: Match Total Commander navigation chrome, view modes, tab locking/persistence, file-type icons, properties dialog, and bottom command line.
- **UX / Keys**:
  - Per-pane Back (`←`), Forward (`→`), History dropdown (`▾` / right-click / `Alt+Down`), Root (`\`, `Ctrl+\`), and Parent (`..`, `Ctrl+PgUp`) controls.
  - Drive selector dropdown per pane showing path, label, and free space (`Alt+F1` left, `Alt+F2` right).
  - Bottom function-key bar (`F3 View`, `F4 Edit`, `F5 Copy`, `F6 Move`, `F7 MkDir`, `F8 Delete`, `Alt+F4 Exit`).
  - Desktop-only command line at bottom executing in active pane's cwd after confirmation modal (`folio_drive_run_command`, checks session grant).
  - View modes: Brief (`Ctrl+F1`), Full (`Ctrl+F2`), Thumbnails (`Ctrl+Shift+F1`), Tree panel (`Ctrl+F8`), Quick View (`Ctrl+Q`).
  - `Ctrl+U` swap panes, `Ctrl+Left`/`Ctrl+Right` open folder under cursor in left/right pane, `Alt+Enter` properties dialog.
  - File-type icons, `Selected X of Y, size` status bar, persisted tabs/paths/view mode across restarts, and lockable tabs.
- **Files**: `src/drive/model.ts`, `src/drive/persistence.ts`, `src/drive/FileTypeIcon.tsx`, `src/drive/QuickViewPanel.tsx`, `src/drive/TreePanel.tsx`, `src/drive/PropertiesDialog.tsx`, `src/drive/DriveView.tsx`, `src/platform/{types,desktop,browser}.ts`, `src-tauri/src/{drive,lib}.rs`, `src/i18n/locales/{en,uk}.json`, `tests/drive_{model,view}.test.*`.
- **Acceptance**: Typecheck, lint, vitest, Vite build, and Rust `cargo check` (Linux + Windows GNU) + `cargo test` all pass.

---

## Stage 2: File Operations (`feat/tc-stage-2-file-ops`)
- **Status**: Done
- **Goal**: Upgrade File drive operations with background queue, editable copy/move dialog, branch view, attributes editor, file diff, split/combine, advanced search, duplicate finder, and sync-by-content.
- **UX / Keys**:
  - `F5`/`F6` Transfer dialog with editable target folder, wildcard mask, optional SHA-256 verification after copy, and `F2` background queue with pause/resume.
  - `Ctrl+M` Multi-rename upgrade with regex, counter start/step/digits, case transforms, preview, and undo last rename.
  - `Ctrl+B` Branch view (flat recursive listing of all subfolder files).
  - Change attributes & modified timestamp dialog (`folio_drive_set_attributes`).
  - Compare file contents dialog (line-by-line text diff + binary byte offset differ).
  - Split file & Combine files (`folio_drive_split_file`, `folio_drive_combine_files`).
  - `Alt+F7` Advanced search (regex, size range, date range, attributes, inside archives, saved templates, feed results to panel).
  - Duplicate finder (size + SHA-256 grouping with delete-selected).
  - Synchronize dialog "Compare by content (SHA-256)" option.
- **Files**: `src/drive/{diff.ts,FileDiffDialog.tsx,AttributesDialog.tsx,SplitCombineDialog.tsx,AdvancedSearchDialog.tsx,DuplicateFinderDialog.tsx,TransferDialog.tsx,BatchRenameDialog.tsx,DriveView.tsx}`, `src/platform/{types,desktop,browser}.ts`, `src-tauri/src/{drive,lib}.rs`, `src/i18n/locales/{en,uk}.json`, `tests/drive_{model,view}.test.*`.
- **Acceptance**: Typecheck, lint, vitest, Vite build, and Rust `cargo check` (Linux + Windows GNU) + `cargo test` all pass.

---

## Stage 3: Archiver (`feat/tc-stage-3-archiver`)
- **Status**: Done (ISO/CAB read deferred — no zero-risk pure-Rust ISO/CAB crate added; ZIP, 7z, TAR, GZ, BZ2, XZ, ZST write+read and RAR read fully supported)
- **Goal**: Total Commander-style archiving (`Alt+F5`, `Alt+F9`), compression levels, volume splitting, AES-256 + 7z header encryption, ZIP comments, per-file packing, move-to-archive, integrity test, and archive properties.
- **UX / Keys**:
  - `Alt+F5` Pack dialog: format, compression level (0–9), volume split (MB), password (AES-256 for ZIP/7z), encrypt 7z file names, ZIP comment, separate archive per file, move to archive.
  - `Alt+F9` Unpack dialog: target folder, unpack each archive into a separate folder, password.
  - Context menu: Test archive integrity (`folio_drive_archive_test`) and Archive properties with compression ratio & comment (`folio_drive_archive_info`).
- **Files**: `src-tauri/src/{archive,drive,lib}.rs`, `src/drive/{ArchivePackDialog,ArchiveUnpackDialog,DriveView}.tsx`, `src/platform/{types,desktop,browser}.ts`, `src/i18n/locales/{en,uk}.json`, `tests/drive_view.test.tsx`.
- **Acceptance**: Typecheck, lint, vitest, Vite build, and Rust `cargo check` (Linux + Windows GNU) + `cargo test` all pass.

---

## Stage 4: Network & FTP (`feat/tc-stage-4-network-ftp`)
- **Status**: Done (SFTP uses OS OpenSSH `sftp` batch client with SSH keys/agent; FTP & FTPS are native pure-Rust via `suppaftp` + `rustls`)
- **Goal**: Desktop-only UNC browsing, Windows Network Neighborhood & map/disconnect drive, FTP/FTPS/SFTP client with OS Credential Manager storage, hidden in browser.
- **UX / Keys**:
  - `Ctrl+F` Connect dialog (saved profiles in `localStorage` without passwords; secrets in OS Credential Manager via `keyring`; FTP, FTPS/TLS, SFTP; passive mode; resume on download).
  - `Ctrl+Shift+F` Disconnect active remote session.
  - Network dialog (Windows `WNetEnumResourceW` shares, UNC `\\server\share` grant & open, `WNetAddConnection2W` / `WNetCancelConnection2W` map/unmap drive).
  - Remote panes support listing, navigation, `F5`/`F6` upload/download between local and remote panes, `F7` mkdir, `F8` delete, and `Shift+F6` rename.
  - Updated `AGENTS.md`, `spec/file-drive.md`, and `spec/security.md`.
- **Files**: `src-tauri/src/{network,drive,lib}.rs`, `src-tauri/Cargo.toml`, `src/drive/{RemoteConnectDialog,NetworkDialog,DriveView}.tsx`, `src/platform/{types,desktop}.ts`, `AGENTS.md`, `spec/{file-drive,security,total-commander-plan}.md`, `src/i18n/locales/{en,uk}.json`, `tests/drive_view.test.tsx`.
- **Acceptance**: Typecheck, lint, vitest, Vite build, and Rust `cargo check` (Linux + Windows GNU) + `cargo test` all pass.

---

## Stage 5: Viewer & Editor (`feat/tc-stage-5-viewer-editor`)
- **Status**: Done
- **Goal**: Total Commander-grade F3 Lister (Text, Hex, Unicode, Image, PDF, encoding switcher, word wrap, search in file) and F4 built-in plain-text editor with safe atomic write and encoding preservation.
- **UX / Keys**:
  - `F3` Lister (`ListerViewer.tsx`): `1` Text, `3`/`H` Hex, `6` Unicode (UTF-16LE), Image, PDF (reuses Folio's bundled `PdfViewer`), encoding switch (`UTF-8`, `UTF-16LE`, `UTF-16BE`, `CP1251`, `CP866`, `KOI8-U`), `W` word wrap, `F7` / `Shift+F7` search & next match, `←`/`→` prev/next file.
  - `F4` Built-in plain-text editor (`TextEditorModal.tsx`): safe atomic save (`folio_drive_write_file` via temp file + backup/rollback on desktop; File System Access API on browser), preserves chosen encoding, `Ctrl+S` save, unsaved guard, "Open in Folio" button.
- **Files**: `src/drive/{encoding.ts,ListerViewer.tsx,TextEditorModal.tsx,DriveView.tsx,browserDrive.ts}`, `src/platform/{types,desktop,browser}.ts`, `src-tauri/src/{drive,lib}.rs`, `src/i18n/locales/{en,uk}.json`, `tests/drive_{model,view}.test.*`.
- **Acceptance**: Typecheck, lint, vitest, Vite build, and Rust `cargo check` (Linux + Windows GNU) + `cargo test` all pass.

---

## Stage 6: Settings (`feat/tc-stage-6-settings`)
- **Status**: Done
- **Goal**: Configurable hotkeys, color themes/accent, fonts, columns (visibility, order, width), customizable button bar, and JSON import/export persisted in `localStorage` (`folio_drive_settings_v1`, same mechanism as the existing File drive state in `persistence.ts`).
- **UX / Keys**:
  - `Ctrl+,` or the header `⚙ Settings` button opens `SettingsDialog.tsx` with Appearance, Columns, Hotkeys, Button bar, and Import/Export tabs, plus Reset to defaults. Changes apply on Save; Cancel discards the draft.
  - Appearance: theme (Default/Folio, Classic Commander Blue, Dark Commander, High Contrast), custom accent color (hex or color picker), font family (System, Monospace, Sans-serif), font size 10–18 px (row height follows).
  - Columns (full view): show/hide (Name always visible), reorder, relative width.
  - Hotkeys: rebind View, Edit, Copy, Move, New folder, Delete, Search, Swap panes, Quick view, Tree, Branch view, Multi-rename, Remote connect by pressing the new combination; per-action reset. Conflicts (duplicate binding, reserved navigation/fixed keys, invalid combo) are shown inline and block Save. A rebound default no longer triggers its old action; fixed variants (`Shift+F4`, `Shift+F6`, `Delete`, `Ctrl+Shift+F`) keep working.
  - Button bar: show/hide and reorder the bottom function-key buttons; F-key buttons show the configured hotkey.
  - Import/Export: export JSON (download) and import from pasted text or a `.json` file. Import is validated (JSON syntax, object shape, `format` marker) and sanitized (unknown values fall back to defaults, conflicting hotkeys are repaired).
- **Files**: `src/drive/{settings.ts,SettingsDialog.tsx,DriveView.tsx}`, `src/i18n/locales/{en,uk}.json`, `tests/drive_{model,view}.test.*`, `spec/{total-commander-plan,file-drive}.md`.
- **Acceptance**: Typecheck, lint, vitest, Vite build, and Rust `cargo check` (Linux + Windows GNU) + `cargo test` all pass.
- **Known limits**: Settings are stored per browser/WebView profile in `localStorage`, not in a file on disk. Only the 13 listed actions are rebindable; navigation keys and fixed variants are intentionally reserved. Column drag-resize with the mouse is not included (width is set numerically).

---

## Stage overview

| Stage | Branch | PR | Status |
|---|---|---|---|
| Total Commander-lite base | `feat/total-commander-lite` | [#13](https://github.com/murziksasha/app_for_office/pull/13) | Done (merged) |
| 1. Navigation & UI | `feat/tc-stage-1-navigation` | [#14](https://github.com/murziksasha/app_for_office/pull/14) | Done (merged) |
| 2. File operations | `feat/tc-stage-2-file-ops` | [#15](https://github.com/murziksasha/app_for_office/pull/15) | Done (merged) |
| 3. Archiver | `feat/tc-stage-3-archiver` | [#16](https://github.com/murziksasha/app_for_office/pull/16) | Done (merged; ISO/CAB read deferred) |
| 4. Network & FTP | `feat/tc-stage-4-network-ftp` | [#17](https://github.com/murziksasha/app_for_office/pull/17) | Done (merged) |
| 5. Viewer & editor | `feat/tc-stage-5-viewer-editor` | [#18](https://github.com/murziksasha/app_for_office/pull/18) | Done (merged) |
| 6. Settings | `feat/tc-stage-6-settings` | [#19](https://github.com/murziksasha/app_for_office/pull/19) | Done (merged) |
| 7. Windows integration | `feat/tc-stage-7-windows-integration` | [#20](https://github.com/murziksasha/app_for_office/pull/20) | Done (merged) |
| 8. TC small features | `feat/tc-stage-8-tc-small-features` | [#21](https://github.com/murziksasha/app_for_office/pull/21) | Done (merged) |
| 9. User buttons, Start menu & custom columns | `feat/tc-stage-9-user-buttons-columns` | [#22](https://github.com/murziksasha/app_for_office/pull/22) | Done (merged) |
| 10. Debts (drag-resize, disk settings, remote queue, remote sync) | `feat/tc-stage-10-debts` | [#23](https://github.com/murziksasha/app_for_office/pull/23) | Done (merged) |
| 11. Reliability (100k perf, Playwright e2e, CI) | `feat/tc-stage-11-reliability` | [#24](https://github.com/murziksasha/app_for_office/pull/24) | Done (merged) |

---

## Stage 7 — Windows integration (`feat/tc-stage-7-windows-integration`)

- **Scope**: Desktop-only Windows Explorer integration (hidden/omitted in browser):
  - OS clipboard interop (`CF_HDROP` + `Preferred DropEffect`): `Ctrl+C` copy, `Ctrl+X` cut, `Ctrl+V` paste into active pane using the safe collision/rollback transfer engine.
  - Windows shell context menu (`IContextMenu` via `Shift+F10` or context menu item).
  - Recycle Bin dialog: lists `$Recycle.Bin` `$I`/`$R` items (v1 and v2 metadata parser), restores selected items to original paths (auto-renaming on collision), empties via `SHEmptyRecycleBinW`, or opens `shell:RecycleBinFolder`.
  - Create Windows `.lnk` shortcut (`IShellLinkW` + `IPersistFile`, `Ctrl+Shift+L` or context menu).
  - Open with default OS app (`Shift+Enter` / `ShellExecuteW`) and "Open with…" dialog (`SHOpenWithDialog`).
  - Drag-and-drop with Explorer: external drops into Drive copy files/folders into the active pane (`win_drop.rs` `DRIVE_DROP_ACTIVE`); OLE drag-out via `DoDragDrop` + `IShellFolder::GetUIObjectOf(IDataObject)`.
- **Security**: All source/target paths remain gated by `resolve_granted_for_state`; external paste/drop sources are verified directly from the live OS clipboard or OLE drop event and allowed only ephemerally for that transfer into a granted destination folder.
- **Files**: `src-tauri/src/{win_shell.rs,win_drop.rs,drive.rs,lib.rs}`, `src-tauri/Cargo.toml`, `src/platform/{types.ts,desktop.ts}`, `src/drive/{DriveView.tsx,RecycleBinDialog.tsx}`, `src/i18n/locales/{en,uk}.json`, `tests/drive_stage7_windows.test.tsx`, `spec/{total-commander-plan,file-drive,security}.md`.

---

## Stage 8 — TC small features (`feat/tc-stage-8-tc-small-features`)

- **Scope**:
  - Command-line insertion shortcuts: `Ctrl+Enter` (filename), `Ctrl+Shift+Enter` (full path), `Ctrl+P` (current folder path), auto-quoting paths with spaces.
  - Copy names to clipboard menu: names only, full paths, and tab-separated details (name, size, ISO date, attributes).
  - `Alt+Shift+Enter`: calculate sizes for all folders in the active pane and update the Size column.
  - Checksum files (`.sfv` CRC32, `.md5`, `.sha1`, `.sha256`): create checksum files from selected files and verify existing checksum files with per-file `OK` / `MISMATCH` / `MISSING` / `ERROR` results.
  - Export / Print file list: TXT and RFC 4180 CSV (with UTF-8 BOM) export plus browser print preview.
  - Encode / Decode: Base64 (`.b64`) and UUEncode (`.uue`) encode/decode.
- **Files**: `src/drive/{checksums.ts,tcUtils.ts,ChecksumFileDialog.tsx,FileListExportDialog.tsx,DriveView.tsx}`, `src/i18n/locales/{en,uk}.json`, `tests/drive_stage8_small_features.test.tsx`, `spec/{total-commander-plan,file-drive}.md`.

---

## Stage 9 — User buttons, Start menu & custom columns (`feat/tc-stage-9-user-buttons-columns`)

- **Scope**:
  - User-defined button bar (desktop only; hidden in browser): configurable icon, label, tooltip, command, params with `%P`, `%T`, `%N`, `%S`, `%P%N` placeholders, and start path. Runs through the existing command confirmation modal (`cmdConfirm`).
  - "Start" user menu (desktop only): grouped by optional submenu, supports per-item hotkeys.
  - Custom column sets per pane: built-in presets (`Standard`, `Attributes`, `Photos`, `Audio`, `Executables`) plus user-defined sets choosing from `name`, `ext`, `size`, `date`, `attributes`, `dimensions`, `exifDate`, `exifCamera`, `audioTitle`, `audioArtist`, `audioDuration`, `fileVersion`. Extended fields load lazily in the background (reading up to 64 KB per file).
  - All user buttons, Start menu items, and custom column sets persist in `DriveSettings` and round-trip through JSON import/export.
- **Files**: `src/drive/{metadata.ts,userCommands.ts,settings.ts,SettingsDialog.tsx,DriveView.tsx}`, `src/i18n/locales/{en,uk}.json`, `tests/drive_stage9_user_buttons_columns.test.tsx`, `spec/{total-commander-plan,file-drive}.md`.

---

## Stage 10 — Debts (`feat/tc-stage-10-debts`)

- **Scope**:
  - **Drag-to-resize column headers**: vertical resize handles between standard column headers adjust widths live and persist them to settings.
  - **Desktop disk settings storage**: `folio_drive_settings_read` / `folio_drive_settings_write` store `drive_settings.json` atomically in `folio_data_dir` (respecting portable mode), automatically migrating existing `localStorage` settings on first run while keeping `localStorage` for the browser build.
  - **FTP/SFTP background queue**: remote downloads/uploads run through the background queue with per-file progress (`done/total`), pause/resume, cancel, and retry-with-resume (`resume: true`).
  - **Local ↔ Remote directory sync**: `applySync` reuses the existing Sync dialog to upload local→remote (`driveRemoteUpload`) and download remote→local (`driveRemoteDownload`).
- **Files**: `src-tauri/src/lib.rs`, `src/platform/{types.ts,desktop.ts}`, `src/drive/DriveView.tsx`, `tests/drive_stage10_debts.test.tsx`, `spec/total-commander-plan.md`.

---

## Stage 11 — Reliability (`feat/tc-stage-11-reliability`)

- **Scope**:
  - **100k entry performance**: replaced `O(N log N)` `localeCompare` inside `sortEntries` with an `O(N)` Schwartzian transform, added `compileQuickFilter` (pre-compiled wildcard/substring matcher), and memoized `visibleEntries`, `names`, `byName`, `selectedSet`, and `totalBytes` inside `PanePanel` so scrolling through 100,000 entries mounts only ~20–40 rows without re-sorting on scroll. Added `tests/drive_stage11_perf.test.tsx`.
  - **Playwright & desktop E2E**: added `e2e/drive.spec.ts` for browser File Drive flows, plus `wdio.tauri.conf.mjs` documenting how to run `tauri-driver` WebDriver tests on Windows (`cargo install tauri-driver && npm run desktop:build && npx wdio run wdio.tauri.conf.mjs`).
  - **GitHub Actions CI**: added `.github/workflows/ci.yml` running `typecheck`, `lint`, `test`, and `build` on `ubuntu-latest`, and `npm run build`, `cargo check`, `cargo test`, and `cargo build` on `windows-latest`.
- **Files**: `src/drive/{model.ts,DriveView.tsx}`, `tests/drive_stage11_perf.test.tsx`, `e2e/drive.spec.ts`, `wdio.tauri.conf.mjs`, `.github/workflows/ci.yml`, `spec/total-commander-plan.md`.


## Merge status and known gaps

All stage pull requests #13–#24 are merged into `likeTotalCommander` in order. The branch head after the last merge is `68ef7a7`.

Known gaps and items that were not verified on a live Windows desktop during development:

- ISO and CAB archives are not supported.
- Total Commander binary plugins are out of scope.
- Windows-only integration (Explorer clipboard, native shell menu, drag and drop with Explorer, Recycle Bin, `.lnk` shortcuts, opening with external programs) was compiled and covered by unit tests, but not exercised by hand on Windows.
- Real FTP, FTPS, and SFTP servers, UNC shares, and Windows Credential Manager were not tested against live servers.
- The desktop `tauri-driver` WebDriver run is documented in `wdio.tauri.conf.mjs` but was not executed on Windows.
- Dark theme: start screen cards, the drop zone, and recent files were reported unreadable on the Windows desktop app. The resolved theme now also writes surface and text tokens inline on `<html>`, and start screen surfaces take their background from theme CSS. `tests/theme_contrast.test.ts` checks WCAG AA contrast of the theme tokens.
