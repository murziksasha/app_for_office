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

Acceptance requires a real directory on a fixed or removable drive. Folio refuses an empty path, a `..` segment, a UNC path, a remote or mapped drive, a missing folder, and a file. A lexical path that sits under a grant and canonicalizes outside it is refused with `DRIVE_LINK_ESCAPE`.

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

Copy writes through a sibling temp name `.name.folio-copy`, then renames it into place. A name that already exists asks once: overwrite, skip, or rename (`name (2).ext`). The same answer can apply to the rest of the selection.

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

Save as archive writes in the current real folder. One selected folder uses that folder's name. Formats are zip (deflate), 7z (LZMA2), tar, tar.gz, tar.bz2, tar.xz, and tar.zst. `.gz`, `.bz2`, `.xz`, and `.zst` require exactly one file. Folio cannot save a RAR archive. Password-protected archives and multi-volume sets (`.part1.rar`, `.r00`, `.7z.001`, `.zip.001`, `.rar.001`) stop with a clear message. There is no password field.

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
`src-tauri/src/lib.rs` registers only the `folio_drive_*` commands in `drive.rs`. No FTP client, plugin host, or shell-execute command is registered.
