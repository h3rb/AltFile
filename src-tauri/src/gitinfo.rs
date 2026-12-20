use crate::paths;
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

const CACHE_TTL: Duration = Duration::from_secs(3);
const RECENT_COMMITS: usize = 40;
const MAX_CHURN_COMMITS: u64 = 9;

#[derive(Serialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct GitInfo {
    pub branch: String,
    pub base: Option<String>,
    pub ahead: u64,
    pub behind: u64,
    pub root: String,
}

#[derive(Serialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct FileGit {
    pub state: String,
    pub added: u64,
    pub removed: u64,
    pub commits: u64,
}

#[derive(Default)]
pub struct FolderGit {
    pub info: GitInfo,
    root: PathBuf,
    ahead: HashSet<String>,
    behind: HashSet<String>,
    stats: HashMap<String, Churn>,
    untracked_files: HashSet<String>,
    untracked_dirs: HashSet<String>,
}

#[derive(Default, Clone, Copy)]
struct Churn {
    added: u64,
    removed: u64,
    commits: u64,
}

pub fn folder(dir: &Path) -> Option<Arc<FolderGit>> {
    static CACHE: OnceLock<Mutex<HashMap<String, (Instant, Option<Arc<FolderGit>>)>>> =
        OnceLock::new();
    let key = paths::text(dir).to_lowercase();
    let cache = CACHE.get_or_init(|| Mutex::new(HashMap::new()));
    if let Ok(guard) = cache.lock() {
        if let Some((at, value)) = guard.get(&key) {
            if at.elapsed() < CACHE_TTL {
                return value.clone();
            }
        }
    }

    let value = load(dir).map(Arc::new);
    if let Ok(mut guard) = cache.lock() {
        if guard.len() > 256 {
            guard.clear();
        }
        guard.insert(key, (Instant::now(), value.clone()));
    }
    value
}

pub fn file_git(folder: &FolderGit, path: &Path) -> Option<FileGit> {
    let key = key_for(&folder.root, path)?;
    let ahead = folder.ahead.contains(&key);
    let behind = folder.behind.contains(&key);
    let state = match (ahead, behind) {
        (true, true) => "diverged",
        (true, false) => "ahead",
        (false, true) => "behind",
        _ => "",
    };
    let churn = folder.stats.get(&key).copied().unwrap_or_default();
    if state.is_empty() && churn.commits == 0 {
        return None;
    }
    Some(FileGit {
        state: state.to_string(),
        added: churn.added,
        removed: churn.removed,
        commits: churn.commits,
    })
}

pub fn file_untracked(folder: &FolderGit, path: &Path) -> bool {
    key_for(&folder.root, path)
        .map(|key| folder.untracked_files.contains(&key))
        .unwrap_or(false)
}

pub fn dir_has_untracked(folder: &FolderGit, path: &Path) -> bool {
    key_for(&folder.root, path)
        .map(|key| folder.untracked_dirs.contains(&key))
        .unwrap_or(false)
}

fn load(dir: &Path) -> Option<FolderGit> {
    let (root, gitdir) = discover(dir)?;
    let branch = read_branch(&gitdir).unwrap_or_else(|| "unknown".to_string());
    let mut folder = FolderGit {
        info: GitInfo {
            branch,
            base: None,
            ahead: 0,
            behind: 0,
            root: paths::text(&root),
        },
        root: root.clone(),
        ..FolderGit::default()
    };

    if git_program().is_none() {
        return Some(folder);
    }

    let (untracked_files, untracked_dirs) = untracked_paths(&root, dir);
    folder.untracked_files = untracked_files;
    folder.untracked_dirs = untracked_dirs;

    let base = ["main", "master", "origin/main", "origin/master"]
        .into_iter()
        .find(|name| {
            let full = if name.contains('/') {
                format!("refs/remotes/{name}")
            } else {
                format!("refs/heads/{name}")
            };
            has_ref(&root, &full)
        });
    let Some(base) = base else {
        folder.stats = recent_churn(&root, dir);
        return Some(folder);
    };
    folder.info.base = Some(base.to_string());

    if let Some(counts) = output(
        &root,
        &["rev-list", "--left-right", "--count", &format!("HEAD...{base}")],
    ) {
        let mut parts = counts.split_whitespace();
        folder.info.ahead = parts.next().and_then(|v| v.parse().ok()).unwrap_or(0);
        folder.info.behind = parts.next().and_then(|v| v.parse().ok()).unwrap_or(0);
    }

    folder.ahead = touched_paths(&root, dir, &format!("{base}..HEAD"));
    folder.behind = touched_paths(&root, dir, &format!("HEAD..{base}"));
    folder.stats = recent_churn(&root, dir);
    Some(folder)
}

