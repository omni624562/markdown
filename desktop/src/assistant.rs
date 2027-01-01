//! Claude API 助理（預設關閉，只在私人電腦使用）。
//!
//! - API 金鑰存在 Windows 認證管理員，只在這裡讀取、放進要求的標頭，不會交給網頁。
//! - 送出前原生端自己再檢查一次（不只靠網頁那一端）：設定開啟了「Claude API 助理」、
//!   目前的資料夾是允許 AI 的專案、不是 Azure DevOps 的儲存庫、這個月的費用還沒到上限。
//! - 費用依回傳的 token 數估計，記在設定資料夾的 `assistant-usage.json`（每個月重新計算）。
//! - 回覆以 `assistant-run` 事件串流回傳；修改文件一律由前端的建議卡片讓使用者決定。

use std::collections::{BTreeMap, HashMap};
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, State};

// 批次處理要讀寫整個資料夾：Android 版（直接編譯這個檔案，見 android/src/lib.rs）沒有。
#[cfg(not(omarker_mobile))]
#[path = "assistant_batch.rs"]
pub mod batch;

const API_URL: &str = "https://api.anthropic.com/v1/messages";
const KEY_SERVICE: &str = "oMarker Claude API";
const KEY_ID: &str = "api-key";
/// 沒有設定時的每月上限（美元）。
const DEFAULT_LIMIT: f64 = 10.0;
/// 一次最多送出的字數（避免不小心把超大的檔案整個送出）。
const MAX_INPUT_CHARS: usize = 400_000;

/// 可以選的模型與價格（每百萬 token 的美元）。
struct Model {
    id: &'static str,
    input: f64,
    output: f64,
    cache_read: f64,
    /// 長提示的價格：提示（輸入＋快取）超過這麼多 token 時，輸入、輸出改用這組單價。
    long_prompt: Option<LongPrompt>,
    /// 拒絕回答時改用其他模型重試（伺服器端處理）。
    fallback: bool,
    /// 上網查資料的工具版本（Haiku 只能用基本版）。
    web_search: &'static str,
    /// 讀指定網頁的工具版本（Haiku 用基本版）。
    web_fetch: &'static str,
}

struct LongPrompt {
    over: u64,
    input: f64,
    output: f64,
}

/// 上網查資料：每次搜尋 US$0.01，一次回答最多查幾次。
const SEARCH_USD: f64 = 0.01;
const MAX_SEARCHES: u64 = 5;
/// 讀指定網頁：一次回答最多讀幾頁、每頁最多放進多少 token（很長的網頁只取前面，費用才不會失控）、
/// 一題最多幾個網域。讀網頁本身不另外收費，只算讀進來的內容的 token。
const MAX_FETCHES: u64 = 3;
const MAX_FETCH_TOKENS: u64 = 30_000;
const MAX_FETCH_HOSTS: usize = 5;

const MODELS: [Model; 3] = [
    Model {
        id: "claude-haiku-5-5",
        input: 0.10,
        output: 0.50,
        cache_read: 0.01,
        // 提示超過 10 萬 token 時是 US$0.50／US$2.50。
        long_prompt: Some(LongPrompt {
            over: 100_000,
            input: 0.50,
            output: 2.50,
        }),
        fallback: false,
        web_search: "web_search_20250305",
        web_fetch: "web_fetch_20250910",
    },
    Model {
        id: "claude-sonnet-5-5",
        input: 2.0,
        output: 10.0,
        cache_read: 0.10,
        long_prompt: None,
        fallback: true,
        web_search: "web_search_20260209",
        web_fetch: "web_fetch_20260209",
    },
    Model {
        id: "claude-opus-5-5",
        input: 4.0,
        output: 20.0,
        cache_read: 0.20,
        long_prompt: None,
        fallback: true,
        web_search: "web_search_20260209",
        web_fetch: "web_fetch_20260209",
    },
];

fn model(id: &str) -> Option<&'static Model> {
    MODELS.iter().find(|m| m.id == id)
}

// ---- API 金鑰 ----

/// 不能存進認證管理員的平台：只記在這次開啟期間。
static MEMORY_KEY: Mutex<Option<String>> = Mutex::new(None);

fn key() -> Option<String> {
    crate::secrets::get(KEY_SERVICE, KEY_ID).or_else(|| MEMORY_KEY.lock().clone())
}

