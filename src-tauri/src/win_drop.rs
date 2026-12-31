//! A file dropped on the Home window is opened in Folio.
//!
//! The window under the cursor belongs to the WebView2 browser process. A drop
//! target that answers `IMarshal` with the free-threaded marshaler never receives
//! that process's `DragEnter`. This target returns `E_NOINTERFACE` for every
//! interface except `IUnknown` and `IDropTarget`, so OLE uses the standard proxy,
//! and it is registered on the page window as well as the host window.

use std::cell::RefCell;
use std::os::windows::ffi::OsStringExt;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicIsize, AtomicU32, Ordering};
use std::sync::OnceLock;

use tauri::{Emitter, Manager};
use webview2_com::Microsoft::Web::WebView2::Win32::{
    ICoreWebView2Controller4, ICoreWebView2NavigationStartingEventArgs,
    ICoreWebView2NewWindowRequestedEventArgs, ICoreWebView2_4,
};
use webview2_com::{
    DownloadStartingEventHandler, NavigationStartingEventHandler, NewWindowRequestedEventHandler,
};
use windows::Win32::Foundation::{
    E_NOINTERFACE, E_POINTER, HWND, LPARAM, LRESULT, POINTL, S_OK, WPARAM,
};
use windows::Win32::System::Com::{
    IDataObject, DVASPECT_CONTENT, FORMATETC, TYMED_HGLOBAL,
};
use windows::Win32::System::Ole::{
    IDropTarget, IDropTarget_Vtbl, RegisterDragDrop, ReleaseStgMedium, RevokeDragDrop, CF_HDROP,
    DROPEFFECT, DROPEFFECT_COPY, DROPEFFECT_NONE,
};
use windows::Win32::System::SystemServices::MODIFIERKEYS_FLAGS;
use windows::Win32::UI::Shell::{DragAcceptFiles, DragFinish, DragQueryFileW, HDROP};
use windows::Win32::UI::WindowsAndMessaging::{
    CallWindowProcW, EnumChildWindows, GetWindowThreadProcessId, SetWindowLongPtrW, GWLP_WNDPROC,
    WM_DROPFILES, WNDPROC,
};
use windows_core::{Interface, IUnknown_Vtbl, PWSTR};

use crate::AppState;

static APP: OnceLock<tauri::AppHandle> = OnceLock::new();
static PREVIOUS_PROC: AtomicIsize = AtomicIsize::new(0);
static ROOT: AtomicIsize = AtomicIsize::new(0);
static DRIVE_DROP_ACTIVE: AtomicBool = AtomicBool::new(false);

pub fn set_drive_drop_active(active: bool) {
    DRIVE_DROP_ACTIVE.store(active, Ordering::Relaxed);
}

thread_local! {
    static TARGETS: RefCell<Vec<IDropTarget>> = const { RefCell::new(Vec::new()) };
}

pub fn install(app: &tauri::AppHandle) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    let Ok(root) = window.hwnd() else {
        return;
    };
    let root_bits = root.0 as isize;
    let _ = APP.set(app.clone());
    let app_for_view = app.clone();
    let _ = window.with_webview(move |webview| {
        let root = HWND(root_bits as *mut core::ffi::c_void);
        let controller = webview.controller();
        unsafe {
            if let Ok(drop_controller) = controller.cast::<ICoreWebView2Controller4>() {
                let _ = drop_controller.SetAllowExternalDrop(true);
            }
        }
        if let Ok(core) = unsafe { controller.CoreWebView2() } {
            install_handlers(&app_for_view, &core);
        }
        // A target registered by the host sits on the browser windows and refuses
        // the drag before the page can take it.
        revoke_tree(root);
        unsafe {
            if let Ok(drop_controller) = controller.cast::<ICoreWebView2Controller4>() {
                let _ = drop_controller.SetAllowExternalDrop(true);
            }
        }
        ROOT.store(root_bits, Ordering::Relaxed);
        accept_owned(root);
        register_tree(root);
    });
}

