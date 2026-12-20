use crate::{code, gitinfo, legacy, paths, AppState};
use notify::Watcher;
use serde::Serialize;
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::time::{Instant, UNIX_EPOCH};
use tauri::{Emitter, Manager, State};

const MAX_ENTRIES: usize = 20_000;

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    pub is_symlink: bool,
    pub size: u64,
    pub modified: u64,
    pub created: u64,
    pub ext: String,
    pub kind: String,
    pub legacy: Option<String>,
    pub hidden: bool,
    pub lang: Option<String>,
    pub git: Option<gitinfo::FileGit>,
    pub untracked: bool,
    pub vcs: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Listing {
    pub path: String,
    pub parent: Option<String>,
    pub entries: Vec<Entry>,
    pub truncated: bool,
    pub git: Option<gitinfo::GitInfo>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderCounts {
    pub folders: u64,
    pub files: u64,
    pub has_audio: bool,
    pub has_video: bool,
    pub has_model: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderSize {
    pub bytes: u64,
    pub truncated: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderMediaItem {
    pub name: String,
    pub path: String,
    pub size: u64,
    pub modified: u64,
    pub kind: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderMedia {
    pub files: u64,
    pub media: u64,
    pub items: Vec<FolderMediaItem>,
}

fn vcs_marker(path: &Path) -> Option<&'static str> {
    if path.join(".git").exists() {
        Some("git")
    } else if path.join(".svn").exists() {
        Some("svn")
    } else if path.join("CVS").exists() || path.join(".cvs").exists() {
        Some("cvs")
    } else {
        None
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderVcs {
    pub vcs: Option<String>,
    pub branch: Option<String>,
}

#[tauri::command]
pub fn folder_vcs(path: String) -> Result<FolderVcs, String> {
    let dir = paths::resolve_dir(&path)?;
    let vcs = vcs_marker(&dir).map(str::to_string);
    let branch = if vcs.as_deref() == Some("git") {
        gitinfo::branch_of(&dir).filter(|name| !name.is_empty())
    } else {
        None
    };
    Ok(FolderVcs { vcs, branch })
}

fn modified_ms(meta: &fs::Metadata) -> u64 {
    meta.modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

#[tauri::command]
pub fn list_dir(path: String, show_hidden: bool) -> Result<Listing, String> {
    let dir = paths::resolve_dir(&path)?;
    let read = fs::read_dir(&dir).map_err(|e| paths::io_msg(&e, &dir))?;

    let mut entries = Vec::new();
    let mut truncated = false;

    for item in read {
        let item = match item {
            Ok(i) => i,
            Err(_) => continue,
        };
        let name = item.file_name().to_string_lossy().into_owned();
        let item_path = item.path();
        let meta = match item.metadata() {
            Ok(m) => m,
            Err(_) => continue,
        };
        let hidden = paths::hidden(&name, &meta);
        if hidden && !show_hidden {
            continue;
        }
        if entries.len() >= MAX_ENTRIES {
            truncated = true;
            break;
        }

        let is_symlink = paths::is_reparse(&meta);
        let followed = if is_symlink {
            fs::metadata(&item_path).ok()
        } else {
            None
        };
        let effective = followed.as_ref().unwrap_or(&meta);
        let is_dir = effective.is_dir();
        let size = if is_dir { 0 } else { effective.len() };
        let ext = if is_dir {
            String::new()
        } else {
            paths::ext_of(&name)
        };
        let legacy = if is_dir {
            None
        } else {
            legacy::identify(&item_path, &ext, size).map(str::to_string)
        };
        let kind = if legacy.is_some() {
            "legacy"
        } else {
            paths::classify(&ext, is_dir)
        };
        let source_legacy = legacy
            .as_deref()
            .map_or(false, |label| label.ends_with("source"));
        let lang = if is_dir || (legacy.is_some() && !source_legacy) {
            None
        } else {
            code::language(&ext).map(str::to_string)
        };

        entries.push(Entry {
            name,
            path: paths::text(&item_path),
            is_dir,
            is_symlink,
            size,
            modified: modified_ms(effective),
            created: effective
                .created()
                .ok()
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map(|d| d.as_millis() as u64)
                .unwrap_or(0),
            ext,
            kind: kind.to_string(),
            legacy,
            hidden,
            lang,
            git: None,
            untracked: false,
            vcs: if is_dir {
                vcs_marker(&item_path).map(str::to_string)
            } else {
                None
            },
        });
    }

    let git_folder = gitinfo::folder(&dir);
    if let Some(folder) = &git_folder {
        for entry in entries.iter_mut() {
            let entry_path = Path::new(&entry.path);
            if entry.is_dir {
                entry.untracked = gitinfo::dir_has_untracked(folder, entry_path);
            } else {
                entry.git = gitinfo::file_git(folder, entry_path);
                entry.untracked = gitinfo::file_untracked(folder, entry_path);
            }
        }
    }
    let git = git_folder.map(|folder| folder.info.clone());

    entries.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });

    let parent = dir.parent().map(paths::text);
    Ok(Listing {
        path: paths::text(&dir),
        parent,
        entries,
        truncated,
        git,
    })
}

#[tauri::command]
pub fn folder_counts(path: String, show_hidden: bool) -> Result<FolderCounts, String> {
    let dir = paths::resolve_dir(&path)?;
    let read = fs::read_dir(&dir).map_err(|e| paths::io_msg(&e, &dir))?;

    let mut folders = 0u64;
    let mut files = 0u64;
    let mut has_audio = false;
    let mut has_video = false;
    let mut has_model = false;

    for item in read {
        let item = match item {
            Ok(i) => i,
            Err(_) => continue,
        };
        let name = item.file_name().to_string_lossy().into_owned();
        let item_path = item.path();
        let meta = match item.metadata() {
            Ok(m) => m,
            Err(_) => continue,
        };
        if !show_hidden && paths::hidden(&name, &meta) {
            continue;
        }
        let is_dir = if paths::is_reparse(&meta) {
            fs::metadata(&item_path)
                .map(|m| m.is_dir())
                .unwrap_or(meta.is_dir())
        } else {
            meta.is_dir()
        };
        if is_dir {
            folders += 1;
        } else {
            files += 1;
            match paths::classify(&paths::ext_of(&name), false) {
                "audio" => has_audio = true,
                "video" => has_video = true,
                "model" => has_model = true,
                _ => {}
            }
        }
    }

    Ok(FolderCounts {
        folders,
        files,
        has_audio,
        has_video,
        has_model,
    })
}

fn lower_name(item: &FolderMediaItem) -> String {
    item.name.to_lowercase()
}

/// Lists the images and videos in `dir` when they make up more than half of its
/// files. The caller caps the result, so the sort runs before truncation and the
/// returned items are the folder's preferred pick for a mosaic preview.
pub fn folder_media_list(
    dir: &Path,
    show_hidden: bool,
    sort: &str,
    limit: usize,
) -> Result<Option<FolderMedia>, String> {
    let read = fs::read_dir(dir).map_err(|e| paths::io_msg(&e, dir))?;
    let mut files = 0u64;
    let mut media: Vec<FolderMediaItem> = Vec::new();

    for item in read {
        let item = match item {
            Ok(i) => i,
            Err(_) => continue,
        };
        let name = item.file_name().to_string_lossy().into_owned();
        let item_path = item.path();
        let meta = match item.metadata() {
            Ok(m) => m,
            Err(_) => continue,
        };
        if !show_hidden && paths::hidden(&name, &meta) {
            continue;
        }
        let is_dir = if paths::is_reparse(&meta) {
            fs::metadata(&item_path)
                .map(|m| m.is_dir())
                .unwrap_or(meta.is_dir())
        } else {
            meta.is_dir()
        };
        if is_dir {
            continue;
        }
        files += 1;
        let kind = paths::classify(&paths::ext_of(&name), false);
        if kind != "image" && kind != "video" {
            continue;
        }
        media.push(FolderMediaItem {
            name,
            path: paths::text(&item_path),
            size: meta.len(),
            modified: modified_ms(&meta),
            kind: kind.to_string(),
        });
    }

    let total = media.len() as u64;
    if files == 0 || total == 0 || total * 2 <= files {
        return Ok(None);
    }

    match sort {
        "name" => media.sort_by(|a, b| {
            lower_name(a)
                .cmp(&lower_name(b))
                .then_with(|| a.name.cmp(&b.name))
        }),
        "size" => media.sort_by(|a, b| {
            b.size
                .cmp(&a.size)
                .then_with(|| lower_name(a).cmp(&lower_name(b)))
        }),
        _ => media.sort_by(|a, b| {
            b.modified
                .cmp(&a.modified)
                .then_with(|| lower_name(a).cmp(&lower_name(b)))
        }),
    }
    media.truncate(limit.clamp(1, 24));

    Ok(Some(FolderMedia {
        files,
        media: total,
        items: media,
    }))
}

#[tauri::command]
pub fn folder_media(
    path: String,
    show_hidden: bool,
    sort: Option<String>,
    limit: Option<u32>,
) -> Result<Option<FolderMedia>, String> {
    let dir = paths::resolve_dir(&path)?;
    folder_media_list(
        &dir,
        show_hidden,
        sort.as_deref().unwrap_or("modified"),
        limit.unwrap_or(16) as usize,
    )
}

const SIZE_ENTRY_CAP: u64 = 300_000;
const SIZE_BUDGET_MS: u64 = 1500;

#[tauri::command]
pub fn folder_size(path: String, show_hidden: bool) -> Result<FolderSize, String> {
    let dir = paths::resolve_dir(&path)?;
    let started = Instant::now();
    let mut bytes = 0u64;
    let mut visited = 0u64;
    let mut truncated = false;

    let walker = walkdir::WalkDir::new(&dir)
        .min_depth(1)
        .follow_links(false)
        .into_iter()
        .filter_entry(|entry| {
            if show_hidden || entry.depth() == 0 {
                return true;
            }
            match entry.metadata() {
                Ok(meta) => !paths::hidden(&entry.file_name().to_string_lossy(), &meta),
                Err(_) => true,
            }
        });

    for item in walker.flatten() {
        visited += 1;
        if visited > SIZE_ENTRY_CAP || started.elapsed().as_millis() as u64 > SIZE_BUDGET_MS {
            truncated = true;
            break;
        }
        let Ok(meta) = item.metadata() else { continue };
        if meta.is_file() {
            bytes = bytes.saturating_add(meta.len());
        }
    }

    Ok(FolderSize { bytes, truncated })
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Place {
    pub id: String,
    pub name: String,
    pub path: String,
    pub kind: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub total: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub free: Option<u64>,
}

#[tauri::command]
pub async fn list_places(app: tauri::AppHandle) -> Result<Vec<Place>, String> {
    tauri::async_runtime::spawn_blocking(move || places(app))
        .await
        .map_err(|e| format!("Could not list drives: {e}"))
}

fn places(app: tauri::AppHandle) -> Vec<Place> {
    let resolver = app.path();
    let mut places: Vec<Place> = Vec::new();

    let mut push = |id: &str, name: &str, path: Option<PathBuf>, kind: &str| {
        if let Some(p) = path {
            if p.is_dir() {
                places.push(Place {
                    id: id.to_string(),
                    name: name.to_string(),
                    path: paths::text(&p),
                    kind: kind.to_string(),
                    total: None,
                    free: None,
                });
            }
        }
    };

    push("home", "Home", resolver.home_dir().ok(), "quick");
    push("desktop", "Desktop", resolver.desktop_dir().ok(), "quick");
    push(
        "documents",
        "Documents",
        resolver.document_dir().ok(),
        "quick",
    );
    push(
        "downloads",
        "Downloads",
        resolver.download_dir().ok(),
        "quick",
    );
    push("pictures", "Pictures", resolver.picture_dir().ok(), "quick");
    push("music", "Music", resolver.audio_dir().ok(), "quick");
    push("videos", "Videos", resolver.video_dir().ok(), "quick");

    let mut seen: Vec<String> = places.iter().map(|p| p.path.to_lowercase()).collect();
    for drive in system_drives() {
        if !seen.contains(&drive.path.to_lowercase()) {
            seen.push(drive.path.to_lowercase());
            places.push(drive);
        }
    }

    places
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecycleBinInfo {
    pub name: String,
    pub count: u64,
    pub size: u64,
}

#[tauri::command]
pub async fn recycle_bin_info() -> Result<RecycleBinInfo, String> {
    tauri::async_runtime::spawn_blocking(recycle_bin_info_sync)
        .await
        .map_err(|e| format!("Could not read the trash: {e}"))?
}

#[cfg(windows)]
fn recycle_bin_info_sync() -> Result<RecycleBinInfo, String> {
    use windows::core::PCWSTR;
    use windows::Win32::UI::Shell::{SHQueryRecycleBinW, SHQUERYRBINFO};

    let mut info = SHQUERYRBINFO {
        cbSize: std::mem::size_of::<SHQUERYRBINFO>() as u32,
        ..Default::default()
    };
    unsafe { SHQueryRecycleBinW(PCWSTR::null(), &mut info) }
        .map_err(|e| format!("Could not read the Recycle Bin: {e}"))?;
    Ok(RecycleBinInfo {
        name: "Recycle Bin".into(),
        count: info.i64NumItems.max(0) as u64,
        size: info.i64Size.max(0) as u64,
    })
}

#[cfg(target_os = "linux")]
fn recycle_bin_info_sync() -> Result<RecycleBinInfo, String> {
    let dir = trash_dir();
    let (count, size) = local_trash_usage(&dir);
    Ok(RecycleBinInfo {
        name: trash_display_name(),
        count,
        size,
    })
}

#[cfg(not(any(windows, target_os = "linux")))]
fn recycle_bin_info_sync() -> Result<RecycleBinInfo, String> {
    Ok(RecycleBinInfo {
        name: "Trash".into(),
        count: 0,
        size: 0,
    })
}

#[cfg(windows)]
#[tauri::command]
pub async fn recycle_bin_open() -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(|| {
        std::process::Command::new("explorer.exe")
            .arg("shell:RecycleBinFolder")
            .spawn()
            .map(|_| ())
            .map_err(|e| format!("Could not open the Recycle Bin: {e}"))
    })
    .await
    .map_err(|e| format!("Could not open the Recycle Bin: {e}"))?
}

#[cfg(target_os = "linux")]
#[tauri::command]
pub async fn recycle_bin_open() -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(|| {
        use std::process::Command;

        if Command::new("xdg-open").arg("trash:///").spawn().is_ok() {
            return Ok(());
        }
        Command::new("gio")
            .args(["open", "trash:///"])
            .spawn()
            .map(|_| ())
            .map_err(|e| format!("Could not open the Trash: {e}"))
    })
    .await
    .map_err(|e| format!("Could not open the Trash: {e}"))?
}

#[cfg(not(any(windows, target_os = "linux")))]
#[tauri::command]
pub async fn recycle_bin_open() -> Result<(), String> {
    Err("The trash is not available on this platform".into())
}

#[cfg(windows)]
#[tauri::command]
pub async fn empty_recycle_bin() -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(|| {
        use windows::core::PCWSTR;
        use windows::Win32::UI::Shell::SHEmptyRecycleBinW;

        // Flags 0 keep the shell's own confirmation and progress dialogs.
        unsafe { SHEmptyRecycleBinW(None, PCWSTR::null(), 0) }
            .map_err(|e| format!("Could not empty the Recycle Bin: {e}"))
    })
    .await
    .map_err(|e| format!("Could not empty the Recycle Bin: {e}"))?
}

#[cfg(target_os = "linux")]
#[tauri::command]
pub async fn empty_recycle_bin() -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(empty_trash_sync)
        .await
        .map_err(|e| format!("Could not empty the Trash: {e}"))?
}

#[cfg(not(any(windows, target_os = "linux")))]
#[tauri::command]
pub async fn empty_recycle_bin() -> Result<(), String> {
    Err("The trash is not available on this platform".into())
}

#[cfg(target_os = "linux")]
fn trash_dir() -> PathBuf {
    std::env::var_os("XDG_DATA_HOME")
        .map(PathBuf::from)
        .filter(|path| path.is_absolute())
        .or_else(|| {
            std::env::var_os("HOME")
                .map(|home| PathBuf::from(home).join(".local").join("share"))
        })
        .unwrap_or_else(|| PathBuf::from(".local/share"))
        .join("Trash")
}

#[cfg(target_os = "linux")]
fn trash_display_name() -> String {
    use std::process::Command;

    // gvfs reports the desktop's own translated name, so "Rubbish Bin" or
    // "Wastebasket" come from the environment rather than a hardcoded list.
    if let Ok(output) = Command::new("gio")
        .args(["info", "-a", "standard::display-name", "trash:///"])
        .output()
    {
        if output.status.success() {
            for line in String::from_utf8_lossy(&output.stdout).lines() {
                if let Some(rest) = line.trim().strip_prefix("standard::display-name:") {
                    let name = rest.trim().trim_matches('"');
                    if !name.is_empty() {
                        return name.to_string();
                    }
                }
            }
        }
    }
    trash_name_for_locale(&current_locale()).to_string()
}

#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
fn current_locale() -> String {
    ["LC_ALL", "LC_MESSAGES", "LANG"]
        .iter()
        .find_map(|key| std::env::var(key).ok().filter(|value| !value.is_empty()))
        .unwrap_or_default()
}

#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
fn trash_name_for_locale(locale: &str) -> &'static str {
    let language = locale.split(['.', '@']).next().unwrap_or("");
    if language.eq_ignore_ascii_case("en_GB") {
        "Rubbish Bin"
    } else {
        "Trash"
    }
}

#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
fn local_trash_usage(trash: &Path) -> (u64, u64) {
    let mut count = 0u64;
    let mut size = 0u64;
    let Ok(entries) = fs::read_dir(trash.join("files")) else {
        return (0, 0);
    };
    let mut stack = Vec::new();
    for entry in entries.flatten() {
        count += 1;
        let path = entry.path();
        let Ok(file_type) = entry.file_type() else {
            continue;
        };
        if file_type.is_dir() {
            stack.push(path);
        } else if file_type.is_file() {
            size += entry.metadata().map(|meta| meta.len()).unwrap_or(0);
        }
    }
    while let Some(dir) = stack.pop() {
        let Ok(entries) = fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let Ok(file_type) = entry.file_type() else {
                continue;
            };
            if file_type.is_dir() {
                stack.push(entry.path());
            } else if file_type.is_file() {
                size += entry.metadata().map(|meta| meta.len()).unwrap_or(0);
            }
        }
    }
    (count, size)
}

