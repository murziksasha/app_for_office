use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;
use std::sync::Mutex;

mod archive;
mod drive;
mod network;
mod win_shell;
use tauri::{Emitter, Manager};
use tauri_plugin_single_instance::init as single_instance_init;

#[cfg(windows)]
mod win_drop;

const PORTABLE_MARKER: &str = "portable.txt";
const PORTABLE_IDENTIFIER: &str = "app.folio.portable";

#[derive(Debug)]
struct FolioSetupError(String);

impl std::fmt::Display for FolioSetupError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str(&self.0)
    }
}

impl std::error::Error for FolioSetupError {}

fn exe_directory() -> Option<PathBuf> {
    std::env::current_exe()
        .ok()
        .and_then(|path| path.parent().map(|dir| dir.to_path_buf()))
}

fn portable_marker_present(dir: &Path) -> bool {
    dir.join(PORTABLE_MARKER).is_file()
}

/// Installed Folio uses the per-user app data folder. A folder with `portable.txt` beside the
/// executable uses `data` in that same folder, so the copy can move to another machine.
fn resolve_data_dir(exe_directory: Option<&Path>, installed: PathBuf) -> PathBuf {
    if let Some(dir) = exe_directory {
        if portable_marker_present(dir) {
            return dir.join("data");
        }
    }
    installed
}

fn folio_data_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let installed = app.path().app_data_dir().map_err(|err| err.to_string())?;
    Ok(resolve_data_dir(exe_directory().as_deref(), installed))
}

#[derive(Default)]
pub struct AppState {
    allowed_paths: Mutex<HashSet<PathBuf>>,
    trusted_paths: Mutex<HashSet<PathBuf>>,
    launch_paths: Mutex<Vec<String>>,
    pub drive_roots: Mutex<HashSet<PathBuf>>,
    pub drive_busy: AtomicBool,
    pub drive_cancel: AtomicBool,
    pub remote: network::RemoteState,
    pub last_dropped_paths: Mutex<HashSet<PathBuf>>,
    #[cfg(not(windows))]
    pub clipboard_fallback: Mutex<(Vec<PathBuf>, bool)>,
}

#[derive(serde::Serialize)]
pub struct PathStatus {
    pub exists: bool,
    pub parent_exists: bool,
    pub modified_ms: Option<u64>,
    pub len: Option<u64>,
}

impl AppState {
    pub(crate) fn trust_path<P: AsRef<Path>>(&self, app: &tauri::AppHandle, path: P) {
        let path = path.as_ref().to_path_buf();
        self.allow_path(&path);
        let mut trusted = self.trusted_paths.lock().unwrap();
        trusted.insert(path);
        if let Ok(root) = folio_data_dir(app) {
            let _ = std::fs::create_dir_all(&root);
            let paths: Vec<String> = trusted.iter().map(|p| p.to_string_lossy().to_string()).collect();
            if let Ok(bytes) = serde_json::to_vec(&paths) {
                let _ = std::fs::write(root.join("trusted_paths.json"), bytes);
            }
        }
    }

    fn is_trusted<P: AsRef<Path>>(&self, path: P) -> bool {
        let path = path.as_ref();
        let trusted = self.trusted_paths.lock().unwrap();
        trusted.contains(path) || path.canonicalize().map(|p| trusted.contains(&p)).unwrap_or(false)
    }

    pub fn allow_path<P: AsRef<Path>>(&self, path: P) {
        let p = path.as_ref();
        let mut set = self.allowed_paths.lock().unwrap();
        set.insert(p.to_path_buf());
        if let Ok(canon) = p.canonicalize() {
            set.insert(canon);
        }
    }

    pub fn is_allowed<P: AsRef<Path>>(&self, path: P) -> bool {
        let p = path.as_ref();
        let set = self.allowed_paths.lock().unwrap();
        if set.contains(p) {
            return true;
        }
        if let Ok(canon) = p.canonicalize() {
            if set.contains(&canon) {
                return true;
            }
        }
        false
    }
}

#[cfg(test)]
mod path_grant_tests {
    use super::*;

    #[test]
    fn session_access_does_not_create_a_trusted_grant() {
        let state = AppState::default();
        let path = PathBuf::from("untrusted.docx");
        state.allow_path(&path);
        assert!(state.is_allowed(&path));
        assert!(!state.is_trusted(&path));
        state.trusted_paths.lock().unwrap().insert(path.clone());
        assert!(state.is_trusted(&path));
    }
}

