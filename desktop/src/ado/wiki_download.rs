//! 把 Wiki 頁面下載到電腦：沒有子頁面的一頁存成一個 `.md`；有子頁面的連同底下所有頁面存成一個資料夾
//! （子頁面放在和上層頁面同名的資料夾裡，和 Wiki 的 Git 儲存庫一樣）。
//! 內文用到的附件（`/.attachments/…`，例如貼上的圖片）一起下載，連結改成相對路徑，離線也看得到。

use super::*;
use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::Emitter;

/// 一次最多下載幾頁（再多就該下載整個儲存庫）。
pub(super) const DOWNLOAD_PAGE_LIMIT: usize = 3000;
/// 一個附件最多多大。
const ATTACHMENT_BYTES: u64 = 100 * 1024 * 1024;
/// 很多頁的時候要等比較久。
const DOWNLOAD_TIMEOUT: Duration = Duration::from_secs(1800);

/// 按了「取消」：下載到一半時停下來。
static CANCEL: AtomicBool = AtomicBool::new(false);
/// 這次執行下載到哪些位置（「在檔案總管中顯示」只接受這些）。
static DOWNLOADED: Mutex<Vec<PathBuf>> = Mutex::new(Vec::new());

#[derive(Serialize, Clone)]
struct Progress {
    done: usize,
    total: usize,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WikiDownload {
    /// 存到哪裡：只有一頁時是檔案，有子頁面時是資料夾。
    pub(super) path: String,
    pub(super) pages: usize,
    pub(super) attachments: usize,
    /// 讀不到、沒有存下來的頁面與附件。
    pub(super) failed_pages: usize,
    pub(super) failed_attachments: usize,
}

/// 要下載的一頁：頁面路徑、檔案在儲存庫裡的路徑、存下來的相對路徑（用 `/` 分隔）。
#[derive(Debug, PartialEq, Clone)]
pub(super) struct PlannedPage {
    pub(super) page: String,
    pub(super) git: String,
    pub(super) file: String,
}

/// `dir` 裡還沒用過的名稱（不分大小寫；用過就加「 (2)」「 (3)」…）；回傳相對路徑並記下來。
fn unique(used: &mut HashSet<String>, dir: &str, stem: &str, ext: &str) -> String {
    let mut n = 1;
    loop {
        let name = if n == 1 {
            format!("{stem}{ext}")
        } else {
            format!("{stem} ({n}){ext}")
        };
        let rel = if dir.is_empty() {
            name
        } else {
            format!("{dir}/{name}")
        };
        if used.insert(rel.to_lowercase()) {
            return rel;
        }
        n += 1;
    }
}

/// `root` 這一頁和它底下所有頁面各存成哪個檔案（`files` 是整個 Wiki 的頁面：頁面路徑、儲存庫裡的路徑、內容編號）。
/// `root` 自己放在最上層，子頁面放在旁邊；再下一層放在和上層頁面同名的資料夾裡。
/// 檔名是頁面名稱加 `.md`（名稱本來就以 `.md` 結尾的不再加），Windows 不能用的字元換成 `_`，撞名的加編號。
pub(super) fn plan_download(files: &[(String, String, String)], root: &str) -> Vec<PlannedPage> {
    let root = root.trim_end_matches('/');
    let root_name = root.rsplit('/').next().unwrap_or_default();
    // 先照名稱找（不分大小寫）；找不到再把 `-` 和空白當成一樣（儲存庫的檔名用 `-` 代表空白，有的 Wiki 兩種寫法都有）。
    let pick = |key: &dyn Fn(&str) -> String| {
        let root_key = key(root);
        let under = format!("{root_key}/");
        files
            .iter()
            .filter(|(page, _, _)| {
                let page_key = key(page);
                page_key == root_key || page_key.starts_with(&under)
            })
            .collect::<Vec<_>>()
    };
    let mut picked = pick(&|s| s.to_lowercase());
    if picked.is_empty() {
        picked = pick(&|s| s.to_lowercase().replace('-', " "));
    }
    picked.sort_by(|a, b| a.0.cmp(&b.0));
    let root_chars = root.chars().count();
    let mut used = HashSet::new();
    // 上層頁面（相對於 `root`、小寫）→ 它的資料夾。
    let mut dirs: HashMap<String, String> = HashMap::new();
    picked
        .into_iter()
        .map(|(page, git, _)| {
            let rest: String = page.chars().skip(root_chars).collect();
            let segments: Vec<&str> = if rest.is_empty() {
                vec![root_name]
            } else {
                rest.trim_start_matches('/').split('/').collect()
            };
            let (leaf, parents) = segments.split_last().unwrap_or((&"", &[]));
            let mut dir = String::new();
            let mut key = String::new();
            for seg in parents {
                key = format!("{key}/{}", seg.to_lowercase());
                dir = match dirs.get(&key) {
                    Some(found) => found.clone(),
                    None => {
                        let made = unique(&mut used, &dir, &safe_file_name(seg), "");
                        dirs.insert(key.clone(), made.clone());
                        made
                    }
                };
            }
            let named = leaf.len() > 3
                && leaf
                    .get(leaf.len() - 3..)
                    .is_some_and(|e| e.eq_ignore_ascii_case(".md"));
            let (stem, ext) = if named {
                leaf.split_at(leaf.len() - 3)
            } else {
                (*leaf, ".md")
            };
            PlannedPage {
                page: page.clone(),
                git: git.clone(),
                file: unique(&mut used, &dir, &safe_file_name(stem), ext),
            }
        })
        .collect()
}

/// 內文裡連到 `/.attachments/…` 的地方（圖片、連結、`<img src>`）改成相對路徑 `prefix`（例如 `../.attachments/`）。
/// 回傳改好的內文和用到的附件檔名（已解碼、不重複）。
pub(super) fn relink_attachments(text: &str, prefix: &str) -> (String, Vec<String>) {
    static LINK: std::sync::LazyLock<regex::Regex> = std::sync::LazyLock::new(|| {
        regex::Regex::new(
            // 檔名裡可以有成對的括號（例如「截圖 (1).png」）。
            r#"(?i)(\]\(\s*<?|\]:\s*<?|(?:src|href)\s*=\s*["'])/\.attachments/((?:[^\s()"'<>?#]|\([^\s()"'<>?#]*\))+)"#,
        )
        .expect("regex")
    });
    let mut names: Vec<String> = vec![];
    let out = LINK.replace_all(text, |c: &regex::Captures| {
        let name = crate::dav::decode_percent(&c[2]);
        if !names.contains(&name) {
            names.push(name);
        }
        format!("{}{prefix}{}", &c[1], &c[2])
    });
    (out.into_owned(), names)
}

/// 附件可以照原來的名稱存在 `.attachments` 裡嗎（不含資料夾、Windows 能用的檔名）。
pub(super) fn plain_attachment(name: &str) -> bool {
    !name.is_empty() && !name.starts_with('.') && safe_file_name(name) == name
}

/// 從這一頁（相對路徑 `file`）到最上層 `.attachments/` 的相對路徑。
pub(super) fn attachments_prefix(file: &str) -> String {
    format!("{}.attachments/", "../".repeat(file.matches('/').count()))
}

/// `parent` 裡還沒有的資料夾名稱（`name`、`name (2)`…），建立後回傳。
fn fresh_dir(parent: &Path, name: &str) -> Result<PathBuf, String> {
    for n in 1..1000 {
        let dir = parent.join(if n == 1 {
            name.to_string()
        } else {
            format!("{name} ({n})")
        });
        match fs::create_dir(&dir) {
            Ok(()) => return Ok(dir),
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(crate::io::describe(&e, &tr!("無法建立資料夾"))),
        }
    }
    Err(tr!("無法建立資料夾"))
}

/// 用權杖把儲存庫裡的檔案邊下載邊寫到 `dest`（不跟隨轉址，權杖不會被送到別的地方）。
fn download_file(url: &str, pat: &str, dest: &Path) -> Result<(), String> {
    let mut res = crate::update::agent()
        .get(url)
        .config()
        .max_redirects(0)
        .build()
        .header("Authorization", &basic(pat))
        .call()
        .map_err(|e| e.to_string())?;
    let mime = res
        .headers()
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .unwrap_or_default()
        .to_ascii_lowercase();
    // 權杖不對時，雲端版會回傳登入網頁。
    if mime.starts_with("text/html") {
        return Err(tr!("伺服器的回應不是預期的格式"));
    }
    let mut out = fs::File::create(dest).map_err(|e| e.to_string())?;
    let mut body = res
        .body_mut()
        .with_config()
        .limit(ATTACHMENT_BYTES)
        .reader();
    let copied = std::io::copy(&mut body, &mut out).map(|_| ());
    drop(out);
    copied.map_err(|e| {
        // 下載到一半的不留著。
        let _ = fs::remove_file(dest);
        e.to_string()
    })
}

/// 連到 Wiki 的 Git 儲存庫要用的東西。
pub(super) struct WikiRepo {
    /// `…/_apis/git/repositories/{id}`
    pub(super) base: String,
    /// 程式碼 Wiki 的分支（網址參數，沒有就是空的）。
    pub(super) version: String,
    pub(super) pat: String,
    pub(super) mapped: String,
}

impl WikiRepo {
    fn file_url(&self, git_path: &str) -> String {
        format!(
            "{}/items?path={}&download=true{}&api-version={API_VERSION}",
            self.base,
            encode_segment(git_path),
            self.version
        )
    }