#[cfg(target_os = "linux")]
fn empty_trash_sync() -> Result<(), String> {
    use std::process::Command;

    let emptied = Command::new("gio")
        .args(["trash", "--empty"])
        .output()
        .map(|output| output.status.success())
        .unwrap_or(false);
    if emptied {
        return Ok(());
    }
    purge_local_trash(&trash_dir())
}

#[cfg(target_os = "linux")]
fn purge_local_trash(trash: &Path) -> Result<(), String> {
    for sub in ["files", "info"] {
        let dir = trash.join(sub);
        let entries = match fs::read_dir(&dir) {
            Ok(entries) => entries,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => continue,
            Err(error) => return Err(format!("Could not read {}: {error}", dir.display())),
        };
        for entry in entries.flatten() {
            let path = entry.path();
            let result = if path.is_dir() {
                fs::remove_dir_all(&path)
            } else {
                fs::remove_file(&path)
            };
            result.map_err(|error| format!("Could not delete {}: {error}", path.display()))?;
        }
    }
    Ok(())
}

#[cfg(windows)]
pub fn watch_drives(app: tauri::AppHandle) {
    use windows::Win32::Storage::FileSystem::GetLogicalDrives;

    let mut previous = unsafe { GetLogicalDrives() };
    std::thread::spawn(move || loop {
        std::thread::sleep(std::time::Duration::from_secs(2));
        // Only poll the drive-letter mask; probing volume metadata can block on offline drives.
        let current = unsafe { GetLogicalDrives() };
        if current != 0 && current != previous {
            previous = current;
            let _ = app.emit("drives:changed", ());
        }
    });
}

