//! 在分頁裡看 ZIP 壓縮檔：列出裡面有哪些檔案，點哪一個才解哪一個。
//!
//! 壓縮檔怎麼讀、怎麼防路徑跳脫與壓縮炸彈在 `zip_read`；這裡管「開了哪些壓縮檔」與原生指令：
//!
//! - 開啟（[`zip_open_file`]：專案裡或附件資料夾裡的檔案；`ado::ado_zip_attachment`、`ado::ado_zip_repo_file`：
//!   伺服器上的附件；[`zip_open_data`]：郵件裡的附件；[`zip_open_nested`]：壓縮檔裡的壓縮檔，最多
//!   [`MAX_DEPTH`] 層）之後回傳一個編號，之後的指令用編號＋第幾個項目來指定，前端不能指定磁碟上的路徑。
//! - 下載來的壓縮檔放在暫存資料夾 `omarker-zip\<亂數>\`，程式啟動時整個清掉（[`remove_leftovers`]），
//!   執行期間最多開 [`MAX_OPEN`] 個、總共 [`MAX_TEMP_BYTES`]，超過時刪掉最久沒用的。
//! - 圖片與文字直接從壓縮檔讀進記憶體（[`zip_image`]、[`zip_text`]），不寫到磁碟；PDF 與 Office 文件
//!   要給分頁裡的檢視器讀，解到同一個暫存資料夾（[`zip_view_file`]）。
//! - **解出來的檔案不會交給系統預設的程式開啟**：`open_with_default` 不收這個暫存資料夾裡的檔案
//!   （[`is_extracted`]）。使用者要用別的程式開，只能自己「另存到電腦…」（[`zip_save_entry`]）或
//!   「全部解壓縮到資料夾…」（[`zip_extract_all`]）；存出去的檔案都標上「從網際網路下載」。

use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

use parking_lot::Mutex;
use serde::Serialize;
use tauri::{AppHandle, Manager, Window};

use crate::zip_read::{self, Archive, Entry, Limits, ZipError};

/// 壓縮檔裡的壓縮檔最多看到第幾層（最外面那個是第 1 層）。
pub const MAX_DEPTH: usize = 3;
/// 同時最多記著幾個開過的壓縮檔。
const MAX_OPEN: usize = 12;
/// 暫存資料夾總共最多佔多少（下載來的壓縮檔＋解出來給檢視器的檔案）。
const MAX_TEMP_BYTES: u64 = 1024 * 1024 * 1024;
/// 解出來給檢視器的檔案最多留幾個。
const MAX_VIEW_FILES: usize = 20;
/// 一個資料夾最多列幾個項目。
const MAX_LISTED: usize = 1000;
/// 文字檔最多讀多大（更大的請另存）。
pub const MAX_TEXT_BYTES: u64 = 2 * 1024 * 1024;
/// 圖片最多讀多大。
const MAX_IMAGE_BYTES: u64 = 30 * 1024 * 1024;
/// 下載來的（或郵件裡的）壓縮檔本身最大多大。
pub const MAX_ZIP_BYTES: u64 = 200 * 1024 * 1024;
/// 編號對應的壓縮檔已經不在了（開太多個時最久沒用的會被清掉）。
const CLOSED: &str = "zip-closed";
/// 解壓縮最多等多久（逾時就在下一段停下來）。
const EXTRACT_TIMEOUT: Duration = Duration::from_secs(30 * 60);

/// 一個開過的壓縮檔。
pub struct Opened {
    id: String,
    name: String,
    /// 壓縮檔在磁碟上的位置（專案裡的檔案就地讀；下載來的在暫存資料夾）。
    file: PathBuf,
    /// 這個壓縮檔自己的暫存資料夾（用不到時整個刪掉）；就地讀的沒有。
    own: Option<PathBuf>,
    /// 暫存檔佔多少（就地讀的是 0）。
    bytes: u64,
    /// 第幾層（最外面是 1）。
    depth: usize,
    archive: Archive,
}

/// 開過的壓縮檔與解出來給檢視器的檔案（最久沒用的在前面）。
#[derive(Default)]
struct Views {
    open: Vec<Arc<Opened>>,
    /// 解出來的檔案所在的暫存資料夾與大小。
    files: Vec<(PathBuf, u64)>,
}

impl Views {
    fn total(&self) -> u64 {
        self.open.iter().map(|z| z.bytes).sum::<u64>() + self.files.iter().map(|f| f.1).sum::<u64>()
    }

    /// 超過上限時丟掉最久沒用的（最新的那一個不丟）；回傳要刪掉的暫存資料夾。
    fn trim(&mut self, max_open: usize, max_files: usize, max_bytes: u64) -> Vec<PathBuf> {
        let mut drop = Vec::new();
        while self.files.len() > max_files.max(1)
            || (self.total() > max_bytes && self.files.len() > 1)
        {
            drop.push(self.files.remove(0).0);
        }
        while self.open.len() > max_open.max(1) || (self.total() > max_bytes && self.open.len() > 1)
        {
            drop.extend(self.open.remove(0).own.clone());
        }
        drop
    }

    fn add(&mut self, opened: Opened) -> (Arc<Opened>, Vec<PathBuf>) {
        let opened = Arc::new(opened);
        self.open.push(opened.clone());
        (opened, self.trim(MAX_OPEN, MAX_VIEW_FILES, MAX_TEMP_BYTES))
    }

