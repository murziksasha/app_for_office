//! Autosave / crash-recovery storage in the app data folder.
//!
//! Layout: `<data dir>/recovery/snapshots/<id>.json` and `<data dir>/recovery/sessions/<id>.json`.
//! Every write goes to a temporary file first and is then renamed over the target, so a crash
//! in the middle of a write leaves either the previous snapshot or the new one, never a torn file.

use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

const KINDS: [&str; 2] = ["snapshots", "sessions"];

fn safe_kind(kind: &str) -> Result<&str, String> {
    if KINDS.contains(&kind) {
        Ok(kind)
    } else {
        Err(format!("Unknown recovery store '{}'.", kind))
    }
}

/// Ids become file names, so only a short ASCII set is accepted. No separators, no dots.
fn safe_id(id: &str) -> Result<&str, String> {
    let ok = !id.is_empty()
        && id.len() <= 120
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_');
    if ok {
        Ok(id)
    } else {
        Err("Recovery id is not allowed.".to_string())
    }
}

fn kind_dir(root: &Path, kind: &str) -> Result<PathBuf, String> {
    Ok(root.join("recovery").join(safe_kind(kind)?))
}

fn write_atomic(target: &Path, contents: &str) -> Result<(), String> {
    if let Some(parent) = target.parent() {
        std::fs::create_dir_all(parent).map_err(|err| err.to_string())?;
    }
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let tmp = target.with_extension(format!("json.{}.{}.tmp", std::process::id(), stamp));
    std::fs::write(&tmp, contents).map_err(|err| err.to_string())?;
    if let Err(err) = replace(&tmp, target) {
        let _ = std::fs::remove_file(&tmp);
        return Err(err.to_string());
    }
    Ok(())
}

#[cfg(windows)]
fn replace(from: &Path, to: &Path) -> std::io::Result<()> {
    use std::os::windows::ffi::OsStrExt;
    let from_w: Vec<u16> = from.as_os_str().encode_wide().chain(std::iter::once(0)).collect();
    let to_w: Vec<u16> = to.as_os_str().encode_wide().chain(std::iter::once(0)).collect();
    const MOVEFILE_REPLACE_EXISTING: u32 = 1;
    const MOVEFILE_WRITE_THROUGH: u32 = 8;
    let ok = unsafe {
        MoveFileExW(
            from_w.as_ptr(),
            to_w.as_ptr(),
            MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH,
        )
    };
    if ok == 0 {
        Err(std::io::Error::last_os_error())
    } else {
        Ok(())
    }
}

#[cfg(windows)]
#[link(name = "kernel32")]
extern "system" {
    fn MoveFileExW(existing: *const u16, new: *const u16, flags: u32) -> i32;
}

#[cfg(not(windows))]
fn replace(from: &Path, to: &Path) -> std::io::Result<()> {
    std::fs::rename(from, to)
}

pub(crate) fn write_entry(root: &Path, kind: &str, id: &str, json: &str) -> Result<(), String> {
    let path = kind_dir(root, kind)?.join(format!("{}.json", safe_id(id)?));
    // Refuse to store something that is not JSON, so a bad caller cannot poison the list.
    serde_json::from_str::<serde_json::Value>(json).map_err(|err| err.to_string())?;
    write_atomic(&path, json)
}

pub(crate) fn read_entry(root: &Path, kind: &str, id: &str) -> Result<Option<String>, String> {
    let path = kind_dir(root, kind)?.join(format!("{}.json", safe_id(id)?));
    match std::fs::read_to_string(&path) {
        Ok(text) => Ok(Some(text)),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(err) => Err(err.to_string()),
    }
}

/// Returns the JSON text of every readable entry. Unreadable or half-written files are skipped.
pub(crate) fn list_entries(root: &Path, kind: &str) -> Result<Vec<String>, String> {
    let dir = kind_dir(root, kind)?;
    let entries = match std::fs::read_dir(&dir) {
        Ok(entries) => entries,
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(err) => return Err(err.to_string()),
    };
    let mut out = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        if path.extension().and_then(|e| e.to_str()) != Some("json") {
            continue;
        }
        if let Ok(text) = std::fs::read_to_string(&path) {
            if serde_json::from_str::<serde_json::Value>(&text).is_ok() {
                out.push(text);
            }
        }
    }
    Ok(out)
}

