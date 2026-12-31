use std::path::{Path, PathBuf};

/// Marker file beside the executable that turns a regular build into a portable copy.
pub const PORTABLE_MARKER: &str = "portable.txt";
/// Single-instance identifier used by marker-based portable copies, so they never
/// focus (or get focused by) an installed Folio.
pub const PORTABLE_IDENTIFIER: &str = "app.folio.portable";

#[derive(serde::Serialize, serde::Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PortableAssocCategoryStatus {
    pub id: String,
    pub extensions: Vec<String>,
    pub state: String, // "none" | "current" | "partial" | "other"
}

#[derive(serde::Serialize, serde::Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct PortableInfo {
    pub is_portable: bool,
    pub data_dir: Option<String>,
    pub exe_path: Option<String>,
    pub categories: Vec<PortableAssocCategoryStatus>,
}

pub struct AssociationCategorySpec {
    pub id: &'static str,
    pub items: &'static [(&'static str, &'static str, &'static str)],
}

// (extension, ProgID suffix, neutral description)
pub const ASSOCIATION_CATEGORIES: &[AssociationCategorySpec] = &[
    AssociationCategorySpec {
        id: "documents",
        items: &[
            ("docx", "docx", "Document"),
            ("odt", "odt", "OpenDocument Text Document"),
            ("rtf", "rtf", "Rich Text Format Document"),
        ],
    },
    AssociationCategorySpec {
        id: "spreadsheets",
        items: &[
            ("xlsx", "xlsx", "Spreadsheet"),
            ("csv", "csv", "Comma-Separated Values Spreadsheet"),
            ("tsv", "tsv", "Tab-Separated Values Spreadsheet"),
        ],
    },
    AssociationCategorySpec {
        id: "presentations",
        items: &[("pptx", "pptx", "Presentation")],
    },
    AssociationCategorySpec {
        id: "text",
        items: &[
            ("txt", "txt", "Plain Text Document"),
            ("md", "md", "Markdown Document"),
            ("html", "html", "HTML Document"),
            ("htm", "html", "HTML Document"),
        ],
    },
    AssociationCategorySpec {
        id: "pdf",
        items: &[("pdf", "pdf", "Portable Document Format")],
    },
    AssociationCategorySpec {
        id: "pictures",
        items: &[
            ("png", "png", "PNG picture"),
            ("jpg", "jpg", "JPEG picture"),
            ("jpeg", "jpg", "JPEG picture"),
            ("gif", "gif", "GIF picture"),
            ("webp", "webp", "WEBP picture"),
            ("svg", "svg", "SVG picture"),
            ("bmp", "bmp", "BMP picture"),
        ],
    },
];

/// Compiled with the Cargo feature `portable` (`npm run portable`).
pub const fn is_portable_build() -> bool {
    cfg!(feature = "portable")
}

pub fn marker_present(dir: &Path) -> bool {
    dir.join(PORTABLE_MARKER).is_file()
}

/// Pure detection rule: a copy is portable when it was compiled with the
/// `portable` feature or when `portable.txt` sits beside the executable.
pub fn detect_portable(feature_portable: bool, exe_dir: Option<&Path>) -> bool {
    feature_portable || exe_dir.map(marker_present).unwrap_or(false)
}

/// True when this running copy is portable (feature build or `portable.txt` marker).
pub fn is_portable_runtime() -> bool {
    detect_portable(is_portable_build(), current_exe_dir().ok().as_deref())
}

/// The single data-directory rule for every Folio copy.
/// Installed Folio uses the per-user app data folder. A portable copy (feature build
/// or `portable.txt` beside the executable) uses `data` next to the executable, so the
/// folder can move to another machine.
pub fn resolve_data_dir(
    exe_directory: Option<&Path>,
    installed: PathBuf,
    feature_portable: bool,
) -> PathBuf {
    if let Some(dir) = exe_directory {
        if detect_portable(feature_portable, Some(dir)) {
            return dir.join("data");
        }
    }
    installed
}

/// Data directory of the running copy.
pub fn app_data_dir(installed: PathBuf) -> PathBuf {
    resolve_data_dir(current_exe_dir().ok().as_deref(), installed, is_portable_build())
}

#[cfg(any(windows, test))]
pub fn normalize_dir_key(path: &Path) -> String {
    let raw = path.canonicalize().unwrap_or_else(|_| path.to_path_buf());
    let s = raw.to_string_lossy().replace('\\', "/");
    let trimmed = s.trim_end_matches('/');
    #[cfg(windows)]
    {
        trimmed.to_lowercase()
    }
    #[cfg(not(windows))]
    {
        trimmed.to_string()
    }
}

#[cfg(any(windows, test))]
pub fn portable_instance_id_for_dir(dir: &Path) -> String {
    let key = normalize_dir_key(dir);
    let mut hash: u64 = 0xcbf29ce484222325;
    for byte in key.as_bytes() {
        hash ^= *byte as u64;
        hash = hash.wrapping_mul(0x100000001b3);
    }
    format!("app.folio.local.portable.{hash:016x}")
}

pub fn current_exe_path() -> Result<PathBuf, String> {
    std::env::current_exe().map_err(|e| format!("Failed to locate executable path: {e}"))
}

pub fn current_exe_dir() -> Result<PathBuf, String> {
    let exe = current_exe_path()?;
    exe.parent()
        .map(|p| p.to_path_buf())
        .ok_or_else(|| "Executable has no parent directory.".to_string())
}

pub fn portable_data_dir() -> Result<PathBuf, String> {
    Ok(current_exe_dir()?.join("data"))
}

/// WebView2 user data folder of a portable copy (`<exe_dir>/data/webview`).
pub fn portable_webview_dir() -> Result<PathBuf, String> {
    Ok(portable_data_dir()?.join("webview"))
}