    /// 找出編號對應的壓縮檔，並記成剛用過。
    fn get(&mut self, id: &str) -> Option<Arc<Opened>> {
        let at = self.open.iter().position(|z| z.id == id)?;
        let hit = self.open.remove(at);
        self.open.push(hit.clone());
        Some(hit)
    }

    fn add_file(&mut self, dir: PathBuf, bytes: u64) -> Vec<PathBuf> {
        self.files.push((dir, bytes));
        self.trim(MAX_OPEN, MAX_VIEW_FILES, MAX_TEMP_BYTES)
    }
}

/// 這次執行期間開過的壓縮檔。
#[derive(Default)]
pub struct ZipViews(Mutex<Views>);

/// 暫存資料夾。
fn base() -> PathBuf {
    std::env::temp_dir().join("omarker-zip")
}

/// 暫存資料夾（給從壓縮檔裡開的郵件放附件用，見 `ado::view_temp_file`）。
pub fn temp_base() -> PathBuf {
    base()
}

/// 程式啟動時清掉上次留下的暫存檔（同時只會有一個 oMarker 在執行）。
pub fn remove_leftovers() {
    let _ = fs::remove_dir_all(base());
}

/// 是從壓縮檔解出來（或下載來的壓縮檔）的暫存檔嗎（`omarker-zip\<亂數>\檔名`，解析符號連結後的實際位置
/// 要在裡面）。`read_office` 用它放行：只認實際位置。
pub fn is_extracted(path: &Path) -> bool {
    is_extracted_in(&base(), path)
}

fn is_extracted_in(base: &Path, path: &Path) -> bool {
    let (Ok(real), Ok(base)) = (dunce::canonicalize(path), dunce::canonicalize(base)) else {
        return false;
    };
    real.parent().and_then(Path::parent) == Some(base.as_path())
}

/// 不能交給系統預設的程式開啟的路徑：壓縮檔的暫存檔（[`is_extracted`]），或寫法上經過 `omarker-zip`
/// 資料夾的（檔案已經被清掉、解析不了實際位置時也一樣擋）。`open_with_default` 用它拒絕：寧可多擋。
pub fn never_open_externally(path: &Path) -> bool {
    never_open_externally_in(&base(), path)
}

fn never_open_externally_in(base: &Path, path: &Path) -> bool {
    is_extracted_in(base, path)
        || path
            .components()
            .any(|c| c.as_os_str().eq_ignore_ascii_case("omarker-zip"))
        || matches!(
            (dunce::canonicalize(path), dunce::canonicalize(base)),
            (Ok(real), Ok(base)) if real.starts_with(&base)
        )
}

/// 在暫存資料夾裡建立一個亂數命名的資料夾。
fn new_dir_in(base: &Path) -> Result<PathBuf, String> {
    let mut rand = [0u8; 8];
    getrandom::fill(&mut rand).map_err(|e| e.to_string())?;
    let dir = base.join(format!("{:016x}", u64::from_le_bytes(rand)));
    fs::create_dir_all(&dir).map_err(|e| crate::io::describe(&e, &tr!("無法建立暫存資料夾")))?;
    Ok(dir)
}

fn new_id() -> Result<String, String> {
    let mut rand = [0u8; 8];
    getrandom::fill(&mut rand).map_err(|e| e.to_string())?;
    Ok(format!("{:016x}", u64::from_le_bytes(rand)))
}

fn remove_dirs(dirs: &[PathBuf]) {
    for dir in dirs {
        let _ = fs::remove_dir_all(dir);
    }
}

/// 檔名是 `.zip`。
pub fn is_zip_name(name: &str) -> bool {
    Path::new(name)
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case("zip"))
}

/// 開啟之後回給前端的資料。
#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ZipOpened {
    /// 之後的指令用這個編號指定是哪個壓縮檔。
    id: String,
    name: String,
}

/// 讀壓縮檔的目錄；讀得出來就記下來。讀不出來時把它的暫存資料夾刪掉。
fn open_archive(
    file: PathBuf,
    name: String,
    own: Option<PathBuf>,
    depth: usize,
) -> Result<Opened, String> {
    let read = zip_read::open(&file).map(|(f, archive)| {
        let bytes = f.metadata().map(|m| m.len()).unwrap_or(0);
        (archive, bytes)
    });
    match read {
        Ok((archive, bytes)) => Ok(Opened {
            id: new_id()?,
            name,
            file,
            bytes: if own.is_some() { bytes } else { 0 },
            own,
            depth,
            archive,
        }),
        Err(e) => {
            remove_dirs(own.as_slice());
            Err(e.text())
        }
    }
}

fn register(app: &AppHandle, opened: Opened) -> ZipOpened {
    let (opened, dropped) = app.state::<ZipViews>().0.lock().add(opened);
    remove_dirs(&dropped);
    ZipOpened {
        id: opened.id.clone(),
        name: opened.name.clone(),
    }
}

/// 把壓縮檔的內容放進暫存資料夾（`write` 負責寫到給它的位置），讀目錄、記下來。
/// `name` 一定要是 `.zip`；寫入或讀取失敗時把暫存資料夾刪掉。
pub fn store(
    app: &AppHandle,
    name: &str,
    depth: usize,
    write: impl FnOnce(&Path) -> Result<(), String>,
) -> Result<ZipOpened, String> {
    let file_name = crate::ado::safe_file_name(name);
    if !is_zip_name(name) || !is_zip_name(&file_name) {
        return Err(tr!("只能列出 ZIP 壓縮檔的內容"));
    }
    let dir = new_dir_in(&base())?;
    let path = dir.join(&file_name);
    if let Err(e) = write(&path) {
        let _ = fs::remove_dir_all(&dir);
        return Err(e);
    }
    Ok(register(
        app,
        open_archive(path, file_name, Some(dir), depth)?,
    ))
}

