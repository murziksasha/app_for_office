//! Desktop-only Network (UNC / Windows Network Neighborhood / Map drive)
//! and Remote (FTP / FTPS via suppaftp+rustls, SFTP via OS OpenSSH) client for File drive.
//! Passwords are stored in the OS Credential Manager via `keyring`, never in plaintext.

use std::collections::HashMap;
use std::fs::File;
use std::io::{Read, Write};
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;

use suppaftp::list::File as FtpListFile;
use suppaftp::rustls::ClientConfig;
use suppaftp::{FtpStream, Mode, RustlsConnector, RustlsFtpStream};
use tauri::State;

use crate::drive::{resolve_granted_for_state, DriveEntry};
use crate::AppState;

const KEYRING_SERVICE: &str = "folio-drive-remote";
static SESSION_IDS: AtomicU64 = AtomicU64::new(1);

#[derive(Clone, Debug, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteProfileConfig {
    pub id: String,
    pub protocol: String, // "ftp" | "ftps" | "sftp"
    pub host: String,
    pub port: u16,
    pub username: String,
    pub initial_path: String,
    pub passive: bool,
}

#[derive(Clone, Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteConnectResult {
    pub session_id: String,
    pub current_path: String,
}

#[derive(Clone, Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NetworkShareInfo {
    pub path: String,
    pub comment: String,
    pub kind: String,
}

pub enum RemoteConnection {
    Ftp(FtpStream),
    Ftps(RustlsFtpStream),
    Sftp {
        host: String,
        port: u16,
        username: String,
    },
}

pub struct RemoteSession {
    pub conn: RemoteConnection,
    pub cwd: String,
}

#[derive(Default)]
pub struct RemoteState {
    pub sessions: Mutex<HashMap<String, RemoteSession>>,
}

fn keyring_entry(profile_id: &str) -> Result<keyring::Entry, String> {
    keyring::Entry::new(KEYRING_SERVICE, profile_id).map_err(|e| format!("Credential store error: {e}"))
}

fn build_rustls_connector() -> Result<RustlsConnector, String> {
    let mut root_store = suppaftp::rustls::RootCertStore::empty();
    root_store.extend(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());
    let config = ClientConfig::builder()
        .with_root_certificates(root_store)
        .with_no_client_auth();
    Ok(RustlsConnector::from(std::sync::Arc::new(config)))
}

#[tauri::command]
pub fn folio_drive_remote_save_secret(profile_id: String, password: String) -> Result<(), String> {
    let entry = keyring_entry(&profile_id)?;
    if password.is_empty() {
        let _ = entry.delete_credential();
        return Ok(());
    }
    entry
        .set_password(&password)
        .map_err(|e| format!("Could not store credential: {e}"))
}

#[tauri::command]
pub fn folio_drive_remote_delete_secret(profile_id: String) -> Result<(), String> {
    let entry = keyring_entry(&profile_id)?;
    let _ = entry.delete_credential();
    Ok(())
}

fn resolve_password(profile_id: &str, override_pw: Option<String>) -> String {
    if let Some(pw) = override_pw.filter(|p| !p.is_empty()) {
        return pw;
    }
    keyring_entry(profile_id)
        .ok()
        .and_then(|e| e.get_password().ok())
        .unwrap_or_default()
}

fn parse_ftp_lines(lines: Vec<String>) -> Vec<DriveEntry> {
    let mut out = Vec::new();
    for line in lines {
        if let Ok(parsed) = FtpListFile::try_from(line.as_str()) {
            let name = parsed.name().to_string();
            if name == "." || name == ".." || name.is_empty() {
                continue;
            }
            let modified_ms = parsed
                .modified()
                .duration_since(std::time::UNIX_EPOCH)
                .ok()
                .map(|d| d.as_millis() as u64);
            out.push(DriveEntry {
                name,
                directory: parsed.is_directory(),
                size: if parsed.is_directory() { None } else { Some(parsed.size() as u64) },
                modified_ms,
                read_only: false,
                link: parsed.is_symlink(),
                hidden: parsed.name().starts_with('.'),
            });
        }
    }
    out
}

