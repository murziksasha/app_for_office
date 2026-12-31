//! Two-way file synchronization engine for Folio.
//!
//! Supports:
//! - `folder`: Mirror a local working folder with a target folder (another disk, SMB/UNC share,
//!   or a cloud client's local folder such as OneDrive / Google Drive / Dropbox desktop).
//! - `webdav`: Sync with any WebDAV server (Nextcloud, ownCloud, Yandex Disk, NAS).
//!   Passwords / app-passwords are stored in the OS keychain via `keyring`, never in plaintext.
//! - OAuth 2.0 loopback redirect helper for native OneDrive / Google Drive providers.

use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::io::{Read, Write};
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use base64::Engine as _;
use quick_xml::events::Event;
use quick_xml::Reader as XmlReader;
use reqwest::blocking::Client;
use reqwest::header::{AUTHORIZATION, CONTENT_TYPE};
use reqwest::Method;
use sha2::{Digest, Sha256};

const KEYRING_SERVICE: &str = "folio-sync-webdav";
const MANIFEST_VERSION: u32 = 1;

#[derive(Clone, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum SyncProviderKind {
    Folder,
    Webdav,
    Onedrive,
    Googledrive,
}

#[derive(Clone, Debug, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncProfile {
    pub id: String,
    pub name: String,
    pub provider: SyncProviderKind,
    pub local_dir: String,
    pub remote_target: String,
    #[serde(default)]
    pub username: Option<String>,
    #[serde(default)]
    pub interval_secs: u64,
    #[serde(default)]
    pub paused: bool,
    #[serde(default = "default_true")]
    pub enabled: bool,
}

fn default_true() -> bool {
    true
}

#[derive(Clone, Debug, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ManifestEntry {
    pub rel_path: String,
    pub local_mtime_ms: u64,
    pub local_size: u64,
    pub remote_mtime_ms: u64,
    pub remote_size: u64,
    pub hash: String,
}

#[derive(Clone, Debug, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncManifest {
    pub version: u32,
    pub entries: BTreeMap<String, ManifestEntry>,
}

impl Default for SyncManifest {
    fn default() -> Self {
        Self {
            version: MANIFEST_VERSION,
            entries: BTreeMap::new(),
        }
    }
}

#[derive(Clone, Debug, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncConflict {
    pub id: String,
    pub profile_id: String,
    pub rel_path: String,
    pub conflict_copy_path: String,
    pub local_hash: String,
    pub remote_hash: String,
    pub local_mtime_ms: u64,
    pub remote_mtime_ms: u64,
    pub detected_at_ms: u64,
}

#[derive(Clone, Debug, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncRunResult {
    pub profile_id: String,
    pub uploaded: Vec<String>,
    pub downloaded: Vec<String>,
    pub deleted_local: Vec<String>,
    pub deleted_remote: Vec<String>,
    pub conflicts: Vec<SyncConflict>,
    pub unchanged: usize,
    pub ran_at_ms: u64,
    pub error: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SyncConflictResolution {
    KeepLocal,
    KeepRemote,
    KeepBoth,
}

#[derive(Clone, Debug)]
pub struct FileMeta {
    pub mtime_ms: u64,
    pub size: u64,
}

pub trait SyncRemote {
    fn list_files(&self) -> Result<BTreeMap<String, FileMeta>, String>;
    fn read_file(&self, rel_path: &str) -> Result<Vec<u8>, String>;
    fn write_file(&self, rel_path: &str, bytes: &[u8]) -> Result<FileMeta, String>;
    fn delete_file(&self, rel_path: &str) -> Result<(), String>;
}

// ---------- Helpers ----------

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn system_time_to_ms(t: SystemTime) -> u64 {
    t.duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

pub fn sha256_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    let digest = hasher.finalize();
    let mut out = String::with_capacity(64);
    for b in digest {
        out.push_str(&format!("{b:02x}"));
    }
    out
}

fn should_ignore_component(name: &str) -> bool {
    name == ".git"
        || name == ".DS_Store"
        || name == "Thumbs.db"
        || name.starts_with(".folio-sync")
        || name.starts_with("~$")
        || name.ends_with(".tmp")
}

fn validate_rel_path(rel_path: &str) -> Result<(), String> {
    if rel_path.is_empty() || rel_path.starts_with('/') || rel_path.contains("\\") {
        return Err(format!("Invalid relative path: {rel_path}"));
    }
    for part in rel_path.split('/') {
        if part.is_empty() || part == "." || part == ".." {
            return Err(format!("Unsafe relative path segment in: {rel_path}"));
        }
    }
    Ok(())
}

fn join_rel(base: &Path, rel_path: &str) -> Result<PathBuf, String> {
    validate_rel_path(rel_path)?;
    let mut out = base.to_path_buf();
    for part in rel_path.split('/') {
        out.push(part);
    }
    Ok(out)
}

/// Format a UTC date stamp like `2026-12-31 18-05-42` from unix millis without external chrono crate.
pub fn format_conflict_stamp(ms: u64) -> String {
    let secs = (ms / 1000) as i64;
    let days = secs.div_euclid(86400);
    let rem = secs.rem_euclid(86400);
    let hour = rem / 3600;
    let minute = (rem % 3600) / 60;
    let second = rem % 60;

    // Civil date from days since 1970-01-01 (Howard Hinnant algorithm)
    let z = days + 719468;
    let era = if z >= 0 { z } else { z - 146096 } / 146097;
    let doe = (z - era * 146097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = (yoe as i64) + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = if m <= 2 { y + 1 } else { y };

    format!("{year:04}-{m:02}-{d:02} {hour:02}-{minute:02}-{second:02}")
}

pub fn format_conflict_copy_path(rel_path: &str, detected_at_ms: u64) -> String {
    let stamp = format_conflict_stamp(detected_at_ms);
    let (dir, file_name) = match rel_path.rsplit_once('/') {
        Some((d, f)) => (Some(d), f),
        None => (None, rel_path),
    };
    let conflict_name = match file_name.rsplit_once('.') {
        Some((stem, ext)) if !stem.is_empty() => format!("{stem} (conflict {stamp}).{ext}"),
        _ => format!("{file_name} (conflict {stamp})"),
    };
    match dir {
        Some(d) => format!("{d}/{conflict_name}"),
        None => conflict_name,
    }
}

fn scan_local_dir(root: &Path) -> Result<BTreeMap<String, FileMeta>, String> {
    let mut out = BTreeMap::new();
    if !root.exists() {
        return Ok(out);
    }
    fn walk(base: &Path, dir: &Path, out: &mut BTreeMap<String, FileMeta>) -> Result<(), String> {
        let entries = fs::read_dir(dir)
            .map_err(|e| format!("Failed to read directory {}: {e}", dir.display()))?;
        for entry in entries {
            let entry = entry.map_err(|e| format!("Failed to read dir entry: {e}"))?;
            let name = entry.file_name();
            let name_str = name.to_string_lossy();
            if should_ignore_component(&name_str) {
                continue;
            }
            let path = entry.path();
            let meta = entry
                .metadata()
                .map_err(|e| format!("Failed to stat {}: {e}", path.display()))?;
            if meta.is_dir() {
                walk(base, &path, out)?;
            } else if meta.is_file() {
                let rel = path
                    .strip_prefix(base)
                    .map_err(|e| format!("Failed to relativize path: {e}"))?;
                let rel_str = rel
                    .components()
                    .map(|c| c.as_os_str().to_string_lossy().to_string())
                    .collect::<Vec<_>>()
                    .join("/");
                let mtime_ms = meta
                    .modified()
                    .map(system_time_to_ms)
                    .unwrap_or(0);
                out.insert(
                    rel_str,
                    FileMeta {
                        mtime_ms,
                        size: meta.len(),
                    },
                );
            }
        }
        Ok(())
    }
    walk(root, root, &mut out)?;
    Ok(out)
}

fn write_local_file(root: &Path, rel_path: &str, bytes: &[u8]) -> Result<FileMeta, String> {
    let dest = join_rel(root, rel_path)?;
    if let Some(parent) = dest.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Failed to create folder {}: {e}", parent.display()))?;
    }
    let tmp = dest.with_extension("folio-sync.tmp");
    {
        let mut f = fs::File::create(&tmp)
            .map_err(|e| format!("Failed to create temp file {}: {e}", tmp.display()))?;
        f.write_all(bytes)
            .map_err(|e| format!("Failed to write temp file {}: {e}", tmp.display()))?;
    }
    if let Err(e) = fs::rename(&tmp, &dest) {
        let _ = fs::remove_file(&tmp);
        // Fallback direct write (e.g., cross-device or Windows replace edge)
        fs::write(&dest, bytes)
            .map_err(|e2| format!("Failed to write {}: {e} / {e2}", dest.display()))?;
    }
    let meta = fs::metadata(&dest)
        .map_err(|e| format!("Failed to stat {}: {e}", dest.display()))?;
    Ok(FileMeta {
        mtime_ms: meta.modified().map(system_time_to_ms).unwrap_or(now_ms()),
        size: meta.len(),
    })
}