pub fn probe_writable_data_dir(data_dir: &Path) -> Result<(), String> {
    std::fs::create_dir_all(data_dir)
        .map_err(|e| format!("Cannot create portable data directory '{}': {e}", data_dir.display()))?;
    std::fs::create_dir_all(data_dir.join("webview")).map_err(|e| {
        format!(
            "Cannot create portable WebView directory '{}': {e}",
            data_dir.join("webview").display()
        )
    })?;
    let probe = data_dir.join(".folio-write-probe");
    std::fs::write(&probe, b"ok")
        .map_err(|e| format!("Portable data directory '{}' is not writable: {e}", data_dir.display()))?;
    let _ = std::fs::remove_file(&probe);
    Ok(())
}

pub fn resolve_arg_path(cwd: &str, arg: &str) -> PathBuf {
    let p = PathBuf::from(arg);
    if p.is_absolute() || cwd.trim().is_empty() {
        p
    } else {
        PathBuf::from(cwd).join(p)
    }
}

#[cfg(windows)]
mod win_impl {
    use super::*;
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use tauri::{AppHandle, Emitter, Manager};
    use windows::core::PCWSTR;
    use windows::Win32::Foundation::{
        CloseHandle, GetLastError, ERROR_ALREADY_EXISTS, HANDLE, HWND, LPARAM, LRESULT, WPARAM,
    };
    use windows::Win32::Networking::WinHttp::{
        WinHttpCloseHandle, WinHttpConnect, WinHttpOpen, WinHttpOpenRequest, WinHttpQueryHeaders,
        WinHttpReadData, WinHttpReceiveResponse, WinHttpSendRequest,
        WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY, WINHTTP_FLAG_SECURE, WINHTTP_QUERY_FLAG_NUMBER,
        WINHTTP_QUERY_STATUS_CODE,
    };
    use windows::Win32::System::DataExchange::COPYDATASTRUCT;
    use windows::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows::Win32::System::Registry::{
        RegCloseKey, RegCreateKeyExW, RegDeleteTreeW, RegDeleteValueW, RegOpenKeyExW,
        RegQueryValueExW, RegSetValueExW, HKEY, HKEY_CURRENT_USER, KEY_READ, KEY_WRITE, REG_NONE,
        REG_OPTION_NON_VOLATILE, REG_SZ, REG_VALUE_TYPE,
    };
    use windows::Win32::System::Registry::HKEY_LOCAL_MACHINE;
    use windows::Win32::System::Threading::{CreateMutexW, ReleaseMutex};
    use windows::Win32::UI::Shell::{SHChangeNotify, SHCNE_ASSOCCHANGED, SHCNF_FLUSH};
    use windows::Win32::UI::WindowsAndMessaging::{
        AllowSetForegroundWindow, CreateWindowExW, DefWindowProcW, DestroyWindow, FindWindowW,
        GetWindowLongPtrW, GetWindowThreadProcessId, MessageBoxW, RegisterClassExW,
        SendMessageTimeoutW, SetWindowLongPtrW, CREATESTRUCTW, GWLP_USERDATA, IDYES, MB_ICONERROR,
        MB_ICONQUESTION, MB_OK, MB_YESNO, MESSAGEBOX_STYLE, SMTO_NORMAL, WM_COPYDATA, WM_CREATE,
        WM_DESTROY, WNDCLASSEXW, WS_EX_LAYERED, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW,
        WS_EX_TRANSPARENT, WS_OVERLAPPED, WS_POPUP, WS_VISIBLE,
    };

    const WEBVIEW2_CLIENT_GUID: &str = "{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}";
    const WEBVIEW2_BOOTSTRAPPER_HOST: &str = "go.microsoft.com";
    const WEBVIEW2_BOOTSTRAPPER_PATH: &str = "/fwlink/p/?LinkId=2124703";
    const PROGID_PREFIX: &str = "Folio.Portable";
    const BACKUP_VALUE_NAME: &str = "Folio.Portable_backup";
    const CLASSES_SUBKEY: &str = "Software\\Classes";
    const WMCOPYDATA_SINGLE_INSTANCE_DATA_NUL: usize = 1543;
    const FORWARD_TIMEOUT_MS: u32 = 10_000;

    fn encode_wide(s: impl AsRef<OsStr>) -> Vec<u16> {
        s.as_ref().encode_wide().chain(std::iter::once(0)).collect()
    }

    fn is_ukrainian_region() -> bool {
        crate::read_user_region().eq_ignore_ascii_case("UA")
    }

    fn show_message_box(title: &str, body: &str, style: MESSAGEBOX_STYLE) -> i32 {
        let title_w = encode_wide(title);
        let body_w = encode_wide(body);
        unsafe {
            MessageBoxW(
                None,
                PCWSTR(body_w.as_ptr()),
                PCWSTR(title_w.as_ptr()),
                style,
            )
            .0
        }
    }

    fn read_reg_sz(root: HKEY, subkey: &str, value_name: Option<&str>) -> Option<String> {
        let subkey_w = encode_wide(subkey);
        let mut hkey = HKEY::default();
        let err = unsafe {
            RegOpenKeyExW(
                root,
                PCWSTR(subkey_w.as_ptr()),
                Some(0),
                KEY_READ,
                &mut hkey,
            )
        };
        if err.is_err() {
            return None;
        }

        let name_w = value_name.map(encode_wide);
        let name_ptr = name_w
            .as_ref()
            .map(|w| PCWSTR(w.as_ptr()))
            .unwrap_or(PCWSTR::null());

        let mut val_type = REG_VALUE_TYPE::default();
        let mut size: u32 = 0;
        let query_len = unsafe {
            RegQueryValueExW(
                hkey,
                name_ptr,
                None,
                Some(&mut val_type),
                None,
                Some(&mut size),
            )
        };
        if query_len.is_err() || size == 0 {
            unsafe {
                let _ = RegCloseKey(hkey);
            }
            return None;
        }

        let mut buf = vec![0u8; size as usize];
        let query_data = unsafe {
            RegQueryValueExW(
                hkey,
                name_ptr,
                None,
                Some(&mut val_type),
                Some(buf.as_mut_ptr()),
                Some(&mut size),
            )
        };
        unsafe {
            let _ = RegCloseKey(hkey);
        }
        if query_data.is_err() || val_type != REG_SZ {
            return None;
        }

        let u16_len = (size as usize) / 2;
        let mut words = Vec::with_capacity(u16_len);
        for chunk in buf[..u16_len * 2].chunks_exact(2) {
            words.push(u16::from_le_bytes([chunk[0], chunk[1]]));
        }
        while words.last() == Some(&0) {
            words.pop();
        }
        Some(String::from_utf16_lossy(&words))
    }

