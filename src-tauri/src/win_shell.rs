//! Windows shell integration for File Drive:
//! - Clipboard CF_HDROP + Preferred DropEffect interop with Explorer
//! - Open with default app (ShellExecuteW) and "Open with..." dialog (SHOpenWithDialog)
//! - Create Windows .lnk shortcuts (IShellLinkW + IPersistFile)
//! - Windows Explorer context menu (IContextMenu)
//! - Recycle Bin listing, restore, open, and empty ($Recycle.Bin $I/$R parsing + SHEmptyRecycleBinW)
//! - OLE drag-out to Explorer (DoDragDrop) and drag-in from Explorer (via win_drop)

use std::path::{Path, PathBuf};
use tauri::State;

use crate::{drive, AppState};

#[derive(serde::Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ClipboardFilesInfo {
    pub paths: Vec<String>,
    pub mode: String, // "copy" | "cut" | "none"
}

#[derive(serde::Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RecycleBinItem {
    pub id: String,
    pub original_path: String,
    pub name: String,
    pub size: u64,
    pub deleted_ms: u64,
    pub directory: bool,
}

fn sanitize_shortcut_name(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty()
        || trimmed == "."
        || trimmed == ".."
        || trimmed.contains('/')
        || trimmed.contains('\\')
        || trimmed.contains(':')
        || trimmed.contains('\0')
    {
        return Err("Invalid shortcut name.".into());
    }
    if trimmed.to_ascii_lowercase().ends_with(".lnk") {
        Ok(trimmed.to_string())
    } else {
        Ok(format!("{trimmed}.lnk"))
    }
}

/// Convert Windows FILETIME (100-ns intervals since 1601-01-01) to Unix epoch milliseconds.
#[allow(dead_code)]
pub fn filetime_to_unix_ms(ft: u64) -> u64 {
    const EPOCH_DIFF_100NS: u64 = 116_444_736_000_000_000;
    if ft <= EPOCH_DIFF_100NS {
        0
    } else {
        (ft - EPOCH_DIFF_100NS) / 10_000
    }
}

/// Parse a Windows Recycle Bin `$I` metadata file (v1 Vista/7/8 or v2 Win10/11).
/// Returns `(file_size, deleted_unix_ms, original_path)`.
#[allow(dead_code)]
pub fn parse_recycle_i_file(bytes: &[u8]) -> Option<(u64, u64, String)> {
    if bytes.len() < 28 {
        return None;
    }
    let header = u64::from_le_bytes(bytes[0..8].try_into().ok()?);
    let size = u64::from_le_bytes(bytes[8..16].try_into().ok()?);
    let filetime = u64::from_le_bytes(bytes[16..24].try_into().ok()?);
    let deleted_ms = filetime_to_unix_ms(filetime);

    let utf16_slice = if header == 1 {
        // v1: fixed 520-byte (260 u16) null-terminated path starting at offset 24
        &bytes[24..]
    } else if header == 2 {
        // v2: u32 char count at offset 24..28, followed by UTF-16LE path
        let char_count = u32::from_le_bytes(bytes[24..28].try_into().ok()?) as usize;
        let max_bytes = char_count.saturating_mul(2).min(bytes.len().saturating_sub(28));
        &bytes[28..28 + max_bytes]
    } else {
        return None;
    };

    let mut units = Vec::with_capacity(utf16_slice.len() / 2);
    for chunk in utf16_slice.chunks_exact(2) {
        let code = u16::from_le_bytes([chunk[0], chunk[1]]);
        if code == 0 {
            break;
        }
        units.push(code);
    }
    if units.is_empty() {
        return None;
    }
    let original_path = String::from_utf16_lossy(&units);
    Some((size, deleted_ms, original_path))
}

#[cfg(windows)]
fn wide(value: &str) -> Vec<u16> {
    use std::os::windows::ffi::OsStrExt;
    std::ffi::OsStr::new(value)
        .encode_wide()
        .chain(std::iter::once(0))
        .collect()
}

// ---------------------------------------------------------------------------
// Clipboard interop (CF_HDROP + Preferred DropEffect)
// ---------------------------------------------------------------------------