#[derive(serde::Serialize, serde::Deserialize, Clone, Debug)]
pub struct FilePayload {
    pub path: String,
    pub name: String,
    pub bytes: Vec<u8>,
}

#[tauri::command]
fn folio_pick_open(app: tauri::AppHandle, state: tauri::State<AppState>) -> Result<Vec<FilePayload>, String> {
    let files = rfd::FileDialog::new()
        .add_filter(
            "Supported Office Files",
            &[
                "docx", "odt", "rtf", "txt", "md", "html", "htm", "xlsx", "csv", "tsv", "pptx",
                "pdf", "png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "tmdx", "pmdx", "prdx",
                "tmd", "pmd", "prd", "zip", "7z", "rar", "tar", "gz", "bz2", "xz", "zst", "tgz",
                "tbz2", "txz",
            ],
        )
        .add_filter(
            "Archives",
            &["zip", "7z", "rar", "tar", "gz", "bz2", "xz", "zst", "tgz", "tbz2", "txz"],
        )
        .add_filter("Document (*.tmdx)", &["tmdx"])
        .add_filter("Spreadsheet (*.pmdx)", &["pmdx"])
        .add_filter("Presentation (*.prdx)", &["prdx"])
        .add_filter("Documents (*.docx)", &["docx"])
        .add_filter("OpenDocument Text (*.odt)", &["odt"])
        .add_filter("Rich Text Format (*.rtf)", &["rtf"])
        .add_filter(
            "Text & Markdown (*.txt, *.md, *.html)",
            &["txt", "md", "html", "htm"],
        )
        .add_filter("Spreadsheets (*.xlsx)", &["xlsx"])
        .add_filter("Delimited Text (*.csv, *.tsv)", &["csv", "tsv"])
        .add_filter("Presentations (*.pptx)", &["pptx"])
        .add_filter("PDF Documents (*.pdf)", &["pdf"])
        .add_filter(
            "Pictures (*.png, *.jpg, *.gif, *.webp, *.svg, *.bmp)",
            &["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp"],
        )
        .pick_files();

    let mut opened = Vec::new();
    if let Some(paths) = files {
        for path in paths {
            let path_str = path.to_string_lossy().to_string();
            let name = path
                .file_name()
                .unwrap_or_default()
                .to_string_lossy()
                .to_string();
            let bytes = if archive::is_archive_name(&name) {
                Vec::new()
            } else {
                std::fs::read(&path).map_err(|e| format!("Failed to read file: {}", e))?
            };
            state.trust_path(&app, &path);
            opened.push(FilePayload {
                path: path_str,
                name,
                bytes,
            });
        }
    }
    Ok(opened)
}

#[tauri::command]
fn folio_path_status(path: String, state: tauri::State<AppState>) -> Result<PathStatus, String> {
    let p = PathBuf::from(&path);
    if !state.is_allowed(&p) {
        return Err(format!(
            "Access denied: path '{}' is not in the allowed session list.",
            path
        ));
    }
    let parent_exists = p.parent().map(|parent| parent.exists()).unwrap_or(false);
    let exists = p.is_file();
    let (modified_ms, len) = if exists {
        match std::fs::metadata(&p) {
            Ok(meta) => {
                let modified = meta.modified().ok().and_then(|time| {
                    time.duration_since(std::time::UNIX_EPOCH)
                        .ok()
                        .map(|duration| duration.as_millis() as u64)
                });
                (modified, Some(meta.len()))
            }
            Err(_) => (None, None),
        }
    } else {
        (None, None)
    };
    Ok(PathStatus {
        exists,
        parent_exists,
        modified_ms,
        len,
    })
}

#[tauri::command]
fn folio_take_launch_paths(state: tauri::State<AppState>) -> Vec<String> {
    let mut paths = state.launch_paths.lock().unwrap();
    std::mem::take(&mut *paths)
}

