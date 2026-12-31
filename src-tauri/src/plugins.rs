//! Reading plugin folders and zip packages chosen by the user (desktop).
//!
//! The picker runs inside the command, so the webview never names an arbitrary
//! path. Only text files a plugin may contain are returned, with size limits.

use std::io::Read;
use std::path::Path;

use serde::Serialize;

const MAX_FILES: usize = 200;
const MAX_FILE_BYTES: u64 = 2 * 1024 * 1024;
const MAX_TOTAL_BYTES: u64 = 8 * 1024 * 1024;
const MAX_DEPTH: usize = 4;
const ALLOWED_EXT: [&str; 8] = ["json", "js", "mjs", "txt", "md", "css", "html", "svg"];

#[derive(Debug, Serialize, PartialEq)]
pub struct PluginFile {
    pub path: String,
    pub text: String,
}

fn allowed(path: &str) -> bool {
    let name = path.rsplit(['/', '\\']).next().unwrap_or(path).to_ascii_lowercase();
    ALLOWED_EXT.iter().any(|ext| name.ends_with(&format!(".{ext}")))
}

fn safe_relative(path: &str) -> Option<String> {
    let normalized = path.replace('\\', "/");
    if normalized.starts_with('/') || normalized.contains(':') {
        return None;
    }
    let parts: Vec<&str> = normalized.split('/').filter(|p| !p.is_empty() && *p != ".").collect();
    if parts.iter().any(|p| *p == "..") || parts.is_empty() {
        return None;
    }
    Some(parts.join("/"))
}

pub fn read_folder(root: &Path) -> Result<Vec<PluginFile>, String> {
    let mut files = Vec::new();
    let mut total = 0u64;
    let mut stack = vec![(root.to_path_buf(), 0usize, String::new())];
    while let Some((dir, depth, prefix)) = stack.pop() {
        for entry in std::fs::read_dir(&dir).map_err(|e| e.to_string())? {
            let entry = entry.map_err(|e| e.to_string())?;
            let path = entry.path();
            let meta = std::fs::symlink_metadata(&path).map_err(|e| e.to_string())?;
            if meta.file_type().is_symlink() {
                continue;
            }
            let name = entry.file_name().to_string_lossy().to_string();
            let rel = if prefix.is_empty() { name.clone() } else { format!("{prefix}/{name}") };
            if meta.is_dir() {
                if depth + 1 <= MAX_DEPTH && !name.starts_with('.') && name != "node_modules" {
                    stack.push((path, depth + 1, rel));
                }
                continue;
            }
            if !allowed(&rel) {
                continue;
            }
            if meta.len() > MAX_FILE_BYTES {
                return Err(format!("Plugin file {rel} is larger than 2 MB."));
            }
            total += meta.len();
            if total > MAX_TOTAL_BYTES || files.len() >= MAX_FILES {
                return Err("The plugin folder is too large.".into());
            }
            let text = std::fs::read_to_string(&path).map_err(|e| format!("{rel}: {e}"))?;
            files.push(PluginFile { path: rel, text });
        }
    }
    files.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(files)
}

pub fn read_zip(bytes: &[u8]) -> Result<Vec<PluginFile>, String> {
    let mut archive = zip::ZipArchive::new(std::io::Cursor::new(bytes)).map_err(|e| e.to_string())?;
    let mut files = Vec::new();
    let mut total = 0u64;
    for index in 0..archive.len() {
        let mut file = archive.by_index(index).map_err(|e| e.to_string())?;
        if file.is_dir() {
            continue;
        }
        let Some(rel) = safe_relative(file.name()) else { continue };
        if !allowed(&rel) {
            continue;
        }
        if file.size() > MAX_FILE_BYTES {
            return Err(format!("Plugin file {rel} is larger than 2 MB."));
        }
        let mut text = String::new();
        file.by_ref()
            .take(MAX_FILE_BYTES + 1)
            .read_to_string(&mut text)
            .map_err(|e| format!("{rel}: {e}"))?;
        total += text.len() as u64;
        if total > MAX_TOTAL_BYTES || files.len() >= MAX_FILES {
            return Err("The plugin package is too large.".into());
        }
        files.push(PluginFile { path: rel, text });
    }
    files.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(files)
}

#[tauri::command]
pub async fn folio_plugins_pick_folder() -> Result<Option<Vec<PluginFile>>, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let Some(folder) = rfd::FileDialog::new().set_title("Choose a plugin folder").pick_folder() else {
            return Ok(None);
        };
        read_folder(&folder).map(Some)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn folio_plugins_pick_zip() -> Result<Option<Vec<PluginFile>>, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let Some(file) = rfd::FileDialog::new()
            .set_title("Choose a plugin package")
            .add_filter("Folio plugin (*.zip)", &["zip"])
            .pick_file()
        else {
            return Ok(None);
        };
        let bytes = std::fs::read(&file).map_err(|e| e.to_string())?;
        read_zip(&bytes).map(Some)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    #[test]
    fn rejects_paths_that_escape_the_package() {
        assert_eq!(safe_relative("../evil.js"), None);
        assert_eq!(safe_relative("/abs.js"), None);
        assert_eq!(safe_relative("C:\\x.js"), None);
        assert_eq!(safe_relative("a/./b/plugin.js"), Some("a/b/plugin.js".into()));
    }

    #[test]
    fn reads_only_plugin_text_files_from_a_folder() {
        let root = std::env::temp_dir().join(format!("folio-plugin-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(root.join("sub")).unwrap();
        std::fs::write(root.join("folio-plugin.json"), b"{}").unwrap();
        std::fs::write(root.join("sub").join("plugin.js"), b"// hi").unwrap();
        std::fs::write(root.join("binary.exe"), b"MZ").unwrap();
        let files = read_folder(&root).unwrap();
        let paths: Vec<&str> = files.iter().map(|f| f.path.as_str()).collect();
        assert_eq!(paths, vec!["folio-plugin.json", "sub/plugin.js"]);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn reads_a_zip_package() {
        let mut cursor = std::io::Cursor::new(Vec::new());
        {
            let mut writer = zip::ZipWriter::new(&mut cursor);
            let options: zip::write::SimpleFileOptions = Default::default();
            writer.start_file("word-counter/folio-plugin.json", options).unwrap();
            writer.write_all(b"{\"id\":\"word-counter\"}").unwrap();
            writer.start_file("word-counter/plugin.js", options).unwrap();
            writer.write_all(b"// plugin").unwrap();
            writer.start_file("../escape.js", options).unwrap();
            writer.write_all(b"// bad").unwrap();
            writer.finish().unwrap();
        }
        let files = read_zip(cursor.get_ref()).unwrap();
        let paths: Vec<&str> = files.iter().map(|f| f.path.as_str()).collect();
        assert_eq!(paths, vec!["word-counter/folio-plugin.json", "word-counter/plugin.js"]);
    }
}
