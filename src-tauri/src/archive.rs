//! Archive list, extract, and pack for File drive.
//!
//! UnRAR source code may be used in any software to handle RAR archives
//! without limitations free of charge, but cannot be used to develop RAR
//! (WinRAR) compatible archiver and to re-create RAR compression algorithm,
//! which is proprietary. Distribution of modified UnRAR source code in
//! separate form or as a part of other software is permitted, provided that
//! full text of this paragraph, starting from "UnRAR source code" words, is
//! included in license, or in documentation if license is not available, and
//! in source code comments of resulting package.
//!
//! This module lists and extracts RAR. It does not write RAR.

use std::fs::{self, File};
use std::io::{self, Read, Seek, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};

use flate2::read::GzDecoder;
use flate2::write::GzEncoder;
use flate2::Compression;
use sevenz_rust2::encoder_options::Lzma2Options;
use sevenz_rust2::{ArchiveEntry, ArchiveReader, ArchiveWriter, Password};
use tar::EntryType;
use unrar_rs::{detect_encryption, EncryptionStatus, RarArchive};
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

pub const PASSWORD_PROTECTED: &str = "This archive is password-protected.";
pub const WRONG_PASSWORD: &str = "That password is incorrect.";
pub const MULTI_VOLUME: &str = "Folio cannot open a multi-volume archive.";
pub const RAR_WRITE: &str = "Folio cannot save a RAR archive. Choose 7z or zip.";
pub const TOO_LARGE: &str = "That file is larger than Folio can read here.";
pub const UNSAFE_ENTRY: &str = "That archive entry is not a safe path.";
const ENTRY_LIMIT: u64 = 8 * 1024 * 1024 * 1024;
const JOB_LIMIT: u64 = 8 * 1024 * 1024 * 1024;
const READ_CAP: u64 = 64 * 1024 * 1024;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ArchiveKind {
    Zip,
    SevenZ,
    Rar,
    Tar,
    TarGz,
    TarBz2,
    TarXz,
    TarZst,
    Gz,
    Bz2,
    Xz,
    Zst,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum NameCollision {
    Overwrite,
    Skip,
    Rename,
    Fail,
}

#[derive(Clone, Debug)]
pub struct ListedEntry {
    pub name: String,
    pub directory: bool,
    pub size: u64,
}

pub fn is_multi_volume(file_name: &str) -> bool {
    let lower = file_name.to_lowercase();
    if lower.ends_with(".001")
        && (lower.contains(".7z.") || lower.contains(".zip.") || lower.contains(".rar."))
    {
        return true;
    }
    if lower.ends_with(".r00") || lower.ends_with(".r01") {
        return true;
    }
    if let Some(rest) = lower.strip_suffix(".rar") {
        if let Some(index) = rest.rfind(".part") {
            let digits = &rest[index + 5..];
            if !digits.is_empty() && digits.chars().all(|ch| ch.is_ascii_digit()) {
                return true;
            }
        }
    }
    false
}

pub fn archive_folder_stem(file_name: &str) -> String {
    let lower = file_name.to_lowercase();
    let suffixes = [
        ".tar.gz", ".tar.bz2", ".tar.xz", ".tar.zst", ".tbz2", ".tbz", ".tgz", ".txz", ".7z", ".zip", ".rar",
        ".tar", ".gz", ".bz2", ".xz", ".zst",
    ];
    let mut end = file_name.len();
    for suffix in suffixes {
        if lower.ends_with(suffix) {
            end = file_name.len() - suffix.len();
            break;
        }
    }
    let stem = file_name[..end].trim().trim_end_matches(['.', ' ']);
    if stem.is_empty() || stem == "." || stem == ".." {
        "archive".to_string()
    } else {
        stem.to_string()
    }
}

pub fn kind_from_name(file_name: &str) -> Result<ArchiveKind, String> {
    if is_multi_volume(file_name) {
        return Err(MULTI_VOLUME.into());
    }
    let lower = file_name.to_lowercase();
    let kind = if lower.ends_with(".tar.gz") || lower.ends_with(".tgz") {
        ArchiveKind::TarGz
    } else if lower.ends_with(".tar.bz2") || lower.ends_with(".tbz2") || lower.ends_with(".tbz") {
        ArchiveKind::TarBz2
    } else if lower.ends_with(".tar.xz") || lower.ends_with(".txz") {
        ArchiveKind::TarXz
    } else if lower.ends_with(".tar.zst") {
        ArchiveKind::TarZst
    } else if lower.ends_with(".7z") {
        ArchiveKind::SevenZ
    } else if lower.ends_with(".zip") {
        ArchiveKind::Zip
    } else if lower.ends_with(".rar") {
        ArchiveKind::Rar
    } else if lower.ends_with(".tar") {
        ArchiveKind::Tar
    } else if lower.ends_with(".gz") {
        ArchiveKind::Gz
    } else if lower.ends_with(".bz2") {
        ArchiveKind::Bz2
    } else if lower.ends_with(".xz") {
        ArchiveKind::Xz
    } else if lower.ends_with(".zst") {
        ArchiveKind::Zst
    } else {
        return Err("Folio cannot open this type.".into());
    };
    Ok(kind)
}

pub fn is_archive_name(file_name: &str) -> bool {
    is_multi_volume(file_name) || kind_from_name(file_name).is_ok()
}

fn file_name_of(path: &Path) -> Result<String, String> {
    path.file_name()
        .map(|name| name.to_string_lossy().to_string())
        .filter(|name| !name.is_empty() && name != "." && name != ".." && !name.contains(['/', '\\', ':', '\0']))
        .ok_or_else(|| "That file name is not usable.".to_string())
}

pub fn safe_entry_name(name: &str) -> Result<String, String> {
    let normalized = name.replace('\\', "/");
    if normalized.starts_with('/') || normalized.contains(':') {
        return Err(UNSAFE_ENTRY.into());
    }
    let mut parts = Vec::new();
    for part in normalized.split('/') {
        if part.is_empty() || part == "." {
            continue;
        }
        if part == ".." || part.contains('\0') {
            return Err(UNSAFE_ENTRY.into());
        }
        parts.push(part);
    }
    Ok(parts.join("/"))
}

fn entry_selected(entry_name: &str, names: &[String]) -> bool {
    if names.is_empty() {
        return true;
    }
    let Ok(safe) = safe_entry_name(entry_name) else {
        return false;
    };
    names.iter().any(|name| {
        let Ok(wanted) = safe_entry_name(name) else {
            return false;
        };
        let wanted_dir = name.ends_with('/') || name.ends_with('\\');
        safe == wanted || (wanted_dir && (safe == wanted || safe.starts_with(&format!("{wanted}/"))))
    })
}

fn cancelled(flag: &AtomicBool) -> Result<(), String> {
    if flag.load(Ordering::SeqCst) {
        Err("Cancelled.".into())
    } else {
        Ok(())
    }
}

fn map_password(err: impl ToString, has_password: bool) -> String {
    let text = err.to_string().to_lowercase();
    if text.contains("password") || text.contains("encrypt") || text.contains("aes") || text.contains("decrypt") || text.contains("crc") {
        if has_password {
            WRONG_PASSWORD.into()
        } else {
            PASSWORD_PROTECTED.into()
        }
    } else {
        err.to_string()
    }
}

struct Budget {
    written: u64,
}

impl Budget {
    fn note_declared(&self, size: u64) -> Result<(), String> {
        if size > ENTRY_LIMIT || self.written.saturating_add(size) > JOB_LIMIT {
            Err(TOO_LARGE.into())
        } else {
            Ok(())
        }
    }

    fn copy(&mut self, reader: &mut dyn Read, writer: &mut dyn Write, cancel: &AtomicBool) -> Result<(), String> {
        let mut buf = [0u8; 64 * 1024];
        loop {
            cancelled(cancel)?;
            let read = reader.read(&mut buf).map_err(|err| err.to_string())?;
            if read == 0 {
                return Ok(());
            }
            self.written = self.written.saturating_add(read as u64);
            if self.written > JOB_LIMIT {
                return Err(TOO_LARGE.into());
            }
            writer.write_all(&buf[..read]).map_err(|err| err.to_string())?;
        }
    }
}

fn read_capped(mut reader: impl Read, reported: u64, max_bytes: usize) -> Result<Vec<u8>, String> {
    let cap = (max_bytes as u64).min(READ_CAP);
    if reported > cap {
        return Err(TOO_LARGE.into());
    }
    let mut buf = Vec::new();
    let mut chunk = [0u8; 8192];
    loop {
        let read = reader.read(&mut chunk).map_err(|err| err.to_string())?;
        if read == 0 {
            break;
        }
        if (buf.len() + read) as u64 > cap {
            return Err(TOO_LARGE.into());
        }
        buf.extend_from_slice(&chunk[..read]);
    }
    Ok(buf)
}

fn listed(name: String, directory: bool, size: u64) -> ListedEntry {
    ListedEntry {
        name: if directory && !name.ends_with('/') {
            format!("{name}/")
        } else {
            name
        },
        directory,
        size,
    }
}

pub fn list(path: &Path, password: Option<&str>) -> Result<Vec<ListedEntry>, String> {
    let name = file_name_of(path)?;
    match kind_from_name(&name)? {
        ArchiveKind::Zip => list_zip(path, password),
        ArchiveKind::SevenZ => list_7z(path, password),
        ArchiveKind::Rar => list_rar(path, password),
        ArchiveKind::Tar | ArchiveKind::TarGz | ArchiveKind::TarBz2 | ArchiveKind::TarXz | ArchiveKind::TarZst => {
            list_tar(path, kind_from_name(&name)?)
        }
        ArchiveKind::Gz | ArchiveKind::Bz2 | ArchiveKind::Xz | ArchiveKind::Zst => {
            Ok(vec![listed(single_entry_name(&name), false, 0)])
        }
    }
}

pub fn read_entry(path: &Path, name: &str, max_bytes: usize, password: Option<&str>) -> Result<Vec<u8>, String> {
    let file_name = file_name_of(path)?;
    let wanted = safe_entry_name(name)?;
    if wanted.is_empty() {
        return Err(UNSAFE_ENTRY.into());
    }
    match kind_from_name(&file_name)? {
        ArchiveKind::Zip => read_zip(path, &wanted, max_bytes, password),
        ArchiveKind::SevenZ => read_7z(path, &wanted, max_bytes, password),
        ArchiveKind::Rar => read_rar(path, &wanted, max_bytes, password),
        kind @ (ArchiveKind::Tar | ArchiveKind::TarGz | ArchiveKind::TarBz2 | ArchiveKind::TarXz | ArchiveKind::TarZst) => {
            read_tar(path, kind, &wanted, max_bytes)
        }
        ArchiveKind::Gz | ArchiveKind::Bz2 | ArchiveKind::Xz | ArchiveKind::Zst => {
            if wanted != single_entry_name(&file_name) {
                return Err("That archive entry is not there.".into());
            }
            read_single(path, kind_from_name(&file_name)?, max_bytes)
        }
    }
}

pub fn extract(
    archive_path: &Path,
    names: &[String],
    dest_dir: &Path,
    collision: NameCollision,
    cancel: &AtomicBool,
    password: Option<&str>,
    allow: &dyn Fn(&Path) -> Result<(), String>,
) -> Result<(), String> {
    allow(archive_path)?;
    allow(dest_dir)?;
    if !dest_dir.is_dir() {
        return Err("The destination is not a folder.".into());
    }
    let file_name = file_name_of(archive_path)?;
    match kind_from_name(&file_name)? {
        ArchiveKind::Zip => extract_zip(archive_path, names, dest_dir, collision, cancel, password, allow),
        ArchiveKind::SevenZ => extract_7z(archive_path, names, dest_dir, collision, cancel, password, allow),
        ArchiveKind::Rar => extract_rar(archive_path, names, dest_dir, collision, cancel, password, allow),
        kind @ (ArchiveKind::Tar | ArchiveKind::TarGz | ArchiveKind::TarBz2 | ArchiveKind::TarXz | ArchiveKind::TarZst) => {
            extract_tar(archive_path, kind, names, dest_dir, collision, cancel, allow)
        }
        kind @ (ArchiveKind::Gz | ArchiveKind::Bz2 | ArchiveKind::Xz | ArchiveKind::Zst) => {
            extract_single(archive_path, kind, &file_name, dest_dir, collision, cancel, allow)
        }
    }
}

pub fn pack(
    dest: &Path,
    sources: &[PathBuf],
    cancel: &AtomicBool,
    password: Option<&str>,
    skip_link: &dyn Fn(&Path) -> bool,
) -> Result<(), String> {
    if sources.is_empty() {
        return Err("Choose files to pack.".into());
    }
    let file_name = file_name_of(dest)?;
    let kind = kind_from_name(&file_name)?;
    if matches!(kind, ArchiveKind::Rar) {
        return Err(RAR_WRITE.into());
    }
    if matches!(kind, ArchiveKind::Gz | ArchiveKind::Bz2 | ArchiveKind::Xz | ArchiveKind::Zst) {
        if sources.len() != 1 {
            return Err("Choose one file for this archive format.".into());
        }
        let source = &sources[0];
        if skip_link(source) {
            return Err("That link stays where it is. Folio will not follow it.".into());
        }
        let meta = fs::symlink_metadata(source).map_err(|err| err.to_string())?;
        if !meta.is_file() {
            return Err("Choose one file for this archive format.".into());
        }
        return pack_single(dest, source, kind, cancel);
    }
    match kind {
        ArchiveKind::Zip => pack_zip(dest, sources, cancel, password, skip_link),
        ArchiveKind::SevenZ => pack_7z(dest, sources, cancel, password, skip_link),
        ArchiveKind::Tar | ArchiveKind::TarGz | ArchiveKind::TarBz2 | ArchiveKind::TarXz | ArchiveKind::TarZst => {
            pack_tar(dest, kind, sources, cancel, skip_link)
        }
        ArchiveKind::Rar | ArchiveKind::Gz | ArchiveKind::Bz2 | ArchiveKind::Xz | ArchiveKind::Zst => unreachable!(),
    }
}

fn single_entry_name(file_name: &str) -> String {
    let lower = file_name.to_lowercase();
    for suffix in [".gz", ".bz2", ".xz", ".zst"] {
        if lower.ends_with(suffix) {
            let stem = &file_name[..file_name.len() - suffix.len()];
            if !stem.is_empty() {
                return stem.to_string();
            }
        }
    }
    "file".to_string()
}

struct Placement {
    tops: std::collections::HashMap<String, Option<PathBuf>>,
}

impl Placement {
    fn path_for(
        &mut self,
        dest_dir: &Path,
        relative: &str,
        collision: NameCollision,
        allow: &dyn Fn(&Path) -> Result<(), String>,
    ) -> Result<Option<PathBuf>, String> {
        let top = relative.split('/').next().unwrap_or(relative).to_string();
        let top_dest = if let Some(planned) = self.tops.get(&top) {
            planned.clone()
        } else {
            let direct = dest_dir.join(&top);
            let planned = if !direct.exists() {
                Some(direct)
            } else {
                match collision {
                    NameCollision::Skip => None,
                    NameCollision::Overwrite => Some(direct),
                    NameCollision::Rename => Some(unique_dest(dest_dir, &top)),
                    NameCollision::Fail => return Err(format!("DRIVE_CONFLICT:{top}")),
                }
            };
            self.tops.insert(top.clone(), planned.clone());
            planned
        };
        let Some(top_dest) = top_dest else {
            return Ok(None);
        };
        let rest = relative.split_once('/').map(|(_, rest)| rest).unwrap_or("");
        let output = if rest.is_empty() { top_dest } else { top_dest.join(rest) };
        allow(&output)?;
        Ok(Some(output))
    }
}

fn unique_dest(directory: &Path, name: &str) -> PathBuf {
    let direct = directory.join(name);
    if !direct.exists() {
        return direct;
    }
    let parsed = Path::new(name);
    let stem = parsed.file_stem().map(|value| value.to_string_lossy().to_string()).unwrap_or_else(|| name.to_string());
    let ext = parsed.extension().map(|value| format!(".{}", value.to_string_lossy())).unwrap_or_default();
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

fn write_reader(
    reader: &mut dyn Read,
    output: &Path,
    directory: bool,
    declared: u64,
    budget: &mut Budget,
    cancel: &AtomicBool,
    allow: &dyn Fn(&Path) -> Result<(), String>,
) -> Result<(), String> {
    if directory {
        allow(output)?;
        fs::create_dir_all(output).map_err(|err| err.to_string())?;
        return Ok(());
    }
    budget.note_declared(declared)?;
    if let Some(parent) = output.parent() {
        allow(parent)?;
        fs::create_dir_all(parent).map_err(|err| err.to_string())?;
    }
    allow(output)?;
    let mut file = File::create(output).map_err(|err| err.to_string())?;
    budget.copy(reader, &mut file, cancel)
}

fn zip_entry_by_index<'a>(
    archive: &'a mut ZipArchive<File>,
    index: usize,
    password: Option<&str>,
) -> Result<zip::read::ZipFile<'a, File>, String> {
    let clean_pw = password.filter(|p| !p.is_empty());
    if let Some(pw) = clean_pw {
        match archive.by_index_decrypt(index, pw.as_bytes()) {
            Ok(entry) => Ok(entry),
            Err(zip::result::ZipError::InvalidPassword) => Err(WRONG_PASSWORD.into()),
            Err(err) => Err(map_password(err, true)),
        }
    } else {
        let entry = archive.by_index(index).map_err(|err| map_password(err, false))?;
        if entry.encrypted() {
            return Err(PASSWORD_PROTECTED.into());
        }
        Ok(entry)
    }
}