#[cfg(windows)]
fn write_os_clipboard_files(paths: &[PathBuf], cut: bool) -> Result<(), String> {
    use std::os::windows::ffi::OsStrExt;
    use windows::core::PCWSTR;
    use windows::Win32::Foundation::{GlobalFree, HANDLE, HGLOBAL, POINT};
    use windows::Win32::System::DataExchange::{
        CloseClipboard, EmptyClipboard, OpenClipboard, RegisterClipboardFormatW, SetClipboardData,
    };
    use windows::Win32::System::Memory::{GlobalAlloc, GlobalLock, GlobalUnlock, GMEM_MOVEABLE};
    use windows::Win32::System::Ole::CF_HDROP;
    use windows::Win32::UI::Shell::DROPFILES;

    let mut utf16_paths: Vec<u16> = Vec::new();
    for p in paths {
        utf16_paths.extend(p.as_os_str().encode_wide());
        utf16_paths.push(0);
    }
    utf16_paths.push(0);

    let header_size = std::mem::size_of::<DROPFILES>();
    let total_bytes = header_size + utf16_paths.len() * 2;

    unsafe {
        OpenClipboard(None).map_err(|e| format!("Failed to open clipboard: {e}"))?;
        let res = (|| -> Result<(), String> {
            EmptyClipboard().map_err(|e| format!("Failed to empty clipboard: {e}"))?;

            let hmem: HGLOBAL = GlobalAlloc(GMEM_MOVEABLE, total_bytes)
                .map_err(|e| format!("GlobalAlloc failed: {e}"))?;
            let ptr = GlobalLock(hmem);
            if ptr.is_null() {
                let _ = GlobalFree(Some(hmem));
                return Err("GlobalLock failed.".into());
            }
            let drop_files = DROPFILES {
                pFiles: header_size as u32,
                pt: POINT { x: 0, y: 0 },
                fNC: false.into(),
                fWide: true.into(),
            };
            std::ptr::write(ptr as *mut DROPFILES, drop_files);
            let data_ptr = (ptr as *mut u8).add(header_size) as *mut u16;
            std::ptr::copy_nonoverlapping(utf16_paths.as_ptr(), data_ptr, utf16_paths.len());
            let _ = GlobalUnlock(hmem);

            if SetClipboardData(CF_HDROP.0 as u32, Some(HANDLE(hmem.0))).is_err() {
                let _ = GlobalFree(Some(hmem));
                return Err("SetClipboardData(CF_HDROP) failed.".into());
            }

            // Set Preferred DropEffect so Explorer knows copy vs cut
            let fmt_name = wide("Preferred DropEffect");
            let fmt_id = RegisterClipboardFormatW(PCWSTR(fmt_name.as_ptr()));
            if fmt_id != 0 {
                let heffect: HGLOBAL = GlobalAlloc(GMEM_MOVEABLE, 4)
                    .map_err(|e| format!("GlobalAlloc(effect) failed: {e}"))?;
                let eptr = GlobalLock(heffect);
                if !eptr.is_null() {
                    let effect_val: u32 = if cut { 2 } else { 5 }; // DROPEFFECT_MOVE=2, COPY|LINK=5
                    std::ptr::write(eptr as *mut u32, effect_val);
                    let _ = GlobalUnlock(heffect);
                    if SetClipboardData(fmt_id, Some(HANDLE(heffect.0))).is_err() {
                        let _ = GlobalFree(Some(heffect));
                    }
                } else {
                    let _ = GlobalFree(Some(heffect));
                }
            }
            Ok(())
        })();
        let _ = CloseClipboard();
        res
    }
}

#[cfg(windows)]
fn read_os_clipboard_files() -> Result<(Vec<PathBuf>, bool), String> {
    use std::os::windows::ffi::OsStringExt;
    use windows::core::PCWSTR;
    use windows::Win32::Foundation::HGLOBAL;
    use windows::Win32::System::DataExchange::{
        CloseClipboard, GetClipboardData, IsClipboardFormatAvailable, OpenClipboard,
        RegisterClipboardFormatW,
    };
    use windows::Win32::System::Memory::{GlobalLock, GlobalUnlock};
    use windows::Win32::System::Ole::CF_HDROP;
    use windows::Win32::UI::Shell::{DragQueryFileW, HDROP};

    unsafe {
        if IsClipboardFormatAvailable(CF_HDROP.0 as u32).is_err() {
            return Ok((Vec::new(), false));
        }
        OpenClipboard(None).map_err(|e| format!("Failed to open clipboard: {e}"))?;
        let res = (|| -> Result<(Vec<PathBuf>, bool), String> {
            let mut paths = Vec::new();
            if let Ok(handle) = GetClipboardData(CF_HDROP.0 as u32) {
                let hdrop = HDROP(handle.0);
                let count = DragQueryFileW(hdrop, 0xFFFF_FFFF, None);
                for index in 0..count {
                    let chars = DragQueryFileW(hdrop, index, None) as usize;
                    let mut buf = vec![0u16; chars + 1];
                    DragQueryFileW(hdrop, index, Some(&mut buf));
                    paths.push(PathBuf::from(std::ffi::OsString::from_wide(&buf[..chars])));
                }
            }

            let mut is_cut = false;
            let fmt_name = wide("Preferred DropEffect");
            let fmt_id = RegisterClipboardFormatW(PCWSTR(fmt_name.as_ptr()));
            if fmt_id != 0 {
                if let Ok(handle) = GetClipboardData(fmt_id) {
                    let hmem = HGLOBAL(handle.0);
                    let ptr = GlobalLock(hmem);
                    if !ptr.is_null() {
                        let effect = std::ptr::read_unaligned(ptr as *const u32);
                        is_cut = (effect & 2) != 0 && (effect & 1) == 0;
                        let _ = GlobalUnlock(hmem);
                    }
                }
            }
            Ok((paths, is_cut))
        })();
        let _ = CloseClipboard();
        res
    }
}