    fn write_reg_sz(
        root: HKEY,
        subkey: &str,
        value_name: Option<&str>,
        value: &str,
    ) -> Result<(), String> {
        let subkey_w = encode_wide(subkey);
        let mut hkey = HKEY::default();
        let err = unsafe {
            RegCreateKeyExW(
                root,
                PCWSTR(subkey_w.as_ptr()),
                Some(0),
                PCWSTR::null(),
                REG_OPTION_NON_VOLATILE,
                KEY_WRITE,
                None,
                &mut hkey,
                None,
            )
        };
        if err.is_err() {
            return Err(format!("Failed to create registry key '{}': {:?}", subkey, err));
        }

        let name_w = value_name.map(encode_wide);
        let name_ptr = name_w
            .as_ref()
            .map(|w| PCWSTR(w.as_ptr()))
            .unwrap_or(PCWSTR::null());
        let data_w = encode_wide(value);
        let bytes: &[u8] =
            unsafe { std::slice::from_raw_parts(data_w.as_ptr() as *const u8, data_w.len() * 2) };

        let set_err = unsafe { RegSetValueExW(hkey, name_ptr, Some(0), REG_SZ, Some(bytes)) };
        unsafe {
            let _ = RegCloseKey(hkey);
        }
        if set_err.is_err() {
            return Err(format!("Failed to write registry value in '{}': {:?}", subkey, set_err));
        }
        Ok(())
    }

    fn write_reg_none_empty(root: HKEY, subkey: &str, value_name: &str) -> Result<(), String> {
        let subkey_w = encode_wide(subkey);
        let mut hkey = HKEY::default();
        let err = unsafe {
            RegCreateKeyExW(
                root,
                PCWSTR(subkey_w.as_ptr()),
                Some(0),
                PCWSTR::null(),
                REG_OPTION_NON_VOLATILE,
                KEY_WRITE,
                None,
                &mut hkey,
                None,
            )
        };
        if err.is_err() {
            return Err(format!("Failed to create registry key '{}': {:?}", subkey, err));
        }
        let name_w = encode_wide(value_name);
        let set_err =
            unsafe { RegSetValueExW(hkey, PCWSTR(name_w.as_ptr()), Some(0), REG_NONE, Some(&[])) };
        unsafe {
            let _ = RegCloseKey(hkey);
        }
        if set_err.is_err() {
            return Err(format!(
                "Failed to write OpenWithProgids value in '{}': {:?}",
                subkey, set_err
            ));
        }
        Ok(())
    }

    fn delete_reg_value(root: HKEY, subkey: &str, value_name: Option<&str>) {
        let subkey_w = encode_wide(subkey);
        let mut hkey = HKEY::default();
        let err = unsafe {
            RegOpenKeyExW(
                root,
                PCWSTR(subkey_w.as_ptr()),
                Some(0),
                KEY_WRITE,
                &mut hkey,
            )
        };
        if err.is_err() {
            return;
        }
        let name_w = value_name.map(encode_wide);
        let name_ptr = name_w
            .as_ref()
            .map(|w| PCWSTR(w.as_ptr()))
            .unwrap_or(PCWSTR::null());
        unsafe {
            let _ = RegDeleteValueW(hkey, name_ptr);
            let _ = RegCloseKey(hkey);
        }
    }

    fn delete_reg_tree(root: HKEY, subkey: &str) {
        let subkey_w = encode_wide(subkey);
        unsafe {
            let _ = RegDeleteTreeW(root, PCWSTR(subkey_w.as_ptr()));
        }
    }

    pub fn is_webview2_installed() -> bool {
        let candidates = [
            (
                HKEY_LOCAL_MACHINE,
                format!("SOFTWARE\\WOW6432Node\\Microsoft\\EdgeUpdate\\Clients\\{WEBVIEW2_CLIENT_GUID}"),
            ),
            (
                HKEY_LOCAL_MACHINE,
                format!("SOFTWARE\\Microsoft\\EdgeUpdate\\Clients\\{WEBVIEW2_CLIENT_GUID}"),
            ),
            (
                HKEY_CURRENT_USER,
                format!("SOFTWARE\\Microsoft\\EdgeUpdate\\Clients\\{WEBVIEW2_CLIENT_GUID}"),
            ),
        ];
        for (hive, subkey) in candidates {
            if let Some(pv) = read_reg_sz(hive, &subkey, Some("pv")) {
                let trimmed = pv.trim();
                if !trimmed.is_empty() && trimmed != "0.0.0.0" {
                    return true;
                }
            }
        }
        false
    }

