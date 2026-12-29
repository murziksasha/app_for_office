# File Drive Specification

File drive is a two-pane browser for local folders. It lives in `src/drive/` and `src-tauri/src/drive.rs`. Editors do not import it or call its commands. The visible name is **File drive** (Ukrainian: **Файловий диск**). Strings live under `drive` in `en.json` and `uk.json`. Rust returns English sentences and the codes `DRIVE_GRANT_REQUIRED` and `DRIVE_LINK_ESCAPE`. The page maps those through i18n.

## 1. Where it sits

### The Rule
The File drive button is on the start screen and in the ribbon title row. Opening it hides Home and clears the active tab without closing tabs. Opening a file from a pane uses the existing open pipeline and leaves the drive mounted, hidden while that tab is active. The ribbon button returns to the drive. Closing the drive returns to the last file tab.

Drive keys run only while the drive is the visible surface and no document tab is active. `F5` and `Shift+F5` stay slideshow shortcuts while a presentation tab is active.

- `F2` refreshes the pane. `F3` previews. `F4` or Enter opens. `F5` copies. `F6` moves. `F7` creates a folder. `F8` recycles. `Shift+F8` deletes permanently.
- `Tab` switches panes. `Insert` toggles the cursor row. `Space` on a folder measures its size.
- `Alt+Left` and `Alt+Right` move through that pane's history only when the listing succeeds.
- `Backspace` and Enter go to the parent or into a folder. Those moves do not offer a new grant.

### The Reason
The drive is another surface in the same window. Its function keys must not steal slideshow or editor keys from an open tab.

### The Check
`tests/drive_view.test.tsx` covers the start-screen button, `F5` copy while the drive is active, `F5` ignored while a document is active, `F4` opening a browser-drive file, and a link that is not entered.

---

## 2. Session grants

### The Rule
Drive roots are a session `HashSet` on `AppState` (`drive_roots`). They are separate from the document allow-list and from `trusted_paths.json`. Quitting clears them. Nothing in File drive writes a trusted path.

A grant is the canonical directory the user confirmed. `folio_drive_prepare` checks the path and returns that canonical directory. `folio_drive_grant` stores the same directory. The confirm dialog shows the canonical path: Folio can read and change files there until quit.

The confirm dialog appears only after an explicit request: a volume button, Choose folder, or submitting the path field. Listing a child, going up, or jumping history does not offer a grant.

Acceptance requires a real directory on a fixed or removable drive. Folio refuses an empty path, a `..` segment, a missing folder, and a file. On desktop, explicit user-confirmed session grants may cover fixed, removable, mapped network drives, or UNC paths (`\\server\share`). A lexical path that sits under a grant and canonicalizes outside it is refused with `DRIVE_LINK_ESCAPE`.