fn read_local_file(root: &Path, rel_path: &str) -> Result<Vec<u8>, String> {
    let p = join_rel(root, rel_path)?;
    fs::read(&p).map_err(|e| format!("Failed to read {}: {e}", p.display()))
}

fn delete_local_file(root: &Path, rel_path: &str) -> Result<(), String> {
    let p = join_rel(root, rel_path)?;
    if p.exists() {
        fs::remove_file(&p).map_err(|e| format!("Failed to delete {}: {e}", p.display()))?;
    }
    Ok(())
}

// ---------- Manifest persistence ----------

fn manifest_file_path(manifest_dir: &Path, profile_id: &str) -> PathBuf {
    let safe_id: String = profile_id
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '_' })
        .collect();
    manifest_dir.join(format!("sync-manifest-{safe_id}.json"))
}

pub fn load_manifest(manifest_dir: &Path, profile_id: &str) -> SyncManifest {
    let path = manifest_file_path(manifest_dir, profile_id);
    if !path.is_file() {
        return SyncManifest::default();
    }
    fs::read_to_string(&path)
        .ok()
        .and_then(|s| serde_json::from_str::<SyncManifest>(&s).ok())
        .unwrap_or_default()
}

pub fn save_manifest(
    manifest_dir: &Path,
    profile_id: &str,
    manifest: &SyncManifest,
) -> Result<(), String> {
    fs::create_dir_all(manifest_dir)
        .map_err(|e| format!("Failed to create manifest dir: {e}"))?;
    let path = manifest_file_path(manifest_dir, profile_id);
    let json = serde_json::to_string_pretty(manifest)
        .map_err(|e| format!("Failed to serialize manifest: {e}"))?;
    fs::write(&path, json).map_err(|e| format!("Failed to write manifest: {e}"))
}

// ---------- Core Two-Way Sync Engine ----------