/// 金鑰的格式（只檢查看起來像 Anthropic 的金鑰，不連線驗證）。
fn valid_key(key: &str) -> bool {
    key.starts_with("sk-ant-")
        && (20..=300).contains(&key.len())
        && key
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

#[tauri::command]
pub fn assistant_key_status() -> bool {
    key().is_some()
}

#[tauri::command]
pub fn assistant_key_set(key: String) -> Result<(), String> {
    let key = key.trim();
    if !valid_key(key) {
        return Err(tr!("這不是 Claude API 的金鑰（應該以 sk-ant- 開頭）"));
    }
    if !crate::secrets::set(KEY_SERVICE, KEY_ID, key) {
        *MEMORY_KEY.lock() = Some(key.to_string());
    }
    Ok(())
}

#[tauri::command]
pub fn assistant_key_forget(app: AppHandle) {
    crate::secrets::forget_or_warn(&app, KEY_SERVICE, KEY_ID, &tr!("Claude API 金鑰"));
    *MEMORY_KEY.lock() = None;
}

// ---- 用量 ----

/// 存在 `assistant-usage.json` 的用量。`month`／`usd` 是這個月的總額（上限用它判斷）；
/// `days` 是每天的費用（選期間看用量時用），`months` 是已經過完的月份的總額。
/// 舊版只有 `month`／`usd`：升級之前的那幾天沒有每日紀錄，只算在這個月的總額裡。
#[derive(Serialize, Deserialize, Default, Debug, PartialEq, Clone)]
struct Stored {
    month: String,
    usd: f64,
    #[serde(default)]
    days: BTreeMap<String, f64>,
    #[serde(default)]
    months: BTreeMap<String, f64>,
}

/// 每日紀錄留幾天、每月總額留幾個月（舊的刪掉，檔案不會一直變大）。
const KEEP_DAYS: usize = 400;
const KEEP_MONTHS: usize = 36;

impl Stored {
    /// 記上一筆費用。`month`、`day` 是這台電腦現在的月份與日期。換月時把上個月的總額收進 `months`，這個月從 0 開始。
    fn add(&mut self, month: &str, day: &str, usd: f64) {
        if self.month != month {
            if !self.month.is_empty() && self.usd > 0.0 {
                self.months
                    .insert(std::mem::take(&mut self.month), self.usd);
            }
            self.month = month.to_string();
            self.usd = 0.0;
        }
        self.usd += usd;
        *self.days.entry(day.to_string()).or_insert(0.0) += usd;
        while self.days.len() > KEEP_DAYS {
            self.days.pop_first();
        }
        while self.months.len() > KEEP_MONTHS {
            self.months.pop_first();
        }
    }
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Usage {
    month: String,
    usd: f64,
    limit: f64,
}

/// 選期間看用量：每天的費用、過去每個月的總額，和這個月的總額。日期、月份都是這台電腦的時區。
#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct UsageHistory {
    today: String,
    month: String,
    /// 這個月的總額（包含還沒有每日紀錄的部分）。
    usd: f64,
    limit: f64,
    days: Vec<DayUsage>,
    months: Vec<MonthUsage>,
}

#[derive(Serialize, Debug, PartialEq)]
pub struct DayUsage {
    date: String,
    usd: f64,
}

#[derive(Serialize, Debug, PartialEq)]
pub struct MonthUsage {
    month: String,
    usd: f64,
}

fn this_month() -> String {
    chrono::Local::now().format("%Y-%m").to_string()
}

fn today() -> String {
    chrono::Local::now().format("%Y-%m-%d").to_string()
}

fn usage_path(app: &AppHandle) -> Option<PathBuf> {
    app.path()
        .app_config_dir()
        .ok()
        .map(|d| d.join("assistant-usage.json"))
}

/// 這個月已經用掉的費用（換月份時從 0 開始）。
fn used(stored: Option<&Stored>, month: &str) -> f64 {
    stored.filter(|s| s.month == month).map_or(0.0, |s| s.usd)
}

fn read_stored(app: &AppHandle) -> Option<Stored> {
    usage_path(app)
        .and_then(|p| std::fs::read_to_string(p).ok())
        .and_then(|s| serde_json::from_str(&s).ok())
}

fn read_used(app: &AppHandle) -> f64 {
    used(read_stored(app).as_ref(), &this_month())
}

/// 加上這次的費用；回傳這個月的總額。
fn add_used(app: &AppHandle, usd: f64) -> f64 {
    static LOCK: Mutex<()> = Mutex::new(());
    let _guard = LOCK.lock();
    let mut stored = read_stored(app).unwrap_or_default();
    stored.add(&this_month(), &today(), usd);
    if let Some(path) = usage_path(app) {
        if let Some(dir) = path.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        if let Ok(json) = serde_json::to_string(&stored) {
            let _ = crate::files::write_atomic(&path, json.as_bytes());
        }
    }
    stored.usd
}

/// 給畫面的用量紀錄。已經換月但還沒有新的用量時，檔案裡的 `month` 還是上個月：算進過去的月份，這個月是 0。
fn history(stored: Stored, month: String, today: String, limit: f64) -> UsageHistory {
    let mut months = stored.months.clone();
    let usd = used(Some(&stored), &month);
    if stored.month != month && !stored.month.is_empty() && stored.usd > 0.0 {
        months.insert(stored.month.clone(), stored.usd);
    }
    UsageHistory {
        today,
        month,
        usd,
        limit,
        days: stored
            .days
            .into_iter()
            .map(|(date, usd)| DayUsage { date, usd })
            .collect(),
        months: months
            .into_iter()
            .map(|(month, usd)| MonthUsage { month, usd })
            .collect(),
    }
}

/// 設定裡的每月上限（美元）。
fn limit(settings: &serde_json::Value) -> f64 {
    settings["claudeMonthlyLimit"]
        .as_f64()
        .filter(|v| v.is_finite() && *v >= 0.0)
        .map_or(DEFAULT_LIMIT, |v| v.min(1000.0))
}

#[tauri::command]
pub fn assistant_usage(app: AppHandle) -> Usage {
    let settings = crate::settings::read_value(&app).unwrap_or_default();
    Usage {
        month: this_month(),
        usd: read_used(&app),
        limit: limit(&settings),
    }
}

#[tauri::command]
pub fn assistant_usage_history(app: AppHandle) -> UsageHistory {
    let settings = crate::settings::read_value(&app).unwrap_or_default();
    history(
        read_stored(&app).unwrap_or_default(),
        this_month(),
        today(),
        limit(&settings),
    )
}

// ---- 送出前的檢查 ----

/// 遠端 origin 是 Azure DevOps（含公司自己架的 TFS）的儲存庫。
fn is_ado_origin(origin: &str) -> bool {
    let o = origin.to_ascii_lowercase();
    o.contains("dev.azure.com") || o.contains(".visualstudio.com") || o.contains("/_git/")
}

/// 「下載 Wiki」在存下來的資料夾裡留的標記檔：內容是從 Azure DevOps 來的，不送給 Claude API。
pub(crate) const WIKI_MARK: &str = ".omarker-wiki";

/// 資料夾 `dir` 的內容來自 Azure DevOps：所在的儲存庫有任何一個遠端在 Azure DevOps 上（不只 origin），
/// 或它（或上層）是用「下載 Wiki」存下來的。
pub(crate) fn from_ado(dir: &Path) -> bool {
    dir.ancestors().any(|d| d.join(WIKI_MARK).is_file())
        || crate::git::remotes_at(dir).iter().any(|r| is_ado_origin(r))
}

/// `paths` 裡來自 Azure DevOps 的檔案（專案底下可能有別的儲存庫、下載的 Wiki；專案外的檔案也看它自己的儲存庫）。
/// 同一個資料夾只看一次。專案外的網路位置不碰（光是讀取就會連過去）。
pub(crate) fn ado_files(root: Option<&Path>, paths: &[String]) -> Vec<String> {
    let mut seen: HashMap<std::path::PathBuf, bool> = HashMap::new();
    paths
        .iter()
        .filter(|p| {
            let path = Path::new(p.as_str());
            let Some(dir) = path.parent().filter(|_| path.is_absolute()) else {
                return false;
            };
            if crate::io::is_network_path(path) && !root.is_some_and(|r| path.starts_with(r)) {
                return false;
            }
            *seen
                .entry(dir.to_path_buf())
                .or_insert_with(|| from_ado(dir))
        })
        .cloned()
        .collect()
}

/// 要送出的檔案裡有 Azure DevOps 的內容時不送，說明是哪一個。
pub(crate) fn check_files(root: Option<&Path>, paths: &[String]) -> Result<(), String> {
    match ado_files(root, paths).first() {
        Some(p) => Err(tr!(
            "「{name}」來自 Azure DevOps，內容不會送給 AI",
            name = Path::new(p)
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_else(|| p.clone())
        )),
        None => Ok(()),
    }
}

/// 送出前先問哪些檔案來自 Azure DevOps：問整個專案時前端先拿掉它們，其他的照樣可以問。
/// Android 版不分專案，用不到。
#[cfg(not(omarker_mobile))]
#[tauri::command]
pub async fn assistant_ado_files(
    app: AppHandle,
    paths: Vec<String>,
) -> Result<Vec<String>, String> {
    crate::io::blocking(move || {
        let root = app
            .try_state::<crate::workspace::Workspace>()
            .and_then(|w| w.root());
        Ok(ado_files(root.as_deref(), &paths))
    })
    .await
}

fn same_path(a: &str, b: &str) -> bool {
    let norm = |s: &str| {
        let s = s.trim_end_matches(['/', '\\']).replace('\\', "/");
        if cfg!(windows) {
            s.to_lowercase()
        } else {
            s
        }
    };
    norm(a) == norm(b)
}

/// `path` 在清單裡嗎（結尾的斜線、Windows 的大小寫不同也算同一個）？
#[cfg(not(omarker_mobile))]
pub(crate) fn listed(list: &[String], path: &str) -> bool {
    list.iter().any(|p| same_path(p, path))
}

/// 設定與目前的資料夾允許送出嗎？（不允許時回傳原因）
pub(crate) fn check(
    settings: &serde_json::Value,
    root: Option<&Path>,
    ado: bool,
) -> Result<(), String> {
    if settings["claudeApiEnabled"] != true {
        return Err(tr!("請先在設定開啟「Claude API 助理」"));
    }
    check_project(settings, root, ado)
}

/// 目前的資料夾允許送給 AI 嗎（Claude API 與地端模型共用，見 local_model.rs）？不允許時回傳原因。
/// `ado`：資料夾的內容來自 Azure DevOps（見 [`from_ado`]）。
pub(crate) fn check_project(
    settings: &serde_json::Value,
    root: Option<&Path>,
    ado: bool,
) -> Result<(), String> {
    // Android 版沒有專案資料夾：不分專案，開了助理就能用（見 android/src/lib.rs）。
    if cfg!(omarker_mobile) {
        return Ok(());
    }
    let Some(root) = root else {
        return Err(tr!("請先開啟允許 AI 的專案資料夾"));
    };
    if ado {
        return Err(tr!("這是 Azure DevOps 的儲存庫，內容不會送給 AI"));
    }
    let root = crate::files::path_string(root);
    let allowed = settings["assistantProjects"]
        .as_array()
        .is_some_and(|list| {
            list.iter()
                .filter_map(|v| v.as_str())
                .any(|p| same_path(p, &root))
        });
    if !allowed {
        return Err(tr!("這個專案還沒允許使用 AI（設定 → Claude API 助理）"));
    }
    Ok(())
}

// ---- 送出 ----

/// 附在問題裡的圖片（Base64）。
#[derive(Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ChatImage {
    media_type: String,
    data: String,
}

/// 一次最多附幾張圖片、每張多大（Base64 之後；原始檔大約 5 MB）。
const MAX_IMAGES: usize = 4;
const MAX_IMAGE_BASE64: usize = 7_000_000;
const IMAGE_TYPES: [&str; 4] = ["image/png", "image/jpeg", "image/gif", "image/webp"];
/// PDF 也走附件（`images`）這個欄位，送出時是 `document` 區塊。單一 PDF 與整個要求的附件大小上限
/// （Base64 之後；Claude API 一個要求最多 32 MB）。
const PDF_TYPE: &str = "application/pdf";
const MAX_PDF_BASE64: usize = 28_000_000;
const MAX_ATTACHED_BASE64: usize = 30_000_000;