fn opened(app: &AppHandle, id: &str) -> Result<Arc<Opened>, String> {
    app.state::<ZipViews>()
        .0
        .lock()
        .get(id)
        // 不是給使用者看的訊息：前端看到這個代號就重新開啟一次（見 web/src/zip-list.ts 的 `ZIP_CLOSED`）。
        .ok_or_else(|| CLOSED.to_string())
}

/// 第 `index` 個項目（要是檔案）。
fn file_entry(z: &Opened, index: usize) -> Result<&Entry, String> {
    z.archive
        .entries
        .get(index)
        .filter(|e| !e.is_dir)
        .ok_or_else(|| tr!("壓縮檔裡找不到這個檔案"))
}

/// 「『檔名』：原因」。
fn explain(name: &str, e: &ZipError) -> String {
    tr!("「{name}」：{reason}", name = name, reason = e.text())
}

fn source(z: &Opened) -> Result<fs::File, String> {
    fs::File::open(&z.file).map_err(|e| crate::io::describe(&e, &tr!("無法讀取壓縮檔")))
}

/// 清單上的一項。
#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ZipEntry {
    name: String,
    /// 在壓縮檔裡的路徑（用 `/` 分隔）。
    path: String,
    is_dir: bool,
    /// 目錄裡寫的解開後大小；資料夾沒有。
    size: Option<u64>,
    modified: Option<u64>,
    /// 第幾個項目（檔案才有）：開啟、另存時用它指定。
    index: Option<usize>,
}

/// 壓縮檔裡一個資料夾的內容。
#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ZipListing {
    /// 壓縮檔的檔名。
    name: String,
    /// 列出的資料夾（最上層是空字串）。
    path: String,
    /// 上一層（最上層是空字串）；已經在最上層時沒有。
    parent: Option<String>,
    entries: Vec<ZipEntry>,
    /// 項目太多，只列了前面的。
    more: bool,
    /// 整個壓縮檔裡有幾個檔案。
    files: usize,
    /// 沒有列出的項目數（路徑不安全或是符號連結）。
    skipped: usize,
    /// 第幾層（壓縮檔裡的壓縮檔）；到 [`MAX_DEPTH`] 就不能再往裡面開。
    depth: usize,
}

/// 列出 `dir`（用 `/` 分隔，最上層是空字串）的直接子項目：資料夾在前，名稱照自然順序。
fn listing(z: &Opened, dir: &str, max: usize) -> Result<ZipListing, String> {
    let want: Vec<&str> = dir.split('/').filter(|p| !p.is_empty()).collect();
    let mut found = want.is_empty();
    let mut dirs: BTreeMap<&str, Option<u64>> = BTreeMap::new();
    let mut entries = Vec::new();
    for (index, e) in z.archive.entries.iter().enumerate() {
        let under = e.parts.len() >= want.len() && e.parts.iter().zip(&want).all(|(a, b)| a == b);
        if !under {
            continue;
        }
        let Some(name) = e.parts.get(want.len()) else {
            // 就是這個資料夾自己。
            found |= e.is_dir;
            continue;
        };
        found = true;
        let direct = e.parts.len() == want.len() + 1;
        if e.is_dir || !direct {
            let modified = dirs.entry(name.as_str()).or_insert(None);
            if direct {
                *modified = e.modified;
            }
        } else {
            entries.push(ZipEntry {
                name: name.clone(),
                path: e.path(),
                is_dir: false,
                size: Some(e.size),
                modified: e.modified,
                index: Some(index),
            });
        }
    }
    if !found {
        return Err(tr!("壓縮檔裡找不到這個資料夾"));
    }
    entries.sort_by(|a, b| crate::workspace::natural_cmp(&a.name, &b.name));
    let mut folders: Vec<ZipEntry> = dirs
        .into_iter()
        .map(|(name, modified)| ZipEntry {
            name: name.to_string(),
            path: want
                .iter()
                .copied()
                .chain([name])
                .collect::<Vec<_>>()
                .join("/"),
            is_dir: true,
            size: None,
            modified,
            index: None,
        })
        .collect();
    folders.sort_by(|a, b| crate::workspace::natural_cmp(&a.name, &b.name));
    folders.append(&mut entries);
    let more = folders.len() > max;
    folders.truncate(max);
    Ok(ZipListing {
        name: z.name.clone(),
        path: want.join("/"),
        parent: want.split_last().map(|(_, parents)| parents.join("/")),
        entries: folders,
        more,
        files: z.archive.entries.iter().filter(|e| !e.is_dir).count(),
        skipped: z.archive.skipped,
        depth: z.depth,
    })
}

/// 壓縮檔裡的壓縮檔可以再往裡面開嗎（`depth` 是外面那一個的層數）。
fn nested_depth(depth: usize) -> Result<usize, String> {
    if depth >= MAX_DEPTH {
        return Err(tr!(
            "壓縮檔裡的壓縮檔最多看到第 {n} 層；更裡面的請另存到電腦再開啟",
            n = MAX_DEPTH
        ));
    }
    Ok(depth + 1)
}

