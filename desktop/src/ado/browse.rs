//! 工作項目附件裡寫的資料夾路徑（例如測試報告放在哪個共用資料夾）：直接列出那個資料夾的檔案。
//!
//! 前端不能自己指定要列哪個資料夾：路徑一定是原生端從連線中伺服器的附件內容裡讀出來的
//! （[`ado_attachment_folder`]），之後只能在那個資料夾底下往裡面走（[`ado_browse_folder`]）。
//! 這樣網頁端萬一被注入程式碼，也不能拿這兩個指令去列、去讀電腦上的其他位置。
//! 列出過的資料夾底下的檔案可以用路徑開啟（見 `files::may_reopen`）。
//!
//! 附件是任何能附加檔案的人寫的，所以路徑本身不能全信：
//! - 伺服器看起來不在公司的網路裡（網際網路上的位址或網域）時不自動連線（見 [`inside_network`]）：
//!   一連線，Windows 就會拿登入的帳號去驗證。只顯示路徑，使用者可以自己在檔案總管開啟。
//! - 整個磁碟機（`C:\`）不收：列出來之後，那底下的檔案都能用路徑開啟。

use super::*;
use parking_lot::Mutex;
use std::path::{Component, Path, PathBuf};
use std::time::UNIX_EPOCH;

/// 這次執行期間，從附件裡讀出來、列過的資料夾。
#[derive(Default)]
pub struct Browsed(Mutex<Vec<PathBuf>>);

/// 最多記幾個資料夾（超過時丟掉最舊的）。
const MAX_ROOTS: usize = 50;
/// 一個資料夾最多列幾個項目。
const MAX_ENTRIES: usize = 1000;
/// 附件內容超過這麼多就不找路徑（寫路徑的附件都很小）。
const MAX_TEXT: usize = 64 * 1024;
/// 路徑最長幾個字。
const MAX_PATH_CHARS: usize = 1024;
/// 列資料夾最多等多久（網路磁碟斷線時不要一直等）。
const LIST_TIMEOUT: Duration = Duration::from_secs(20);

impl Browsed {
    fn add(&self, root: PathBuf) {
        let mut roots = self.0.lock();
        roots.retain(|r| r != &root);
        if roots.len() >= MAX_ROOTS {
            roots.remove(0);
        }
        roots.push(root);
    }

    /// `path` 在哪個記下的資料夾底下（或就是它）：回傳最裡面的那一個；有 `..` 或不在任何一個底下時是 None。
    fn root_of(&self, path: &Path) -> Option<PathBuf> {
        if path.components().any(|c| matches!(c, Component::ParentDir)) {
            return None;
        }
        self.0
            .lock()
            .iter()
            .filter(|r| path.starts_with(r))
            .max_by_key(|r| r.components().count())
            .cloned()
    }

    /// `path` 在記下的資料夾底下（或就是它），而且沒有 `..`。
    pub fn contains(&self, path: &Path) -> bool {
        self.root_of(path).is_some()
    }
}

