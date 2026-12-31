//! 排除名單：把還沒追蹤的檔案從「變更」裡拿掉。
//!
//! - 只有這台電腦：寫進 `.git/info/exclude`（不會提交，不影響其他人）。
//! - 整個團隊：寫進儲存庫根目錄的 `.gitignore`（要提交後其他人才會套用）。
//!
//! 規則都是從儲存庫根目錄算起的完整路徑（`/notes/a.md`、`/tmp/`），不會連別處同名的檔案一起排除；
//! 「同類型的檔案」才是 `*.log` 這種樣式。只新增、移除整行，不動檔案裡原有的其他內容。

use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

use crate::git::{open, workdir};
use crate::workspace::Workspace;

/// 一次最多加幾條規則。
const MAX_ENTRIES: usize = 2_000;
/// 排除名單的檔案最大多少（超過就不改，免得把很大的檔案整個讀進來重寫）。
const MAX_BYTES: u64 = 2 * 1024 * 1024;

#[derive(Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    /// 這一個檔案。
    File,
    /// 整個資料夾。
    Dir,
    /// 同類型的所有檔案（依副檔名）。
    Ext,
}

#[derive(Deserialize, Debug)]
pub struct Entry {
    path: String,
    kind: Kind,
}

#[derive(Serialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Excluded {
    /// 只有這台電腦的規則（`.git/info/exclude`）。
    local: Vec<String>,
    /// `.gitignore` 裡有幾條規則；沒有這個檔案時是 0。
    shared: usize,
    /// `.gitignore` 的路徑（有這個檔案時）。
    gitignore: Option<String>,
}

/// 規則裡有特殊意義的字元前面加反斜線；結尾的空白也要（不然會被忽略）。
fn escape(part: &str) -> String {
    let mut out = String::with_capacity(part.len());
    for c in part.chars() {
        if matches!(c, '\\' | '*' | '?' | '[' | ']') {
            out.push('\\');
        }
        out.push(c);
    }
    if out.ends_with(' ') {
        out.insert(out.len() - 1, '\\');
    }
    out
}

/// 這個項目的規則。路徑要在工作區資料夾和儲存庫裡，不能是 `.git` 裡的東西。
fn pattern(dir: &Path, root: &Path, entry: &Entry) -> Result<String, String> {
    let outside = || tr!("這個檔案不在目前的資料夾裡：{path}", path = entry.path);
    let path = Path::new(&entry.path);
    let rel = match (path.strip_prefix(dir), path.strip_prefix(root)) {
        (Ok(_), Ok(rel)) if !rel.as_os_str().is_empty() => rel,
        _ => return Err(outside()),
    };
    let mut parts = Vec::new();
    for c in rel.components() {
        let std::path::Component::Normal(p) = c else {
            return Err(outside());
        };
        let p = p.to_str().ok_or_else(outside)?;
        if p.contains(['\n', '\r', '\0']) || p.eq_ignore_ascii_case(".git") {
            return Err(outside());
        }
        parts.push(p);
    }
    Ok(match entry.kind {
        Kind::File => format!(
            "/{}",
            parts
                .iter()
                .map(|p| escape(p))
                .collect::<Vec<_>>()
                .join("/")
        ),
        Kind::Dir => format!(
            "/{}/",
            parts
                .iter()
                .map(|p| escape(p))
                .collect::<Vec<_>>()
                .join("/")
        ),
        Kind::Ext => {
            let ext = Path::new(parts.last().copied().unwrap_or_default())
                .extension()
                .and_then(|e| e.to_str())
                .filter(|e| {
                    !e.is_empty()
                        && e.chars()
                            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
                })
                .ok_or_else(|| tr!("這個檔案沒有副檔名，不能依類型排除"))?;
            format!("*.{ext}")
        }
    })
}

/// 排除名單的檔案：本機的在 Git 資料夾裡（工作樹共用同一份），團隊的是根目錄的 `.gitignore`。
fn list_file(repo: &git2::Repository, root: &Path, shared: bool) -> PathBuf {
    if shared {
        root.join(".gitignore")
    } else {
        repo.commondir().join("info").join("exclude")
    }
}