/// 列出專案資料夾裡、或附件寫的資料夾底下的 ZIP 檔（就地讀目錄，不複製）。
/// 位置和「在檔案總管中顯示」同一套規則（見 `workspace::zip_target`）。
#[tauri::command]
pub async fn zip_open_file(app: AppHandle, path: String) -> Result<ZipOpened, String> {
    crate::io::blocking(move || {
        let root = app.state::<crate::workspace::Workspace>().root();
        let target = crate::workspace::zip_target(root.as_deref(), Path::new(&path), |p| {
            crate::files::may_reopen(&app, p)
        })?;
        let name = crate::files::display_name(&target);
        Ok(register(&app, open_archive(target, name, None, 1)?))
    })
    .await
}

/// 前端手上的壓縮檔內容（郵件裡的附件；`data` 是 Base64）：放進暫存資料夾再列出。
#[tauri::command]
pub async fn zip_open_data(
    app: AppHandle,
    name: String,
    data: String,
) -> Result<ZipOpened, String> {
    use base64::Engine;
    if data.len() as u64 > MAX_ZIP_BYTES / 3 * 4 + 4 {
        return Err(tr!(
            "「{name}」太大了，沒辦法在分頁裡檢視",
            name = crate::ado::safe_file_name(&name)
        ));
    }
    crate::io::blocking_for(Duration::from_secs(300), move || {
        store(&app, &name, 1, |path| {
            let bytes = base64::engine::general_purpose::STANDARD
                .decode(data.as_bytes())
                .map_err(|_| tr!("檔案內容無效"))?;
            fs::write(path, bytes).map_err(|e| crate::io::describe(&e, &tr!("無法寫入檔案")))
        })
    })
    .await
}

/// 壓縮檔裡的壓縮檔：解到暫存資料夾再列出（最多 [`MAX_DEPTH`] 層）。
#[tauri::command]
pub async fn zip_open_nested(
    app: AppHandle,
    id: String,
    index: usize,
) -> Result<ZipOpened, String> {
    crate::io::blocking_for(EXTRACT_TIMEOUT, move || {
        let z = opened(&app, &id)?;
        let entry = file_entry(&z, index)?;
        let depth = nested_depth(z.depth)?;
        let mut file = source(&z)?;
        store(&app, entry.name(), depth, |path| {
            zip_read::extract_to_file(
                &mut file,
                entry,
                path,
                &Limits::default(),
                &AtomicBool::new(false),
            )
            .map(|_| ())
            .map_err(|e| explain(entry.name(), &e))
        })
    })
    .await
}

/// 列出壓縮檔裡的一個資料夾（`dir` 用 `/` 分隔，最上層是空字串）。
#[tauri::command]
pub async fn zip_list(app: AppHandle, id: String, dir: String) -> Result<ZipListing, String> {
    crate::io::blocking(move || listing(&*opened(&app, &id)?, &dir, MAX_LISTED)).await
}

/// 壓縮檔裡的文字檔（最多 [`MAX_TEXT_BYTES`]）：編碼照開一般文字檔的規則判斷（UTF-8、UTF-16、Big5）。
#[tauri::command]
pub async fn zip_text(app: AppHandle, id: String, index: usize) -> Result<String, String> {
    crate::io::blocking(move || {
        let z = opened(&app, &id)?;
        let entry = file_entry(&z, index)?;
        let bytes =
            zip_read::extract_bytes(&mut source(&z)?, entry, &Limits::up_to(MAX_TEXT_BYTES))
                .map_err(|e| explain(entry.name(), &e))?;
        text_of(entry.name(), &bytes)
    })
    .await
}

fn text_of(name: &str, bytes: &[u8]) -> Result<String, String> {
    let (text, _, _) = crate::text_encoding::decode(bytes);
    if text.contains('\0') {
        return Err(tr!(
            "「{name}」不是文字檔，不能直接顯示；可以另存到電腦",
            name = name
        ));
    }
    Ok(text)
}

/// 可以放大檢視的圖片（副檔名 → MIME）；SVG 可能帶指令碼，不算。
fn image_mime(name: &str) -> Option<&'static str> {
    let ext = Path::new(name).extension()?.to_str()?.to_ascii_lowercase();
    Some(match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "bmp" => "image/bmp",
        _ => return None,
    })
}

/// 壓縮檔裡的圖片，回傳 data: 網址（不寫到磁碟）。
#[tauri::command]
pub async fn zip_image(app: AppHandle, id: String, index: usize) -> Result<String, String> {
    use base64::Engine;
    crate::io::blocking(move || {
        let z = opened(&app, &id)?;
        let entry = file_entry(&z, index)?;
        let mime = image_mime(entry.name()).ok_or_else(|| tr!("不是圖片"))?;
        let bytes =
            zip_read::extract_bytes(&mut source(&z)?, entry, &Limits::up_to(MAX_IMAGE_BYTES))
                .map_err(|e| explain(entry.name(), &e))?;
        Ok(format!(
            "data:{mime};base64,{}",
            base64::engine::general_purpose::STANDARD.encode(bytes)
        ))
    })
    .await
}

/// 可以解出來給分頁裡的檢視器讀的檔案：PDF、Word、Excel、PowerPoint、Outlook 郵件。
fn viewer_doc(name: &str) -> bool {
    let p = Path::new(name);
    crate::workspace::is_pdf(p) || crate::workspace::is_office(p)
}

