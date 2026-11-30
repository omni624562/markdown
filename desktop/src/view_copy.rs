//! 在分頁裡檢視大檔案（PDF、Office 文件、郵件）之前，先分段複製到本機的暫存資料夾。
//!
//! 網路磁碟（SMB）上的大檔案整個讀進記憶體要等很久，中間也沒辦法回報進度或取消。這裡改成：
//!
//! - [`view_prepare`]：只看一次檔案的大小與修改時間。小檔案（不到 [`COPY_FROM`]）回傳「直接開」；
//!   這次執行期間複製過、來源沒改過的，直接回傳那份暫存檔；其他的回傳「要先複製」。
//! - [`view_copy`]：一段一段複製到暫存資料夾，每一段回報進度（`view-copy-progress` 事件）、看一次
//!   取消旗標（[`view_cancel`]）；取消或失敗時刪掉寫到一半的檔案。
//!
//! 可以複製的檔案和「用預設的程式開啟」「讀取 Office 文件」同一套規則（[`authorize`]）：PDF 與 Office
//! 文件，而且在目前的資料夾裡、或是使用者開過的。暫存檔放在 `omarker-viewing\<亂數>\檔名`：程式啟動時
//! 整個清掉（[`remove_leftovers`]），執行期間最多留 [`MAX_COPIES`] 份、總共 [`MAX_TOTAL`]，超過時刪最久沒用的
//! （還開著分頁的不刪）。

use std::collections::HashMap;
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, SystemTime};

use parking_lot::Mutex;
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};

use crate::files::display_name;
use crate::workspace::{is_office, is_pdf, Workspace};

/// 多大的檔案開始先複製到本機（更小的照舊直接讀，不多一步）。
pub const COPY_FROM: u64 = 8 * 1024 * 1024;
/// 一段讀多少：每一段回報一次進度、看一次取消旗標。
const CHUNK: usize = 1024 * 1024;
/// 執行期間最多留幾份暫存檔。
const MAX_COPIES: usize = 10;
/// 暫存檔總共最多佔多少。
const MAX_TOTAL: u64 = 1024 * 1024 * 1024;
/// 複製最多等多久（很慢的網路上的大檔案；使用者隨時可以取消）。
const COPY_TIMEOUT: Duration = Duration::from_secs(30 * 60);

/// 一份複製好的暫存檔。
#[derive(Debug, Clone, PartialEq)]
struct Copied {
    source: PathBuf,
    size: u64,
    modified: Option<SystemTime>,
    local: PathBuf,
}

/// 這次執行期間複製過的檔案（最久沒用的在前面）。
#[derive(Default)]
struct Copies(Vec<Copied>);

impl Copies {
    /// 來源（路徑、大小、修改時間都一樣）複製過、暫存檔也還在時，回傳暫存檔的位置並記成剛用過。
    fn find(&mut self, source: &Path, size: u64, modified: Option<SystemTime>) -> Option<PathBuf> {
        let at = self
            .0
            .iter()
            .position(|c| c.source == source && c.size == size && c.modified == modified)?;
        let hit = self.0.remove(at);
        // 暫存檔被別的程式清掉了（例如磁碟清理）：當成沒複製過。
        if fs::metadata(&hit.local).map(|m| m.len()).ok() != Some(hit.size) {
            return None;
        }
        let local = hit.local.clone();
        self.0.push(hit);
        Some(local)
    }

    /// 記下新的一份；回傳要刪掉的暫存檔：同一個來源舊的那份（來源改過了），以及超過上限時最久沒用的
    /// （`keep` 是還開著分頁的，不刪；剛加的這份也不刪）。
    fn add(
        &mut self,
        copy: Copied,
        keep: &[PathBuf],
        max_copies: usize,
        max_total: u64,
    ) -> Vec<PathBuf> {
        let mut drop = Vec::new();
        self.0.retain(|c| {
            let stale = c.source == copy.source;
            if stale {
                drop.push(c.local.clone());
            }
            !stale
        });
        let newest = copy.local.clone();
        self.0.push(copy);
        loop {
            let total: u64 = self.0.iter().map(|c| c.size).sum();
            if self.0.len() <= max_copies && total <= max_total {
                break;
            }
            let Some(at) = self
                .0
                .iter()
                .position(|c| c.local != newest && !keep.contains(&c.local))
            else {
                break;
            };
            drop.push(self.0.remove(at).local);
        }
        drop
    }
}