#[tauri::command]
fn folio_choose(
    window: tauri::WebviewWindow,
    title: String,
    message: String,
    buttons: Vec<String>,
) -> Result<Option<String>, String> {
    if buttons.is_empty() || buttons.len() > 3 {
        return Err("Folio dialogs support 1 to 3 buttons.".to_string());
    }
    let button_set = match buttons.as_slice() {
        [only] => rfd::MessageButtons::OkCustom(only.clone()),
        [yes, no] => rfd::MessageButtons::OkCancelCustom(yes.clone(), no.clone()),
        [yes, no, cancel] => {
            rfd::MessageButtons::YesNoCancelCustom(yes.clone(), no.clone(), cancel.clone())
        }
        _ => unreachable!(),
    };
    let result = rfd::MessageDialog::new()
        .set_title(&title)
        .set_description(&message)
        .set_buttons(button_set)
        .set_parent(&window)
        .show();
    Ok(match result {
        rfd::MessageDialogResult::Custom(text) => Some(text),
        rfd::MessageDialogResult::Ok | rfd::MessageDialogResult::Yes => buttons.first().cloned(),
        rfd::MessageDialogResult::No => buttons.get(1).cloned(),
        rfd::MessageDialogResult::Cancel => None,
    })
}

#[derive(serde::Deserialize)]
pub struct SaveFilter {
    pub name: String,
    pub extensions: Vec<String>,
}

#[tauri::command]
fn folio_pick_save(
    app: tauri::AppHandle,
    default_name: Option<String>,
    format: Option<String>,
    filters: Option<Vec<SaveFilter>>,
    state: tauri::State<AppState>,
) -> Result<Option<String>, String> {
    let mut dialog = rfd::FileDialog::new();
    if let Some(ref name) = default_name {
        dialog = dialog.set_file_name(name);
    }
    if let Some(ref filter_list) = filters {
        for f in filter_list {
            let ext_slices: Vec<&str> = f.extensions.iter().map(|s| s.trim_start_matches('.')).collect();
            dialog = dialog.add_filter(&f.name, &ext_slices);
        }
    } else if let Some(ref fmt) = format {
        dialog = dialog.add_filter(fmt, &[fmt.as_str()]);
    }
    let file = dialog.save_file();
    if let Some(path) = file {
        let path_str = path.to_string_lossy().to_string();
        state.trust_path(&app, &path);
        Ok(Some(path_str))
    } else {
        Ok(None)
    }
}

#[tauri::command]
fn folio_read(path: String, state: tauri::State<AppState>) -> Result<FilePayload, String> {
    let p = PathBuf::from(&path);
    if !state.is_allowed(&p) {
        return Err(format!(
            "Access denied: path '{}' is not in the allowed session list.",
            path
        ));
    }
    let name = p
        .file_name()
        .unwrap_or_default()
        .to_string_lossy()
        .to_string();
    let bytes = std::fs::read(&p).map_err(|e| format!("Failed to read file '{}': {}", path, e))?;
    Ok(FilePayload { path, name, bytes })
}

#[tauri::command]
fn folio_write(path: String, bytes: Vec<u8>, state: tauri::State<AppState>) -> Result<(), String> {
    let p = PathBuf::from(&path);
    if !state.is_allowed(&p) {
        return Err(format!(
            "Access denied: path '{}' is not in the allowed session list.",
            path
        ));
    }
    write_replacing(&p, &bytes).map_err(|e| format!("Failed to write file '{}': {}", path, e))?;
    Ok(())
}

/// Write the bytes aside, then replace the target. A failed write leaves the previous file.
fn write_replacing(target: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let name = target.file_name().ok_or_else(|| {
        std::io::Error::new(std::io::ErrorKind::InvalidInput, "path has no file name")
    })?;
    let mut tmp_name = name.to_os_string();
    tmp_name.push(".folio-tmp");
    let tmp = target.with_file_name(tmp_name);
    std::fs::write(&tmp, bytes)?;
    match replace_file(&tmp, target) {
        Ok(()) => Ok(()),
        Err(err) => {
            let _ = std::fs::remove_file(&tmp);
            Err(err)
        }
    }
}