/// 把 `entry` 解到 `base` 底下一個新的亂數資料夾，回傳檔案位置與大小；失敗時把資料夾刪掉。
fn extract_for_viewing(
    z: &Opened,
    entry: &Entry,
    base: &Path,
    limits: &Limits,
) -> Result<(PathBuf, u64), String> {
    if !viewer_doc(entry.name()) {
        return Err(tr!(
            "只能在分頁裡檢視 PDF 與 Word、Excel、PowerPoint 文件、Outlook 郵件"
        ));
    }
    let dir = new_dir_in(base)?;
    let dest = dir.join(entry.name());
    let done = source(z).and_then(|mut file| {
        zip_read::extract_to_file(&mut file, entry, &dest, limits, &AtomicBool::new(false))
            .map_err(|e| explain(entry.name(), &e))
    });
    match done {
        Ok(bytes) => Ok((dest, bytes)),
        Err(e) => {
            let _ = fs::remove_dir_all(&dir);
            Err(e)
        }
    }
}

/// 壓縮檔裡的 PDF、Office 文件、郵件：解到暫存資料夾給分頁裡的檢視器讀，回傳檔案位置。
/// 這個位置只有 `mdimg:` 協定與 `read_office` 讀得到，不能交給預設的程式開啟。
#[tauri::command]
pub async fn zip_view_file(app: AppHandle, id: String, index: usize) -> Result<String, String> {
    crate::io::blocking_for(EXTRACT_TIMEOUT, move || {
        let z = opened(&app, &id)?;
        let entry = file_entry(&z, index)?;
        let (path, bytes) = extract_for_viewing(&z, entry, &base(), &Limits::default())?;
        crate::ado::mark_downloaded(&path);
        if let Some(dir) = path.parent() {
            app.state::<crate::image_protocol::ImageRoots>().allow(dir);
            let dropped = app
                .state::<ZipViews>()
                .0
                .lock()
                .add_file(dir.to_path_buf(), bytes);
            remove_dirs(&dropped);
        }
        Ok(path.to_string_lossy().into_owned())
    })
    .await
}

/// 把一個項目存到使用者選的位置 `dest`：先解到旁邊的暫存檔，解完整了才換上去（沒解完不會留下半個檔案）。
fn save_entry(z: &Opened, entry: &Entry, dest: &Path, limits: &Limits) -> Result<u64, String> {
    let mut rand = [0u8; 4];
    getrandom::fill(&mut rand).map_err(|e| e.to_string())?;
    let part = dest.with_file_name(format!(".omarker-{:08x}.part", u32::from_le_bytes(rand)));
    let bytes = zip_read::extract_to_file(
        &mut source(z)?,
        entry,
        &part,
        limits,
        &AtomicBool::new(false),
    )
    .map_err(|e| explain(entry.name(), &e))?;
    fs::rename(&part, dest).map_err(|e| {
        let _ = fs::remove_file(&part);
        crate::io::describe(&e, &tr!("無法寫入檔案"))
    })?;
    Ok(bytes)
}

/// 「另存到電腦…」：跳出存檔對話框，把壓縮檔裡的一個檔案存到使用者選的位置並標上「從網際網路下載」；
/// 按取消時回傳 null。
#[tauri::command]
pub async fn zip_save_entry(
    app: AppHandle,
    window: Window,
    id: String,
    index: usize,
) -> Result<Option<String>, String> {
    let z = opened(&app, &id)?;
    let name = file_entry(&z, index)?.name().to_string();
    crate::pointer::reveal();
    let picked = rfd::AsyncFileDialog::new()
        .set_parent(&window)
        .set_title(tr!("另存到電腦"))
        .set_file_name(&name)
        .save_file()
        .await;
    let Some(handle) = picked else {
        return Ok(None);
    };
    let dest = handle.path().to_path_buf();
    let shown = dest.to_string_lossy().into_owned();
    crate::io::blocking_for(EXTRACT_TIMEOUT, move || {
        save_entry(&z, file_entry(&z, index)?, &dest, &Limits::default())?;
        crate::ado::mark_downloaded(&dest);
        Ok(())
    })
    .await?;
    Ok(Some(shown))
}

/// 「全部解壓縮」的結果（給前端說明解到哪裡、有沒有沒解出來的）。
#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ExtractSummary {
    /// 解到哪個資料夾。
    folder: String,
    files: usize,
    /// 沒解出來的檔案（只列前面幾個）與總數。
    failed: Vec<FailedEntry>,
    failed_count: usize,
    /// 沒有解的項目數（路徑不安全或是符號連結）。
    skipped: usize,
    /// 中途停下來的原因（總量超過上限…）；停下來之後的檔案都沒有解。
    stopped: Option<String>,
}

#[derive(Serialize, Debug)]
pub struct FailedEntry {
    path: String,
    reason: String,
}

/// 在 `parent` 底下建立一個新的資料夾（用壓縮檔的名稱；已經有了就加上編號），不會用到已經存在的資料夾。
fn new_folder(parent: &Path, zip_name: &str) -> Result<PathBuf, String> {
    let safe = crate::ado::safe_file_name(zip_name);
    let stem = Path::new(&safe)
        .file_stem()
        .map(|s| s.to_string_lossy().trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| tr!("壓縮檔"));
    for n in 1..1000 {
        let name = if n == 1 {
            stem.clone()
        } else {
            format!("{stem} ({n})")
        };
        let dir = parent.join(name);
        match fs::create_dir(&dir) {
            Ok(()) => return Ok(dir),
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(crate::io::describe(&e, &tr!("無法建立資料夾"))),
        }
    }
    Err(tr!("無法建立資料夾"))
}

