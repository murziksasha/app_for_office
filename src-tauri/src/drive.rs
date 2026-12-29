use std::collections::{HashSet, VecDeque};
use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::time::SystemTime;

use tauri::{Emitter, State};
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

use crate::AppState;

pub const DRIVE_GRANT_REQUIRED: &str = "DRIVE_GRANT_REQUIRED";
pub const DRIVE_LINK_ESCAPE: &str = "DRIVE_LINK_ESCAPE";
const FIXED_ONLY: &str = "Folio only opens fixed and removable drives.";
const TOO_LARGE: &str = "That file is larger than Folio can read here.";
const KEEP_ROOT: &str = "Folio will not delete the folder you allowed.";
const COPY_CHUNK: usize = 1024 * 1024;
const SEARCH_LIMIT: usize = 5000;
const READ_CAP: u64 = 64 * 1024 * 1024;

static JOB_IDS: AtomicU64 = AtomicU64::new(1);

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DriveVolume {
    pub path: String,
    pub label: String,
    pub free_bytes: Option<u64>,
    pub total_bytes: Option<u64>,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DriveEntry {
    pub name: String,
    pub directory: bool,
    pub size: Option<u64>,
    pub modified_ms: Option<u64>,
    pub read_only: bool,
    pub link: bool,
    pub hidden: bool,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DriveSearchResult {
    pub matches: Vec<String>,
    pub truncated: bool,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ZipEntryInfo {
    pub name: String,
    pub directory: bool,
    pub size: u64,
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct DriveProgress {
    job_id: String,
    done_bytes: u64,
    total_bytes: Option<u64>,
    current_name: String,
    finished: bool,
    error: Option<String>,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Collision {
    Overwrite,
    Skip,
    Rename,
    Fail,
}

struct BusyGuard<'a> {
    flag: &'a AtomicBool,
}

impl Drop for BusyGuard<'_> {
    fn drop(&mut self) {
        self.flag.store(false, Ordering::SeqCst);
    }
}

fn begin_job(state: &AppState) -> Result<BusyGuard<'_>, String> {
    if state
        .drive_busy
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return Err("A file job is already running.".into());
    }
    state.drive_cancel.store(false, Ordering::SeqCst);
    Ok(BusyGuard {
        flag: &state.drive_busy,
    })
}

fn cancelled(flag: &AtomicBool) -> bool {
    flag.load(Ordering::SeqCst)
}

fn component_eq(left: &std::ffi::OsStr, right: &std::ffi::OsStr) -> bool {
    #[cfg(windows)]
    {
        left.to_string_lossy()
            .eq_ignore_ascii_case(&right.to_string_lossy())
    }
    #[cfg(not(windows))]
    {
        left == right
    }
}

fn is_under(root: &Path, path: &Path) -> bool {
    let root: Vec<_> = root.components().collect();
    let path: Vec<_> = path.components().collect();
    if path.len() < root.len() || root.is_empty() {
        return false;
    }
    root.iter()
        .zip(path.iter())
        .all(|(root_part, path_part)| component_eq(root_part.as_os_str(), path_part.as_os_str()))
}

fn is_under_any(roots: &HashSet<PathBuf>, path: &Path) -> bool {
    roots.iter().any(|root| is_under(root, path))
}

fn has_parent_dir(path: &Path) -> bool {
    path.components().any(|component| matches!(component, Component::ParentDir))
}

pub fn canonical_path(path: &Path) -> Result<PathBuf, String> {
    let resolved = path.canonicalize().map_err(|err| err.to_string())?;
    Ok(strip_verbatim(resolved))
}

fn strip_verbatim(path: PathBuf) -> PathBuf {
    let text = path.to_string_lossy();
    if let Some(rest) = text.strip_prefix(r"\\?\UNC\") {
        return PathBuf::from(format!(r"\\{rest}"));
    }
    if let Some(rest) = text.strip_prefix(r"\\?\") {
        return PathBuf::from(rest.to_string());
    }
    path
}

fn is_unc(path: &Path) -> bool {
    match path.components().next() {
        Some(Component::Prefix(prefix)) => matches!(
            prefix.kind(),
            std::path::Prefix::UNC(..) | std::path::Prefix::VerbatimUNC(..)
        ),
        _ => {
            let text = path.to_string_lossy();
            text.starts_with(r"\\") || text.starts_with("//")
        }
    }
}

fn is_reparse_point(path: &Path) -> bool {
    let Ok(meta) = fs::symlink_metadata(path) else {
        return false;
    };
    if meta.file_type().is_symlink() {
        return true;
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;
        return meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0;
    }
    #[cfg(not(windows))]
    {
        false
    }
}

fn is_hidden_entry(name: &str, meta: Option<&fs::Metadata>) -> bool {
    if name.starts_with('.') {
        return true;
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        const FILE_ATTRIBUTE_HIDDEN: u32 = 0x2;
        if let Some(item) = meta {
            return item.file_attributes() & FILE_ATTRIBUTE_HIDDEN != 0;
        }
    }
    let _ = meta;
    false
}

fn path_contains_reparse(path: &Path) -> bool {
    let mut current = PathBuf::new();
    for component in path.components() {
        match component {
            Component::Prefix(_) | Component::RootDir => current.push(component),
            Component::Normal(_) => {
                current.push(component);
                if is_reparse_point(&current) {
                    return true;
                }
            }
            _ => return true,
        }
    }
    false
}

/// A lexical path inside an existing grant must not canonicalize outside that grant.
pub fn confirm_grant(roots: &HashSet<PathBuf>, lexical: &Path, canonical: &Path) -> Result<(), String> {
    if !is_unc(lexical) && !is_unc(canonical) && !is_fixed_or_removable(canonical) {
        return Err(FIXED_ONLY.into());
    }
    if is_under_any(roots, lexical) && !is_under_any(roots, canonical) {
        return Err(DRIVE_LINK_ESCAPE.into());
    }
    Ok(())
}

fn is_grant_root(roots: &HashSet<PathBuf>, path: &Path) -> bool {
    let Ok(canon) = canonical_path(path) else {
        return false;
    };
    roots.iter().any(|root| is_under(root, &canon) && is_under(&canon, root))
}

fn accept_new_root(path: &Path, roots: &HashSet<PathBuf>) -> Result<PathBuf, String> {
    if path.as_os_str().is_empty() || has_parent_dir(path) {
        return Err(DRIVE_GRANT_REQUIRED.into());
    }
    if is_unc(path) {
        return Err(FIXED_ONLY.into());
    }
    let meta = fs::symlink_metadata(path).map_err(|_| "That folder is not there.".to_string())?;
    if path_contains_reparse(path) {
        return Err("Choose the real folder. Folio will not grant a link.".into());
    }
    if !meta.is_dir() {
        return Err("Choose a folder.".into());
    }
    let resolved = canonical_path(path)?;
    confirm_grant(roots, path, &resolved)?;
    if !resolved.is_dir() {
        return Err("Choose a folder.".into());
    }
    Ok(resolved)
}

fn nearest_existing(path: &Path) -> Result<PathBuf, String> {
    let mut current = path.to_path_buf();
    loop {
        if current.exists() {
            return Ok(current);
        }
        if !current.pop() {
            return Err(DRIVE_GRANT_REQUIRED.into());
        }
    }
}

fn normal_rest(path: &Path, existing: &Path) -> Result<Vec<String>, String> {
    let path_parts: Vec<_> = path.components().collect();
    let existing_parts: Vec<_> = existing.components().collect();
    if path_parts.len() < existing_parts.len() {
        return Err(DRIVE_GRANT_REQUIRED.into());
    }
    for (existing_part, path_part) in existing_parts.iter().zip(path_parts.iter()) {
        if !component_eq(existing_part.as_os_str(), path_part.as_os_str()) {
            return Err("That path is outside the folders you allowed.".into());
        }
    }
    let mut rest = Vec::new();
    for component in path_parts.iter().skip(existing_parts.len()) {
        match component {
            Component::Normal(name) => rest.push(name.to_string_lossy().to_string()),
            _ => return Err("That path is outside the folders you allowed.".into()),
        }
    }
    Ok(rest)
}

/// Resolve `path` and accept it only when it stays inside a granted root.
pub fn resolve_granted(roots: &HashSet<PathBuf>, path: &Path) -> Result<PathBuf, String> {
    if path.as_os_str().is_empty() || has_parent_dir(path) {
        return Err(if has_parent_dir(path) {
            "That path is outside the folders you allowed.".into()
        } else {
            DRIVE_GRANT_REQUIRED.into()
        });
    }
    if is_unc(path) {
        return Err(FIXED_ONLY.into());
    }
    if path_contains_reparse(path) {
        return Err(DRIVE_LINK_ESCAPE.into());
    }
    let existing = nearest_existing(path)?;
    let existing_canon = canonical_path(&existing)?;
    if is_unc(&existing_canon) || !is_fixed_or_removable(&existing_canon) {
        return Err(FIXED_ONLY.into());
    }
    if !is_under_any(roots, &existing_canon) {
        return Err(DRIVE_GRANT_REQUIRED.into());
    }
    let mut full = existing_canon;
    for part in normal_rest(path, &existing)? {
        full.push(part);
    }
    if full.exists() {
        let resolved = canonical_path(&full)?;
        if is_unc(&resolved) || !is_fixed_or_removable(&resolved) {
            return Err(FIXED_ONLY.into());
        }
        if path_contains_reparse(&resolved) {
            return Err(DRIVE_LINK_ESCAPE.into());
        }
        if !is_under_any(roots, &resolved) {
            return Err("That path is outside the folders you allowed.".into());
        }
        return Ok(resolved);
    }
    Ok(full)
}

fn roots_of(state: &AppState) -> HashSet<PathBuf> {
    state.drive_roots.lock().unwrap().clone()
}

fn single_name(name: &str) -> bool {
    !name.is_empty()
        && name != "."
        && name != ".."
        && !name.contains(['/', '\\', ':', '\0'])
}

fn modified_ms(meta: &fs::Metadata) -> Option<u64> {
    meta.modified().ok().and_then(|time| {
        time.duration_since(SystemTime::UNIX_EPOCH)
            .ok()
            .map(|duration| duration.as_millis() as u64)
    })
}

fn parse_collision(value: &str) -> Result<Collision, String> {
    match value {
        "overwrite" => Ok(Collision::Overwrite),
        "skip" => Ok(Collision::Skip),
        "rename" => Ok(Collision::Rename),
        "fail" => Ok(Collision::Fail),
        _ => Err("Unknown copy choice.".into()),
    }
}

pub fn dest_is_inside_source(source: &Path, dest_dir: &Path) -> bool {
    let Ok(source_meta) = fs::symlink_metadata(source) else {
        return false;
    };
    if !source_meta.is_dir() {
        return false;
    }
    let Ok(source_canon) = canonical_path(source) else {
        return true;
    };
    let Ok(dest_canon) = canonical_path(dest_dir) else {
        return true;
    };
    is_under(&source_canon, &dest_canon)
}

fn file_name_of(path: &Path) -> Result<String, String> {
    path.file_name()
        .map(|name| name.to_string_lossy().to_string())
        .filter(|name| single_name(name))
        .ok_or_else(|| "That file name is not usable.".into())
}

fn unique_dest(directory: &Path, name: &str) -> PathBuf {
    let direct = directory.join(name);
    if !direct.exists() {
        return direct;
    }
    let parsed = Path::new(name);
    let stem = parsed
        .file_stem()
        .map(|value| value.to_string_lossy().to_string())
        .unwrap_or_else(|| name.to_string());
    let ext = parsed
        .extension()
        .map(|value| format!(".{}", value.to_string_lossy()))
        .unwrap_or_default();
    let mut index = 2u32;
    loop {
        let candidate = directory.join(format!("{stem} ({index}){ext}"));
        if !candidate.exists() {
            return candidate;
        }
        index += 1;
        if index > 9999 {
            return candidate;
        }
    }
}

fn same_volume(left: &Path, right: &Path) -> bool {
    left.components().next() == right.components().next()
}

struct Transfer<'a> {
    roots: &'a HashSet<PathBuf>,
    collision: Collision,
    cancel: &'a AtomicBool,
    done: u64,
    total: u64,
    job_id: String,
    emit: Box<dyn FnMut(&DriveProgress) + 'a>,
    visited: HashSet<PathBuf>,
}