Inside a grant, paths are compared by components after canonicalize, with the Windows `\\?\` prefix removed. `C:\temp` does not cover `C:\template`. A new file is checked through its nearest existing parent.

Listing, copying, renaming, and deleting inside a grant do not add those paths to the document allow-list.

### The Reason
The page can ask to read any string. A second, session-only root set lets the user browse a folder they named without turning that folder into a permanent document grant or a prefix match.

### The Check
`grant_rejects_sibling_prefix_parent_and_missing_root` and `grant_rejects_a_canonical_target_outside_the_root` in `src-tauri/src/drive.rs`. Run `cargo test --manifest-path src-tauri/Cargo.toml --lib drive::`.

---

## 3. Links

### The Rule
Symlinks and junctions are reparse points. Detection uses `file_type().is_symlink()` and, on Windows, `FILE_ATTRIBUTE_REPARSE_POINT` from `symlink_metadata`. A reparse point is listed with `link: true` and is not a directory.

Folio does not walk, copy, preview, or open through a reparse point. Activating one shows the link message and does not grant or allow-list the target. A selected top-level reparse point fails the copy or move with `DRIVE_LINK_ESCAPE`. A nested reparse point is left in place. Search and folder size skip reparse points and continue. A grant of a link is refused: choose the real folder.

Delete and recycle remove the link itself. They do not follow it. Tree walks use `read_dir` on real directories. Folio does not call `remove_dir_all` on a drive tree. Recycle unlinks nested reparse points, then sends the real directory to the recycle bin. If the recycle bin refuses the path, Folio stops. It does not then delete the files permanently.

### The Reason
A junction can point at another user's files or at a folder outside the grant. Following it would make the confirm dialog a promise about one path and the operation a change to another.

### The Check
`grant_rejects_a_canonical_target_outside_the_root` refuses a canonical target outside the grant and leaves that file off the document allow-list. `tests/drive_view.test.tsx` refuses to enter a link row.

---

## 4. Copy, move, and delete

### The Rule
One drive job runs at a time. Copy, move, delete, folder size, search, and zip add, remove, and extract take that lock. Cancel sets `drive_cancel`. The page shows Cancel while a job is unfinished.

Copy writes through a sibling temp name `.name.folio-copy`, then replaces the destination safely: if a destination file already exists, it is first renamed to a sibling backup `.name.folio-bak`, the temp file is renamed into place, the backup is restored on rename failure, and removed only on success. Transfers check a fresh destination listing and default to `fail` collision mode when no conflict is expected; backends (`drive.rs`, `archive.rs`, `browserDrive.ts`) return `DRIVE_CONFLICT:<name>` rather than silently overwriting a file that appeared on disk. Both panes refresh in `finally` even after partial, failed, or cancelled transfers.

A move deletes a source file only after that file has been copied. After a directory move, Folio removes the source directory only when it is empty. Skip leaves the source in place. On the same volume, a move to a destination that does not exist may `rename` the directory, which keeps internal links as links.

Folio refuses a copy or move of a folder into itself. If either path cannot be canonicalized, the copy is refused. Folio refuses to delete or move the grant root itself.

### The Reason
A move that deletes the source after a partial copy would drop files the user skipped or that were links. The grant root is the folder the user allowed, so removing it would discard the session boundary.

### The Check
`move_skip_leaves_the_source_file`, `copy_refuses_a_folder_inside_itself`, `copy_replaces_through_a_temp_name`, and `delete_refuses_the_grant_root`.

---

## 5. Reading and opening

### The Rule
Quick view reads at most 1 MB (`DRIVE_PREVIEW_LIMIT`). Opening a file from the browser drive or from a zip reads at most 64 MB (`DRIVE_OPEN_LIMIT`). The absolute read cap is 64 MB. If the reported size or the bytes read exceed the requested cap, Folio returns "That file is larger than Folio can read here." It does not parse a truncated file.

Text preview decodes the bytes. Image preview, including SVG, is an `img` with a blob URL. SVG is not parsed as HTML. The previous preview blob URL is revoked before the next one is shown.

`folio_drive_read` and `folio_drive_zip_read` return raw bytes (`tauri::ipc::Response`). `folio_read` stays a JSON byte list.

On the desktop, opening a non-zip file calls `folio_drive_allow_file`. That command rejects a reparse point, resolves the path inside a grant, rejects a directory, allow-lists the resolved path, and returns it. The page then uses the existing `folio_read` pipeline on that path. A zip entry is opened from memory and does not allow-list the archive.

File drive can open the formats Folio already opens, including `.docm`, `.xlsm`, and `.pptm`. Those still import the body, strip macros, and warn. `.doc`, `.xls`, and `.ppt` stay rejected by the open pipeline.

### The Reason
A truncated office package parses as a corrupt file. A preview must not become an HTML parser. Allow-listing the path the user clicked, after resolution, keeps the document grant equal to the file that opens.

### The Check
`read_limited_rejects_a_longer_file`. `tests/drive_model.test.ts` covers `safeZipName`, SVG image type, and macro extensions. `tests/drive_view.test.tsx` opens a browser-drive file from `driveRead` bytes.

---

## 6. Archives

### The Rule
`.zip`, `.7z`, `.rar`, `.tar`, `.tar.gz`, `.tgz`, `.tar.bz2`, `.tbz2`, `.tbz`, `.tar.xz`, `.txz`, `.tar.zst`, `.gz`, `.bz2`, `.xz`, and `.zst` open as folders inside the pane. A single-stream `.gz`, `.bz2`, `.xz`, or `.zst` lists one file. Extract of a selected archive writes a sibling folder whose name is the archive stem (`Report.tar.gz` becomes `Report`). An existing folder asks overwrite, skip, or rename once. Overwrite merges. Skip writes nothing. Rename uses `Name (2)`. If that stem path is a file, extract stops. Extract and Save as archive take the drive job lock and can be cancelled.

Unsafe entry names are skipped. An entry name is unsafe when it is absolute, contains a drive colon, contains `..`, or contains NUL. Those entries are not written. The rest of the archive is still listed and extracted. Symlinks, hard links, and device entries are skipped. Extract streams to disk. A declared size or an uncompressed total over 8 GiB stops with the existing too-large message. Open and preview stay at 64 MB and 1 MB.

Save as archive writes in the current real folder. One selected folder uses that folder's name. Formats are zip (deflate), 7z (LZMA2), tar, tar.gz, tar.bz2, tar.xz, and tar.zst. `.gz`, `.bz2`, `.xz`, and `.zst` require exactly one file. Folio cannot save a RAR archive. Multi-volume sets (`.part1.rar`, `.r00`, `.7z.001`, `.zip.001`, `.rar.001`) stop with a clear message. On Desktop, password-protected `.zip` and `.7z` archives prompt for a password on open/read/extract (pressing `Escape` cancels and resolves the prompt cleanly) and accept an optional password when packing. In the browser build, encrypted archive creation is not supported: the password field is hidden with a desktop-only notice and `BrowserPlatformAdapter.driveArchivePack` rejects non-empty passwords instead of silently writing an unprotected archive.

Add and remove inside an archive stay zip-only. Copy into a zip adds. Copy into any other archive is refused. Move into an archive is refused. Move out of an archive is extract. Packing refuses a destination inside a source folder.

The desktop app does this in process. The browser keeps zip, tar, and tar.gz, with the same safe-name rules and a 64 MB whole-archive cap. Other archive formats in the browser say they are available in the Folio desktop app.

Home Open and a Home drop of an archive open File drive on that archive. The archive is not parsed as a document. `folio_pick_open` trusts the path and returns empty bytes for an archive name.

### The Reason
A zip or tar entry named `../` is a write outside the destination folder. Rejecting the whole archive would hide the safe files. Skipping the bad names keeps the extract inside the grant. RAR has no encoder in Folio because that format's license forbids one. The UnRAR license paragraph stays in `src-tauri/src/archive.rs`.

### The Check
`extract_skips_a_zip_slip_entry` extracts `ok.txt` and leaves both the slipped name and the file outside the destination untouched. `tar_skips_a_slip_entry` does the same for tar. `extract_to_stem_uses_the_archive_name` and `pack_refuses_a_destination_inside_the_source` cover the folder name and the pack boundary. `wildcard_and_zip_slip_names` covers the name check. `tests/archive_names.test.ts` covers stems, multi-volume names, and the browser tar round trip. `fixtures/archives/hello.rar` is a stored RAR that lists and extracts `hello.txt`.

---

## 7. Browser

### The Rule
The browser drive uses the File System Access API (`showDirectoryPicker`, read/write). The handle is kept for the session under a `bdrive:{id}:{relative}` path. There are no volume buttons. Recycle is unavailable. Delete is permanent after confirm. Rename onto an existing name stops. Copy into a folder inside itself stops. Reads and archive entries larger than 64 MB fail with the same too-large message and are not sliced. Zip, tar, and tar.gz list and extract skip unsafe names and share the browser job lock. Other archive formats tell the user to use the desktop app.

### The Reason
The browser cannot recycle files or see drive letters. The same grant and zip rules still apply to the directory the user picked.

### The Check
`tests/drive_view.test.tsx` opens `bdrive:1:docs/note.txt` through `driveRead` with the 64 MB cap. Browser rename and zip name checks live in `src/drive/browserDrive.ts` and `safeZipName`.

---

## 8. Out of scope

### The Rule
File drive has no FTP, no plugins, and no "open with" the operating system. Shell associations for archives are the ones listed in `Agents.md` and `src-tauri/tauri.conf.json`. An archive is browsed inside Folio. It is not a document format. Cab, iso, arj, lzh, and ace are out of scope.

### The Reason
Those features need network access, process execution, or a plugin host. Folio stays local and opens files through its own pipeline.

### The Check
`src-tauri/src/lib.rs` registers only the `folio_drive_*` commands in `drive.rs`. Desktop builds register explicit user-initiated Network/UNC (`folio_drive_net_*`), FTP/FTPS/SFTP (`folio_drive_remote_*`), and confirmed command-line (`folio_drive_run_command`) commands under the session grant model. Binary TC plugins (WCX/WFX) remain out of scope.

---

## 9. Total Commander-lite features & keyboard shortcuts

### The Rule
- **Navigation & cursor**: Virtualized pane lists auto-scroll to keep the cursor visible. `Home`, `End`, `PageUp`, and `PageDown` move the cursor (with `Shift` for range selection). Changing sort order (`Ctrl+F3`–`F6` or column header click) keeps the cursor on the same entry name. Quick-search typing moves the cursor without clearing marked rows.
- **Folder sizes & row styling**: Pressing `Space` on a folder measures its size and displays the formatted size in the Size column. Cursor-only, marked-only, and cursor+marked rows have distinct visual styling.
- **In-place rename & new file**: `Shift+F6` renames a single item in place in any folder; `Shift+F4` creates a new empty file (`folio_drive_create_file` on Desktop, File System Access API in Browser).
- **Wildcard selection**: Numpad `+` / `-` select or deselect by wildcard mask (`wildcardMatch`); Numpad `*` inverts selection; `Ctrl+A` selects all non-`..` entries.
- **Quick filter & hidden files**: `Ctrl+S` focuses the per-pane live filter (substring or wildcard; `Escape` clears). `Ctrl+H` toggles hidden files (dot-prefixed names on all platforms plus Windows `FILE_ATTRIBUTE_HIDDEN` reported by `folio_drive_list`).
- **Directory tabs & favorites**: Each pane has its own tab strip (`Ctrl+T` new tab, `Ctrl+W` close tab, `Ctrl+Tab` / `Ctrl+Shift+Tab` switch tab). `Ctrl+D` opens Favorite folders (persisted in `localStorage`; navigating to a favorite uses the standard session grant flow).
- **Mouse workflow**: Drag-and-drop between panes copies by default and moves when holding `Shift`. Right-clicking a row opens a context menu (Open, View, Copy, Move, Rename, Delete, Pack archive, Properties / Checksum).
- **F3 viewer**: Supports Text, Image, and Hex dump modes (binary files open directly in Hex mode) and stepping to the previous/next file in the pane (`ArrowLeft`/`ArrowRight` or `P`/`N`, `H`/`3` toggles Hex).
- **Compare & synchronize**: `Shift+F2` compares left and right panes by name, size, and modification time and marks differences. The Synchronize dialog previews one-way (L→R, R→L) or two-way (newer) plans with per-item checkboxes before copying safely.
- **Additional tools**: Recursive name and file-content search (`Alt+F7`), batch rename dialog, and SHA-256 / CRC32 checksum properties.

### Keyboard Shortcuts

| Shortcut | Action |
| --- | --- |
| `Tab` | Switch active pane (left / right) |
| `ArrowUp` / `ArrowDown` | Move cursor (`Shift` for range selection) |
| `Home` / `End` | Jump to first / last row (`Shift` for range) |
| `PageUp` / `PageDown` | Jump one visible page (`Shift` for range) |
| `Enter` / `F4` | Open folder, archive, or file in Folio |
| `Backspace` | Go to parent folder / exit archive |
| `Alt+Left` / `Alt+Right` | Navigate pane history back / forward |
| `Insert` | Toggle mark on cursor row and advance |
| `Space` | Toggle mark; on a folder, measure and show size |
| `+` (Numpad `+`) | Select by wildcard mask |
| `-` (Numpad `-`) | Deselect by wildcard mask |
| `*` (Numpad `*`) | Invert selection |
| `Ctrl+A` | Select all entries |
| `F2` | Refresh active pane |
| `Shift+F2` | Compare left and right folders |
| `F3` | Quick view (Text / Image / Hex; `←`/`→` prev/next, `H` hex) |
| `Shift+F4` | Create new empty file |
| `F5` | Copy to other pane (or into `.zip`) |
| `F6` | Move to other pane |
| `Shift+F6` | Rename single item in place |
| `F7` | Create new folder |
| `F8` / `Delete` | Recycle (Desktop) or permanent delete (Browser) |
| `Shift+F8` / `Shift+Delete` | Permanent delete |
| `Ctrl+F3` / `F4` / `F5` / `F6` | Sort by Name / Extension / Date / Size |
| `Alt+F7` | Search files by name or content |
| `Ctrl+S` | Focus per-pane quick filter (`Escape` clears) |
| `Ctrl+H` | Show / hide hidden files |
| `Ctrl+T` / `Ctrl+W` | New tab / Close tab in active pane |
| `Ctrl+Tab` / `Ctrl+Shift+Tab` | Next / Previous tab in active pane |
| `Ctrl+D` | Favorite folders (Directory Hotlist) |
| `Escape` | Close dialog, viewer, context menu, or clear filter |
| `Alt+Down` | Open pane folder history dropdown |
| `Alt+F1` / `Alt+F2` | Focus drive selector for left / right pane |
| `Alt+F4` | Close File drive |
| `Alt+Enter` | Open Properties dialog for item under cursor |
| `Ctrl+F1` / `Ctrl+F2` / `Ctrl+Shift+F1` | View mode: Brief / Full / Thumbnails |
| `Ctrl+F8` | Toggle directory Tree panel |
| `Ctrl+Q` | Toggle Quick View panel in opposite pane |
| `Ctrl+U` | Swap left and right panes |
| `Ctrl+Left` / `Ctrl+Right` | Open folder under cursor in left / right pane |
| `Ctrl+\\` / `Ctrl+PageUp` | Navigate to root / parent folder |
| `Ctrl+M` | Multi-rename tool (regex, counters, case, undo) |
| `Ctrl+B` | Branch view (flat list of all files in subfolders) |
| `F2` (in Copy/Move dialog) | Send transfer to background queue |
| `Alt+F5` | Pack selected items to archive (levels, AES-256, volumes, comment, move) |
| `Alt+F9` | Unpack selected archive(s) (optional separate folder per archive) |
| `Ctrl+F` | Connect to FTP / FTPS / SFTP server (Desktop only) |
| `Ctrl+Shift+F` | Disconnect active remote session (Desktop only) |
| `F3` → `1` / `3` / `6` / `W` / `F7` | Lister: Text / Hex / Unicode / Word wrap / Find in file |
| `F4` (on text file) | Open built-in plain-text editor (safe save, encoding preserved) |
| `Ctrl+,` | Open File drive Settings (theme, fonts, columns, hotkeys, button bar, JSON import/export) |
| Configurable (Settings → Hotkeys) | Defaults: `F3` View, `F4` Edit, `F5` Copy, `F6` Move, `F7` New folder, `F8` Delete, `Alt+F7` Search, `Ctrl+U` Swap panes, `Ctrl+Q` Quick view, `Ctrl+F8` Tree, `Ctrl+B` Branch view, `Ctrl+M` Multi-rename, `Ctrl+F` Remote connect. Rebound keys replace the default; duplicates and reserved navigation keys are rejected. |

### Stage 7 Windows integration shortcuts (desktop only)

| Shortcut | Action |
|---|---|
| `Ctrl+C` / `Ctrl+X` / `Ctrl+V` | Copy / cut / paste files with Windows Explorer (`CF_HDROP` + `Preferred DropEffect`) |
| `Shift+Enter` | Open selected file with default OS application (`ShellExecuteW`) |
| `Shift+F10` | Open native Windows Explorer shell context menu (`IContextMenu`) |
| `Ctrl+Shift+L` | Create Windows `.lnk` shortcut in opposite (or active) pane |

### Stage 8 TC small features shortcuts

| Shortcut | Action |
|---|---|
| `Ctrl+Enter` | Insert cursor filename into command line |
| `Ctrl+Shift+Enter` | Insert cursor full path into command line |
| `Ctrl+P` | Insert active pane folder path into command line |
| `Alt+Shift+Enter` | Calculate sizes of all folders in the active pane |