/// 複製過的檔案與進行中的複製（依前端給的編號記取消旗標）。
#[derive(Default)]
pub struct ViewCopies {
    copies: Mutex<Copies>,
    cancels: Mutex<HashMap<String, Arc<AtomicBool>>>,
}

/// 暫存檔放的資料夾。
fn copies_dir() -> PathBuf {
    std::env::temp_dir().join("omarker-viewing")
}

/// 程式啟動時清掉上次留下的暫存檔（同時只會有一個 oMarker 在執行）。
pub fn remove_leftovers() {
    let _ = fs::remove_dir_all(copies_dir());
}

/// 是這裡複製出來的暫存檔嗎（`omarker-viewing\<亂數>\檔名`，實際位置也要在裡面）。
pub fn is_copy(path: &Path) -> bool {
    is_copy_in(&copies_dir(), path)
}

fn is_copy_in(base: &Path, path: &Path) -> bool {
    let (Ok(real), Ok(base)) = (dunce::canonicalize(path), dunce::canonicalize(base)) else {
        return false;
    };
    real.parent().and_then(Path::parent) == Some(base.as_path())
}

/// 可以複製來檢視的檔案：PDF 與 Office 文件，位置和「用預設的程式開啟」同一套規則
/// （目前資料夾裡的，或 `opened`：使用者開過的，見 `files::may_reopen`）。
fn authorize(
    root: Option<&Path>,
    path: &Path,
    opened: impl Fn(&Path) -> bool,
) -> Result<PathBuf, String> {
    crate::workspace::open_target(root, path, opened)
}

fn authorize_in(app: &AppHandle, path: &Path) -> Result<PathBuf, String> {
    let root = app.state::<Workspace>().root();
    authorize(root.as_deref(), path, |p| crate::files::may_reopen(app, p))
}

/// 分頁裡最大可以檢視多大（超過的不複製，照原本的方式開，顯示原本的錯誤訊息）。
fn view_limit(path: &Path) -> u64 {
    if is_pdf(path) {
        crate::image_protocol::MAX_PDF_BYTES
    } else {
        crate::workspace::MAX_OFFICE_BYTES
    }
}

/// 這個大小的檔案要先複製到本機嗎。
fn needs_copy(path: &Path, size: u64) -> bool {
    size >= COPY_FROM && size <= view_limit(path)
}

/// [`view_prepare`] 的結果。
#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Prepared {
    /// 檔案大小（位元組）。
    size: u64,
    /// 複製過、可以直接用的暫存檔。
    local: Option<String>,
    /// 要先複製（[`view_copy`]）；`false` 而且沒有 `local` 時照原本的方式直接開。
    copy: bool,
}

fn file_meta(path: &Path) -> Result<fs::Metadata, String> {
    let meta = fs::metadata(path).map_err(|e| {
        crate::io::describe(&e, &tr!("無法讀取「{name}」", name = display_name(path)))
    })?;
    if meta.is_file() {
        Ok(meta)
    } else {
        Err(tr!("找不到這個檔案或資料夾（可能已被移動或刪除）"))
    }
}

/// 準備在分頁裡檢視 `path`：回傳大小，以及要直接開、用複製過的暫存檔，還是要先複製。
/// 只看一次檔案的資訊，小檔案不會多花時間。
#[tauri::command]
pub async fn view_prepare(app: AppHandle, path: String) -> Result<Prepared, String> {
    crate::io::blocking(move || {
        let source = authorize_in(&app, Path::new(&path))?;
        let meta = file_meta(&source)?;
        let size = meta.len();
        if !needs_copy(&source, size) {
            return Ok(Prepared {
                size,
                local: None,
                copy: false,
            });
        }
        let local =
            app.state::<ViewCopies>()
                .copies
                .lock()
                .find(&source, size, meta.modified().ok());
        if let Some(dir) = local.as_deref().and_then(Path::parent) {
            app.state::<crate::image_protocol::ImageRoots>().allow(dir);
        }
        Ok(Prepared {
            size,
            copy: local.is_none(),
            local: local.map(|p| p.to_string_lossy().into_owned()),
        })
    })
    .await
}

/// 複製沒有完成的原因。
#[derive(Debug)]
enum CopyError {
    Cancelled,
    Read(std::io::Error),
    Write(std::io::Error),
}