#[derive(Deserialize, Debug)]
pub struct ChatMessage {
    role: String,
    content: String,
    /// 只有使用者的訊息能附圖片或 PDF。
    #[serde(default)]
    images: Vec<ChatImage>,
    /// 目前的文件（一般問答）：送成可以標出處的 `document` 區塊，回答會指出根據的是哪一段。
    #[serde(default)]
    doc: Option<ChatDoc>,
    /// 問整個專案時挑出的筆記：一篇一個可以標出處的 `document` 區塊，標題是筆記在專案裡的位置。
    #[serde(default)]
    notes: Vec<ChatDoc>,
}

#[derive(Deserialize, Clone, Debug)]
pub struct ChatDoc {
    name: String,
    text: String,
}

/// 文件只附在使用者的訊息，內容不能空白。
fn valid_docs(messages: &[ChatMessage]) -> bool {
    messages.iter().all(|m| {
        m.doc
            .iter()
            .chain(&m.notes)
            .all(|d| m.role == "user" && !d.text.trim().is_empty())
    })
}

/// 附件（圖片、PDF）的格式、大小、數量都在範圍內，而且只附在使用者的訊息。
fn valid_images(messages: &[ChatMessage]) -> bool {
    let each = messages.iter().all(|m| {
        m.images.is_empty()
            || (m.role == "user"
                && m.images.len() <= MAX_IMAGES
                && m.images.iter().all(|i| {
                    let max = if i.media_type == PDF_TYPE {
                        MAX_PDF_BASE64
                    } else if IMAGE_TYPES.contains(&i.media_type.as_str()) {
                        MAX_IMAGE_BASE64
                    } else {
                        return false;
                    };
                    !i.data.is_empty()
                        && i.data.len() <= max
                        && i.data.bytes().all(|b| {
                            b.is_ascii_alphanumeric() || b == b'+' || b == b'/' || b == b'='
                        })
                }))
    });
    let total: usize = messages
        .iter()
        .flat_map(|m| &m.images)
        .map(|i| i.data.len())
        .sum();
    each && total <= MAX_ATTACHED_BASE64
}

#[derive(Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct SendRequest {
    model: String,
    system: String,
    messages: Vec<ChatMessage>,
    /// 這一題允許上網查資料（設定也要開著才會生效）。
    #[serde(default)]
    web_search: bool,
    /// 這一題要讀的網頁所在的網域（使用者在問題裡打的網址；設定也要開著才會生效）。
    /// 只允許讀這幾個網域，文件內容裡夾帶的其他網址不會被讀。
    #[serde(default)]
    web_fetch: Vec<String>,
    /// 這一題要深入思考（想得比較仔細；比較慢，思考用掉的輸出也要計費）。
    #[serde(default)]
    deep: bool,
    /// 內容取自哪些檔案（目前的文件、指名的檔案、專案裡找到的）：每一個都要檢查來源。
    #[serde(default)]
    sources: Vec<String>,
}

/// 網域的格式正確（小寫英數、連字號、點，至少有一個點），數量也在範圍內。
fn valid_hosts(hosts: &[String]) -> bool {
    hosts.len() <= MAX_FETCH_HOSTS
        && hosts.iter().all(|h| {
            !h.is_empty()
                && h.len() <= 253
                && h.contains('.')
                && !h.starts_with(['.', '-'])
                && !h.ends_with(['.', '-'])
                && h.bytes()
                    .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'.' || b == b'-')
        })
}

/// 對話要從使用者開始、輪流、以使用者結束，內容不能空白。
fn valid_messages(messages: &[ChatMessage]) -> bool {
    !messages.is_empty()
        && messages.len() % 2 == 1
        && messages.iter().enumerate().all(|(i, m)| {
            m.role == if i % 2 == 0 { "user" } else { "assistant" } && !m.content.trim().is_empty()
        })
}

fn request_body(m: &Model, req: &SendRequest, web: bool, fetch: &[String]) -> serde_json::Value {
    let cite = req
        .messages
        .iter()
        .any(|m| m.doc.is_some() || !m.notes.is_empty());
    let messages: Vec<_> = req
        .messages
        .iter()
        .map(|msg| {
            if msg.images.is_empty() && msg.doc.is_none() && msg.notes.is_empty() {
                return serde_json::json!({ "role": msg.role, "content": msg.content });
            }
            // 圖片、PDF 放在文字前面；PDF 是 `document` 區塊。
            let mut blocks: Vec<_> = msg
                .images
                .iter()
                .map(|i| {
                    let pdf = i.media_type == PDF_TYPE;
                    let mut block = serde_json::json!({
                        "type": if pdf { "document" } else { "image" },
                        "source": { "type": "base64", "media_type": i.media_type, "data": i.data },
                    });
                    // 標出處要嘛每一份文件都開，要嘛都不開（API 的規定）。
                    if pdf && cite {
                        block["citations"] = serde_json::json!({ "enabled": true });
                    }
                    block
                })
                .collect();
            for d in msg.doc.iter().chain(&msg.notes) {
                blocks.push(serde_json::json!({
                    "type": "document",
                    "source": { "type": "text", "media_type": "text/plain", "data": d.text },
                    "title": d.name,
                    "citations": { "enabled": true },
                }));
            }
            blocks.push(serde_json::json!({ "type": "text", "text": msg.content }));
            serde_json::json!({ "role": msg.role, "content": blocks })
        })
        .collect();
    let mut body = serde_json::json!({
        "model": m.id,
        "max_tokens": 16000,
        "stream": true,
        // 同一份文件連續問好幾次時，前面相同的部分從快取讀取（比較便宜）。
        "cache_control": { "type": "ephemeral" },
        // 平常用最省的思考深度；按了「深入思考」的那一題才用高的。
        "output_config": { "effort": if req.deep { "high" } else { "low" } },
        "system": req.system,
        "messages": messages,
    });
    if m.fallback {
        body["fallbacks"] = serde_json::json!("default");
    }
    let mut tools = Vec::new();
    if web {
        tools.push(serde_json::json!(
            { "type": m.web_search, "name": "web_search", "max_uses": MAX_SEARCHES }
        ));
    }
    if !fetch.is_empty() {
        tools.push(serde_json::json!({
            "type": m.web_fetch,
            "name": "web_fetch",
            "max_uses": MAX_FETCHES,
            "max_content_tokens": MAX_FETCH_TOKENS,
            "allowed_domains": fetch,
            // 文件開了標出處，讀進來的網頁也要一起開（要嘛都開、要嘛都不開）。
            "citations": { "enabled": cite },
        }));
    }
    if !tools.is_empty() {
        body["tools"] = serde_json::Value::Array(tools);
    }
    body
}

#[derive(Default, Debug, PartialEq)]
struct Tokens {
    input: u64,
    cache_write: u64,
    cache_read: u64,
    output: u64,
    /// 上網搜尋的次數。
    searches: u64,
}

/// 估計的費用（美元）。寫入快取的部分是一般輸入的 1.25 倍。
fn cost(m: &Model, t: &Tokens) -> f64 {
    let per = |n: u64, price: f64| n as f64 * price / 1_000_000.0;
    let prompt = t.input + t.cache_write + t.cache_read;
    let (input, output) = match &m.long_prompt {
        Some(l) if prompt > l.over => (l.input, l.output),
        _ => (m.input, m.output),
    };
    per(t.input, input)
        + per(t.cache_write, input * 1.25)
        + per(t.cache_read, m.cache_read)
        + per(t.output, output)
        + t.searches as f64 * SEARCH_USD
}