/// 把整個壓縮檔解到 `parent` 底下一個新的資料夾。
fn extract_into(
    z: &Opened,
    parent: &Path,
    limits: &Limits,
    cancel: &AtomicBool,
) -> Result<ExtractSummary, String> {
    let folder = new_folder(parent, &z.name)?;
    let done = source(z).and_then(|mut file| {
        zip_read::extract_all(&mut file, &z.archive, &folder, limits, cancel, |p| {
            crate::ado::mark_downloaded(p)
        })
        .map_err(|e| e.text())
    });
    let out = match done {
        Ok(out) => out,
        Err(e) => {
            // 什麼都還沒寫：把空的資料夾拿掉。
            let _ = fs::remove_dir(&folder);
            return Err(e);
        }
    };
    Ok(ExtractSummary {
        folder: folder.to_string_lossy().into_owned(),
        files: out.files,
        failed: out
            .failed
            .into_iter()
            .map(|(path, reason)| FailedEntry { path, reason })
            .collect(),
        failed_count: out.failed_count,
        skipped: z.archive.skipped,
        stopped: out.stopped.map(|e| e.text()),
    })
}

/// 「全部解壓縮到資料夾…」：用系統的對話框選資料夾，在裡面建立一個以壓縮檔命名的新資料夾再解進去
/// （不覆蓋任何已經有的檔案）；和單一檔案一樣有大小、倍數的上限，總共最多 1 GB。按取消時回傳 null。
#[tauri::command]
pub async fn zip_extract_all(
    app: AppHandle,
    window: Window,
    id: String,
) -> Result<Option<ExtractSummary>, String> {
    let z = opened(&app, &id)?;
    crate::pointer::reveal();
    let picked = rfd::AsyncFileDialog::new()
        .set_parent(&window)
        .set_title(tr!("全部解壓縮到資料夾"))
        .pick_folder()
        .await;
    let Some(handle) = picked else {
        return Ok(None);
    };
    let parent = handle.path().to_path_buf();
    let cancel = Arc::new(AtomicBool::new(false));
    let flag = cancel.clone();
    let result = crate::io::blocking_for(EXTRACT_TIMEOUT, move || {
        extract_into(&z, &parent, &Limits::default(), &flag)
    })
    .await;
    // 等太久而放棄時，背景的解壓縮在下一段停下來。
    if result.is_err() {
        cancel.store(true, Ordering::Relaxed);
    }
    result.map(Some)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::zip_read::testzip::{build, dir as folder, file, Item};

    /// 測試用的資料夾（每個測試一個）。
    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("md-zip-view-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    /// 把產生的壓縮檔寫到磁碟並開啟。
    fn open(dir: &Path, name: &str, items: &[Item], depth: usize) -> Opened {
        let path = dir.join(name);
        fs::write(&path, build(items)).unwrap();
        open_archive(path, name.to_string(), None, depth).unwrap()
    }

    fn names(l: &ZipListing) -> Vec<&str> {
        l.entries.iter().map(|e| e.name.as_str()).collect()
    }

    #[test]
    fn lists_one_folder_at_a_time() {
        let dir = scratch("list");
        let z = open(
            &dir,
            "測試報告.zip",
            &[
                file("說明.txt", b"hi"),
                folder("空的"),
                file("截圖/第10張.png", b"p"),
                file("截圖/第2張.png", b"p"),
                file("截圖/原圖/大圖.bmp", b"b"),
                file("報告/SIT/第一輪.docx", b"d"),
                file("a.exe", b"MZ"),
            ],
            1,
        );
        let top = listing(&z, "", MAX_LISTED).unwrap();
        // 資料夾在前（沒有明寫的資料夾也列出來），名稱照自然順序。
        assert_eq!(names(&top), ["報告", "截圖", "空的", "a.exe", "說明.txt"]);
        assert_eq!((top.name.as_str(), top.path.as_str()), ("測試報告.zip", ""));
        assert_eq!(top.parent, None);
        assert_eq!((top.files, top.skipped, top.depth), (6, 0, 1));
        assert!(top.entries[0].is_dir && top.entries[0].index.is_none());
        let exe = &top.entries[3];
        assert_eq!((exe.size, exe.index), (Some(2), Some(6)));
        assert!(!top.more);
        // 往裡面走、往回走。
        let shots = listing(&z, "截圖", MAX_LISTED).unwrap();
        assert_eq!(names(&shots), ["原圖", "第2張.png", "第10張.png"]);
        assert_eq!(shots.parent.as_deref(), Some(""));
        assert_eq!(shots.entries[1].path, "截圖/第2張.png");
        assert_eq!(shots.entries[0].path, "截圖/原圖");
        let deep = listing(&z, "報告/SIT", MAX_LISTED).unwrap();
        assert_eq!(names(&deep), ["第一輪.docx"]);
        assert_eq!(deep.parent.as_deref(), Some("報告"));
        assert!(listing(&z, "空的", MAX_LISTED).unwrap().entries.is_empty());
        // 沒有的資料夾、想往上走：找不到。
        assert!(listing(&z, "沒有", MAX_LISTED).is_err());
        assert!(listing(&z, "..", MAX_LISTED).is_err());
        assert!(listing(&z, "截圖/../..", MAX_LISTED).is_err());
        assert!(listing(&z, "說明.txt", MAX_LISTED).is_err());
        // 項目太多：只列前面的，並說還有。
        let few = listing(&z, "", 3).unwrap();
        assert_eq!(names(&few), ["報告", "截圖", "空的"]);
        assert!(few.more);
        // 資料夾不能當檔案開；超出範圍的編號也不行。
        assert!(file_entry(&z, 1).is_err());
        assert!(file_entry(&z, 99).is_err());
        assert_eq!(file_entry(&z, 0).unwrap().name(), "說明.txt");
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn reads_text_and_refuses_binary_or_big_files() {
        let dir = scratch("text");
        let big5 = encoding_rs::BIG5
            .encode("測試環境的帳號請洽王小明")
            .0
            .into_owned();
        let z = open(
            &dir,
            "a.zip",
            &[
                file("utf8.md", "# 說明\n".as_bytes()),
                file("big5.txt", &big5),
                file("假的.txt", b"MZ\0\0binary"),
                file("大.log", &vec![b'a'; 3000]),
            ],
            1,
        );
        let read = |i: usize, limit: u64| {
            let e = file_entry(&z, i).unwrap();
            zip_read::extract_bytes(&mut source(&z).unwrap(), e, &Limits::up_to(limit))
                .map_err(|err| explain(e.name(), &err))
                .and_then(|b| text_of(e.name(), &b))
        };
        assert_eq!(read(0, MAX_TEXT_BYTES).unwrap(), "# 說明\n");
        assert_eq!(read(1, MAX_TEXT_BYTES).unwrap(), "測試環境的帳號請洽王小明");
        assert!(read(2, MAX_TEXT_BYTES).unwrap_err().contains("不是文字檔"));
        // 超過上限：說明檔名與上限。
        let e = read(3, 1000).unwrap_err();
        assert!(e.starts_with("「大.log」：解開後超過 0 MB"), "{e}");
        assert_eq!(
            explain("大.log", &ZipError::TooBig(MAX_TEXT_BYTES)),
            "「大.log」：解開後超過 2 MB，oMarker 不直接解開"
        );
        assert_eq!(image_mime("截圖.PNG"), Some("image/png"));
        assert_eq!(image_mime("圖.svg"), None, "SVG 可能帶指令碼");
        assert_eq!(image_mime("a.png.exe"), None);
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn extracted_files_stay_in_the_temp_folder_and_cannot_be_opened_externally() {
        let dir = scratch("view");
        let base = dir.join("omarker-zip");
        fs::create_dir_all(&base).unwrap();
        let z = open(
            &dir,
            "a.zip",
            &[
                file("報告/規格書.pdf", b"%PDF-1.7"),
                file("安裝程式.exe", b"MZ"),
                file("大.pdf", &vec![b'x'; 5000]),
            ],
            1,
        );
        let (path, bytes) =
            extract_for_viewing(&z, file_entry(&z, 0).unwrap(), &base, &Limits::default()).unwrap();
        assert_eq!(bytes, 8);
        assert_eq!(fs::read(&path).unwrap(), b"%PDF-1.7");
        assert_eq!(path.file_name().unwrap(), "規格書.pdf");
        assert_eq!(path.parent().unwrap().parent().unwrap(), base);
        // 解出來的暫存檔認得出來：`open_with_default` 用它擋掉（見 workspace.rs）。
        assert!(is_extracted_in(&base, &path));
        assert!(never_open_externally_in(&base, &path));
        assert!(!is_extracted_in(&base, &dir.join("a.zip")));
        assert!(!never_open_externally_in(&base, &dir.join("a.zip")));
        // 檔案已經被清掉也一樣擋（只看寫法）；但不會因為寫法就放行讀取。
        assert!(never_open_externally_in(&base, &base.join("0a1b/沒有.pdf")));
        assert!(!is_extracted_in(&base, &base.join("0a1b/沒有.pdf")));
        let lookalike = dir.join("別處/omarker-zip/0a1b");
        fs::create_dir_all(&lookalike).unwrap();
        fs::write(lookalike.join("機密.docx"), b"x").unwrap();
        assert!(!is_extracted_in(&base, &lookalike.join("機密.docx")));
        // 執行檔等其他類型不解出來。
        let e = extract_for_viewing(&z, file_entry(&z, 1).unwrap(), &base, &Limits::default());
        assert!(e.unwrap_err().contains("只能在分頁裡檢視"));
        // 太大：停下來，暫存資料夾裡不留東西。
        let before = fs::read_dir(&base).unwrap().count();
        let e = extract_for_viewing(&z, file_entry(&z, 2).unwrap(), &base, &Limits::up_to(1000));
        assert!(e.is_err());
        assert_eq!(fs::read_dir(&base).unwrap().count(), before);
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn saves_one_entry_without_leaving_partial_files() {
        let dir = scratch("save");
        let z = open(&dir, "a.zip", &[file("工具.exe", &vec![b'M'; 4000])], 1);
        let out = dir.join("存出來");
        fs::create_dir_all(&out).unwrap();
        let dest = out.join("工具.exe");
        let entry = file_entry(&z, 0).unwrap();
        // 太大：目的地沒有檔案，也沒有留下暫存檔。
        assert!(save_entry(&z, entry, &dest, &Limits::up_to(1000)).is_err());
        assert_eq!(fs::read_dir(&out).unwrap().count(), 0);
        assert_eq!(save_entry(&z, entry, &dest, &Limits::default()), Ok(4000));
        assert_eq!(fs::read(&dest).unwrap(), vec![b'M'; 4000]);
        assert_eq!(fs::read_dir(&out).unwrap().count(), 1);
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn nested_archives_stop_at_the_depth_limit() {
        assert_eq!(nested_depth(1), Ok(2));
        assert_eq!(nested_depth(MAX_DEPTH - 1), Ok(MAX_DEPTH));
        let e = nested_depth(MAX_DEPTH).unwrap_err();
        assert!(e.contains("最多看到第 3 層"), "{e}");
        assert!(nested_depth(MAX_DEPTH + 5).is_err());

        // 壓縮檔裡的壓縮檔：解出來之後一樣讀得到目錄。
        let dir = scratch("nested");
        let inner = build(&[file("最裡面.txt", "內容".as_bytes())]);
        let z = open(&dir, "外層.zip", &[file("報告/內層.zip", &inner)], 1);
        let entry = file_entry(&z, 0).unwrap();
        let path = dir.join("內層.zip");
        zip_read::extract_to_file(
            &mut source(&z).unwrap(),
            entry,
            &path,
            &Limits::default(),
            &AtomicBool::new(false),
        )
        .unwrap();
        let depth = nested_depth(z.depth).unwrap();
        let inner = open_archive(path, "內層.zip".into(), None, depth).unwrap();
        assert_eq!(inner.depth, 2);
        assert_eq!(
            names(&listing(&inner, "", MAX_LISTED).unwrap()),
            ["最裡面.txt"]
        );
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn unreadable_archives_are_explained_and_their_temp_folder_removed() {
        let dir = scratch("bad");
        let own = dir.join("0a1b");
        fs::create_dir_all(&own).unwrap();
        let path = own.join("壞掉.zip");
        fs::write(&path, b"this is not a zip").unwrap();
        let e = open_archive(path, "壞掉.zip".into(), Some(own.clone()), 1)
            .err()
            .unwrap();
        assert_eq!(e, "這個檔案不是 ZIP 壓縮檔，或已經損壞");
        assert!(!own.exists(), "讀不出來的暫存檔要刪掉");
        // 有密碼的。
        let own = dir.join("2c3d");
        fs::create_dir_all(&own).unwrap();
        let path = own.join("機密.zip");
        fs::write(&path, build(&[file("a.txt", b"x").encrypted()])).unwrap();
        let e = open_archive(path, "機密.zip".into(), Some(own.clone()), 1)
            .err()
            .unwrap();
        assert_eq!(e, "這個壓縮檔有密碼，oMarker 不能直接看");
        assert!(!own.exists());
        assert!(is_zip_name("測試報告.ZIP") && !is_zip_name("測試報告.7z") && !is_zip_name("zip"));
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn extracts_everything_into_a_new_folder() {
        let dir = scratch("all");
        let z = open(
            &dir,
            "測試報告.zip",
            &[
                file("報告/第一輪.txt", b"one"),
                file("../外面.txt", b"x"),
                file("說明.md", b"hi"),
                file("捷徑", b"/etc/passwd").symlink(),
            ],
            1,
        );
        let target = dir.join("下載");
        fs::create_dir_all(target.join("測試報告")).unwrap();
        fs::write(target.join("測試報告/原本的.txt"), b"keep").unwrap();
        let out = extract_into(&z, &target, &Limits::default(), &AtomicBool::new(false)).unwrap();
        // 同名的資料夾已經在了：另外建一個，不動原本的。
        assert_eq!(Path::new(&out.folder), target.join("測試報告 (2)"));
        assert_eq!((out.files, out.failed_count, out.skipped), (2, 0, 2));
        assert!(out.stopped.is_none());
        assert_eq!(
            fs::read(target.join("測試報告 (2)/報告/第一輪.txt")).unwrap(),
            b"one"
        );
        assert!(target.join("測試報告 (2)/說明.md").is_file());
        assert_eq!(
            fs::read(target.join("測試報告/原本的.txt")).unwrap(),
            b"keep"
        );
        assert!(!dir.join("外面.txt").exists() && !target.join("外面.txt").exists());
        // 總量超過上限：停下來並說明。
        let small = Limits {
            total: 4,
            ..Limits::default()
        };
        let out = extract_into(&z, &target, &small, &AtomicBool::new(false)).unwrap();
        assert_eq!(out.files, 1);
        assert_eq!(
            out.stopped.as_deref(),
            Some("解開後總共超過 0 MB，已經停下來")
        );
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn forgets_the_least_recently_used_archives() {
        let dir = scratch("lru");
        let mut views = Views::default();
        let add = |views: &mut Views, n: usize, bytes: u64| {
            let own = dir.join(format!("{n}"));
            fs::create_dir_all(&own).unwrap();
            let path = own.join("a.zip");
            fs::write(&path, build(&[])).unwrap();
            let mut z = open_archive(path, "a.zip".into(), Some(own), 1).unwrap();
            z.id = format!("{n}");
            z.bytes = bytes;
            views.open.push(Arc::new(z));
        };
        for n in 0..4 {
            add(&mut views, n, 10);
        }
        // 用過 0：它變成最新的；超過 3 個時丟掉最久沒用的 1。
        assert!(views.get("0").is_some());
        assert!(views.get("沒有").is_none());
        let dropped = views.trim(3, 5, 1000);
        assert_eq!(dropped, [dir.join("1")]);
        // 總量超過：再丟，最新的那一個留著。
        let dropped = views.trim(3, 5, 15);
        assert_eq!(dropped, [dir.join("2"), dir.join("3")]);
        assert_eq!(views.open.len(), 1);
        assert_eq!(views.open[0].id, "0");
        // 解出來的檔案也算在總量裡：先丟最舊的檔案。
        views.files = vec![(dir.join("f1"), 10), (dir.join("f2"), 10)];
        assert_eq!(views.trim(3, 5, 25), [dir.join("f1")]);
        assert_eq!(views.trim(3, 1, 1000), Vec::<PathBuf>::new());
        fs::remove_dir_all(&dir).unwrap();
    }
}