/// 讀排除名單；沒有這個檔案時是空的。連結、太大的檔案不讀（也就不會改）。
fn read(file: &Path) -> Result<String, String> {
    match fs::symlink_metadata(file) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(String::new()),
        Err(e) => Err(e.to_string()),
        Ok(m) if !m.is_file() || m.len() > MAX_BYTES => Err(tr!(
            "排除名單不是一般的檔案或太大，請自己編輯：{path}",
            path = file.display().to_string()
        )),
        Ok(_) => fs::read_to_string(file).map_err(|e| e.to_string()),
    }
}

/// 有效的規則（不含空行和註解）。
fn rules(text: &str) -> impl Iterator<Item = &str> {
    text.lines()
        .map(|l| l.trim_end_matches('\r'))
        .filter(|l| !l.trim().is_empty() && !l.starts_with('#'))
}

/// 把這些檔案、資料夾加進排除名單，回傳新增了幾條規則（已經有的不重複加）。
pub fn exclude_at(dir: &Path, entries: &[Entry], shared: bool) -> Result<usize, String> {
    if entries.len() > MAX_ENTRIES {
        return Err(tr!("一次最多排除 {n} 個項目", n = MAX_ENTRIES));
    }
    let repo = open(dir)?;
    let root = workdir(&repo)?;
    let dir = dunce::canonicalize(dir).unwrap_or_else(|_| dir.to_path_buf());
    let file = list_file(&repo, &root, shared);
    let mut text = read(&file)?;
    let eol = if text.contains("\r\n") { "\r\n" } else { "\n" };
    let mut have: std::collections::HashSet<String> = rules(&text).map(str::to_string).collect();
    let mut added = 0;
    for entry in entries {
        let rule = pattern(&dir, &root, entry)?;
        if !have.insert(rule.clone()) {
            continue;
        }
        if !text.is_empty() && !text.ends_with('\n') {
            text.push_str(eol);
        }
        text.push_str(&rule);
        text.push_str(eol);
        added += 1;
    }
    if added > 0 {
        if let Some(parent) = file.parent() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        fs::write(&file, text).map_err(|e| e.to_string())?;
    }
    Ok(added)
}

/// 目前的排除名單。
pub fn excluded_at(dir: &Path) -> Result<Excluded, String> {
    let repo = open(dir)?;
    let root = workdir(&repo)?;
    let local = read(&list_file(&repo, &root, false)).unwrap_or_default();
    let gitignore = list_file(&repo, &root, true);
    let shared = read(&gitignore).unwrap_or_default();
    Ok(Excluded {
        local: rules(&local).map(str::to_string).collect(),
        shared: rules(&shared).count(),
        gitignore: gitignore
            .is_file()
            .then(|| crate::files::path_string(&gitignore)),
    })
}

/// 從本機的排除名單拿掉一條規則（整行相同的才拿掉）。
pub fn remove_at(dir: &Path, rule: &str) -> Result<(), String> {
    let repo = open(dir)?;
    let root = workdir(&repo)?;
    let file = list_file(&repo, &root, false);
    let text = read(&file)?;
    let eol = if text.contains("\r\n") { "\r\n" } else { "\n" };
    let kept: Vec<&str> = text
        .lines()
        .map(|l| l.trim_end_matches('\r'))
        .filter(|l| *l != rule)
        .collect();
    let mut out = kept.join(eol);
    if !out.is_empty() {
        out.push_str(eol);
    }
    if out != text {
        fs::write(&file, out).map_err(|e| e.to_string())?;
    }
    Ok(())
}

fn workspace_root(app: &AppHandle) -> Result<PathBuf, String> {
    app.state::<Workspace>()
        .root()
        .ok_or_else(|| tr!("還沒有開啟資料夾"))
}

#[tauri::command]
pub async fn git_exclude(
    app: AppHandle,
    entries: Vec<Entry>,
    shared: bool,
) -> Result<usize, String> {
    let dir = workspace_root(&app)?;
    crate::io::blocking(move || exclude_at(&dir, &entries, shared)).await
}

#[tauri::command]
pub async fn git_excluded(app: AppHandle) -> Result<Excluded, String> {
    let dir = workspace_root(&app)?;
    crate::io::blocking(move || excluded_at(&dir)).await
}