fn install_handlers(
    app: &tauri::AppHandle,
    core: &webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2,
) {
    let navigating = app.clone();
    let mut navigation_token = 0i64;
    let navigation_handler = NavigationStartingEventHandler::create(Box::new(move |_, args| {
        let Some(args) = args else {
            return Ok(());
        };
        if let Some(path) = navigation_file(&args) {
            let _ = unsafe { args.SetCancel(true) };
            open_dropped(&navigating, path);
        }
        Ok(())
    }));
    let _ = unsafe { core.add_NavigationStarting(&navigation_handler, &mut navigation_token) };

    let new_window = app.clone();
    let mut window_token = 0i64;
    let window_handler = NewWindowRequestedEventHandler::create(Box::new(move |_, args| {
        let Some(args) = args else {
            return Ok(());
        };
        if let Some(path) = new_window_file(&args) {
            let _ = unsafe { args.SetHandled(true) };
            open_dropped(&new_window, path);
        }
        Ok(())
    }));
    let _ = unsafe { core.add_NewWindowRequested(&window_handler, &mut window_token) };

    let downloading = app.clone();
    if let Ok(core4) = core.cast::<ICoreWebView2_4>() {
        let mut download_token = 0i64;
        let download_handler = DownloadStartingEventHandler::create(Box::new(move |_, args| {
            let Some(args) = args else {
                return Ok(());
            };
            let Ok(operation) = (unsafe { args.DownloadOperation() }) else {
                return Ok(());
            };
            let mut raw = PWSTR::null();
            if unsafe { operation.Uri(&mut raw) }.is_err() {
                return Ok(());
            }
            let uri = webview2_com::take_pwstr(raw);
            if let Some(path) = file_uri_to_path(&uri) {
                let _ = unsafe { args.SetCancel(true) };
                let _ = unsafe { args.SetHandled(true) };
                open_dropped(&downloading, path);
            }
            Ok(())
        }));
        let _ = unsafe { core4.add_DownloadStarting(&download_handler, &mut download_token) };
    }
}

fn revoke_tree(root: HWND) {
    unsafe {
        let _ = RevokeDragDrop(root);
        let _ = EnumChildWindows(Some(root), Some(revoke_child), LPARAM(0));
    }
}

unsafe extern "system" fn revoke_child(hwnd: HWND, _lparam: LPARAM) -> windows_core::BOOL {
    let _ = RevokeDragDrop(hwnd);
    true.into()
}

fn accept_owned(root: HWND) {
    let mut host_pid = 0u32;
    unsafe { GetWindowThreadProcessId(root, Some(&mut host_pid)) };
    accept_if_owned(root, host_pid);
    let bits = host_pid as isize;
    unsafe {
        let _ = EnumChildWindows(Some(root), Some(accept_child), LPARAM(bits));
    }
    let previous = unsafe {
        SetWindowLongPtrW(root, GWLP_WNDPROC, drop_proc as *const () as usize as isize)
    };
    if previous != 0 {
        PREVIOUS_PROC.store(previous, Ordering::Relaxed);
    }
}

unsafe extern "system" fn accept_child(hwnd: HWND, lparam: LPARAM) -> windows_core::BOOL {
    accept_if_owned(hwnd, lparam.0 as u32);
    true.into()
}

fn accept_if_owned(hwnd: HWND, host_pid: u32) {
    let mut pid = 0u32;
    unsafe { GetWindowThreadProcessId(hwnd, Some(&mut pid)) };
    if pid == host_pid {
        unsafe { DragAcceptFiles(hwnd, true) };
    }
}

unsafe extern "system" fn drop_proc(hwnd: HWND, msg: u32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    if msg == WM_DROPFILES {
        let hdrop = HDROP(wparam.0 as *mut core::ffi::c_void);
        let paths = paths_from_hdrop(hdrop);
        unsafe { DragFinish(hdrop) };
        deliver(paths);
        return LRESULT(0);
    }
    let previous = PREVIOUS_PROC.load(Ordering::Relaxed);
    if previous == 0 {
        return LRESULT(0);
    }
    let proc = unsafe { std::mem::transmute::<isize, WNDPROC>(previous) };
    unsafe { CallWindowProcW(proc, hwnd, msg, wparam, lparam) }
}