#[cfg(windows)]
fn system_drives() -> Vec<Place> {
    use std::os::windows::ffi::OsStrExt;
    use windows::core::PCWSTR;
    use windows::Win32::Storage::FileSystem::{
        GetDiskFreeSpaceExW, GetLogicalDrives, GetVolumeInformationW,
    };

    let mut out = Vec::new();
    let mask = unsafe { GetLogicalDrives() };
    for i in 0..26u32 {
        if mask & (1 << i) == 0 {
            continue;
        }
        let letter = (b'A' + i as u8) as char;
        let root = format!("{letter}:\\");
        let wide: Vec<u16> = std::ffi::OsStr::new(&root)
            .encode_wide()
            .chain(std::iter::once(0))
            .collect();
        let pc = PCWSTR(wide.as_ptr());

        let mut label_buf = [0u16; 128];
        let mut fs_buf = [0u16; 64];
        let has_info = unsafe {
            GetVolumeInformationW(
                pc,
                Some(&mut label_buf),
                None,
                None,
                None,
                Some(&mut fs_buf),
            )
        }
        .is_ok();

        let label = if has_info {
            let len = label_buf.iter().position(|c| *c == 0).unwrap_or(0);
            String::from_utf16_lossy(&label_buf[..len])
        } else {
            String::new()
        };

        let name = if label.is_empty() {
            format!("Local Disk ({letter}:)")
        } else {
            format!("{label} ({letter}:)")
        };

        let mut free = 0u64;
        let mut total = 0u64;
        let space_ok = unsafe {
            GetDiskFreeSpaceExW(
                pc,
                Some(&mut free as *mut u64),
                Some(&mut total as *mut u64),
                None,
            )
        }
        .is_ok();

        out.push(Place {
            id: format!("drive-{letter}"),
            name,
            path: root,
            kind: "drive".to_string(),
            total: if space_ok { Some(total) } else { None },
            free: if space_ok { Some(free) } else { None },
        });
    }
    out
}