fn list_zip(path: &Path, password: Option<&str>) -> Result<Vec<ListedEntry>, String> {
    let file = File::open(path).map_err(|err| err.to_string())?;
    let mut archive = ZipArchive::new(file).map_err(|err| map_password(err, password.is_some()))?;
    let mut entries = Vec::new();
    for index in 0..archive.len() {
        let entry = zip_entry_by_index(&mut archive, index, password)?;
        let Ok(safe) = safe_entry_name(entry.name()) else {
            continue;
        };
        if safe.is_empty() {
            continue;
        }
        if unix_symlink(entry.unix_mode()) {
            continue;
        }
        let directory = entry.is_dir() || entry.name().ends_with('/');
        entries.push(listed(safe, directory, entry.size()));
    }
    Ok(entries)
}

fn unix_symlink(mode: Option<u32>) -> bool {
    mode.map(|value| value & 0o170000 == 0o120000).unwrap_or(false)
}

fn read_zip(path: &Path, wanted: &str, max_bytes: usize, password: Option<&str>) -> Result<Vec<u8>, String> {
    let file = File::open(path).map_err(|err| err.to_string())?;
    let mut archive = ZipArchive::new(file).map_err(|err| map_password(err, password.is_some()))?;
    for index in 0..archive.len() {
        let entry = zip_entry_by_index(&mut archive, index, password)?;
        if safe_entry_name(entry.name()).ok().as_deref() != Some(wanted) || entry.is_dir() || unix_symlink(entry.unix_mode()) {
            continue;
        }
        let reported = entry.size();
        return read_capped(entry, reported, max_bytes).map_err(|err| map_password(err, password.is_some()));
    }
    Err("That archive entry is not there.".into())
}