#[cfg(windows)]
fn replace_file(from: &Path, to: &Path) -> std::io::Result<()> {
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
fn replace_file(from: &Path, to: &Path) -> std::io::Result<()> {
    std::fs::rename(from, to)
}

#[cfg(windows)]
fn read_user_region() -> String {
    #[link(name = "kernel32")]
    extern "system" {
        fn GetUserDefaultGeoName(geo_name: *mut u16, geo_name_count: i32) -> i32;
    }
    let mut buf = [0u16; 16];
    let written = unsafe { GetUserDefaultGeoName(buf.as_mut_ptr(), buf.len() as i32) };
    if written <= 1 {
        return String::new();
    }
    String::from_utf16_lossy(&buf[..(written as usize) - 1])
}

#[cfg(not(windows))]
fn read_user_region() -> String {
    String::new()
}

#[tauri::command]
fn folio_user_region() -> String {
    read_user_region()
}

#[tauri::command]
fn folio_allow_path(path: String, state: tauri::State<AppState>) -> Result<(), String> {
    if !state.is_trusted(&path) {
        return Err("Access denied: path was not granted by a native file action.".to_string());
    }
    state.allow_path(PathBuf::from(path));
    Ok(())
}

#[derive(serde::Serialize, serde::Deserialize)]
struct FontFilePayload {
    #[serde(rename = "fileName")]
    file_name: String,
    bytes: Vec<u8>,
}

fn font_root(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = folio_data_dir(app)?.join("fonts");
    std::fs::create_dir_all(dir.join("files")).map_err(|err| err.to_string())?;
    Ok(dir)
}

fn safe_font_name(name: &str) -> Result<(), String> {
    let ok = name.len() == 68
        && (name.ends_with(".ttf") || name.ends_with(".otf"))
        && name.as_bytes()[..64].iter().all(|byte| byte.is_ascii_hexdigit())
        && !name.contains(['/', '\\']);
    if ok {
        Ok(())
    } else {
        Err("Font file name is not allowed.".to_string())
    }
}

#[tauri::command]
fn folio_pick_fonts(state: tauri::State<AppState>) -> Result<Vec<FilePayload>, String> {
    let files = rfd::FileDialog::new()
        .add_filter("Fonts", &["ttf", "otf"])
        .pick_files();
    let mut opened = Vec::new();
    if let Some(paths) = files {
        for path in paths {
            let path_str = path.to_string_lossy().to_string();
            let name = path
                .file_name()
                .unwrap_or_default()
                .to_string_lossy()
                .to_string();
            let bytes = std::fs::read(&path).map_err(|err| format!("Failed to read file: {}", err))?;
            state.allow_path(&path);
            opened.push(FilePayload {
                path: path_str,
                name,
                bytes,
            });
        }
    }
    Ok(opened)
}

#[tauri::command]
fn folio_font_list(app: tauri::AppHandle) -> Result<String, String> {
    let index = font_root(&app)?.join("index.json");
    if !index.exists() {
        return Ok("{\"families\":[]}".to_string());
    }
    std::fs::read_to_string(index).map_err(|err| err.to_string())
}

#[tauri::command]
fn folio_font_put(
    app: tauri::AppHandle,
    index_json: String,
    files: Vec<FontFilePayload>,
) -> Result<(), String> {
    let root = font_root(&app)?;
    let parsed: serde_json::Value =
        serde_json::from_str(&index_json).map_err(|err| err.to_string())?;
    let families = parsed
        .get("families")
        .and_then(|value| value.as_array())
        .ok_or_else(|| "Font index is missing families.".to_string())?;
    for file in &files {
        safe_font_name(&file.file_name)?;
        std::fs::write(root.join("files").join(&file.file_name), &file.bytes)
            .map_err(|err| err.to_string())?;
    }
    std::fs::write(root.join("index.json"), index_json).map_err(|err| err.to_string())?;
    let mut keep = HashSet::new();
    for family in families {
        if let Some(faces) = family.get("faces").and_then(|value| value.as_array()) {
            for face in faces {
                if let Some(name) = face.get("file").and_then(|value| value.as_str()) {
                    keep.insert(name.to_string());
                }
            }
        }
    }
    if let Ok(entries) = std::fs::read_dir(root.join("files")) {
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            if !keep.contains(&name) {
                let _ = std::fs::remove_file(entry.path());
            }
        }
    }
    Ok(())
}

#[tauri::command]
fn folio_font_read(app: tauri::AppHandle, file_name: String) -> Result<Vec<u8>, String> {
    safe_font_name(&file_name)?;
    std::fs::read(font_root(&app)?.join("files").join(file_name)).map_err(|err| err.to_string())
}

