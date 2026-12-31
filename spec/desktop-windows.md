# Desktop Windows Specification

## 1. Window and Single Instance

### The Rule
The desktop application is Tauri 2 with the evergreen WebView2 runtime (`downloadBootstrapper`). Folio does not bundle a private browser.

- The window title starts as `Folio`. Size is `1280x800`, minimum `960x640`, and the window is resizable.
- Only one Folio process owns the window. A later launch focuses that window.
- File arguments on the first launch are allow-listed and queued. The page reads them with `folio_take_launch_paths` after it is listening, then opens every path.
- A later launch emits `folio://open-files` with every existing file argument, not only the first. The page opens that list with the same batch rules as File > Open.
- A drop on the visible Home surface is trusted and opened as a batch. Folders are ignored. A drop while a file tab is active does not open a file. Rust does not know whether Home is shown; the page decides.
- On Windows, the window under the cursor is the WebView2 page window, and that window belongs to the browser process. Folio registers one `IDropTarget` on the host window and on every child, including that page window. The target returns `E_NOINTERFACE` for every interface except `IUnknown` and `IDropTarget`. A target that answers `IMarshal` does not receive `DragEnter` from the browser process.
- The target reads `CF_HDROP`, keeps files, trusts each path, and emits `folio://file-drop` on the UI thread with `phase` `drop`, the paths, and coordinates `0,0`. An empty list is not emitted. The same path list inside one second is opened once.
- A `file://` navigation, new-window request, or download is cancelled and opened through that same event. `WM_DROPFILES` on a host-owned window is opened the same way.
- The page listens for `folio://file-drop` and for the webview drag-drop event. `src-tauri/capabilities/default.json` grants the `main` window `core:event:allow-listen`, `core:event:allow-unlisten`, `core:window:allow-set-title`, and `core:window:allow-destroy`. Without listen, the page never receives the drop. Without set-title, the native title stays `Folio`. Without destroy, the close pass cannot finish.

### The Reason
Explorer double-click and a second launch must land in the window the user already has open, on the file they chose. A drop on Home has to reach the page window in the browser process, and the page has to be allowed to hear that event.

### The Check
`src-tauri/tauri.conf.json` sets the window size and the single-instance plugin. `src-tauri/src/lib.rs` queues launch paths and emits `folio://open-files`. `src-tauri/src/win_drop.rs` registers the drop target and decodes a `file://` URI. `src-tauri/capabilities/default.json` grants the four permissions. `tests/drop_target.test.ts` covers when Home accepts a drop. A real Explorer drop is checked by running the desktop app.

---

## 2. Native Dialogs and Save in Place

### The Rule
Desktop file I/O goes through the Rust commands. The page does not show a browser download for a desktop save.