fn extract_zip(
    path: &Path,
    names: &[String],
    dest_dir: &Path,
    collision: NameCollision,
    cancel: &AtomicBool,
    password: Option<&str>,
    allow: &dyn Fn(&Path) -> Result<(), String>,
) -> Result<(), String> {
    let file = File::open(path).map_err(|err| err.to_string())?;
    let mut archive = ZipArchive::new(file).map_err(|err| map_password(err, password.is_some()))?;
    let mut placement = Placement { tops: std::collections::HashMap::new() };
    let mut budget = Budget { written: 0 };
    for index in 0..archive.len() {
        cancelled(cancel)?;
        let mut entry = zip_entry_by_index(&mut archive, index, password)?;
        let Ok(relative) = safe_entry_name(entry.name()) else {
            continue;
        };
        if relative.is_empty() || !entry_selected(entry.name(), names) || unix_symlink(entry.unix_mode()) {
            continue;
        }
        let directory = entry.is_dir() || entry.name().ends_with('/');
        let declared = entry.size();
        let Some(output) = placement.path_for(dest_dir, &relative, collision, allow)? else {
            continue;
        };
        write_reader(&mut entry, &output, directory, declared, &mut budget, cancel, allow)
            .map_err(|err| map_password(err, password.is_some()))?;
    }
    Ok(())
}

fn open_7z(path: &Path, password: Option<&str>) -> Result<ArchiveReader<File>, String> {
    let file = File::open(path).map_err(|err| err.to_string())?;
    let clean_pw = password.filter(|p| !p.is_empty());
    let pw = clean_pw.map(Password::from).unwrap_or_else(Password::empty);
    let reader = ArchiveReader::new_with_memory_limit(file, pw, 256 * 1024)
        .map_err(|err| map_password(err, clean_pw.is_some()))?;
    if clean_pw.is_none() {
        for index in 0..reader.archive().files.len() {
            if reader.archive().is_file_encrypted(index) {
                return Err(PASSWORD_PROTECTED.into());
            }
        }
    }
    Ok(reader)
}

fn list_7z(path: &Path, password: Option<&str>) -> Result<Vec<ListedEntry>, String> {
    let reader = open_7z(path, password)?;
    let mut entries = Vec::new();
    for file in &reader.archive().files {
        if file.is_anti_item() {
            continue;
        }
        let Ok(safe) = safe_entry_name(file.name()) else {
            continue;
        };
        if safe.is_empty() {
            continue;
        }
        entries.push(listed(safe, file.is_directory(), file.size()));
    }
    Ok(entries)
}