#[tauri::command]
pub async fn git_exclude_remove(app: AppHandle, rule: String) -> Result<(), String> {
    let dir = workspace_root(&app)?;
    crate::io::blocking(move || remove_at(&dir, &rule)).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use git2::Repository;

    fn temp(name: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("omarker-ignore-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dunce::canonicalize(&dir).unwrap()
    }

    fn entry(dir: &Path, rel: &str, kind: Kind) -> Entry {
        Entry {
            path: dir.join(rel).to_string_lossy().into_owned(),
            kind,
        }
    }

    fn untracked(dir: &Path) -> Vec<String> {
        let status = serde_json::to_value(crate::git::status_at(dir)).unwrap();
        let mut out: Vec<String> = status["changes"]
            .as_array()
            .unwrap()
            .iter()
            .map(|c| {
                Path::new(c["path"].as_str().unwrap())
                    .strip_prefix(dir)
                    .unwrap()
                    .to_string_lossy()
                    .replace('\\', "/")
            })
            .collect();
        out.sort();
        out
    }

    #[test]
    fn excludes_files_and_folders_locally_and_can_undo() {
        let dir = temp("local");
        Repository::init(&dir).unwrap();
        fs::create_dir_all(dir.join("tmp")).unwrap();
        fs::create_dir_all(dir.join("notes")).unwrap();
        for f in [
            "tmp/a.log",
            "tmp/b.log",
            "notes/個人筆記.md",
            "notes/規格.md",
            "keep [1].md",
        ] {
            fs::write(dir.join(f), "x").unwrap();
        }
        let entries = [
            entry(&dir, "tmp", Kind::Dir),
            entry(&dir, "notes/個人筆記.md", Kind::File),
            entry(&dir, "keep [1].md", Kind::File),
        ];
        assert_eq!(exclude_at(&dir, &entries, false).unwrap(), 3);
        // 已經有的不重複加。
        assert_eq!(exclude_at(&dir, &entries, false).unwrap(), 0);
        assert_eq!(untracked(&dir), ["notes/規格.md"]);
        let list = excluded_at(&dir).unwrap();
        assert_eq!(
            list.local,
            ["/tmp/", "/notes/個人筆記.md", "/keep \\[1\\].md"]
        );
        assert_eq!((list.shared, list.gitignore), (0, None));
        // 沒有寫到 .gitignore。
        assert!(!dir.join(".gitignore").exists());

        remove_at(&dir, "/tmp/").unwrap();
        assert_eq!(untracked(&dir), ["notes/規格.md", "tmp/a.log", "tmp/b.log"]);
        assert_eq!(excluded_at(&dir).unwrap().local.len(), 2);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn shared_rules_go_to_gitignore_and_keep_existing_lines() {
        let dir = temp("shared");
        Repository::init(&dir).unwrap();
        fs::write(dir.join(".gitignore"), "# 建置\r\ntarget/").unwrap();
        fs::write(dir.join("a.log"), "x").unwrap();
        fs::write(dir.join("b.log"), "x").unwrap();
        assert_eq!(
            exclude_at(&dir, &[entry(&dir, "a.log", Kind::Ext)], true).unwrap(),
            1
        );
        assert_eq!(
            fs::read_to_string(dir.join(".gitignore")).unwrap(),
            "# 建置\r\ntarget/\r\n*.log\r\n"
        );
        assert_eq!(untracked(&dir), [".gitignore"]);
        let list = excluded_at(&dir).unwrap();
        assert_eq!((list.local.len(), list.shared), (0, 2));
        assert!(list.gitignore.is_some());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn refuses_paths_outside_the_folder_and_inside_git() {
        let dir = temp("outside");
        Repository::init(&dir).unwrap();
        let other = temp("outside-other");
        for bad in [
            Entry {
                path: other.join("a.md").to_string_lossy().into_owned(),
                kind: Kind::File,
            },
            entry(&dir, ".git/config", Kind::File),
            entry(&dir, "", Kind::Dir),
            entry(&dir, "a\nb.md", Kind::File),
            entry(&dir, "Makefile", Kind::Ext),
        ] {
            assert!(exclude_at(&dir, &[bad], false).is_err());
        }
        assert!(excluded_at(&dir).unwrap().local.is_empty());
        let _ = fs::remove_dir_all(&dir);
        let _ = fs::remove_dir_all(&other);
    }
}