/// 列過的資料夾底下的檔案可以用路徑開啟（給 `files::may_reopen`）。
pub fn browsed(app: &AppHandle, path: &Path) -> bool {
    app.state::<Browsed>().contains(path)
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FolderEntry {
    name: String,
    path: String,
    is_dir: bool,
    /// 檔案大小（位元組）；資料夾沒有。
    size: Option<u64>,
    /// 修改時間（從 1970 年起的毫秒）；讀不到時沒有。
    modified: Option<u64>,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct FolderListing {
    /// 列出的資料夾。
    path: String,
    /// 可以回到的上一層（還在附件寫的那個資料夾裡）；已經在最上面時沒有。
    parent: Option<String>,
    entries: Vec<FolderEntry>,
    /// 項目太多，只列了前面的。
    more: bool,
    /// 伺服器看起來不在公司的網路裡，所以沒有連線（`entries` 是空的）。
    outside: bool,
}

/// `\\伺服器\共用\…` 的伺服器名稱（小寫）；不是這種路徑時是 None。
fn unc_host(path: &str) -> Option<String> {
    let host = path.strip_prefix(r"\\")?.split('\\').next()?;
    (!host.is_empty()).then(|| host.to_ascii_lowercase())
}

/// 主機名稱去掉第一段之後的網域（`nas.corp.contoso.com` → `corp.contoso.com`）；
/// 剩下的不到兩段（`ado.test` → `test`）或主機是 IP 位址時沒有：太寬，不能拿來比。
fn domain_of(host: &str) -> Option<String> {
    if host.parse::<std::net::IpAddr>().is_ok() {
        return None;
    }
    let (_, rest) = host.split_once('.')?;
    rest.contains('.').then(|| rest.to_ascii_lowercase())
}

/// 路徑的伺服器看起來在公司的網路裡：沒有點的電腦名稱、區域網路的位址，
/// 或和 Azure DevOps 伺服器（`ado_host`）、這台電腦登入的網域（`own_domain`）同一個網域。
/// 不是 `\\伺服器\…` 的路徑（本機或已經連好的磁碟機）一律算。
fn inside_network(path: &str, ado_host: &str, own_domain: Option<&str>) -> bool {
    let Some(host) = unc_host(path) else {
        return true;
    };
    if crate::dav::is_private_host(&host) {
        return true;
    }
    let ado_host = ado_host.to_ascii_lowercase();
    let domains = [
        domain_of(&ado_host),
        own_domain.map(str::to_ascii_lowercase),
    ];
    host == ado_host
        || domains
            .iter()
            .flatten()
            .filter(|d| d.contains('.'))
            .any(|d| host.ends_with(&format!(".{d}")))
}

/// 這台電腦登入的網域（Windows 的 `USERDNSDOMAIN`，例如 `corp.contoso.com`）；沒有加入網域時沒有。
fn own_domain() -> Option<String> {
    std::env::var("USERDNSDOMAIN")
        .ok()
        .filter(|d| !d.is_empty())
}

/// 一行文字是不是資料夾或檔案的完整路徑：`\\伺服器\共用\…`、`C:\…`（Windows 以外也收 `/…`）。
/// 去掉前後的空白與引號；有 `..`、控制字元、太長的不收。
pub(super) fn path_in_line(line: &str) -> Option<String> {
    let s = line
        .trim()
        .trim_matches(|c| matches!(c, '"' | '\'' | '<' | '>' | '「' | '」'))
        .trim();
    if s.is_empty() || s.chars().count() > MAX_PATH_CHARS || s.chars().any(char::is_control) {
        return None;
    }
    let bytes = s.as_bytes();
    let unc = s.strip_prefix(r"\\").is_some_and(|rest| {
        let mut parts = rest.split('\\').filter(|p| !p.is_empty());
        // 至少要有伺服器與共用名稱；伺服器名稱不能有奇怪的字元。
        parts.next().is_some_and(|host| {
            host.chars()
                .all(|c| c.is_alphanumeric() || matches!(c, '-' | '.' | '_'))
        }) && parts.next().is_some()
    });
    let drive = bytes.len() >= 3
        && bytes[0].is_ascii_alphabetic()
        && bytes[1] == b':'
        && matches!(bytes[2], b'\\' | b'/');
    let unix = cfg!(not(windows)) && s.starts_with('/') && s.len() > 1;
    if !(unc || drive || unix) || s.split(['\\', '/']).any(|part| part == "..") {
        return None;
    }
    // 整個磁碟機不收（`C:\`、`D:/`）：範圍太大。
    if drive && bytes[3..].iter().all(|b| matches!(b, b'\\' | b'/')) {
        return None;
    }
    Some(s.to_string())
}

/// 附件內容裡的第一個路徑（一行一個；內容太大時不找）。
pub(super) fn path_in_text(text: &str) -> Option<String> {
    if text.len() > MAX_TEXT {
        return None;
    }
    text.lines().find_map(path_in_line)
}

/// 不列出來的項目：隱藏檔、Office 開啟時的暫存檔、Windows 的縮圖與資料夾設定。
fn skipped(name: &str) -> bool {
    name.starts_with('.')
        || name.starts_with("~$")
        || name.eq_ignore_ascii_case("thumbs.db")
        || name.eq_ignore_ascii_case("desktop.ini")
}

/// 列出資料夾的直接子項目：資料夾在前，名稱照自然順序。
fn list(dir: &Path, root: &Path) -> Result<FolderListing, String> {
    let read = std::fs::read_dir(dir).map_err(|e| {
        let what = tr!("無法讀取資料夾「{path}」", path = dir.to_string_lossy());
        match denied_reason(&e) {
            Some(reason) => tr!("{what}：{reason}", what = what, reason = reason),
            None => crate::io::describe(&e, &what),
        }
    })?;
    let mut entries: Vec<FolderEntry> = Vec::new();
    let mut more = false;
    for e in read.filter_map(Result::ok) {
        let name = e.file_name().to_string_lossy().into_owned();
        if skipped(&name) {
            continue;
        }
        if entries.len() >= MAX_ENTRIES {
            more = true;
            break;
        }
        let meta = e.metadata().ok();
        let is_dir = meta.as_ref().is_some_and(|m| m.is_dir());
        entries.push(FolderEntry {
            name,
            path: e.path().to_string_lossy().into_owned(),
            is_dir,
            size: meta.as_ref().filter(|_| !is_dir).map(|m| m.len()),
            modified: meta
                .and_then(|m| m.modified().ok())
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map(|d| d.as_millis() as u64),
        });
    }
    entries.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| crate::workspace::natural_cmp(&a.name, &b.name))
    });
    let parent = dir
        .parent()
        .filter(|p| dir != root && p.starts_with(root))
        .map(|p| p.to_string_lossy().into_owned());
    Ok(FolderListing {
        path: dir.to_string_lossy().into_owned(),
        parent,
        entries,
        more,
        outside: false,
    })
}