pub fn run_two_way_sync(
    profile_id: &str,
    local_root: &Path,
    remote: &dyn SyncRemote,
    manifest_dir: &Path,
) -> Result<SyncRunResult, String> {
    fs::create_dir_all(local_root)
        .map_err(|e| format!("Failed to access local folder {}: {e}", local_root.display()))?;

    let mut manifest = load_manifest(manifest_dir, profile_id);
    let local_files = scan_local_dir(local_root)?;
    let remote_files = remote.list_files()?;

    let mut all_paths: BTreeSet<String> = BTreeSet::new();
    for k in local_files.keys() {
        all_paths.insert(k.clone());
    }
    for k in remote_files.keys() {
        all_paths.insert(k.clone());
    }
    for k in manifest.entries.keys() {
        all_paths.insert(k.clone());
    }

    let mut uploaded = Vec::new();
    let mut downloaded = Vec::new();
    let mut deleted_local = Vec::new();
    let mut deleted_remote = Vec::new();
    let mut conflicts = Vec::new();
    let mut unchanged = 0usize;

    for rel_path in all_paths {
        let local_meta = local_files.get(&rel_path);
        let remote_meta = remote_files.get(&rel_path);
        let prev = manifest.entries.get(&rel_path).cloned();

        match (local_meta, remote_meta, prev) {
            // New local-only file -> upload
            (Some(lm), None, None) => {
                let bytes = read_local_file(local_root, &rel_path)?;
                let hash = sha256_hex(&bytes);
                let rm = remote.write_file(&rel_path, &bytes)?;
                manifest.entries.insert(
                    rel_path.clone(),
                    ManifestEntry {
                        rel_path: rel_path.clone(),
                        local_mtime_ms: lm.mtime_ms,
                        local_size: lm.size,
                        remote_mtime_ms: rm.mtime_ms,
                        remote_size: rm.size,
                        hash,
                    },
                );
                uploaded.push(rel_path);
            }
            // New remote-only file -> download
            (None, Some(rm), None) => {
                let bytes = remote.read_file(&rel_path)?;
                let hash = sha256_hex(&bytes);
                let lm = write_local_file(local_root, &rel_path, &bytes)?;
                manifest.entries.insert(
                    rel_path.clone(),
                    ManifestEntry {
                        rel_path: rel_path.clone(),
                        local_mtime_ms: lm.mtime_ms,
                        local_size: lm.size,
                        remote_mtime_ms: rm.mtime_ms,
                        remote_size: rm.size,
                        hash,
                    },
                );
                downloaded.push(rel_path);
            }
            // Both exist, not yet in manifest
            (Some(lm), Some(rm), None) => {
                let local_bytes = read_local_file(local_root, &rel_path)?;
                let remote_bytes = remote.read_file(&rel_path)?;
                let local_hash = sha256_hex(&local_bytes);
                let remote_hash = sha256_hex(&remote_bytes);
                if local_hash == remote_hash {
                    manifest.entries.insert(
                        rel_path.clone(),
                        ManifestEntry {
                            rel_path: rel_path.clone(),
                            local_mtime_ms: lm.mtime_ms,
                            local_size: lm.size,
                            remote_mtime_ms: rm.mtime_ms,
                            remote_size: rm.size,
                            hash: local_hash,
                        },
                    );
                    unchanged += 1;
                } else {
                    let detected_at = now_ms();
                    let conflict_copy = format_conflict_copy_path(&rel_path, detected_at);
                    let copy_lm = write_local_file(local_root, &conflict_copy, &remote_bytes)?;
                    let copy_rm = remote.write_file(&conflict_copy, &remote_bytes)?;
                    // Keep local at original path on both sides so both versions exist everywhere
                    let updated_rm = remote.write_file(&rel_path, &local_bytes)?;
                    manifest.entries.insert(
                        rel_path.clone(),
                        ManifestEntry {
                            rel_path: rel_path.clone(),
                            local_mtime_ms: lm.mtime_ms,
                            local_size: lm.size,
                            remote_mtime_ms: updated_rm.mtime_ms,
                            remote_size: updated_rm.size,
                            hash: local_hash.clone(),
                        },
                    );
                    manifest.entries.insert(
                        conflict_copy.clone(),
                        ManifestEntry {
                            rel_path: conflict_copy.clone(),
                            local_mtime_ms: copy_lm.mtime_ms,
                            local_size: copy_lm.size,
                            remote_mtime_ms: copy_rm.mtime_ms,
                            remote_size: copy_rm.size,
                            hash: remote_hash.clone(),
                        },
                    );
                    conflicts.push(SyncConflict {
                        id: format!("{profile_id}:{rel_path}:{detected_at}"),
                        profile_id: profile_id.to_string(),
                        rel_path,
                        conflict_copy_path: conflict_copy,
                        local_hash,
                        remote_hash,
                        local_mtime_ms: lm.mtime_ms,
                        remote_mtime_ms: rm.mtime_ms,
                        detected_at_ms: detected_at,
                    });
                }
            }
            // Previously synced, now deleted on both sides
            (None, None, Some(_)) => {
                manifest.entries.remove(&rel_path);
            }
            // Previously synced, deleted locally, still on remote
            (None, Some(rm), Some(prev_entry)) => {
                let remote_maybe_changed =
                    rm.mtime_ms != prev_entry.remote_mtime_ms || rm.size != prev_entry.remote_size;
                let remote_actually_changed = if remote_maybe_changed {
                    let bytes = remote.read_file(&rel_path)?;
                    sha256_hex(&bytes) != prev_entry.hash
                } else {
                    false
                };
                if remote_actually_changed {
                    // Preserve remote modification over local deletion
                    let bytes = remote.read_file(&rel_path)?;
                    let hash = sha256_hex(&bytes);
                    let lm = write_local_file(local_root, &rel_path, &bytes)?;
                    manifest.entries.insert(
                        rel_path.clone(),
                        ManifestEntry {
                            rel_path: rel_path.clone(),
                            local_mtime_ms: lm.mtime_ms,
                            local_size: lm.size,
                            remote_mtime_ms: rm.mtime_ms,
                            remote_size: rm.size,
                            hash,
                        },
                    );
                    downloaded.push(rel_path);
                } else {
                    remote.delete_file(&rel_path)?;
                    manifest.entries.remove(&rel_path);
                    deleted_remote.push(rel_path);
                }
            }
            // Previously synced, deleted remotely, still on local
            (Some(lm), None, Some(prev_entry)) => {
                let local_maybe_changed =
                    lm.mtime_ms != prev_entry.local_mtime_ms || lm.size != prev_entry.local_size;
                let local_actually_changed = if local_maybe_changed {
                    let bytes = read_local_file(local_root, &rel_path)?;
                    sha256_hex(&bytes) != prev_entry.hash
                } else {
                    false
                };
                if local_actually_changed {
                    // Preserve local modification over remote deletion
                    let bytes = read_local_file(local_root, &rel_path)?;
                    let hash = sha256_hex(&bytes);
                    let rm = remote.write_file(&rel_path, &bytes)?;
                    manifest.entries.insert(
                        rel_path.clone(),
                        ManifestEntry {
                            rel_path: rel_path.clone(),
                            local_mtime_ms: lm.mtime_ms,
                            local_size: lm.size,
                            remote_mtime_ms: rm.mtime_ms,
                            remote_size: rm.size,
                            hash,
                        },
                    );
                    uploaded.push(rel_path);
                } else {
                    delete_local_file(local_root, &rel_path)?;
                    manifest.entries.remove(&rel_path);
                    deleted_local.push(rel_path);
                }
            }
            // Previously synced, exists on both sides
            (Some(lm), Some(rm), Some(prev_entry)) => {
                let local_meta_changed =
                    lm.mtime_ms != prev_entry.local_mtime_ms || lm.size != prev_entry.local_size;
                let remote_meta_changed =
                    rm.mtime_ms != prev_entry.remote_mtime_ms || rm.size != prev_entry.remote_size;

                if !local_meta_changed && !remote_meta_changed {
                    unchanged += 1;
                    continue;
                }

                let (local_changed, local_bytes_opt, local_hash) = if local_meta_changed {
                    let bytes = read_local_file(local_root, &rel_path)?;
                    let h = sha256_hex(&bytes);
                    let changed = h != prev_entry.hash;
                    (changed, Some(bytes), h)
                } else {
                    (false, None, prev_entry.hash.clone())
                };

                let (remote_changed, remote_bytes_opt, remote_hash) = if remote_meta_changed {
                    let bytes = remote.read_file(&rel_path)?;
                    let h = sha256_hex(&bytes);
                    let changed = h != prev_entry.hash;
                    (changed, Some(bytes), h)
                } else {
                    (false, None, prev_entry.hash.clone())
                };

                match (local_changed, remote_changed) {
                    (false, false) => {
                        // Only mtime changed, content identical -> refresh manifest mtimes
                        manifest.entries.insert(
                            rel_path.clone(),
                            ManifestEntry {
                                rel_path: rel_path.clone(),
                                local_mtime_ms: lm.mtime_ms,
                                local_size: lm.size,
                                remote_mtime_ms: rm.mtime_ms,
                                remote_size: rm.size,
                                hash: prev_entry.hash,
                            },
                        );
                        unchanged += 1;
                    }
                    (true, false) => {
                        let bytes = match local_bytes_opt {
                            Some(b) => b,
                            None => read_local_file(local_root, &rel_path)?,
                        };
                        let updated_rm = remote.write_file(&rel_path, &bytes)?;
                        manifest.entries.insert(
                            rel_path.clone(),
                            ManifestEntry {
                                rel_path: rel_path.clone(),
                                local_mtime_ms: lm.mtime_ms,
                                local_size: lm.size,
                                remote_mtime_ms: updated_rm.mtime_ms,
                                remote_size: updated_rm.size,
                                hash: local_hash,
                            },
                        );
                        uploaded.push(rel_path);
                    }
                    (false, true) => {
                        let bytes = match remote_bytes_opt {
                            Some(b) => b,
                            None => remote.read_file(&rel_path)?,
                        };
                        let updated_lm = write_local_file(local_root, &rel_path, &bytes)?;
                        manifest.entries.insert(
                            rel_path.clone(),
                            ManifestEntry {
                                rel_path: rel_path.clone(),
                                local_mtime_ms: updated_lm.mtime_ms,
                                local_size: updated_lm.size,
                                remote_mtime_ms: rm.mtime_ms,
                                remote_size: rm.size,
                                hash: remote_hash,
                            },
                        );
                        downloaded.push(rel_path);
                    }
                    (true, true) => {
                        if local_hash == remote_hash {
                            manifest.entries.insert(
                                rel_path.clone(),
                                ManifestEntry {
                                    rel_path: rel_path.clone(),
                                    local_mtime_ms: lm.mtime_ms,
                                    local_size: lm.size,
                                    remote_mtime_ms: rm.mtime_ms,
                                    remote_size: rm.size,
                                    hash: local_hash,
                                },
                            );
                            unchanged += 1;
                        } else {
                            let local_bytes = match local_bytes_opt {
                                Some(b) => b,
                                None => read_local_file(local_root, &rel_path)?,
                            };
                            let remote_bytes = match remote_bytes_opt {
                                Some(b) => b,
                                None => remote.read_file(&rel_path)?,
                            };
                            let detected_at = now_ms();
                            let conflict_copy = format_conflict_copy_path(&rel_path, detected_at);
                            let copy_lm =
                                write_local_file(local_root, &conflict_copy, &remote_bytes)?;
                            let copy_rm = remote.write_file(&conflict_copy, &remote_bytes)?;
                            let updated_rm = remote.write_file(&rel_path, &local_bytes)?;
                            manifest.entries.insert(
                                rel_path.clone(),
                                ManifestEntry {
                                    rel_path: rel_path.clone(),
                                    local_mtime_ms: lm.mtime_ms,
                                    local_size: lm.size,
                                    remote_mtime_ms: updated_rm.mtime_ms,
                                    remote_size: updated_rm.size,
                                    hash: local_hash.clone(),
                                },
                            );
                            manifest.entries.insert(
                                conflict_copy.clone(),
                                ManifestEntry {
                                    rel_path: conflict_copy.clone(),
                                    local_mtime_ms: copy_lm.mtime_ms,
                                    local_size: copy_lm.size,
                                    remote_mtime_ms: copy_rm.mtime_ms,
                                    remote_size: copy_rm.size,
                                    hash: remote_hash.clone(),
                                },
                            );
                            conflicts.push(SyncConflict {
                                id: format!("{profile_id}:{rel_path}:{detected_at}"),
                                profile_id: profile_id.to_string(),
                                rel_path,
                                conflict_copy_path: conflict_copy,
                                local_hash,
                                remote_hash,
                                local_mtime_ms: lm.mtime_ms,
                                remote_mtime_ms: rm.mtime_ms,
                                detected_at_ms: detected_at,
                            });
                        }
                    }
                }
            }
            (None, None, None) => {}
        }
    }

    save_manifest(manifest_dir, profile_id, &manifest)?;

    Ok(SyncRunResult {
        profile_id: profile_id.to_string(),
        uploaded,
        downloaded,
        deleted_local,
        deleted_remote,
        conflicts,
        unchanged,
        ran_at_ms: now_ms(),
        error: None,
    })
}