fn discover(start: &Path) -> Option<(PathBuf, PathBuf)> {
    let mut current = Some(start);
    while let Some(dir) = current {
        let dot = dir.join(".git");
        if dot.is_dir() {
            return Some((dir.to_path_buf(), dot));
        }
        if dot.is_file() {
            let text = fs::read_to_string(&dot).ok()?;
            let rest = text.trim().strip_prefix("gitdir:")?.trim();
            if rest.is_empty() {
                return None;
            }
            let mut gitdir = PathBuf::from(rest);
            if gitdir.is_relative() {
                gitdir = dir.join(gitdir);
            }
            if gitdir.is_dir() {
                return Some((dir.to_path_buf(), gitdir));
            }
        }
        current = dir.parent();
    }
    None
}

fn read_branch(gitdir: &Path) -> Option<String> {
    let head = fs::read_to_string(gitdir.join("HEAD")).ok()?;
    branch_from_head(&head)
}

pub fn branch_of(dir: &Path) -> Option<String> {
    let (_, gitdir) = discover(dir)?;
    read_branch(&gitdir)
}

fn branch_from_head(head: &str) -> Option<String> {
    let head = head.trim();
    if let Some(rest) = head.strip_prefix("ref:") {
        let name = rest.trim();
        let short = name
            .strip_prefix("refs/heads/")
            .or_else(|| name.strip_prefix("refs/tags/"))
            .unwrap_or(name);
        if short.is_empty() {
            None
        } else {
            Some(short.to_string())
        }
    } else if !head.is_empty() {
        Some(format!("detached@{}", &head[..head.len().min(7)]))
    } else {
        None
    }
}

fn git_program() -> Option<&'static PathBuf> {
    static BIN: OnceLock<Option<PathBuf>> = OnceLock::new();
    BIN.get_or_init(|| {
        let mut candidates: Vec<PathBuf> = Vec::new();
        if let Some(value) = std::env::var_os("PATH") {
            for dir in std::env::split_paths(&value) {
                if dir.is_absolute() {
                    candidates.push(dir.join(git_name()));
                }
            }
        }
        #[cfg(windows)]
        {
            for key in ["ProgramW6432", "ProgramFiles", "ProgramFiles(x86)"] {
                if let Some(root) = std::env::var_os(key) {
                    candidates.push(PathBuf::from(root).join("Git/cmd/git.exe"));
                }
            }
            if let Some(local) = std::env::var_os("LOCALAPPDATA") {
                candidates.push(PathBuf::from(local).join("Programs/Git/cmd/git.exe"));
            }
        }
        candidates.into_iter().find(|candidate| {
            candidate.is_file()
                && Command::new(candidate)
                    .arg("--version")
                    .stdin(Stdio::null())
                    .stdout(Stdio::null())
                    .stderr(Stdio::null())
                    .status()
                    .map(|status| status.success())
                    .unwrap_or(false)
        })
    })
    .as_ref()
}

#[cfg(windows)]
fn git_name() -> &'static str {
    "git.exe"
}

#[cfg(not(windows))]
fn git_name() -> &'static str {
    "git"
}

fn output(root: &Path, args: &[&str]) -> Option<String> {
    let bin = git_program()?;
    let mut command = Command::new(bin);
    command
        .arg("-C")
        .arg(root)
        .arg("-c")
        .arg("core.quotepath=false")
        .args(args)
        .env("GIT_OPTIONAL_LOCKS", "0")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000);
    }
    let result = command.output().ok()?;
    if !result.status.success() {
        return None;
    }
    Some(String::from_utf8_lossy(&result.stdout).into_owned())
}

fn has_ref(root: &Path, name: &str) -> bool {
    output(root, &["rev-parse", "--verify", "--quiet", name]).is_some()
}

fn pathspec(root: &Path, dir: &Path) -> String {
    let rel = dir.strip_prefix(root).unwrap_or(Path::new(""));
    let text = paths::text(rel).replace('\\', "/");
    let text = text.trim_matches('/').to_string();
    if text.is_empty() {
        ".".to_string()
    } else {
        text
    }
}

fn untracked_paths(root: &Path, dir: &Path) -> (HashSet<String>, HashSet<String>) {
    let spec = pathspec(root, dir);
    let out = output(
        root,
        &[
            "status",
            "--porcelain=v1",
            "-z",
            "--untracked-files=all",
            "--ignored=no",
            "--no-renames",
            "--",
            &spec,
        ],
    );
    out.map(|text| parse_untracked_status(&text))
        .unwrap_or_default()
}