#[tauri::command]
pub fn folio_drive_clipboard_copy(
    paths: Vec<String>,
    cut: bool,
    state: State<AppState>,
) -> Result<(), String> {
    if paths.is_empty() {
        return Err("No files selected.".into());
    }
    let mut resolved = Vec::with_capacity(paths.len());
    for p in paths {
        resolved.push(drive::resolve_granted_for_state(&state, Path::new(&p))?);
    }
    #[cfg(windows)]
    {
        write_os_clipboard_files(&resolved, cut)?;
    }
    #[cfg(not(windows))]
    {
        let mut slot = state.clipboard_fallback.lock().unwrap();
        *slot = (resolved, cut);
    }
    Ok(())
}

#[tauri::command]
pub fn folio_drive_clipboard_read(state: State<AppState>) -> Result<ClipboardFilesInfo, String> {
    #[cfg(windows)]
    let (paths, is_cut) = {
        let _ = &state;
        read_os_clipboard_files()?
    };
    #[cfg(not(windows))]
    let (paths, is_cut) = state.clipboard_fallback.lock().unwrap().clone();

    if paths.is_empty() {
        return Ok(ClipboardFilesInfo {
            paths: Vec::new(),
            mode: "none".into(),
        });
    }
    Ok(ClipboardFilesInfo {
        paths: paths
            .into_iter()
            .map(|p| p.to_string_lossy().to_string())
            .collect(),
        mode: if is_cut { "cut".into() } else { "copy".into() },
    })
}

#[tauri::command]
pub fn folio_drive_clipboard_paste(
    dest_dir: String,
    collision: String,
    app: tauri::AppHandle,
    state: State<AppState>,
) -> Result<usize, String> {
    #[cfg(windows)]
    let (paths, is_cut) = read_os_clipboard_files()?;
    #[cfg(not(windows))]
    let (paths, is_cut) = state.clipboard_fallback.lock().unwrap().clone();

    let existing: Vec<PathBuf> = paths.into_iter().filter(|p| p.exists()).collect();
    if existing.is_empty() {
        return Err("Clipboard does not contain any existing files.".into());
    }
    let count = existing.len();
    drive::transfer_external_sources(&app, &state, existing, dest_dir, collision, is_cut)?;
    #[cfg(not(windows))]
    if is_cut {
        let mut slot = state.clipboard_fallback.lock().unwrap();
        slot.0.clear();
        slot.1 = false;
    }
    Ok(count)
}

// ---------------------------------------------------------------------------
// Open with default app & "Open with..." dialog
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn folio_drive_open_external(path: String, state: State<AppState>) -> Result<(), String> {
    let resolved = drive::resolve_granted_for_state(&state, Path::new(&path))?;
    #[cfg(windows)]
    {
        use windows::core::{w, PCWSTR};
        use windows::Win32::UI::Shell::ShellExecuteW;
        use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

        let target = wide(&resolved.to_string_lossy());
        let hinst = unsafe {
            ShellExecuteW(
                None,
                w!("open"),
                PCWSTR(target.as_ptr()),
                PCWSTR::null(),
                PCWSTR::null(),
                SW_SHOWNORMAL,
            )
        };
        if (hinst.0 as isize) <= 32 {
            return Err("Windows could not open that file with its default app.".into());
        }
        Ok(())
    }
    #[cfg(not(windows))]
    {
        std::process::Command::new("xdg-open")
            .arg(&resolved)
            .spawn()
            .map_err(|e| format!("Failed to open with default app: {e}"))?;
        Ok(())
    }
}

#[tauri::command]
pub fn folio_drive_open_with(
    path: String,
    window: tauri::WebviewWindow,
    state: State<AppState>,
) -> Result<(), String> {
    let resolved = drive::resolve_granted_for_state(&state, Path::new(&path))?;
    #[cfg(windows)]
    {
        use windows::core::PCWSTR;
        use windows::Win32::Foundation::HWND;
        use windows::Win32::System::Com::{CoInitializeEx, CoUninitialize, COINIT_APARTMENTTHREADED};
        use windows::Win32::UI::Shell::{
            SHOpenWithDialog, OAIF_ALLOW_REGISTRATION, OAIF_EXEC, OPENASINFO,
        };

        let hwnd_bits = window.hwnd().map(|h| h.0 as isize).unwrap_or(0);
        let path_str = resolved.to_string_lossy().to_string();
        std::thread::spawn(move || unsafe {
            let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
            let target = wide(&path_str);
            let info = OPENASINFO {
                pcszFile: PCWSTR(target.as_ptr()),
                pcszClass: PCWSTR::null(),
                oaifInFlags: OAIF_ALLOW_REGISTRATION | OAIF_EXEC,
            };
            let hwnd = if hwnd_bits != 0 {
                Some(HWND(hwnd_bits as *mut core::ffi::c_void))
            } else {
                None
            };
            let _ = SHOpenWithDialog(hwnd, &info);
            CoUninitialize();
        });
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let _ = (resolved, window);
        Err("The 'Open with...' dialog is only available on Windows.".into())
    }
}

