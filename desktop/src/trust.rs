//! 最近開啟的資料夾與檔案，以及專案（開過的資料夾）的名稱、顏色、群組與釘選。
//!
//! 這份清單同時是「信任清單」：重新開啟 app 時還原分頁、從「最近開啟」開檔，
//! 都只允許清單裡的路徑（或位於清單中資料夾內的檔案），
//! 所以前端無法藉由傳入任意路徑讀取使用者沒有選過的檔案。
//! 放到左側圖示列的檔案（捷徑）另外記著，不會因為很久沒開、被擠出「最近開啟」而打不開。

use parking_lot::Mutex;
use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

/// 沒有釘選、也沒有群組的專案最多保留幾個（釘選或有群組的不限）。
const MAX_FOLDERS: usize = 30;
const MAX_FILES: usize = 30;
/// 左側圖示列最多幾個捷徑（和前端的 `SHORTCUT_LIMIT` 一樣）。
const MAX_SHORTCUTS: usize = 12;

/// 專案（開過的資料夾）的設定。`folders` 裡沒有對應項目的資料夾就是全部用預設值。
#[derive(Default, Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ProjectMeta {
    pub path: PathBuf,
    /// 自訂的顯示名稱；沒有就用資料夾名稱。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub group: Option<String>,
    #[serde(default)]
    pub pinned: bool,
    /// 上次開啟的時間（Unix 毫秒）；0 代表不知道（舊版留下的資料夾）。
    #[serde(default)]
    pub last_opened: u64,
}

impl ProjectMeta {
    fn new(path: &Path) -> Self {
        ProjectMeta {
            path: path.to_path_buf(),
            ..Default::default()
        }
    }

    /// 釘選或放進群組的專案不會因為太久沒開而從清單消失。
    pub fn kept(&self) -> bool {
        self.pinned || self.group.is_some()
    }
}

#[derive(Default, Serialize, Deserialize, Clone)]
pub struct Recent {
    pub folders: Vec<PathBuf>,
    pub files: Vec<PathBuf>,
    #[serde(default)]
    pub projects: Vec<ProjectMeta>,
    /// 放到左側圖示列的檔案（捷徑）：一直可以開啟，不受 `MAX_FILES` 限制。
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub shortcuts: Vec<PathBuf>,
}

impl Recent {
    /// 依最近開啟的順序列出所有專案。
    pub fn project_list(&self) -> Vec<ProjectMeta> {
        self.folders
            .iter()
            .map(|f| {
                self.projects
                    .iter()
                    .find(|m| &m.path == f)
                    .cloned()
                    .unwrap_or_else(|| ProjectMeta::new(f))
            })
            .collect()
    }

    fn open_folder(&mut self, path: &Path, now: u64) {
        self.folders.retain(|p| p != path);
        self.folders.insert(0, path.to_path_buf());
        self.meta_mut(path).last_opened = now;
        self.prune();
    }

    fn meta_mut(&mut self, path: &Path) -> &mut ProjectMeta {
        let i = match self.projects.iter().position(|m| m.path == path) {
            Some(i) => i,
            None => {
                self.projects.push(ProjectMeta::new(path));
                self.projects.len() - 1
            }
        };
        &mut self.projects[i]
    }

    /// 釘選或有群組的專案全部保留，其他的只留最近的 `MAX_FOLDERS` 個。
    fn prune(&mut self) {
        let kept: Vec<PathBuf> = self
            .projects
            .iter()
            .filter(|m| m.kept())
            .map(|m| m.path.clone())
            .collect();
        let mut others = 0;
        self.folders.retain(|p| {
            if kept.contains(p) {
                return true;
            }
            others += 1;
            others <= MAX_FOLDERS
        });
        let folders = &self.folders;
        self.projects.retain(|m| folders.contains(&m.path));
    }
}

fn now_millis() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

#[derive(Default)]
pub struct Trust(Mutex<Recent>);

fn recent_path(app: &AppHandle) -> Option<PathBuf> {
    app.path()
        .app_config_dir()
        .ok()
        .map(|d| d.join("recent.json"))
}