/// 把 `source` 一段一段複製到 `dest`（`dest` 所在的資料夾要已經存在）：每一段之前看一次 `cancel`，
/// 之後用 `progress` 回報已經複製的位元組數。回傳複製了多少。
fn copy_chunked(
    source: &mut impl Read,
    dest: &Path,
    chunk: usize,
    cancel: &AtomicBool,
    mut progress: impl FnMut(u64),
) -> Result<u64, CopyError> {
    let mut out = fs::File::create(dest).map_err(CopyError::Write)?;
    let mut buf = vec![0u8; chunk.max(1)];
    let mut done = 0u64;
    loop {
        if cancel.load(Ordering::Relaxed) {
            return Err(CopyError::Cancelled);
        }
        let n = match source.read(&mut buf) {
            Ok(0) => break,
            Ok(n) => n,
            Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
            Err(e) => return Err(CopyError::Read(e)),
        };
        out.write_all(&buf[..n]).map_err(CopyError::Write)?;
        done += n as u64;
        progress(done);
    }
    out.flush().map_err(CopyError::Write)?;
    Ok(done)
}

/// 把 `source` 複製到 `base` 底下一個新的亂數資料夾，回傳複製好的那一份；取消或失敗時把資料夾刪掉。
fn copy_to(
    base: &Path,
    source: &Path,
    cancel: &AtomicBool,
    progress: impl FnMut(u64, u64),
) -> Result<Copied, String> {
    copy_to_chunked(base, source, CHUNK, cancel, progress)
}

fn copy_to_chunked(
    base: &Path,
    source: &Path,
    chunk: usize,
    cancel: &AtomicBool,
    mut progress: impl FnMut(u64, u64),
) -> Result<Copied, String> {
    let name = display_name(source);
    let unreadable = || tr!("無法讀取「{name}」", name = name);
    let mut file = fs::File::open(source).map_err(|e| crate::io::describe(&e, &unreadable()))?;
    let meta = file
        .metadata()
        .map_err(|e| crate::io::describe(&e, &unreadable()))?;
    let size = meta.len();
    if !meta.is_file() || size > view_limit(source) {
        return Err(tr!("「{name}」太大了，沒辦法在分頁裡檢視", name = name));
    }
    // 存檔的檔名拿掉 Windows 不能用的字元後，還要是同一種檔案（`mdimg:`、`read_office` 看副檔名）。
    let file_name = crate::ado::safe_file_name(&name);
    if is_pdf(Path::new(&file_name)) != is_pdf(source)
        || is_office(Path::new(&file_name)) != is_office(source)
    {
        return Err(tr!("路徑無效"));
    }
    let mut rand = [0u8; 8];
    getrandom::fill(&mut rand).map_err(|e| e.to_string())?;
    let dir = base.join(format!("{:016x}", u64::from_le_bytes(rand)));
    fs::create_dir_all(&dir).map_err(|e| crate::io::describe(&e, &tr!("無法建立暫存資料夾")))?;
    let local = dir.join(file_name);
    match copy_chunked(&mut file, &local, chunk, cancel, |done| {
        progress(done, size)
    }) {
        Ok(_) => Ok(Copied {
            source: source.to_path_buf(),
            // 記的是開始時的大小與時間：複製期間來源被改寫的話，下次開啟會發現不一樣而重新複製。
            size,
            modified: meta.modified().ok(),
            local,
        }),
        Err(e) => {
            let _ = fs::remove_dir_all(&dir);
            Err(match e {
                CopyError::Cancelled => tr!("已取消"),
                CopyError::Read(e) => crate::io::describe(&e, &unreadable()),
                CopyError::Write(e) => crate::io::describe(&e, &tr!("無法寫入檔案")),
            })
        }
    }
}

/// 刪掉用不到的暫存檔（連同它的亂數資料夾）。
fn remove_copies(locals: &[PathBuf]) {
    for dir in locals.iter().filter_map(|p| p.parent()) {
        let _ = fs::remove_dir_all(dir);
    }
}

/// 複製的進度（`view-copy-progress` 事件）。
#[derive(Serialize, Clone)]
struct Progress<'a> {
    id: &'a str,
    done: u64,
    total: u64,
}