// ---------------------------------------------------------------------------
// Create Windows .lnk shortcut
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn folio_drive_create_shortcut(
    target: String,
    dest_dir: String,
    name: String,
    description: Option<String>,
    state: State<AppState>,
) -> Result<String, String> {
    let resolved_target = drive::resolve_granted_for_state(&state, Path::new(&target))?;
    let resolved_dir = drive::resolve_granted_for_state(&state, Path::new(&dest_dir))?;
    let file_name = sanitize_shortcut_name(&name)?;
    let lnk_path = resolved_dir.join(&file_name);
    if lnk_path.exists() {
        return Err("A file with that shortcut name already exists.".into());
    }

    #[cfg(windows)]
    {
        use windows::core::{Interface, PCWSTR};
        use windows::Win32::System::Com::{
            CoCreateInstance, CoInitializeEx, CoUninitialize, IPersistFile,
            CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED,
        };
        use windows::Win32::UI::Shell::{IShellLinkW, ShellLink};

        let target_str = resolved_target.to_string_lossy().to_string();
        let work_dir = resolved_target
            .parent()
            .map(|p| p.to_string_lossy().to_string())
            .unwrap_or_default();
        let lnk_str = lnk_path.to_string_lossy().to_string();

        unsafe {
            let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
            let result = (|| -> Result<(), String> {
                let link: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER)
                    .map_err(|e| format!("Failed to create ShellLink: {e}"))?;
                let w_target = wide(&target_str);
                link.SetPath(PCWSTR(w_target.as_ptr()))
                    .map_err(|e| format!("SetPath failed: {e}"))?;
                if !work_dir.is_empty() {
                    let w_work = wide(&work_dir);
                    let _ = link.SetWorkingDirectory(PCWSTR(w_work.as_ptr()));
                }
                if let Some(desc) = description.as_deref() {
                    if !desc.trim().is_empty() {
                        let w_desc = wide(desc.trim());
                        let _ = link.SetDescription(PCWSTR(w_desc.as_ptr()));
                    }
                }
                let persist: IPersistFile = link
                    .cast()
                    .map_err(|e| format!("IPersistFile cast failed: {e}"))?;
                let w_lnk = wide(&lnk_str);
                persist
                    .Save(PCWSTR(w_lnk.as_ptr()), true)
                    .map_err(|e| format!("Failed to save shortcut: {e}"))?;
                Ok(())
            })();
            CoUninitialize();
            result?;
        }
        Ok(lnk_str)
    }
    #[cfg(not(windows))]
    {
        let _ = (resolved_target, description, lnk_path);
        Err("Creating Windows .lnk shortcuts is only available on Windows.".into())
    }
}