fn paths_from_hdrop(hdrop: HDROP) -> Vec<PathBuf> {
    let mut paths = Vec::new();
    unsafe {
        let count = DragQueryFileW(hdrop, 0xFFFFFFFF, None);
        for index in 0..count {
            let chars = DragQueryFileW(hdrop, index, None) as usize;
            let mut buf = vec![0u16; chars + 1];
            DragQueryFileW(hdrop, index, Some(&mut buf));
            paths.push(PathBuf::from(std::ffi::OsString::from_wide(&buf[..chars])));
        }
    }
    paths
}

fn register_tree(root: HWND) {
    let Some(app) = APP.get() else {
        return;
    };
    let target = RawDrop::create(app.clone());
    register_on(root, &target);
    unsafe {
        let _ = EnumChildWindows(
            Some(root),
            Some(register_child),
            LPARAM(&target as *const IDropTarget as isize),
        );
    }
    TARGETS.with(|slot| slot.borrow_mut().push(target));
}

fn register_on(hwnd: HWND, target: &IDropTarget) {
    unsafe {
        let _ = RevokeDragDrop(hwnd);
        let _ = RegisterDragDrop(hwnd, target);
    }
}

unsafe extern "system" fn register_child(hwnd: HWND, lparam: LPARAM) -> windows_core::BOOL {
    let target = unsafe { &*(lparam.0 as *const IDropTarget) };
    register_on(hwnd, target);
    true.into()
}

#[repr(C)]
struct RawDrop {
    vtbl: *const IDropTarget_Vtbl,
    refs: AtomicU32,
    app: tauri::AppHandle,
    hot: AtomicBool,
}

impl RawDrop {
    fn create(app: tauri::AppHandle) -> IDropTarget {
        let boxed = Box::new(RawDrop {
            vtbl: &RAW_DROP_VTBL,
            refs: AtomicU32::new(1),
            app,
            hot: AtomicBool::new(false),
        });
        let ptr = Box::into_raw(boxed);
        unsafe { <IDropTarget as Interface>::from_raw(ptr as *mut core::ffi::c_void) }
    }
}

static RAW_DROP_VTBL: IDropTarget_Vtbl = IDropTarget_Vtbl {
    base__: IUnknown_Vtbl {
        QueryInterface: raw_query,
        AddRef: raw_add_ref,
        Release: raw_release,
    },
    DragEnter: raw_enter,
    DragOver: raw_over,
    DragLeave: raw_leave,
    Drop: raw_drop,
};

unsafe extern "system" fn raw_query(
    this: *mut core::ffi::c_void,
    iid: *const windows_core::GUID,
    out: *mut *mut core::ffi::c_void,
) -> windows_core::HRESULT {
    if iid.is_null() || out.is_null() {
        return E_POINTER;
    }
    let iid = unsafe { *iid };
    let known = iid == <IDropTarget as Interface>::IID || iid == <windows_core::IUnknown as Interface>::IID;
    if known {
        unsafe {
            *out = this;
            raw_add_ref(this);
        }
        return S_OK;
    }
    unsafe {
        *out = std::ptr::null_mut();
    }
    E_NOINTERFACE
}

unsafe extern "system" fn raw_add_ref(this: *mut core::ffi::c_void) -> u32 {
    let target = this as *const RawDrop;
    unsafe { (*target).refs.fetch_add(1, Ordering::Relaxed) + 1 }
}

unsafe extern "system" fn raw_release(this: *mut core::ffi::c_void) -> u32 {
    let target = this as *mut RawDrop;
    let left = unsafe { (*target).refs.fetch_sub(1, Ordering::Release) - 1 };
    if left == 0 {
        std::sync::atomic::fence(Ordering::Acquire);
        unsafe {
            drop(Box::from_raw(target));
        }
    }
    left
}