/// 讀不到資料夾的常見原因，換成知道下一步怎麼做的說明：沒有權限（共用資料夾要先申請）、找不到伺服器或共用名稱。
fn denied_reason(e: &std::io::Error) -> Option<String> {
    // Windows：5 存取被拒，86、1326 帳號或密碼不對，1219 已經用別的帳號連到這台伺服器；
    // 53 找不到網路路徑，67 找不到共用名稱，1231 連不到那個網路位置。
    let code = e.raw_os_error().filter(|_| cfg!(windows));
    if e.kind() == std::io::ErrorKind::PermissionDenied || matches!(code, Some(86 | 1219 | 1326)) {
        return Some(tr!(
            "你的帳號沒有這個資料夾的存取權限，請向資料夾的管理者申請"
        ));
    }
    matches!(code, Some(53 | 67 | 1231))
        .then(|| tr!("找不到這台伺服器或共用資料夾（路徑可能寫錯了，或還沒連上公司的網路、VPN）"))
}

/// 附件的內容裡寫的資料夾（或檔案）路徑；不是路徑時回傳 `None`。只讀附件、不碰那個資料夾
/// （網路磁碟連不上時不會卡在這裡），並記下這個路徑：之後才能用 [`ado_browse_folder`] 列出來。
#[tauri::command]
pub async fn ado_attachment_folder(app: AppHandle, url: String) -> Result<Option<String>, String> {
    let (a, pat) = require(&app)?;
    let lower = url.to_ascii_lowercase();
    if !(lower.starts_with("https://") || lower.starts_with("http://"))
        || !same_server(&url, &a.url)
        || !lower.contains("/_apis/wit/attachments/")
    {
        return Err(tr!("只能讀取 Azure DevOps 伺服器上的附件"));
    }
    crate::io::blocking_for(TIMEOUT, move || {
        let text = fetch_text(&url, &pat)?;
        let Some(found) = path_in_text(&text) else {
            return Ok(None);
        };
        app.state::<Browsed>().add(PathBuf::from(&found));
        Ok(Some(found))
    })
    .await
}

/// 列出附件裡寫的資料夾，或它底下的子資料夾（不能列別的位置）。
/// 附件寫的是檔案時，列它所在的資料夾（改記那個資料夾）。
#[tauri::command]
pub async fn ado_browse_folder(app: AppHandle, path: String) -> Result<FolderListing, String> {
    let ado_host = require(&app).map(|(a, _)| crate::dav::host_of(&a.url))?;
    crate::io::blocking_for(LIST_TIMEOUT, move || {
        let dir = PathBuf::from(&path);
        let browsed = app.state::<Browsed>();
        let root = browsed
            .root_of(&dir)
            .ok_or_else(|| tr!("只能列出工作項目附件裡寫的資料夾"))?;
        // 伺服器看起來不在公司的網路裡：不連線（連線時 Windows 會拿登入的帳號去驗證）。
        if !inside_network(&path, &ado_host, own_domain().as_deref()) {
            return Ok(FolderListing {
                path,
                parent: None,
                entries: Vec::new(),
                more: false,
                outside: true,
            });
        }
        match list(&dir, &root) {
            Ok(listing) => Ok(listing),
            Err(e) => {
                // 附件寫的是檔案：列它所在的資料夾。
                let parent = dir.parent().filter(|_| dir == root && dir.is_file());
                let Some(parent) = parent.map(Path::to_path_buf) else {
                    return Err(e);
                };
                let listing = list(&parent, &parent)?;
                browsed.add(parent);
                Ok(listing)
            }
        }
    })
    .await
}

