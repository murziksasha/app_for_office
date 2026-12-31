# Grill: Portable Windows build (`npm run portable`)
Date: 2026-12-05

## Intent
Add `npm run portable` so it first runs `desktop:build` (NSIS installer build) and then sequentially produces a truly portable Windows build of Folio with full desktop feature parity, isolated data storage next to the executable, and optional per-user file association management.

## Constraints
- `npm run portable` runs `"desktop:build"` first, then builds the portable version from the project source (`--features portable`) without modifying the installed NSIS build's behavior.
- Portable data stays strictly inside the portable folder (`<exe_dir>/data/`) and never writes app profile data to `%LOCALAPPDATA%` or `%APPDATA%`.
- If the portable folder is read-only / not writable, the app shows a clear native error dialog and exits rather than falling back to `%LOCALAPPDATA%`.
- Window title remains `Folio` / `Folio — {file name}`.
- UI copy uses neutral terms (Document, Spreadsheet, Presentation, PDF, Picture) and both `en.json` and `uk.json` translations.
- Editors remain decoupled from Tauri; all host/OS calls go through `src/platform`.

## Key decisions
- Decision: Output `Folio.exe` in `src-tauri/target/release/bundle/portable/Folio/` alongside `src-tauri/target/release/bundle/portable/Folio_1.0.0_x64-portable.zip`. Reason: sits next to `bundle/nsis/`, is already gitignored, and provides both a runnable folder and a distributable archive. Alternative considered: a root `portable/` directory or folder-only output.
- Decision: Compile a dedicated portable binary with Cargo feature `portable` right after `desktop:build`. Reason: portable mode is baked into `Folio.exe` without relying on fragile external marker files. Alternative considered: runtime marker file or exe-name detection on a single binary.
- Decision: Cleanly recreate `bundle/portable/Folio/` on every `npm run portable` run. Reason: keeps the folder and `.zip` archive identical and prevents developer test `data/` from leaking into distribution archives. Alternative considered: preserving local `data/` across rebuilds.
- Decision: Isolate single-instance locking in portable mode by launch directory (instead of sharing `app.folio.local` with the installed app). Reason: installed and portable Folio can run simultaneously without hijacking each other's launches, while second launches of the same portable folder still open files in its tabs. Alternative considered: shared single-instance lock or disabling single-instance.
- Decision: Store `trusted_paths.json`, custom `fonts/`, and WebView2 `UserDataFolder` (`webview/`, shared by main, detached, and aux windows) under `<exe_dir>/data/`. Reason: carries all settings, drafts, recents, and fonts with the portable folder. Alternative considered: leaving WebView2 data in `%LOCALAPPDATA%`.
- Decision: When WebView2 Runtime is missing on the host Windows PC, prompt the user in a native dialog to download and run Microsoft's official WebView2 Evergreen bootstrapper (`https://go.microsoft.com/fwlink/p/?LinkId=2124703`) to `%TEMP%` (and remove the installer afterward). Reason: preserves small portable size (~53 MB) while still working on clean Windows machines after user consent. Alternative considered: bundling ~200-300 MB Fixed Version WebView2 or failing with instructions only.
- Decision: In portable mode, Settings -> About shows a `Portable` badge and the `data/` path, and Settings adds an optional HKCU file associations section with 6 category checkboxes (Documents, Spreadsheets, Presentations, Text & Web, PDF, Pictures), Apply, and Remove All buttons using portable-specific ProgIDs with backup/restore. Reason: gives full shell-association capability when desired without touching the registry automatically or overwriting non-office viewers like images/PDF. Alternative considered: never touching registry or registering all 19 extensions unconditionally.

## Surfaced assumptions
- `tauri-plugin-single-instance` on Windows derives its mutex/window class solely from `app.config().identifier`, so portable builds need a custom single-instance key based on the portable directory.
- Tauri creates windows listed in `app.windows` before `setup()` runs; building the main window in `setup()` (with `data_directory` set to `<exe_dir>/data/webview` in portable mode, and matching `data_directory` on detached/aux windows) guarantees WebView2 stores `localStorage` and `IndexedDB` portably.
- Using `RegCreateKeyExW` / `SHChangeNotify` under `HKCU\Software\Classes` avoids UAC elevation and preserves previous handlers via per-extension backup values so Remove All restores prior associations cleanly.

## Out of scope
- Bundling the Fixed Version WebView2 runtime inside the portable archive.
- Remapping absolute drive letters in Recent Files when moving a USB drive between PCs.
- Automatic Windows Registry modifications on portable startup.

## Update 2026-12-31: one portable design

The two portable mechanisms that coexisted after merging `real_improvements` into `dev` are unified:

- `src-tauri/src/portable.rs` owns detection, data-directory resolution, WebView data folder, single instance, and associations.
- Portable = compiled with the Cargo feature `portable`, or `portable.txt` beside the executable (backwards compatible with folders made by the old `desktop:portable`).
- One data-directory rule: portable copies use `<exe_dir>/data`, installed copies use the per-user app data folder.
- Marker-based copies now get the same runtime behavior as feature builds: per-folder single instance, writable-data check with a native error, WebView2 download prompt, portable WebView profile for all windows, and optional HKCU associations from Settings.
- One build script: `npm run portable` and `npm run desktop:portable` both run `scripts/build-portable.mjs`, which also writes `portable.txt` and `README.txt` into the portable folder.
- Tests: `portable::tests` in `src-tauri/src/portable.rs` cover installed, marker, feature, and directory-marker cases.