fn run_sftp_batch(host: &str, port: u16, username: &str, batch_cmds: &str) -> Result<String, String> {
    let target = if username.trim().is_empty() {
        host.to_string()
    } else {
        format!("{}@{}", username.trim(), host.trim())
    };
    let mut child = std::process::Command::new("sftp")
        .args([
            "-P",
            &port.to_string(),
            "-o",
            "BatchMode=yes",
            "-o",
            "StrictHostKeyChecking=accept-new",
            "-b",
            "-",
            &target,
        ])
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .spawn()
        .map_err(|e| format!("Failed to start OpenSSH sftp client: {e}"))?;

    if let Some(mut stdin) = child.stdin.take() {
        let _ = stdin.write_all(batch_cmds.as_bytes());
    }
    let output = child
        .wait_with_output()
        .map_err(|e| format!("SFTP execution failed: {e}"))?;
    if !output.status.success() {
        let err = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(if err.is_empty() {
            "SFTP command failed (ensure SSH key/agent is configured).".into()
        } else {
            err
        });
    }
    Ok(String::from_utf8_lossy(&output.stdout).into_owned())
}

#[tauri::command]
pub fn folio_drive_remote_connect(
    config: RemoteProfileConfig,
    password: Option<String>,
    state: State<AppState>,
) -> Result<RemoteConnectResult, String> {
    let host = config.host.trim();
    if host.is_empty() {
        return Err("Host is required.".into());
    }
    let port = if config.port == 0 {
        if config.protocol == "sftp" { 22 } else { 21 }
    } else {
        config.port
    };
    let user = if config.username.trim().is_empty() {
        "anonymous".to_string()
    } else {
        config.username.trim().to_string()
    };
    let pw = resolve_password(&config.id, password);
    let addr = format!("{host}:{port}");
    let init_path = if config.initial_path.trim().is_empty() {
        "/".to_string()
    } else {
        config.initial_path.trim().to_string()
    };

    let (conn, cwd) = match config.protocol.as_str() {
        "ftps" => {
            let connector = build_rustls_connector()?;
            let mut stream = RustlsFtpStream::connect(&addr)
                .map_err(|e| format!("FTPS connect failed: {e}"))?
                .into_secure(connector, host)
                .map_err(|e| format!("FTPS TLS handshake failed: {e}"))?;
            stream.login(&user, &pw).map_err(|e| format!("FTPS login failed: {e}"))?;
            stream.set_mode(if config.passive { Mode::Passive } else { Mode::Active });
            let _ = stream.transfer_type(suppaftp::types::FileType::Binary);
            if init_path != "/" {
                let _ = stream.cwd(&init_path);
            }
            let pwd = stream.pwd().unwrap_or_else(|_| init_path.clone());
            (RemoteConnection::Ftps(stream), pwd)
        }
        "sftp" => {
            let _ = run_sftp_batch(host, port, &user, &format!("cd \"{init_path}\"\npwd\n"))?;
            (
                RemoteConnection::Sftp {
                    host: host.to_string(),
                    port,
                    username: user,
                },
                init_path,
            )
        }
        _ => {
            let mut stream = FtpStream::connect(&addr).map_err(|e| format!("FTP connect failed: {e}"))?;
            stream.login(&user, &pw).map_err(|e| format!("FTP login failed: {e}"))?;
            stream.set_mode(if config.passive { Mode::Passive } else { Mode::Active });
            let _ = stream.transfer_type(suppaftp::types::FileType::Binary);
            if init_path != "/" {
                let _ = stream.cwd(&init_path);
            }
            let pwd = stream.pwd().unwrap_or_else(|_| init_path.clone());
            (RemoteConnection::Ftp(stream), pwd)
        }
    };

    let session_id = format!("rem-{}", SESSION_IDS.fetch_add(1, Ordering::Relaxed));
    state
        .remote
        .sessions
        .lock()
        .unwrap()
        .insert(session_id.clone(), RemoteSession { conn, cwd: cwd.clone() });

    Ok(RemoteConnectResult {
        session_id,
        current_path: cwd,
    })
}

#[tauri::command]
pub fn folio_drive_remote_disconnect(session_id: String, state: State<AppState>) -> Result<(), String> {
    if let Some(mut sess) = state.remote.sessions.lock().unwrap().remove(&session_id) {
        match &mut sess.conn {
            RemoteConnection::Ftp(s) => {
                let _ = s.quit();
            }
            RemoteConnection::Ftps(s) => {
                let _ = s.quit();
            }
            RemoteConnection::Sftp { .. } => {}
        }
    }
    Ok(())
}