    fn download_webview2_bootstrapper(target_path: &Path) -> Result<(), String> {
        let agent = encode_wide("Folio-Portable-Setup/1.0");
        let host = encode_wide(WEBVIEW2_BOOTSTRAPPER_HOST);
        let verb = encode_wide("GET");
        let path = encode_wide(WEBVIEW2_BOOTSTRAPPER_PATH);

        let session = unsafe {
            WinHttpOpen(
                PCWSTR(agent.as_ptr()),
                WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY,
                PCWSTR::null(),
                PCWSTR::null(),
                0,
            )
        };
        if session.is_null() {
            return Err("WinHttpOpen failed.".to_string());
        }

        let result;
        let connect = unsafe { WinHttpConnect(session, PCWSTR(host.as_ptr()), 443, 0) };
        if !connect.is_null() {
            let request = unsafe {
                WinHttpOpenRequest(
                    connect,
                    PCWSTR(verb.as_ptr()),
                    PCWSTR(path.as_ptr()),
                    PCWSTR::null(),
                    PCWSTR::null(),
                    std::ptr::null(),
                    WINHTTP_FLAG_SECURE,
                )
            };
            if !request.is_null() {
                let send_res = unsafe { WinHttpSendRequest(request, None, None, 0, 0, 0) }
                    .and_then(|_| unsafe { WinHttpReceiveResponse(request, std::ptr::null_mut()) });
                if let Err(e) = send_res {
                    result = Err(format!("Failed to download WebView2 bootstrapper: {e}"));
                } else {
                    let mut status: u32 = 0;
                    let mut status_len: u32 = std::mem::size_of::<u32>() as u32;
                    let mut index: u32 = 0;
                    let hdr_ok = unsafe {
                        WinHttpQueryHeaders(
                            request,
                            WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
                            PCWSTR::null(),
                            Some(&mut status as *mut u32 as *mut core::ffi::c_void),
                            &mut status_len,
                            &mut index,
                        )
                    };
                    if hdr_ok.is_err() || status < 200 || status >= 300 {
                        result = Err(format!("WebView2 download returned HTTP status {status}."));
                    } else {
                        let mut bytes = Vec::new();
                        let mut chunk = [0u8; 32768];
                        loop {
                            let mut read: u32 = 0;
                            let read_res = unsafe {
                                WinHttpReadData(
                                    request,
                                    chunk.as_mut_ptr() as *mut core::ffi::c_void,
                                    chunk.len() as u32,
                                    &mut read,
                                )
                            };
                            if let Err(e) = read_res {
                                result = Err(format!("Failed reading WebView2 bootstrapper: {e}"));
                                break;
                            }
                            if read == 0 {
                                result = std::fs::write(target_path, &bytes).map_err(|e| {
                                    format!("Failed saving WebView2 bootstrapper: {e}")
                                });
                                break;
                            }
                            bytes.extend_from_slice(&chunk[..read as usize]);
                        }
                    }
                }
                unsafe {
                    let _ = WinHttpCloseHandle(request);
                }
            } else {
                result = Err("WinHttpOpenRequest failed.".to_string());
            }
            unsafe {
                let _ = WinHttpCloseHandle(connect);
            }
        } else {
            result = Err("WinHttpConnect failed.".to_string());
        }
        unsafe {
            let _ = WinHttpCloseHandle(session);
        }
        result
    }

    pub fn ensure_webview2_or_prompt() -> Result<(), String> {
        if is_webview2_installed() {
            return Ok(());
        }

        let uk = is_ukrainian_region();
        let (title, prompt) = if uk {
            (
                "Folio Portable — Потрібен WebView2",
                "Для роботи Folio потрібен Microsoft Edge WebView2 Runtime, який зараз не встановлено на цьому ПК.\n\nЗавантажити та встановити офіційний інсталятор WebView2 зараз? (Це встановить WebView2 у систему Windows.)",
            )
        } else {
            (
                "Folio Portable — WebView2 Required",
                "Folio requires Microsoft Edge WebView2 Runtime, which is not currently installed on this PC.\n\nDownload and install the official Microsoft WebView2 Runtime now? (This installs WebView2 onto this Windows system.)",
            )
        };

        let answer = show_message_box(title, prompt, MB_YESNO | MB_ICONQUESTION);
        if answer != IDYES.0 {
            return Err("WebView2 installation cancelled by user.".to_string());
        }

        let temp_installer = std::env::temp_dir().join("FolioWebView2Setup.exe");
        let _ = std::fs::remove_file(&temp_installer);

        if let Err(err) = download_webview2_bootstrapper(&temp_installer) {
            let _ = std::fs::remove_file(&temp_installer);
            let msg = if uk {
                format!(
                    "Не вдалося завантажити Microsoft Edge WebView2 Runtime.\nПеревірте підключення до Інтернету або встановіть WebView2 вручну.\n\nДеталі: {err}"
                )
            } else {
                format!(
                    "Could not download Microsoft Edge WebView2 Runtime.\nCheck your internet connection or install WebView2 manually.\n\nDetails: {err}"
                )
            };
            show_message_box(title, &msg, MB_OK | MB_ICONERROR);
            return Err(err);
        }

        let status = std::process::Command::new(&temp_installer)
            .arg("/install")
            .status();
        let _ = std::fs::remove_file(&temp_installer);

        match status {
            Ok(exit) if exit.success() && is_webview2_installed() => Ok(()),
            Ok(exit) => {
                let msg = if uk {
                    format!("Встановлення WebView2 завершилося з кодом {:?}.", exit.code())
                } else {
                    format!("WebView2 installer exited with code {:?}.", exit.code())
                };
                show_message_box(title, &msg, MB_OK | MB_ICONERROR);
                Err(msg)
            }
            Err(err) => {
                let msg = if uk {
                    format!("Не вдалося запустити інсталятор WebView2: {err}")
                } else {
                    format!("Failed to launch WebView2 installer: {err}")
                };
                show_message_box(title, &msg, MB_OK | MB_ICONERROR);
                Err(msg)
            }
        }
    }

    pub fn show_readonly_error(data_dir: &Path, err: &str) {
        let uk = is_ukrainian_region();
        let (title, body) = if uk {
            (
                "Folio Portable — Папка лише для читання",
                format!(
                    "Портативна версія Folio зберігає налаштування, чернетки та профіль у папці:\n{}\n\nНемає прав на запис у цю папку. Перемістіть папку з Folio у каталог із правами запису та запустіть програму знову.\n\nДеталі: {err}",
                    data_dir.display()
                ),
            )
        } else {
            (
                "Folio Portable — Read-Only Location",
                format!(
                    "Folio Portable stores settings, drafts, and its profile inside:\n{}\n\nThis folder is not writable. Move the Folio folder to a writable location and launch it again.\n\nDetails: {err}",
                    data_dir.display()
                ),
            )
        };
        show_message_box(title, &body, MB_OK | MB_ICONERROR);
    }