fn parse_untracked_status(text: &str) -> (HashSet<String>, HashSet<String>) {
    let mut files = HashSet::new();
    let mut dirs = HashSet::new();
    let mut fields = text.split('\0');
    while let Some(field) = fields.next() {
        let bytes = field.as_bytes();
        if bytes.len() < 4 {
            continue;
        }
        let x = bytes[0];
        let y = bytes[1];
        if matches!(x, b'R' | b'C') || matches!(y, b'R' | b'C') {
            fields.next();
        }
        if x != b'?' || y != b'?' {
            continue;
        }
        let raw = &field[3..];
        let is_dir = raw.ends_with('/');
        let key = normalize_key(raw)
            .trim_end_matches('/')
            .trim_start_matches('/')
            .to_string();
        if key.is_empty() {
            continue;
        }
        if is_dir {
            dirs.insert(key.clone());
        } else {
            files.insert(key.clone());
        }
        add_parent_dirs(&mut dirs, &key);
    }
    (files, dirs)
}

fn add_parent_dirs(dirs: &mut HashSet<String>, key: &str) {
    let mut end = key.len();
    while let Some(pos) = key[..end].rfind('/') {
        dirs.insert(key[..pos].to_string());
        end = pos;
    }
}

fn touched_paths(root: &Path, dir: &Path, range: &str) -> HashSet<String> {
    let spec = pathspec(root, dir);
    let out = output(
        root,
        &[
            "log",
            "--format=",
            "--name-only",
            "--no-renames",
            range,
            "--",
            &spec,
        ],
    );
    out.map(|text| {
        text.lines()
            .filter(|line| !line.trim().is_empty())
            .map(normalize_key)
            .collect()
    })
    .unwrap_or_default()
}

fn recent_churn(root: &Path, dir: &Path) -> HashMap<String, Churn> {
    let spec = pathspec(root, dir);
    let limit = format!("-n{RECENT_COMMITS}");
    let out = output(
        root,
        &[
            "log",
            &limit,
            "--numstat",
            "--format=@@%h",
            "--no-renames",
            "--",
            &spec,
        ],
    );
    out.map(|text| parse_numstat(&text)).unwrap_or_default()
}

fn parse_numstat(text: &str) -> HashMap<String, Churn> {
    let mut map: HashMap<String, Churn> = HashMap::new();
    for line in text.lines() {
        let line = line.trim_end();
        if line.trim().is_empty() || line.starts_with("@@") {
            continue;
        }
        let mut parts = line.splitn(3, '\t');
        let Some(added) = parts.next() else { continue };
        let Some(removed) = parts.next() else { continue };
        let Some(path) = parts.next() else { continue };
        let path = path.trim();
        if path.is_empty() || path.contains(" => ") {
            continue;
        }
        let added: u64 = added.parse().unwrap_or(0);
        let removed: u64 = removed.parse().unwrap_or(0);
        let entry = map.entry(normalize_key(path)).or_default();
        entry.added += added;
        entry.removed += removed;
        entry.commits = (entry.commits + 1).min(MAX_CHURN_COMMITS);
    }
    map
}

fn key_for(root: &Path, path: &Path) -> Option<String> {
    let rel = path.strip_prefix(root).ok()?;
    Some(normalize_key(&paths::text(rel)))
}

