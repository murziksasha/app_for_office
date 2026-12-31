# Security Specification

## 1. Content Sanitization (DOMPurify)

### The Rule
All markup originating outside the memory space of the editor canvas must be sanitized using `DOMPurify` before DOM parsing or insertion.
- The sanitizer explicitly permits safe typographic, structural, and tabular tags (`p`, `h1`-`h6`, `strong`, `em`, `u`, `table`, `img`, `a`, etc.).
- `<script>`, `<iframe>`, `<object>`, `<embed>`, inline event handlers (`onload`, `onerror`), and `javascript:` URIs are strictly stripped.

### The Reason
Prevents Cross-Site Scripting (XSS) and code injection attacks via maliciously crafted `.docx`, `.html`, or `.rtf` files.

### The Check
`tests/open_save.test.ts` test `"htmlToDocument drops a <script> tag safely"` proves that injected `<script>` tags and `onerror` handlers are removed.

---

## 2. Macro Handling

### The Rule
VBA macro streams within `.docm`, `.xlsm`, and `.pptm` files are never parsed or executed.
- When a macro-enabled container is opened, the editor ignores the `vbaProject.bin` stream.
- An informative warning is logged in the `ImportReport`: `"VBA Macros: Embedded macro code was safely ignored and will not execute."`
- The file is saved back as a clean Open XML document without macro payloads.

### The Reason
Macros are a primary vector for malware distribution; an office tool without macro execution provides safe document inspection.

### The Check
`tests/detect.test.ts` and `src/files/open.ts` verify that `isMacroFile: true` produces a non-fatal warning in `ImportReport`.

---

## 3. Legacy Binary Rejection

### The Rule
Office 97–2003 binary files (`.doc`, `.xls`, `.ppt`) are rejected immediately during sniffing with an explicit user error:
`"Legacy Office binary format (.doc, .xls, .ppt) cannot be opened directly. Please save the file as modern .docx, .xlsx, or .pptx."`

### The Reason
Binary OLE compound document structures contain numerous security vulnerabilities and complex reverse-engineered schemas that compromise stability.

### The Check
`tests/open_save.test.ts` verifies that `sample_binary.doc` triggers this exact rejection error.

---

## 4. Desktop File System Allow-List

### The Rule
On desktop, file reading and writing occurs exclusively through Rust commands in `src-tauri`.
- The Rust process maintains an in-memory `HashSet<PathBuf>` session allow-list.
- Paths are added to the allow-list ONLY when:
  1. Picked by the user in `folio_pick_open`.
  2. Selected by the user in `folio_pick_save`.
  3. Accepted by a native drop on the window. Rust trusts that path, in the session allow-list and in the trusted-path record, before it emits `folio://file-drop`. The event does not grant a path by itself.
  4. Passed as command-line arguments on initial launch or second launch.
- Native file actions also record trusted paths in the Folio data directory. `folio_allow_path` restores access only to a path already recorded by a native action. The page calls it before `folio_read` for a drop. Frontend code cannot grant an arbitrary path.
- `folio_read` and `folio_write` verify that the target path is present in the allow-list before opening a file handle. Unlisted paths return `Err("Access denied")`.

### The Reason
Prevents malicious web scripts or compromised dependencies from arbitrary reading or overwriting user files on the filesystem. A drop event the page can forge must not become a grant.

### The Check
`AppState` in `src-tauri/src/lib.rs` guards `folio_read` and `folio_write` with `is_allowed`, and `folio_allow_path` requires `is_trusted`. `path_grant_tests` shows that a session allow-list entry is not a trusted grant.

---

## 5. File Drive Grants

### The Rule
File drive roots live in `AppState.drive_roots` for the session. They are not written to `trusted_paths.json` and they do not satisfy `folio_read` or `folio_write`. The full rules are in [`file-drive.md`](./file-drive.md).

`folio_drive_allow_file` is the only drive command that adds a path to the document allow-list. It adds the resolved file after the path stays inside a grant and is not a reparse point.

### The Reason
Browsing a folder is a session choice. Saving a document is a separate grant. Mixing the two would let a directory listing become permission to overwrite every file in that tree through `folio_write`.

### The Check
`grant_rejects_a_canonical_target_outside_the_root` in `src-tauri/src/drive.rs` leaves the outside file off `is_allowed`.


---

## 5. File Drive Network, Remote Sessions & Command Execution (Desktop Only)

### The Rule
- **Explicit user action only**: Folio never initiates background network connections, telemetry, or account sync. Remote FTP/FTPS/SFTP sessions (`Ctrl+F`) and UNC/mapped share grants occur strictly on explicit user action in the Desktop build and are hidden in Browser builds.
- **Credential storage**: Remote passwords are stored exclusively in the OS Credential Manager (Windows Credential Manager / Linux Secret Service via `keyring`), never written in plaintext to `localStorage` or JSON files.
- **Session-scoped permissions**: Local paths transferred to or from remote sessions must pass `resolve_granted` (`drive_roots`). Active remote sessions live in memory only and are dropped on exit.
- **Confirmed command execution**: The desktop command line prompts for confirmation showing the exact command and granted working directory before executing.
- **No binary plugins**: Total Commander binary DLL plugins (WCX/WFX) are explicitly out of scope.

---

## Windows Shell Integration (Desktop File Drive)

- External open (`ShellExecuteW`), "Open with…" (`SHOpenWithDialog`), Explorer context menu (`IContextMenu`), shortcut creation (`IShellLinkW`), and OLE drag-out (`DoDragDrop`) are desktop-only, explicit user-initiated actions gated by `resolve_granted_for_state`.
- Clipboard paste (`CF_HDROP`) and Explorer drag-in read source paths directly from the OS clipboard or OLE drop payload in Rust and copy/move them only into an already-granted destination folder without expanding the persistent `drive_roots` set.

---

## AI Assistant and Plugins

### The Rule
- The AI assistant is off by default. Text leaves the machine only when the user runs an AI action or sends a chat message, and only to the endpoint configured in Settings.
- On desktop the AI API key is stored in the OS credential store (`keyring`, service `folio-ai`) and is never returned to the webview. Rust adds it to outgoing requests and refuses non-http(s) URLs. In the browser the key is kept in memory for the session only.
- Plugins and macros run in sandboxed iframes (`allow-scripts`, opaque origin) with `connect-src 'none'`. They reach the file only through the RPC facade, which enforces the permission manifest. Office VBA macros remain stripped and are never executed.