#[cfg(target_os = "linux")]
fn system_drives() -> Vec<Place> {
    fn unescape_mount(s: &str) -> String {
        s.replace("\\040", " ")
            .replace("\\011", "\t")
            .replace("\\012", "\n")
    }

    const PSEUDO: &[&str] = &[
        "proc",
        "sysfs",
        "devtmpfs",
        "devpts",
        "tmpfs",
        "cgroup",
        "cgroup2",
        "pstore",
        "bpf",
        "tracefs",
        "debugfs",
        "securityfs",
        "configfs",
        "fusectl",
        "mqueue",
        "hugetlbfs",
        "ramfs",
        "overlay",
        "squashfs",
        "autofs",
        "rpc_pipefs",
        "nsfs",
        "efivarfs",
        "fuse.gvfsd-fuse",
    ];

    let mut out = vec![Place {
        id: "drive-root".to_string(),
        name: "File System".to_string(),
        path: "/".to_string(),
        kind: "drive".to_string(),
        total: None,
        free: None,
    }];
    let mut seen = vec!["/".to_string()];

    if let Ok(contents) = fs::read_to_string("/proc/mounts") {
        for line in contents.lines() {
            let fields: Vec<&str> = line.split_whitespace().collect();
            if fields.len() < 3 {
                continue;
            }
            let mount = unescape_mount(fields[1]);
            let fstype = fields[2];
            if PSEUDO.contains(&fstype) {
                continue;
            }
            let interesting = mount == "/"
                || mount.starts_with("/media/")
                || mount.starts_with("/mnt/")
                || mount.starts_with("/run/media/");
            if !interesting || seen.contains(&mount) {
                continue;
            }
            let name = Path::new(&mount)
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_else(|| mount.clone());
            seen.push(mount.clone());
            out.push(Place {
                id: format!("drive-{mount}"),
                name,
                path: mount,
                kind: "drive".to_string(),
                total: None,
                free: None,
            });
        }
    }
    out
}