/// 在檔案總管開啟附件裡寫的資料夾（或它底下的資料夾）；連不上時由檔案總管自己顯示原因。
#[tauri::command]
pub fn ado_browse_reveal(app: AppHandle, path: String) -> Result<(), String> {
    let dir = PathBuf::from(&path);
    if !app.state::<Browsed>().contains(&dir) || crate::workspace::has_quote(&dir) {
        return Err(tr!("只能開啟工作項目附件裡寫的資料夾"));
    }
    use tauri_plugin_opener::OpenerExt;
    app.opener()
        .open_path(dir.to_string_lossy(), None::<&str>)
        .map_err(|e| tr!("無法開啟：{e}", e = e))
}

/// 使用者從清單開了這個檔案：記到「最近開啟」，重開程式後分頁還開得回來。只收列過的資料夾底下的檔案。
#[tauri::command]
pub async fn ado_browse_opened(app: AppHandle, path: String) -> Result<(), String> {
    let ado_host = require(&app).map(|(a, _)| crate::dav::host_of(&a.url))?;
    crate::io::blocking_for(LIST_TIMEOUT, move || {
        let file = PathBuf::from(&path);
        // 先看伺服器在不在公司的網路裡，再碰檔案（`is_file` 就會連線）。
        if !app.state::<Browsed>().contains(&file)
            || !inside_network(&path, &ado_host, own_domain().as_deref())
            || !file.is_file()
        {
            return Err(tr!("只能開啟工作項目附件裡寫的資料夾底下的檔案"));
        }
        app.state::<crate::trust::Trust>().add_file(&app, &file);
        // PDF、圖片是用 `mdimg:` 協定顯示的：讓它提供這個資料夾裡的檔案（不加的話分頁是空白的）。
        if let Some(dir) = file.parent() {
            app.state::<crate::image_protocol::ImageRoots>().allow(dir);
        }
        Ok(())
    })
    .await
}

#[cfg(test)]
mod browse_tests {
    use super::*;