pub fn resolve_sync_conflict(
    profile_id: &str,
    local_root: &Path,
    remote: &dyn SyncRemote,
    manifest_dir: &Path,
    conflict: &SyncConflict,
    resolution: SyncConflictResolution,
) -> Result<(), String> {
    let mut manifest = load_manifest(manifest_dir, profile_id);
    match resolution {
        SyncConflictResolution::KeepLocal => {
            delete_local_file(local_root, &conflict.conflict_copy_path)?;
            let _ = remote.delete_file(&conflict.conflict_copy_path);
            manifest.entries.remove(&conflict.conflict_copy_path);
            let local_bytes = read_local_file(local_root, &conflict.rel_path)?;
            let hash = sha256_hex(&local_bytes);
            let rm = remote.write_file(&conflict.rel_path, &local_bytes)?;
            let lm = fs::metadata(join_rel(local_root, &conflict.rel_path)?)
                .map(|m| FileMeta {
                    mtime_ms: m.modified().map(system_time_to_ms).unwrap_or(now_ms()),
                    size: m.len(),
                })
                .map_err(|e| format!("Failed to stat local file: {e}"))?;
            manifest.entries.insert(
                conflict.rel_path.clone(),
                ManifestEntry {
                    rel_path: conflict.rel_path.clone(),
                    local_mtime_ms: lm.mtime_ms,
                    local_size: lm.size,
                    remote_mtime_ms: rm.mtime_ms,
                    remote_size: rm.size,
                    hash,
                },
            );
        }
        SyncConflictResolution::KeepRemote => {
            let remote_copy_bytes = read_local_file(local_root, &conflict.conflict_copy_path)
                .or_else(|_| remote.read_file(&conflict.conflict_copy_path))?;
            let hash = sha256_hex(&remote_copy_bytes);
            let lm = write_local_file(local_root, &conflict.rel_path, &remote_copy_bytes)?;
            let rm = remote.write_file(&conflict.rel_path, &remote_copy_bytes)?;
            delete_local_file(local_root, &conflict.conflict_copy_path)?;
            let _ = remote.delete_file(&conflict.conflict_copy_path);
            manifest.entries.remove(&conflict.conflict_copy_path);
            manifest.entries.insert(
                conflict.rel_path.clone(),
                ManifestEntry {
                    rel_path: conflict.rel_path.clone(),
                    local_mtime_ms: lm.mtime_ms,
                    local_size: lm.size,
                    remote_mtime_ms: rm.mtime_ms,
                    remote_size: rm.size,
                    hash,
                },
            );
        }
        SyncConflictResolution::KeepBoth => {
            // Both files remain on both sides and are already tracked in the manifest.
        }
    }
    save_manifest(manifest_dir, profile_id, &manifest)
}

// ---------- Folder Sync Provider ----------

pub struct FolderSyncRemote {
    pub target_dir: PathBuf,
}

impl FolderSyncRemote {
    pub fn new(target_dir: PathBuf) -> Result<Self, String> {
        fs::create_dir_all(&target_dir)
            .map_err(|e| format!("Failed to access target folder {}: {e}", target_dir.display()))?;
        Ok(Self { target_dir })
    }
}

impl SyncRemote for FolderSyncRemote {
    fn list_files(&self) -> Result<BTreeMap<String, FileMeta>, String> {
        scan_local_dir(&self.target_dir)
    }

    fn read_file(&self, rel_path: &str) -> Result<Vec<u8>, String> {
        read_local_file(&self.target_dir, rel_path)
    }

    fn write_file(&self, rel_path: &str, bytes: &[u8]) -> Result<FileMeta, String> {
        write_local_file(&self.target_dir, rel_path, bytes)
    }

    fn delete_file(&self, rel_path: &str) -> Result<(), String> {
        delete_local_file(&self.target_dir, rel_path)
    }
}

// ---------- WebDAV Sync Provider ----------

fn keyring_entry(profile_id: &str) -> Result<keyring::Entry, String> {
    keyring::Entry::new(KEYRING_SERVICE, profile_id)
        .map_err(|e| format!("Keychain error: {e}"))
}

fn resolve_webdav_password(profile_id: &str, override_pw: Option<String>) -> String {
    if let Some(pw) = override_pw.filter(|s| !s.is_empty()) {
        return pw;
    }
    keyring_entry(profile_id)
        .ok()
        .and_then(|e| e.get_password().ok())
        .unwrap_or_default()
}

pub struct WebDavSyncRemote {
    client: Client,
    base_url: String,
    base_path: String,
    auth_header: Option<String>,
}

impl WebDavSyncRemote {
    pub fn new(base_url: &str, username: Option<&str>, password: Option<&str>) -> Result<Self, String> {
        let trimmed = base_url.trim().trim_end_matches('/').to_string();
        let parsed = url::Url::parse(&trimmed)
            .map_err(|e| format!("Invalid WebDAV URL '{base_url}': {e}"))?;
        let base_path = parsed.path().trim_end_matches('/').to_string();
        let auth_header = match (username, password) {
            (Some(u), Some(p)) if !u.is_empty() => {
                let token = base64::engine::general_purpose::STANDARD.encode(format!("{u}:{p}"));
                Some(format!("Basic {token}"))
            }
            (Some(u), None) if !u.is_empty() => {
                let token = base64::engine::general_purpose::STANDARD.encode(format!("{u}:"));
                Some(format!("Basic {token}"))
            }
            _ => None,
        };
        let client = Client::builder()
            .timeout(Duration::from_secs(30))
            .build()
            .map_err(|e| format!("Failed to build HTTP client: {e}"))?;
        Ok(Self {
            client,
            base_url: trimmed,
            base_path,
            auth_header,
        })
    }