#[cfg(target_os = "macos")]
fn system_drives() -> Vec<Place> {
    let mut out = vec![Place {
        id: "drive-root".to_string(),
        name: "Macintosh HD".to_string(),
        path: "/".to_string(),
        kind: "drive".to_string(),
        total: None,
        free: None,
    }];
    if let Ok(read) = fs::read_dir("/Volumes") {
        for item in read.flatten() {
            let p = item.path();
            if p.is_dir() {
                out.push(Place {
                    id: format!("drive-{}", paths::text(&p)),
                    name: item.file_name().to_string_lossy().into_owned(),
                    path: paths::text(&p),
                    kind: "drive".to_string(),
                    total: None,
                    free: None,
                });
            }
        }
    }
    out
}

#[cfg(not(any(windows, target_os = "linux", target_os = "macos")))]
fn system_drives() -> Vec<Place> {
    Vec::new()
}

#[tauri::command]
pub fn open_path(path: String) -> Result<(), String> {
    let p = paths::expand(&path);
    opener::open(&p).map_err(|e| format!("Could not open {}: {e}", p.display()))
}

#[tauri::command]
pub fn open_url(url: String) -> Result<(), String> {
    let link = url.trim();
    if !(link.starts_with("https://") || link.starts_with("http://")) {
        return Err("Only web links can be opened".into());
    }
    opener::open(link).map_err(|e| format!("Could not open {link}: {e}"))
}

#[tauri::command]
pub fn reveal_path(path: String) -> Result<(), String> {
    let p = paths::expand(&path);
    opener::reveal(&p).map_err(|e| format!("Could not reveal {}: {e}", p.display()))
}

#[tauri::command]
pub fn copy_text(text: String) -> Result<(), String> {
    let mut clipboard = arboard::Clipboard::new().map_err(|e| format!("Clipboard: {e}"))?;
    clipboard
        .set_text(text)
        .map_err(|e| format!("Clipboard: {e}"))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileInfo {
    pub path: String,
    pub name: String,
    pub is_dir: bool,
    pub size: u64,
    pub modified: u64,
    pub created: u64,
    pub readonly: bool,
    pub kind: String,
    pub legacy: Option<String>,
    pub ext: String,
    pub dimensions: Option<(u32, u32)>,
    pub entry_count: Option<u64>,
}

#[tauri::command]
pub fn file_info(path: String) -> Result<FileInfo, String> {
    let raw = paths::expand(&path);
    let p = paths::canonical(&raw);
    let meta = fs::metadata(&p).map_err(|e| paths::io_msg(&e, &p))?;
    let is_dir = meta.is_dir();
    let name = p
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| paths::text(&p));
    let ext = if is_dir {
        String::new()
    } else {
        paths::ext_of(&name)
    };
    let legacy = if is_dir {
        None
    } else {
        legacy::identify(&p, &ext, meta.len()).map(str::to_string)
    };
    let kind = if legacy.is_some() {
        "legacy".to_string()
    } else {
        paths::classify(&ext, is_dir).to_string()
    };
    let dimensions = if kind == "image" {
        image::image_dimensions(&p).ok()
    } else {
        None
    };
    let entry_count = if is_dir {
        fs::read_dir(&p)
            .ok()
            .map(|read| read.flatten().count() as u64)
    } else {
        None
    };

    let created = meta
        .created()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);

    Ok(FileInfo {
        path: paths::text(&p),
        name,
        is_dir,
        size: if is_dir { 0 } else { meta.len() },
        modified: modified_ms(&meta),
        created,
        readonly: meta.permissions().readonly(),
        kind,
        legacy,
        ext,
        dimensions,
        entry_count,
    })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TextPreview {
    pub text: String,
    pub truncated: bool,
    pub bytes: u64,
    pub binary: bool,
    pub encoding: String,
}