// ---------------------------------------------------------------------------
// Windows Explorer context menu (IContextMenu)
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn folio_drive_shell_context_menu(
    paths: Vec<String>,
    window: tauri::WebviewWindow,
    state: State<AppState>,
) -> Result<(), String> {
    if paths.is_empty() {
        return Err("No file selected.".into());
    }
    let resolved = drive::resolve_granted_for_state(&state, Path::new(&paths[0]))?;
    #[cfg(windows)]
    {
        use windows::core::{PCSTR, PCWSTR};
        use windows::Win32::Foundation::{HWND, POINT};
        use windows::Win32::System::Com::{
            CoInitializeEx, CoTaskMemFree, CoUninitialize, COINIT_APARTMENTTHREADED,
        };
        use windows::Win32::UI::Shell::Common::ITEMIDLIST;
        use windows::Win32::UI::Shell::{
            IContextMenu, IShellFolder, SHBindToParent, SHParseDisplayName, CMINVOKECOMMANDINFO,
            CMF_NORMAL,
        };
        use windows::Win32::UI::WindowsAndMessaging::{
            CreatePopupMenu, DestroyMenu, GetCursorPos, SetForegroundWindow, TrackPopupMenuEx,
            SW_SHOWNORMAL, TPM_RETURNCMD, TPM_RIGHTBUTTON,
        };

        let hwnd_bits = window.hwnd().map(|h| h.0 as isize).unwrap_or(0);
        let path_str = resolved.to_string_lossy().to_string();

        std::thread::spawn(move || unsafe {
            let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
            let hwnd = HWND(hwnd_bits as *mut core::ffi::c_void);
            let w_path = wide(&path_str);
            let mut full_pidl: *mut ITEMIDLIST = std::ptr::null_mut();
            if SHParseDisplayName(PCWSTR(w_path.as_ptr()), None, &mut full_pidl, 0, None).is_ok()
                && !full_pidl.is_null()
            {
                let mut child_pidl: *mut ITEMIDLIST = std::ptr::null_mut();
                if let Ok(folder) =
                    SHBindToParent::<IShellFolder>(full_pidl, Some(&mut child_pidl))
                {
                    let apidl = [child_pidl as *const ITEMIDLIST];
                    let ctx: Result<IContextMenu, _> =
                        folder.GetUIObjectOf(hwnd, &apidl, None);
                    if let Ok(ctx_menu) = ctx {
                        if let Ok(hmenu) = CreatePopupMenu() {
                            if ctx_menu
                                .QueryContextMenu(hmenu, 0, 1, 0x7FFF, CMF_NORMAL)
                                .is_ok()
                            {
                                let mut pt = POINT { x: 0, y: 0 };
                                let _ = GetCursorPos(&mut pt);
                                let _ = SetForegroundWindow(hwnd);
                                let cmd = TrackPopupMenuEx(
                                    hmenu,
                                    (TPM_RETURNCMD | TPM_RIGHTBUTTON).0,
                                    pt.x,
                                    pt.y,
                                    hwnd,
                                    None,
                                );
                                if cmd.as_bool() && cmd.0 > 0 {
                                    let verb_id = (cmd.0 as usize) - 1;
                                    let ici = CMINVOKECOMMANDINFO {
                                        cbSize: std::mem::size_of::<CMINVOKECOMMANDINFO>() as u32,
                                        fMask: 0,
                                        hwnd,
                                        lpVerb: PCSTR(verb_id as *const u8),
                                        lpParameters: PCSTR::null(),
                                        lpDirectory: PCSTR::null(),
                                        nShow: SW_SHOWNORMAL.0,
                                        dwHotKey: 0,
                                        hIcon: Default::default(),
                                    };
                                    let _ = ctx_menu.InvokeCommand(&ici);
                                }
                            }
                            let _ = DestroyMenu(hmenu);
                        }
                    }
                }
                CoTaskMemFree(Some(full_pidl as *const core::ffi::c_void));
            }
            CoUninitialize();
        });
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let _ = (resolved, window);
        Err("Windows Explorer context menu is only available on Windows.".into())
    }
}

// ---------------------------------------------------------------------------
// Recycle Bin browsing, restore, open, empty
// ---------------------------------------------------------------------------

#[cfg(windows)]
fn collect_windows_recycle_items() -> Vec<RecycleBinItem> {
    use windows::core::PCWSTR;
    use windows::Win32::Storage::FileSystem::{GetDriveTypeW, GetLogicalDrives};

    let mut items = Vec::new();
    let mask = unsafe { GetLogicalDrives() };
    for index in 0..26u32 {
        if mask & (1 << index) == 0 {
            continue;
        }
        let letter = (b'A' + index as u8) as char;
        let root = format!("{letter}:\\");
        let w_root = wide(&root);
        let kind = unsafe { GetDriveTypeW(PCWSTR(w_root.as_ptr())) };
        if kind != 2 && kind != 3 {
            continue;
        }
        let bin_dir = PathBuf::from(format!("{letter}:\\$Recycle.Bin"));
        let Ok(sid_dirs) = std::fs::read_dir(&bin_dir) else {
            continue;
        };
        for sid_entry in sid_dirs.flatten() {
            let sid_path = sid_entry.path();
            if !sid_path.is_dir() {
                continue;
            }
            let Ok(entries) = std::fs::read_dir(&sid_path) else {
                continue;
            };
            for entry in entries.flatten() {
                let fname = entry.file_name().to_string_lossy().to_string();
                if !fname.starts_with("$I") {
                    continue;
                }
                let suffix = &fname[2..];
                let r_path = sid_path.join(format!("$R{suffix}"));
                if !r_path.exists() {
                    continue;
                }
                let Ok(bytes) = std::fs::read(entry.path()) else {
                    continue;
                };
                let Some((size, deleted_ms, original_path)) = parse_recycle_i_file(&bytes) else {
                    continue;
                };
                let name = Path::new(&original_path)
                    .file_name()
                    .map(|n| n.to_string_lossy().to_string())
                    .unwrap_or_else(|| original_path.clone());
                let directory = r_path.is_dir();
                items.push(RecycleBinItem {
                    id: entry.path().to_string_lossy().to_string(),
                    original_path,
                    name,
                    size,
                    deleted_ms,
                    directory,
                });
            }
        }
    }
    items.sort_by(|a, b| b.deleted_ms.cmp(&a.deleted_ms));
    items
}