    fn url_for(&self, rel_path: &str) -> String {
        if rel_path.is_empty() {
            format!("{}/", self.base_url)
        } else {
            let encoded = rel_path
                .split('/')
                .map(|seg| urlencoding_segment(seg))
                .collect::<Vec<_>>()
                .join("/");
            format!("{}/{}", self.base_url, encoded)
        }
    }

    fn with_auth(&self, req: reqwest::blocking::RequestBuilder) -> reqwest::blocking::RequestBuilder {
        if let Some(ref auth) = self.auth_header {
            req.header(AUTHORIZATION, auth)
        } else {
            req
        }
    }

    fn ensure_remote_dirs(&self, rel_path: &str) -> Result<(), String> {
        let parts: Vec<&str> = rel_path.split('/').collect();
        if parts.len() <= 1 {
            return Ok(());
        }
        let mkcol = Method::from_bytes(b"MKCOL").map_err(|e| e.to_string())?;
        let mut prefix = String::new();
        for dir in &parts[..parts.len() - 1] {
            if !prefix.is_empty() {
                prefix.push('/');
            }
            prefix.push_str(dir);
            let url = self.url_for(&prefix);
            let resp = self
                .with_auth(self.client.request(mkcol.clone(), &url))
                .send()
                .map_err(|e| format!("WebDAV MKCOL failed for {prefix}: {e}"))?;
            let status = resp.status().as_u16();
            // 201 Created, 405 Method Not Allowed (already exists), 301/302
            if status != 201 && status != 200 && status != 405 && status != 301 && status != 302 {
                return Err(format!("WebDAV MKCOL {prefix} returned HTTP {status}"));
            }
        }
        Ok(())
    }

    fn propfind_dir(&self, rel_dir: &str, out: &mut BTreeMap<String, FileMeta>) -> Result<(), String> {
        let propfind = Method::from_bytes(b"PROPFIND").map_err(|e| e.to_string())?;
        let url = self.url_for(rel_dir);
        let body = r#"<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:"><d:prop><d:resourcetype/><d:getcontentlength/><d:getlastmodified/></d:prop></d:propfind>"#;
        let resp = self
            .with_auth(
                self.client
                    .request(propfind, &url)
                    .header("Depth", "1")
                    .header(CONTENT_TYPE, "application/xml; charset=utf-8")
                    .body(body),
            )
            .send()
            .map_err(|e| format!("WebDAV PROPFIND failed for '{rel_dir}': {e}"))?;
        let status = resp.status().as_u16();
        if status == 404 {
            return Ok(());
        }
        if status != 207 && status != 200 {
            return Err(format!("WebDAV PROPFIND '{rel_dir}' returned HTTP {status}"));
        }
        let xml = resp.text().map_err(|e| format!("WebDAV response read error: {e}"))?;
        let items = parse_webdav_multistatus(&xml, &self.base_path);
        let current_rel = rel_dir.trim_matches('/');
        for item in items {
            let rel = item.rel_path.trim_matches('/').to_string();
            if rel.is_empty() || rel == current_rel {
                continue;
            }
            if rel.split('/').any(should_ignore_component) {
                continue;
            }
            if item.is_collection {
                self.propfind_dir(&rel, out)?;
            } else {
                out.insert(
                    rel,
                    FileMeta {
                        mtime_ms: item.mtime_ms,
                        size: item.size,
                    },
                );
            }
        }
        Ok(())
    }

    pub fn test_connection(&self) -> Result<String, String> {
        let propfind = Method::from_bytes(b"PROPFIND").map_err(|e| e.to_string())?;
        let url = self.url_for("");
        let resp = self
            .with_auth(self.client.request(propfind, &url).header("Depth", "0"))
            .send()
            .map_err(|e| format!("WebDAV connection failed: {e}"))?;
        let status = resp.status().as_u16();
        if status == 207 || status == 200 || status == 204 {
            Ok(format!("Connected (HTTP {status})"))
        } else {
            Err(format!("WebDAV server returned HTTP {status}"))
        }
    }
}

impl SyncRemote for WebDavSyncRemote {
    fn list_files(&self) -> Result<BTreeMap<String, FileMeta>, String> {
        let mut out = BTreeMap::new();
        self.propfind_dir("", &mut out)?;
        Ok(out)
    }

    fn read_file(&self, rel_path: &str) -> Result<Vec<u8>, String> {
        validate_rel_path(rel_path)?;
        let url = self.url_for(rel_path);
        let resp = self
            .with_auth(self.client.get(&url))
            .send()
            .map_err(|e| format!("WebDAV GET {rel_path} failed: {e}"))?;
        if !resp.status().is_success() {
            return Err(format!("WebDAV GET {rel_path} returned HTTP {}", resp.status()));
        }
        resp.bytes()
            .map(|b| b.to_vec())
            .map_err(|e| format!("WebDAV GET {rel_path} body error: {e}"))
    }

    fn write_file(&self, rel_path: &str, bytes: &[u8]) -> Result<FileMeta, String> {
        validate_rel_path(rel_path)?;
        self.ensure_remote_dirs(rel_path)?;
        let url = self.url_for(rel_path);
        let resp = self
            .with_auth(self.client.put(&url).body(bytes.to_vec()))
            .send()
            .map_err(|e| format!("WebDAV PUT {rel_path} failed: {e}"))?;
        if !resp.status().is_success() {
            return Err(format!("WebDAV PUT {rel_path} returned HTTP {}", resp.status()));
        }
        // Query updated metadata if available via PROPFIND Depth: 0, fallback to now_ms + len
        let propfind = Method::from_bytes(b"PROPFIND").map_err(|e| e.to_string())?;
        if let Ok(r) = self
            .with_auth(self.client.request(propfind, &url).header("Depth", "0"))
            .send()
        {
            if let Ok(xml) = r.text() {
                let items = parse_webdav_multistatus(&xml, &self.base_path);
                if let Some(first) = items.into_iter().next() {
                    if first.mtime_ms > 0 {
                        return Ok(FileMeta {
                            mtime_ms: first.mtime_ms,
                            size: if first.size > 0 { first.size } else { bytes.len() as u64 },
                        });
                    }
                }
            }
        }
        Ok(FileMeta {
            mtime_ms: now_ms(),
            size: bytes.len() as u64,
        })
    }

    fn delete_file(&self, rel_path: &str) -> Result<(), String> {
        validate_rel_path(rel_path)?;
        let url = self.url_for(rel_path);
        let resp = self
            .with_auth(self.client.delete(&url))
            .send()
            .map_err(|e| format!("WebDAV DELETE {rel_path} failed: {e}"))?;
        let status = resp.status().as_u16();
        if status == 200 || status == 204 || status == 404 {
            Ok(())
        } else {
            Err(format!("WebDAV DELETE {rel_path} returned HTTP {status}"))
        }
    }
}