pub(crate) struct TextHead {
    pub text: String,
    pub truncated: bool,
    pub bytes: u64,
    pub binary: bool,
    pub encoding: String,
}

pub(crate) fn read_text_head(p: &Path, limit: u64) -> Result<TextHead, String> {
    let meta = fs::metadata(p).map_err(|e| paths::io_msg(&e, p))?;
    let total = meta.len();

    let file = fs::File::open(p).map_err(|e| paths::io_msg(&e, p))?;
    let mut buf = Vec::new();
    file.take(limit + 1)
        .read_to_end(&mut buf)
        .map_err(|e| paths::io_msg(&e, p))?;
    let truncated = buf.len() as u64 > limit;
    if truncated {
        buf.truncate(limit as usize);
    }

    let (text, binary, encoding) = if buf.starts_with(&[0xFF, 0xFE]) {
        let body = &buf[2..];
        let units: Vec<u16> = body
            .chunks_exact(2)
            .map(|c| u16::from_le_bytes([c[0], c[1]]))
            .collect();
        (
            String::from_utf16_lossy(&units),
            false,
            "utf-16le".to_string(),
        )
    } else if buf.starts_with(&[0xFE, 0xFF]) {
        let body = &buf[2..];
        let units: Vec<u16> = body
            .chunks_exact(2)
            .map(|c| u16::from_be_bytes([c[0], c[1]]))
            .collect();
        (
            String::from_utf16_lossy(&units),
            false,
            "utf-16be".to_string(),
        )
    } else {
        let body = if buf.starts_with(&[0xEF, 0xBB, 0xBF]) {
            &buf[3..]
        } else {
            &buf[..]
        };
        let sample = &body[..body.len().min(8192)];
        let nul = sample.iter().any(|b| *b == 0);
        let controls = sample
            .iter()
            .filter(|b| **b < 0x09 || (**b > 0x0D && **b < 0x20))
            .count();
        let binary = nul || (!sample.is_empty() && controls * 10 > sample.len());
        if binary {
            (String::new(), true, "binary".to_string())
        } else {
            (
                String::from_utf8_lossy(body).into_owned(),
                false,
                "utf-8".to_string(),
            )
        }
    };

    Ok(TextHead {
        text,
        truncated,
        bytes: total,
        binary,
        encoding,
    })
}

#[tauri::command]
pub fn text_preview(path: String, max_bytes: Option<u64>) -> Result<TextPreview, String> {
    let p = paths::resolve_file(&path)?;
    let limit = max_bytes.unwrap_or(96 * 1024).clamp(1024, 2 * 1024 * 1024);
    let head = read_text_head(&p, limit)?;
    Ok(TextPreview {
        text: head.text,
        truncated: head.truncated,
        bytes: head.bytes,
        binary: head.binary,
        encoding: head.encoding,
    })
}

#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct OpResult {
    pub done: u64,
    pub errors: Vec<String>,
    pub skipped: u64,
}

fn unique_target(dest_dir: &Path, name: &str) -> PathBuf {
    let candidate = dest_dir.join(name);
    if !candidate.exists() {
        return candidate;
    }
    let path = Path::new(name);
    let stem = path
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_else(|| name.to_string());
    let ext = path
        .extension()
        .map(|e| format!(".{}", e.to_string_lossy()))
        .unwrap_or_default();
    for i in 2..10_000u32 {
        let candidate = dest_dir.join(format!("{stem} ({i}){ext}"));
        if !candidate.exists() {
            return candidate;
        }
    }
    dest_dir.join(format!("{stem} (copy){ext}"))
}

struct OpCtx {
    app: tauri::AppHandle,
    op: &'static str,
    done: u64,
    skipped: u64,
    errors: Vec<String>,
    last_emit: Instant,
}

impl OpCtx {
    fn new(app: tauri::AppHandle, op: &'static str) -> Self {
        Self {
            app,
            op,
            done: 0,
            skipped: 0,
            errors: Vec::new(),
            last_emit: Instant::now(),
        }
    }

    fn error(&mut self, message: String) {
        if self.errors.len() < 50 {
            self.errors.push(message);
        }
    }

    fn progress(&mut self, current: &Path, force: bool) {
        if force || self.last_emit.elapsed().as_millis() >= 90 {
            self.last_emit = Instant::now();
            let _ = self.app.emit(
                "op:progress",
                serde_json::json!({
                    "op": self.op,
                    "done": self.done,
                    "skipped": self.skipped,
                    "current": paths::text(current),
                }),
            );
        }
    }
}

fn copy_entry(src: &Path, dst: &Path, ctx: &mut OpCtx) -> Result<(), String> {
    let meta = fs::symlink_metadata(src).map_err(|e| paths::io_msg(&e, src))?;
    if paths::is_reparse(&meta) {
        ctx.skipped += 1;
        return Ok(());
    }
    if meta.is_dir() {
        fs::create_dir_all(dst).map_err(|e| paths::io_msg(&e, dst))?;
        let read = fs::read_dir(src).map_err(|e| paths::io_msg(&e, src))?;
        for item in read {
            let item = match item {
                Ok(i) => i,
                Err(e) => {
                    ctx.error(format!("{}: {}", src.display(), e));
                    continue;
                }
            };
            let child_dst = dst.join(item.file_name());
            if let Err(e) = copy_entry(&item.path(), &child_dst, ctx) {
                ctx.error(e);
            }
        }
    } else {
        fs::copy(src, dst).map_err(|e| paths::io_msg(&e, src))?;
        ctx.done += 1;
        ctx.progress(dst, false);
    }
    Ok(())
}