impl<'a> Transfer<'a> {
    fn emit_name(&mut self, name: &str) {
        (self.emit)(&DriveProgress {
            job_id: self.job_id.clone(),
            done_bytes: self.done,
            total_bytes: Some(self.total),
            current_name: name.to_string(),
            finished: false,
            error: None,
        });
    }

    fn check_cancel(&self) -> Result<(), String> {
        if cancelled(self.cancel) {
            Err("Cancelled.".into())
        } else {
            Ok(())
        }
    }

    fn place(&self, directory: &Path, name: &str, source_is_dir: bool) -> Result<Option<PathBuf>, String> {
        let direct = directory.join(&name);
        if !direct.exists() {
            return Ok(Some(direct));
        }
        match self.collision {
            Collision::Fail => Err(format!("DRIVE_CONFLICT:{name}")),
            Collision::Skip => Ok(None),
            Collision::Rename => Ok(Some(unique_dest(directory, &name))),
            Collision::Overwrite => {
                let meta = fs::symlink_metadata(&direct).map_err(|err| err.to_string())?;
                if meta.is_dir() != source_is_dir {
                    return Err(format!("{name} is already in the destination."));
                }
                Ok(Some(direct))
            }
        }
    }

    fn copy_file(&mut self, source: &Path, dest: &Path) -> Result<(), String> {
        self.check_cancel()?;
        let name = file_name_of(dest)?;
        self.emit_name(&name);
        if let Some(parent) = dest.parent() {
            resolve_granted(self.roots, parent)?;
            fs::create_dir_all(parent).map_err(|err| err.to_string())?;
        }
        resolve_granted(self.roots, source)?;
        let tmp_name = format!(".{name}.folio-copy");
        let tmp = dest
            .parent()
            .ok_or_else(|| "That destination is not a folder.".to_string())?
            .join(&tmp_name);
        let mut input = File::open(source).map_err(|err| err.to_string())?;
        let mut output = File::create(&tmp).map_err(|err| err.to_string())?;
        let mut buffer = vec![0u8; COPY_CHUNK];
        loop {
            self.check_cancel().map_err(|err| {
                let _ = fs::remove_file(&tmp);
                err
            })?;
            let read = input.read(&mut buffer).map_err(|err| {
                let _ = fs::remove_file(&tmp);
                err.to_string()
            })?;
            if read == 0 {
                break;
            }
            output.write_all(&buffer[..read]).map_err(|err| {
                let _ = fs::remove_file(&tmp);
                err.to_string()
            })?;
            self.done += read as u64;
            self.emit_name(&name);
        }
        output.sync_all().ok();
        drop(output);
        let mut backup: Option<PathBuf> = None;
        if dest.exists() {
            let bak_name = format!(".{name}.folio-bak");
            let bak = dest
                .parent()
                .ok_or_else(|| "That destination is not a folder.".to_string())?
                .join(&bak_name);
            let _ = fs::remove_file(&bak);
            fs::rename(dest, &bak).map_err(|err| {
                let _ = fs::remove_file(&tmp);
                err.to_string()
            })?;
            backup = Some(bak);
        }
        if let Err(err) = fs::rename(&tmp, dest) {
            let _ = fs::remove_file(&tmp);
            if let Some(bak) = backup {
                let _ = fs::rename(&bak, dest);
            }
            return Err(err.to_string());
        }
        if let Some(bak) = backup {
            let _ = fs::remove_file(&bak);
        }
        if let Ok(modified) = fs::metadata(source).and_then(|meta| meta.modified()) {
            if let Ok(file) = File::options().write(true).open(dest) {
                let _ = file.set_modified(modified);
            }
        }
        Ok(())
    }

    fn transfer_path(&mut self, source: &Path, dest: &Path, moving: bool) -> Result<(), String> {
        self.check_cancel()?;
        if is_reparse_point(source) {
            return Ok(());
        }
        let meta = fs::symlink_metadata(source).map_err(|err| err.to_string())?;
        let resolved = resolve_granted(self.roots, source)?;
        if meta.is_dir() {
            if !self.visited.insert(resolved) {
                return Ok(());
            }
            if dest.exists() && self.collision == Collision::Overwrite {
                if !fs::metadata(dest).map(|item| item.is_dir()).unwrap_or(false) {
                    return Err(format!("{} is already in the destination.", file_name_of(dest)?));
                }
            } else if !dest.exists() {
                fs::create_dir(dest).map_err(|err| err.to_string())?;
            }
            resolve_granted(self.roots, dest)?;
            for entry in fs::read_dir(source).map_err(|err| err.to_string())? {
                let entry = entry.map_err(|err| err.to_string())?;
                let child_name = entry.file_name().to_string_lossy().to_string();
                if !single_name(&child_name) || is_reparse_point(&entry.path()) {
                    continue;
                }
                let child_is_dir = fs::symlink_metadata(entry.path())
                    .map(|item| item.is_dir())
                    .unwrap_or(false);
                let child_dest = match self.place(dest, &child_name, child_is_dir)? {
                    Some(path) => path,
                    None => continue,
                };
                self.transfer_path(&entry.path(), &child_dest, moving)?;
            }
            if moving {
                let _ = fs::remove_dir(source);
            }
            Ok(())
        } else {
            self.copy_file(source, dest)?;
            if moving {
                fs::remove_file(source).map_err(|err| err.to_string())?;
            }
            Ok(())
        }
    }
}

fn sum_bytes(path: &Path, roots: &HashSet<PathBuf>, cancel: &AtomicBool) -> Result<u64, String> {
    let mut total = 0u64;
    let mut pending = vec![path.to_path_buf()];
    let mut seen = HashSet::new();
    while let Some(current) = pending.pop() {
        if cancelled(cancel) {
            return Err("Cancelled.".into());
        }
        if is_reparse_point(&current) {
            continue;
        }
        let resolved = match resolve_granted(roots, &current) {
            Ok(path) => path,
            Err(_) => continue,
        };
        let meta = match fs::symlink_metadata(&current) {
            Ok(meta) => meta,
            Err(_) => continue,
        };
        if meta.is_dir() {
            if !seen.insert(resolved) {
                continue;
            }
            for entry in fs::read_dir(&current).map_err(|err| err.to_string())? {
                let entry = entry.map_err(|err| err.to_string())?;
                pending.push(entry.path());
            }
        } else {
            total += meta.len();
        }
    }
    Ok(total)
}

fn transfer_trees(
    roots: &HashSet<PathBuf>,
    sources: &[PathBuf],
    dest_dir: &Path,
    collision: Collision,
    moving: bool,
    cancel: &AtomicBool,
    job_id: &str,
    emit: impl FnMut(&DriveProgress),
) -> Result<(), String> {
    let dest_dir = resolve_granted(roots, dest_dir)?;
    if !dest_dir.is_dir() {
        return Err("The destination is not a folder.".into());
    }
    for source in sources {
        if is_reparse_point(source) {
            return Err(DRIVE_LINK_ESCAPE.into());
        }
        resolve_granted(roots, source)?;
        if moving && is_grant_root(roots, source) {
            return Err("Folio will not move the folder you allowed.".into());
        }
        if dest_is_inside_source(source, &dest_dir) {
            return Err("Folio cannot copy a folder into itself.".into());
        }
    }
    let mut total = 0u64;
    for source in sources {
        total += sum_bytes(source, roots, cancel)?;
    }
    let mut transfer = Transfer {
        roots,
        collision,
        cancel,
        done: 0,
        total,
        job_id: job_id.to_string(),
        emit: Box::new(emit),
        visited: HashSet::new(),
    };
    for source in sources {
        let name = file_name_of(source)?;
        let source_is_dir = fs::symlink_metadata(source)
            .map(|meta| meta.is_dir() && !is_reparse_point(source))
            .unwrap_or(false);
        let mut dest = match transfer.place(&dest_dir, &name, source_is_dir)? {
            Some(path) => path,
            None => continue,
        };
        if let Ok(source_canon) = canonical_path(source) {
            if let Ok(dest_canon) = canonical_path(&dest) {
                if source_canon == dest_canon {
                    dest = unique_dest(&dest_dir, &name);
                }
            }
        }
        if moving && !dest.exists() && same_volume(source, &dest) && fs::rename(source, &dest).is_ok() {
            transfer.done += fs::metadata(&dest).map(|meta| if meta.is_file() { meta.len() } else { 0 }).unwrap_or(0);
            continue;
        }
        transfer.transfer_path(source, &dest, moving)?;
    }
    Ok(())
}