fn urlencoding_segment(seg: &str) -> String {
    let mut out = String::with_capacity(seg.len());
    for b in seg.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

fn urldecode_path(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(hex) = std::str::from_utf8(&bytes[i + 1..i + 3]) {
                if let Ok(val) = u8::from_str_radix(hex, 16) {
                    out.push(val);
                    i += 3;
                    continue;
                }
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).to_string()
}

struct WebDavItem {
    rel_path: String,
    is_collection: bool,
    size: u64,
    mtime_ms: u64,
}

fn local_xml_name(raw: &str) -> String {
    match raw.rsplit_once(':') {
        Some((_, local)) => local.to_ascii_lowercase(),
        None => raw.to_ascii_lowercase(),
    }
}

fn parse_http_date_to_ms(raw: &str) -> u64 {
    // Supports RFC 1123 ("Thu, 31 Dec 2026 18:05:42 GMT") or numeric epoch seconds/millis
    let trimmed = raw.trim();
    if let Ok(n) = trimmed.parse::<u64>() {
        return if n < 10_000_000_000 { n * 1000 } else { n };
    }
    let parts: Vec<&str> = trimmed.split_whitespace().collect();
    if parts.len() >= 5 {
        let day: i64 = parts[1].parse().unwrap_or(1);
        let month: i64 = match parts[2].to_ascii_lowercase().as_str() {
            "jan" => 1,
            "feb" => 2,
            "mar" => 3,
            "apr" => 4,
            "may" => 5,
            "jun" => 6,
            "jul" => 7,
            "aug" => 8,
            "sep" => 9,
            "oct" => 10,
            "nov" => 11,
            "dec" => 12,
            _ => 1,
        };
        let year: i64 = parts[3].parse().unwrap_or(1970);
        let hms: Vec<i64> = parts[4].split(':').filter_map(|p| p.parse().ok()).collect();
        let (h, m, s) = if hms.len() == 3 {
            (hms[0], hms[1], hms[2])
        } else {
            (0, 0, 0)
        };
        // Days from civil (Howard Hinnant)
        let y = if month <= 2 { year - 1 } else { year };
        let era = if y >= 0 { y } else { y - 399 } / 400;
        let yoe = (y - era * 400) as u64;
        let mp = (if month > 2 { month - 3 } else { month + 9 }) as u64;
        let doy = (153 * mp + 2) / 5 + (day as u64) - 1;
        let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
        let days = era * 146097 + (doe as i64) - 719468;
        let secs = days * 86400 + h * 3600 + m * 60 + s;
        if secs > 0 {
            return (secs as u64) * 1000;
        }
    }
    0
}

fn parse_webdav_multistatus(xml: &str, base_path: &str) -> Vec<WebDavItem> {
    let mut reader = XmlReader::from_str(xml);
    reader.config_mut().trim_text(true);
    let mut buf = Vec::new();
    let mut items = Vec::new();

    let mut in_response = false;
    let mut current_tag = String::new();
    let mut href = String::new();
    let mut is_collection = false;
    let mut size = 0u64;
    let mut mtime_ms = 0u64;

    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(e)) => {
                let name = local_xml_name(e.name().as_ref());
                if name == "response" {
                    in_response = true;
                    href.clear();
                    is_collection = false;
                    size = 0;
                    mtime_ms = 0;
                } else if in_response {
                    if name == "collection" {
                        is_collection = true;
                    }
                    current_tag = name;
                }
            }
            Ok(Event::Empty(e)) => {
                let name = local_xml_name(e.name().as_ref());
                if in_response && name == "collection" {
                    is_collection = true;
                }
            }
            Ok(Event::Text(e)) => {
                if in_response {
                    {
                        let text: &str = e.as_ref();
                        let t = text.trim();
                        match current_tag.as_str() {
                            "href" => href.push_str(t),
                            "getcontentlength" => {
                                if let Ok(v) = t.parse::<u64>() {
                                    size = v;
                                }
                            }
                            "getlastmodified" => {
                                mtime_ms = parse_http_date_to_ms(t);
                            }
                            _ => {}
                        }
                    }
                }
            }
            Ok(Event::End(e)) => {
                let name = local_xml_name(e.name().as_ref());
                if name == "response" && in_response {
                    in_response = false;
                    let raw_path = if let Ok(u) = url::Url::parse(&href) {
                        u.path().to_string()
                    } else {
                        href.clone()
                    };
                    let decoded = urldecode_path(&raw_path);
                    let norm_base = base_path.trim_end_matches('/');
                    let stripped = if !norm_base.is_empty() && decoded.starts_with(norm_base) {
                        &decoded[norm_base.len()..]
                    } else {
                        decoded.as_str()
                    };
                    let rel = stripped.trim_matches('/').to_string();
                    items.push(WebDavItem {
                        rel_path: rel,
                        is_collection,
                        size,
                        mtime_ms,
                    });
                } else if in_response && current_tag == name {
                    current_tag.clear();
                }
            }
            Ok(Event::Eof) => break,
            Err(_) => break,
            _ => {}
        }
        buf.clear();
    }
    items
}

// ---------- OAuth Loopback Redirect Helper ----------

#[derive(Clone, Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OAuthLoopbackCallback {
    pub code: String,
    pub state: Option<String>,
    pub redirect_uri: String,
}

pub fn wait_oauth_loopback(listener: TcpListener, timeout_secs: u64) -> Result<OAuthLoopbackCallback, String> {
    let addr = listener
        .local_addr()
        .map_err(|e| format!("Failed to read loopback addr: {e}"))?;
    let redirect_uri = format!("http://127.0.0.1:{}/callback", addr.port());
    listener
        .set_nonblocking(true)
        .map_err(|e| format!("Failed to configure loopback socket: {e}"))?;

    let deadline = SystemTime::now() + Duration::from_secs(timeout_secs.max(5));
    loop {
        match listener.accept() {
            Ok((mut stream, _)) => {
                let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
                let mut req_buf = [0u8; 4096];
                let n = stream.read(&mut req_buf).unwrap_or(0);
                let req = String::from_utf8_lossy(&req_buf[..n]);
                let first_line = req.lines().next().unwrap_or("");
                let path = first_line.split_whitespace().nth(1).unwrap_or("/");
                let parsed = url::Url::parse(&format!("http://127.0.0.1{path}")).ok();
                let mut code = None;
                let mut state = None;
                let mut err = None;
                if let Some(u) = parsed {
                    for (k, v) in u.query_pairs() {
                        match k.as_ref() {
                            "code" => code = Some(v.to_string()),
                            "state" => state = Some(v.to_string()),
                            "error" => err = Some(v.to_string()),
                            _ => {}
                        }
                    }
                }
                let html = if code.is_some() {
                    "<html><body><h2>Folio connected</h2><p>You may close this tab and return to Folio.</p></body></html>"
                } else {
                    "<html><body><h2>Authorization failed</h2><p>Please return to Folio and try again.</p></body></html>"
                };
                let resp = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                    html.len(),
                    html
                );
                let _ = stream.write_all(resp.as_bytes());
                let _ = stream.flush();

                if let Some(e) = err {
                    return Err(format!("OAuth error: {e}"));
                }
                if let Some(c) = code {
                    return Ok(OAuthLoopbackCallback {
                        code: c,
                        state,
                        redirect_uri,
                    });
                }
                return Err("OAuth callback did not contain an authorization code".to_string());
            }
            Err(ref e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                if SystemTime::now() >= deadline {
                    return Err("Timed out waiting for OAuth callback".to_string());
                }
                std::thread::sleep(Duration::from_millis(80));
            }
            Err(e) => return Err(format!("Loopback listener error: {e}")),
        }
    }
}

// ---------- Tauri Commands ----------

fn sync_manifest_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let data = crate::resolve_app_data_dir(app)?;
    Ok(data.join("sync"))
}