fn remove_entry(path: &Path) -> Result<(), String> {
    let meta = fs::symlink_metadata(path).map_err(|e| paths::io_msg(&e, path))?;
    if meta.is_dir() {
        fs::remove_dir_all(path).map_err(|e| paths::io_msg(&e, path))
    } else {
        fs::remove_file(path).map_err(|e| paths::io_msg(&e, path))
    }
}

#[tauri::command]
pub async fn copy_paths(
    app: tauri::AppHandle,
    sources: Vec<String>,
    dest_dir: String,
    cut: bool,
) -> Result<OpResult, String> {
    if sources.is_empty() {
        return Ok(OpResult::default());
    }
    let dest = paths::resolve_dir(&dest_dir)?;
    let op_name = if cut { "move" } else { "copy" };
    let app_handle = app.clone();

    tauri::async_runtime::spawn_blocking(move || {
        let mut ctx = OpCtx::new(app_handle, op_name);
        for source in sources {
            let src = paths::canonical(&paths::expand(&source));
            let meta = match fs::symlink_metadata(&src) {
                Ok(m) => m,
                Err(e) => {
                    ctx.error(paths::io_msg(&e, &src));
                    continue;
                }
            };
            if meta.is_dir() && dest.starts_with(&src) {
                ctx.error(format!(
                    "Cannot copy a folder into itself: {}",
                    src.display()
                ));
                continue;
            }
            let name = match src.file_name() {
                Some(n) => n.to_string_lossy().into_owned(),
                None => {
                    ctx.error(format!("Invalid source: {}", src.display()));
                    continue;
                }
            };
            let target = unique_target(&dest, &name);

            if cut && fs::rename(&src, &target).is_ok() {
                ctx.done += 1;
                ctx.progress(&target, true);
                continue;
            }

            if let Err(e) = copy_entry(&src, &target, &mut ctx) {
                ctx.error(e);
                continue;
            }
            if cut {
                if let Err(e) = remove_entry(&src) {
                    ctx.error(e);
                }
            }
        }
        ctx.progress(&dest, true);
        Ok(OpResult {
            done: ctx.done,
            errors: ctx.errors,
            skipped: ctx.skipped,
        })
    })
    .await
    .map_err(|e| format!("Operation failed: {e}"))?
}

#[tauri::command]
pub async fn delete_paths(items: Vec<String>) -> Result<OpResult, String> {
    if items.is_empty() {
        return Ok(OpResult::default());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let list: Vec<PathBuf> = items.iter().map(|p| paths::expand(p)).collect();
        trash::delete_all(&list).map_err(|e| format!("Could not move to trash: {e}"))?;
        Ok(OpResult {
            done: list.len() as u64,
            errors: Vec::new(),
            skipped: 0,
        })
    })
    .await
    .map_err(|e| format!("Delete failed: {e}"))?
}

fn validate_name(name: &str) -> Result<&str, String> {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return Err("Name cannot be empty".into());
    }
    if trimmed == "." || trimmed == ".." {
        return Err("That name is reserved".into());
    }
    if trimmed.contains('/') || trimmed.contains('\\') || trimmed.contains('\0') {
        return Err("Name cannot contain path separators".into());
    }
    if cfg!(windows)
        && trimmed
            .chars()
            .any(|c| "<>:\"|?*".contains(c) || (c as u32) < 32)
    {
        return Err("Name contains characters Windows does not allow".into());
    }
    Ok(trimmed)
}

#[tauri::command]
pub fn create_folder(parent: String, name: String) -> Result<String, String> {
    let dir = paths::resolve_dir(&parent)?;
    let name = validate_name(&name)?;
    let target = dir.join(name);
    if target.exists() {
        return Err(format!("“{name}” already exists"));
    }
    fs::create_dir(&target).map_err(|e| paths::io_msg(&e, &target))?;
    Ok(paths::text(&target))
}

#[tauri::command]
pub fn rename_path(path: String, new_name: String) -> Result<String, String> {
    let raw = paths::expand(&path);
    let src = paths::canonical(&raw);
    let name = validate_name(&new_name)?;
    let parent = src
        .parent()
        .ok_or_else(|| format!("Cannot rename {}", src.display()))?;
    let target = parent.join(name);
    if target == src {
        return Ok(paths::text(&src));
    }
    if target.exists() {
        return Err(format!("“{name}” already exists"));
    }
    fs::rename(&src, &target).map_err(|e| paths::io_msg(&e, &src))?;
    Ok(paths::text(&target))
}