pub fn wildcard_match(pattern: &str, name: &str) -> bool {
    let pattern: Vec<char> = if pattern.is_empty() {
        vec!['*']
    } else {
        pattern.to_lowercase().chars().collect()
    };
    let name: Vec<char> = name.to_lowercase().chars().collect();
    let mut pattern_index = 0usize;
    let mut name_index = 0usize;
    let mut star: Option<usize> = None;
    let mut fallback = 0usize;
    while name_index < name.len() {
        if pattern_index < pattern.len()
            && (pattern[pattern_index] == '?' || pattern[pattern_index] == name[name_index])
        {
            pattern_index += 1;
            name_index += 1;
        } else if pattern_index < pattern.len() && pattern[pattern_index] == '*' {
            star = Some(pattern_index);
            pattern_index += 1;
            fallback = name_index;
        } else if let Some(star_index) = star {
            pattern_index = star_index + 1;
            fallback += 1;
            name_index = fallback;
        } else {
            return false;
        }
    }
    while pattern_index < pattern.len() && pattern[pattern_index] == '*' {
        pattern_index += 1;
    }
    pattern_index == pattern.len()
}

pub fn safe_zip_name(name: &str) -> Result<String, String> {
    let normalized = name.replace('\\', "/");
    if normalized.starts_with('/') || normalized.contains(':') {
        return Err("That archive entry is not a safe path.".into());
    }
    let mut parts = Vec::new();
    for part in normalized.split('/') {
        if part.is_empty() || part == "." {
            continue;
        }
        if part == ".." || part.contains('\0') {
            return Err("That archive entry is not a safe path.".into());
        }
        parts.push(part);
    }
    Ok(parts.join("/"))
}

fn remove_reparse_link(path: &Path) -> Result<(), String> {
    let meta = fs::symlink_metadata(path).map_err(|err| err.to_string())?;
    if meta.file_type().is_dir() {
        fs::remove_dir(path).or_else(|_| fs::remove_file(path)).map_err(|err| err.to_string())
    } else {
        fs::remove_file(path).or_else(|_| fs::remove_dir(path)).map_err(|err| err.to_string())
    }
}

fn detach_reparse_points(path: &Path) -> Result<(), String> {
    if is_reparse_point(path) {
        return Ok(());
    }
    let meta = fs::symlink_metadata(path).map_err(|err| err.to_string())?;
    if !meta.is_dir() {
        return Ok(());
    }
    for entry in fs::read_dir(path).map_err(|err| err.to_string())? {
        let entry = entry.map_err(|err| err.to_string())?;
        let child = entry.path();
        if is_reparse_point(&child) {
            remove_reparse_link(&child)?;
        } else {
            detach_reparse_points(&child)?;
        }
    }
    Ok(())
}

fn remove_tree(path: &Path) -> Result<(), String> {
    if is_reparse_point(path) {
        return remove_reparse_link(path);
    }
    let meta = fs::symlink_metadata(path).map_err(|err| err.to_string())?;
    if meta.is_dir() {
        for entry in fs::read_dir(path).map_err(|err| err.to_string())? {
            let entry = entry.map_err(|err| err.to_string())?;
            remove_tree(&entry.path())?;
        }
        fs::remove_dir(path).map_err(|err| err.to_string())
    } else {
        fs::remove_file(path).map_err(|err| err.to_string())
    }
}

fn remove_path(path: &Path, permanent: bool) -> Result<(), String> {
    if is_reparse_point(path) {
        return remove_reparse_link(path);
    }
    if permanent {
        remove_tree(path)
    } else {
        detach_reparse_points(path)?;
        trash::delete(path).map_err(|err| err.to_string())
    }
}

fn read_exact_capped(reader: impl Read, reported: u64, max_bytes: usize) -> Result<Vec<u8>, String> {
    let cap = (max_bytes as u64).min(READ_CAP);
    if reported > cap {
        return Err(TOO_LARGE.into());
    }
    let mut buffer = Vec::new();
    reader.take(cap.saturating_add(1)).read_to_end(&mut buffer).map_err(|err| err.to_string())?;
    if buffer.len() as u64 > cap {
        return Err(TOO_LARGE.into());
    }
    Ok(buffer)
}

fn emit_done(app: &tauri::AppHandle, job_id: &str, error: Option<String>) {
    let _ = app.emit(
        "folio://drive-progress",
        DriveProgress {
            job_id: job_id.to_string(),
            done_bytes: 0,
            total_bytes: None,
            current_name: String::new(),
            finished: true,
            error,
        },
    );
}

fn run_transfer(
    app: &tauri::AppHandle,
    state: &AppState,
    sources: Vec<String>,
    dest_dir: String,
    collision: String,
    moving: bool,
) -> Result<(), String> {
    let _guard = begin_job(state)?;
    let job_id = JOB_IDS.fetch_add(1, Ordering::Relaxed).to_string();
    let roots = roots_of(state);
    let collision = parse_collision(&collision)?;
    let sources: Vec<PathBuf> = sources.into_iter().map(PathBuf::from).collect();
    let result = transfer_trees(
        &roots,
        &sources,
        Path::new(&dest_dir),
        collision,
        moving,
        &state.drive_cancel,
        &job_id,
        |progress| {
            let _ = app.emit("folio://drive-progress", progress.clone());
        },
    );
    emit_done(app, &job_id, result.as_ref().err().cloned());
    result
}

#[cfg(windows)]
fn wide(value: &str) -> Vec<u16> {
    use std::os::windows::ffi::OsStrExt;
    std::ffi::OsStr::new(value)
        .encode_wide()
        .chain(std::iter::once(0))
        .collect()
}

pub fn transfer_external_sources(
    app: &tauri::AppHandle,
    state: &AppState,
    sources: Vec<PathBuf>,
    dest_dir: String,
    collision: String,
    moving: bool,
) -> Result<(), String> {
    let _guard = begin_job(state)?;
    let job_id = JOB_IDS.fetch_add(1, Ordering::Relaxed).to_string();
    let base_roots = roots_of(state);
    // Destination must still be inside an explicitly granted drive root
    resolve_granted(&base_roots, Path::new(&dest_dir))?;
    // Allow only the OS-verified source paths ephemerally for this transfer
    let mut effective_roots = base_roots;
    for src in &sources {
        if let Ok(canon) = src.canonicalize() {
            effective_roots.insert(canon);
        } else {
            effective_roots.insert(src.clone());
        }
    }
    let collision = parse_collision(&collision)?;
    let result = transfer_trees(
        &effective_roots,
        &sources,
        Path::new(&dest_dir),
        collision,
        moving,
        &state.drive_cancel,
        &job_id,
        |progress| {
            let _ = app.emit("folio://drive-progress", progress.clone());
        },
    );
    emit_done(app, &job_id, result.as_ref().err().cloned());
    result
}

pub fn resolve_granted_for_state(state: &AppState, path: &Path) -> Result<PathBuf, String> {
    resolve_granted(&roots_of(state), path)
}

#[cfg(windows)]
fn is_fixed_or_removable(path: &Path) -> bool {
    if is_unc(path) {
        return false;
    }
    let root = match path.components().next() {
        Some(Component::Prefix(prefix)) => format!("{}\\", prefix.as_os_str().to_string_lossy()),
        _ => return false,
    };
    let encoded = wide(&root);
    let kind = unsafe { windows::Win32::Storage::FileSystem::GetDriveTypeW(windows::core::PCWSTR(encoded.as_ptr())) };
    kind == 2 || kind == 3
}

#[cfg(not(windows))]
fn is_fixed_or_removable(path: &Path) -> bool {
    !is_unc(path)
}

#[cfg(windows)]
fn volumes() -> Result<Vec<DriveVolume>, String> {
    use windows::core::PCWSTR;
    use windows::Win32::Storage::FileSystem::{
        GetDiskFreeSpaceExW, GetDriveTypeW, GetLogicalDrives, GetVolumeInformationW,
    };
    const DRIVE_REMOVABLE: u32 = 2;
    const DRIVE_FIXED: u32 = 3;
    let mask = unsafe { GetLogicalDrives() };
    let mut found = Vec::new();
    for index in 0..26u32 {
        if mask & (1 << index) == 0 {
            continue;
        }
        let letter = (b'A' + index as u8) as char;
        let root = format!("{letter}:\\");
        let encoded = wide(&root);
        let kind = unsafe { GetDriveTypeW(PCWSTR(encoded.as_ptr())) };
        if kind != DRIVE_FIXED && kind != DRIVE_REMOVABLE {
            continue;
        }
        let mut label = [0u16; 261];
        let label_ok = unsafe {
            GetVolumeInformationW(
                PCWSTR(encoded.as_ptr()),
                Some(&mut label),
                None,
                None,
                None,
                None,
            )
        };
        let label_text = if label_ok.is_ok() {
            let end = label.iter().position(|unit| *unit == 0).unwrap_or(label.len());
            String::from_utf16_lossy(&label[..end])
        } else {
            String::new()
        };
        let mut free = 0u64;
        let mut total = 0u64;
        let space_ok = unsafe {
            GetDiskFreeSpaceExW(
                PCWSTR(encoded.as_ptr()),
                Some(&mut free),
                Some(&mut total),
                None,
            )
        };
        found.push(DriveVolume {
            path: root,
            label: if label_text.is_empty() {
                format!("{letter}:")
            } else {
                format!("{label_text} ({letter}:)")
            },
            free_bytes: space_ok.is_ok().then_some(free),
            total_bytes: space_ok.is_ok().then_some(total),
        });
    }
    Ok(found)
}

#[cfg(not(windows))]
fn volumes() -> Result<Vec<DriveVolume>, String> {
    Ok(Vec::new())
}

#[tauri::command]
pub fn folio_drive_volumes() -> Result<Vec<DriveVolume>, String> {
    volumes()
}

#[tauri::command]
pub fn folio_drive_pick_folder() -> Result<Option<String>, String> {
    Ok(rfd::FileDialog::new()
        .pick_folder()
        .map(|path| path.to_string_lossy().to_string()))
}

#[tauri::command]
pub fn folio_drive_prepare(path: String, state: State<AppState>) -> Result<String, String> {
    let resolved = accept_new_root(Path::new(&path), &roots_of(&state))?;
    Ok(resolved.to_string_lossy().to_string())
}