unsafe extern "system" fn raw_enter(
    this: *mut core::ffi::c_void,
    _data: *mut core::ffi::c_void,
    _key_state: MODIFIERKEYS_FLAGS,
    _point: POINTL,
    effect: *mut DROPEFFECT,
) -> windows_core::HRESULT {
    let target = this as *const RawDrop;
    unsafe { (*target).hot.store(true, Ordering::Relaxed) };
    write_effect(effect, DROPEFFECT_COPY);
    S_OK
}

unsafe extern "system" fn raw_over(
    this: *mut core::ffi::c_void,
    _key_state: MODIFIERKEYS_FLAGS,
    _point: POINTL,
    effect: *mut DROPEFFECT,
) -> windows_core::HRESULT {
    let target = this as *const RawDrop;
    let effect_value = if unsafe { (*target).hot.load(Ordering::Relaxed) } {
        DROPEFFECT_COPY
    } else {
        DROPEFFECT_NONE
    };
    write_effect(effect, effect_value);
    S_OK
}

unsafe extern "system" fn raw_leave(this: *mut core::ffi::c_void) -> windows_core::HRESULT {
    let target = this as *const RawDrop;
    unsafe { (*target).hot.store(false, Ordering::Relaxed) };
    S_OK
}

unsafe extern "system" fn raw_drop(
    this: *mut core::ffi::c_void,
    data: *mut core::ffi::c_void,
    _key_state: MODIFIERKEYS_FLAGS,
    _point: POINTL,
    effect: *mut DROPEFFECT,
) -> windows_core::HRESULT {
    let target = this as *mut RawDrop;
    unsafe { (*target).hot.store(false, Ordering::Relaxed) };
    let paths = if data.is_null() {
        Vec::new()
    } else {
        unsafe {
            <IDataObject as Interface>::from_raw_borrowed(&data)
                .map(read_hdrop_paths)
                .unwrap_or_default()
        }
    };
    let drive_mode = DRIVE_DROP_ACTIVE.load(Ordering::Relaxed);
    let accepted: Vec<PathBuf> = if drive_mode {
        paths.into_iter().filter(|path| path.exists()).collect()
    } else {
        paths.into_iter().filter(|path| path.is_file()).collect()
    };
    write_effect(
        effect,
        if accepted.is_empty() {
            DROPEFFECT_NONE
        } else {
            DROPEFFECT_COPY
        },
    );
    if !accepted.is_empty() {
        let app = unsafe { (*target).app.clone() };
        std::thread::spawn(move || {
            if drive_mode {
                deliver_drive_drop(&app, accepted);
            } else {
                for path in accepted {
                    open_dropped(&app, path);
                }
            }
        });
    }
    S_OK
}

fn write_effect(effect: *mut DROPEFFECT, value: DROPEFFECT) {
    if !effect.is_null() {
        unsafe { *effect = value };
    }
}

fn hdrop_format() -> FORMATETC {
    FORMATETC {
        cfFormat: CF_HDROP.0,
        ptd: std::ptr::null_mut(),
        dwAspect: DVASPECT_CONTENT.0,
        lindex: -1,
        tymed: TYMED_HGLOBAL.0 as u32,
    }
}

fn read_hdrop_paths(data: &IDataObject) -> Vec<PathBuf> {
    let mut medium = match unsafe { data.GetData(&hdrop_format()) } {
        Ok(medium) => medium,
        Err(_) => return Vec::new(),
    };
    let hglobal = unsafe { medium.u.hGlobal };
    let paths = if hglobal.0.is_null() {
        Vec::new()
    } else {
        paths_from_hdrop(HDROP(hglobal.0))
    };
    unsafe { ReleaseStgMedium(&mut medium) };
    paths
}