#[tauri::command]
pub fn folio_drive_remote_list(
    session_id: String,
    path: String,
    state: State<AppState>,
) -> Result<Vec<DriveEntry>, String> {
    let mut map = state.remote.sessions.lock().unwrap();
    let sess = map
        .get_mut(&session_id)
        .ok_or_else(|| "Remote session is not connected.".to_string())?;
    let target = if path.trim().is_empty() { "/" } else { path.trim() };
    match &mut sess.conn {
        RemoteConnection::Ftp(s) => {
            s.cwd(target).map_err(|e| format!("FTP cwd failed: {e}"))?;
            sess.cwd = s.pwd().unwrap_or_else(|_| target.to_string());
            let lines = s.list(None).map_err(|e| format!("FTP list failed: {e}"))?;
            Ok(parse_ftp_lines(lines))
        }
        RemoteConnection::Ftps(s) => {
            s.cwd(target).map_err(|e| format!("FTPS cwd failed: {e}"))?;
            sess.cwd = s.pwd().unwrap_or_else(|_| target.to_string());
            let lines = s.list(None).map_err(|e| format!("FTPS list failed: {e}"))?;
            Ok(parse_ftp_lines(lines))
        }
        RemoteConnection::Sftp { host, port, username } => {
            let out = run_sftp_batch(host, *port, username, &format!("ls -la \"{target}\"\n"))?;
            sess.cwd = target.to_string();
            let lines: Vec<String> = out.lines().map(|l| l.to_string()).collect();
            Ok(parse_ftp_lines(lines))
        }
    }
}

#[tauri::command]
pub fn folio_drive_remote_mkdir(
    session_id: String,
    path: String,
    state: State<AppState>,
) -> Result<(), String> {
    let mut map = state.remote.sessions.lock().unwrap();
    let sess = map
        .get_mut(&session_id)
        .ok_or_else(|| "Remote session is not connected.".to_string())?;
    match &mut sess.conn {
        RemoteConnection::Ftp(s) => s.mkdir(&path).map_err(|e| e.to_string()),
        RemoteConnection::Ftps(s) => s.mkdir(&path).map_err(|e| e.to_string()),
        RemoteConnection::Sftp { host, port, username } => {
            run_sftp_batch(host, *port, username, &format!("mkdir \"{path}\"\n")).map(|_| ())
        }
    }
}

#[tauri::command]
pub fn folio_drive_remote_delete(
    session_id: String,
    path: String,
    directory: bool,
    state: State<AppState>,
) -> Result<(), String> {
    let mut map = state.remote.sessions.lock().unwrap();
    let sess = map
        .get_mut(&session_id)
        .ok_or_else(|| "Remote session is not connected.".to_string())?;
    match &mut sess.conn {
        RemoteConnection::Ftp(s) => {
            if directory {
                s.rmdir(&path).map_err(|e| e.to_string())
            } else {
                s.rm(&path).map_err(|e| e.to_string())
            }
        }
        RemoteConnection::Ftps(s) => {
            if directory {
                s.rmdir(&path).map_err(|e| e.to_string())
            } else {
                s.rm(&path).map_err(|e| e.to_string())
            }
        }
        RemoteConnection::Sftp { host, port, username } => {
            let cmd = if directory {
                format!("rmdir \"{path}\"\n")
            } else {
                format!("rm \"{path}\"\n")
            };
            run_sftp_batch(host, *port, username, &cmd).map(|_| ())
        }
    }
}

#[tauri::command]
pub fn folio_drive_remote_rename(
    session_id: String,
    from: String,
    to: String,
    state: State<AppState>,
) -> Result<(), String> {
    let mut map = state.remote.sessions.lock().unwrap();
    let sess = map
        .get_mut(&session_id)
        .ok_or_else(|| "Remote session is not connected.".to_string())?;
    match &mut sess.conn {
        RemoteConnection::Ftp(s) => s.rename(&from, &to).map_err(|e| e.to_string()),
        RemoteConnection::Ftps(s) => s.rename(&from, &to).map_err(|e| e.to_string()),
        RemoteConnection::Sftp { host, port, username } => {
            run_sftp_batch(host, *port, username, &format!("rename \"{from}\" \"{to}\"\n")).map(|_| ())
        }
    }
}