#[tauri::command]
pub fn folio_drive_grant(path: String, state: State<AppState>) -> Result<String, String> {
    let resolved = accept_new_root(Path::new(&path), &roots_of(&state))?;
    state.drive_roots.lock().unwrap().insert(resolved.clone());
    Ok(resolved.to_string_lossy().to_string())
}

fn allow_resolved_file(state: &AppState, roots: &HashSet<PathBuf>, path: &Path) -> Result<PathBuf, String> {
    if path_contains_reparse(path) {
        return Err(DRIVE_LINK_ESCAPE.into());
    }
    let resolved = resolve_granted(roots, path)?;
    if resolved.is_dir() {
        return Err("That path is a folder.".into());
    }
    state.allow_path(&resolved);
    Ok(resolved)
}

#[tauri::command]
pub fn folio_drive_allow_file(path: String, state: State<AppState>) -> Result<String, String> {
    let resolved = allow_resolved_file(&state, &roots_of(&state), Path::new(&path))?;
    Ok(resolved.to_string_lossy().to_string())
}

#[tauri::command]
pub fn folio_drive_list(path: String, state: State<AppState>) -> Result<Vec<DriveEntry>, String> {
    let resolved = resolve_granted(&roots_of(&state), Path::new(&path))?;
    if !resolved.is_dir() {
        return Err("That path is not a folder.".into());
    }
    let mut entries = Vec::new();
    for entry in fs::read_dir(&resolved).map_err(|err| err.to_string())? {
        let entry = entry.map_err(|err| err.to_string())?;
        let name = entry.file_name().to_string_lossy().to_string();
        let child = entry.path();
        let link = is_reparse_point(&child);
        let meta = fs::symlink_metadata(&child).ok();
        let hidden = is_hidden_entry(&name, meta.as_ref());
        entries.push(DriveEntry {
            name,
            directory: meta.as_ref().map(|item| item.is_dir() && !link).unwrap_or(false),
            size: meta.as_ref().filter(|item| item.is_file() && !link).map(|item| item.len()),
            modified_ms: meta.as_ref().and_then(modified_ms),
            read_only: meta.as_ref().map(|item| item.permissions().readonly()).unwrap_or(false),
            link,
            hidden,
        });
    }
    Ok(entries)
}

#[tauri::command]
pub fn folio_drive_mkdir(path: String, name: String, state: State<AppState>) -> Result<(), String> {
    if !single_name(&name) {
        return Err("That folder name is not usable.".into());
    }
    let parent = resolve_granted(&roots_of(&state), Path::new(&path))?;
    if !parent.is_dir() {
        return Err("That path is not a folder.".into());
    }
    let created = parent.join(&name);
    fs::create_dir(&created).map_err(|err| err.to_string())?;
    resolve_granted(&roots_of(&state), &created)?;
    Ok(())
}