#[tauri::command]
pub fn folio_drive_recycle_list() -> Result<Vec<RecycleBinItem>, String> {
    #[cfg(windows)]
    {
        Ok(collect_windows_recycle_items())
    }
    #[cfg(not(windows))]
    {
        Ok(Vec::new())
    }
}

#[tauri::command]
pub fn folio_drive_recycle_restore(ids: Vec<String>) -> Result<usize, String> {
    if ids.is_empty() {
        return Ok(0);
    }
    #[cfg(windows)]
    {
        let mut restored = 0usize;
        for id in ids {
            let i_path = PathBuf::from(&id);
            let Some(fname) = i_path.file_name().and_then(|n| n.to_str()) else {
                continue;
            };
            if !fname.starts_with("$I") {
                continue;
            }
            let Some(parent) = i_path.parent() else {
                continue;
            };
            let r_path = parent.join(format!("$R{}", &fname[2..]));
            if !r_path.exists() {
                continue;
            }
            let bytes = std::fs::read(&i_path).map_err(|e| format!("Cannot read metadata: {e}"))?;
            let Some((_size, _deleted, original)) = parse_recycle_i_file(&bytes) else {
                continue;
            };
            let mut dest = PathBuf::from(&original);
            if let Some(dest_parent) = dest.parent() {
                std::fs::create_dir_all(dest_parent)
                    .map_err(|e| format!("Cannot create parent folder: {e}"))?;
            }
            if dest.exists() {
                let stem = dest
                    .file_stem()
                    .map(|s| s.to_string_lossy().to_string())
                    .unwrap_or_else(|| "restored".into());
                let ext = dest
                    .extension()
                    .map(|e| format!(".{}", e.to_string_lossy()))
                    .unwrap_or_default();
                let mut n = 1u32;
                loop {
                    let candidate = dest
                        .parent()
                        .unwrap_or_else(|| Path::new("."))
                        .join(format!("{stem} (restored {n}){ext}"));
                    if !candidate.exists() {
                        dest = candidate;
                        break;
                    }
                    n += 1;
                }
            }
            std::fs::rename(&r_path, &dest)
                .map_err(|e| format!("Failed to restore '{}': {e}", original))?;
            let _ = std::fs::remove_file(&i_path);
            restored += 1;
        }
        Ok(restored)
    }
    #[cfg(not(windows))]
    {
        let _ = ids;
        Err("Recycle Bin restore is only available on Windows.".into())
    }
}

#[tauri::command]
pub fn folio_drive_recycle_empty(window: tauri::WebviewWindow) -> Result<(), String> {
    #[cfg(windows)]
    {
        use windows::core::PCWSTR;
        use windows::Win32::Foundation::HWND;
        use windows::Win32::UI::Shell::{
            SHEmptyRecycleBinW, SHERB_NOCONFIRMATION, SHERB_NOPROGRESSUI, SHERB_NOSOUND,
        };

        let hwnd = window
            .hwnd()
            .ok()
            .map(|h| HWND(h.0 as *mut core::ffi::c_void));
        unsafe {
            SHEmptyRecycleBinW(
                hwnd,
                PCWSTR::null(),
                SHERB_NOCONFIRMATION | SHERB_NOPROGRESSUI | SHERB_NOSOUND,
            )
            .map_err(|e| format!("Failed to empty Recycle Bin: {e}"))?;
        }
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let _ = window;
        Err("Emptying the Recycle Bin is only available on Windows.".into())
    }
}

#[tauri::command]
pub fn folio_drive_recycle_open() -> Result<(), String> {
    #[cfg(windows)]
    {
        use windows::core::{w, PCWSTR};
        use windows::Win32::UI::Shell::ShellExecuteW;
        use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

        let hinst = unsafe {
            ShellExecuteW(
                None,
                w!("open"),
                w!("shell:RecycleBinFolder"),
                PCWSTR::null(),
                PCWSTR::null(),
                SW_SHOWNORMAL,
            )
        };
        if (hinst.0 as isize) <= 32 {
            return Err("Could not open Windows Recycle Bin.".into());
        }
        Ok(())
    }
    #[cfg(not(windows))]
    {
        Err("Opening Windows Recycle Bin is only available on Windows.".into())
    }
}

// ---------------------------------------------------------------------------
// Drag-in from Explorer (via win_drop) & OLE Drag-out to Explorer
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn folio_drive_set_drop_active(active: bool) {
    #[cfg(windows)]
    crate::win_drop::set_drive_drop_active(active);
    #[cfg(not(windows))]
    let _ = active;
}