    #[test]
    fn finds_folder_paths_in_text() {
        assert_eq!(
            path_in_line(r"  \\tfs-nas\產品文件\41.測試報告\6、額度調整  ").as_deref(),
            Some(r"\\tfs-nas\產品文件\41.測試報告\6、額度調整")
        );
        assert_eq!(
            path_in_line(r#""C:\Users\me\報告""#).as_deref(),
            Some(r"C:\Users\me\報告")
        );
        assert_eq!(
            path_in_line("D:/資料/規格").as_deref(),
            Some("D:/資料/規格")
        );
        // 不是路徑、只有伺服器沒有共用名稱、有 `..`、伺服器名稱怪怪的：都不收。
        for bad in [
            "",
            "請看附件",
            r"\\tfs-nas",
            r"\\tfs-nas\",
            r"\\tfs-nas\產品\..\..\機密",
            r"C:\Users\me\..\other",
            r"\\evil host\share\x",
            r"C:\",
            "D:/",
            r"c:\\",
            "https://ado.test/c/產品",
            "相對\\路徑",
        ] {
            assert_eq!(path_in_line(bad), None, "{bad}");
        }
        // 內容裡的第一個路徑；太大的內容不找。
        assert_eq!(
            path_in_text("測試報告放在：\n\\\\tfs-nas\\產品文件\\報告\nC:\\別的").as_deref(),
            Some(r"\\tfs-nas\產品文件\報告")
        );
        assert_eq!(path_in_text("沒有路徑\n第二行"), None);
        let big = format!("{}\n\\\\tfs-nas\\產品\\報告", "x".repeat(MAX_TEXT));
        assert_eq!(path_in_text(&big), None);
    }

    #[test]
    fn only_servers_inside_the_company_network_are_contacted() {
        let inside = |path: &str| inside_network(path, "tfs.corp.contoso.com", None);
        // 電腦名稱、區域網路的位址、和 Azure DevOps 伺服器同一個網域的、本機與磁碟機：都算。
        for ok in [
            r"\\tfs-nas\產品文件\報告",
            r"\\10.0.0.8\share",
            r"\\192.168.1.20\share\x",
            r"\\nas.local\share",
            r"\\NAS01.corp.contoso.com\產品\報告",
            r"\\tfs.corp.contoso.com\share",
            r"C:\Users\me\報告",
            "Z:/資料",
        ] {
            assert!(inside(ok), "{ok}");
        }
        // 網際網路上的位址、別的網域、長得像同一個網域的：不算。
        for bad in [
            r"\\203.0.113.5\share\x",
            r"\\files.example.com\share",
            r"\\corp.contoso.com.example.com\share",
            r"\\evilcorp.contoso.com.tw\share",
            r"\\contoso.com\share",
            r"\\134744072\share",
        ] {
            assert!(!inside(bad), "{bad}");
        }
        // 這台電腦登入的網域也算；Azure DevOps 的主機只有兩段（`ado.test`）時不拿 `test` 來比。
        assert!(inside_network(
            r"\\nas.hq.contoso.com\share",
            "ado.test",
            Some("HQ.CONTOSO.COM")
        ));
        assert!(!inside_network(
            r"\\nas.hq.contoso.com\share",
            "ado.test",
            None
        ));
        assert!(!inside_network(
            r"\\files.test\share",
            "ado.test",
            Some("test")
        ));
        assert!(inside_network(r"\\ado.test\share", "ado.test", None));
        assert!(!inside_network(
            r"\\8.8.8.8\share",
            "8.8.8.8.example.com",
            None
        ));
    }

    #[test]
    fn lists_folders_first_and_skips_temp_files() {
        let dir = std::env::temp_dir().join(format!("md-browse-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let root = dir.as_path();
        std::fs::create_dir_all(root.join("截圖")).unwrap();
        for name in [
            "報告10.docx",
            "報告2.docx",
            "~$報告2.docx",
            "Thumbs.db",
            ".hidden",
        ] {
            std::fs::write(root.join(name), b"x").unwrap();
        }
        let l = list(root, root).unwrap();
        let names: Vec<&str> = l.entries.iter().map(|e| e.name.as_str()).collect();
        assert_eq!(names, ["截圖", "報告2.docx", "報告10.docx"]);
        assert!(l.entries[0].is_dir && l.entries[0].size.is_none());
        assert_eq!(l.entries[1].size, Some(1));
        assert!(l.entries[1].modified.is_some());
        assert_eq!(l.parent, None, "最上面那一層沒有上一層");
        assert!(!l.more);
        // 子資料夾可以回到上一層，但不會超出最上面那一層。
        let sub = list(&root.join("截圖"), root).unwrap();
        assert_eq!(sub.parent.as_deref(), Some(root.to_string_lossy().as_ref()));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn only_paths_under_listed_folders_are_allowed() {
        let b = Browsed::default();
        b.add(PathBuf::from("/srv/報告"));
        assert!(b.contains(Path::new("/srv/報告")));
        assert!(b.contains(Path::new("/srv/報告/截圖/1.png")));
        assert!(!b.contains(Path::new("/srv/報告2/x.docx")));
        assert!(!b.contains(Path::new("/srv")));
        assert!(!b.contains(Path::new("/srv/報告/../機密/x.docx")));
        // 好幾層都記著時取最裡面的那一個（上一層不會超出它）。
        b.add(PathBuf::from("/srv/報告/截圖"));
        assert_eq!(
            b.root_of(Path::new("/srv/報告/截圖/1.png")),
            Some(PathBuf::from("/srv/報告/截圖"))
        );
        assert_eq!(b.root_of(Path::new("/srv/別的")), None);
        // 超過上限時丟掉最舊的。
        for i in 0..MAX_ROOTS {
            b.add(PathBuf::from(format!("/srv/{i}")));
        }
        assert!(!b.contains(Path::new("/srv/報告/x.docx")));
        assert!(b.contains(Path::new("/srv/0/x.docx")));
    }
}