fn deliver(paths: Vec<PathBuf>) {
    let Some(app) = APP.get().cloned() else {
        return;
    };
    let drive_mode = DRIVE_DROP_ACTIVE.load(Ordering::Relaxed);
    std::thread::spawn(move || {
        if drive_mode {
            let existing: Vec<PathBuf> = paths.into_iter().filter(|p| p.exists()).collect();
            if !existing.is_empty() {
                deliver_drive_drop(&app, existing);
            }
        } else {
            for path in paths {
                open_dropped(&app, path);
            }
        }
    });
}

fn deliver_drive_drop(app: &tauri::AppHandle, paths: Vec<PathBuf>) {
    {
        let state = app.state::<AppState>();
        let mut slot = state.last_dropped_paths.lock().unwrap();
        slot.clear();
        for p in &paths {
            slot.insert(p.clone());
        }
    }
    let path_strings: Vec<String> = paths
        .into_iter()
        .map(|p| p.to_string_lossy().to_string())
        .collect();
    let emit_app = app.clone();
    let _ = app.clone().run_on_main_thread(move || {
        let Some(window) = emit_app.get_webview_window("main") else {
            return;
        };
        let _ = window.emit(
            "folio://drive-external-drop",
            serde_json::json!({ "paths": path_strings }),
        );
    });
}

fn open_dropped(app: &tauri::AppHandle, path: PathBuf) {
    if !path.is_file() {
        return;
    }
    app.state::<AppState>().trust_path(app, &path);
    let path_string = path.to_string_lossy().to_string();
    let emit_app = app.clone();
    let _ = app.clone().run_on_main_thread(move || {
        let Some(window) = emit_app.get_webview_window("main") else {
            return;
        };
        let _ = window.emit(
            "folio://file-drop",
            serde_json::json!({
                "phase": "drop",
                "paths": [path_string],
                "x": 0,
                "y": 0
            }),
        );
    });
}

fn navigation_file(args: &ICoreWebView2NavigationStartingEventArgs) -> Option<PathBuf> {
    let mut raw = PWSTR::null();
    unsafe { args.Uri(&mut raw) }.ok()?;
    let uri = webview2_com::take_pwstr(raw);
    file_uri_to_path(&uri)
}

fn new_window_file(args: &ICoreWebView2NewWindowRequestedEventArgs) -> Option<PathBuf> {
    let mut raw = PWSTR::null();
    unsafe { args.Uri(&mut raw) }.ok()?;
    let uri = webview2_com::take_pwstr(raw);
    file_uri_to_path(&uri)
}

/// `file:///C:/Dir/My%20file.pdf` becomes `C:\Dir\My file.pdf`.
fn file_uri_to_path(uri: &str) -> Option<PathBuf> {
    let rest = uri
        .get(..7)
        .filter(|prefix| prefix.eq_ignore_ascii_case("file://"))
        .map(|_| &uri[7..])?;
    let rest = rest
        .get(..9)
        .filter(|host| host.eq_ignore_ascii_case("localhost"))
        .map(|_| &rest[9..])
        .unwrap_or(rest);
    let rest = rest.strip_prefix('/').unwrap_or(rest);
    if rest.is_empty() {
        return None;
    }
    let decoded = percent_decode(rest);
    let path = PathBuf::from(decoded.replace('/', "\\"));
    if path.is_absolute() {
        Some(path)
    } else {
        None
    }
}

fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        if bytes[index] == b'%' && index + 2 < bytes.len() {
            if let Ok(unit) = u8::from_str_radix(
                std::str::from_utf8(&bytes[index + 1..index + 3]).unwrap_or(""),
                16,
            ) {
                out.push(unit);
                index += 3;
                continue;
            }
        }
        out.push(bytes[index]);
        index += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_a_windows_file_uri() {
        let path = file_uri_to_path("file:///C:/Users/me/My%20file.pdf").unwrap();
        assert_eq!(path, PathBuf::from("C:\\Users\\me\\My file.pdf"));
    }

    #[test]
    fn ignores_a_page_url() {
        assert!(file_uri_to_path("http://localhost:5188/").is_none());
    }
}