/// 把 `item` 移到清單最前面，並限制長度。
fn push_front(list: &mut Vec<PathBuf>, item: &Path, max: usize) {
    list.retain(|p| p != item);
    list.insert(0, item.to_path_buf());
    list.truncate(max);
}

impl Trust {
    pub fn load(app: &AppHandle) -> Self {
        let recent = recent_path(app)
            .and_then(|p| fs::read_to_string(p).ok())
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default();
        crate::jump_list::set_recent(&recent);
        Trust(Mutex::new(recent))
    }

    fn save(&self, app: &AppHandle) {
        let Some(path) = recent_path(app) else { return };
        let json = serde_json::to_string_pretty(&*self.0.lock()).unwrap_or_default();
        if let Some(dir) = path.parent() {
            let _ = fs::create_dir_all(dir);
        }
        let _ = crate::files::write_atomic(&path, json.as_bytes());
        // 工作列跳躍清單的「最近開啟」跟著更新。
        crate::jump_list::set_recent(&self.snapshot());
    }

    pub fn add_folder(&self, app: &AppHandle, path: &Path) {
        self.0.lock().open_folder(path, now_millis());
        self.save(app);
    }

    /// 修改專案的設定；專案必須在清單中。
    pub fn update_project(
        &self,
        app: &AppHandle,
        path: &Path,
        change: impl FnOnce(&mut ProjectMeta),
    ) -> Result<ProjectMeta, String> {
        let meta = {
            let mut r = self.0.lock();
            if !r.folders.iter().any(|p| p == path) {
                return Err(tr!("這個資料夾不在專案清單中"));
            }
            change(r.meta_mut(path));
            let meta = r.meta_mut(path).clone();
            r.prune();
            meta
        };
        self.save(app);
        Ok(meta)
    }

    /// 從專案清單移除（只移除資料夾本身，不動最近開啟的檔案）。
    pub fn forget_folder(&self, app: &AppHandle, path: &Path) {
        {
            let mut r = self.0.lock();
            r.folders.retain(|p| p != path);
            r.projects.retain(|m| m.path != path);
        }
        self.save(app);
    }

    /// 專案還沒有群組時放進 `group`（例如從 GitHub 下載的儲存庫）。
    pub fn set_default_group(&self, app: &AppHandle, path: &Path, group: &str) {
        let _ = self.update_project(app, path, |m| {
            m.group.get_or_insert_with(|| group.to_string());
        });
    }

    /// 專案的設定（不在清單中時回傳 None）。
    pub fn project(&self, path: &Path) -> Option<ProjectMeta> {
        let r = self.0.lock();
        r.folders.iter().any(|p| p == path).then(|| {
            r.projects
                .iter()
                .find(|m| m.path == path)
                .cloned()
                .unwrap_or_else(|| ProjectMeta::new(path))
        })
    }

    pub fn add_file(&self, app: &AppHandle, path: &Path) {
        push_front(&mut self.0.lock().files, path, MAX_FILES);
        self.save(app);
    }

    /// 左側圖示列上的檔案換成 `paths`。已經是捷徑的照留；新加的要 `may_add` 允許（目前就能開啟的檔案），
    /// 前端不能藉此信任任意路徑。`may_add` 可能讀取磁碟或再查這份清單，所以不在鎖裡呼叫。
    pub fn set_shortcuts(
        &self,
        app: &AppHandle,
        paths: Vec<PathBuf>,
        may_add: impl Fn(&Path) -> bool,
    ) {
        let current = self.0.lock().shortcuts.clone();
        let next = pick_shortcuts(&current, paths, may_add);
        if next == current {
            return;
        }
        self.0.lock().shortcuts = next;
        self.save(app);
    }