fn read_7z(path: &Path, wanted: &str, max_bytes: usize, password: Option<&str>) -> Result<Vec<u8>, String> {
    let has_pw = password.is_some_and(|p| !p.is_empty());
    let mut reader = open_7z(path, password)?;
    let mut found = None;
    reader
        .for_each_entries(|entry, stream| {
            if safe_entry_name(entry.name()).ok().as_deref() == Some(wanted) && !entry.is_directory() {
                found = Some(read_capped(stream, entry.size(), max_bytes));
            }
            Ok(true)
        })
        .map_err(|err| map_password(err, has_pw))?;
    found.unwrap_or_else(|| Err("That archive entry is not there.".into()))
}

fn extract_7z(
    path: &Path,
    names: &[String],
    dest_dir: &Path,
    collision: NameCollision,
    cancel: &AtomicBool,
    password: Option<&str>,
    allow: &dyn Fn(&Path) -> Result<(), String>,
) -> Result<(), String> {
    let has_pw = password.is_some_and(|p| !p.is_empty());
    let mut reader = open_7z(path, password)?;
    let mut placement = Placement { tops: std::collections::HashMap::new() };
    let mut budget = Budget { written: 0 };
    let mut failure: Option<String> = None;
    reader
        .for_each_entries_with_decision(|entry, stream| {
            if let Err(err) = cancelled(cancel) {
                failure = Some(err);
                return Ok(sevenz_rust2::EntryDecision::Stop);
            }
            let Ok(relative) = safe_entry_name(entry.name()) else {
                return Ok(sevenz_rust2::EntryDecision::Continue);
            };
            if relative.is_empty() || entry.is_anti_item() || !entry_selected(entry.name(), names) {
                return Ok(sevenz_rust2::EntryDecision::Continue);
            }
            let output = match placement.path_for(dest_dir, &relative, collision, allow) {
                Ok(Some(path)) => path,
                Ok(None) => return Ok(sevenz_rust2::EntryDecision::Continue),
                Err(err) => {
                    failure = Some(err);
                    return Ok(sevenz_rust2::EntryDecision::Stop);
                }
            };
            if let Err(err) = write_reader(stream, &output, entry.is_directory(), entry.size(), &mut budget, cancel, allow) {
                failure = Some(err);
                return Ok(sevenz_rust2::EntryDecision::Stop);
            }
            Ok(sevenz_rust2::EntryDecision::Continue)
        })
        .map_err(|err| map_password(err, has_pw))?;
    if let Some(err) = failure {
        return Err(err);
    }
    Ok(())
}

fn open_rar(path: &Path, password: Option<&str>) -> Result<RarArchive, String> {
    let mut file = File::open(path).map_err(|err| err.to_string())?;
    let clean_pw = password.filter(|p| !p.is_empty());
    let mut buf = Vec::new();
    let mut encrypted = false;
    loop {
        match detect_encryption(&buf) {
            EncryptionStatus::None => break,
            EncryptionStatus::NotRar => return Err("Folio cannot open this type.".into()),
            EncryptionStatus::Insufficient { min_bytes } => {
                if buf.len() >= 1024 * 1024 || min_bytes <= buf.len() {
                    break;
                }
                let need = min_bytes.min(1024 * 1024);
                let start = buf.len();
                buf.resize(need, 0);
                let read = file.read(&mut buf[start..]).map_err(|err| err.to_string())?;
                buf.truncate(start + read);
                if read == 0 {
                    break;
                }
            }
            _ => {
                encrypted = true;
                break;
            }
        }
    }
    if encrypted && clean_pw.is_none() {
        return Err(PASSWORD_PROTECTED.into());
    }
    file.rewind().map_err(|err| err.to_string())?;
    let archive = if let Some(pw) = clean_pw {
        RarArchive::open_with_password(file, pw).map_err(|err| map_password(err, true))?
    } else {
        RarArchive::open(file).map_err(|err| map_password(err, false))?
    };
    if archive.more_volumes() {
        return Err(MULTI_VOLUME.into());
    }
    if clean_pw.is_none() {
        for index in 0..archive.len() {
            if archive.member_is_encrypted(index) {
                return Err(PASSWORD_PROTECTED.into());
            }
        }
    }
    Ok(archive)
}

fn list_rar(path: &Path, password: Option<&str>) -> Result<Vec<ListedEntry>, String> {
    let archive = open_rar(path, password)?;
    let mut entries = Vec::new();
    for member in archive.entries() {
        let Ok(safe) = safe_entry_name(&member.name) else {
            continue;
        };
        if safe.is_empty() {
            continue;
        }
        let directory = member.is_directory;
        entries.push(listed(safe, directory, member.unpacked_size.unwrap_or(0)));
    }
    Ok(entries)
}

fn read_rar(path: &Path, wanted: &str, max_bytes: usize, password: Option<&str>) -> Result<Vec<u8>, String> {
    let has_pw = password.is_some_and(|p| !p.is_empty());
    let mut archive = open_rar(path, password)?;
    for index in 0..archive.len() {
        let entry = archive.by_index(index).map_err(|err| map_password(err, has_pw))?;
        if entry.is_dir() || safe_entry_name(entry.name()).ok().as_deref() != Some(wanted) {
            entry.skip().map_err(|err| err.to_string())?;
            continue;
        }
        let reported = entry.size().unwrap_or(0);
        let mut cursor = std::io::Cursor::new(Vec::new());
        entry.copy_to(&mut cursor).map_err(|err| map_password(err, has_pw))?;
        return read_capped(std::io::Cursor::new(cursor.into_inner()), reported, max_bytes);
    }
    Err("That archive entry is not there.".into())
}

fn extract_rar(
    path: &Path,
    names: &[String],
    dest_dir: &Path,
    collision: NameCollision,
    cancel: &AtomicBool,
    password: Option<&str>,
    allow: &dyn Fn(&Path) -> Result<(), String>,
) -> Result<(), String> {
    let has_pw = password.is_some_and(|p| !p.is_empty());
    let mut archive = open_rar(path, password)?;
    let mut placement = Placement { tops: std::collections::HashMap::new() };
    let mut budget = Budget { written: 0 };
    for index in 0..archive.len() {
        cancelled(cancel)?;
        let entry = archive.by_index(index).map_err(|err| map_password(err, has_pw))?;
        let raw_name = entry.name().to_string();
        let directory = entry.is_dir();
        let declared = entry.size().unwrap_or(0);
        let Ok(relative) = safe_entry_name(&raw_name) else {
            entry.skip().map_err(|err| err.to_string())?;
            continue;
        };
        if relative.is_empty() || !entry_selected(&raw_name, names) {
            entry.skip().map_err(|err| err.to_string())?;
            continue;
        }
        let Some(output) = placement.path_for(dest_dir, &relative, collision, allow)? else {
            entry.skip().map_err(|err| err.to_string())?;
            continue;
        };
        if directory {
            entry.skip().map_err(|err| err.to_string())?;
            write_reader(&mut io::empty(), &output, true, 0, &mut budget, cancel, allow)?;
            continue;
        }
        budget.note_declared(declared)?;
        if let Some(parent) = output.parent() {
            allow(parent)?;
            fs::create_dir_all(parent).map_err(|err| err.to_string())?;
        }
        allow(&output)?;
        let mut file = File::create(&output).map_err(|err| err.to_string())?;
        let mut counted = CountWriter { inner: &mut file, budget: &mut budget };
        entry.copy_to(&mut counted).map_err(|err| map_password(err, has_pw))?;
        if budget.written > JOB_LIMIT {
            return Err(TOO_LARGE.into());
        }
    }
    Ok(())
}