#[tauri::command]
fn folio_font_remove(app: tauri::AppHandle, family: String) -> Result<(), String> {
    let root = font_root(&app)?;
    let index_path = root.join("index.json");
    let current = if index_path.exists() {
        std::fs::read_to_string(&index_path).map_err(|err| err.to_string())?
    } else {
        "{\"families\":[]}".to_string()
    };
    let mut parsed: serde_json::Value =
        serde_json::from_str(&current).map_err(|err| err.to_string())?;
    let families = parsed
        .get_mut("families")
        .and_then(|value| value.as_array_mut())
        .ok_or_else(|| "Font index is missing families.".to_string())?;
    families.retain(|item| {
        item.get("family").and_then(|value| value.as_str()).unwrap_or("") != family
    });
    folio_font_put(
        app,
        serde_json::to_string(&parsed).map_err(|err| err.to_string())?,
        Vec::new(),
    )
}


#[tauri::command]
fn folio_drive_settings_read(app: tauri::AppHandle) -> Result<Option<String>, String> {
    let path = folio_data_dir(&app)?.join("drive_settings.json");
    if !path.is_file() {
        return Ok(None);
    }
    let content = std::fs::read_to_string(&path).map_err(|e| e.to_string())?;
    Ok(Some(content))
}

#[tauri::command]
fn folio_drive_settings_write(app: tauri::AppHandle, json: String) -> Result<(), String> {
    let parsed: serde_json::Value =
        serde_json::from_str(&json).map_err(|e| format!("Invalid settings JSON: {e}"))?;
    if !parsed.is_object() {
        return Err("Settings JSON must be an object.".into());
    }
    let root = folio_data_dir(&app)?;
    std::fs::create_dir_all(&root).map_err(|e| e.to_string())?;
    let target = root.join("drive_settings.json");
    let tmp = root.join("drive_settings.json.tmp");
    std::fs::write(&tmp, json.as_bytes()).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, &target).map_err(|e| {
        let _ = std::fs::remove_file(&tmp);
        e.to_string()
    })?;
    Ok(())
}