/// 串流裡的一個事件（`data:` 那一行的 JSON）。
#[derive(Debug, PartialEq)]
enum Sse {
    Start {
        model: Option<String>,
        tokens: Tokens,
    },
    Text(String),
    /// 回答引用的網頁。
    Source {
        url: String,
        title: String,
    },
    /// 回答根據的是文件裡的哪一段（文字檔是第幾個字開始，PDF 是第幾頁）。
    Cite(Cite),
    /// 一段回答結束：這一段的出處接在它後面。
    BlockStop,
    Delta {
        /// 最後的輸入 token（上網查、讀網頁讀進來的內容算在這裡；沒有就是 0）。
        input: u64,
        output: u64,
        searches: u64,
        stop: Option<String>,
    },
    Error(String),
    Other,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Cite {
    /// 引用的原文。
    text: String,
    /// 文件的名稱（PDF 沒有）。
    title: Option<String>,
    /// 文字檔：原文從第幾個字開始（找原文時的提示，文件改過就不準）。
    start: Option<u64>,
    /// PDF：第幾頁（從 1 開始）。
    page: Option<u64>,
}

fn parse_sse(data: &str) -> Sse {
    let Ok(v) = serde_json::from_str::<serde_json::Value>(data) else {
        return Sse::Other;
    };
    let n = |v: &serde_json::Value| v.as_u64().unwrap_or(0);
    match v["type"].as_str() {
        Some("message_start") => {
            let u = &v["message"]["usage"];
            Sse::Start {
                model: v["message"]["model"].as_str().map(str::to_string),
                tokens: Tokens {
                    input: n(&u["input_tokens"]),
                    cache_write: n(&u["cache_creation_input_tokens"]),
                    cache_read: n(&u["cache_read_input_tokens"]),
                    output: n(&u["output_tokens"]),
                    searches: 0,
                },
            }
        }
        Some("content_block_delta") if v["delta"]["type"] == "text_delta" => {
            Sse::Text(v["delta"]["text"].as_str().unwrap_or_default().to_string())
        }
        Some("content_block_delta") if v["delta"]["type"] == "citations_delta" => {
            let c = &v["delta"]["citation"];
            match c["url"].as_str() {
                Some(url) if url.starts_with("https://") || url.starts_with("http://") => {
                    Sse::Source {
                        url: url.to_string(),
                        title: c["title"].as_str().unwrap_or(url).to_string(),
                    }
                }
                _ => match (c["type"].as_str(), c["cited_text"].as_str()) {
                    (Some(kind @ ("char_location" | "page_location")), Some(text))
                        if !text.trim().is_empty() =>
                    {
                        Sse::Cite(Cite {
                            text: text.to_string(),
                            title: c["document_title"].as_str().map(str::to_string),
                            start: c["start_char_index"]
                                .as_u64()
                                .filter(|_| kind == "char_location"),
                            page: c["start_page_number"]
                                .as_u64()
                                .filter(|_| kind == "page_location"),
                        })
                    }
                    _ => Sse::Other,
                },
            }
        }
        Some("content_block_stop") => Sse::BlockStop,
        // 讀進來的網頁：列在回答下面的來源裡。
        Some("content_block_start")
            if v["content_block"]["type"] == "web_fetch_tool_result"
                && v["content_block"]["content"]["type"] == "web_fetch_result" =>
        {
            let c = &v["content_block"]["content"];
            match c["url"].as_str() {
                Some(url) if url.starts_with("https://") || url.starts_with("http://") => {
                    Sse::Source {
                        url: url.to_string(),
                        title: c["content"]["title"].as_str().unwrap_or(url).to_string(),
                    }
                }
                _ => Sse::Other,
            }
        }
        Some("message_delta") => Sse::Delta {
            input: n(&v["usage"]["input_tokens"]),
            output: n(&v["usage"]["output_tokens"]),
            searches: n(&v["usage"]["server_tool_use"]["web_search_requests"]),
            stop: v["delta"]["stop_reason"].as_str().map(str::to_string),
        },
        Some("error") => Sse::Error(
            v["error"]["message"]
                .as_str()
                .unwrap_or_default()
                .to_string(),
        ),
        _ => Sse::Other,
    }
}

/// API 回應錯誤時給使用者看的訊息。
fn status_message(status: u16, body: &str) -> String {
    let detail = serde_json::from_str::<serde_json::Value>(body)
        .ok()
        .and_then(|v| v["error"]["message"].as_str().map(str::to_string))
        .unwrap_or_default();
    match status {
        401 => tr!("API 金鑰無效或已經撤銷，請在設定換一把"),
        403 => tr!("這把 API 金鑰沒有使用這個模型的權限"),
        429 => tr!("要求太頻繁或額度用完了，請稍後再試"),
        529 => tr!("Claude 現在太忙，請稍後再試"),
        _ if detail.is_empty() => tr!("Claude API 回應錯誤（{status}）", status = status),
        _ => tr!(
            "Claude API 回應錯誤（{status}）：{detail}",
            status = status,
            detail = detail
        ),
    }
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(tag = "kind", rename_all = "camelCase")]
enum RunEvent {
    Delta {
        id: u64,
        text: String,
    },
    Source {
        id: u64,
        url: String,
        title: String,
    },
    /// 剛剛那一段回答根據的原文。
    Cite {
        id: u64,
        cites: Vec<Cite>,
    },
    #[serde(rename_all = "camelCase")]
    Done {
        id: u64,
        usd: f64,
        month_usd: f64,
        /// 回答被截斷（`max_tokens`）或拒絕（`refusal`）時的原因。
        stop: Option<String>,
    },
    Error {
        id: u64,
        message: String,
    },
}

#[derive(Default)]
pub struct AssistantRuns(Mutex<HashMap<u64, Arc<AtomicBool>>>);

impl AssistantRuns {
    /// 記下一個進行中的回答（「停止」時設成 true）；地端模型（local_model.rs）也用同一份。
    pub(crate) fn start(&self, id: u64) -> Arc<AtomicBool> {
        let cancel = Arc::new(AtomicBool::new(false));
        self.0.lock().insert(id, cancel.clone());
        cancel
    }