struct CountWriter<'a, W> {
    inner: &'a mut W,
    budget: &'a mut Budget,
}

impl<W: Write> Write for CountWriter<'_, W> {
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        if self.budget.written.saturating_add(buf.len() as u64) > JOB_LIMIT {
            return Err(io::Error::new(io::ErrorKind::InvalidData, TOO_LARGE));
        }
        let written = self.inner.write(buf)?;
        self.budget.written = self.budget.written.saturating_add(written as u64);
        Ok(written)
    }

    fn flush(&mut self) -> io::Result<()> {
        self.inner.flush()
    }
}

fn tar_decoder(path: &Path, kind: ArchiveKind) -> Result<Box<dyn Read>, String> {
    let file = File::open(path).map_err(|err| err.to_string())?;
    Ok(match kind {
        ArchiveKind::Tar => Box::new(file),
        ArchiveKind::TarGz => Box::new(GzDecoder::new(file)),
        ArchiveKind::TarBz2 => Box::new(bzip2::read::BzDecoder::new(file)),
        ArchiveKind::TarXz => Box::new(lzma_turbo::XzReader::new(file)),
        ArchiveKind::TarZst => Box::new(zstd::stream::read::Decoder::new(file).map_err(|err| err.to_string())?),
        _ => return Err("Folio cannot open this type.".into()),
    })
}

fn tar_raw_name(entry: &tar::Entry<impl Read>) -> String {
    String::from_utf8_lossy(entry.path_bytes().as_ref()).trim_end_matches('\0').replace('\\', "/")
}

fn list_tar(path: &Path, kind: ArchiveKind) -> Result<Vec<ListedEntry>, String> {
    let decoder = tar_decoder(path, kind)?;
    let mut archive = tar::Archive::new(decoder);
    let mut entries = Vec::new();
    for entry in archive.entries().map_err(|err| err.to_string())? {
        let entry = entry.map_err(|err| err.to_string())?;
        let kind = entry.header().entry_type();
        if kind.is_symlink() || kind.is_hard_link() || kind.is_character_special() || kind.is_block_special() || kind.is_fifo() {
            continue;
        }
        let raw = tar_raw_name(&entry);
        let Ok(safe) = safe_entry_name(&raw) else {
            continue;
        };
        if safe.is_empty() {
            continue;
        }
        let directory = kind.is_dir() || raw.ends_with('/');
        entries.push(listed(safe, directory, entry.size()));
    }
    Ok(entries)
}

fn read_tar(path: &Path, kind: ArchiveKind, wanted: &str, max_bytes: usize) -> Result<Vec<u8>, String> {
    let decoder = tar_decoder(path, kind)?;
    let mut archive = tar::Archive::new(decoder);
    for entry in archive.entries().map_err(|err| err.to_string())? {
        let mut entry = entry.map_err(|err| err.to_string())?;
        let entry_kind = entry.header().entry_type();
        if entry_kind.is_symlink() || entry_kind.is_hard_link() {
            continue;
        }
        let raw = tar_raw_name(&entry);
        if safe_entry_name(&raw).ok().as_deref() != Some(wanted) || entry_kind.is_dir() {
            continue;
        }
        let declared = entry.size();
        return read_capped(&mut entry, declared, max_bytes);
    }
    Err("That archive entry is not there.".into())
}

fn extract_tar(
    path: &Path,
    kind: ArchiveKind,
    names: &[String],
    dest_dir: &Path,
    collision: NameCollision,
    cancel: &AtomicBool,
    allow: &dyn Fn(&Path) -> Result<(), String>,
) -> Result<(), String> {
    let decoder = tar_decoder(path, kind)?;
    let mut archive = tar::Archive::new(decoder);
    let mut placement = Placement { tops: std::collections::HashMap::new() };
    let mut budget = Budget { written: 0 };
    for entry in archive.entries().map_err(|err| err.to_string())? {
        cancelled(cancel)?;
        let mut entry = entry.map_err(|err| err.to_string())?;
        let entry_kind = entry.header().entry_type();
        if entry_kind.is_symlink() || entry_kind.is_hard_link() || entry_kind.is_character_special() || entry_kind.is_block_special() || entry_kind.is_fifo() {
            continue;
        }
        let raw = tar_raw_name(&entry);
        let Ok(relative) = safe_entry_name(&raw) else {
            continue;
        };
        if relative.is_empty() || !entry_selected(&raw, names) {
            continue;
        }
        let Some(output) = placement.path_for(dest_dir, &relative, collision, allow)? else {
            continue;
        };
        let directory = entry_kind.is_dir() || raw.ends_with('/');
        let declared = entry.size();
        write_reader(&mut entry, &output, directory, declared, &mut budget, cancel, allow)?;
    }
    Ok(())
}

fn single_decoder(path: &Path, kind: ArchiveKind) -> Result<Box<dyn Read>, String> {
    let file = File::open(path).map_err(|err| err.to_string())?;
    Ok(match kind {
        ArchiveKind::Gz => Box::new(GzDecoder::new(file)),
        ArchiveKind::Bz2 => Box::new(bzip2::read::BzDecoder::new(file)),
        ArchiveKind::Xz => Box::new(lzma_turbo::XzReader::new(file)),
        ArchiveKind::Zst => Box::new(zstd::stream::read::Decoder::new(file).map_err(|err| err.to_string())?),
        _ => return Err("Folio cannot open this type.".into()),
    })
}

fn read_single(path: &Path, kind: ArchiveKind, max_bytes: usize) -> Result<Vec<u8>, String> {
    let decoder = single_decoder(path, kind)?;
    read_capped(decoder, 0, max_bytes)
}

fn extract_single(
    path: &Path,
    kind: ArchiveKind,
    file_name: &str,
    dest_dir: &Path,
    collision: NameCollision,
    cancel: &AtomicBool,
    allow: &dyn Fn(&Path) -> Result<(), String>,
) -> Result<(), String> {
    let mut decoder = single_decoder(path, kind)?;
    let relative = single_entry_name(file_name);
    let mut placement = Placement { tops: std::collections::HashMap::new() };
    let mut budget = Budget { written: 0 };
    let Some(output) = placement.path_for(dest_dir, &relative, collision, allow)? else {
        return Ok(());
    };
    write_reader(&mut decoder, &output, false, 0, &mut budget, cancel, allow)
}

