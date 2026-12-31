# Folio Sync Guide

Folio includes a local-first, two-way file synchronization engine with a pluggable provider architecture (`src-tauri/src/sync.rs` and `src/sync/`).

## Supported Providers

### 1. Folder Sync (Ready out of the box)
Mirrors a local working folder with any target folder:
- Another local disk or USB drive
- A network share (SMB / UNC path)
- A cloud client's local desktop folder (OneDrive, Google Drive for Desktop, Dropbox, iCloud Drive)

### 2. WebDAV (Ready out of the box)
Syncs directly with any standard WebDAV server (Nextcloud, ownCloud, Yandex Disk, Synology/QNAP NAS, Apache/Nginx WebDAV).
- Uses `PROPFIND`, `MKCOL`, `GET`, `PUT`, `DELETE` over HTTP/HTTPS with Basic Auth.
- **Security:** WebDAV passwords / app-passwords are stored in the **OS keychain** (Windows Credential Manager / Linux Secret Service) via `keyring`, never in plaintext config or `localStorage`.
- Always prefer an **app-specific password** generated in your WebDAV server's security settings.

### 3. OneDrive & Google Drive Native APIs (Bring Your Own OAuth Client ID)
Folio implements OAuth 2.0 Authorization Code + **PKCE (`S256`)** with a local loopback redirect (`http://127.0.0.1:<port>/callback`) and native REST clients (Microsoft Graph API for OneDrive, Drive API v3 for Google Drive).

Because OAuth client IDs are tied to an app registration, **OneDrive and Google Drive appear disabled in the Sync Manager with an "(add client ID)" note until you supply your own Client ID**.

#### Setting up OneDrive (Microsoft Entra / Azure)
1. Open the [Microsoft Entra Admin Center](https://entra.microsoft.com/) → **App registrations** → **New registration**.
2. Name the app (e.g. `Folio Sync`), choose **Accounts in any organizational directory and personal Microsoft accounts**.
3. Under **Redirect URI**, choose **Public client/native (mobile & desktop)** and add `http://127.0.0.1`.
4. Copy the **Application (client) ID**.
5. Under **API permissions**, ensure delegated Microsoft Graph permissions `Files.ReadWrite`, `offline_access`, and `User.Read` are allowed.
6. Provide the Client ID to Folio either:
   - In the UI: **Sync Manager → OAuth Client IDs → OneDrive Client ID**, or
   - At build/dev time via environment variable: `VITE_FOLIO_ONEDRIVE_CLIENT_ID=<your-client-id>`.

#### Setting up Google Drive (Google Cloud Console)
1. Open [Google Cloud Console](https://console.cloud.google.com/) and create or select a project.
2. Enable the **Google Drive API** under **APIs & Services → Library**.
3. Configure the **OAuth consent screen** (External or Internal) and add the scope `https://www.googleapis.com/auth/drive.file`.
4. Go to **APIs & Services → Credentials → Create Credentials → OAuth client ID**.
5. Choose **Desktop app** (supports loopback `http://127.0.0.1:<port>/callback` automatically with PKCE).
6. Copy the **Client ID** and provide it either:
   - In the UI: **Sync Manager → OAuth Client IDs → Google Drive Client ID**, or
   - Via environment variable: `VITE_FOLIO_GDRIVE_CLIENT_ID=<your-client-id>`.

## How Two-Way Sync Works
- **Change detection:** Each profile maintains a manifest storing `mtime`, `size`, and `SHA-256` content hash for every synced file. If `mtime` changes without content changing, the file is not re-transferred.
- **Deletes vs. edits:** Deleting a file on one side propagates to the other. If a file was deleted on one side while modified on the other, Folio preserves the modified copy so work is never silently lost.
- **Conflict handling:** When both sides edit the same file concurrently, Folio keeps **both** versions by saving the remote version alongside the original as:
  `<name> (conflict YYYY-MM-DD HH-MM-SS)<ext>`
  The Sync status indicator in the status bar highlights active conflicts, and the Sync Manager provides **Keep local**, **Keep remote**, and **Keep both** actions to resolve them.
- **Background scheduling & pause/resume:** Each profile can run manually or on a background interval (30s, 1m, 5m, 15m) and can be paused/resumed individually or globally.