#[tauri::command]
pub fn folio_drive_remote_download(
    session_id: String,
    remote_path: String,
    local_dest_path: String,
    resume: bool,
    state: State<AppState>,
) -> Result<(), String> {
    let dest = resolve_granted_for_state(&state, Path::new(&local_dest_path))?;
    let mut map = state.remote.sessions.lock().unwrap();
    let sess = map
        .get_mut(&session_id)
        .ok_or_else(|| "Remote session is not connected.".to_string())?;

    let existing_len = if resume && dest.is_file() {
        std::fs::metadata(&dest).map(|m| m.len() as usize).unwrap_or(0)
    } else {
        0
    };

    match &mut sess.conn {
        RemoteConnection::Ftp(s) => {
            if existing_len > 0 {
                let _ = s.resume_transfer(existing_len);
            }
            let cursor = s.retr_as_buffer(&remote_path).map_err(|e| e.to_string())?;
            let mut file = if existing_len > 0 {
                std::fs::OpenOptions::new().append(true).open(&dest)
            } else {
                File::create(&dest)
            }
            .map_err(|e| e.to_string())?;
            file.write_all(cursor.get_ref()).map_err(|e| e.to_string())?;
            Ok(())
        }
        RemoteConnection::Ftps(s) => {
            if existing_len > 0 {
                let _ = s.resume_transfer(existing_len);
            }
            let cursor = s.retr_as_buffer(&remote_path).map_err(|e| e.to_string())?;
            let mut file = if existing_len > 0 {
                std::fs::OpenOptions::new().append(true).open(&dest)
            } else {
                File::create(&dest)
            }
            .map_err(|e| e.to_string())?;
            file.write_all(cursor.get_ref()).map_err(|e| e.to_string())?;
            Ok(())
        }
        RemoteConnection::Sftp { host, port, username } => {
            let cmd = if resume {
                format!("reget \"{remote_path}\" \"{}\"\n", dest.to_string_lossy())
            } else {
                format!("get \"{remote_path}\" \"{}\"\n", dest.to_string_lossy())
            };
            run_sftp_batch(host, *port, username, &cmd).map(|_| ())
        }
    }
}

#[tauri::command]
pub fn folio_drive_remote_upload(
    session_id: String,
    local_source_path: String,
    remote_dest_path: String,
    state: State<AppState>,
) -> Result<(), String> {
    let src = resolve_granted_for_state(&state, Path::new(&local_source_path))?;
    if !src.is_file() {
        return Err("Choose a file to upload.".into());
    }
    let mut map = state.remote.sessions.lock().unwrap();
    let sess = map
        .get_mut(&session_id)
        .ok_or_else(|| "Remote session is not connected.".to_string())?;
    match &mut sess.conn {
        RemoteConnection::Ftp(s) => {
            let mut file = File::open(&src).map_err(|e| e.to_string())?;
            s.put_file(&remote_dest_path, &mut file).map_err(|e| e.to_string())?;
            Ok(())
        }
        RemoteConnection::Ftps(s) => {
            let mut file = File::open(&src).map_err(|e| e.to_string())?;
            s.put_file(&remote_dest_path, &mut file).map_err(|e| e.to_string())?;
            Ok(())
        }
        RemoteConnection::Sftp { host, port, username } => {
            let cmd = format!("put \"{}\" \"{remote_dest_path}\"\n", src.to_string_lossy());
            run_sftp_batch(host, *port, username, &cmd).map(|_| ())
        }
    }
}

