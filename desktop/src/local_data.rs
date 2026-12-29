//! 這台電腦上存下的資料有多少、清掉它們（「清除這台電腦上的資料…」、中斷 Azure DevOps 連線時）。
//!
//! 只管原生端存的三種：離線副本（看過的工作項目、Wiki 頁面與圖片）、暫存資料夾裡下載的附件與檢視用的複本、
//! 文件的歷史。網頁端記住的清單與對話由網頁端自己清。使用者的檔案、設定、連線與權杖都不在這裡。

use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

#[derive(Serialize, Default, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Sizes {
    /// 離線副本（含「保留離線」的）。
    pub offline: u64,
    /// 暫存資料夾裡下載的附件、從壓縮檔解出來的檔案、複製出來檢視的檔案。
    pub attachments: u64,
    /// 文件的歷史（存檔時留下的舊版本）。
    pub history: u64,
}

#[derive(Deserialize, Default, Debug)]
#[serde(rename_all = "camelCase", default)]
pub struct Clear {
    pub offline: bool,
    pub attachments: bool,
    pub history: bool,
}

/// 資料夾（含底下的資料夾）裡的檔案加起來多大；不存在時是 0。不跟著符號連結走。
pub fn tree_size(dir: &Path) -> u64 {
    let Ok(entries) = fs::read_dir(dir) else {
        return 0;
    };
    entries
        .flatten()
        .map(|e| match e.file_type() {
            Ok(t) if t.is_dir() => tree_size(&e.path()),
            Ok(t) if t.is_file() => e.metadata().map_or(0, |m| m.len()),
            _ => 0,
        })
        .sum()
}

/// 刪掉資料夾裡的所有東西（資料夾本身留著）；不存在就當作已經清好。
/// 有刪不掉的（還被別的程式開著）繼續刪其他的，最後回傳還剩多少位元組。
pub fn empty_dir(dir: &Path) -> u64 {
    for e in fs::read_dir(dir).into_iter().flatten().flatten() {
        let path = e.path();
        // 符號連結只刪連結本身，不刪它指到的地方。
        let is_dir = e.file_type().is_ok_and(|t| t.is_dir());
        let _ = if is_dir {
            fs::remove_dir_all(&path)
        } else {
            fs::remove_file(&path)
        };
    }
    tree_size(dir)
}

fn local_dir(app: &AppHandle, name: &str) -> Option<PathBuf> {
    app.path().app_local_data_dir().ok().map(|d| d.join(name))
}

fn temp_dirs() -> [PathBuf; 3] {
    let temp = std::env::temp_dir();
    [
        temp.join("omarker-attachments"),
        temp.join("omarker-zip"),
        temp.join("omarker-viewing"),
    ]
}

#[tauri::command]
pub async fn local_data_sizes(app: AppHandle) -> Sizes {
    crate::io::blocking(move || {
        Ok(Sizes {
            offline: local_dir(&app, "offline").map_or(0, |d| tree_size(&d)),
            attachments: temp_dirs().iter().map(|d| tree_size(d)).sum(),
            history: local_dir(&app, "history").map_or(0, |d| tree_size(&d)),
        })
    })
    .await
    .unwrap_or_default()
}

/// 清掉選的幾種；回傳清完之後各自還剩多少（刪不掉的，例如附件還被 Excel 開著）。
#[tauri::command]
pub async fn local_data_clear(app: AppHandle, what: Clear) -> Sizes {
    crate::io::blocking(move || {
        Ok(Sizes {
            offline: match local_dir(&app, "offline") {
                Some(d) if what.offline => empty_dir(&d),
                _ => 0,
            },
            attachments: if what.attachments {
                temp_dirs().iter().map(|d| empty_dir(d)).sum()
            } else {
                0
            },
            history: match local_dir(&app, "history") {
                Some(d) if what.history => empty_dir(&d),
                _ => 0,
            },
        })
    })
    .await
    .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("md-local-data-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn sizes_and_empties_a_folder_tree() {
        let dir = temp_dir("tree");
        let root = dir.join("offline");
        assert_eq!(tree_size(&root), 0, "不存在的資料夾");
        assert_eq!(empty_dir(&root), 0);
        fs::create_dir_all(root.join("cache")).unwrap();
        fs::create_dir_all(root.join("kept")).unwrap();
        fs::write(root.join("cache").join("a.txt"), "12345").unwrap();
        fs::write(root.join("kept").join("b.txt"), "123").unwrap();
        fs::write(root.join("c.txt"), "1").unwrap();
        assert_eq!(tree_size(&root), 9);
        assert_eq!(empty_dir(&root), 0);
        assert!(root.is_dir(), "資料夾本身留著");
        assert_eq!(fs::read_dir(&root).unwrap().count(), 0);
    }

    #[cfg(unix)]
    #[test]
    fn a_link_out_of_the_folder_is_removed_but_not_followed() {
        let dir = temp_dir("link");
        let outside = dir.join("mine");
        fs::create_dir_all(&outside).unwrap();
        fs::write(outside.join("keep.md"), "我的檔案").unwrap();
        let root = dir.join("offline");
        fs::create_dir_all(&root).unwrap();
        std::os::unix::fs::symlink(&outside, root.join("link")).unwrap();
        assert_eq!(tree_size(&root), 0, "不算連結指到的東西");
        empty_dir(&root);
        assert!(!root.join("link").exists());
        assert!(outside.join("keep.md").exists(), "連結指到的檔案還在");
    }
}