    /// 檔案或資料夾改名後，更新清單中的路徑。
    pub fn rename(&self, app: &AppHandle, from: &Path, to: &Path) {
        {
            let mut guard = self.0.lock();
            let r = &mut *guard;
            let projects = r.projects.iter_mut().map(|m| &mut m.path);
            for p in r
                .files
                .iter_mut()
                .chain(r.folders.iter_mut())
                .chain(r.shortcuts.iter_mut())
                .chain(projects)
            {
                if let Ok(rest) = p.strip_prefix(from) {
                    *p = to.join(rest);
                }
            }
            // 改到和另一個專案同一個位置時，只留第一個。
            let mut seen = Vec::new();
            r.folders.retain(|p| {
                let new = !seen.contains(p);
                seen.push(p.clone());
                new
            });
            let mut seen = Vec::new();
            r.projects.retain(|m| {
                let new = !seen.contains(&m.path);
                seen.push(m.path.clone());
                new
            });
        }
        self.save(app);
    }

    /// 從清單移除（刪除的檔案、找不到的資料夾）。左側圖示列的捷徑留著：使用者自己從圖示列移除
    /// （網路磁碟暫時沒接上時，接上後還開得了）。
    pub fn remove(&self, app: &AppHandle, path: &Path) {
        {
            let mut r = self.0.lock();
            r.files.retain(|p| !p.starts_with(path));
            r.folders.retain(|p| p != path);
            r.projects.retain(|m| m.path != path);
        }
        self.save(app);
    }

    pub fn snapshot(&self) -> Recent {
        self.0.lock().clone()
    }

    pub fn allows_folder(&self, path: &Path) -> bool {
        self.0.lock().folders.iter().any(|p| p == path)
    }

    /// 檔案在最近開啟的清單中（使用者自己在對話框選過、或從目前的資料夾開過的檔案）。
    ///
    /// 最近開啟的其他資料夾裡的檔案不算：那些資料夾不是目前的工作區，網頁端萬一被注入程式碼，
    /// 也不能讀寫其他專案的檔案。目前工作區裡的檔案由呼叫端另外用 `Workspace::contains` 判斷。
    pub fn allows(&self, path: &Path) -> bool {
        allowed(&self.snapshot(), path)
    }
}

fn allowed(r: &Recent, path: &Path) -> bool {
    !path
        .components()
        .any(|c| matches!(c, std::path::Component::ParentDir))
        && (r.files.iter().any(|p| p == path) || r.shortcuts.iter().any(|p| p == path))
}