    pub fn association_status_with_root(
        classes_root: &str,
        current_exe: &Path,
    ) -> Vec<PortableAssocCategoryStatus> {
        let expected_cmd = format!("\"{}\" \"%1\"", current_exe.to_string_lossy());
        let expected_cmd_norm = expected_cmd.to_lowercase();

        ASSOCIATION_CATEGORIES
            .iter()
            .map(|cat| {
                let mut current_count = 0usize;
                let mut other_count = 0usize;
                let total = cat.items.len();
                let mut extensions = Vec::with_capacity(total);

                for (ext, prog_suffix, _) in cat.items {
                    extensions.push((*ext).to_string());
                    let progid = format!("{PROGID_PREFIX}.{prog_suffix}");
                    let ext_key = format!("{classes_root}\\.{ext}");
                    if let Some(current_progid) = read_reg_sz(HKEY_CURRENT_USER, &ext_key, None) {
                        if current_progid == progid {
                            let cmd_key = format!("{classes_root}\\{progid}\\shell\\open\\command");
                            if let Some(cmd) = read_reg_sz(HKEY_CURRENT_USER, &cmd_key, None) {
                                if cmd.to_lowercase() == expected_cmd_norm {
                                    current_count += 1;
                                } else {
                                    other_count += 1;
                                }
                            } else {
                                other_count += 1;
                            }
                        }
                    }
                }

                let state = if current_count == total {
                    "current"
                } else if other_count > 0 && current_count == 0 {
                    "other"
                } else if current_count > 0 || other_count > 0 {
                    "partial"
                } else {
                    "none"
                };

                PortableAssocCategoryStatus {
                    id: cat.id.to_string(),
                    extensions,
                    state: state.to_string(),
                }
            })
            .collect()
    }

    pub fn apply_associations_with_root(
        classes_root: &str,
        current_exe: &Path,
        selected_categories: &[String],
        notify_shell: bool,
    ) -> Result<(), String> {
        let exe_str = current_exe.to_string_lossy().to_string();
        let icon_str = format!("\"{exe_str}\",0");
        let cmd_str = format!("\"{exe_str}\" \"%1\"");

        for cat in ASSOCIATION_CATEGORIES {
            let enable = selected_categories.iter().any(|id| id == cat.id);
            for (ext, prog_suffix, desc) in cat.items {
                let progid = format!("{PROGID_PREFIX}.{prog_suffix}");
                let ext_key = format!("{classes_root}\\.{ext}");
                let open_with_key = format!("{ext_key}\\OpenWithProgids");
                let prog_key = format!("{classes_root}\\{progid}");

                if enable {
                    let prev = read_reg_sz(HKEY_CURRENT_USER, &ext_key, None);
                    if let Some(ref prev_val) = prev {
                        if prev_val != &progid {
                            write_reg_sz(
                                HKEY_CURRENT_USER,
                                &ext_key,
                                Some(BACKUP_VALUE_NAME),
                                prev_val,
                            )?;
                        }
                    }
                    write_reg_sz(HKEY_CURRENT_USER, &ext_key, None, &progid)?;
                    write_reg_none_empty(HKEY_CURRENT_USER, &open_with_key, &progid)?;
                    write_reg_sz(HKEY_CURRENT_USER, &prog_key, None, desc)?;
                    write_reg_sz(
                        HKEY_CURRENT_USER,
                        &format!("{prog_key}\\DefaultIcon"),
                        None,
                        &icon_str,
                    )?;
                    write_reg_sz(
                        HKEY_CURRENT_USER,
                        &format!("{prog_key}\\shell"),
                        None,
                        "open",
                    )?;
                    write_reg_sz(
                        HKEY_CURRENT_USER,
                        &format!("{prog_key}\\shell\\open"),
                        None,
                        "Open with Folio",
                    )?;
                    write_reg_sz(
                        HKEY_CURRENT_USER,
                        &format!("{prog_key}\\shell\\open\\command"),
                        None,
                        &cmd_str,
                    )?;
                } else {
                    unregister_single_ext(classes_root, ext, &progid);
                }
            }

            if !enable {
                for (_, prog_suffix, _) in cat.items {
                    let progid = format!("{PROGID_PREFIX}.{prog_suffix}");
                    delete_reg_tree(HKEY_CURRENT_USER, &format!("{classes_root}\\{progid}"));
                }
            }
        }

        if notify_shell {
            unsafe {
                SHChangeNotify(SHCNE_ASSOCCHANGED, SHCNF_FLUSH, None, None);
            }
        }
        Ok(())
    }

    fn unregister_single_ext(classes_root: &str, ext: &str, progid: &str) {
        let ext_key = format!("{classes_root}\\.{ext}");
        let open_with_key = format!("{ext_key}\\OpenWithProgids");
        let current = read_reg_sz(HKEY_CURRENT_USER, &ext_key, None);
        if current.as_deref() == Some(progid) {
            let backup = read_reg_sz(HKEY_CURRENT_USER, &ext_key, Some(BACKUP_VALUE_NAME));
            if let Some(prev) = backup.filter(|s| !s.is_empty() && s != progid) {
                let _ = write_reg_sz(HKEY_CURRENT_USER, &ext_key, None, &prev);
            } else {
                delete_reg_value(HKEY_CURRENT_USER, &ext_key, None);
            }
        }
        delete_reg_value(HKEY_CURRENT_USER, &ext_key, Some(BACKUP_VALUE_NAME));
        delete_reg_value(HKEY_CURRENT_USER, &open_with_key, Some(progid));
    }