fn normalize_key(path: &str) -> String {
    let text = path.replace('\\', "/");
    let text = text.trim_start_matches("./").to_string();
    if cfg!(windows) {
        text.to_lowercase()
    } else {
        text
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_branch_from_head() {
        assert_eq!(
            branch_from_head("ref: refs/heads/trunk\n"),
            Some("trunk".to_string())
        );
        assert_eq!(
            branch_from_head("ref: refs/heads/feature/git-ui"),
            Some("feature/git-ui".to_string())
        );
        let detached = branch_from_head("0123456789abcdef0123456789abcdef01234567").unwrap();
        assert_eq!(detached, "detached@0123456");
    }

    #[test]
    fn parses_numstat_commits() {
        let text = "@@abc123\n12\t3\tsrc/main.c\n-\t-\tassets/logo.bin\n\n@@def456\n4\t0\tsrc/main.c\nrename check\tignored => other\n";
        let map = parse_numstat(text);
        let main = map.get("src/main.c").unwrap();
        assert_eq!(main.added, 16);
        assert_eq!(main.removed, 3);
        assert_eq!(main.commits, 2);
        let logo = map.get("assets/logo.bin").unwrap();
        assert_eq!(logo.added, 0);
        assert_eq!(logo.commits, 1);
        assert_eq!(map.len(), 2);
    }

    #[test]
    fn normalizes_relative_keys() {
        assert_eq!(normalize_key(".\\src\\main.c"), "src/main.c");
        let root = Path::new("C:/projects/app");
        let key = key_for(root, Path::new("C:/projects/app/src/main.c")).unwrap();
        assert_eq!(key, "src/main.c");
        assert!(key_for(root, Path::new("C:/elsewhere/main.c")).is_none());
    }

    #[test]
    fn discovers_git_directory() {
        let dir = std::env::temp_dir().join(format!("altfe-gitinfo-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let nested = dir.join("src/deep");
        fs::create_dir_all(nested.join(".git")).unwrap();
        fs::write(nested.join(".git/HEAD"), "ref: refs/heads/main\n").unwrap();
        let sub = nested.join("child");
        fs::create_dir_all(&sub).unwrap();
        let (root, gitdir) = discover(&sub).unwrap();
        assert_eq!(root, nested);
        assert_eq!(gitdir, nested.join(".git"));
        assert_eq!(read_branch(&gitdir), Some("main".to_string()));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn parses_untracked_status_and_marks_ancestor_dirs() {
        let text = "?? src/deep/new.txt\0?? nested/\0?? My Folder/new file.txt\0 M src/tracked.c\0R  new.txt\0old.txt\0";
        let (files, dirs) = parse_untracked_status(text);
        assert!(files.contains(&normalize_key("src/deep/new.txt")));
        assert!(files.contains(&normalize_key("My Folder/new file.txt")));
        assert!(!files.contains(&normalize_key("src/tracked.c")));
        assert!(!files.contains(&normalize_key("old.txt")));
        assert!(dirs.contains(&normalize_key("src")));
        assert!(dirs.contains(&normalize_key("src/deep")));
        assert!(dirs.contains(&normalize_key("nested")));
        assert!(dirs.contains(&normalize_key("My Folder")));
    }

    #[test]
    fn finds_recursive_untracked_files_and_honors_gitignore() {
        if git_program().is_none() {
            return;
        }
        let dir = std::env::temp_dir().join(format!(
            "altfe-gitinfo-untracked-{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join("src/deep")).unwrap();
        fs::create_dir_all(dir.join("ignored")).unwrap();
        fs::write(dir.join(".gitignore"), "ignored/\n*.log\n").unwrap();
        fs::write(dir.join("src/.gitignore"), "local.tmp\n").unwrap();
        fs::write(dir.join("tracked.txt"), "tracked\n").unwrap();
        fs::write(dir.join("src/tracked.c"), "int main(void){return 0;}\n").unwrap();
        run_git(&dir, &["init", "-q"]);
        run_git(&dir, &["config", "user.email", "test@example.com"]);
        run_git(&dir, &["config", "user.name", "Test"]);
        fs::write(dir.join(".git/info/exclude"), "excluded.tmp\n").unwrap();
        run_git(&dir, &["add", "."]);
        run_git(&dir, &["commit", "-qm", "init"]);

        fs::write(dir.join("src/deep/new.txt"), "new\n").unwrap();
        fs::write(dir.join("src/local.tmp"), "ignored\n").unwrap();
        fs::write(dir.join("src/excluded.tmp"), "ignored\n").unwrap();
        fs::write(dir.join("debug.log"), "ignored\n").unwrap();
        fs::write(dir.join("ignored/also.txt"), "ignored\n").unwrap();

        let folder = load(&dir).unwrap();
        assert!(file_untracked(&folder, &dir.join("src/deep/new.txt")));
        assert!(!file_untracked(&folder, &dir.join("src/local.tmp")));
        assert!(!file_untracked(&folder, &dir.join("src/excluded.tmp")));
        assert!(!file_untracked(&folder, &dir.join("debug.log")));
        assert!(!file_untracked(&folder, &dir.join("ignored/also.txt")));
        assert!(dir_has_untracked(&folder, &dir.join("src")));
        assert!(dir_has_untracked(&folder, &dir.join("src/deep")));
        assert!(!dir_has_untracked(&folder, &dir.join("ignored")));

        let nested = load(&dir.join("src")).unwrap();
        assert!(file_untracked(&nested, &dir.join("src/deep/new.txt")));
        assert!(dir_has_untracked(&nested, &dir.join("src/deep")));

        let _ = fs::remove_dir_all(&dir);
    }

    fn run_git(dir: &Path, args: &[&str]) {
        let status = Command::new(git_program().unwrap())
            .arg("-C")
            .arg(dir)
            .args(args)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .unwrap();
        assert!(status.success(), "git {:?} failed", args);
    }
}