    /// 儲存庫裡所有的檔案（Wiki 所在的資料夾底下）。
    fn list(&self) -> Result<Value, String> {
        let url = format!(
            "{}/items?scopePath={}&recursionLevel=Full{}&api-version={API_VERSION}",
            self.base,
            encode_segment(&self.mapped),
            self.version
        );
        read(
            crate::update::agent()
                .get(&url)
                .header("Authorization", &basic(&self.pat))
                .header("Accept", "application/json")
                .call(),
            &tr!("讀取 Wiki 頁面的內容"),
        )
    }

    /// 附件在儲存庫裡的路徑。
    fn attachment_path(&self, name: &str) -> String {
        format!("{}/.attachments/{name}", self.mapped.trim_end_matches('/'))
    }
}

/// 下載到哪裡。
pub(super) enum Target {
    /// 只有一頁：存成這個檔案（附件放在旁邊的 `.attachments`）。
    File(PathBuf),
    /// 有子頁面：這個資料夾（剛建立的）。
    Folder(PathBuf),
}

impl Target {
    fn page_path(&self, file: &str) -> PathBuf {
        match self {
            Target::File(path) => path.clone(),
            Target::Folder(dir) => file.split('/').fold(dir.clone(), |p, seg| p.join(seg)),
        }
    }