fn build_remote_for_profile(
    profile: &SyncProfile,
    password_override: Option<String>,
) -> Result<Box<dyn SyncRemote>, String> {
    match profile.provider {
        SyncProviderKind::Folder => {
            let remote = FolderSyncRemote::new(PathBuf::from(&profile.remote_target))?;
            Ok(Box::new(remote))
        }
        SyncProviderKind::Webdav => {
            let pw = resolve_webdav_password(&profile.id, password_override);
            let pw_opt = if pw.is_empty() { None } else { Some(pw.as_str()) };
            let remote = WebDavSyncRemote::new(
                &profile.remote_target,
                profile.username.as_deref(),
                pw_opt,
            )?;
            Ok(Box::new(remote))
        }
        SyncProviderKind::Onedrive | SyncProviderKind::Googledrive => {
            Err("Native cloud OAuth providers run via the TypeScript OAuth API client".to_string())
        }
    }
}

#[tauri::command]
pub fn folio_sync_run(
    app: tauri::AppHandle,
    profile: SyncProfile,
    password_override: Option<String>,
) -> Result<SyncRunResult, String> {
    let manifest_dir = sync_manifest_dir(&app)?;
    let remote = build_remote_for_profile(&profile, password_override)?;
    run_two_way_sync(
        &profile.id,
        Path::new(&profile.local_dir),
        remote.as_ref(),
        &manifest_dir,
    )
}

#[tauri::command]
pub fn folio_sync_resolve_conflict(
    app: tauri::AppHandle,
    profile: SyncProfile,
    conflict: SyncConflict,
    resolution: SyncConflictResolution,
    password_override: Option<String>,
) -> Result<(), String> {
    let manifest_dir = sync_manifest_dir(&app)?;
    let remote = build_remote_for_profile(&profile, password_override)?;
    resolve_sync_conflict(
        &profile.id,
        Path::new(&profile.local_dir),
        remote.as_ref(),
        &manifest_dir,
        &conflict,
        resolution,
    )
}

#[tauri::command]
pub fn folio_sync_save_secret(profile_id: String, password: String) -> Result<(), String> {
    let entry = keyring_entry(&profile_id)?;
    if password.is_empty() {
        let _ = entry.delete_credential();
        return Ok(());
    }
    entry
        .set_password(&password)
        .map_err(|e| format!("Could not store WebDAV password in keychain: {e}"))
}

#[tauri::command]
pub fn folio_sync_delete_secret(profile_id: String) -> Result<(), String> {
    let entry = keyring_entry(&profile_id)?;
    let _ = entry.delete_credential();
    Ok(())
}

#[tauri::command]
pub fn folio_sync_has_secret(profile_id: String) -> bool {
    keyring_entry(&profile_id)
        .ok()
        .and_then(|e| e.get_password().ok())
        .map(|p| !p.is_empty())
        .unwrap_or(false)
}

#[tauri::command]
pub fn folio_sync_test_webdav(
    url: String,
    username: Option<String>,
    password_override: Option<String>,
    profile_id: Option<String>,
) -> Result<String, String> {
    let pw = if let Some(pid) = profile_id {
        resolve_webdav_password(&pid, password_override)
    } else {
        password_override.unwrap_or_default()
    };
    let pw_opt = if pw.is_empty() { None } else { Some(pw.as_str()) };
    let remote = WebDavSyncRemote::new(&url, username.as_deref(), pw_opt)?;
    remote.test_connection()
}

#[tauri::command]
pub fn folio_sync_oauth_loopback(timeout_secs: Option<u64>) -> Result<OAuthLoopbackCallback, String> {
    let listener = TcpListener::bind("127.0.0.1:0")
        .map_err(|e| format!("Failed to bind OAuth loopback listener: {e}"))?;
    wait_oauth_loopback(listener, timeout_secs.unwrap_or(180))
}