    pub fn portable_info() -> Result<PortableInfo, String> {
        let exe = current_exe_path()?;
        let data = portable_data_dir()?;
        let categories = association_status_with_root(CLASSES_SUBKEY, &exe);
        Ok(PortableInfo {
            is_portable: true,
            data_dir: Some(data.to_string_lossy().to_string()),
            exe_path: Some(exe.to_string_lossy().to_string()),
            categories,
        })
    }

    pub fn apply_associations(categories: Vec<String>) -> Result<PortableInfo, String> {
        let exe = current_exe_path()?;
        apply_associations_with_root(CLASSES_SUBKEY, &exe, &categories, true)?;
        portable_info()
    }

    pub fn remove_all_associations() -> Result<PortableInfo, String> {
        let exe = current_exe_path()?;
        apply_associations_with_root(CLASSES_SUBKEY, &exe, &[], true)?;
        portable_info()
    }

    pub fn open_folder_in_explorer(dir: &Path) -> Result<(), String> {
        std::process::Command::new("explorer.exe")
            .arg(dir)
            .spawn()
            .map_err(|e| format!("Failed to open folder '{}': {e}", dir.display()))?;
        Ok(())
    }

    pub struct PortableMutexGuard {
        handle: HANDLE,
    }

    unsafe impl Send for PortableMutexGuard {}
    unsafe impl Sync for PortableMutexGuard {}

    impl Drop for PortableMutexGuard {
        fn drop(&mut self) {
            if !self.handle.is_invalid() {
                unsafe {
                    let _ = ReleaseMutex(self.handle);
                    let _ = CloseHandle(self.handle);
                }
            }
        }
    }

    pub struct SingleInstanceWindowGuard {
        hwnd: isize,
    }

    unsafe impl Send for SingleInstanceWindowGuard {}
    unsafe impl Sync for SingleInstanceWindowGuard {}

    impl Drop for SingleInstanceWindowGuard {
        fn drop(&mut self) {
            if self.hwnd != 0 {
                unsafe {
                    let _ = DestroyWindow(HWND(self.hwnd as *mut core::ffi::c_void));
                }
            }
        }
    }

    pub enum MutexAcquireResult {
        Primary(PortableMutexGuard),
        ForwardedToExisting,
    }

    pub fn acquire_or_forward_single_instance(exe_dir: &Path) -> MutexAcquireResult {
        let id = portable_instance_id_for_dir(exe_dir);
        let class_name = encode_wide(format!("{id}-sic"));
        let window_name = encode_wide(format!("{id}-siw"));
        let mutex_name = encode_wide(format!("{id}-sim"));

        let hmutex = match unsafe { CreateMutexW(None, true, PCWSTR(mutex_name.as_ptr())) } {
            Ok(h) => h,
            Err(_) => return MutexAcquireResult::Primary(PortableMutexGuard { handle: HANDLE::default() }),
        };

        if unsafe { GetLastError() } == ERROR_ALREADY_EXISTS {
            let mut target = None;
            for _ in 0..10 {
                if let Ok(hwnd) =
                    unsafe { FindWindowW(PCWSTR(class_name.as_ptr()), PCWSTR(window_name.as_ptr())) }
                {
                    if !hwnd.0.is_null() {
                        target = Some(hwnd);
                        break;
                    }
                }
                std::thread::sleep(std::time::Duration::from_millis(50));
            }

            if let Some(hwnd) = target {
                unsafe {
                    let mut pid = 0u32;
                    GetWindowThreadProcessId(hwnd, Some(&mut pid));
                    if pid != 0 {
                        let _ = AllowSetForegroundWindow(pid);
                    }

                    let mut data = std::env::current_dir()
                        .unwrap_or_default()
                        .to_string_lossy()
                        .into_owned();
                    for arg in std::env::args_os() {
                        data.push('\0');
                        data.push_str(&arg.to_string_lossy());
                    }

                    let bytes = data.as_bytes();
                    let cds = COPYDATASTRUCT {
                        dwData: WMCOPYDATA_SINGLE_INSTANCE_DATA_NUL,
                        cbData: bytes.len() as u32,
                        lpData: bytes.as_ptr() as *mut core::ffi::c_void,
                    };
                    let _ = SendMessageTimeoutW(
                        hwnd,
                        WM_COPYDATA,
                        WPARAM(0),
                        LPARAM(&cds as *const COPYDATASTRUCT as isize),
                        SMTO_NORMAL,
                        FORWARD_TIMEOUT_MS,
                        None,
                    );
                }
            }

            unsafe {
                let _ = CloseHandle(hmutex);
            }
            MutexAcquireResult::ForwardedToExisting
        } else {
            MutexAcquireResult::Primary(PortableMutexGuard { handle: hmutex })
        }
    }

    struct InstanceWindowUserData {
        app: AppHandle,
    }

    unsafe extern "system" fn instance_window_proc(
        hwnd: HWND,
        msg: u32,
        wparam: WPARAM,
        lparam: LPARAM,
    ) -> LRESULT {
        match msg {
            WM_CREATE => {
                let cs = unsafe { &*(lparam.0 as *const CREATESTRUCTW) };
                unsafe { SetWindowLongPtrW(hwnd, GWLP_USERDATA, cs.lpCreateParams as isize) };
                LRESULT(0)
            }
            WM_COPYDATA => {
                let cds = unsafe { &*(lparam.0 as *const COPYDATASTRUCT) };
                if cds.dwData != WMCOPYDATA_SINGLE_INSTANCE_DATA_NUL || cds.lpData.is_null() {
                    return LRESULT(1);
                }
                let bytes = unsafe {
                    std::slice::from_raw_parts(cds.lpData as *const u8, cds.cbData as usize)
                };
                let data = String::from_utf8_lossy(bytes);
                let mut parts = data.split('\0');
                let cwd = parts.next().unwrap_or_default().to_string();
                let argv: Vec<String> = parts.map(|s| s.to_string()).collect();
                let ptr = unsafe { GetWindowLongPtrW(hwnd, GWLP_USERDATA) } as *const InstanceWindowUserData;
                if !ptr.is_null() {
                    let userdata = unsafe { &*ptr };
                    handle_forwarded_launch(&userdata.app, argv, &cwd);
                }
                LRESULT(1)
            }
            WM_DESTROY => {
                let ptr = unsafe { GetWindowLongPtrW(hwnd, GWLP_USERDATA) } as *mut InstanceWindowUserData;
                if !ptr.is_null() {
                    unsafe {
                        SetWindowLongPtrW(hwnd, GWLP_USERDATA, 0);
                        drop(Box::from_raw(ptr));
                    }
                }
                LRESULT(0)
            }
            _ => unsafe { DefWindowProcW(hwnd, msg, wparam, lparam) },
        }
    }