#[tauri::command]
pub fn watch_directory(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    path: Option<String>,
) -> Result<(), String> {
    let mut guard = state
        .watcher
        .lock()
        .map_err(|_| "Watcher state is unavailable".to_string())?;
    *guard = None;

    if let Some(p) = path {
        let dir = paths::resolve_dir(&p)?;
        let handle = app.clone();
        let mut watcher = notify::recommended_watcher(
            move |result: notify::Result<notify::Event>| {
                if let Ok(event) = result {
                    if event.kind.is_access() {
                        return;
                    }
                    let kind = match event.kind {
                        notify::EventKind::Create(_) => "create",
                        notify::EventKind::Remove(_) => "remove",
                        notify::EventKind::Modify(_) => "modify",
                        notify::EventKind::Access(_) => "access",
                        notify::EventKind::Any => "any",
                        notify::EventKind::Other => "other",
                    };
                    let payload = serde_json::json!({
                        "kind": kind,
                        "paths": event.paths.iter().map(|p| p.to_string_lossy().to_string()).collect::<Vec<_>>(),
                    });
                    let _ = handle.emit("fs:changed", payload);
                }
            },
        )
        .map_err(|e| format!("Could not watch folder: {e}"))?;
        watcher
            .watch(&dir, notify::RecursiveMode::NonRecursive)
            .map_err(|e| format!("Could not watch folder: {e}"))?;
        *guard = Some(watcher);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::path::{Path, PathBuf};

    fn fixture(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("altfe-media-{}-{tag}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn write(dir: &Path, name: &str, bytes: usize) {
        fs::write(dir.join(name), vec![b'x'; bytes]).unwrap();
    }

    #[test]
    fn media_majority_lists_and_sorts() {
        let dir = fixture("majority");
        write(&dir, "alpha.jpg", 10);
        std::thread::sleep(std::time::Duration::from_millis(20));
        write(&dir, "bravo.png", 30);
        std::thread::sleep(std::time::Duration::from_millis(20));
        write(&dir, "charlie.mp4", 20);
        write(&dir, "notes.txt", 5);
        write(&dir, "readme.md", 5);

        let list = folder_media_list(&dir, false, "name", 16).unwrap().unwrap();
        assert_eq!(list.files, 5);
        assert_eq!(list.media, 3);
        let names: Vec<&str> = list.items.iter().map(|item| item.name.as_str()).collect();
        assert_eq!(names, ["alpha.jpg", "bravo.png", "charlie.mp4"]);

        let by_size = folder_media_list(&dir, false, "size", 16).unwrap().unwrap();
        assert_eq!(by_size.items[0].name, "bravo.png");
        assert_eq!(by_size.items[2].name, "alpha.jpg");

        let by_date = folder_media_list(&dir, false, "modified", 16)
            .unwrap()
            .unwrap();
        assert_eq!(by_date.items[0].name, "charlie.mp4");
        assert_eq!(by_date.items[2].name, "alpha.jpg");

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn half_media_is_not_enough() {
        let dir = fixture("half");
        write(&dir, "photo.jpg", 10);
        write(&dir, "notes.txt", 10);
        assert!(folder_media_list(&dir, false, "name", 16).unwrap().is_none());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn limit_keeps_the_total_count() {
        let dir = fixture("limit");
        write(&dir, "a.jpg", 1);
        write(&dir, "b.jpg", 2);
        write(&dir, "c.jpg", 3);
        let list = folder_media_list(&dir, false, "size", 2).unwrap().unwrap();
        assert_eq!(list.media, 3);
        assert_eq!(list.items.len(), 2);
        assert_eq!(list.items[0].name, "c.jpg");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn subfolders_do_not_dilute_the_share() {
        let dir = fixture("subfolders");
        write(&dir, "photo.jpg", 10);
        fs::create_dir_all(dir.join("nested")).unwrap();
        let list = folder_media_list(&dir, false, "name", 16).unwrap().unwrap();
        assert_eq!(list.files, 1);
        assert_eq!(list.media, 1);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn folder_vcs_reads_git_branch() {
        let dir = fixture("folder-vcs");
        let repo = dir.join("repo");
        fs::create_dir_all(repo.join(".git")).unwrap();
        fs::write(repo.join(".git/HEAD"), "ref: refs/heads/fix/tab-badge\n").unwrap();
        let info = folder_vcs(paths::text(&repo)).unwrap();
        assert_eq!(info.vcs.as_deref(), Some("git"));
        assert_eq!(info.branch.as_deref(), Some("fix/tab-badge"));

        let plain = dir.join("plain");
        fs::create_dir_all(&plain).unwrap();
        let info = folder_vcs(paths::text(&plain)).unwrap();
        assert_eq!(info.vcs, None);
        assert_eq!(info.branch, None);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn vcs_markers_detected_per_folder() {
        let dir = fixture("vcs");
        let git = dir.join("gitbox");
        let svn = dir.join("svnbox");
        let cvs = dir.join("cvsbox");
        let plain = dir.join("plain");
        fs::create_dir_all(git.join(".git")).unwrap();
        fs::create_dir_all(svn.join(".svn")).unwrap();
        fs::create_dir_all(cvs.join("CVS")).unwrap();
        fs::create_dir_all(&plain).unwrap();
        assert_eq!(vcs_marker(&git), Some("git"));
        assert_eq!(vcs_marker(&svn), Some("svn"));
        assert_eq!(vcs_marker(&cvs), Some("cvs"));
        assert_eq!(vcs_marker(&plain), None);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn trash_name_follows_the_locale() {
        assert_eq!(trash_name_for_locale("en_GB.UTF-8"), "Rubbish Bin");
        assert_eq!(trash_name_for_locale("en_GB@euro"), "Rubbish Bin");
        assert_eq!(trash_name_for_locale("en_US.UTF-8"), "Trash");
        assert_eq!(trash_name_for_locale("de_DE.UTF-8"), "Trash");
        assert_eq!(trash_name_for_locale("C.UTF-8"), "Trash");
        assert_eq!(trash_name_for_locale(""), "Trash");
    }

    #[test]
    fn trash_usage_counts_top_level_items_and_bytes() {
        let dir = fixture("trash-usage");
        let trash = dir.join("Trash");
        fs::create_dir_all(trash.join("files/folder")).unwrap();
        write(&trash.join("files"), "one.bin", 100);
        write(&trash.join("files/folder"), "two.bin", 50);
        fs::create_dir_all(trash.join("info")).unwrap();
        assert_eq!(local_trash_usage(&trash), (2, 150));
        assert_eq!(local_trash_usage(&dir.join("missing")), (0, 0));
        let _ = fs::remove_dir_all(&dir);
    }
}