    fn attachments_dir(&self) -> PathBuf {
        match self {
            Target::File(path) => path
                .parent()
                .map(|p| p.join(".attachments"))
                .unwrap_or_else(|| PathBuf::from(".attachments")),
            Target::Folder(dir) => dir.join(".attachments"),
        }
    }

    fn prefix(&self, file: &str) -> String {
        match self {
            Target::File(_) => ".attachments/".into(),
            Target::Folder(_) => attachments_prefix(file),
        }
    }

    fn path(&self) -> &Path {
        match self {
            Target::File(path) | Target::Folder(path) => path,
        }
    }

    /// 取消或全部失敗時：剛建立的資料夾整個拿掉（單一檔案還沒寫就不用）。
    fn discard(&self) {
        if let Target::Folder(dir) = self {
            let _ = fs::remove_dir_all(dir);
        }
    }
}

/// 一次幾個同時下載。
const PARALLEL: usize = 6;

/// 讀每一頁、寫到 `target`，再下載內文用到的附件。按了取消（`cancel`）就停下來，剛建立的資料夾不留著，回傳 None。
pub(super) fn run(
    progress: &dyn Fn(usize, usize),
    cancel: &AtomicBool,
    repo: &WikiRepo,
    plan: &[PlannedPage],
    existing: &HashSet<String>,
    target: &Target,
) -> Result<Option<WikiDownload>, String> {
    let cancelled = || {
        let stop = cancel.load(Ordering::SeqCst);
        if stop {
            target.discard();
        }
        stop
    };
    let mut pages = 0;
    let mut failed_pages = 0;
    let mut first_error: Option<String> = None;
    let mut wanted: Vec<String> = vec![];
    progress(0, plan.len());
    for (index, chunk) in plan.chunks(PARALLEL).enumerate() {
        if cancelled() {
            return Ok(None);
        }
        let texts: Vec<Result<String, String>> = std::thread::scope(|s| {
            let handles: Vec<_> = chunk
                .iter()
                .map(|p| {
                    let url = repo.file_url(&p.git);
                    let pat = &repo.pat;
                    s.spawn(move || super::files::fetch_text(&url, pat))
                })
                .collect();
            handles
                .into_iter()
                .map(|h| h.join().unwrap_or_else(|_| Err(tr!("讀取檔案失敗"))))
                .collect()
        });
        for (p, text) in chunk.iter().zip(texts) {
            let saved = text.and_then(|text| {
                let (text, names) = relink_attachments(&text, &target.prefix(&p.file));
                let path = target.page_path(&p.file);
                if let Some(dir) = path.parent() {
                    fs::create_dir_all(dir)
                        .map_err(|e| crate::io::describe(&e, &tr!("無法建立資料夾")))?;
                }
                crate::files::write_atomic(&path, text.as_bytes())
                    .map_err(|e| crate::io::describe(&e, &tr!("無法寫入檔案")))?;
                mark_downloaded(&path);
                Ok(names)
            });
            match saved {
                Ok(names) => {
                    pages += 1;
                    for name in names {
                        if !wanted.contains(&name) {
                            wanted.push(name);
                        }
                    }
                }
                Err(e) => {
                    failed_pages += 1;
                    first_error.get_or_insert(e);
                }
            }
        }
        progress(
            (index * PARALLEL + chunk.len()).min(plan.len()),
            plan.len() + wanted.len(),
        );
    }
    if pages == 0 {
        target.discard();
        return Err(first_error.unwrap_or_else(|| tr!("讀取檔案失敗")));
    }
    // 留一個標記檔：助理看到就知道這個資料夾的內容來自 Azure DevOps，不送給 Claude API。
    // 寫不進去不影響下載。
    if let Target::Folder(dir) = target {
        let _ = fs::write(
            dir.join(crate::assistant::WIKI_MARK),
            tr!("這個資料夾是用 oMarker 從 Azure DevOps 的 Wiki 下載的，內容不會送給 Claude API。"),
        );
    }
    // 附件：只下載儲存庫裡真的有、檔名單純的（其他的算讀不到）。
    let (found, missing): (Vec<String>, Vec<String>) = wanted
        .into_iter()
        .partition(|name| plain_attachment(name) && existing.contains(&repo.attachment_path(name)));
    let mut attachments = 0;
    let mut failed_attachments = missing.len();
    let total = plan.len() + found.len();
    if !found.is_empty() {
        let dir = target.attachments_dir();
        fs::create_dir_all(&dir).map_err(|e| crate::io::describe(&e, &tr!("無法建立資料夾")))?;
        for (index, chunk) in found.chunks(PARALLEL).enumerate() {
            if cancelled() {
                return Ok(None);
            }
            let results: Vec<bool> = std::thread::scope(|s| {
                let handles: Vec<_> = chunk
                    .iter()
                    .map(|name| {
                        let url = repo.file_url(&repo.attachment_path(name));
                        let dest = dir.join(name);
                        let pat = &repo.pat;
                        s.spawn(move || {
                            let ok = download_file(&url, pat, &dest).is_ok();
                            if ok {
                                mark_downloaded(&dest);
                            }
                            ok
                        })
                    })
                    .collect();
                handles
                    .into_iter()
                    .map(|h| h.join().unwrap_or(false))
                    .collect()
            });
            attachments += results.iter().filter(|ok| **ok).count();
            failed_attachments += results.iter().filter(|ok| !**ok).count();
            progress(
                plan.len() + (index * PARALLEL + chunk.len()).min(found.len()),
                total,
            );
        }
    }
    Ok(Some(WikiDownload {
        path: crate::files::path_string(target.path()),
        pages,
        attachments,
        failed_pages,
        failed_attachments,
    }))
}

/// 把一頁 Wiki（有子頁面時連同底下所有頁面）下載到電腦：先問存在哪裡；選位置時或下載到一半按了取消，回傳 null。
/// 下載時送出 `wiki-download-progress`（做完幾個、總共幾個）。
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn ado_wiki_download(
    app: AppHandle,
    window: Window,
    project_id: String,
    wiki_id: String,
    repository_id: Option<String>,
    mapped_path: Option<String>,
    version: Option<String>,
    path: String,
    into: Option<String>,
) -> Result<Option<WikiDownload>, String> {
    let (a, pat) = require(&app)?;
    // 拖進檔案樹：直接放進專案裡的那個資料夾，不問位置（先確認資料夾在專案裡）。
    let into = match into.filter(|d| !d.is_empty()) {
        Some(dir) => {
            let root = app.state::<crate::workspace::Workspace>().require_root()?;
            Some(crate::workspace::folder_inside(&root, Path::new(&dir))?.0)
        }
        None => None,
    };
    CANCEL.store(false, Ordering::SeqCst);
    let repo_id = repository_id
        .filter(|r| !r.is_empty())
        .unwrap_or_else(|| wiki_id.clone());
    let repo = std::sync::Arc::new(WikiRepo {
        base: format!(
            "{}/{}/_apis/git/repositories/{}",
            a.url,
            encode_segment(&project_id),
            encode_segment(&repo_id)
        ),
        version: version
            .as_deref()
            .filter(|v| !v.is_empty())
            .map(|v| {
                format!(
                    "&versionDescriptor.version={}&versionDescriptor.versionType=branch",
                    encode_segment(v)
                )
            })
            .unwrap_or_default(),
        pat,
        mapped: mapped_path
            .filter(|m| !m.is_empty())
            .unwrap_or_else(|| "/".into()),
    });
    let name = path.rsplit('/').next().unwrap_or_default().to_string();
    let listing = repo.clone();
    let root = path.clone();
    let (plan, existing) = crate::io::blocking_for(TIMEOUT, move || {
        let items = listing.list()?;
        let plan = plan_download(&wiki_page_files(&items, &listing.mapped), &root);
        let existing: HashSet<String> = values(&items)
            .iter()
            .filter_map(|i| str_of(i, "path").map(str::to_string))
            .collect();
        Ok((plan, existing))
    })
    .await?;
    if plan.is_empty() {
        return Err(tr!("「{name}」沒有內容可以下載", name = name));
    }
    if plan.len() > DOWNLOAD_PAGE_LIMIT {
        return Err(tr!(
            "「{name}」底下有 {n} 頁，一次最多下載 {max} 頁；要整個 Wiki 可以用「Azure DevOps：下載儲存庫…」",
            name = name,
            n = plan.len(),
            max = DOWNLOAD_PAGE_LIMIT
        ));
    }
    let single = plan.len() == 1
        && plan[0]
            .page
            .eq_ignore_ascii_case(path.trim_end_matches('/'));
    let target = if let Some(dir) = into {
        // 同名時加編號，不覆寫。
        if single {
            let file = plan[0].file.rsplit('/').next().unwrap_or(&plan[0].file);
            Target::File(dir.join(crate::workspace::free_name(&dir, file, false)?))
        } else {
            let folder = crate::workspace::free_name(&dir, &safe_file_name(&name), true)?;
            Target::Folder(fresh_dir(&dir, &folder)?)
        }
    } else if single {
        crate::pointer::reveal();
        let picked = rfd::AsyncFileDialog::new()
            .set_parent(&window)
            .set_title(tr!("下載到電腦"))
            .set_file_name(&plan[0].file)
            .add_filter("Markdown", &["md"])
            .save_file()
            .await;
        match picked {
            Some(file) => Target::File(file.path().to_path_buf()),
            None => return Ok(None),
        }
    } else {
        crate::pointer::reveal();
        let picked = rfd::AsyncFileDialog::new()
            .set_parent(&window)
            .set_title(tr!(
                "「{name}」和底下的頁面（共 {n} 頁）要下載到哪個資料夾",
                name = name,
                n = plan.len()
            ))
            .pick_folder()
            .await;
        match picked {
            Some(folder) => Target::Folder(fresh_dir(folder.path(), &safe_file_name(&name))?),
            None => return Ok(None),
        }
    };
    let done = crate::io::blocking_for(DOWNLOAD_TIMEOUT, move || {
        let progress = |done: usize, total: usize| {
            let _ = app.emit("wiki-download-progress", Progress { done, total });
        };
        run(&progress, &CANCEL, &repo, &plan, &existing, &target)
    })
    .await?;
    let Some(done) = done else {
        return Ok(None);
    };
    let mut list = DOWNLOADED.lock();
    if list.len() >= 200 {
        list.clear();
    }
    list.push(PathBuf::from(&done.path));
    Ok(Some(done))
}

/// 下載到一半按了「取消」。
#[tauri::command]
pub fn ado_wiki_download_cancel() {
    CANCEL.store(true, Ordering::SeqCst);
}

/// 在檔案總管中顯示剛下載的檔案或資料夾（只接受這次執行下載的位置）。
#[tauri::command]
pub async fn ado_wiki_download_reveal(path: String) -> Result<(), String> {
    let path = PathBuf::from(path);
    if !DOWNLOADED.lock().contains(&path) {
        return Err(tr!("只能顯示剛下載的檔案或資料夾"));
    }
    crate::io::blocking(move || crate::workspace::reveal_path(&path)).await
}