pub fn run() {
    let app_state = AppState::default();

    let args: Vec<String> = std::env::args().collect();
    let mut launch_paths = Vec::new();
    for arg in args.iter().skip(1) {
        let p = PathBuf::from(arg);
        if p.exists() && p.is_file() {
            app_state.allow_path(&p);
            launch_paths.push(arg.clone());
        }
    }
    *app_state.launch_paths.lock().unwrap() = launch_paths;

    let mut context = tauri::generate_context!();
    let portable = exe_directory()
        .as_deref()
        .map(portable_marker_present)
        .unwrap_or(false);
    if portable {
        context.config_mut().identifier = PORTABLE_IDENTIFIER.to_string();
        for window in &mut context.config_mut().app.windows {
            window.create = false;
        }
    }

    tauri::Builder::default()
        .manage(app_state)
        .setup(|app| {
            if app.config().identifier == PORTABLE_IDENTIFIER {
                let config = app
                    .config()
                    .app
                    .windows
                    .first()
                    .cloned()
                    .ok_or_else(|| FolioSetupError("Folio has no window configuration.".to_string()))?;
                let webview_data = folio_data_dir(app.handle())
                    .map_err(FolioSetupError)?
                    .join("webview");
                std::fs::create_dir_all(&webview_data)?;
                tauri::WebviewWindowBuilder::from_config(app.handle(), &config)?
                    .data_directory(webview_data)
                    .build()?;
            }
            if let Ok(root) = folio_data_dir(app.handle()) {
                if let Ok(bytes) = std::fs::read(root.join("trusted_paths.json")) {
                    if let Ok(paths) = serde_json::from_slice::<Vec<String>>(&bytes) {
                        let state = app.state::<AppState>();
                        let mut trusted = state.trusted_paths.lock().unwrap();
                        trusted.extend(paths.into_iter().map(PathBuf::from));
                    }
                }
            }
            let state = app.state::<AppState>();
            let launches = state.launch_paths.lock().unwrap().clone();
            for path in launches {
                state.trust_path(app.handle(), path);
            }
            #[cfg(windows)]
            win_drop::install(app.handle());
            Ok(())
        })
        .plugin(single_instance_init(|app, argv, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.show();
                let _ = window.set_focus();
                let mut paths = Vec::new();
                for arg in argv.iter().skip(1) {
                    let p = PathBuf::from(arg);
                    if p.exists() && p.is_file() {
                        let state = app.state::<AppState>();
                        state.trust_path(app, &p);
                        paths.push(arg.clone());
                    }
                }
                if !paths.is_empty() {
                    let _ = window.emit("folio://open-files", serde_json::json!({ "paths": paths }));
                }
            }
        }))
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::DragDrop(tauri::DragDropEvent::Drop { paths, .. }) = event {
                let state = window.state::<AppState>();
                for p in paths {
                    state.trust_path(window.app_handle(), p);
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            folio_pick_open,
            folio_pick_save,
            folio_read,
            folio_write,
            folio_allow_path,
            folio_pick_fonts,
            folio_font_list,
            folio_font_put,
            folio_font_read,
            folio_font_remove,
            folio_path_status,
            folio_take_launch_paths,
            folio_choose,
            folio_user_region,
            win_shell::folio_drive_clipboard_copy,
            win_shell::folio_drive_clipboard_read,
            win_shell::folio_drive_clipboard_paste,
            win_shell::folio_drive_open_external,
            win_shell::folio_drive_open_with,
            win_shell::folio_drive_create_shortcut,
            win_shell::folio_drive_shell_context_menu,
            win_shell::folio_drive_recycle_list,
            win_shell::folio_drive_recycle_restore,
            win_shell::folio_drive_recycle_empty,
            win_shell::folio_drive_recycle_open,
            win_shell::folio_drive_set_drop_active,
            win_shell::folio_drive_copy_dropped,
            win_shell::folio_drive_start_drag_out,
            folio_drive_settings_read,
            folio_drive_settings_write,
            drive::folio_drive_volumes,
            drive::folio_drive_pick_folder,
            drive::folio_drive_prepare,
            drive::folio_drive_grant,
            drive::folio_drive_allow_file,
            drive::folio_drive_list,
            drive::folio_drive_mkdir,
            drive::folio_drive_create_file,
            drive::folio_drive_rename,
            drive::folio_drive_copy,
            drive::folio_drive_move,
            drive::folio_drive_cancel,
            drive::folio_drive_delete,
            drive::folio_drive_search,
            drive::folio_drive_size,
            drive::folio_drive_read,
            drive::folio_drive_zip_list,
            drive::folio_drive_zip_read,
            drive::folio_drive_zip_extract,
            drive::folio_drive_zip_add,
            drive::folio_drive_zip_remove,
            drive::folio_drive_archive_list,
            drive::folio_drive_archive_read,
            drive::folio_drive_archive_extract,
            drive::folio_drive_archive_pack,
            drive::folio_drive_archive_pack_ex,
            drive::folio_drive_archive_test,
            drive::folio_drive_archive_info,
            drive::folio_drive_checksum,
            drive::folio_drive_batch_rename,
            drive::folio_drive_content_search,
            drive::folio_drive_run_command,
            drive::folio_drive_write_file,
            drive::folio_drive_branch_list,
            drive::folio_drive_set_attributes,
            drive::folio_drive_split_file,
            drive::folio_drive_combine_files,
            network::folio_drive_remote_save_secret,
            network::folio_drive_remote_delete_secret,
            network::folio_drive_remote_connect,
            network::folio_drive_remote_disconnect,
            network::folio_drive_remote_list,
            network::folio_drive_remote_mkdir,
            network::folio_drive_remote_delete,
            network::folio_drive_remote_rename,
            network::folio_drive_remote_download,
            network::folio_drive_remote_upload,
            network::folio_drive_net_list_shares,
            network::folio_drive_net_map_drive,
            network::folio_drive_net_unmap_drive
        ])
        .run(context)
        .expect("error while running folio tauri application");
}

#[cfg(test)]
mod portable_tests {
    use super::*;

    #[test]
    fn installed_copy_keeps_the_user_data_folder() {
        let installed = PathBuf::from("C:/Users/installed/AppData/folio");
        let exe = PathBuf::from("C:/Program Files/Folio");
        assert_eq!(resolve_data_dir(Some(&exe), installed.clone()), installed);
        assert_eq!(resolve_data_dir(None, installed.clone()), installed);
    }

    #[test]
    fn portable_marker_keeps_data_beside_the_executable() {
        let root = std::env::temp_dir().join(format!("folio-portable-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(&root).unwrap();
        std::fs::write(root.join(PORTABLE_MARKER), b"Folio portable\n").unwrap();
        let installed = PathBuf::from("C:/Users/installed/AppData/folio");
        assert_eq!(resolve_data_dir(Some(&root), installed), root.join("data"));
        let _ = std::fs::remove_dir_all(&root);
    }
}