/// 把 `path` 複製到本機的暫存資料夾給分頁檢視，回傳暫存檔的位置。`id` 是前端取的編號：進度事件帶著它，
/// [`view_cancel`] 用它取消。`keep` 是還開著分頁的暫存檔（超過上限清理時不刪）。
#[tauri::command]
pub async fn view_copy(
    app: AppHandle,
    path: String,
    id: String,
    keep: Vec<String>,
) -> Result<String, String> {
    let cancel = Arc::new(AtomicBool::new(false));
    app.state::<ViewCopies>()
        .cancels
        .lock()
        .insert(id.clone(), cancel.clone());
    let (app2, id2, flag) = (app.clone(), id.clone(), cancel.clone());
    let result = crate::io::blocking_for(COPY_TIMEOUT, move || {
        let source = authorize_in(&app2, Path::new(&path))?;
        // 每多 1% 才送一次事件。
        let mut last = 0u64;
        let copied = copy_to(&copies_dir(), &source, &flag, |done, total| {
            let percent = (done * 100).checked_div(total).unwrap_or(100);
            if percent != last || done == total {
                last = percent;
                let _ = app2.emit(
                    "view-copy-progress",
                    Progress {
                        id: &id2,
                        done,
                        total,
                    },
                );
            }
        })?;
        let local = copied.local.clone();
        let keep: Vec<PathBuf> = keep.iter().map(PathBuf::from).collect();
        let dropped = app2
            .state::<ViewCopies>()
            .copies
            .lock()
            .add(copied, &keep, MAX_COPIES, MAX_TOTAL);
        remove_copies(&dropped);
        if let Some(dir) = local.parent() {
            app2.state::<crate::image_protocol::ImageRoots>().allow(dir);
        }
        Ok(local.to_string_lossy().into_owned())
    })
    .await;
    // 等太久而放棄時，背景的複製在下一段停下來並刪掉半成品。
    if result.is_err() {
        cancel.store(true, Ordering::Relaxed);
    }
    app.state::<ViewCopies>().cancels.lock().remove(&id);
    result
}