    fn handle_forwarded_launch(app: &AppHandle, argv: Vec<String>, cwd: &str) {
        let mut paths = Vec::new();
        let state = app.state::<crate::AppState>();
        for arg in argv.iter().skip(1) {
            let p = resolve_arg_path(cwd, arg);
            if p.exists() && p.is_file() {
                state.trust_path(app, &p);
                paths.push(p.to_string_lossy().to_string());
            }
        }
        let target_label = paths
            .iter()
            .find_map(|p| state.find_path_owner(p))
            .unwrap_or_else(|| "main".to_string());
        let target_window = app
            .get_webview_window(&target_label)
            .or_else(|| app.webview_windows().into_values().next());
        if let Some(window) = target_window {
            let _ = window.unminimize();
            let _ = window.show();
            let _ = window.set_focus();
            if !paths.is_empty() {
                let _ = window.emit("folio://open-files", serde_json::json!({ "paths": paths }));
            }
        }
    }

    pub fn create_single_instance_window(
        app: &AppHandle,
        exe_dir: &Path,
    ) -> SingleInstanceWindowGuard {
        let id = portable_instance_id_for_dir(exe_dir);
        let class_name = encode_wide(format!("{id}-sic"));
        let window_name = encode_wide(format!("{id}-siw"));
        let userdata = Box::into_raw(Box::new(InstanceWindowUserData { app: app.clone() }));

        let hinstance = unsafe { GetModuleHandleW(None) }
            .map(|m| m.into())
            .ok();
        let class = WNDCLASSEXW {
            cbSize: std::mem::size_of::<WNDCLASSEXW>() as u32,
            lpfnWndProc: Some(instance_window_proc),
            hInstance: hinstance.unwrap_or_default(),
            lpszClassName: PCWSTR(class_name.as_ptr()),
            ..Default::default()
        };
        unsafe {
            RegisterClassExW(&class);
        }

        let hwnd = unsafe {
            CreateWindowExW(
                WS_EX_NOACTIVATE | WS_EX_TRANSPARENT | WS_EX_LAYERED | WS_EX_TOOLWINDOW,
                PCWSTR(class_name.as_ptr()),
                PCWSTR(window_name.as_ptr()),
                WS_OVERLAPPED,
                0,
                0,
                0,
                0,
                None,
                None,
                hinstance,
                Some(userdata as *const core::ffi::c_void),
            )
        };
        match hwnd {
            Ok(h) => {
                unsafe {
                    SetWindowLongPtrW(
                        h,
                        windows::Win32::UI::WindowsAndMessaging::GWL_STYLE,
                        (WS_VISIBLE.0 | WS_POPUP.0) as isize,
                    );
                }
                SingleInstanceWindowGuard { hwnd: h.0 as isize }
            }
            Err(_) => {
                unsafe {
                    drop(Box::from_raw(userdata));
                }
                SingleInstanceWindowGuard { hwnd: 0 }
            }
        }
    }

    #[cfg(test)]
    mod registry_tests {
        use super::*;

        #[test]
        fn hkcu_associations_register_backup_and_restore_in_isolated_test_root() {
            let test_root = "Software\\FolioPortableUnitTest\\Classes";
            delete_reg_tree(HKEY_CURRENT_USER, "Software\\FolioPortableUnitTest");

            let exe_a = PathBuf::from(r"C:\Temp\FolioPortableA\Folio.exe");
            let exe_b = PathBuf::from(r"D:\USB\FolioPortableB\Folio.exe");

            // Seed a pre-existing handler for .docx to verify backup & restore.
            write_reg_sz(HKEY_CURRENT_USER, &format!("{test_root}\\.docx"), None, "Existing.Docx")
                .unwrap();

            apply_associations_with_root(
                test_root,
                &exe_a,
                &["documents".to_string(), "pdf".to_string()],
                false,
            )
            .unwrap();

            let status_a = association_status_with_root(test_root, &exe_a);
            assert_eq!(
                status_a.iter().find(|c| c.id == "documents").unwrap().state,
                "current"
            );
            assert_eq!(
                status_a.iter().find(|c| c.id == "pdf").unwrap().state,
                "current"
            );
            assert_eq!(
                status_a.iter().find(|c| c.id == "pictures").unwrap().state,
                "none"
            );

            // Different path sees registered-to-other status.
            let status_b = association_status_with_root(test_root, &exe_b);
            assert_eq!(
                status_b.iter().find(|c| c.id == "documents").unwrap().state,
                "other"
            );

            // Re-applying for exe_b updates path WITHOUT overwriting the original Existing.Docx backup!
            apply_associations_with_root(
                test_root,
                &exe_b,
                &["documents".to_string()],
                false,
            )
            .unwrap();

            assert_eq!(
                read_reg_sz(
                    HKEY_CURRENT_USER,
                    &format!("{test_root}\\.docx"),
                    Some(BACKUP_VALUE_NAME)
                ),
                Some("Existing.Docx".to_string())
            );
            // PDF was unchecked in the second apply, so it should have been cleaned up.
            assert_eq!(
                read_reg_sz(HKEY_CURRENT_USER, &format!("{test_root}\\.pdf"), None),
                None
            );

            // Removing all restores .docx to Existing.Docx and deletes portable ProgID.
            apply_associations_with_root(test_root, &exe_b, &[], false).unwrap();
            assert_eq!(
                read_reg_sz(HKEY_CURRENT_USER, &format!("{test_root}\\.docx"), None),
                Some("Existing.Docx".to_string())
            );
            assert_eq!(
                read_reg_sz(
                    HKEY_CURRENT_USER,
                    &format!("{test_root}\\Folio.Portable.docx\\shell\\open\\command"),
                    None
                ),
                None
            );

            delete_reg_tree(HKEY_CURRENT_USER, "Software\\FolioPortableUnitTest");
        }
    }
}

