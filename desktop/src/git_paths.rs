//! 開啟儲存庫之前，先看 `.git` 裡會帶 libgit2 去讀別的位置的檔案：有任何一個指到網路位置（`\\主機\…`）就不開。
//!
//! 別人給的資料夾可能帶著設計過的 `.git`。Windows 上光是讀 `\\主機\共用\…` 就會連過去，送出登入帳號的雜湊值，
//! 所以要在 `Repository::open` 之前，只讀本機的檔案、只看字串來判斷。

use std::fs;
use std::path::{Path, PathBuf};

use crate::git::looks_remote;

/// 設定檔一個引入一個，最多幾層。
const MAX_INCLUDES: u32 = 10;

/// `git_dir`（`.git` 資料夾，或 `gitdir:` 指到的地方）裡沒有指到網路位置的路徑。讀不到的檔案當成沒有。
pub(crate) fn all_local(git_dir: &Path) -> bool {
    let mut common = git_dir.to_path_buf();
    if let Some(text) = read(&git_dir.join("commondir")) {
        let to = text.trim();
        if looks_remote(to) {
            return false;
        }
        common = git_dir.join(to);
    }
    let alternates = read(&common.join("objects/info/alternates")).unwrap_or_default();
    if alternates
        .lines()
        .any(|l| looks_remote(l.trim().trim_matches('"')))
    {
        return false;
    }
    [common.join("config"), git_dir.join("config.worktree")]
        .iter()
        .all(|f| config_is_local(f, 0))
}

fn read(path: &Path) -> Option<String> {
    fs::read(path)
        .ok()
        .map(|b| String::from_utf8_lossy(&b).into_owned())
}

/// 設定檔（和它引入的設定檔）裡會被拿去讀的路徑都在本機。
fn config_is_local(file: &Path, depth: u32) -> bool {
    let Some(text) = read(file) else {
        return true;
    };
    for (key, value) in entries(&text) {
        let include = key == "path";
        if !include && !matches!(key.as_str(), "excludesfile" | "attributesfile" | "worktree") {
            continue;
        }
        if looks_remote(&value) {
            return false;
        }
        // `submodule.<名稱>.path` 也叫 path：指到的是資料夾，讀不到內容，不影響。
        // `~/` 是使用者自己的資料夾，不是這份儲存庫帶來的。
        if include && !value.starts_with('~') {
            let next: PathBuf = file.parent().unwrap_or(Path::new("")).join(&value);
            if depth >= MAX_INCLUDES || !config_is_local(&next, depth + 1) {
                return false;
            }
        }
    }
    true
}

/// Git 設定檔的每一項：小寫的名稱（不含區段）與值（引號、跳脫、註解照 Git 的規則處理）。
fn entries(text: &str) -> Vec<(String, String)> {
    let mut out = Vec::new();
    let mut chars = text.trim_start_matches('\u{feff}').chars().peekable();
    while let Some(&c) = chars.peek() {
        match c {
            '[' => {
                // 區段：引號裡的 `]` 不算結尾（例如 includeIf 的條件）。
                let mut quoted = false;
                while let Some(c) = chars.next() {
                    match c {
                        '\\' if quoted => {
                            chars.next();
                        }
                        '"' => quoted = !quoted,
                        ']' if !quoted => break,
                        '\n' => break,
                        _ => {}
                    }
                }
            }
            '#' | ';' => while chars.next().is_some_and(|c| c != '\n') {},
            c if c.is_whitespace() => {
                chars.next();
            }
            _ => {
                let mut key = String::new();
                while let Some(c) = chars.next_if(|c| !matches!(c, '=' | '\n' | '#' | ';')) {
                    key.push(c);
                }
                if chars.next_if_eq(&'=').is_some() {
                    out.push((key.trim().to_ascii_lowercase(), value(&mut chars)));
                }
            }
        }
    }
    out
}

fn value(chars: &mut std::iter::Peekable<std::str::Chars>) -> String {
    let mut out = String::new();
    let mut quoted = false;
    while let Some(c) = chars.next() {
        match c {
            '\n' => break,
            '"' => quoted = !quoted,
            '#' | ';' if !quoted => while chars.next_if(|c| *c != '\n').is_some() {},
            '\\' => {
                chars.next_if_eq(&'\r');
                match chars.next() {
                    // 行尾的反斜線：接到下一行。
                    Some('\n') | None => {}
                    Some('n') => out.push('\n'),
                    Some('t') => out.push('\t'),
                    Some('b') => {
                        out.pop();
                    }
                    Some(c) => out.push(c),
                }
            }
            c => out.push(c),
        }
    }
    out.trim().to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_config_values_like_git() {
        let get = |text: &str| entries(text);
        let pair = |k: &str, v: &str| (k.to_string(), v.to_string());
        assert_eq!(
            get("\u{feff}[core] excludesFile = \"/\"/host/a # x\n\tbare = false\r\n"),
            [pair("excludesfile", "//host/a"), pair("bare", "false")]
        );
        assert_eq!(
            get("[includeIf \"gitdir:a=b]\"] path = \"\\\\\\\\host\\\\s\" ; x\n"),
            [pair("path", r"\\host\s")]
        );
        assert_eq!(get("[a]\npath = /\\\n/host\n"), [pair("path", "//host")]);
        assert_eq!(get("[a]\nflag\n# path = //x\n; y = 1\n"), []);
    }

    #[test]
    fn follows_includes_and_stops_at_loops() {
        let dir = std::env::temp_dir().join(format!("omarker-git-paths-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let write = |name: &str, text: &str| fs::write(dir.join(name), text).unwrap();
        write(
            "config",
            "[core]\n\tbare = false\n[include]\n\tpath = more\n",
        );
        assert!(all_local(&dir), "引入的檔案不存在也沒關係");
        write("more", "[core]\n\tattributesFile = attrs\n");
        assert!(all_local(&dir));
        write("more", "[core]\n\tattributesFile = //host/share/attrs\n");
        assert!(!all_local(&dir));
        write("more", "[include]\n\tpath = config\n");
        assert!(!all_local(&dir), "互相引入不會沒完沒了");
        fs::remove_dir_all(&dir).unwrap();
    }
}