#[tauri::command]
pub fn folio_drive_create_file(path: String, name: String, state: State<AppState>) -> Result<(), String> {
    if !single_name(&name) {
        return Err("That file name is not usable.".into());
    }
    let roots = roots_of(&state);
    let parent = resolve_granted(&roots, Path::new(&path))?;
    if !parent.is_dir() {
        return Err("That path is not a folder.".into());
    }
    let created = parent.join(&name);
    if created.exists() {
        return Err("That name is already there.".into());
    }
    resolve_granted(&roots, &created)?;
    fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&created)
        .map_err(|err| err.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn folio_drive_rename(path: String, name: String, state: State<AppState>) -> Result<(), String> {
    if !single_name(&name) {
        return Err("That file name is not usable.".into());
    }
    let roots = roots_of(&state);
    let source = resolve_granted(&roots, Path::new(&path))?;
    let parent = source
        .parent()
        .ok_or_else(|| "That folder cannot be renamed.".to_string())?;
    let dest = parent.join(&name);
    if dest.exists() {
        return Err("That name is already there.".into());
    }
    resolve_granted(&roots, &dest)?;
    fs::rename(&source, &dest).map_err(|err| err.to_string())
}

#[tauri::command]
pub fn folio_drive_copy(
    app: tauri::AppHandle,
    state: State<AppState>,
    sources: Vec<String>,
    dest_dir: String,
    collision: String,
) -> Result<(), String> {
    run_transfer(&app, &state, sources, dest_dir, collision, false)
}

#[tauri::command]
pub fn folio_drive_move(
    app: tauri::AppHandle,
    state: State<AppState>,
    sources: Vec<String>,
    dest_dir: String,
    collision: String,
) -> Result<(), String> {
    run_transfer(&app, &state, sources, dest_dir, collision, true)
}

#[tauri::command]
pub fn folio_drive_cancel(state: State<AppState>) -> Result<(), String> {
    state.drive_cancel.store(true, Ordering::SeqCst);
    Ok(())
}

#[tauri::command]
pub fn folio_drive_delete(paths: Vec<String>, permanent: bool, state: State<AppState>) -> Result<(), String> {
    let _guard = begin_job(&state)?;
    let roots = roots_of(&state);
    let mut resolved_paths = Vec::new();
    for path in paths {
        let resolved = resolve_granted(&roots, Path::new(&path))?;
        if is_grant_root(&roots, &resolved) {
            return Err(KEEP_ROOT.into());
        }
        resolved_paths.push(resolved);
    }
    for path in resolved_paths {
        if cancelled(&state.drive_cancel) {
            return Err("Cancelled.".into());
        }
        remove_path(&path, permanent)?;
    }
    Ok(())
}

#[tauri::command]
pub fn folio_drive_search(root: String, pattern: String, state: State<AppState>) -> Result<DriveSearchResult, String> {
    let _guard = begin_job(&state)?;
    let roots = roots_of(&state);
    let start = resolve_granted(&roots, Path::new(&root))?;
    let mut matches = Vec::new();
    let mut pending = VecDeque::from([start.clone()]);
    let mut seen = HashSet::new();
    let mut truncated = false;
    while let Some(directory) = pending.pop_front() {
        if cancelled(&state.drive_cancel) {
            return Err("Cancelled.".into());
        }
        let resolved = match resolve_granted(&roots, &directory) {
            Ok(path) => path,
            Err(_) => continue,
        };
        if is_reparse_point(&directory) {
            continue;
        }
        if !seen.insert(resolved) {
            continue;
        }
        let entries = match fs::read_dir(&directory) {
            Ok(entries) => entries,
            Err(_) => continue,
        };
        for entry in entries {
            let entry = entry.map_err(|err| err.to_string())?;
            let file_type = entry.file_type().map_err(|err| err.to_string())?;
            if file_type.is_symlink() || is_reparse_point(&entry.path()) {
                continue;
            }
            let name = entry.file_name().to_string_lossy().to_string();
            if wildcard_match(&pattern, &name) {
                matches.push(entry.path().to_string_lossy().to_string());
                if matches.len() >= SEARCH_LIMIT {
                    truncated = true;
                    return Ok(DriveSearchResult { matches, truncated });
                }
            }
            if file_type.is_dir() {
                pending.push_back(entry.path());
            }
        }
    }
    Ok(DriveSearchResult { matches, truncated })
}

#[tauri::command]
pub fn folio_drive_size(path: String, state: State<AppState>) -> Result<u64, String> {
    let _guard = begin_job(&state)?;
    let roots = roots_of(&state);
    let raw = Path::new(&path);
    if is_reparse_point(raw) {
        return Err(DRIVE_LINK_ESCAPE.into());
    }
    let resolved = resolve_granted(&roots, raw)?;
    sum_bytes(&resolved, &roots, &state.drive_cancel)
}

#[tauri::command]
pub fn folio_drive_read(path: String, max_bytes: usize, state: State<AppState>) -> Result<tauri::ipc::Response, String> {
    let roots = roots_of(&state);
    let raw = Path::new(&path);
    if path_contains_reparse(raw) {
        return Err(DRIVE_LINK_ESCAPE.into());
    }
    let resolved = resolve_granted(&roots, raw)?;
    if resolved.is_dir() {
        return Err("That path is a folder.".into());
    }
    let file = File::open(&resolved).map_err(|err| err.to_string())?;
    let len = file.metadata().map(|meta| meta.len()).unwrap_or(0);
    let buffer = read_exact_capped(file, len, max_bytes)?;
    Ok(tauri::ipc::Response::new(buffer))
}

#[tauri::command]
pub fn folio_drive_zip_list(path: String, state: State<AppState>) -> Result<Vec<ZipEntryInfo>, String> {
    let resolved = resolve_granted(&roots_of(&state), Path::new(&path))?;
    let file = File::open(&resolved).map_err(|err| err.to_string())?;
    let mut archive = ZipArchive::new(file).map_err(|err| err.to_string())?;
    let mut entries = Vec::new();
    for index in 0..archive.len() {
        let entry = archive.by_index(index).map_err(|err| err.to_string())?;
        let Ok(safe) = safe_zip_name(entry.name()) else {
            continue;
        };
        if safe.is_empty() {
            continue;
        }
        let directory = entry.is_dir() || entry.name().ends_with('/');
        entries.push(ZipEntryInfo {
            name: if directory { format!("{safe}/") } else { safe },
            directory,
            size: entry.size(),
        });
    }
    Ok(entries)
}

#[tauri::command]
pub fn folio_drive_zip_read(
    path: String,
    name: String,
    max_bytes: usize,
    state: State<AppState>,
) -> Result<tauri::ipc::Response, String> {
    let resolved = resolve_granted(&roots_of(&state), Path::new(&path))?;
    let wanted = safe_zip_name(&name)?;
    let file = File::open(&resolved).map_err(|err| err.to_string())?;
    let mut archive = ZipArchive::new(file).map_err(|err| err.to_string())?;
    for index in 0..archive.len() {
        let entry = archive.by_index(index).map_err(|err| err.to_string())?;
        if safe_zip_name(entry.name()).ok().as_deref() != Some(wanted.as_str()) || entry.is_dir() {
            continue;
        }
        let reported = entry.size();
        let buffer = read_exact_capped(entry, reported, max_bytes)?;
        return Ok(tauri::ipc::Response::new(buffer));
    }
    Err("That archive entry is not there.".into())
}

fn zip_entry_selected(entry_name: &str, names: &[String]) -> bool {
    let Ok(safe) = safe_zip_name(entry_name) else {
        return false;
    };
    names.iter().any(|name| {
        let Ok(wanted) = safe_zip_name(name) else {
            return false;
        };
        let wanted_dir = name.ends_with('/') || name.ends_with('\\');
        safe == wanted || (wanted_dir && (safe == wanted || safe.starts_with(&format!("{wanted}/"))))
    })
}

fn name_collision(collision: Collision) -> crate::archive::NameCollision {
    match collision {
        Collision::Overwrite => crate::archive::NameCollision::Overwrite,
        Collision::Skip => crate::archive::NameCollision::Skip,
        Collision::Rename => crate::archive::NameCollision::Rename,
        Collision::Fail => crate::archive::NameCollision::Fail,
    }
}

fn extract_archive(
    zip_path: &Path,
    names: &[String],
    dest_dir: &Path,
    collision: Collision,
    roots: &HashSet<PathBuf>,
    cancel: &AtomicBool,
    password: Option<&str>,
) -> Result<(), String> {
    let resolved = resolve_granted(roots, zip_path)?;
    let dest_dir = resolve_granted(roots, dest_dir)?;
    crate::archive::extract(&resolved, names, &dest_dir, name_collision(collision), cancel, password, &|path| {
        resolve_granted(roots, path).map(|_| ())
    })
}

fn stem_destination(archive: &Path, roots: &HashSet<PathBuf>, collision: Collision) -> Result<Option<PathBuf>, String> {
    let resolved = resolve_granted(roots, archive)?;
    let parent = resolved.parent().ok_or_else(|| "That archive cannot be extracted.".to_string())?;
    let parent = resolve_granted(roots, parent)?;
    let file_name = file_name_of(&resolved)?;
    let stem = crate::archive::archive_folder_stem(&file_name);
    if !single_name(&stem) {
        return Err("That file name is not usable.".into());
    }
    let direct = parent.join(&stem);
    if !direct.exists() {
        fs::create_dir(&direct).map_err(|err| err.to_string())?;
        return Ok(Some(direct));
    }
    if !direct.is_dir() {
        return Err("A file is already there.".into());
    }
    match collision {
        Collision::Fail => Err(format!("DRIVE_CONFLICT:{stem}")),
        Collision::Skip => Ok(None),
        Collision::Overwrite => Ok(Some(direct)),
        Collision::Rename => {
            let renamed = unique_dest(&parent, &stem);
            fs::create_dir_all(&renamed).map_err(|err| err.to_string())?;
            Ok(Some(renamed))
        }
    }
}

#[tauri::command]
pub fn folio_drive_zip_extract(
    path: String,
    names: Vec<String>,
    dest_dir: String,
    collision: String,
    state: State<AppState>,
) -> Result<(), String> {
    let _guard = begin_job(&state)?;
    let roots = roots_of(&state);
    let collision = parse_collision(&collision)?;
    extract_archive(
        Path::new(&path),
        &names,
        Path::new(&dest_dir),
        collision,
        &roots,
        &state.drive_cancel,
        None,
    )
}

fn rewrite_zip<F>(zip_path: &Path, roots: &HashSet<PathBuf>, mutate: F) -> Result<(), String>
where
    F: FnOnce(&mut ZipArchive<File>, &mut ZipWriter<File>) -> Result<(), String>,
{
    let resolved = resolve_granted(roots, zip_path)?;
    let parent = resolved
        .parent()
        .ok_or_else(|| "That archive cannot be changed.".to_string())?;
    let temp = parent.join(format!(
        ".{}.folio-zip",
        resolved.file_name().and_then(|name| name.to_str()).unwrap_or("archive")
    ));
    let input = File::open(&resolved).map_err(|err| err.to_string())?;
    let mut archive = ZipArchive::new(input).map_err(|err| err.to_string())?;
    let output = File::create(&temp).map_err(|err| err.to_string())?;
    let mut writer = ZipWriter::new(output);
    let result = mutate(&mut archive, &mut writer);
    if result.is_err() {
        drop(writer);
        let _ = fs::remove_file(&temp);
        return result;
    }
    writer.finish().map_err(|err| err.to_string())?;
    let backup = parent.join(format!(
        ".{}.folio-zip-bak",
        resolved.file_name().and_then(|name| name.to_str()).unwrap_or("archive")
    ));
    fs::rename(&resolved, &backup).map_err(|err| err.to_string())?;
    if let Err(err) = fs::rename(&temp, &resolved) {
        let _ = fs::rename(&backup, &resolved);
        return Err(err.to_string());
    }
    let _ = fs::remove_file(&backup);
    Ok(())
}

fn add_tree_to_zip(writer: &mut ZipWriter<File>, source: &Path, prefix: &str, roots: &HashSet<PathBuf>) -> Result<(), String> {
    if is_reparse_point(source) {
        return Ok(());
    }
    let meta = fs::symlink_metadata(source).map_err(|err| err.to_string())?;
    resolve_granted(roots, source)?;
    let name = file_name_of(source)?;
    let entry_name = if prefix.is_empty() {
        name.clone()
    } else {
        format!("{prefix}/{name}")
    };
    let safe = safe_zip_name(&entry_name)?;
    let options = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
    if meta.is_dir() {
        writer
            .add_directory(format!("{safe}/"), options)
            .map_err(|err| err.to_string())?;
        for child in fs::read_dir(source).map_err(|err| err.to_string())? {
            let child = child.map_err(|err| err.to_string())?;
            if is_reparse_point(&child.path()) {
                continue;
            }
            add_tree_to_zip(writer, &child.path(), &safe, roots)?;
        }
        Ok(())
    } else {
        writer.start_file(&safe, options).map_err(|err| err.to_string())?;
        let mut input = File::open(source).map_err(|err| err.to_string())?;
        std::io::copy(&mut input, writer).map_err(|err| err.to_string())?;
        Ok(())
    }
}

#[tauri::command]
pub fn folio_drive_zip_add(
    path: String,
    prefix: String,
    sources: Vec<String>,
    state: State<AppState>,
) -> Result<(), String> {
    let _guard = begin_job(&state)?;
    let roots = roots_of(&state);
    let prefix = if prefix.is_empty() {
        String::new()
    } else {
        safe_zip_name(&prefix)?
    };
    let source_names: HashSet<String> = sources
        .iter()
        .filter_map(|source| file_name_of(Path::new(source)).ok())
        .map(|name| {
            if prefix.is_empty() {
                name
            } else {
                format!("{prefix}/{name}")
            }
        })
        .collect();
    rewrite_zip(Path::new(&path), &roots, |archive, writer| {
        for index in 0..archive.len() {
            let entry = archive.by_index(index).map_err(|err| err.to_string())?;
            let Ok(safe) = safe_zip_name(entry.name()) else {
                continue;
            };
            if safe.is_empty() {
                continue;
            }
            let replaced = source_names.iter().any(|name| safe == *name || safe.starts_with(&format!("{name}/")));
            if replaced {
                continue;
            }
            writer.raw_copy_file(entry).map_err(|err| err.to_string())?;
        }
        for source in &sources {
            add_tree_to_zip(writer, Path::new(source), &prefix, &roots)?;
        }
        Ok(())
    })
}

fn archive_entries(path: &str, password: Option<&str>, state: &AppState) -> Result<Vec<ZipEntryInfo>, String> {
    let resolved = resolve_granted(&roots_of(state), Path::new(path))?;
    Ok(crate::archive::list(&resolved, password)?
        .into_iter()
        .map(|entry| ZipEntryInfo {
            name: entry.name,
            directory: entry.directory,
            size: entry.size,
        })
        .collect())
}

#[tauri::command]
pub fn folio_drive_archive_list(
    path: String,
    password: Option<String>,
    state: State<AppState>,
) -> Result<Vec<ZipEntryInfo>, String> {
    archive_entries(&path, password.as_deref(), &state)
}

#[tauri::command]
pub fn folio_drive_archive_read(
    path: String,
    name: String,
    max_bytes: usize,
    password: Option<String>,
    state: State<AppState>,
) -> Result<tauri::ipc::Response, String> {
    let resolved = resolve_granted(&roots_of(&state), Path::new(&path))?;
    let buffer = crate::archive::read_entry(&resolved, &name, max_bytes, password.as_deref())?;
    Ok(tauri::ipc::Response::new(buffer))
}

#[tauri::command]
pub fn folio_drive_archive_extract(
    path: String,
    names: Vec<String>,
    dest_dir: String,
    collision: String,
    into_stem: bool,
    password: Option<String>,
    state: State<AppState>,
) -> Result<(), String> {
    let _guard = begin_job(&state)?;
    let roots = roots_of(&state);
    let collision = parse_collision(&collision)?;
    let archive = Path::new(&path);
    let dest = if into_stem {
        match stem_destination(archive, &roots, collision)? {
            Some(folder) => folder,
            None => return Ok(()),
        }
    } else {
        PathBuf::from(dest_dir)
    };
    extract_archive(archive, &names, &dest, collision, &roots, &state.drive_cancel, password.as_deref())
}

fn pack_is_inside(source: &Path, dest: &Path) -> bool {
    let Ok(meta) = fs::symlink_metadata(source) else {
        return true;
    };
    let Ok(source_canon) = canonical_path(source) else {
        return true;
    };
    let Some(parent) = dest.parent() else {
        return true;
    };
    let Ok(parent_canon) = canonical_path(parent) else {
        return true;
    };
    let dest_full = parent_canon.join(dest.file_name().unwrap_or_default());
    if dest_full == source_canon {
        return true;
    }
    meta.is_dir() && (source_canon == parent_canon || is_under(&source_canon, &parent_canon))
}

#[tauri::command]
pub fn folio_drive_archive_test(
    path: String,
    password: Option<String>,
    state: State<AppState>,
) -> Result<crate::archive::ArchiveTestResult, String> {
    let _guard = begin_job(&state)?;
    let resolved = resolve_granted(&roots_of(&state), Path::new(&path))?;
    crate::archive::test_archive(&resolved, password.as_deref(), &state.drive_cancel)
}

#[tauri::command]
pub fn folio_drive_archive_info(
    path: String,
    password: Option<String>,
    state: State<AppState>,
) -> Result<crate::archive::ArchiveInfo, String> {
    let _guard = begin_job(&state)?;
    let resolved = resolve_granted(&roots_of(&state), Path::new(&path))?;
    crate::archive::archive_info(&resolved, password.as_deref())
}

#[tauri::command]
pub fn folio_drive_archive_pack_ex(
    dest: String,
    sources: Vec<String>,
    password: Option<String>,
    level: Option<u32>,
    comment: Option<String>,
    encrypt_names: Option<bool>,
    volume_bytes: Option<u64>,
    state: State<AppState>,
) -> Result<(), String> {
    let _guard = begin_job(&state)?;
    let roots = roots_of(&state);
    let dest_path = resolve_granted(&roots, Path::new(&dest))?;
    let mut source_paths = Vec::with_capacity(sources.len());
    for raw in &sources {
        let src = resolve_granted(&roots, Path::new(raw))?;
        if src.is_dir() && is_under(&src, &dest_path) {
            return Err("Folio cannot copy a folder into itself.".into());
        }
        source_paths.push(src);
    }
    let opts = crate::archive::PackOptions {
        level,
        comment,
        encrypt_names: encrypt_names.unwrap_or(false),
    };
    crate::archive::pack_with_options(
        &dest_path,
        &source_paths,
        &state.drive_cancel,
        password.as_deref(),
        &opts,
        &|p| fs::symlink_metadata(p).map(|m| m.file_type().is_symlink()).unwrap_or(true),
    )?;
    if let Some(chunk) = volume_bytes.filter(|&v| v >= 1024) {
        let meta = fs::metadata(&dest_path).map_err(|e| e.to_string())?;
        if meta.len() > chunk {
            let parent = dest_path.parent().ok_or_else(|| "Invalid destination path.".to_string())?;
            let base = dest_path
                .file_name()
                .map(|n| n.to_string_lossy().to_string())
                .ok_or_else(|| "Invalid archive name.".to_string())?;
            let mut reader = fs::File::open(&dest_path).map_err(|e| e.to_string())?;
            let mut buf = vec![0u8; 64 * 1024];
            let mut part: u32 = 1;
            loop {
                let mut rem = chunk;
                let mut out: Option<fs::File> = None;
                let part_path = parent.join(format!("{base}.{part:03}"));
                while rem > 0 {
                    let want = (buf.len() as u64).min(rem) as usize;
                    let n = std::io::Read::read(&mut reader, &mut buf[..want]).map_err(|e| e.to_string())?;
                    if n == 0 {
                        break;
                    }
                    if out.is_none() {
                        out = Some(fs::File::create(&part_path).map_err(|e| e.to_string())?);
                    }
                    if let Some(f) = out.as_mut() {
                        std::io::Write::write_all(f, &buf[..n]).map_err(|e| e.to_string())?;
                    }
                    rem -= n as u64;
                }
                if out.is_none() {
                    break;
                }
                part += 1;
            }
            drop(reader);
            let _ = fs::remove_file(&dest_path);
        }
    }
    Ok(())
}

#[tauri::command]
pub fn folio_drive_archive_pack(
    dest: String,
    sources: Vec<String>,
    password: Option<String>,
    state: State<AppState>,
) -> Result<(), String> {
    let _guard = begin_job(&state)?;
    let roots = roots_of(&state);
    let dest_path = PathBuf::from(&dest);
    let parent = dest_path.parent().ok_or_else(|| "That archive cannot be saved.".to_string())?;
    resolve_granted(&roots, parent)?;
    if is_reparse_point(&dest_path) {
        return Err(DRIVE_LINK_ESCAPE.into());
    }
    if dest_path.is_dir() {
        return Err("The destination is a folder.".into());
    }
    let mut resolved_sources = Vec::new();
    for source in &sources {
        let path = Path::new(source);
        if is_reparse_point(path) {
            continue;
        }
        let resolved = resolve_granted(&roots, path)?;
        if pack_is_inside(&resolved, &dest_path) {
            return Err("Folio cannot copy a folder into itself.".into());
        }
        resolved_sources.push(resolved);
    }
    if resolved_sources.is_empty() {
        return Err("Choose files to pack.".into());
    }
    crate::archive::pack(&dest_path, &resolved_sources, &state.drive_cancel, password.as_deref(), &is_reparse_point)
}

#[tauri::command]
pub fn folio_drive_zip_remove(path: String, names: Vec<String>, state: State<AppState>) -> Result<(), String> {
    let _guard = begin_job(&state)?;
    let roots = roots_of(&state);
    rewrite_zip(Path::new(&path), &roots, |archive, writer| {
        for index in 0..archive.len() {
            let entry = archive.by_index(index).map_err(|err| err.to_string())?;
            if safe_zip_name(entry.name()).ok().filter(|safe| !safe.is_empty()).is_none() {
                continue;
            }
            if zip_entry_selected(entry.name(), &names) {
                continue;
            }
            writer.raw_copy_file(entry).map_err(|err| err.to_string())?;
        }
        Ok(())
    })
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DriveChecksum {
    pub sha256: String,
    pub crc32: String,
    pub size: u64,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ContentSearchMatch {
    pub path: String,
    pub snippet: String,
}

fn compute_checksum(path: &Path, cancel: &AtomicBool) -> Result<DriveChecksum, String> {
    use sha2::{Digest, Sha256};
    let mut file = File::open(path).map_err(|err| err.to_string())?;
    let size = file.metadata().map(|m| m.len()).unwrap_or(0);
    let mut hasher = Sha256::new();
    let mut crc = crc32fast::Hasher::new();
    let mut buf = [0u8; 64 * 1024];
    loop {
        if cancel.load(Ordering::Relaxed) {
            return Err("Cancelled.".into());
        }
        let n = file.read(&mut buf).map_err(|err| err.to_string())?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
        crc.update(&buf[..n]);
    }
    let sha256 = hasher.finalize().iter().map(|b| format!("{b:02x}")).collect::<String>();
    let crc32 = format!("{:08x}", crc.finalize());
    Ok(DriveChecksum { sha256, crc32, size })
}

fn batch_rename_paths(roots: &HashSet<PathBuf>, items: &[(String, String)]) -> Result<(), String> {
    let mut plan: Vec<(PathBuf, PathBuf)> = Vec::with_capacity(items.len());
    let mut targets = HashSet::new();
    for (src_str, new_name) in items {
        let src = resolve_granted(roots, Path::new(src_str))?;
        if is_grant_root(roots, &src) {
            return Err("Folio will not move the folder you allowed.".into());
        }
        if !single_name(new_name) {
            return Err("That file name is not usable.".into());
        }
        let parent = src.parent().ok_or_else(|| "That file cannot be renamed.".to_string())?;
        let dest = parent.join(new_name);
        if src == dest {
            continue;
        }
        let key = dest.to_string_lossy().to_lowercase();
        if !targets.insert(key) || dest.exists() {
            return Err("That name is already there.".into());
        }
        plan.push((src, dest));
    }
    for (src, dest) in plan {
        fs::rename(&src, &dest).map_err(|err| err.to_string())?;
    }
    Ok(())
}

fn extract_snippet(haystack: &str, needle_lower: &str) -> Option<String> {
    let lower = haystack.to_lowercase();
    let pos = lower.find(needle_lower)?;
    let start = haystack[..pos].char_indices().rev().nth(24).map(|(i, _)| i).unwrap_or(0);
    let end = haystack[pos..].char_indices().nth(60).map(|(i, _)| pos + i).unwrap_or(haystack.len());
    Some(haystack[start..end].replace(['\r', '\n'], " ").trim().to_string())
}

fn strip_xml_tags(xml: &str) -> String {
    let mut out = String::with_capacity(xml.len() / 2);
    let mut in_tag = false;
    for ch in xml.chars() {
        match ch {
            '<' => {
                in_tag = true;
                out.push(' ');
            }
            '>' => in_tag = false,
            _ if !in_tag => out.push(ch),
            _ => {}
        }
    }
    out
}

fn search_file_content(path: &Path, needle_lower: &str) -> Option<String> {
    let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("").to_lowercase();
    let meta = fs::metadata(path).ok()?;
    if meta.len() > 16 * 1024 * 1024 {
        return None;
    }
    match ext.as_str() {
        "txt" | "md" | "csv" | "tsv" | "html" | "htm" | "json" | "xml" | "rtf" => {
            let text = fs::read_to_string(path).ok()?;
            extract_snippet(&text, needle_lower)
        }
        "docx" | "odt" | "xlsx" | "pptx" | "tmdx" | "pmdx" | "prdx" => {
            let file = File::open(path).ok()?;
            let mut archive = ZipArchive::new(file).ok()?;
            for i in 0..archive.len() {
                let mut entry = archive.by_index(i).ok()?;
                let name = entry.name().to_lowercase();
                if !(name.ends_with(".xml") || name.ends_with(".rels")) || entry.size() > 4 * 1024 * 1024 {
                    continue;
                }
                let mut xml = String::new();
                if entry.read_to_string(&mut xml).is_ok() {
                    let plain = strip_xml_tags(&xml);
                    if let Some(snippet) = extract_snippet(&plain, needle_lower) {
                        return Some(snippet);
                    }
                }
            }
            None
        }
        _ => None,
    }
}

fn walk_content_search(
    dir: &Path,
    needle_lower: &str,
    cancel: &AtomicBool,
    out: &mut Vec<ContentSearchMatch>,
) -> Result<(), String> {
    if out.len() >= 100 {
        return Ok(());
    }
    let Ok(entries) = fs::read_dir(dir) else {
        return Ok(());
    };
    for entry in entries.flatten() {
        if cancel.load(Ordering::Relaxed) {
            return Err("Cancelled.".into());
        }
        if out.len() >= 100 {
            break;
        }
        let path = entry.path();
        if is_reparse_point(&path) {
            continue;
        }
        if path.is_dir() {
            walk_content_search(&path, needle_lower, cancel, out)?;
        } else if path.is_file() {
            if let Some(snippet) = search_file_content(&path, needle_lower) {
                out.push(ContentSearchMatch {
                    path: path.to_string_lossy().to_string(),
                    snippet,
                });
            }
        }
    }
    Ok(())
}

#[tauri::command]
pub fn folio_drive_checksum(path: String, state: State<AppState>) -> Result<DriveChecksum, String> {
    let _guard = begin_job(&state)?;
    let resolved = resolve_granted(&roots_of(&state), Path::new(&path))?;
    if !resolved.is_file() {
        return Err("Choose a file.".into());
    }
    compute_checksum(&resolved, &state.drive_cancel)
}

#[tauri::command]
pub fn folio_drive_batch_rename(items: Vec<(String, String)>, state: State<AppState>) -> Result<(), String> {
    let _guard = begin_job(&state)?;
    batch_rename_paths(&roots_of(&state), &items)
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DriveCommandOutput {
    pub exit_code: Option<i32>,
    pub stdout: String,
    pub stderr: String,
    pub truncated: bool,
}

const MAX_COMMAND_OUTPUT: usize = 64 * 1024;

fn truncate_utf8_bytes(bytes: &[u8]) -> (String, bool) {
    if bytes.len() <= MAX_COMMAND_OUTPUT {
        (String::from_utf8_lossy(bytes).into_owned(), false)
    } else {
        (String::from_utf8_lossy(&bytes[..MAX_COMMAND_OUTPUT]).into_owned(), true)
    }
}

fn walk_branch_entries(
    base: &Path,
    dir: &Path,
    cancel: &AtomicBool,
    out: &mut Vec<DriveEntry>,
) -> Result<(), String> {
    if cancelled(cancel) {
        return Err("Cancelled.".into());
    }
    if out.len() >= 10_000 {
        return Ok(());
    }
    let read_dir = match fs::read_dir(dir) {
        Ok(rd) => rd,
        Err(_) => return Ok(()),
    };
    for entry in read_dir.flatten() {
        if cancelled(cancel) || out.len() >= 10_000 {
            break;
        }
        let path = entry.path();
        let meta = match fs::symlink_metadata(&path) {
            Ok(m) => m,
            Err(_) => continue,
        };
        if meta.file_type().is_symlink() {
            continue;
        }
        if meta.is_dir() {
            walk_branch_entries(base, &path, cancel, out)?;
        } else if meta.is_file() {
            let rel = path
                .strip_prefix(base)
                .unwrap_or(&path)
                .to_string_lossy()
                .replace('\\', "/");
            let file_name = entry.file_name().to_string_lossy().to_string();
            let hidden = is_hidden_entry(&file_name, Some(&meta));
            let modified_ms = meta
                .modified()
                .ok()
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|d| d.as_millis() as u64);
            out.push(DriveEntry {
                name: rel,
                directory: false,
                size: Some(meta.len()),
                modified_ms,
                read_only: meta.permissions().readonly(),
                link: false,
                hidden,
            });
        }
    }
    Ok(())
}

#[tauri::command]
pub fn folio_drive_branch_list(root: String, state: State<AppState>) -> Result<Vec<DriveEntry>, String> {
    let _guard = begin_job(&state)?;
    let resolved = resolve_granted(&roots_of(&state), Path::new(&root))?;
    if !resolved.is_dir() {
        return Err("Choose an existing folder.".into());
    }
    let mut out = Vec::new();
    walk_branch_entries(&resolved, &resolved, &state.drive_cancel, &mut out)?;
    Ok(out)
}

#[tauri::command]
pub fn folio_drive_set_attributes(
    paths: Vec<String>,
    read_only: Option<bool>,
    modified_ms: Option<i64>,
    state: State<AppState>,
) -> Result<(), String> {
    let _guard = begin_job(&state)?;
    let roots = roots_of(&state);
    for raw in paths {
        let resolved = resolve_granted(&roots, Path::new(&raw))?;
        if let Some(ro) = read_only {
            let mut perms = fs::metadata(&resolved)
                .map_err(|err| err.to_string())?
                .permissions();
            perms.set_readonly(ro);
            fs::set_permissions(&resolved, perms).map_err(|err| err.to_string())?;
        }
        if let Some(ms) = modified_ms {
            if ms >= 0 && resolved.is_file() {
                let target_time = std::time::UNIX_EPOCH + std::time::Duration::from_millis(ms as u64);
                let file = fs::OpenOptions::new()
                    .write(true)
                    .open(&resolved)
                    .map_err(|err| err.to_string())?;
                file.set_modified(target_time).map_err(|err| err.to_string())?;
            }
        }
    }
    Ok(())
}

#[tauri::command]
pub fn folio_drive_split_file(
    source: String,
    dest_dir: String,
    chunk_bytes: u64,
    state: State<AppState>,
) -> Result<Vec<String>, String> {
    let _guard = begin_job(&state)?;
    if chunk_bytes < 1024 {
        return Err("Chunk size must be at least 1024 bytes.".into());
    }
    let roots = roots_of(&state);
    let src = resolve_granted(&roots, Path::new(&source))?;
    if !src.is_file() {
        return Err("Choose a file to split.".into());
    }
    let dest = resolve_granted(&roots, Path::new(&dest_dir))?;
    if !dest.is_dir() {
        return Err("Choose an existing destination folder.".into());
    }
    let base_name = src
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .ok_or_else(|| "Invalid file name.".to_string())?;
    let mut reader = fs::File::open(&src).map_err(|err| err.to_string())?;
    let mut created = Vec::new();
    let mut part: u32 = 1;
    let mut buf = vec![0u8; 64 * 1024];

    loop {
        if cancelled(&state.drive_cancel) {
            return Err("Cancelled.".into());
        }
        if part > 999 {
            return Err("Too many parts (maximum 999).".into());
        }
        let mut remaining = chunk_bytes;
        let mut part_file: Option<fs::File> = None;
        let part_path = dest.join(format!("{base_name}.{part:03}"));

        while remaining > 0 {
            let want = (buf.len() as u64).min(remaining) as usize;
            let n = std::io::Read::read(&mut reader, &mut buf[..want]).map_err(|err| err.to_string())?;
            if n == 0 {
                break;
            }
            if part_file.is_none() {
                part_file = Some(fs::File::create(&part_path).map_err(|err| err.to_string())?);
            }
            if let Some(f) = part_file.as_mut() {
                std::io::Write::write_all(f, &buf[..n]).map_err(|err| err.to_string())?;
            }
            remaining -= n as u64;
        }
        if part_file.is_none() {
            break;
        }
        created.push(part_path.to_string_lossy().to_string());
        part += 1;
    }
    Ok(created)
}

#[tauri::command]
pub fn folio_drive_combine_files(
    sources: Vec<String>,
    dest_path: String,
    state: State<AppState>,
) -> Result<(), String> {
    let _guard = begin_job(&state)?;
    if sources.is_empty() {
        return Err("Choose files to combine.".into());
    }
    let roots = roots_of(&state);
    let mut resolved_sources = Vec::with_capacity(sources.len());
    for raw in &sources {
        let p = resolve_granted(&roots, Path::new(raw))?;
        if !p.is_file() {
            return Err("Every source part must be a file.".into());
        }
        resolved_sources.push(p);
    }
    let dest = resolve_granted(&roots, Path::new(&dest_path))?;
    let parent = dest.parent().ok_or_else(|| "Invalid destination path.".to_string())?;
    let tmp = parent.join(format!(".folio-combine-{}.tmp", JOB_IDS.fetch_add(1, Ordering::Relaxed)));
    let mut out = fs::File::create(&tmp).map_err(|err| err.to_string())?;
    let mut buf = vec![0u8; 64 * 1024];
    for src in resolved_sources {
        if cancelled(&state.drive_cancel) {
            let _ = fs::remove_file(&tmp);
            return Err("Cancelled.".into());
        }
        let mut inp = fs::File::open(&src).map_err(|err| err.to_string())?;
        loop {
            let n = std::io::Read::read(&mut inp, &mut buf).map_err(|err| err.to_string())?;
            if n == 0 {
                break;
            }
            std::io::Write::write_all(&mut out, &buf[..n]).map_err(|err| err.to_string())?;
        }
    }
    drop(out);
    if dest.exists() {
        let _ = fs::remove_file(&dest);
    }
    fs::rename(&tmp, &dest).map_err(|err| {
        let _ = fs::remove_file(&tmp);
        err.to_string()
    })?;
    Ok(())
}

#[tauri::command]
pub fn folio_drive_write_file(
    path: String,
    bytes: Vec<u8>,
    state: State<AppState>,
) -> Result<(), String> {
    let _guard = begin_job(&state)?;
    let resolved = resolve_granted(&roots_of(&state), Path::new(&path))?;
    if resolved.is_dir() {
        return Err("Choose a file, not a folder.".into());
    }
    let parent = resolved
        .parent()
        .ok_or_else(|| "Invalid file path.".to_string())?;
    let tmp = parent.join(format!(
        ".folio-edit-{}.tmp",
        JOB_IDS.fetch_add(1, Ordering::Relaxed)
    ));
    fs::write(&tmp, &bytes).map_err(|err| err.to_string())?;
    if resolved.exists() {
        let backup = parent.join(format!(
            ".folio-edit-bak-{}.tmp",
            JOB_IDS.fetch_add(1, Ordering::Relaxed)
        ));
        if let Err(err) = fs::rename(&resolved, &backup) {
            let _ = fs::remove_file(&tmp);
            return Err(err.to_string());
        }
        if let Err(err) = fs::rename(&tmp, &resolved) {
            let _ = fs::rename(&backup, &resolved);
            let _ = fs::remove_file(&tmp);
            return Err(err.to_string());
        }
        let _ = fs::remove_file(&backup);
    } else if let Err(err) = fs::rename(&tmp, &resolved) {
        let _ = fs::remove_file(&tmp);
        return Err(err.to_string());
    }
    Ok(())
}

#[tauri::command]
pub fn folio_drive_run_command(
    cwd: String,
    command: String,
    state: State<AppState>,
) -> Result<DriveCommandOutput, String> {
    let trimmed = command.trim();
    if trimmed.is_empty() {
        return Err("Enter a command to run.".into());
    }
    let dir = resolve_granted(&roots_of(&state), Path::new(&cwd))?;
    if !dir.is_dir() {
        return Err("Choose an existing folder.".into());
    }
    #[cfg(windows)]
    let output = std::process::Command::new("cmd")
        .args(["/C", trimmed])
        .current_dir(&dir)
        .output()
        .map_err(|err| format!("Failed to run command: {err}"))?;
    #[cfg(not(windows))]
    let output = std::process::Command::new("sh")
        .args(["-c", trimmed])
        .current_dir(&dir)
        .output()
        .map_err(|err| format!("Failed to run command: {err}"))?;

    let (stdout, out_trunc) = truncate_utf8_bytes(&output.stdout);
    let (stderr, err_trunc) = truncate_utf8_bytes(&output.stderr);
    Ok(DriveCommandOutput {
        exit_code: output.status.code(),
        stdout,
        stderr,
        truncated: out_trunc || err_trunc,
    })
}

#[tauri::command]
pub fn folio_drive_content_search(root: String, query: String, state: State<AppState>) -> Result<Vec<ContentSearchMatch>, String> {
    let _guard = begin_job(&state)?;
    let needle = query.trim().to_lowercase();
    if needle.is_empty() {
        return Ok(Vec::new());
    }
    let resolved = resolve_granted(&roots_of(&state), Path::new(&root))?;
    let mut matches = Vec::new();
    walk_content_search(&resolved, &needle, &state.drive_cancel, &mut matches)?;
    Ok(matches)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::AtomicBool;

    fn scratch() -> PathBuf {
        let dir = std::env::temp_dir().join(format!("folio-drive-{}-{}", std::process::id(), JOB_IDS.fetch_add(1, Ordering::Relaxed)));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        canonical_path(&dir).unwrap()
    }

    #[test]
    fn grant_rejects_sibling_prefix_parent_and_missing_root() {
        let root = scratch();
        let granted = root.join("temp");
        let sibling = root.join("template");
        fs::create_dir_all(granted.join("nested")).unwrap();
        fs::create_dir_all(&sibling).unwrap();
        let mut roots = HashSet::new();
        roots.insert(canonical_path(&granted).unwrap());

        assert!(resolve_granted(&roots, &granted.join("nested")).is_ok());
        assert!(resolve_granted(&roots, &granted.join("missing").join("file.txt")).is_ok());
        assert_eq!(
            resolve_granted(&roots, &sibling.join("a.txt")).unwrap_err(),
            DRIVE_GRANT_REQUIRED
        );
        assert!(resolve_granted(&roots, &granted.join("..").join("template")).is_err());
        assert!(resolve_granted(&roots, &root.join("nope").join("file")).is_err());

        #[cfg(windows)]
        {
            use std::os::windows::fs::symlink_dir;
            let link = granted.join("link-out");
            if symlink_dir(&sibling, &link).is_ok() {
                assert!(resolve_granted(&roots, &link).is_err());
            }
        }
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn copy_refuses_a_folder_inside_itself() {
        let root = scratch();
        let source = root.join("folder");
        fs::create_dir_all(source.join("child")).unwrap();
        let roots = HashSet::from([canonical_path(&root).unwrap()]);
        let cancel = AtomicBool::new(false);
        let err = transfer_trees(
            &roots,
            &[source.clone()],
            &source.join("child"),
            Collision::Overwrite,
            false,
            &cancel,
            "1",
            |_| {},
        )
        .unwrap_err();
        assert_eq!(err, "Folio cannot copy a folder into itself.");
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn copy_replaces_through_a_temp_name() {
        let root = scratch();
        let left = root.join("left");
        let right = root.join("right");
        fs::create_dir_all(&left).unwrap();
        fs::create_dir_all(&right).unwrap();
        fs::write(left.join("note.txt"), b"hello folio").unwrap();
        fs::write(right.join("note.txt"), b"old").unwrap();
        let roots = HashSet::from([canonical_path(&root).unwrap()]);
        let cancel = AtomicBool::new(false);
        transfer_trees(
            &roots,
            &[left.join("note.txt")],
            &right,
            Collision::Overwrite,
            false,
            &cancel,
            "2",
            |_| {},
        )
        .unwrap();
        assert_eq!(fs::read(right.join("note.txt")).unwrap(), b"hello folio");
        assert!(!right.join(".note.txt.folio-copy").exists());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn wildcard_and_zip_slip_names() {
        assert!(wildcard_match("*.txt", "Notes.TXT"));
        assert!(!wildcard_match("*.txt", "notes.text"));
        assert!(wildcard_match("a?c", "abc"));
        assert!(wildcard_match("*", "anything"));
        assert!(safe_zip_name("docs/a.txt").is_ok());
        assert!(safe_zip_name("../evil.txt").is_err());
        assert!(safe_zip_name("/etc/passwd").is_err());
        assert!(safe_zip_name("docs/../../evil.txt").is_err());
    }

    #[test]
    fn extract_skips_a_zip_slip_entry() {
        let root = scratch();
        let zip_path = root.join("pack.zip");
        let dest = root.join("out");
        fs::create_dir_all(&dest).unwrap();
        fs::write(root.join("outside.txt"), b"safe").unwrap();
        {
            let file = File::create(&zip_path).unwrap();
            let mut writer = ZipWriter::new(file);
            let options = SimpleFileOptions::default();
            writer.start_file("../evil.txt", options).unwrap();
            writer.write_all(b"nope").unwrap();
            writer.start_file("ok.txt", options).unwrap();
            writer.write_all(b"yes").unwrap();
            writer.finish().unwrap();
        }
        let roots = HashSet::from([canonical_path(&root).unwrap()]);
        let cancel = AtomicBool::new(false);
        extract_archive(
            &zip_path,
            &["../evil.txt".to_string(), "ok.txt".to_string()],
            &dest,
            Collision::Overwrite,
            &roots,
            &cancel,
            None,
        )
        .unwrap();
        assert_eq!(fs::read(dest.join("ok.txt")).unwrap(), b"yes");
        assert!(!root.join("evil.txt").exists());
        assert!(!dest.join("evil.txt").exists());
        assert_eq!(fs::read(root.join("outside.txt")).unwrap(), b"safe");
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn extract_to_stem_uses_the_archive_name() {
        let root = scratch();
        let source = root.join("note.txt");
        fs::write(&source, b"hello folio").unwrap();
        let archive = root.join("Report.tar.gz");
        let cancel = AtomicBool::new(false);
        crate::archive::pack(&archive, &[source], &cancel, None, &|_| false).unwrap();
        let roots = HashSet::from([canonical_path(&root).unwrap()]);
        let folder = stem_destination(&archive, &roots, Collision::Overwrite).unwrap().unwrap();
        assert_eq!(folder.file_name().unwrap(), "Report");
        extract_archive(&archive, &[], &folder, Collision::Overwrite, &roots, &cancel, None).unwrap();
        assert_eq!(fs::read(folder.join("note.txt")).unwrap(), b"hello folio");
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn pack_refuses_a_destination_inside_the_source() {
        let root = scratch();
        let folder = root.join("Photos");
        fs::create_dir_all(&folder).unwrap();
        fs::write(folder.join("a.txt"), b"a").unwrap();
        let roots = HashSet::from([canonical_path(&root).unwrap()]);
        let dest = folder.join("Photos.zip");
        assert!(pack_is_inside(&folder, &dest));
        let outside = root.join("Photos.zip");
        assert!(!pack_is_inside(&folder, &outside));
        crate::archive::pack(&outside, &[folder], &AtomicBool::new(false), None, &|_| false).unwrap();
        assert!(outside.is_file());
        let _ = resolve_granted(&roots, &outside).unwrap();
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn grant_rejects_a_canonical_target_outside_the_root() {
        let root = scratch();
        let granted = root.join("temp");
        let outside = root.join("template").join("secret.txt");
        fs::create_dir_all(&granted).unwrap();
        fs::create_dir_all(outside.parent().unwrap()).unwrap();
        fs::write(&outside, b"secret").unwrap();
        let granted = canonical_path(&granted).unwrap();
        let outside_canon = canonical_path(&outside).unwrap();
        let roots = HashSet::from([granted.clone()]);
        let lexical = granted.join("link");
        assert_eq!(confirm_grant(&roots, &lexical, &outside_canon).unwrap_err(), DRIVE_LINK_ESCAPE);
        let state = AppState::default();
        assert!(allow_resolved_file(&state, &roots, &outside).is_err());
        assert!(!state.is_allowed(&outside));
        assert!(!state.is_allowed(&outside_canon));
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn move_skip_leaves_the_source_file() {
        let root = scratch();
        let left = root.join("left");
        let right = root.join("right");
        fs::create_dir_all(&left).unwrap();
        fs::create_dir_all(&right).unwrap();
        fs::write(left.join("note.txt"), b"keep").unwrap();
        fs::write(right.join("note.txt"), b"old").unwrap();
        let roots = HashSet::from([canonical_path(&root).unwrap()]);
        let cancel = AtomicBool::new(false);
        transfer_trees(
            &roots,
            &[left.join("note.txt")],
            &right,
            Collision::Skip,
            true,
            &cancel,
            "3",
            |_| {},
        )
        .unwrap();
        assert_eq!(fs::read(left.join("note.txt")).unwrap(), b"keep");
        assert_eq!(fs::read(right.join("note.txt")).unwrap(), b"old");
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn delete_refuses_the_grant_root() {
        let root = scratch();
        let granted = canonical_path(&root).unwrap();
        let child = granted.join("note.txt");
        fs::write(&child, b"x").unwrap();
        let roots = HashSet::from([granted.clone()]);
        assert!(is_grant_root(&roots, &root));
        assert!(!is_grant_root(&roots, &child));
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn read_limited_rejects_a_longer_file() {
        let err = read_exact_capped(&b"abcdef"[..], 6, 4).unwrap_err();
        assert_eq!(err, TOO_LARGE);
    }

    #[test]
    fn checksum_and_batch_rename_and_content_search() {
        let root = scratch();
        let a = root.join("alpha.txt");
        let b = root.join("beta.txt");
        fs::write(&a, b"hello folio world").unwrap();
        fs::write(&b, b"nothing here").unwrap();

        let sum = compute_checksum(&a, &AtomicBool::new(false)).unwrap();
        assert_eq!(sum.size, 17);
        assert_eq!(sum.sha256.len(), 64);
        assert_eq!(sum.crc32.len(), 8);

        let roots = HashSet::from([canonical_path(&root).unwrap()]);
        let err = batch_rename_paths(&roots, &[(a.to_string_lossy().into(), "beta.txt".into())]).unwrap_err();
        assert_eq!(err, "That name is already there.");

        batch_rename_paths(&roots, &[(a.to_string_lossy().into(), "gamma.txt".into())]).unwrap();
        assert!(root.join("gamma.txt").exists());

        let mut hits = Vec::new();
        walk_content_search(&root, "folio", &AtomicBool::new(false), &mut hits).unwrap();
        assert_eq!(hits.len(), 1);
        assert!(hits[0].path.ends_with("gamma.txt"));
        assert!(hits[0].snippet.contains("folio"));

        let _ = fs::remove_dir_all(&root);
    }
}