#[tauri::command]
pub fn folio_drive_net_list_shares() -> Result<Vec<NetworkShareInfo>, String> {
    #[cfg(windows)]
    {
        use windows::Win32::NetworkManagement::WNet::{
            WNetCloseEnum, WNetEnumResourceW, WNetOpenEnumW, NETRESOURCEW, RESOURCE_CONNECTED,
            RESOURCE_GLOBALNET, RESOURCETYPE_DISK, RESOURCEUSAGE_ALL,
        };
        let mut results = Vec::new();
        for scope in [RESOURCE_CONNECTED, RESOURCE_GLOBALNET] {
            let mut handle = windows::Win32::Foundation::HANDLE::default();
            let open_res = unsafe {
                WNetOpenEnumW(scope, RESOURCETYPE_DISK, RESOURCEUSAGE_ALL, None, &mut handle)
            };
            if open_res.0 != 0 {
                continue;
            }
            let mut buf = vec![0u8; 16 * 1024];
            let mut count: u32 = 0xFFFF_FFFF;
            let mut buf_size = buf.len() as u32;
            let enum_res = unsafe {
                WNetEnumResourceW(handle, &mut count, buf.as_mut_ptr() as *mut _, &mut buf_size)
            };
            if enum_res.0 == 0 {
                let entries = unsafe {
                    std::slice::from_raw_parts(buf.as_ptr() as *const NETRESOURCEW, count as usize)
                };
                for entry in entries {
                    let remote = if !entry.lpRemoteName.is_null() {
                        unsafe { entry.lpRemoteName.to_string().unwrap_or_default() }
                    } else {
                        String::new()
                    };
                    let local = if !entry.lpLocalName.is_null() {
                        unsafe { entry.lpLocalName.to_string().unwrap_or_default() }
                    } else {
                        String::new()
                    };
                    let comment = if !entry.lpComment.is_null() {
                        unsafe { entry.lpComment.to_string().unwrap_or_default() }
                    } else {
                        String::new()
                    };
                    let path = if !remote.is_empty() { remote } else { local };
                    if !path.is_empty() && !results.iter().any(|r: &NetworkShareInfo| r.path == path) {
                        results.push(NetworkShareInfo {
                            path,
                            comment,
                            kind: if scope == RESOURCE_CONNECTED { "mapped".into() } else { "network".into() },
                        });
                    }
                }
            }
            unsafe {
                let _ = WNetCloseEnum(handle);
            }
        }
        Ok(results)
    }
    #[cfg(not(windows))]
    {
        Ok(Vec::new())
    }
}

#[tauri::command]
pub fn folio_drive_net_map_drive(letter: String, unc_path: String) -> Result<(), String> {
    let trimmed_unc = unc_path.trim();
    if !trimmed_unc.starts_with(r"\\") {
        return Err("Enter a UNC path such as \\\\server\\share.".into());
    }
    #[cfg(windows)]
    {
        use windows::core::PWSTR;
        use windows::Win32::NetworkManagement::WNet::{
            WNetAddConnection2W, NETRESOURCEW, NET_CONNECT_FLAGS, RESOURCETYPE_DISK,
        };
        let mut local_w: Vec<u16> = letter.trim().encode_utf16().chain(std::iter::once(0)).collect();
        let mut remote_w: Vec<u16> = trimmed_unc.encode_utf16().chain(std::iter::once(0)).collect();
        let nr = NETRESOURCEW {
            dwType: RESOURCETYPE_DISK,
            lpLocalName: if letter.trim().is_empty() { PWSTR::null() } else { PWSTR(local_w.as_mut_ptr()) },
            lpRemoteName: PWSTR(remote_w.as_mut_ptr()),
            ..Default::default()
        };
        let err = unsafe { WNetAddConnection2W(&nr, None, None, NET_CONNECT_FLAGS(0)) };
        if err.0 != 0 {
            return Err(format!("Failed to map network drive (Win32 error {}).", err.0));
        }
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let _ = letter;
        Err("Mapping network drives is only available on Windows.".into())
    }
}

#[tauri::command]
pub fn folio_drive_net_unmap_drive(letter: String) -> Result<(), String> {
    #[cfg(windows)]
    {
        use windows::core::PCWSTR;
        use windows::Win32::NetworkManagement::WNet::{WNetCancelConnection2W, NET_CONNECT_FLAGS};
        let local_w: Vec<u16> = letter.trim().encode_utf16().chain(std::iter::once(0)).collect();
        let err = unsafe { WNetCancelConnection2W(PCWSTR(local_w.as_ptr()), NET_CONNECT_FLAGS(0), false) };
        if err.0 != 0 {
            return Err(format!("Failed to disconnect network drive (Win32 error {}).", err.0));
        }
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let _ = letter;
        Err("Disconnecting network drives is only available on Windows.".into())
    }
}

#[allow(dead_code)]
fn _keep_read_import(_r: &mut dyn Read) {}