#[tauri::command]
pub fn folio_drive_copy_dropped(
    paths: Vec<String>,
    dest_dir: String,
    collision: String,
    app: tauri::AppHandle,
    state: State<AppState>,
) -> Result<usize, String> {
    let allowed_dropped = state.last_dropped_paths.lock().unwrap().clone();
    let mut verified = Vec::new();
    for p in paths {
        let pb = PathBuf::from(&p);
        if allowed_dropped.contains(&pb) && pb.exists() {
            verified.push(pb);
        }
    }
    if verified.is_empty() {
        return Err("No verified dropped files to copy.".into());
    }
    let count = verified.len();
    drive::transfer_external_sources(&app, &state, verified, dest_dir, collision, false)?;
    Ok(count)
}

#[cfg(windows)]
mod ole_drag {
    use std::sync::atomic::{AtomicU32, Ordering};
    use windows::Win32::Foundation::{
        DRAGDROP_S_CANCEL, DRAGDROP_S_DROP, DRAGDROP_S_USEDEFAULTCURSORS, E_NOINTERFACE,
        E_POINTER, S_OK,
    };
    use windows::Win32::System::Ole::{IDropSource, IDropSource_Vtbl, DROPEFFECT};
    use windows::Win32::System::SystemServices::{MK_LBUTTON, MODIFIERKEYS_FLAGS};
    use windows_core::{Interface, IUnknown_Vtbl, BOOL, HRESULT};

    #[repr(C)]
    struct SimpleDropSource {
        vtbl: *const IDropSource_Vtbl,
        refs: AtomicU32,
    }

    pub fn create_drop_source() -> IDropSource {
        let boxed = Box::new(SimpleDropSource {
            vtbl: &DROP_SOURCE_VTBL,
            refs: AtomicU32::new(1),
        });
        let ptr = Box::into_raw(boxed);
        unsafe { <IDropSource as Interface>::from_raw(ptr as *mut core::ffi::c_void) }
    }

    static DROP_SOURCE_VTBL: IDropSource_Vtbl = IDropSource_Vtbl {
        base__: IUnknown_Vtbl {
            QueryInterface: ds_query,
            AddRef: ds_add_ref,
            Release: ds_release,
        },
        QueryContinueDrag: ds_query_continue,
        GiveFeedback: ds_give_feedback,
    };

    unsafe extern "system" fn ds_query(
        this: *mut core::ffi::c_void,
        iid: *const windows_core::GUID,
        out: *mut *mut core::ffi::c_void,
    ) -> HRESULT {
        if iid.is_null() || out.is_null() {
            return E_POINTER;
        }
        let iid = unsafe { *iid };
        if iid == <IDropSource as Interface>::IID || iid == <windows_core::IUnknown as Interface>::IID {
            unsafe {
                *out = this;
                ds_add_ref(this);
            }
            return S_OK;
        }
        unsafe {
            *out = std::ptr::null_mut();
        }
        E_NOINTERFACE
    }

    unsafe extern "system" fn ds_add_ref(this: *mut core::ffi::c_void) -> u32 {
        let src = this as *const SimpleDropSource;
        unsafe { (*src).refs.fetch_add(1, Ordering::Relaxed) + 1 }
    }

    unsafe extern "system" fn ds_release(this: *mut core::ffi::c_void) -> u32 {
        let src = this as *mut SimpleDropSource;
        let left = unsafe { (*src).refs.fetch_sub(1, Ordering::Release) - 1 };
        if left == 0 {
            std::sync::atomic::fence(Ordering::Acquire);
            unsafe {
                drop(Box::from_raw(src));
            }
        }
        left
    }

    unsafe extern "system" fn ds_query_continue(
        _this: *mut core::ffi::c_void,
        escape_pressed: BOOL,
        key_state: MODIFIERKEYS_FLAGS,
    ) -> HRESULT {
        if escape_pressed.as_bool() {
            return DRAGDROP_S_CANCEL;
        }
        if (key_state.0 & MK_LBUTTON.0) == 0 {
            return DRAGDROP_S_DROP;
        }
        S_OK
    }

    unsafe extern "system" fn ds_give_feedback(
        _this: *mut core::ffi::c_void,
        _effect: DROPEFFECT,
    ) -> HRESULT {
        DRAGDROP_S_USEDEFAULTCURSORS
    }
}