pub(crate) fn delete_entry(root: &Path, kind: &str, id: &str) -> Result<(), String> {
    let path = kind_dir(root, kind)?.join(format!("{}.json", safe_id(id)?));
    match std::fs::remove_file(&path) {
        Ok(()) => Ok(()),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(err) => Err(err.to_string()),
    }
}

fn root(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    super::resolve_app_data_dir(app)
}

#[tauri::command]
pub fn folio_recovery_write(
    app: tauri::AppHandle,
    kind: String,
    id: String,
    json: String,
) -> Result<(), String> {
    write_entry(&root(&app)?, &kind, &id, &json)
}

#[tauri::command]
pub fn folio_recovery_read(
    app: tauri::AppHandle,
    kind: String,
    id: String,
) -> Result<Option<String>, String> {
    read_entry(&root(&app)?, &kind, &id)
}

#[tauri::command]
pub fn folio_recovery_list(app: tauri::AppHandle, kind: String) -> Result<Vec<String>, String> {
    list_entries(&root(&app)?, &kind)
}

#[tauri::command]
pub fn folio_recovery_delete(app: tauri::AppHandle, kind: String, id: String) -> Result<(), String> {
    delete_entry(&root(&app)?, &kind, &id)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_root(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "folio-recovery-{}-{}-{}",
            name,
            std::process::id(),
            SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn writes_reads_lists_and_deletes() {
        let root = temp_root("basic");
        write_entry(&root, "snapshots", "tab_1", "{\"id\":\"tab_1\",\"n\":1}").unwrap();
        write_entry(&root, "snapshots", "tab_1", "{\"id\":\"tab_1\",\"n\":2}").unwrap();
        write_entry(&root, "sessions", "main", "{\"id\":\"main\",\"state\":\"running\"}").unwrap();
        assert_eq!(
            read_entry(&root, "snapshots", "tab_1").unwrap().as_deref(),
            Some("{\"id\":\"tab_1\",\"n\":2}")
        );
        assert_eq!(list_entries(&root, "snapshots").unwrap().len(), 1);
        assert_eq!(list_entries(&root, "sessions").unwrap().len(), 1);
        // No temporary files are left behind.
        let leftovers: Vec<_> = std::fs::read_dir(root.join("recovery").join("snapshots"))
            .unwrap()
            .flatten()
            .filter(|e| e.path().extension().and_then(|x| x.to_str()) != Some("json"))
            .collect();
        assert!(leftovers.is_empty());
        delete_entry(&root, "snapshots", "tab_1").unwrap();
        delete_entry(&root, "snapshots", "tab_1").unwrap();
        assert_eq!(read_entry(&root, "snapshots", "tab_1").unwrap(), None);
        assert!(list_entries(&root, "snapshots").unwrap().is_empty());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn rejects_path_tricks_and_bad_json() {
        let root = temp_root("safety");
        assert!(write_entry(&root, "snapshots", "../escape", "{}").is_err());
        assert!(write_entry(&root, "snapshots", "a/b", "{}").is_err());
        assert!(write_entry(&root, "snapshots", "a.b", "{}").is_err());
        assert!(write_entry(&root, "other", "ok", "{}").is_err());
        assert!(write_entry(&root, "snapshots", "ok", "not json").is_err());
        assert!(list_entries(&root, "missing-kind").is_err());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn list_skips_corrupt_and_temp_files() {
        let root = temp_root("corrupt");
        write_entry(&root, "snapshots", "good", "{\"id\":\"good\"}").unwrap();
        let dir = root.join("recovery").join("snapshots");
        std::fs::write(dir.join("bad.json"), "{truncated").unwrap();
        std::fs::write(dir.join("good.json.1.2.tmp"), "{\"id\":\"tmp\"}").unwrap();
        let list = list_entries(&root, "snapshots").unwrap();
        assert_eq!(list, vec!["{\"id\":\"good\"}".to_string()]);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn missing_store_lists_nothing() {
        let root = temp_root("missing");
        assert!(list_entries(&root, "sessions").unwrap().is_empty());
        let _ = std::fs::remove_dir_all(&root);
    }
}