fn pack_single(dest: &Path, source: &Path, kind: ArchiveKind, cancel: &AtomicBool) -> Result<(), String> {
    cancelled(cancel)?;
    let mut input = File::open(source).map_err(|err| err.to_string())?;
    let output = File::create(dest).map_err(|err| err.to_string())?;
    match kind {
        ArchiveKind::Gz => {
            let mut enc = GzEncoder::new(output, Compression::default());
            io::copy(&mut input, &mut enc).map_err(|err| err.to_string())?;
            enc.finish().map_err(|err| err.to_string())?;
        }
        ArchiveKind::Bz2 => {
            let mut enc = bzip2::write::BzEncoder::new(output, bzip2::Compression::default());
            io::copy(&mut input, &mut enc).map_err(|err| err.to_string())?;
            enc.finish().map_err(|err| err.to_string())?;
        }
        ArchiveKind::Xz => {
            let props = lzma_turbo::LzmaEncProps::default();
            let mut enc = lzma_turbo::XzWriter::new(output, &props).map_err(|err| err.to_string())?;
            io::copy(&mut input, &mut enc).map_err(|err| err.to_string())?;
            enc.finish().map_err(|err| err.to_string())?;
        }
        ArchiveKind::Zst => {
            let mut enc = zstd::stream::write::Encoder::new(output, 3).map_err(|err| err.to_string())?;
            io::copy(&mut input, &mut enc).map_err(|err| err.to_string())?;
            enc.finish().map_err(|err| err.to_string())?;
        }
        _ => return Err("Choose one file for this archive format.".into()),
    }
    Ok(())
}

fn walk_sources(
    sources: &[PathBuf],
    cancel: &AtomicBool,
    skip_link: &dyn Fn(&Path) -> bool,
    mut visit: impl FnMut(&Path, &str, bool) -> Result<(), String>,
) -> Result<(), String> {
    fn walk(
        path: &Path,
        entry_name: &str,
        cancel: &AtomicBool,
        skip_link: &dyn Fn(&Path) -> bool,
        visit: &mut dyn FnMut(&Path, &str, bool) -> Result<(), String>,
    ) -> Result<(), String> {
        cancelled(cancel)?;
        if skip_link(path) {
            return Ok(());
        }
        let meta = fs::symlink_metadata(path).map_err(|err| err.to_string())?;
        if meta.file_type().is_symlink() {
            return Ok(());
        }
        if meta.is_dir() {
            visit(path, entry_name, true)?;
            for child in fs::read_dir(path).map_err(|err| err.to_string())? {
                let child = child.map_err(|err| err.to_string())?;
                let name = child.file_name().to_string_lossy().to_string();
                let child_name = format!("{entry_name}/{name}");
                walk(&child.path(), &child_name, cancel, skip_link, visit)?;
            }
            Ok(())
        } else if meta.is_file() {
            visit(path, entry_name, false)
        } else {
            Ok(())
        }
    }
    for source in sources {
        cancelled(cancel)?;
        let name = file_name_of(source)?;
        let safe = safe_entry_name(&name)?;
        walk(source, &safe, cancel, skip_link, &mut visit)?;
    }
    Ok(())
}

fn pack_zip(
    dest: &Path,
    sources: &[PathBuf],
    cancel: &AtomicBool,
    password: Option<&str>,
    skip_link: &dyn Fn(&Path) -> bool,
) -> Result<(), String> {
    let file = File::create(dest).map_err(|err| err.to_string())?;
    let mut writer = ZipWriter::new(file);
    let mut options = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
    if let Some(pw) = password.filter(|p| !p.is_empty()) {
        options = options.with_aes_encryption(zip::AesMode::Aes256, pw);
    }
    let result = walk_sources(sources, cancel, skip_link, |path, name, directory| {
        if directory {
            writer.add_directory(format!("{name}/"), options).map_err(|err| err.to_string())?;
        } else {
            writer.start_file(name, options).map_err(|err| err.to_string())?;
            let mut input = File::open(path).map_err(|err| err.to_string())?;
            io::copy(&mut input, &mut writer).map_err(|err| err.to_string())?;
        }
        Ok(())
    });
    if result.is_err() {
        drop(writer);
        let _ = fs::remove_file(dest);
        return result;
    }
    writer.finish().map_err(|err| err.to_string())?;
    Ok(())
}

fn pack_7z(
    dest: &Path,
    sources: &[PathBuf],
    cancel: &AtomicBool,
    password: Option<&str>,
    skip_link: &dyn Fn(&Path) -> bool,
) -> Result<(), String> {
    let mut writer = ArchiveWriter::create(dest).map_err(|err| err.to_string())?;
    if let Some(pw) = password.filter(|p| !p.is_empty()) {
        writer.set_content_methods(vec![
            sevenz_rust2::encoder_options::AesEncoderOptions::new(Password::from(pw)).into(),
            Lzma2Options::default().into(),
        ]);
    } else {
        writer.set_content_methods(vec![Lzma2Options::default().into()]);
    }
    let result = walk_sources(sources, cancel, skip_link, |path, name, directory| {
        cancelled(cancel)?;
        if directory {
            writer
                .push_archive_entry::<File>(ArchiveEntry::new_directory(name), None)
                .map_err(|err| err.to_string())?;
        } else {
            let file = File::open(path).map_err(|err| err.to_string())?;
            writer
                .push_archive_entry(ArchiveEntry::from_path(path, name.to_string()), Some(file))
                .map_err(|err| err.to_string())?;
        }
        Ok(())
    });
    if result.is_err() {
        drop(writer);
        let _ = fs::remove_file(dest);
        return result;
    }
    writer.finish().map_err(|err| err.to_string())?;
    Ok(())
}

fn pack_tar(
    dest: &Path,
    kind: ArchiveKind,
    sources: &[PathBuf],
    cancel: &AtomicBool,
    skip_link: &dyn Fn(&Path) -> bool,
) -> Result<(), String> {
    let file = File::create(dest).map_err(|err| err.to_string())?;
    match kind {
        ArchiveKind::Tar => {
            finish_tar(tar::Builder::new(file), sources, cancel, skip_link)?;
            Ok(())
        }
        ArchiveKind::TarGz => {
            let enc = finish_tar(tar::Builder::new(GzEncoder::new(file, Compression::default())), sources, cancel, skip_link)?;
            enc.finish().map_err(|err| err.to_string())?;
            Ok(())
        }
        ArchiveKind::TarBz2 => {
            let enc = finish_tar(
                tar::Builder::new(bzip2::write::BzEncoder::new(file, bzip2::Compression::default())),
                sources,
                cancel,
                skip_link,
            )?;
            enc.finish().map_err(|err| err.to_string())?;
            Ok(())
        }
        ArchiveKind::TarXz => {
            let props = lzma_turbo::LzmaEncProps::default();
            let enc = lzma_turbo::XzWriter::new(file, &props).map_err(|err| err.to_string())?;
            let enc = finish_tar(tar::Builder::new(enc), sources, cancel, skip_link)?;
            enc.finish().map_err(|err| err.to_string())?;
            Ok(())
        }
        ArchiveKind::TarZst => {
            let enc = zstd::stream::write::Encoder::new(file, 3).map_err(|err| err.to_string())?;
            let enc = finish_tar(tar::Builder::new(enc), sources, cancel, skip_link)?;
            enc.finish().map_err(|err| err.to_string())?;
            Ok(())
        }
        _ => Err("Folio cannot open this type.".into()),
    }
}