/// 新的捷徑清單：依 `paths` 的順序、去重，最多 `MAX_SHORTCUTS` 個；
/// 原本就是捷徑的照留，新加的要是 `may_add` 允許的絕對路徑（不能有 `..`）。
fn pick_shortcuts(
    current: &[PathBuf],
    paths: Vec<PathBuf>,
    may_add: impl Fn(&Path) -> bool,
) -> Vec<PathBuf> {
    let mut out: Vec<PathBuf> = Vec::new();
    for p in paths {
        if out.len() >= MAX_SHORTCUTS {
            break;
        }
        if out.contains(&p) {
            continue;
        }
        let valid = p.is_absolute()
            && !p
                .components()
                .any(|c| matches!(c, std::path::Component::ParentDir));
        if valid && (current.contains(&p) || may_add(&p)) {
            out.push(p);
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recent_list_moves_to_front_and_caps() {
        let mut list = vec![];
        for i in 0..5 {
            push_front(&mut list, Path::new(&format!("/a/{i}")), 3);
        }
        push_front(&mut list, Path::new("/a/3"), 3);
        assert_eq!(list, [PathBuf::from("/a/3"), "/a/4".into(), "/a/2".into()]);
    }

    #[test]
    fn keeps_pinned_and_grouped_projects_beyond_the_cap() {
        let mut r = Recent::default();
        r.open_folder(Path::new("/釘選"), 1);
        r.meta_mut(Path::new("/釘選")).pinned = true;
        r.open_folder(Path::new("/群組"), 2);
        r.meta_mut(Path::new("/群組")).group = Some("公司".into());
        for i in 0..MAX_FOLDERS + 5 {
            r.open_folder(Path::new(&format!("/p/{i}")), 10 + i as u64);
        }
        assert_eq!(r.folders.len(), MAX_FOLDERS + 2);
        assert!(r.folders.contains(&PathBuf::from("/釘選")));
        assert!(r.folders.contains(&PathBuf::from("/群組")));
        assert!(!r.folders.contains(&PathBuf::from("/p/0")));
        // 設定只留給還在清單中的資料夾。
        assert_eq!(r.projects.len(), r.folders.len());
        let list = r.project_list();
        assert_eq!(
            list[0].path,
            PathBuf::from(format!("/p/{}", MAX_FOLDERS + 4))
        );
        assert_eq!(list[0].last_opened, 10 + MAX_FOLDERS as u64 + 4);
        let pinned = list.iter().find(|m| m.path == Path::new("/釘選")).unwrap();
        assert!(pinned.pinned);
        assert_eq!(pinned.last_opened, 1);
    }

    #[test]
    fn old_recent_files_become_projects() {
        let r: Recent = serde_json::from_str(r#"{"folders":["/a","/b"],"files":[]}"#).unwrap();
        let list = r.project_list();
        assert_eq!(list.len(), 2);
        assert_eq!(list[1], ProjectMeta::new(Path::new("/b")));
    }

    #[test]
    fn allows_only_recent_files() {
        let r = Recent {
            folders: vec!["/筆記".into()],
            files: vec!["/其他/單一.md".into()],
            ..Default::default()
        };
        assert!(allowed(&r, Path::new("/其他/單一.md")));
        assert!(!allowed(&r, Path::new("/其他/別的.md")));
        // 最近開啟的資料夾不是目前的工作區：裡面的檔案不算。
        assert!(!allowed(&r, Path::new("/筆記/子/a.md")));
        assert!(!allowed(&r, Path::new("/筆記/.git/config")));
        assert!(!allowed(&r, Path::new("/其他/../其他/單一.md")));
    }

    #[test]
    fn shortcut_files_stay_allowed() {
        let r = Recent {
            shortcuts: vec!["/Notepad++/MENO.txt".into()],
            ..Default::default()
        };
        assert!(allowed(&r, Path::new("/Notepad++/MENO.txt")));
        assert!(!allowed(&r, Path::new("/Notepad++/別的.txt")));
    }

    /// 這台電腦上的絕對路徑（Windows 要有磁碟機代號）。
    fn abs(p: &str) -> PathBuf {
        PathBuf::from(if cfg!(windows) {
            format!("C:{p}")
        } else {
            p.to_string()
        })
    }

    #[test]
    fn new_shortcuts_need_permission() {
        let current = vec![abs("/a/舊的.md")];
        let ok = abs("/開得了");
        let can = |p: &Path| p.starts_with(&ok);
        let next = pick_shortcuts(
            &current,
            vec![
                abs("/開得了/週報.md"),
                abs("/a/舊的.md"),
                abs("/不行/秘密.txt"),
                abs("/開得了/週報.md"),
                "相對/路徑.md".into(),
                abs("/開得了/../不行/秘密.txt"),
            ],
            can,
        );
        assert_eq!(next, [abs("/開得了/週報.md"), abs("/a/舊的.md")]);
        // 從圖示列拿掉的就不再信任。
        assert!(pick_shortcuts(&current, vec![], can).is_empty());
        // 最多 MAX_SHORTCUTS 個。
        let many = (0..20).map(|i| abs(&format!("/開得了/{i}.md"))).collect();
        assert_eq!(pick_shortcuts(&[], many, can).len(), MAX_SHORTCUTS);
    }

    #[test]
    fn old_recent_file_without_shortcuts() {
        let r: Recent = serde_json::from_str(r#"{"folders":[],"files":["/a.md"]}"#).unwrap();
        assert!(r.shortcuts.is_empty());
        // 沒有捷徑時不寫進檔案（和舊版的格式一樣）。
        assert!(!serde_json::to_string(&r).unwrap().contains("shortcuts"));
    }
}
