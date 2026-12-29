# File Drive User Guide

File drive is Folio's two-pane file manager, modeled on Total Commander. Open it with the **File drive** button on the start screen or in the ribbon title row.

The browser build can browse folders you pick. Network, FTP/SFTP, Recycle Bin, Explorer clipboard, and Windows shell commands are desktop-only.

## Panes and navigation

- `Tab` switches the active pane.
- Arrow keys, `Home`, `End`, `PageUp`, and `PageDown` move the cursor. Hold `Shift` to extend the selection.
- `Enter` opens a folder, an archive, or a file. `Backspace` or `Ctrl+PageUp` goes to the parent folder. `Ctrl+\` goes to the drive root.
- The Back and Forward buttons, or `Alt+Left` and `Alt+Right`, walk the pane history. `Alt+Down` opens the history list.
- `Alt+F1` and `Alt+F2` open the drive list for the left and right pane.
- `Ctrl+Left` and `Ctrl+Right` open the folder under the cursor in the left or right pane.
- Type letters to jump to a matching name.
- `Ctrl+T` opens a tab, `Ctrl+W` closes it, and `Ctrl+Tab` / `Ctrl+Shift+Tab` switch tabs. `Ctrl+D` opens favorite folders.
- `Ctrl+U` swaps the panes. `Alt+F4` closes File drive.

## Views

- `Ctrl+F1` Brief, `Ctrl+F2` Full, `Ctrl+Shift+F1` Thumbnails.
- `Ctrl+F8` shows the directory tree. `Ctrl+Q` shows Quick View of the file under the cursor in the other pane. `Ctrl+B` shows files from subfolders as one list.
- `Ctrl+F3` to `Ctrl+F6` sort by name, extension, date, or size.
- `Ctrl+H` shows or hides hidden files. `Ctrl+S` focuses the pane filter.
- Drag a column border to change its width. Choose a column set from the pane dropdown.

## Selection

- `Insert` or `Space` marks the current row. `Space` on a folder also measures its size.
- `+` and `-` select or deselect by mask, for example `*.docx`. `*` inverts the selection. `Ctrl+A` selects everything except `..`.
- `Alt+Shift+Enter` calculates the size of every folder in the pane.

## File operations

- `F5` copies and `F6` moves to the other pane. In the dialog you can edit the destination and use a mask. `F2` in that dialog sends the job to the background queue, where you can pause it.
- `Shift+F6` renames in place. `Shift+F4` creates an empty file. `F7` creates a folder.
- `F8` or `Delete` moves to the Recycle Bin on the desktop. `Shift+F8` or `Shift+Delete` deletes permanently.
- `Ctrl+M` opens multi-rename.
- `Alt+F7` searches. `Shift+F2` compares the two folders. The Sync dialog previews copies before they run.
- Drag files between panes to copy, or hold `Shift` to move. Right-click a row for the context menu.
- `Alt+Enter` shows Properties.

## Archives

- `Alt+F5` packs the selection. `Alt+F9` unpacks the selected archives.
- You can create ZIP, 7z, TAR, GZ, BZ2, XZ, and ZST. RAR can be opened and extracted, not created.
- The pack dialog offers compression level, password, multi-volume ZIP, and a comment.

## Viewer and editor

- `F3` opens the viewer. `1` is text, `3` or `H` is hex, `6` is Unicode, `W` toggles wrap, and `F7` finds text. Left and right arrows, or `P` and `N`, step through files.
- `F4` opens a text file in the built-in editor. `Ctrl+S` saves it.

## Command line

- `Ctrl+Enter` inserts the file name, `Ctrl+Shift+Enter` the full path, and `Ctrl+P` the current folder. A command runs only after you confirm it.

## Network (desktop)

- Enter a UNC path such as `\\server\share`, or use the Network dialog to map a drive.
- `Ctrl+F` connects to FTP, FTPS, or SFTP. `Ctrl+Shift+F` disconnects. Saved passwords go to Windows Credential Manager.

## Windows integration (desktop)

- `Ctrl+C`, `Ctrl+X`, and `Ctrl+V` copy, cut, and paste files with Explorer.
- `Shift+Enter` opens the file with the default Windows program. `Shift+F10` opens the Explorer context menu.
- `Ctrl+Shift+L` creates a shortcut. The Recycle Bin dialog can restore or empty deleted files.

## Settings

`Ctrl+,` opens File drive settings: color theme, accent, font, columns, hotkeys, button bar, and JSON import or export. These settings are separate from the app light/dark theme.

The full shortcut list is in `spec/file-drive.md`.