fn finish_tar<W: Write>(
    mut builder: tar::Builder<W>,
    sources: &[PathBuf],
    cancel: &AtomicBool,
    skip_link: &dyn Fn(&Path) -> bool,
) -> Result<W, String> {
    let result = walk_sources(sources, cancel, skip_link, |path, name, directory| {
        if directory {
            let mut header = tar::Header::new_gnu();
            header.set_entry_type(EntryType::Directory);
            header.set_size(0);
            header.set_mode(0o755);
            header.set_cksum();
            builder.append_data(&mut header, format!("{name}/"), io::empty()).map_err(|err| err.to_string())?;
        } else {
            let mut input = File::open(path).map_err(|err| err.to_string())?;
            builder.append_file(name, &mut input).map_err(|err| err.to_string())?;
        }
        Ok(())
    });
    result?;
    builder.into_inner().map_err(|err| err.to_string())
}


#[derive(Clone, Debug, Default)]
pub struct PackOptions {
    pub level: Option<u32>,
    pub comment: Option<String>,
    pub encrypt_names: bool,
}

#[derive(Clone, Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ArchiveInfo {
    pub format: String,
    pub file_count: usize,
    pub dir_count: usize,
    pub uncompressed_bytes: u64,
    pub compressed_bytes: u64,
    pub ratio_percent: f64,
    pub comment: String,
    pub encrypted: bool,
}

#[derive(Clone, Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ArchiveTestResult {
    pub ok: bool,
    pub entries_checked: usize,
    pub error: Option<String>,
}

pub fn archive_info(path: &Path, password: Option<&str>) -> Result<ArchiveInfo, String> {
    let file_name = file_name_of(path)?;
    let kind = kind_from_name(&file_name)?;
    let compressed_bytes = fs::metadata(path).map_err(|e| e.to_string())?.len();
    let mut comment = String::new();
    let mut encrypted = false;

    if matches!(kind, ArchiveKind::Zip) {
        if let Ok(file) = File::open(path) {
            if let Ok(mut archive) = ZipArchive::new(file) {
                comment = String::from_utf8_lossy(archive.comment()).into_owned();
                for i in 0..archive.len() {
                    if let Ok(entry) = archive.by_index_raw(i) {
                        if entry.encrypted() {
                            encrypted = true;
                            break;
                        }
                    }
                }
            }
        }
    }

    let entries = list(path, password)?;
    let mut file_count = 0usize;
    let mut dir_count = 0usize;
    let mut uncompressed_bytes = 0u64;
    for e in &entries {
        if e.directory {
            dir_count += 1;
        } else {
            file_count += 1;
            uncompressed_bytes = uncompressed_bytes.saturating_add(e.size);
        }
    }
    let ratio_percent = if uncompressed_bytes > 0 {
        ((compressed_bytes as f64 / uncompressed_bytes as f64) * 1000.0).round() / 10.0
    } else {
        100.0
    };
    let format = format!("{kind:?}");
    Ok(ArchiveInfo {
        format,
        file_count,
        dir_count,
        uncompressed_bytes,
        compressed_bytes,
        ratio_percent,
        comment,
        encrypted,
    })
}

pub fn test_archive(path: &Path, password: Option<&str>, cancel: &AtomicBool) -> Result<ArchiveTestResult, String> {
    let entries = match list(path, password) {
        Ok(e) => e,
        Err(err) => {
            return Ok(ArchiveTestResult {
                ok: false,
                entries_checked: 0,
                error: Some(err),
            });
        }
    };
    let mut checked = 0usize;
    for entry in entries {
        if cancel.load(Ordering::SeqCst) {
            return Err("Cancelled.".into());
        }
        if entry.directory {
            continue;
        }
        if entry.size > READ_CAP {
            checked += 1;
            continue;
        }
        if let Err(err) = read_entry(path, &entry.name, READ_CAP as usize, password) {
            return Ok(ArchiveTestResult {
                ok: false,
                entries_checked: checked,
                error: Some(format!("{}: {}", entry.name, err)),
            });
        }
        checked += 1;
    }
    Ok(ArchiveTestResult {
        ok: true,
        entries_checked: checked,
        error: None,
    })
}

