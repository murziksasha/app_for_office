//! Small JSON documents kept in the Folio app data folder (portable-aware):
//! the unified recent-files list and user templates.

use std::path::{Path, PathBuf};

const ALLOWED: [&str; 2] = ["recent_files.json", "user_templates.json"];
const MAX_BYTES: usize = 64 * 1024 * 1024;

fn check_name(name: &str) -> Result<(), String> {
    if ALLOWED.contains(&name) {
        Ok(())
    } else {
        Err(format!("Unknown app data file: {name}"))
    }
}

fn store_dir(root: &Path) -> PathBuf {
    root.join("folio-state")
}

pub fn read_state(root: &Path, name: &str) -> Result<Option<String>, String> {
    check_name(name)?;
    let path = store_dir(root).join(name);
    if !path.exists() {
        return Ok(None);
    }
    std::fs::read_to_string(path).map(Some).map_err(|err| err.to_string())
}

pub fn write_state(root: &Path, name: &str, json: &str) -> Result<(), String> {
    check_name(name)?;
    if json.len() > MAX_BYTES {
        return Err("App data file is too large.".into());
    }
    serde_json::from_str::<serde_json::Value>(json).map_err(|err| format!("Invalid JSON: {err}"))?;
    let dir = store_dir(root);
    std::fs::create_dir_all(&dir).map_err(|err| err.to_string())?;
    let target = dir.join(name);
    let temp = dir.join(format!("{name}.tmp"));
    std::fs::write(&temp, json).map_err(|err| err.to_string())?;
    std::fs::rename(&temp, &target).map_err(|err| err.to_string())
}

#[tauri::command]
pub fn folio_app_state_read(app: tauri::AppHandle, name: String) -> Result<Option<String>, String> {
    let root = crate::resolve_app_data_dir(&app)?;
    read_state(&root, &name)
}

#[tauri::command]
pub fn folio_app_state_write(app: tauri::AppHandle, name: String, json: String) -> Result<(), String> {
    let root = crate::resolve_app_data_dir(&app)?;
    write_state(&root, &name, &json)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_trips_allowed_files_and_rejects_others() {
        let root = std::env::temp_dir().join(format!("folio-app-store-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        assert_eq!(read_state(&root, "recent_files.json").unwrap(), None);
        write_state(&root, "recent_files.json", "[{\"id\":\"a\"}]").unwrap();
        assert_eq!(
            read_state(&root, "recent_files.json").unwrap().as_deref(),
            Some("[{\"id\":\"a\"}]")
        );
        write_state(&root, "recent_files.json", "[]").unwrap();
        assert_eq!(read_state(&root, "recent_files.json").unwrap().as_deref(), Some("[]"));
        assert!(write_state(&root, "../escape.json", "[]").is_err());
        assert!(read_state(&root, "trusted_paths.json").is_err());
        assert!(write_state(&root, "user_templates.json", "not json").is_err());
        let _ = std::fs::remove_dir_all(&root);
    }
}