#[tauri::command]
pub fn folio_drive_start_drag_out(
    paths: Vec<String>,
    state: State<AppState>,
) -> Result<String, String> {
    if paths.is_empty() {
        return Err("No files selected to drag.".into());
    }
    let mut resolved = Vec::with_capacity(paths.len());
    for p in paths {
        resolved.push(drive::resolve_granted_for_state(&state, Path::new(&p))?);
    }
    #[cfg(windows)]
    {
        use windows::core::PCWSTR;
        use windows::Win32::System::Com::{
            CoTaskMemFree, IDataObject,
        };
        use windows::Win32::System::Ole::{
            DoDragDrop, OleInitialize, OleUninitialize, DROPEFFECT_COPY,
            DROPEFFECT_MOVE, DROPEFFECT_NONE,
        };
        use windows::Win32::UI::Shell::Common::ITEMIDLIST;
        use windows::Win32::Foundation::HWND;
        use windows::Win32::UI::Shell::{IShellFolder, SHBindToParent, SHParseDisplayName};

        let first = resolved[0].to_string_lossy().to_string();
        let w_first = wide(&first);
        unsafe {
            let _ = OleInitialize(None);
            let outcome = (|| -> Result<String, String> {
                let mut full_pidl: *mut ITEMIDLIST = std::ptr::null_mut();
                SHParseDisplayName(PCWSTR(w_first.as_ptr()), None, &mut full_pidl, 0, None)
                    .map_err(|e| format!("SHParseDisplayName failed: {e}"))?;
                if full_pidl.is_null() {
                    return Err("Could not resolve shell item.".into());
                }
                let mut child_pidl: *mut ITEMIDLIST = std::ptr::null_mut();
                let folder = SHBindToParent::<IShellFolder>(full_pidl, Some(&mut child_pidl))
                    .map_err(|e| {
                        CoTaskMemFree(Some(full_pidl as *const core::ffi::c_void));
                        format!("SHBindToParent failed: {e}")
                    })?;
                let apidl = [child_pidl as *const ITEMIDLIST];
                let data_obj: IDataObject = folder
                    .GetUIObjectOf(HWND::default(), &apidl, None)
                    .map_err(|e| {
                        CoTaskMemFree(Some(full_pidl as *const core::ffi::c_void));
                        format!("GetUIObjectOf(IDataObject) failed: {e}")
                    })?;
                let drop_source = ole_drag::create_drop_source();
                let mut effect = DROPEFFECT_NONE;
                let _ = DoDragDrop(
                    &data_obj,
                    &drop_source,
                    DROPEFFECT_COPY | DROPEFFECT_MOVE,
                    &mut effect,
                );
                CoTaskMemFree(Some(full_pidl as *const core::ffi::c_void));
                if (effect.0 & DROPEFFECT_MOVE.0) != 0 {
                    Ok("move".into())
                } else if (effect.0 & DROPEFFECT_COPY.0) != 0 {
                    Ok("copy".into())
                } else {
                    Ok("none".into())
                }
            })();
            OleUninitialize();
            outcome
        }
    }
    #[cfg(not(windows))]
    {
        let _ = resolved;
        Err("Native OLE drag-out to Explorer is only available on Windows.".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitize_shortcut_name_rules() {
        assert_eq!(sanitize_shortcut_name("report").unwrap(), "report.lnk");
        assert_eq!(sanitize_shortcut_name("report.LNK").unwrap(), "report.LNK");
        assert!(sanitize_shortcut_name("").is_err());
        assert!(sanitize_shortcut_name("..").is_err());
        assert!(sanitize_shortcut_name("a/b").is_err());
        assert!(sanitize_shortcut_name("a\\b").is_err());
    }

    #[test]
    fn parse_recycle_i_v2_file() {
        // Header v2 = 2, size = 4096, FILETIME for 2026-01-01T00:00:00Z
        let unix_ms: u64 = 1_767_225_600_000;
        let ft = unix_ms * 10_000 + 116_444_736_000_000_000;
        let orig = "C:\\Users\\sasha\\Desktop\\notes.docx";
        let utf16: Vec<u16> = orig.encode_utf16().chain(std::iter::once(0)).collect();
        let mut buf = Vec::new();
        buf.extend_from_slice(&2u64.to_le_bytes());
        buf.extend_from_slice(&4096u64.to_le_bytes());
        buf.extend_from_slice(&ft.to_le_bytes());
        buf.extend_from_slice(&(utf16.len() as u32).to_le_bytes());
        for u in utf16 {
            buf.extend_from_slice(&u.to_le_bytes());
        }
        let (size, del_ms, path) = parse_recycle_i_file(&buf).expect("should parse v2");
        assert_eq!(size, 4096);
        assert_eq!(del_ms, unix_ms);
        assert_eq!(path, orig);
    }

    #[test]
    fn parse_recycle_i_v1_file() {
        let unix_ms: u64 = 1_700_000_000_000;
        let ft = unix_ms * 10_000 + 116_444_736_000_000_000;
        let orig = "D:\\archive\\old.txt";
        let mut buf = vec![0u8; 544];
        buf[0..8].copy_from_slice(&1u64.to_le_bytes());
        buf[8..16].copy_from_slice(&123u64.to_le_bytes());
        buf[16..24].copy_from_slice(&ft.to_le_bytes());
        let mut offset = 24;
        for u in orig.encode_utf16() {
            buf[offset..offset + 2].copy_from_slice(&u.to_le_bytes());
            offset += 2;
        }
        let (size, del_ms, path) = parse_recycle_i_file(&buf).expect("should parse v1");
        assert_eq!(size, 123);
        assert_eq!(del_ms, unix_ms);
        assert_eq!(path, orig);
    }
}