- `folio_pick_open` returns every chosen file. Filter labels say Document, Spreadsheet, Presentation, and PDF. They do not use Microsoft product names.
- `folio_pick_save` is the save dialog for a file with no path, for Save As, for macro paths (`.docm`, `.xlsm`, `.pptm`), and for a path that no longer exists. It presents one filter per supported format for that document kind with the current type first, uses neutral labels (Document, Spreadsheet, Presentation), and allow-lists the picked path.
- `folio_write` overwrites the tab's path on Ctrl+S once that path exists and is not newer.
- `folio_path_status` reports exists, parent exists, modified time in milliseconds, and length. The path must already be on the in-memory allow-list. `folio_allow_path` adds a path the user picked from Recent.
- `folio_choose` shows 1 to 3 buttons with the words the shell decided (Save, Don't save, Cancel, and the other prompts). Closing the dialog with the title-bar X is Cancel.
- Window close always calls `preventDefault`, runs the per-tab save pass, and calls `destroy` only when that pass returns true. `destroy` and `set_title` are the window permissions in section 1.

### The Reason
A desktop office app overwrites the open file and asks with real button names. A download prompt or a Yes/No dialog is the browser, not the desktop app.

### The Check
`src/platform/desktop.ts` calls these commands. `tests/session.test.ts` covers the decisions the page makes from `folio_path_status`. Native dialogs themselves are checked by running the desktop app.

---

## 3. File Drive Commands

### The Rule
File drive commands are the `folio_drive_*` functions in `src-tauri/src/drive.rs`, registered in `generate_handler!`. They check `drive_roots` as specified in [`file-drive.md`](./file-drive.md). They do not add a Tauri plugin, a shell association, or a network capability. `app.security.csp` stays null.

`folio_drive_read` and `folio_drive_zip_read` return raw bytes. `folio_read` stays a JSON payload.

### The Reason
Drive browsing is local disk I/O with its own session roots. A plugin or an open network CSP would leave the offline guarantee.

### The Check
`src-tauri/src/lib.rs` registers the drive commands beside the document commands. `cargo test --manifest-path src-tauri/Cargo.toml --lib drive::` covers grants, copy, delete, zip slip, and the read cap.

---

## 4. File Associations

### The Rule
The NSIS installer registers Folio for `.docx`, `.odt`, `.rtf`, `.txt`, `.md`, `.html`, `.htm`, `.xlsx`, `.csv`, `.tsv`, `.pptx`, `.pdf`, `.png`, `.jpg`, `.jpeg`, `.gif`, `.webp`, `.svg`, and `.bmp`.

- Association display names are Document, Spreadsheet, Presentation, PDF, and Picture, plus the format's own name where that name is not a Microsoft product (OpenDocument Text, Rich Text, CSV, Markdown, HTML, PNG, JPEG, GIF, WEBP, SVG, BMP).
- Folio does not associate with `.doc`, `.xls`, `.ppt`, `.docm`, `.xlsm`, or `.pptm`.
- Double-clicking an associated file launches or focuses Folio and opens that file.

### The Reason
Shell integration should make Folio the handler for the formats it can edit, without claiming Microsoft product names or macro binaries.

### The Check
`src-tauri/tauri.conf.json` `bundle.fileAssociations` lists those extensions and the neutral descriptions.

---

## 5. Browser Shell

### The Rule
The browser runs the same tabs, dirty marks, and in-page prompts. Save uses the File System Access API when the browser provides it, and a download otherwise. There is no second single-document browser app. A browser file is the same tab only when `isSameEntry` succeeds.

### The Reason
The editors and the file rules should not fork just because the window is a browser tab.

### The Check
`e2e/smoke.spec.ts` runs against the Vite app and exercises tabs, the three-button close, and Ctrl+S download for a new document.

---

## 6. Portable Copy

### The Rule
A folder that contains `portable.txt` beside the executable is a portable copy.

- Fonts and trusted paths are stored in `data` next to the executable. Drafts, recents, language, and theme stay in `data/webview`.
- That copy uses the instance id `app.folio.portable`, so it does not focus an installed Folio window.
- A portable copy does not register file associations by itself. Associations are optional and are applied per user from Settings -> About. The NSIS installer registers them as usual.
- The installed app, with no `portable.txt`, keeps using the per-user app data folder and `app.folio.local`.
- WebView2 stays the system runtime. When it is missing, a portable copy offers to download it.

### The Reason
The same editors should travel with the folder. An installed copy and a USB copy must not share one window or one profile.

### The Check
`portable::resolve_data_dir` in `src-tauri/src/portable.rs` is covered by the portable tests. `npm run desktop:portable` writes `portable.txt` and `Folio.exe` into `src-tauri/target/release/bundle/portable/`.

### Unified portable mode (2027)

`src-tauri/src/portable.rs` is the single implementation of portable mode.

- A copy is portable when it was compiled with `--features portable` **or** when `portable.txt` is a file beside the executable (`portable::is_portable_runtime`). Existing `portable.txt` folders keep working.
- `portable::resolve_data_dir` / `portable::app_data_dir` decide the data folder for every copy. `lib.rs` no longer has its own marker logic.
- Every portable copy stores fonts, trusted paths, drive settings, and the WebView profile (`data/webview`, for the main, detached, and aux windows) in `data` beside the executable, uses the identifier `app.folio.portable`, and on Windows uses the per-folder mutex and message window for single instance, checks that `data` is writable, and offers to download WebView2 when it is missing.
- Settings -> About shows the Portable badge, the data folder, and the optional per-user file association controls for every portable copy. Nothing is registered unless the user presses Apply.
- `npm run portable` and `npm run desktop:portable` both run `scripts/build-portable.mjs`. It builds the NSIS installer, compiles the `--features portable` binary, and writes `bundle/portable/Folio/` (`Folio.exe`, DLLs, `portable.txt`, `README.txt`) and `Folio_<version>_x64-portable.zip`. `scripts/package-portable.mjs` was removed.