#[cfg(windows)]
pub use win_impl::*;

#[cfg(not(windows))]
mod non_win_impl {
    use super::*;

    pub fn portable_info() -> Result<PortableInfo, String> {
        Ok(PortableInfo {
            is_portable: is_portable_runtime(),
            data_dir: None,
            exe_path: None,
            categories: Vec::new(),
        })
    }

    pub fn apply_associations(_categories: Vec<String>) -> Result<PortableInfo, String> {
        Err("Portable file associations are supported on Windows only.".to_string())
    }

    pub fn remove_all_associations() -> Result<PortableInfo, String> {
        Err("Portable file associations are supported on Windows only.".to_string())
    }

    pub fn open_folder_in_explorer(_dir: &Path) -> Result<(), String> {
        Err("Opening data folder is supported on Windows only.".to_string())
    }
}

#[cfg(not(windows))]
pub use non_win_impl::*;

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;

    fn temp_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("folio-portable-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn installed_copy_keeps_the_user_data_folder() {
        let root = temp_dir("installed");
        let installed = PathBuf::from("installed-app-data");
        assert_eq!(resolve_data_dir(Some(&root), installed.clone(), false), installed);
        assert_eq!(resolve_data_dir(None, installed.clone(), false), installed);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn portable_marker_keeps_data_beside_the_executable() {
        let root = temp_dir("marker");
        std::fs::write(root.join(PORTABLE_MARKER), b"Folio portable
").unwrap();
        let installed = PathBuf::from("installed-app-data");
        assert!(detect_portable(false, Some(&root)));
        assert_eq!(resolve_data_dir(Some(&root), installed, false), root.join("data"));
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn feature_build_is_portable_without_a_marker() {
        let root = temp_dir("feature");
        let installed = PathBuf::from("installed-app-data");
        assert!(!root.join(PORTABLE_MARKER).exists());
        assert!(detect_portable(true, Some(&root)));
        assert_eq!(resolve_data_dir(Some(&root), installed.clone(), true), root.join("data"));
        // Without an executable directory there is nowhere beside it to store data.
        assert_eq!(resolve_data_dir(None, installed.clone(), true), installed);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn marker_must_be_a_file_beside_the_executable() {
        let root = temp_dir("marker-dir");
        std::fs::create_dir_all(root.join(PORTABLE_MARKER)).unwrap();
        assert!(!detect_portable(false, Some(&root)));
        assert!(!detect_portable(false, None));
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn portable_webview_dir_lives_inside_portable_data() {
        let dir = portable_webview_dir().unwrap();
        assert!(dir.ends_with(Path::new("data").join("webview")));
    }

    #[test]
    fn portable_instance_ids_differ_by_directory() {
        let (dir_a, dir_b, dir_a_upper) = if cfg!(windows) {
            (r"C:\FolioPortableA", r"C:\FolioPortableB", r"c:/folioportablea/")
        } else {
            ("/opt/FolioPortableA", "/opt/FolioPortableB", "/opt/FolioPortableA/")
        };
        let a = portable_instance_id_for_dir(Path::new(dir_a));
        let b = portable_instance_id_for_dir(Path::new(dir_b));
        let a_upper = portable_instance_id_for_dir(Path::new(dir_a_upper));
        assert_ne!(a, b);
        assert_eq!(a, a_upper);
        assert!(a.starts_with("app.folio.local.portable."));
    }

    #[test]
    fn association_categories_cover_all_supported_extensions() {
        let mut exts = HashSet::new();
        for cat in ASSOCIATION_CATEGORIES {
            for (ext, _, _) in cat.items {
                exts.insert(*ext);
            }
        }
        let expected = [
            "docx", "odt", "rtf", "txt", "md", "html", "htm", "xlsx", "csv", "tsv", "pptx", "pdf",
            "png", "jpg", "jpeg", "gif", "webp", "svg", "bmp",
        ];
        assert_eq!(exts.len(), expected.len());
        for ext in expected {
            assert!(exts.contains(ext), "Missing extension {ext}");
        }
    }

    #[test]
    fn probe_writable_creates_expected_subdirectories() {
        let base = std::env::temp_dir().join(format!("folio-probe-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        probe_writable_data_dir(&base).unwrap();
        assert!(base.join("webview").is_dir());
        assert!(!base.join(".folio-write-probe").exists());
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn resolve_arg_path_handles_relative_and_absolute() {
        let cwd = if cfg!(windows) { r"C:\Docs" } else { "/docs" };
        let rel = resolve_arg_path(cwd, "test.docx");
        assert_eq!(rel, PathBuf::from(cwd).join("test.docx"));
        let abs_str = if cfg!(windows) { r"D:\Other\file.xlsx" } else { "/other/file.xlsx" };
        let abs = resolve_arg_path(cwd, abs_str);
        assert_eq!(abs, PathBuf::from(abs_str));
        // An empty working directory leaves a relative argument untouched.
        assert_eq!(resolve_arg_path("", "test.docx"), PathBuf::from("test.docx"));
    }
}