/// 取消進行中的複製（[`view_copy`] 的 `id`）：複製在下一段停下來，刪掉寫到一半的暫存檔。
#[tauri::command]
pub fn view_cancel(app: AppHandle, id: String) {
    if let Some(flag) = app.state::<ViewCopies>().cancels.lock().get(&id) {
        flag.store(true, Ordering::Relaxed);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 測試用的資料夾（每個測試一個）。
    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("md-view-copy-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join("來源")).unwrap();
        fs::create_dir_all(dir.join("暫存")).unwrap();
        dir
    }

    fn entries(dir: &Path) -> usize {
        fs::read_dir(dir).unwrap().count()
    }

    #[test]
    fn copies_in_chunks_and_reports_progress() {
        let dir = scratch("progress");
        let source = dir.join("來源/規格書.pdf");
        let bytes: Vec<u8> = (0..10_000u32).map(|i| (i % 251) as u8).collect();
        fs::write(&source, &bytes).unwrap();
        let mut seen = Vec::new();
        let copied = copy_to_chunked(
            &dir.join("暫存"),
            &source,
            4096,
            &AtomicBool::new(false),
            |done, total| seen.push((done, total)),
        )
        .unwrap();
        assert_eq!(seen, [(4096, 10_000), (8192, 10_000), (10_000, 10_000)]);
        assert_eq!(fs::read(&copied.local).unwrap(), bytes);
        assert_eq!(copied.size, 10_000);
        assert_eq!(copied.source, source);
        assert_eq!(copied.local.file_name().unwrap(), "規格書.pdf");
        // 在暫存資料夾底下一個亂數資料夾裡。
        assert!(is_copy_in(&dir.join("暫存"), &copied.local));
        assert!(!is_copy_in(&dir.join("暫存"), &source));
        assert!(!is_copy_in(&dir.join("暫存"), &dir.join("暫存/沒有.pdf")));
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn cancelling_stops_and_removes_the_partial_copy() {
        let dir = scratch("cancel");
        let source = dir.join("來源/報表.xlsx");
        fs::write(&source, vec![7u8; 10_000]).unwrap();
        let cancel = AtomicBool::new(false);
        let mut chunks = 0;
        let result = copy_to_chunked(&dir.join("暫存"), &source, 1000, &cancel, |_, _| {
            chunks += 1;
            // 複製到第三段時按了取消。
            if chunks == 3 {
                cancel.store(true, Ordering::Relaxed);
            }
        });
        assert_eq!(result, Err("已取消".to_string()));
        assert_eq!(chunks, 3, "取消後不再讀下一段");
        assert_eq!(entries(&dir.join("暫存")), 0, "半成品要刪掉");
        // 一開始就取消：什麼都不讀。
        let result = copy_to_chunked(
            &dir.join("暫存"),
            &source,
            1000,
            &AtomicBool::new(true),
            |_, _| panic!("不該讀取"),
        );
        assert!(result.is_err());
        assert_eq!(entries(&dir.join("暫存")), 0);
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn failures_explain_and_leave_nothing_behind() {
        let dir = scratch("fail");
        let missing = copy_to(
            &dir.join("暫存"),
            &dir.join("來源/沒有.pdf"),
            &AtomicBool::new(false),
            |_, _| {},
        );
        assert!(missing.unwrap_err().contains("無法讀取「沒有.pdf」"));
        assert_eq!(entries(&dir.join("暫存")), 0);
        // 讀到一半斷線：說明原因，刪掉半成品。
        struct Broken(usize);
        impl Read for Broken {
            fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
                self.0 += 1;
                if self.0 > 2 {
                    return Err(std::io::ErrorKind::ConnectionReset.into());
                }
                buf.fill(1);
                Ok(buf.len())
            }
        }
        let dest = dir.join("暫存/半成品.pdf");
        let result = copy_chunked(&mut Broken(0), &dest, 100, &AtomicBool::new(false), |_| {});
        assert!(matches!(result, Err(CopyError::Read(_))));
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn reuses_a_copy_until_the_source_changes() {
        let dir = scratch("cache");
        let source = dir.join("來源/規格書.pdf");
        fs::write(&source, vec![1u8; 5000]).unwrap();
        let meta = fs::metadata(&source).unwrap();
        let mut copies = Copies::default();
        assert_eq!(
            copies.find(&source, meta.len(), meta.modified().ok()),
            None,
            "還沒複製過"
        );
        let first = copy_to(
            &dir.join("暫存"),
            &source,
            &AtomicBool::new(false),
            |_, _| {},
        )
        .unwrap();
        assert!(copies
            .add(first.clone(), &[], MAX_COPIES, MAX_TOTAL)
            .is_empty());
        // 再開一次：直接用那一份。
        assert_eq!(
            copies.find(&source, meta.len(), meta.modified().ok()),
            Some(first.local.clone())
        );
        // 來源改過（大小不同，或大小一樣但修改時間不同）：要重新複製。
        assert_eq!(copies.find(&source, 6000, meta.modified().ok()), None);
        let later = meta.modified().unwrap() + Duration::from_secs(60);
        assert_eq!(copies.find(&source, meta.len(), Some(later)), None);
        // 別的檔案不會用到這一份。
        assert_eq!(
            copies.find(&dir.join("來源/別的.pdf"), meta.len(), meta.modified().ok()),
            None
        );
        // 重新複製後，舊的那一份要刪掉。
        fs::write(&source, vec![2u8; 6000]).unwrap();
        let second = copy_to(
            &dir.join("暫存"),
            &source,
            &AtomicBool::new(false),
            |_, _| {},
        )
        .unwrap();
        let dropped = copies.add(second.clone(), &[], MAX_COPIES, MAX_TOTAL);
        assert_eq!(dropped, std::slice::from_ref(&first.local));
        remove_copies(&dropped);
        assert!(!first.local.exists());
        assert_eq!(entries(&dir.join("暫存")), 1);
        let meta = fs::metadata(&source).unwrap();
        assert_eq!(
            copies.find(&source, meta.len(), meta.modified().ok()),
            Some(second.local.clone())
        );
        // 暫存檔被清掉了：當成沒複製過。
        fs::remove_file(&second.local).unwrap();
        assert_eq!(copies.find(&source, meta.len(), meta.modified().ok()), None);
        assert!(copies.0.is_empty());
        fs::remove_dir_all(&dir).unwrap();
    }

    fn copied(name: &str, size: u64) -> Copied {
        Copied {
            source: PathBuf::from(format!("/產品文件/{name}")),
            size,
            modified: None,
            local: PathBuf::from(format!("/暫存/{name}/{name}")),
        }
    }

    fn locals(copies: &Copies) -> Vec<String> {
        copies
            .0
            .iter()
            .map(|c| c.source.file_name().unwrap().to_string_lossy().into_owned())
            .collect()
    }

    #[test]
    fn drops_the_least_recently_used_copies_over_the_limits() {
        // 數量上限：超過時刪最久沒用的。
        let mut copies = Copies::default();
        assert!(copies.add(copied("a.pdf", 10), &[], 3, 1000).is_empty());
        assert!(copies.add(copied("b.pdf", 10), &[], 3, 1000).is_empty());
        assert!(copies.add(copied("c.pdf", 10), &[], 3, 1000).is_empty());
        let dropped = copies.add(copied("d.pdf", 10), &[], 3, 1000);
        assert_eq!(dropped, [PathBuf::from("/暫存/a.pdf/a.pdf")]);
        assert_eq!(locals(&copies), ["b.pdf", "c.pdf", "d.pdf"]);
        // 總量上限：刪到放得下為止，剛加的那一份不刪（就算它自己就超過）。
        let dropped = copies.add(copied("e.pdf", 995), &[], 3, 1000);
        assert_eq!(dropped.len(), 3);
        assert_eq!(locals(&copies), ["e.pdf"]);
        assert!(copies.add(copied("f.pdf", 5000), &[], 3, 1000).len() == 1);
        assert_eq!(locals(&copies), ["f.pdf"]);
    }

    #[test]
    fn keeps_copies_that_open_tabs_still_show() {
        let mut copies = Copies::default();
        for name in ["a.pdf", "b.pdf", "c.pdf"] {
            copies.add(copied(name, 10), &[], 3, 1000);
        }
        // a 還開著分頁：刪下一個最久沒用的。
        let keep = [PathBuf::from("/暫存/a.pdf/a.pdf")];
        let dropped = copies.add(copied("d.pdf", 10), &keep, 3, 1000);
        assert_eq!(dropped, [PathBuf::from("/暫存/b.pdf/b.pdf")]);
        assert_eq!(locals(&copies), ["a.pdf", "c.pdf", "d.pdf"]);
        // 全部都開著：先超過上限，不刪正在看的。
        let keep: Vec<PathBuf> = copies.0.iter().map(|c| c.local.clone()).collect();
        assert!(copies.add(copied("e.pdf", 10), &keep, 3, 1000).is_empty());
        assert_eq!(copies.0.len(), 4);
    }

    #[test]
    fn only_copies_big_files_within_the_viewer_limits() {
        let pdf = Path::new("/產品文件/規格書.pdf");
        let xlsx = Path::new("/產品文件/報表.xlsx");
        assert!(!needs_copy(pdf, COPY_FROM - 1));
        assert!(needs_copy(pdf, COPY_FROM));
        assert!(needs_copy(pdf, 92 * 1024 * 1024));
        assert!(needs_copy(pdf, 256 * 1024 * 1024));
        // 超過分頁能顯示的上限：不複製，照原本的方式開（顯示原本的錯誤訊息）。
        assert!(!needs_copy(pdf, 256 * 1024 * 1024 + 1));
        assert!(needs_copy(xlsx, 28 * 1024 * 1024));
        assert!(needs_copy(xlsx, 100 * 1024 * 1024));
        assert!(!needs_copy(xlsx, 100 * 1024 * 1024 + 1));
    }

    #[test]
    fn only_authorized_documents_can_be_copied() {
        let dir = scratch("auth");
        let root = dir.join("來源");
        fs::create_dir_all(dir.join("別的")).unwrap();
        fs::write(root.join("規格書.pdf"), b"pdf").unwrap();
        fs::write(root.join("筆記.md"), b"md").unwrap();
        fs::write(dir.join("別的/報表.xlsx"), b"xlsx").unwrap();
        fs::write(dir.join("別的/密碼.txt"), b"secret").unwrap();
        let nobody = |_: &Path| false;
        // 目前資料夾裡的 PDF、Office 文件可以。
        assert!(authorize(Some(&root), &root.join("規格書.pdf"), nobody).is_ok());
        // 資料夾外面的：使用者開過的才行。
        let outside = dir.join("別的/報表.xlsx");
        assert!(authorize(Some(&root), &outside, nobody).is_err());
        assert!(authorize(None, &outside, nobody).is_err());
        assert!(authorize(Some(&root), &outside, |p| p == outside).is_ok());
        // 想用 `..` 跳出去的寫法，就算說是開過的也不行。
        let sneaky = root.join("../別的/報表.xlsx");
        assert!(authorize(Some(&root), &sneaky, |_| true).is_err());
        // 不是 PDF、Office 文件的一律不行（不能拿來讀任意檔案）。
        assert!(authorize(Some(&root), &root.join("筆記.md"), |_| true).is_err());
        assert!(authorize(Some(&root), &dir.join("別的/密碼.txt"), |_| true).is_err());
        // 不存在的檔案。
        assert!(authorize(Some(&root), &root.join("沒有.pdf"), |_| true).is_err());
        fs::remove_dir_all(&dir).unwrap();
    }
}