// ---------- Unit Tests ----------

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{Arc, Mutex};
    use std::thread;

    fn make_temp_dir(label: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "folio-sync-test-{}-{}-{}",
            label,
            std::process::id(),
            now_ms()
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn folder_sync_two_way_upload_download_delete_and_mtime_noop() {
        let base = make_temp_dir("folder-basic");
        let local = base.join("local");
        let remote_dir = base.join("remote");
        let manifest_dir = base.join("manifest");
        fs::create_dir_all(&local).unwrap();
        fs::create_dir_all(&remote_dir).unwrap();

        fs::write(local.join("a.txt"), b"hello local").unwrap();
        fs::create_dir_all(remote_dir.join("sub")).unwrap();
        fs::write(remote_dir.join("sub/b.txt"), b"hello remote").unwrap();

        let remote = FolderSyncRemote::new(remote_dir.clone()).unwrap();

        // 1. Initial sync
        let r1 = run_two_way_sync("p1", &local, &remote, &manifest_dir).unwrap();
        assert_eq!(r1.uploaded, vec!["a.txt"]);
        assert_eq!(r1.downloaded, vec!["sub/b.txt"]);
        assert!(r1.conflicts.is_empty());
        assert_eq!(fs::read(remote_dir.join("a.txt")).unwrap(), b"hello local");
        assert_eq!(fs::read(local.join("sub/b.txt")).unwrap(), b"hello remote");

        // 2. Second sync with no changes -> unchanged
        let r2 = run_two_way_sync("p1", &local, &remote, &manifest_dir).unwrap();
        assert!(r2.uploaded.is_empty());
        assert!(r2.downloaded.is_empty());
        assert_eq!(r2.unchanged, 2);

        // 3. Rewrite same content (mtime changes, hash identical) -> still unchanged
        thread::sleep(Duration::from_millis(20));
        fs::write(local.join("a.txt"), b"hello local").unwrap();
        let r3 = run_two_way_sync("p1", &local, &remote, &manifest_dir).unwrap();
        assert!(r3.uploaded.is_empty());
        assert!(r3.downloaded.is_empty());
        assert_eq!(r3.unchanged, 2);

        // 4. Local delete propagates to remote; remote edit propagates to local
        fs::remove_file(local.join("a.txt")).unwrap();
        thread::sleep(Duration::from_millis(20));
        fs::write(remote_dir.join("sub/b.txt"), b"updated remote").unwrap();
        let r4 = run_two_way_sync("p1", &local, &remote, &manifest_dir).unwrap();
        assert_eq!(r4.deleted_remote, vec!["a.txt"]);
        assert_eq!(r4.downloaded, vec!["sub/b.txt"]);
        assert!(!remote_dir.join("a.txt").exists());
        assert_eq!(fs::read(local.join("sub/b.txt")).unwrap(), b"updated remote");

        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn folder_sync_conflict_detection_and_resolution() {
        let base = make_temp_dir("folder-conflict");
        let local = base.join("local");
        let remote_dir = base.join("remote");
        let manifest_dir = base.join("manifest");
        fs::create_dir_all(&local).unwrap();
        fs::create_dir_all(&remote_dir).unwrap();

        fs::write(local.join("report.docx"), b"v1").unwrap();
        let remote = FolderSyncRemote::new(remote_dir.clone()).unwrap();
        run_two_way_sync("p2", &local, &remote, &manifest_dir).unwrap();

        // Concurrent edits on both sides
        thread::sleep(Duration::from_millis(20));
        fs::write(local.join("report.docx"), b"v2-local").unwrap();
        fs::write(remote_dir.join("report.docx"), b"v2-remote").unwrap();

        let res = run_two_way_sync("p2", &local, &remote, &manifest_dir).unwrap();
        assert_eq!(res.conflicts.len(), 1);
        let conflict = &res.conflicts[0];
        assert_eq!(conflict.rel_path, "report.docx");
        assert!(conflict.conflict_copy_path.contains("(conflict "));
        assert!(conflict.conflict_copy_path.ends_with(").docx"));

        // Both files exist on both sides
        assert_eq!(fs::read(local.join("report.docx")).unwrap(), b"v2-local");
        assert_eq!(
            fs::read(local.join(&conflict.conflict_copy_path)).unwrap(),
            b"v2-remote"
        );
        assert_eq!(
            fs::read(remote_dir.join(&conflict.conflict_copy_path)).unwrap(),
            b"v2-remote"
        );

        // Resolve by keeping remote
        resolve_sync_conflict(
            "p2",
            &local,
            &remote,
            &manifest_dir,
            conflict,
            SyncConflictResolution::KeepRemote,
        )
        .unwrap();
        assert_eq!(fs::read(local.join("report.docx")).unwrap(), b"v2-remote");
        assert_eq!(fs::read(remote_dir.join("report.docx")).unwrap(), b"v2-remote");
        assert!(!local.join(&conflict.conflict_copy_path).exists());
        assert!(!remote_dir.join(&conflict.conflict_copy_path).exists());

        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn webdav_sync_against_mock_server() {
        // In-memory mock WebDAV server over TcpListener
        let store: Arc<Mutex<BTreeMap<String, (Vec<u8>, u64)>>> =
            Arc::new(Mutex::new(BTreeMap::new()));
        store
            .lock()
            .unwrap()
            .insert("remote.txt".to_string(), (b"from-webdav".to_vec(), 1700000000000));

        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let expected_auth = format!(
            "Basic {}",
            base64::engine::general_purpose::STANDARD.encode("alice:app-pass-123")
        );
        let store_srv = Arc::clone(&store);
        let stop = Arc::new(std::sync::atomic::AtomicBool::new(false));
        let stop_srv = Arc::clone(&stop);
        listener.set_nonblocking(true).unwrap();

        let handle = thread::spawn(move || {
            while !stop_srv.load(std::sync::atomic::Ordering::Relaxed) {
                let Ok((mut stream, _)) = listener.accept() else {
                    thread::sleep(Duration::from_millis(5));
                    continue;
                };
                let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
                let mut buf = vec![0u8; 65536];
                let n = stream.read(&mut buf).unwrap_or(0);
                if n == 0 {
                    continue;
                }
                let raw = &buf[..n];
                let header_end = raw
                    .windows(4)
                    .position(|w| w == b"\r\n\r\n")
                    .map(|p| p + 4)
                    .unwrap_or(n);
                let header_str = String::from_utf8_lossy(&raw[..header_end]);
                let mut lines = header_str.lines();
                let req_line = lines.next().unwrap_or("");
                let mut parts = req_line.split_whitespace();
                let method = parts.next().unwrap_or("GET");
                let raw_path = parts.next().unwrap_or("/");

                let mut auth_ok = false;
                let mut content_len = 0usize;
                for line in lines {
                    if let Some((k, v)) = line.split_once(':') {
                        if k.eq_ignore_ascii_case("authorization") && v.trim() == expected_auth {
                            auth_ok = true;
                        }
                        if k.eq_ignore_ascii_case("content-length") {
                            content_len = v.trim().parse().unwrap_or(0);
                        }
                    }
                }
                if !auth_ok {
                    let _ = stream.write_all(b"HTTP/1.1 401 Unauthorized\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
                    continue;
                }

                let mut body = raw[header_end..].to_vec();
                while body.len() < content_len {
                    let mut more = vec![0u8; content_len - body.len()];
                    let r = stream.read(&mut more).unwrap_or(0);
                    if r == 0 {
                        break;
                    }
                    body.extend_from_slice(&more[..r]);
                }

                let rel = urldecode_path(raw_path)
                    .trim_start_matches("/dav")
                    .trim_matches('/')
                    .to_string();

                let mut map = store_srv.lock().unwrap();
                match method {
                    "PROPFIND" => {
                        let mut xml = String::from(
                            r#"<?xml version="1.0" encoding="utf-8"?><d:multistatus xmlns:d="DAV:">"#,
                        );
                        if rel.is_empty() {
                            xml.push_str("<d:response><d:href>/dav/</d:href><d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop></d:propstat></d:response>");
                            for (k, (data, mt)) in map.iter() {
                                xml.push_str(&format!(
                                    "<d:response><d:href>/dav/{}</d:href><d:propstat><d:prop><d:resourcetype/><d:getcontentlength>{}</d:getcontentlength><d:getlastmodified>{}</d:getlastmodified></d:prop></d:propstat></d:response>",
                                    k,
                                    data.len(),
                                    mt
                                ));
                            }
                        } else if let Some((data, mt)) = map.get(&rel) {
                            xml.push_str(&format!(
                                "<d:response><d:href>/dav/{}</d:href><d:propstat><d:prop><d:resourcetype/><d:getcontentlength>{}</d:getcontentlength><d:getlastmodified>{}</d:getlastmodified></d:prop></d:propstat></d:response>",
                                rel,
                                data.len(),
                                mt
                            ));
                        }
                        xml.push_str("</d:multistatus>");
                        let resp = format!(
                            "HTTP/1.1 207 Multi-Status\r\nContent-Type: application/xml\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                            xml.len(),
                            xml
                        );
                        let _ = stream.write_all(resp.as_bytes());
                    }
                    "MKCOL" => {
                        let _ = stream.write_all(b"HTTP/1.1 201 Created\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
                    }
                    "GET" => {
                        if let Some((data, _)) = map.get(&rel) {
                            let hdr = format!(
                                "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                                data.len()
                            );
                            let _ = stream.write_all(hdr.as_bytes());
                            let _ = stream.write_all(data);
                        } else {
                            let _ = stream.write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
                        }
                    }
                    "PUT" => {
                        map.insert(rel, (body, now_ms()));
                        let _ = stream.write_all(b"HTTP/1.1 201 Created\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
                    }
                    "DELETE" => {
                        map.remove(&rel);
                        let _ = stream.write_all(b"HTTP/1.1 204 No Content\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
                    }
                    _ => {
                        let _ = stream.write_all(b"HTTP/1.1 405 Method Not Allowed\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
                    }
                }
            }
        });

        let base = make_temp_dir("webdav");
        let local = base.join("local");
        let manifest_dir = base.join("manifest");
        fs::create_dir_all(&local).unwrap();
        fs::write(local.join("local.txt"), b"from-local").unwrap();

        let remote = WebDavSyncRemote::new(
            &format!("http://127.0.0.1:{port}/dav"),
            Some("alice"),
            Some("app-pass-123"),
        )
        .unwrap();

        assert!(remote.test_connection().is_ok());

        let r1 = run_two_way_sync("wd1", &local, &remote, &manifest_dir).unwrap();
        assert_eq!(r1.uploaded, vec!["local.txt"]);
        assert_eq!(r1.downloaded, vec!["remote.txt"]);
        assert_eq!(fs::read(local.join("remote.txt")).unwrap(), b"from-webdav");
        assert_eq!(
            store.lock().unwrap().get("local.txt").unwrap().0,
            b"from-local"
        );

        stop.store(true, std::sync::atomic::Ordering::Relaxed);
        let _ = handle.join();
        let _ = fs::remove_dir_all(&base);
    }
}
