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
File drive has no Total Commander binary plugins (WCX/WFX/WLX/WDX). Cab, iso, arj, lzh, and ace are out of scope. ISO and CAB reading was deferred in Stage 3.

Desktop File drive does support explicit, user-initiated network folders and remote sessions: UNC paths and mapped network drives, and FTP, FTPS, and SFTP. Those controls are hidden in the browser build. Desktop File drive can also open a file with the default Windows application (`Shift+Enter`), show the Windows "Open with" dialog, and show the native Explorer context menu (`Shift+F10`). The command line runs a command only after the confirmation dialog.

### The Reason
Binary plugins are Windows DLLs loaded into the process. Network and shell features are allowed only when the user starts them, and only on the desktop, where the operating system provides the APIs.

### The Check
`src-tauri/src/lib.rs` registers `folio_drive_*` commands from `drive.rs`, `archive.rs`, `network.rs`, `win_shell.rs`, and `win_drop.rs`. Browser adapters do not expose the desktop-only network, clipboard, recycle bin, or shell commands.

---

## 9. Features added for Total Commander parity

Stages 1–11 are merged into `likeTotalCommander` (PRs #13–#24). See `spec/total-commander-plan.md`.

- **Navigation and UI (Stage 1)**: Back and Forward buttons per pane, history dropdown (`Alt+Down`), root and parent buttons, bottom function-key bar, command line, drive dropdown with free space, view modes Brief / Full / Thumbnails, directory tree, Quick View in the opposite pane, swap panes, file-type icons, selection status ("Selected X of Y"), persisted tabs and paths, pinned tabs, Properties (`Alt+Enter`).
- **File operations (Stage 2)**: Background transfer queue (F2 in the Copy/Move dialog) with pause, speed, and remaining time; editable destination and masks in F5/F6; multi-rename (`Ctrl+M`) with regex, counters, case changes, preview, and undo; branch view (`Ctrl+B`); attributes and timestamps; file content comparison; split and combine; advanced search (size, date, attributes, regex, inside archives) with results fed to a pane; duplicate finder; sync by content.
- **Archiver (Stage 3)**: Pack (`Alt+F5`) and unpack (`Alt+F9`); ZIP, 7z, TAR, GZ, BZ2, XZ, ZST for writing; RAR for reading; compression level; multi-volume ZIP; AES-256 and 7z encrypted file names; archive comment; archive test; archive properties with compression ratio. ISO and CAB are not supported.
- **Network (Stage 4, desktop only)**: UNC paths `\\server\share`, connect and disconnect mapped network drives, FTP / FTPS / SFTP client (`Ctrl+F`, `Ctrl+Shift+F`), saved connections, passive mode. Passwords are stored in Windows Credential Manager, not in plain files.
- **Viewer and editor (Stage 5)**: F3 modes Text (`1`), Hex (`3` or `H`), Unicode (`6`), wrap (`W`), find (`F7`), encoding choice (UTF-8, UTF-16, Windows-1251, CP866, KOI8-U), images and PDF. F4 opens the built-in plain-text editor, which saves safely and keeps the detected encoding.
- **Settings (Stage 6)**: `Ctrl+,`. Themes Default (Folio), Classic Commander Blue, Dark Commander, High Contrast; accent color; font and size; column visibility and order; 13 rebindable hotkeys with conflict checks; bottom button bar order and visibility; JSON export and import.
- **Windows integration (Stage 7, desktop only)**: `Ctrl+C` / `Ctrl+X` / `Ctrl+V` exchange files with Explorer; native Explorer context menu; Recycle Bin dialog (list, restore, empty); `.lnk` shortcuts; open with the default app or "Open with"; drag and drop between File drive and Explorer.
- **Small TC features (Stage 8)**: `Ctrl+Enter`, `Ctrl+Shift+Enter`, `Ctrl+P` insert names and paths into the command line; copy names, full paths, or details; `Alt+Shift+Enter` calculates all folder sizes; checksum files SFV, MD5, SHA-1, SHA-256 with verification; export or print the file list; Base64 and UUEncode encode/decode.
- **User buttons, Start menu, columns (Stage 9)**: desktop user button bar and Start menu with `%P`, `%T`, `%N`, `%S` placeholders, run through the command confirmation; per-pane column sets (Standard, Attributes, Photos, Audio, Executables, and custom sets) with lazy metadata (dimensions, EXIF, audio tags, file version).
- **Debts (Stage 10)**: drag column borders to resize; desktop settings stored in `drive_settings.json` with migration from `localStorage`; FTP/SFTP transfers in the background queue with pause and resume; sync between a local folder and a remote folder.
- **Reliability (Stage 11)**: listings of about 100,000 entries stay responsive because sorting and filtering are memoized; Playwright e2e for File drive; GitHub Actions CI on Ubuntu and Windows.

The app theme (light or dark) and the File drive theme are separate. File drive sets `data-drive-theme` on its own root and overrides palette variables only inside File drive. The resolved app theme also writes its surface and text tokens inline on `<html>`.

---

## 10. Keyboard shortcuts

Drive shortcuts run only while File drive is visible. Configurable actions use the defaults below unless changed in Settings → Hotkeys.

### Navigation

| Shortcut | Action |
| --- | --- |
| `Tab` | Switch active pane |
| `ArrowUp` / `ArrowDown` | Move cursor (`Shift` extends the selection) |
| `Home` / `End` | First / last row (`Shift` extends the selection) |
| `PageUp` / `PageDown` | One page up / down (`Shift` extends the selection) |
| `Enter` | Open folder, archive, or file in Folio |
| `Backspace` / `Ctrl+PageUp` | Parent folder, or leave an archive |
| `Ctrl+\\` | Go to the drive root |
| `Alt+Left` / `Alt+Right` | History back / forward |
| `Alt+Down` | History dropdown |
| `Alt+F1` / `Alt+F2` | Drive selector of the left / right pane |
| `Ctrl+Left` / `Ctrl+Right` | Open the folder under the cursor in the left / right pane |
| Letter keys | Quick search |
| `Ctrl+T` / `Ctrl+W` | New tab / close tab |
| `Ctrl+Tab` / `Ctrl+Shift+Tab` | Next / previous tab |
| `Ctrl+D` | Favorite folders |
| `Ctrl+U` | Swap panes |
| `Alt+F4` | Close File drive |

### Selection and view

| Shortcut | Action |
| --- | --- |
| `Insert` | Toggle mark and move down |
| `Space` | Toggle mark; on a folder, measure and show its size |
| `+` / `-` | Select / deselect by mask |
| `*` | Invert selection |
| `Ctrl+A` | Select all entries except `..` |
| `Ctrl+S` | Focus the pane filter (`Escape` clears it) |
| `Ctrl+H` | Show or hide hidden files |
| `Ctrl+F3` / `Ctrl+F4` / `Ctrl+F5` / `Ctrl+F6` | Sort by name / extension / date / size |
| `Ctrl+F1` / `Ctrl+F2` / `Ctrl+Shift+F1` | Brief / Full / Thumbnails |
| `Ctrl+F8` | Directory tree |
| `Ctrl+Q` | Quick View in the opposite pane |
| `Ctrl+B` | Branch view |
| `Alt+Shift+Enter` | Calculate sizes of all folders in the pane |
| `F2` | Refresh |
| `Alt+Enter` | Properties |

### File operations

| Shortcut | Action |
| --- | --- |
| `F3` | View (Lister) |
| `F4` | Edit text file in the built-in editor |
| `Shift+F4` | New empty file |
| `F5` | Copy to the other pane |
| `F6` | Move to the other pane |
| `Shift+F6` | Rename in place |
| `F7` | New folder |
| `F8` / `Delete` | Recycle (desktop) or delete permanently (browser) |
| `Shift+F8` / `Shift+Delete` | Delete permanently |
| `Ctrl+M` | Multi-rename |
| `Alt+F7` | Search |
| `Shift+F2` | Compare folders |
| `F2` in the Copy/Move dialog | Send the transfer to the background queue |

### Archives

| Shortcut | Action |
| --- | --- |
| `Alt+F5` | Pack |
| `Alt+F9` | Unpack |

### Viewer and editor

| Shortcut | Action |
| --- | --- |
| `1` / `3` / `6` | Text / Hex / Unicode |
| `H` | Toggle Hex |
| `W` | Toggle word wrap |
| `F7` | Find in the viewed file |
| `ArrowLeft` / `P`, `ArrowRight` / `N` | Previous / next file |
| `Ctrl+S` in the F4 editor | Save |
| `Escape` | Close viewer, editor, dialog, or menu |

### Command line

| Shortcut | Action |
| --- | --- |
| `Ctrl+Enter` | Insert the cursor file name |
| `Ctrl+Shift+Enter` | Insert the cursor full path |
| `Ctrl+P` | Insert the active pane path |

### Network and Windows (desktop only)

| Shortcut | Action |
| --- | --- |
| `Ctrl+F` | Connect to FTP / FTPS / SFTP |
| `Ctrl+Shift+F` | Disconnect the remote session |
| `Ctrl+C` / `Ctrl+X` / `Ctrl+V` | Copy / cut / paste files with Explorer |
| `Shift+Enter` | Open with the default Windows application |
| `Shift+F10` | Native Explorer context menu |
| `Ctrl+Shift+L` | Create a `.lnk` shortcut |

### Settings

| Shortcut | Action |
| --- | --- |
| `Ctrl+,` | File drive settings |

Configurable actions: View, Edit, Copy, Move, New folder, Delete, Search, Swap panes, Quick View, Tree, Branch view, Multi-rename, Remote connect.

## 11. Previews, recent files, and content search (2027)

### The Rule
Quick view may read up to 32 MB for images and Office/PDF files so a package is never parsed truncated; other files keep the 64 KB quick read. Office previews are read-only text or grids built from the package XML, never HTML inserted into the page. PDF preview uses the browser PDF viewer on a blob URL, revoked when the selection changes.

Content search lists folders with `driveList` and reads files with `driveRead`, so it stays inside the folders the user granted. It extracts text in a worker, reports progress after each file, and stops between files when cancelled. Files over 32 MB are skipped. At most 500 hits are returned.

Recent files are shared with the Start screen and Backstage and stored in app data. Revealing a file opens its parent folder in the active pane.

### The Check
`tests/content_search_2027.test.ts` covers the extractors on fixtures (docx, xlsx, pptx, pdf, md), snippets, subfolder and case options, extension filters, and cancellation. `tests/templates_recent_2027.test.tsx` covers the gallery, user templates, and recent list operations and missing-file detection. `app_store::tests::round_trips_allowed_files_and_rejects_others` covers the app data store.