pub fn pack_with_options(
    dest: &Path,
    sources: &[PathBuf],
    cancel: &AtomicBool,
    password: Option<&str>,
    opts: &PackOptions,
    skip_link: &dyn Fn(&Path) -> bool,
) -> Result<(), String> {
    let file_name = file_name_of(dest)?;
    let kind = kind_from_name(&file_name)?;
    if matches!(kind, ArchiveKind::Zip) {
        let file = File::create(dest).map_err(|err| err.to_string())?;
        let mut writer = ZipWriter::new(file);
        if let Some(comment) = opts.comment.as_deref().filter(|c| !c.is_empty()) {
            writer.set_comment(comment);
        }
        let level = opts.level.unwrap_or(6).min(9);
        let mut options = if level == 0 {
            SimpleFileOptions::default().compression_method(CompressionMethod::Stored)
        } else {
            SimpleFileOptions::default()
                .compression_method(CompressionMethod::Deflated)
                .compression_level(Some(level as i64))
        };
        if let Some(pw) = password.filter(|p| !p.is_empty()) {
            options = options.with_aes_encryption(zip::AesMode::Aes256, pw);
        }
        let result = walk_sources(sources, cancel, skip_link, |path, name, directory| {
            if directory {
                writer.add_directory(format!("{name}/"), options).map_err(|err| err.to_string())?;
            } else {
                writer.start_file(name, options).map_err(|err| err.to_string())?;
                let mut input = File::open(path).map_err(|err| err.to_string())?;
                io::copy(&mut input, &mut writer).map_err(|err| err.to_string())?;
            }
            Ok(())
        });
        if result.is_err() {
            drop(writer);
            let _ = fs::remove_file(dest);
            return result;
        }
        writer.finish().map_err(|err| err.to_string())?;
        return Ok(());
    }
    if matches!(kind, ArchiveKind::SevenZ) {
        let mut writer = ArchiveWriter::create(dest).map_err(|err| err.to_string())?;
        let level = opts.level.unwrap_or(5).min(9);
        let lzma = Lzma2Options::from_level(level);
        if let Some(pw) = password.filter(|p| !p.is_empty()) {
            writer.set_content_methods(vec![
                sevenz_rust2::encoder_options::AesEncoderOptions::new(Password::from(pw)).into(),
                lzma.into(),
            ]);
            if opts.encrypt_names {
                writer.set_encrypt_header(true);
            }
        } else {
            writer.set_content_methods(vec![lzma.into()]);
        }
        let result = walk_sources(sources, cancel, skip_link, |path, name, directory| {
            cancelled(cancel)?;
            if directory {
                writer
                    .push_archive_entry::<File>(ArchiveEntry::new_directory(name), None)
                    .map_err(|err| err.to_string())?;
            } else {
                let file = File::open(path).map_err(|err| err.to_string())?;
                writer
                    .push_archive_entry(ArchiveEntry::from_path(path, name.to_string()), Some(file))
                    .map_err(|err| err.to_string())?;
            }
            Ok(())
        });
        if result.is_err() {
            drop(writer);
            let _ = fs::remove_file(dest);
            return result;
        }
        writer.finish().map_err(|err| err.to_string())?;
        return Ok(());
    }
    pack(dest, sources, cancel, password, skip_link)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::AtomicBool;

    fn scratch() -> PathBuf {
        let dir = std::env::temp_dir().join(format!("folio-archive-{}-{}", std::process::id(), std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn allow_under(root: &Path) -> impl Fn(&Path) -> Result<(), String> + '_ {
        move |path| {
            let text = path.to_string_lossy().to_lowercase();
            let root_text = root.to_string_lossy().to_lowercase();
            if text.starts_with(root_text.trim_end_matches(['\\', '/'])) {
                Ok(())
            } else {
                Err(UNSAFE_ENTRY.into())
            }
        }
    }

    #[test]
    fn stem_strips_compound_suffixes() {
        assert_eq!(archive_folder_stem("Report.tar.gz"), "Report");
        assert_eq!(archive_folder_stem("Photos.7z"), "Photos");
        assert_eq!(archive_folder_stem("notes.tgz"), "notes");
        assert_eq!(archive_folder_stem("pack.tar.bz2"), "pack");
        assert!(is_multi_volume("set.part1.rar"));
        assert!(is_multi_volume("set.7z.001"));
        assert!(!is_multi_volume("set.rar"));
        assert_eq!(kind_from_name("set.part1.rar").unwrap_err(), MULTI_VOLUME);
    }

    #[test]
    fn zip_and_7z_and_tar_gz_round_trip() {
        let root = scratch();
        let folder = root.join("Photos");
        fs::create_dir_all(folder.join("day")).unwrap();
        fs::write(folder.join("day").join("note.txt"), b"hello folio").unwrap();
        let cancel = AtomicBool::new(false);
        let allow = allow_under(&root);
        for name in ["Photos.zip", "Photos.7z", "Photos.tar.gz"] {
            let archive = root.join(name);
            pack(&archive, &[folder.clone()], &cancel, None, &|_| false).unwrap();
            let listed = list(&archive, None).unwrap();
            assert!(listed.iter().any(|entry| entry.name.replace('\\', "/").ends_with("note.txt")), "{name}");
            let dest = root.join(format!("out-{name}"));
            fs::create_dir_all(&dest).unwrap();
            extract(&archive, &[], &dest, NameCollision::Overwrite, &cancel, None, &allow).unwrap();
            let found = dest.join("Photos").join("day").join("note.txt");
            assert_eq!(fs::read(found).unwrap(), b"hello folio", "{name}");
        }
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn tar_skips_a_slip_entry() {
        let root = scratch();
        let archive = root.join("pack.tar");
        write_tar(&archive, &[("../evil.txt", b"nope"), ("ok.txt", b"yes")]);
        fs::write(root.join("outside.txt"), b"safe").unwrap();
        let dest = root.join("out");
        fs::create_dir_all(&dest).unwrap();
        let cancel = AtomicBool::new(false);
        extract(&archive, &[], &dest, NameCollision::Overwrite, &cancel, None, &allow_under(&root)).unwrap();
        assert_eq!(fs::read(dest.join("ok.txt")).unwrap(), b"yes");
        assert!(!root.join("evil.txt").exists());
        assert!(!dest.join("evil.txt").exists());
        assert_eq!(fs::read(root.join("outside.txt")).unwrap(), b"safe");
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn rar_save_is_refused() {
        let root = scratch();
        let source = root.join("note.txt");
        fs::write(&source, b"hi").unwrap();
        let err = pack(&root.join("note.rar"), &[source], &AtomicBool::new(false), None, &|_| false).unwrap_err();
        assert_eq!(err, RAR_WRITE);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn encrypted_7z_is_refused() {
        let root = scratch();
        let source = root.join("note.txt");
        fs::write(&source, b"secret").unwrap();
        let archive = root.join("secret.7z");
        sevenz_rust2::compress_to_path_encrypted(&source, &archive, "secret".into()).unwrap();
        let err = list(&archive, None).unwrap_err();
        assert_eq!(err, PASSWORD_PROTECTED);
        let wrong = read_entry(&archive, "note.txt", 1024, Some("wrong")).unwrap_err();
        assert_eq!(wrong, WRONG_PASSWORD);
        let ok = read_entry(&archive, "note.txt", 1024, Some("secret")).unwrap();
        assert_eq!(ok, b"secret");
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn encrypted_zip_round_trip() {
        let root = scratch();
        let source = root.join("note.txt");
        fs::write(&source, b"zip-secret").unwrap();
        let archive = root.join("secret.zip");
        let cancel = AtomicBool::new(false);
        pack(&archive, &[source], &cancel, Some("pw123"), &|_| false).unwrap();
        assert_eq!(list(&archive, None).unwrap_err(), PASSWORD_PROTECTED);
        assert_eq!(list(&archive, Some("bad")).unwrap_err(), WRONG_PASSWORD);
        let listed = list(&archive, Some("pw123")).unwrap();
        assert_eq!(listed.len(), 1);
        assert_eq!(read_entry(&archive, "note.txt", 1024, Some("pw123")).unwrap(), b"zip-secret");
        let dest = root.join("out");
        fs::create_dir_all(&dest).unwrap();
        extract(&archive, &[], &dest, NameCollision::Overwrite, &cancel, Some("pw123"), &allow_under(&root)).unwrap();
        assert_eq!(fs::read(dest.join("note.txt")).unwrap(), b"zip-secret");
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn hello_rar_lists_and_extracts() {
        let fixture = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../fixtures/archives/hello.rar");
        let root = scratch();
        let archive = root.join("hello.rar");
        fs::copy(&fixture, &archive).unwrap();
        let listed = list(&archive, None).unwrap();
        assert!(listed.iter().any(|entry| entry.name.replace('\\', "/").ends_with("hello.txt")));
        let dest = root.join("out");
        fs::create_dir_all(&dest).unwrap();
        extract(&archive, &[], &dest, NameCollision::Overwrite, &AtomicBool::new(false), None, &allow_under(&root)).unwrap();
        let text = fs::read_to_string(dest.join("hello.txt")).unwrap();
        assert!(text.contains("hello"));
        let _ = fs::remove_dir_all(&root);
    }

    fn write_tar(path: &Path, files: &[(&str, &[u8])]) {
        let mut out = Vec::new();
        for (name, bytes) in files {
            let mut header = [0u8; 512];
            let name_bytes = name.as_bytes();
            header[..name_bytes.len().min(100)].copy_from_slice(&name_bytes[..name_bytes.len().min(100)]);
            put_octal(&mut header[100..108], 0o644);
            put_octal(&mut header[124..136], bytes.len() as u64);
            header[148..156].fill(b' ');
            header[156] = b'0';
            header[257..262].copy_from_slice(b"ustar");
            header[263..265].copy_from_slice(b"00");
            let sum: u32 = header.iter().map(|byte| u32::from(*byte)).sum();
            let digits = format!("{sum:06o}");
            header[148..154].copy_from_slice(digits.as_bytes());
            header[154] = 0;
            header[155] = b' ';
            out.extend_from_slice(&header);
            out.extend_from_slice(bytes);
            let pad = (512 - (bytes.len() % 512)) % 512;
            out.extend(std::iter::repeat_n(0u8, pad));
        }
        out.extend_from_slice(&[0u8; 1024]);
        fs::write(path, out).unwrap();
    }

    fn put_octal(slot: &mut [u8], value: u64) {
        let width = slot.len() - 1;
        let text = format!("{value:0width$o}");
        let bytes = text.as_bytes();
        let start = width.saturating_sub(bytes.len());
        slot[start..start + bytes.len().min(width)].copy_from_slice(&bytes[..bytes.len().min(width)]);
    }
}