    pub(crate) fn finish(&self, id: u64) {
        self.0.lock().remove(&id);
    }
}

/// 送出（或估算）之前的檢查：功能開著、專案允許、內容與附件在範圍內、有金鑰、沒超過每月上限。
/// 回傳模型、金鑰和要送給 Claude API 的要求。
fn prepare(
    app: &AppHandle,
    request: &SendRequest,
) -> Result<(&'static Model, String, serde_json::Value), String> {
    let settings = crate::settings::read_value(app).unwrap_or_default();
    let root = app
        .try_state::<crate::workspace::Workspace>()
        .and_then(|w| w.root());
    check(
        &settings,
        root.as_deref(),
        root.as_deref().is_some_and(from_ado),
    )?;
    check_files(root.as_deref(), &request.sources)?;
    let m = model(&request.model).ok_or_else(|| tr!("不支援這個模型"))?;
    if !valid_messages(&request.messages) {
        return Err(tr!("沒有要送出的內容"));
    }
    if !valid_docs(&request.messages) {
        return Err(tr!("沒有要送出的內容"));
    }
    if !valid_images(&request.messages) {
        return Err(tr!(
            "圖片只能是 PNG、JPEG、GIF 或 WebP，每張不超過 5 MB，一次最多 4 張"
        ));
    }
    let chars = request.system.chars().count()
        + request
            .messages
            .iter()
            .map(|x| {
                x.content.chars().count()
                    + x.doc
                        .iter()
                        .chain(&x.notes)
                        .map(|d| d.text.chars().count())
                        .sum::<usize>()
            })
            .sum::<usize>();
    if chars > MAX_INPUT_CHARS {
        return Err(tr!(
            "內容太長（超過 {max} 字），請改送選取的段落",
            max = MAX_INPUT_CHARS
        ));
    }
    let key = key().ok_or_else(|| tr!("請先在設定輸入 Claude API 金鑰"))?;
    let (spent, cap) = (read_used(app), limit(&settings));
    if spent >= cap {
        return Err(tr!(
            "這個月已經用了 US${spent}，到達上限 US${cap}；可以在設定調高上限",
            spent = format!("{spent:.2}"),
            cap = format!("{cap:.2}")
        ));
    }
    // 上網查資料要設定裡開著、這一題也勾了才會送出搜尋工具。
    let web = request.web_search && settings["claudeWebSearch"] == true;
    // 讀指定網頁也要設定裡開著「允許上網查資料」；網域格式不對就不送。
    if !valid_hosts(&request.web_fetch) {
        return Err(tr!("要讀的網址格式不正確"));
    }
    let fetch: &[String] = if settings["claudeWebSearch"] == true {
        &request.web_fetch
    } else {
        &[]
    };
    Ok((m, key, request_body(m, request, web, fetch)))
}

#[tauri::command]
pub fn assistant_send(
    app: AppHandle,
    id: u64,
    request: SendRequest,
    runs: State<'_, AssistantRuns>,
) -> Result<(), String> {
    let (m, key, body) = prepare(&app, &request)?;
    let body = body.to_string();
    let cancel = runs.start(id);
    std::thread::spawn(move || {
        let event = run(&app, id, m, &key, &body, &cancel);
        let _ = app.emit("assistant-run", event);
        app.state::<AssistantRuns>().finish(id);
    });
    Ok(())
}

/// 這一題準確的輸入 token 數，和照它算出來的輸入費用（回答另計）。
#[derive(Serialize, Debug, PartialEq)]
pub struct Count {
    tokens: u64,
    usd: f64,
}

/// 要給「計算 token」端點的要求：和送出的一樣，但只留它接受的欄位（模型、系統提示、訊息、工具）。
fn count_body(body: &serde_json::Value) -> serde_json::Value {
    let mut out = serde_json::Map::new();
    for key in ["model", "system", "messages", "tools"] {
        if let Some(v) = body.get(key) {
            out.insert(key.to_string(), v.clone());
        }
    }
    serde_json::Value::Object(out)
}

/// 輸入 `tokens` 個 token 的費用（不含回答）。
fn input_cost(m: &Model, tokens: u64) -> f64 {
    cost(
        m,
        &Tokens {
            input: tokens,
            ..Default::default()
        },
    )
}

/// 送出前先問 Claude API 這一題有多少輸入 token（不產生回答、不收費），估出比較準的費用。
/// 內容會送到 Anthropic，所以和送出一樣要先通過所有檢查。
#[tauri::command]
pub async fn assistant_count(app: AppHandle, request: SendRequest) -> Result<Count, String> {
    let (m, key, body) = prepare(&app, &request)?;
    let body = count_body(&body).to_string();
    let tokens = crate::io::blocking(move || -> Result<u64, String> {
        let res = crate::update::agent()
            .post(&format!("{API_URL}/count_tokens"))
            .config()
            .http_status_as_error(false)
            .build()
            .header("x-api-key", &key)
            .header("anthropic-version", "2023-06-01")
            .header("content-type", "application/json")
            .send(body)
            .map_err(|e| tr!("無法連線到 Claude API（{e}）", e = e))?;
        let status = res.status().as_u16();
        let text = res.into_body().read_to_string().unwrap_or_default();
        if status != 200 {
            return Err(status_message(status, &text));
        }
        serde_json::from_str::<serde_json::Value>(&text)
            .ok()
            .and_then(|v| v["input_tokens"].as_u64())
            .ok_or_else(|| tr!("Claude API 沒有回傳 token 數"))
    })
    .await?;
    Ok(Count {
        tokens,
        usd: input_cost(m, tokens),
    })
}

/// 送出並讀取串流；文字一段一段以事件送出，最後回傳結束的事件。
fn run(
    app: &AppHandle,
    id: u64,
    m: &Model,
    key: &str,
    body: &str,
    cancel: &AtomicBool,
) -> RunEvent {
    let mut req = crate::update::agent()
        .post(API_URL)
        .config()
        .http_status_as_error(false)
        .build()
        .header("x-api-key", key)
        .header("anthropic-version", "2023-06-01")
        .header("content-type", "application/json");
    if m.fallback {
        req = req.header("anthropic-beta", "server-side-fallback-2026-07-01");
    }
    let res = match req.send(body) {
        Ok(r) => r,
        Err(e) => {
            return RunEvent::Error {
                id,
                message: tr!("無法連線到 Claude API（{e}）", e = e),
            }
        }
    };
    let status = res.status().as_u16();
    if status != 200 {
        let text = res.into_body().read_to_string().unwrap_or_default();
        return RunEvent::Error {
            id,
            message: status_message(status, &text),
        };
    }
    let mut tokens = Tokens::default();
    let mut served = m;
    let mut stop = None;
    let mut cites = Vec::new();
    let reader = BufReader::new(res.into_body().into_reader());
    for line in reader.lines() {
        if cancel.load(Ordering::Relaxed) {
            break;
        }
        let Ok(line) = line else {
            // 連線中斷之前已經送出的提示、已經產生的回答照樣計費：記進用量，不然會少算。
            add_used(app, cost(served, &tokens));
            return RunEvent::Error {
                id,
                message: tr!("和 Claude API 的連線中斷了"),
            };
        };
        let Some(data) = line.strip_prefix("data:") else {
            continue;
        };
        match parse_sse(data.trim()) {
            Sse::Start {
                model: name,
                tokens: t,
            } => {
                // 拒絕回答而改用其他模型時，依實際的模型計價。
                served = name.as_deref().and_then(model).unwrap_or(m);
                tokens = t;
            }
            Sse::Text(text) if !text.is_empty() => {
                let _ = app.emit("assistant-run", RunEvent::Delta { id, text });
            }
            Sse::Source { url, title } => {
                let _ = app.emit("assistant-run", RunEvent::Source { id, url, title });
            }
            // 出處可能比那一段的文字先到：等那一段結束再送，標記才會接在句子後面。
            Sse::Cite(c) => cites.push(c),
            Sse::BlockStop if !cites.is_empty() => {
                let cites = std::mem::take(&mut cites);
                let _ = app.emit("assistant-run", RunEvent::Cite { id, cites });
            }
            Sse::Delta {
                input,
                output,
                searches,
                stop: s,
            } => {
                tokens.input = tokens.input.max(input);
                tokens.output = tokens.output.max(output);
                tokens.searches = tokens.searches.max(searches);
                if s.is_some() {
                    stop = s;
                }
            }
            Sse::Error(message) => {
                add_used(app, cost(served, &tokens));
                return RunEvent::Error {
                    id,
                    message: tr!("Claude API 回應錯誤：{detail}", detail = message),
                };
            }
            _ => {}
        }
    }
    let usd = cost(served, &tokens);
    let month_usd = add_used(app, usd);
    RunEvent::Done {
        id,
        usd,
        month_usd,
        stop: stop.filter(|s| s == "max_tokens" || s == "refusal" || s == "pause_turn"),
    }
}

#[tauri::command]
pub fn assistant_cancel(id: u64, runs: State<'_, AssistantRuns>) {
    if let Some(flag) = runs.0.lock().remove(&id) {
        flag.store(true, Ordering::Relaxed);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn checks_key_format() {
        assert!(valid_key("sk-ant-api03-abcdefghijklmnop_QRS-tuv"));
        assert!(!valid_key("sk-proj-abcdefghijklmnopqrstuvwxyz"));
        assert!(!valid_key("sk-ant-短"));
        assert!(!valid_key("sk-ant-abc def ghi jkl mno pqr"));
    }

    #[test]
    fn usage_resets_every_month() {
        let s = Stored {
            month: "2026-11".into(),
            usd: 0.42,
            ..Default::default()
        };
        assert_eq!(used(Some(&s), "2026-11"), 0.42);
        assert_eq!(used(Some(&s), "2026-12"), 0.0);
        assert_eq!(used(None, "2026-11"), 0.0);
    }

    #[test]
    fn usage_is_recorded_per_day_and_rolls_over_by_month() {
        // 舊版的檔案只有這個月的總額。
        let mut s: Stored = serde_json::from_str(r#"{"month":"2026-11","usd":1.5}"#).unwrap();
        s.add("2026-11", "2026-11-29", 0.25);
        s.add("2026-11", "2026-11-29", 0.25);
        s.add("2026-11", "2026-11-30", 1.0);
        assert_eq!(s.usd, 3.0);
        assert_eq!(s.days["2026-11-29"], 0.5);
        assert_eq!(s.days["2026-11-30"], 1.0);
        // 換月：上個月的總額收起來，這個月從 0 開始；每日紀錄留著。
        s.add("2026-12", "2026-12-01", 0.1);
        assert_eq!((s.month.as_str(), s.usd), ("2026-12", 0.1));
        assert_eq!(s.months["2026-11"], 3.0);
        assert_eq!(s.days.len(), 3);

        let h = history(s.clone(), "2026-12".into(), "2026-12-01".into(), 10.0);
        assert_eq!(h.usd, 0.1);
        assert_eq!(h.months.len(), 1);
        assert_eq!(h.days.last().unwrap().date, "2026-12-01");
        // 已經換月、還沒有新的用量：檔案裡還是上個月，算進過去的月份。
        let h = history(s, "2027-01".into(), "2027-01-02".into(), 10.0);
        assert_eq!(h.usd, 0.0);
        assert_eq!(
            h.months
                .iter()
                .map(|m| m.month.as_str())
                .collect::<Vec<_>>(),
            ["2026-11", "2026-12"]
        );
    }

    #[test]
    fn old_days_and_months_are_dropped() {
        let mut s = Stored::default();
        for i in 0..(KEEP_DAYS + 20) {
            s.add("2026-11", &format!("day-{i:05}"), 0.01);
        }
        assert_eq!(s.days.len(), KEEP_DAYS);
        assert!(s.days.contains_key(&format!("day-{:05}", KEEP_DAYS + 19)));
        assert!(!s.days.contains_key("day-00000"));
    }

    #[test]
    fn reads_monthly_limit() {
        assert_eq!(limit(&serde_json::json!({})), DEFAULT_LIMIT);
        assert_eq!(limit(&serde_json::json!({ "claudeMonthlyLimit": 3 })), 3.0);
        assert_eq!(
            limit(&serde_json::json!({ "claudeMonthlyLimit": -1 })),
            DEFAULT_LIMIT
        );
        assert_eq!(
            limit(&serde_json::json!({ "claudeMonthlyLimit": 99999 })),
            1000.0
        );
    }

    // Android 版不分專案（見 check），另外在 android/src/lib.rs 測。
    #[cfg(not(omarker_mobile))]
    #[test]
    fn only_allowed_projects_can_send() {
        let root = Path::new("/home/me/筆記");
        let on = serde_json::json!({ "claudeApiEnabled": true, "assistantProjects": ["/home/me/筆記/"] });
        assert!(check(&on, Some(root), false).is_ok());
        // 總開關關閉、沒開資料夾、不在清單裡、是 Azure DevOps 的儲存庫：都不送。
        let off = serde_json::json!({ "assistantProjects": ["/home/me/筆記"] });
        assert!(check(&off, Some(root), false).is_err());
        assert!(check(&on, None, false).is_err());
        assert!(check(&on, Some(Path::new("/home/me/產品")), false).is_err());
        for origin in [
            "https://dev.azure.com/contoso/產品/_git/web",
            "https://contoso.visualstudio.com/產品/_git/web",
            "http://tfs:8080/tfs/DefaultCollection/產品/_git/web",
        ] {
            assert!(is_ado_origin(origin), "{origin}");
        }
        assert!(!is_ado_origin("https://github.com/me/notes.git"));
        assert!(check(&on, Some(root), true).is_err());
    }

    #[cfg(not(omarker_mobile))]
    #[test]
    fn files_from_azure_devops_are_found_by_any_remote_or_the_wiki_mark() {
        let dir = std::env::temp_dir().join(format!("md-ado-files-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let repo = |name: &str, remotes: &[(&str, &str)]| {
            let r = git2::Repository::init(dir.join(name)).unwrap();
            for (n, url) in remotes {
                r.remote(n, url).unwrap();
            }
        };
        let github = ("origin", "https://github.com/me/notes.git");
        repo("筆記", &[github]);
        // 專案底下的另一份副本、遠端不叫 origin 的。
        repo(
            "筆記/web",
            &[("origin", "https://ado.test/c/產品/_git/web")],
        );
        repo(
            "鏡像",
            &[github, ("公司", "https://ado.test/c/產品/_git/docs")],
        );
        std::fs::create_dir_all(dir.join("筆記/規格/安裝")).unwrap();
        std::fs::write(dir.join("筆記/規格").join(WIKI_MARK), "").unwrap();
        let at = |rel: &str| dir.join(rel).to_string_lossy().into_owned();
        let paths = [
            at("筆記/a.md"),
            at("筆記/web/b.md"),
            at("筆記/規格/安裝/c.md"),
            at("鏡像/d.md"),
            "相對/e.md".into(),
        ];
        let root = dir.join("筆記");
        assert_eq!(
            ado_files(Some(&root), &paths),
            [paths[1].clone(), paths[2].clone(), paths[3].clone()]
        );
        assert!(!from_ado(&root) && from_ado(&dir.join("鏡像")));
        assert!(check_files(Some(&root), &paths[..1]).is_ok());
        assert!(check_files(Some(&root), &paths).is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn messages_alternate_and_end_with_the_user() {
        let m = |role: &str, content: &str| ChatMessage {
            role: role.into(),
            content: content.into(),
            images: vec![],
            doc: None,
            notes: vec![],
        };
        assert!(valid_messages(&[m("user", "摘要")]));
        assert!(valid_messages(&[
            m("user", "問"),
            m("assistant", "答"),
            m("user", "再問")
        ]));
        assert!(!valid_messages(&[]));
        assert!(!valid_messages(&[m("assistant", "答")]));
        assert!(!valid_messages(&[m("user", "問"), m("assistant", "答")]));
        assert!(!valid_messages(&[m("user", "  ")]));
    }

    #[test]
    fn builds_the_request() {
        let req = SendRequest {
            sources: vec![],
            model: "claude-sonnet-5-5".into(),
            system: "你是助理".into(),
            messages: vec![ChatMessage {
                role: "user".into(),
                content: "摘要".into(),
                images: vec![],
                doc: None,
                notes: vec![],
            }],
            web_search: false,
            web_fetch: vec![],
            deep: false,
        };
        let body = request_body(model(&req.model).unwrap(), &req, false, &[]);
        assert_eq!(body["model"], "claude-sonnet-5-5");
        assert_eq!(body["stream"], true);
        assert_eq!(body["fallbacks"], "default");
        assert_eq!(body["messages"][0]["content"], "摘要");
        assert!(body.get("thinking").is_none() && body.get("temperature").is_none());
        let haiku = request_body(model("claude-haiku-5-5").unwrap(), &req, false, &[]);
        assert!(haiku.get("fallbacks").is_none());
        // 沒開上網查資料時不送工具；開了依模型用對應的版本，最多查 5 次。
        assert!(body.get("tools").is_none());
        let web = request_body(model(&req.model).unwrap(), &req, true, &[]);
        assert_eq!(web["tools"][0]["type"], "web_search_20260209");
        assert_eq!(web["tools"][0]["max_uses"], 5);
        let haiku = request_body(model("claude-haiku-5-5").unwrap(), &req, true, &[]);
        assert_eq!(haiku["tools"][0]["type"], "web_search_20250305");
    }

    #[test]
    fn sends_images_before_the_text() {
        let img = |t: &str, data: &str| ChatImage {
            media_type: t.into(),
            data: data.into(),
        };
        let msg = |role: &str, images: Vec<ChatImage>| ChatMessage {
            role: role.into(),
            content: "這張圖在講什麼？".into(),
            images,
            doc: None,
            notes: vec![],
        };
        let req = SendRequest {
            sources: vec![],
            model: "claude-haiku-5-5".into(),
            system: String::new(),
            messages: vec![msg("user", vec![img("image/png", "iVBORw0KGgo=")])],
            web_search: false,
            web_fetch: vec![],
            deep: false,
        };
        let body = request_body(model(&req.model).unwrap(), &req, false, &[]);
        let content = &body["messages"][0]["content"];
        assert_eq!(content[0]["type"], "image");
        assert_eq!(content[0]["source"]["media_type"], "image/png");
        assert_eq!(content[0]["source"]["data"], "iVBORw0KGgo=");
        assert_eq!(content[1]["text"], "這張圖在講什麼？");

        assert!(valid_images(&req.messages));
        // 不支援的格式、不是 Base64、助理的訊息附圖、太多張都不行。
        assert!(!valid_images(&[msg(
            "user",
            vec![img("image/svg+xml", "PHN2Zz4=")]
        )]));
        assert!(!valid_images(&[msg(
            "user",
            vec![img("image/png", "<script>")]
        )]));
        assert!(!valid_images(&[msg(
            "assistant",
            vec![img("image/png", "AAAA")]
        )]));
        assert!(!valid_images(&[msg(
            "user",
            (0..5).map(|_| img("image/png", "AAAA")).collect()
        )]));
    }

    #[test]
    fn sends_pdfs_as_document_blocks() {
        let att = |t: &str, data: &str| ChatImage {
            media_type: t.into(),
            data: data.into(),
        };
        let msg = |role: &str, images: Vec<ChatImage>| ChatMessage {
            role: role.into(),
            content: "這份合約的重點？".into(),
            images,
            doc: None,
            notes: vec![],
        };
        let req = SendRequest {
            sources: vec![],
            model: "claude-sonnet-5-5".into(),
            system: String::new(),
            messages: vec![msg(
                "user",
                vec![
                    att("application/pdf", "JVBERi0xLjQ="),
                    att("image/png", "iVBORw0KGgo="),
                ],
            )],
            web_search: false,
            web_fetch: vec![],
            deep: false,
        };
        let body = request_body(model("claude-sonnet-5-5").unwrap(), &req, false, &[]);
        let content = &body["messages"][0]["content"];
        assert_eq!(content[0]["type"], "document");
        assert_eq!(content[0]["source"]["media_type"], "application/pdf");
        assert_eq!(content[0]["source"]["data"], "JVBERi0xLjQ=");
        assert_eq!(content[1]["type"], "image");
        assert_eq!(content[2]["type"], "text");
        assert!(valid_images(&req.messages));
        // PDF 可以比圖片大，但有自己的上限；只能附在使用者的訊息。
        let big = "A".repeat(MAX_IMAGE_BASE64 + 4);
        assert!(valid_images(&[msg(
            "user",
            vec![att("application/pdf", &big)]
        )]));
        assert!(!valid_images(&[msg("user", vec![att("image/png", &big)])]));
        let too_big = "A".repeat(MAX_PDF_BASE64 + 4);
        assert!(!valid_images(&[msg(
            "user",
            vec![att("application/pdf", &too_big)]
        )]));
        assert!(!valid_images(&[msg(
            "assistant",
            vec![att("application/pdf", "JVBERi0xLjQ=")]
        )]));
        // 所有附件加起來也有上限（一個要求最多 32 MB）。
        let half = "A".repeat(MAX_ATTACHED_BASE64 / 2 + 4);
        assert!(!valid_images(&[
            msg("user", vec![att("application/pdf", &half)]),
            msg("user", vec![att("application/pdf", &half)]),
        ]));
    }

    #[test]
    fn estimates_cost() {
        let sonnet = model("claude-sonnet-5-5").unwrap();
        let t = Tokens {
            input: 1_000_000,
            cache_write: 0,
            cache_read: 1_000_000,
            output: 100_000,
            searches: 0,
        };
        assert!((cost(sonnet, &t) - (2.0 + 0.1 + 1.0)).abs() < 1e-9);
        // 每次搜尋 US$0.01。
        let t = Tokens {
            searches: 3,
            ..Default::default()
        };
        assert!((cost(sonnet, &t) - 0.03).abs() < 1e-9);
        let t = Tokens {
            cache_write: 1_000_000,
            ..Default::default()
        };
        assert!((cost(sonnet, &t) - 2.5).abs() < 1e-9);
    }

    #[test]
    fn haiku_long_prompts_cost_more() {
        let haiku = model("claude-haiku-5-5").unwrap();
        // 10 萬 token 以內：US$0.10／US$0.50。
        let short = Tokens {
            input: 100_000,
            output: 1_000_000,
            ..Default::default()
        };
        assert!((cost(haiku, &short) - (0.01 + 0.50)).abs() < 1e-9);
        // 超過 10 萬（輸入加上快取一起算）：US$0.50／US$2.50。
        let long = Tokens {
            input: 60_000,
            cache_read: 50_000,
            output: 1_000_000,
            ..Default::default()
        };
        assert!((cost(haiku, &long) - (0.03 + 0.0005 + 2.50)).abs() < 1e-9);
        // 其他模型沒有長提示的價格。
        let sonnet = model("claude-sonnet-5-5").unwrap();
        let big = Tokens {
            input: 500_000,
            ..Default::default()
        };
        assert!((cost(sonnet, &big) - 1.0).abs() < 1e-9);
    }

    #[test]
    fn parses_the_stream() {
        assert_eq!(
            parse_sse(
                r#"{"type":"message_start","message":{"model":"claude-sonnet-5-5","usage":{"input_tokens":12,"cache_read_input_tokens":3,"output_tokens":1}}}"#
            ),
            Sse::Start {
                model: Some("claude-sonnet-5-5".into()),
                tokens: Tokens {
                    input: 12,
                    cache_write: 0,
                    cache_read: 3,
                    output: 1,
                    searches: 0
                },
            }
        );
        assert_eq!(
            parse_sse(
                r#"{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"你好"}}"#
            ),
            Sse::Text("你好".into())
        );
        // 思考的內容不顯示。
        assert_eq!(
            parse_sse(
                r#"{"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"…"}}"#
            ),
            Sse::Other
        );
        assert_eq!(
            parse_sse(
                r#"{"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":40}}"#
            ),
            Sse::Delta {
                input: 0,
                output: 40,
                searches: 0,
                stop: Some("end_turn".into())
            }
        );
        assert_eq!(
            parse_sse(
                r#"{"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":9,"server_tool_use":{"web_search_requests":2}}}"#
            ),
            Sse::Delta {
                input: 0,
                output: 9,
                searches: 2,
                stop: Some("end_turn".into())
            }
        );
        // 引用的網頁變成來源；不是 http(s) 的網址不收。
        assert_eq!(
            parse_sse(
                r#"{"type":"content_block_delta","index":2,"delta":{"type":"citations_delta","citation":{"type":"web_search_result_location","url":"https://example.com/nas","title":"NAS 備份","cited_text":"…"}}}"#
            ),
            Sse::Source {
                url: "https://example.com/nas".into(),
                title: "NAS 備份".into()
            }
        );
        assert_eq!(
            parse_sse(
                r#"{"type":"content_block_delta","index":2,"delta":{"type":"citations_delta","citation":{"url":"javascript:alert(1)"}}}"#
            ),
            Sse::Other
        );
        assert_eq!(
            parse_sse(
                r#"{"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}"#
            ),
            Sse::Error("Overloaded".into())
        );
        assert_eq!(parse_sse("[DONE]"), Sse::Other);
    }

    #[test]
    fn explains_errors() {
        assert!(status_message(401, "").contains("金鑰"));
        assert!(status_message(400, r#"{"error":{"message":"bad"}}"#).contains("bad"));
    }
    #[test]
    fn web_fetch_is_limited_to_the_hosts_the_user_typed() {
        let req = SendRequest {
            sources: vec![],
            model: "claude-sonnet-5-5".into(),
            system: String::new(),
            messages: vec![ChatMessage {
                role: "user".into(),
                content: "整理 https://example.test/news 的重點".into(),
                images: vec![],
                doc: None,
                notes: vec![],
            }],
            web_search: false,
            web_fetch: vec!["example.test".into()],
            deep: false,
        };
        let hosts = req.web_fetch.clone();
        let body = request_body(model(&req.model).unwrap(), &req, false, &hosts);
        let tool = &body["tools"][0];
        assert_eq!(tool["type"], "web_fetch_20260209");
        assert_eq!(tool["name"], "web_fetch");
        assert_eq!(tool["allowed_domains"], serde_json::json!(["example.test"]));
        assert_eq!(tool["max_uses"], MAX_FETCHES);
        assert_eq!(tool["max_content_tokens"], MAX_FETCH_TOKENS);
        assert_eq!(body["tools"].as_array().unwrap().len(), 1);
        // 和上網查一起用：兩個工具都送；Haiku 用基本版。
        let both = request_body(model("claude-haiku-5-5").unwrap(), &req, true, &hosts);
        assert_eq!(both["tools"][0]["name"], "web_search");
        assert_eq!(both["tools"][1]["type"], "web_fetch_20250910");
        // 沒有要讀的網頁：不送工具。
        assert!(request_body(model(&req.model).unwrap(), &req, false, &[])
            .get("tools")
            .is_none());
    }

    #[test]
    fn fetch_hosts_must_look_like_domains() {
        let h = |list: &[&str]| list.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        assert!(valid_hosts(&h(&[])));
        assert!(valid_hosts(&h(&[
            "example.test",
            "docs.example.test",
            "xn--fiq228c.tw"
        ])));
        for bad in [
            "localhost",
            "Example.test",
            "example.test/path",
            "exa mple.test",
            ".example.test",
            "example.test.",
            "-a.test",
            "a.test:8080",
            "",
        ] {
            assert!(!valid_hosts(&h(&[bad])), "{bad}");
        }
        assert!(!valid_hosts(&h(&[
            "a.test", "b.test", "c.test", "d.test", "e.test", "f.test"
        ])));
    }

    #[test]
    fn fetched_pages_are_sources_and_their_tokens_are_counted() {
        assert_eq!(
            parse_sse(
                r#"{"type":"content_block_start","index":2,"content_block":{"type":"web_fetch_tool_result","tool_use_id":"srvtoolu_1","content":{"type":"web_fetch_result","url":"https://example.test/news","content":{"type":"document","title":"最新消息","source":{"type":"text","media_type":"text/plain","data":"…"}}}}}"#
            ),
            Sse::Source {
                url: "https://example.test/news".into(),
                title: "最新消息".into(),
            }
        );
        // 讀失敗（或網址不是網頁）：不算來源。
        assert_eq!(
            parse_sse(
                r#"{"type":"content_block_start","index":2,"content_block":{"type":"web_fetch_tool_result","tool_use_id":"srvtoolu_1","content":{"type":"web_fetch_tool_result_error","error_code":"url_not_accessible"}}}"#
            ),
            Sse::Other
        );
        // 讀進來的內容算在最後回報的輸入 token 裡。
        assert_eq!(
            parse_sse(
                r#"{"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"input_tokens":25039,"output_tokens":931,"server_tool_use":{"web_fetch_requests":1}}}"#
            ),
            Sse::Delta {
                input: 25039,
                output: 931,
                searches: 0,
                stop: Some("end_turn".into()),
            }
        );
    }
    #[test]
    fn deep_thinking_raises_the_effort_for_that_question() {
        let req = |deep: bool| SendRequest {
            sources: vec![],
            model: "claude-sonnet-5-5".into(),
            system: String::new(),
            messages: vec![ChatMessage {
                role: "user".into(),
                content: "這個方案有什麼風險？".into(),
                images: vec![],
                doc: None,
                notes: vec![],
            }],
            web_search: false,
            web_fetch: vec![],
            deep,
        };
        let m = model("claude-sonnet-5-5").unwrap();
        assert_eq!(
            request_body(m, &req(false), false, &[])["output_config"]["effort"],
            "low"
        );
        assert_eq!(
            request_body(m, &req(true), false, &[])["output_config"]["effort"],
            "high"
        );
        // 三個模型都接受 high；不送 thinking 的設定（由模型自己決定要想多少）。
        for id in ["claude-haiku-5-5", "claude-opus-5-5"] {
            let body = request_body(model(id).unwrap(), &req(true), false, &[]);
            assert_eq!(body["output_config"]["effort"], "high");
            assert!(body.get("thinking").is_none());
        }
    }
    #[test]
    fn counting_sends_only_what_the_endpoint_accepts() {
        let req = SendRequest {
            sources: vec![],
            model: "claude-haiku-5-5".into(),
            system: "你是筆記助理".into(),
            messages: vec![ChatMessage {
                role: "user".into(),
                content: "摘要這份文件".into(),
                images: vec![],
                doc: None,
                notes: vec![],
            }],
            web_search: true,
            web_fetch: vec![],
            deep: true,
        };
        let m = model(&req.model).unwrap();
        let body = count_body(&request_body(m, &req, true, &[]));
        let mut keys: Vec<_> = body.as_object().unwrap().keys().cloned().collect();
        keys.sort();
        assert_eq!(keys, ["messages", "model", "system", "tools"]);
        assert_eq!(body["model"], "claude-haiku-5-5");
        assert_eq!(body["tools"][0]["name"], "web_search");
        // 沒有工具時不送 tools。
        let plain = count_body(&request_body(m, &req, false, &[]));
        assert!(plain.get("tools").is_none());
    }

    #[test]
    fn input_cost_follows_the_models_price() {
        let sonnet = model("claude-sonnet-5-5").unwrap();
        assert!((input_cost(sonnet, 1_000_000) - 2.0).abs() < 1e-9);
        // Haiku 超過 10 萬 token 的提示用較高的單價。
        let haiku = model("claude-haiku-5-5").unwrap();
        assert!((input_cost(haiku, 50_000) - 0.005).abs() < 1e-9);
        assert!((input_cost(haiku, 200_000) - 0.1).abs() < 1e-9);
    }

    #[test]
    fn the_document_is_sent_as_a_citable_block_and_citations_are_all_or_none() {
        let req = |doc: Option<ChatDoc>| SendRequest {
            sources: vec![],
            model: "claude-sonnet-5-5".into(),
            system: String::new(),
            messages: vec![ChatMessage {
                role: "user".into(),
                content: "幾點出發？".into(),
                images: vec![ChatImage {
                    media_type: "application/pdf".into(),
                    data: "JVBERi0xLjQ=".into(),
                }],
                doc,
                notes: vec![],
            }],
            web_search: false,
            web_fetch: vec!["example.test".into()],
            deep: false,
        };
        let m = model("claude-sonnet-5-5").unwrap();
        let with = req(Some(ChatDoc {
            name: "行程.md".into(),
            text: "第一天早上八點出發。".into(),
        }));
        let body = request_body(m, &with, false, &with.web_fetch);
        let content = &body["messages"][0]["content"];
        // PDF、文件、問題；有文件時 PDF 和讀進來的網頁也一起開標出處。
        assert_eq!(content[0]["citations"]["enabled"], true);
        assert_eq!(
            content[1],
            serde_json::json!({
                "type": "document",
                "source": { "type": "text", "media_type": "text/plain", "data": "第一天早上八點出發。" },
                "title": "行程.md",
                "citations": { "enabled": true },
            })
        );
        assert_eq!(content[2]["text"], "幾點出發？");
        assert_eq!(body["tools"][0]["citations"]["enabled"], true);
        assert!(valid_docs(&with.messages));
        // 沒有文件：都不開。
        let without = req(None);
        let body = request_body(m, &without, false, &without.web_fetch);
        assert!(body["messages"][0]["content"][0].get("citations").is_none());
        assert_eq!(body["tools"][0]["citations"]["enabled"], false);
        // 空白的文件、附在助理訊息的文件都不收。
        let mut bad = req(Some(ChatDoc {
            name: "空白.md".into(),
            text: " \n".into(),
        }));
        assert!(!valid_docs(&bad.messages));
        bad.messages[0].doc = Some(ChatDoc {
            name: "行程.md".into(),
            text: "內容".into(),
        });
        bad.messages[0].role = "assistant".into();
        assert!(!valid_docs(&bad.messages));
    }

    #[test]
    fn project_notes_are_sent_as_one_citable_block_each() {
        let note = |name: &str, text: &str| ChatDoc {
            name: name.into(),
            text: text.into(),
        };
        let req = SendRequest {
            sources: vec![],
            model: "claude-sonnet-5-5".into(),
            system: String::new(),
            messages: vec![ChatMessage {
                role: "user".into(),
                content: "NAS 怎麼備份？".into(),
                images: vec![],
                doc: None,
                notes: vec![
                    note("NAS 備份規劃.md", "每晚把照片備份到 NAS。"),
                    note("筆記/電腦清單.md", "桌機一台、NAS 一台。"),
                ],
            }],
            web_search: false,
            web_fetch: vec![],
            deep: false,
        };
        let m = model("claude-sonnet-5-5").unwrap();
        let body = request_body(m, &req, false, &[]);
        let content = &body["messages"][0]["content"];
        assert_eq!(content[0]["type"], "document");
        assert_eq!(content[0]["title"], "NAS 備份規劃.md");
        assert_eq!(content[1]["title"], "筆記/電腦清單.md");
        assert_eq!(content[1]["citations"]["enabled"], true);
        assert_eq!(content[2]["type"], "text");
        assert!(valid_docs(&req.messages));
    }

    #[test]
    fn citations_of_the_document_are_parsed() {
        assert_eq!(
            parse_sse(
                r#"{"type":"content_block_delta","index":1,"delta":{"type":"citations_delta","citation":{"type":"char_location","cited_text":"第一天早上八點出發。","document_index":0,"document_title":"行程.md","start_char_index":12,"end_char_index":22}}}"#
            ),
            Sse::Cite(Cite {
                text: "第一天早上八點出發。".into(),
                title: Some("行程.md".into()),
                start: Some(12),
                page: None,
            })
        );
        assert_eq!(
            parse_sse(
                r#"{"type":"content_block_delta","index":1,"delta":{"type":"citations_delta","citation":{"type":"page_location","cited_text":"租期一年。","document_index":0,"document_title":null,"start_page_number":3,"end_page_number":4}}}"#
            ),
            Sse::Cite(Cite {
                text: "租期一年。".into(),
                title: None,
                start: None,
                page: Some(3),
            })
        );
        // 沒有原文的不算。
        assert_eq!(
            parse_sse(
                r#"{"type":"content_block_delta","index":1,"delta":{"type":"citations_delta","citation":{"type":"char_location","cited_text":"","document_index":0}}}"#
            ),
            Sse::Other
        );
        assert_eq!(
            parse_sse(r#"{"type":"content_block_stop","index":1}"#),
            Sse::BlockStop
        );
        assert_eq!(
            serde_json::to_value(RunEvent::Cite {
                id: 7,
                cites: vec![Cite {
                    text: "租期一年。".into(),
                    title: None,
                    start: None,
                    page: Some(3),
                }],
            })
            .unwrap(),
            serde_json::json!({ "kind": "cite", "id": 7, "cites": [{ "text": "租期一年。", "title": null, "start": null, "page": 3 }] })
        );
    }
}
