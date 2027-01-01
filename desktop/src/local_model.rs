//! 地端模型助理：公司內部架設、和 OpenAI 相容的模型伺服器（vLLM、Ollama、LM Studio 等的
//! `/v1/chat/completions`）。和 Claude API 助理分開設定、分開開關（見 assistant.rs）。
//!
//! - 網址、模型名稱等在設定裡；API 金鑰（選填）存在 Windows 認證管理員。
//! - 送出前和 Claude 一樣檢查：設定開著、目前的資料夾允許 AI、不是 Azure DevOps 的儲存庫
//!   （設定打開「可以讀 Azure DevOps 的內容」時，Azure DevOps 的儲存庫也可以送）。
//! - 估計的大小超過模型的上下文長度就不送，請使用者改送選取的段落。
//! - 回覆以 `assistant-run` 事件串流回傳（和 Claude 一樣的格式，`local: true`、沒有費用）。
//! - 內部網址常不經過公司的 Proxy：設定「不經過 Proxy」時直接連線。

use std::io::{BufRead, BufReader};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, State};

use crate::assistant::AssistantRuns;

// i18n-ignore：認證管理員裡的名稱，不是給使用者看的訊息。
const KEY_SERVICE: &str = "oMarker 地端模型";
const KEY_ID: &str = "api-key";
const DEFAULT_CONTEXT: u64 = 32_768;
const DEFAULT_MAX_TOKENS: u64 = 3_072;
/// 一次最多附幾張圖片、每張多大（Base64 之後）。
const MAX_IMAGES: usize = 4;
const MAX_IMAGE_BASE64: usize = 7_000_000;
const IMAGE_TYPES: [&str; 4] = ["image/png", "image/jpeg", "image/gif", "image/webp"];

// ---- 設定 ----

/// 設定打開「可以讀 Azure DevOps 的內容」：模型伺服器在公司內部，工作項目、Wiki、Azure DevOps 的儲存庫也可以送。
fn ado_allowed(settings: &serde_json::Value) -> bool {
    settings["localModelAdo"] == true
}

/// 設定裡地端模型的部分。
#[derive(Debug, Clone, PartialEq)]
struct Config {
    base: String,
    model: String,
    context: u64,
    max_tokens: u64,
    no_proxy: bool,
    vision: bool,
    instructions: String,
}

/// 網址要是 `http://` 或 `https://` 開頭、沒有空白；結尾的 `/` 拿掉。
fn base_url(url: &str) -> Option<String> {
    let url = url.trim().trim_end_matches('/');
    let rest = url
        .strip_prefix("https://")
        .or_else(|| url.strip_prefix("http://"))?;
    (!rest.is_empty() && url.len() <= 500 && !url.chars().any(char::is_whitespace))
        .then(|| url.to_string())
}

fn number(v: &serde_json::Value, default: u64, range: std::ops::RangeInclusive<u64>) -> u64 {
    v.as_u64().filter(|n| range.contains(n)).unwrap_or(default)
}

fn config(settings: &serde_json::Value) -> Result<Config, String> {
    if settings["localModelEnabled"] != true {
        return Err(tr!("請先在設定開啟「地端模型」"));
    }
    let base = base_url(settings["localModelUrl"].as_str().unwrap_or_default())
        .ok_or_else(|| tr!("請先在設定填好地端模型的網址（http:// 或 https:// 開頭）"))?;
    let model = settings["localModelName"]
        .as_str()
        .unwrap_or_default()
        .trim()
        .to_string();
    if model.is_empty() || model.len() > 200 {
        return Err(tr!("請先在設定填好地端模型的名稱"));
    }
    Ok(Config {
        base,
        model,
        context: number(
            &settings["localModelContext"],
            DEFAULT_CONTEXT,
            1_024..=2_000_000,
        ),
        max_tokens: number(
            &settings["localModelMaxTokens"],
            DEFAULT_MAX_TOKENS,
            64..=200_000,
        ),
        // 沒設定過時不經過 Proxy（內部網址通常不用）。
        no_proxy: settings["localModelNoProxy"] != false,
        vision: settings["localModelVision"] == true,
        instructions: settings["localModelInstructions"]
            .as_str()
            .unwrap_or_default()
            .trim()
            .chars()
            .take(8_000)
            .collect(),
    })
}

// ---- API 金鑰（選填） ----

static MEMORY_KEY: parking_lot::Mutex<Option<String>> = parking_lot::Mutex::new(None);

fn key() -> Option<String> {
    crate::secrets::get(KEY_SERVICE, KEY_ID).or_else(|| MEMORY_KEY.lock().clone())
}

pub fn has_key() -> bool {
    key().is_some()
}

#[tauri::command]
pub fn local_model_key_status() -> bool {
    has_key()
}

#[tauri::command]
pub fn local_model_key_set(key: String) -> Result<(), String> {
    let key = key.trim();
    if key.is_empty()
        || key.len() > 1_000
        || key.chars().any(|c| c.is_whitespace() || c.is_control())
    {
        return Err(tr!("API 金鑰的格式不正確"));
    }
    if !crate::secrets::set(KEY_SERVICE, KEY_ID, key) {
        *MEMORY_KEY.lock() = Some(key.to_string());
    }
    Ok(())
}

#[tauri::command]
pub fn local_model_key_forget(app: AppHandle) {
    crate::secrets::forget_or_warn(&app, KEY_SERVICE, KEY_ID, &tr!("地端模型的 API 金鑰"));
    *MEMORY_KEY.lock() = None;
}

// ---- 連線 ----

/// 地端模型的連線：回應可能很慢（模型在想），等第一個回應最多 10 分鐘；不經過 Proxy 時直接連線。
fn agent(no_proxy: bool) -> ureq::Agent {
    let mut builder = ureq::Agent::config_builder()
        .tls_config(
            ureq::tls::TlsConfig::builder()
                .root_certs(ureq::tls::RootCerts::PlatformVerifier)
                .build(),
        )
        .timeout_connect(Some(Duration::from_secs(15)))
        .timeout_recv_response(Some(Duration::from_secs(600)))
        .http_status_as_error(false)
        .user_agent(concat!("md-editor/", env!("CARGO_PKG_VERSION")));
    if no_proxy {
        builder = builder.proxy(None);
    }
    builder.build().new_agent()
}

/// 網址裡的伺服器（`http://主機:連接埠`，小寫）；格式不對時是空的。
fn server(settings: &serde_json::Value) -> String {
    let base = settings["localModelUrl"].as_str().and_then(base_url);
    let base = base.unwrap_or_default().to_ascii_lowercase();
    let rest = base.find("://").map_or(0, |i| i + 3);
    let end = base[rest..]
        .find(['/', '\\', '?', '#'])
        .map_or(base.len(), |i| rest + i);
    base[..end].to_string()
}

/// 伺服器的主機名稱（去掉 `http://`、帳號與連接埠；IPv6 去掉中括號）。
fn host_of(server: &str) -> &str {
    let rest = server.split_once("://").map_or(server, |(_, r)| r);
    let rest = rest.rsplit_once('@').map_or(rest, |(_, r)| r);
    match rest.strip_prefix('[') {
        Some(v6) => v6.split_once(']').map_or(v6, |(h, _)| h),
        None => rest.split_once(':').map_or(rest, |(h, _)| h),
    }
}

/// 看得出來在區域網路裡的伺服器（本機、私有 IP、沒有網域的電腦名稱）。
/// 有網域的名稱（`llm.contoso.test`）分不出來是公司內部還是網際網路上的，當成不確定。
fn on_local_network(server: &str) -> bool {
    crate::dav::is_private_host(host_of(server))
}

/// 改地端模型的設定時要問的話（沒有就是 `None`）。網頁可能顯示不可信的內容，不能讓它自己改設定就把內容帶走：
/// - 存了 API 金鑰時換到另一台伺服器：之後金鑰和對話都會送到那裡；
/// - 換到一台看不出來在區域網路裡的伺服器，或在這樣的伺服器上打開「讀 Azure DevOps 的內容」：
///   畫面上說內容留在公司裡，要使用者確認這台真的是公司內部的。
pub fn server_question(
    old: &serde_json::Value,
    new: &serde_json::Value,
    has_key: bool,
) -> Option<crate::confirm::Question> {
    let (from, to) = (server(old), server(new));
    if to.is_empty() {
        return None;
    }
    let changed = from != to;
    let ado_on = new["localModelAdo"] == true && old["localModelAdo"] != true;
    if !on_local_network(&to) && (changed || ado_on) {
        return Some(crate::confirm::Question::new(
            tr!("確認地端模型的伺服器"),
            if has_key {
                tr!(
                    "{server} 看起來不在區域網路裡。之後問地端模型的內容（允許時包含 Azure DevOps 的工作項目與 Wiki）和存好的 API 金鑰都會送到這台伺服器。請確認它是公司內部的伺服器。要使用嗎？",
                    server = to
                )
            } else {
                tr!(
                    "{server} 看起來不在區域網路裡。之後問地端模型的內容（允許時包含 Azure DevOps 的工作項目與 Wiki）都會送到這台伺服器。請確認它是公司內部的伺服器。要使用嗎？",
                    server = to
                )
            },
        ));
    }
    if !has_key || !changed {
        return None;
    }
    Some(crate::confirm::Question::new(
        tr!("更換地端模型的伺服器"),
        tr!(
            "之後問地端模型的內容和存好的 API 金鑰都會送到 {server}。要更換嗎？",
            server = to
        ),
    ))
}

fn with_key<B>(req: ureq::RequestBuilder<B>) -> ureq::RequestBuilder<B> {
    match key() {
        Some(k) => req.header("authorization", &format!("Bearer {k}")),
        None => req,
    }
}

/// 伺服器回應錯誤時給使用者看的訊息。
/// 伺服器說這個模型不能收圖片。
fn no_images(detail: &str) -> bool {
    let d = detail.to_ascii_lowercase();
    d.contains("image input is not supported")
        || d.contains("mmproj")
        || d.contains("does not support image")
}

fn status_message(status: u16, body: &str) -> String {
    let detail = serde_json::from_str::<serde_json::Value>(body)
        .ok()
        .and_then(|v| {
            v["error"]["message"]
                .as_str()
                .or_else(|| v["error"].as_str())
                .or_else(|| v["detail"].as_str())
                .map(str::to_string)
        })
        .unwrap_or_else(|| body.trim().chars().take(300).collect());
    match status {
        401 | 403 => tr!(
            "地端模型拒絕了要求（{status}）：請確認 API 金鑰",
            status = status
        ),
        404 => tr!("找不到地端模型的服務（404）：請確認網址（通常以 /v1 結尾）和模型名稱"),
        // llama.cpp 等沒有載入影像模型（mmproj）時不能看圖片：說清楚怎麼辦，不要只丟英文的錯誤。
        _ if no_images(&detail) => {
            tr!("這個地端模型不能看圖片（伺服器沒有載入看圖片的模型）：拿掉附上的圖片再問")
        }
        _ if detail.is_empty() => tr!("地端模型回應錯誤（{status}）", status = status),
        _ => tr!(
            "地端模型回應錯誤（{status}）：{detail}",
            status = status,
            detail = detail
        ),
    }
}

/// 「測試連線」：問伺服器有哪些模型（`/models`）。網址等用設定頁上目前填的值（還沒開啟也能測）。
/// 金鑰只帶給設定裡存的那個網址：網頁傳來別的網址時不帶，金鑰不會被送到別的伺服器。
#[tauri::command]
pub async fn local_model_test(
    app: AppHandle,
    url: String,
    no_proxy: bool,
) -> Result<Vec<String>, String> {
    let base = base_url(&url).ok_or_else(|| tr!("網址要以 http:// 或 https:// 開頭"))?;
    let settings = crate::settings::read_value(&app).unwrap_or_default();
    let saved = settings
        .get("localModelUrl")
        .and_then(|v| v.as_str())
        .and_then(base_url);
    let send_key = saved.as_deref() == Some(base.as_str());
    crate::io::blocking(move || {
        let req = agent(no_proxy).get(&format!("{base}/models"));
        let req = if send_key { with_key(req) } else { req };
        let res = req
            .call()
            .map_err(|e| tr!("無法連線到地端模型（{e}）", e = e))?;
        let status = res.status().as_u16();
        let text = res.into_body().read_to_string().unwrap_or_default();
        if status != 200 {
            return Err(status_message(status, &text));
        }
        Ok(model_ids(&text))
    })
    .await
}

/// `/models` 回傳的模型名稱。
fn model_ids(text: &str) -> Vec<String> {
    serde_json::from_str::<serde_json::Value>(text)
        .ok()
        .and_then(|v| v["data"].as_array().cloned())
        .unwrap_or_default()
        .iter()
        .filter_map(|m| m["id"].as_str().map(str::to_string))
        .take(50)
        .collect()
}

// ---- 送出 ----

#[derive(Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct LocalImage {
    media_type: String,
    data: String,
}

#[derive(Deserialize, Debug)]
pub struct LocalDoc {
    name: String,
    text: String,
}

#[derive(Deserialize, Debug)]
pub struct LocalMessage {
    role: String,
    content: String,
    #[serde(default)]
    images: Vec<LocalImage>,
    #[serde(default)]
    doc: Option<LocalDoc>,
    #[serde(default)]
    notes: Vec<LocalDoc>,
}

#[derive(Deserialize, Debug)]
pub struct LocalRequest {
    system: String,
    messages: Vec<LocalMessage>,
    /// 內容取自哪些檔案（沒有允許讀 Azure DevOps 的內容時，每一個都要檢查來源）。
    #[serde(default)]
    sources: Vec<String>,
    /// 深入思考（vLLM／SGLang 的 `chat_template_kwargs.enable_thinking`）。
    #[serde(default)]
    deep: bool,
}

/// 大約幾個 token：中日韓文字一個字約一個 token，英數約四個字一個 token。
fn estimate_tokens(text: &str) -> u64 {
    let (wide, narrow) = text.chars().fold((0u64, 0u64), |(w, n), c| {
        if (c as u32) >= 0x2E80 {
            (w + 1, n)
        } else {
            (w, n + 1)
        }
    });
    wide + narrow.div_ceil(4)
}

/// 送給模型的說明（不是給使用者看的訊息）。
// i18n-ignore
const LANGUAGE_RULE: &str = "請一律用台灣繁體中文與台灣慣用的詞彙回答，不要用簡體字或中國用語（例如用「程式碼、伺服器、資料庫、設定、網路」，不用「代码、服务器、数据库、配置、网络」）；程式碼、指令、檔名與專有名詞保留英文。";

/// 地端模型也要照台灣的用語回答（和 Continue 等工具的規則一樣），再加上使用者自訂的指示。
fn system_prompt(base: &str, custom: &str) -> String {
    let mut out = base.trim().to_string();
    out.push_str("\n\n");
    out.push_str(LANGUAGE_RULE);
    if !custom.is_empty() {
        out.push_str("\n\n");
        out.push_str(custom);
    }
    out
}

/// 一則訊息的內容：附的文件放在問題前面（地端模型沒有 Claude 的文件區塊，用標籤包起來）。
fn message_text(m: &LocalMessage) -> String {
    let mut text = String::new();
    for d in m.doc.iter().chain(&m.notes) {
        text.push_str(&format!(
            "<document title=\"{}\">\n{}\n</document>\n\n",
            d.name.replace('"', "'"),
            d.text
        ));
    }
    text.push_str(&m.content);
    text
}

fn valid_messages(messages: &[LocalMessage]) -> bool {
    !messages.is_empty()
        && messages.len() % 2 == 1
        && messages.iter().enumerate().all(|(i, m)| {
            m.role == if i % 2 == 0 { "user" } else { "assistant" } && !m.content.trim().is_empty()
        })
}

/// 要送給伺服器的內容；超過上下文長度、附了不能送的檔案時回傳原因。
fn request_body(c: &Config, req: &LocalRequest) -> Result<serde_json::Value, String> {
    if !valid_messages(&req.messages) {
        return Err(tr!("沒有要送出的內容"));
    }
    let images: Vec<&LocalImage> = req.messages.iter().flat_map(|m| &m.images).collect();
    if images
        .iter()
        .any(|i| !IMAGE_TYPES.contains(&i.media_type.as_str()))
    {
        return Err(tr!(
            "地端模型不能讀 PDF：請改用 Claude，或把要問的內容貼成文字"
        ));
    }
    if !images.is_empty() && !c.vision {
        return Err(tr!(
            "這個地端模型沒有設定成能看圖（設定 → 地端模型 → 能看圖）"
        ));
    }
    if req.messages.iter().any(|m| {
        m.images.len() > MAX_IMAGES || m.images.iter().any(|i| i.data.len() > MAX_IMAGE_BASE64)
    }) {
        return Err(tr!(
            "圖片只能是 PNG、JPEG、GIF 或 WebP，每張不超過 5 MB，一次最多 4 張"
        ));
    }
    let system = system_prompt(&req.system, &c.instructions);
    let texts: Vec<String> = req.messages.iter().map(message_text).collect();
    // 深入思考的回答比較長：回覆上限多給三分之一。
    let max_tokens = if req.deep {
        c.max_tokens + c.max_tokens / 3
    } else {
        c.max_tokens
    };
    let tokens = estimate_tokens(&system) + texts.iter().map(|t| estimate_tokens(t)).sum::<u64>();
    if tokens + max_tokens > c.context {
        let room = c.context.saturating_sub(max_tokens);
        return Err(tr!(
            "內容太長：地端模型一次大約只能讀 {room} 個 token，這次大約 {n} 個。請改送選取的段落，或開新的對話",
            room = room,
            n = tokens
        ));
    }
    let mut messages = vec![serde_json::json!({ "role": "system", "content": system })];
    for (m, text) in req.messages.iter().zip(texts) {
        if m.images.is_empty() {
            messages.push(serde_json::json!({ "role": m.role, "content": text }));
        } else {
            let mut parts: Vec<_> = m
                .images
                .iter()
                .map(|i| serde_json::json!({ "type": "image_url", "image_url": { "url": format!("data:{};base64,{}", i.media_type, i.data) } }))
                .collect();
            parts.push(serde_json::json!({ "type": "text", "text": text }));
            messages.push(serde_json::json!({ "role": m.role, "content": parts }));
        }
    }
    Ok(serde_json::json!({
        "model": c.model,
        "messages": messages,
        "stream": true,
        "stream_options": { "include_usage": true },
        "max_tokens": max_tokens,
        "temperature": 0.1,
        "top_p": 0.95,
        // vLLM／SGLang 的慣例：深入思考時讓模型先想再回答；其他伺服器會忽略。
        "chat_template_kwargs": { "enable_thinking": req.deep },
    }))
}

/// 串流裡的一個事件（`data:` 那一行）。
#[derive(Debug, PartialEq)]
enum Chunk {
    Text(String),
    Finish(String),
    Usage { input: u64, output: u64 },
    Error(String),
    Done,
    Other,
}

fn parse_chunk(data: &str) -> Vec<Chunk> {
    if data == "[DONE]" {
        return vec![Chunk::Done];
    }
    let Ok(v) = serde_json::from_str::<serde_json::Value>(data) else {
        return vec![Chunk::Other];
    };
    if let Some(message) = v["error"]["message"]
        .as_str()
        .or_else(|| v["error"].as_str())
    {
        return vec![Chunk::Error(message.to_string())];
    }
    let mut out = Vec::new();
    let choice = &v["choices"][0];
    // 思考的過程（`reasoning_content`）不顯示，只顯示回答。
    if let Some(text) = choice["delta"]["content"]
        .as_str()
        .filter(|s| !s.is_empty())
    {
        out.push(Chunk::Text(text.to_string()));
    }
    if let Some(reason) = choice["finish_reason"].as_str() {
        out.push(Chunk::Finish(reason.to_string()));
    }
    if v["usage"].is_object() {
        out.push(Chunk::Usage {
            input: v["usage"]["prompt_tokens"].as_u64().unwrap_or(0),
            output: v["usage"]["completion_tokens"].as_u64().unwrap_or(0),
        });
    }
    if out.is_empty() {
        out.push(Chunk::Other);
    }
    out
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(tag = "kind", rename_all = "camelCase")]
enum RunEvent {
    Delta {
        id: u64,
        text: String,
    },
    #[serde(rename_all = "camelCase")]
    Done {
        id: u64,
        usd: f64,
        month_usd: f64,
        stop: Option<String>,
        /// 地端模型的回答（沒有費用，不更新 Claude 的用量）。
        local: bool,
        input_tokens: u64,
        output_tokens: u64,
    },
    Error {
        id: u64,
        message: String,
    },
}

#[tauri::command]
pub fn local_model_send(
    app: AppHandle,
    id: u64,
    request: LocalRequest,
    runs: State<'_, AssistantRuns>,
) -> Result<(), String> {
    let settings = crate::settings::read_value(&app).unwrap_or_default();
    let c = config(&settings)?;
    let root = app
        .try_state::<crate::workspace::Workspace>()
        .and_then(|w| w.root());
    // 設定打開「可以讀 Azure DevOps 的內容」時，Azure DevOps 的儲存庫也可以送（模型在公司內部）。
    let ado_ok = ado_allowed(&settings);
    let ado = !ado_ok && root.as_deref().is_some_and(crate::assistant::from_ado);
    crate::assistant::check_project(&settings, root.as_deref(), ado)?;
    if !ado_ok {
        crate::assistant::check_files(root.as_deref(), &request.sources)?;
    }
    let body = request_body(&c, &request)?.to_string();
    let cancel = runs.start(id);
    std::thread::spawn(move || {
        let event = run(&app, id, &c, &body, &cancel);
        let _ = app.emit("assistant-run", event);
        app.state::<AssistantRuns>().finish(id);
    });
    Ok(())
}

fn run(app: &AppHandle, id: u64, c: &Config, body: &str, cancel: &AtomicBool) -> RunEvent {
    let req = with_key(agent(c.no_proxy).post(&format!("{}/chat/completions", c.base)))
        .header("content-type", "application/json");
    let res = match req.send(body) {
        Ok(r) => r,
        Err(e) => {
            return RunEvent::Error {
                id,
                message: tr!("無法連線到地端模型（{e}）", e = e),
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
    let (mut input, mut output, mut stop) = (0, 0, None);
    let reader = BufReader::new(res.into_body().into_reader());
    for line in reader.lines() {
        if cancel.load(Ordering::Relaxed) {
            break;
        }
        let Ok(line) = line else {
            return RunEvent::Error {
                id,
                message: tr!("和地端模型的連線中斷了"),
            };
        };
        let Some(data) = line.strip_prefix("data:") else {
            continue;
        };
        for chunk in parse_chunk(data.trim()) {
            match chunk {
                Chunk::Text(text) => {
                    let _ = app.emit("assistant-run", RunEvent::Delta { id, text });
                }
                // 回答到了上限被截斷：和 Claude 一樣標成 `max_tokens`，畫面上會說明。
                Chunk::Finish(reason) => {
                    stop = (reason == "length").then(|| "max_tokens".to_string())
                }
                Chunk::Usage {
                    input: i,
                    output: o,
                } => (input, output) = (i, o),
                Chunk::Error(message) => {
                    return RunEvent::Error {
                        id,
                        message: tr!("地端模型回應錯誤：{detail}", detail = message),
                    }
                }
                Chunk::Done | Chunk::Other => {}
            }
        }
    }
    RunEvent::Done {
        id,
        usd: 0.0,
        month_usd: 0.0,
        stop,
        local: true,
        input_tokens: input,
        output_tokens: output,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn settings() -> serde_json::Value {
        serde_json::json!({
            "localModelEnabled": true,
            "localModelUrl": "http://llm.test:8000/v1/",
            "localModelName": "demo-model",
        })
    }

    fn msg(role: &str, content: &str) -> LocalMessage {
        LocalMessage {
            role: role.into(),
            content: content.into(),
            images: vec![],
            doc: None,
            notes: vec![],
        }
    }

    #[test]
    fn moving_the_key_to_another_server_is_confirmed() {
        let v = |url: &str| serde_json::json!({ "localModelUrl": url });
        let ask = |a: &str, b: &str| server_question(&v(a), &v(b), true).is_some();
        let old = "http://llm.test:8000/v1";
        // 同一台伺服器（路徑、大小寫、結尾的 / 不同）：不問。
        for same in [old, "http://LLM.test:8000/v1/", "http://llm.test:8000/api"] {
            assert!(!ask(old, same), "{same}");
        }
        for other in [
            "http://llm.test:9000/v1",
            "https://llm.test:8000/v1",
            "http://llm.test:8000@other.test/v1",
            "http://other.test/?http://llm.test:8000/v1",
        ] {
            assert!(ask(old, other), "{other}");
        }
        // 先清空再填別的，一樣要問；清空本身不問。
        assert!(!ask(old, ""));
        assert!(ask("", old));
        // 沒有金鑰、換到區域網路裡的另一台：不問。
        assert!(server_question(&v(old), &v("http://other-box:8000"), false).is_none());
        let q = server_question(&v(old), &v("http://other.test/v1"), true).unwrap();
        assert!(q.message.contains("http://other.test"));
    }

    #[test]
    fn a_server_outside_the_local_network_is_confirmed() {
        let v = |url: &str, ado: bool| serde_json::json!({ "localModelUrl": url, "localModelAdo": ado });
        let ask = |a: (&str, bool), b: (&str, bool)| {
            server_question(&v(a.0, a.1), &v(b.0, b.1), false).map(|q| q.title)
        };
        // 區域網路裡的（本機、私有 IP、沒有網域的電腦名稱）：沒有金鑰就不問。
        for local in [
            "http://localhost:11434/v1",
            "http://192.168.1.20:8000/v1",
            "http://10.0.0.5/v1",
            "http://llm-box:8000/v1",
            "http://[::1]:8000/v1",
        ] {
            assert_eq!(ask(("", false), (local, false)), None, "{local}");
            assert_eq!(ask((local, false), (local, true)), None, "{local}");
        }
        // 看不出來在區域網路裡的：換過去要問；已經在用、沒改就不問。
        for outside in [
            "https://api.example.com/v1",
            "http://llm.contoso.test:8000/v1",
            "http://8.8.8.8/v1",
            "http://user@api.example.com/v1",
        ] {
            assert!(ask(("", false), (outside, false)).is_some(), "{outside}");
            assert_eq!(ask((outside, false), (outside, false)), None, "{outside}");
            // 在這樣的伺服器上打開「讀 Azure DevOps 的內容」也要問；關掉不問。
            assert!(
                ask((outside, false), (outside, true)).is_some(),
                "{outside}"
            );
            assert_eq!(ask((outside, true), (outside, false)), None, "{outside}");
        }
        let q =
            server_question(&v("", false), &v("https://api.example.com/v1", false), true).unwrap();
        assert!(q.message.contains("https://api.example.com") && q.message.contains("API 金鑰"));
        assert_eq!(host_of("http://[fe80::1]:8000"), "fe80::1");
        assert_eq!(host_of("https://llm.test:8443"), "llm.test");
    }

    #[test]
    fn reads_the_settings() {
        let c = config(&settings()).unwrap();
        assert_eq!(c.base, "http://llm.test:8000/v1");
        assert_eq!(
            (c.context, c.max_tokens, c.no_proxy, c.vision),
            (32_768, 3_072, true, false)
        );
        let mut off = settings();
        off["localModelEnabled"] = false.into();
        assert!(config(&off).is_err());
        let mut bad = settings();
        bad["localModelUrl"] = "ftp://llm.test".into();
        assert!(config(&bad).is_err());
        assert_eq!(
            base_url("https://llm.test/v1"),
            Some("https://llm.test/v1".into())
        );
        assert_eq!(base_url("http:// llm.test"), None);
    }

    #[test]
    fn builds_an_openai_compatible_request() {
        let c = config(&settings()).unwrap();
        let mut first = msg("user", "摘要這份文件");
        first.doc = Some(LocalDoc {
            name: "筆記.md".into(),
            text: "王小明的筆記".into(),
        });
        let req = LocalRequest {
            sources: vec![],
            system: "你是助理".into(),
            messages: vec![first],
            deep: true,
        };
        let body = request_body(&c, &req).unwrap();
        assert_eq!(body["model"], "demo-model");
        assert_eq!(body["stream"], true);
        assert_eq!(body["max_tokens"], 4_096);
        assert_eq!(body["chat_template_kwargs"]["enable_thinking"], true);
        assert_eq!(body["messages"][0]["role"], "system");
        assert!(body["messages"][0]["content"]
            .as_str()
            .unwrap()
            .contains("台灣繁體中文"));
        let text = body["messages"][1]["content"].as_str().unwrap();
        assert!(text.starts_with("<document title=\"筆記.md\">\n王小明的筆記\n</document>"));
        assert!(text.ends_with("摘要這份文件"));
    }

    #[test]
    fn refuses_what_the_model_cannot_take() {
        let mut c = config(&settings()).unwrap();
        c.context = 2_000;
        let long = LocalRequest {
            sources: vec![],
            system: String::new(),
            messages: vec![msg("user", &"字".repeat(1_000))],
            deep: false,
        };
        assert!(request_body(&c, &long).unwrap_err().contains("內容太長"));
        let mut with_image = msg("user", "這張圖是什麼");
        with_image.images.push(LocalImage {
            media_type: "image/png".into(),
            data: "AAAA".into(),
        });
        let req = LocalRequest {
            sources: vec![],
            system: String::new(),
            messages: vec![with_image],
            deep: false,
        };
        c.context = 32_768;
        assert!(request_body(&c, &req).is_err());
        c.vision = true;
        let body = request_body(&c, &req).unwrap();
        assert_eq!(
            body["messages"][1]["content"][0]["image_url"]["url"],
            "data:image/png;base64,AAAA"
        );
    }

    #[test]
    fn explains_that_the_model_cannot_see_images() {
        let body = r#"{"error":{"code":500,"message":"image input is not supported - hint: if this is unexpected, you may need to provide the mmproj"}}"#;
        assert!(status_message(500, body).contains("不能看圖片"));
        assert!(!status_message(500, r#"{"error":"busy"}"#).contains("不能看圖片"));
    }

    #[test]
    fn ado_content_needs_the_setting() {
        assert!(!ado_allowed(&serde_json::json!({})));
        assert!(!ado_allowed(&serde_json::json!({ "localModelAdo": "yes" })));
        assert!(ado_allowed(&serde_json::json!({ "localModelAdo": true })));
    }

    #[test]
    fn estimates_tokens() {
        assert_eq!(estimate_tokens("王小明"), 3);
        assert_eq!(estimate_tokens("abcdefgh"), 2);
    }

    #[test]
    fn reads_the_stream() {
        assert_eq!(
            parse_chunk(r#"{"choices":[{"delta":{"content":"你好"},"finish_reason":null}]}"#),
            vec![Chunk::Text("你好".into())]
        );
        assert_eq!(
            parse_chunk(r#"{"choices":[{"delta":{"reasoning_content":"想一下"}}]}"#),
            vec![Chunk::Other]
        );
        assert_eq!(
            parse_chunk(
                r#"{"choices":[{"delta":{},"finish_reason":"length"}],"usage":{"prompt_tokens":10,"completion_tokens":5}}"#
            ),
            vec![
                Chunk::Finish("length".into()),
                Chunk::Usage {
                    input: 10,
                    output: 5
                }
            ]
        );
        assert_eq!(parse_chunk("[DONE]"), vec![Chunk::Done]);
        assert_eq!(
            parse_chunk(r#"{"error":{"message":"overloaded"}}"#),
            vec![Chunk::Error("overloaded".into())]
        );
        assert_eq!(
            model_ids(r#"{"data":[{"id":"demo-model"},{"id":"other"}]}"#),
            vec!["demo-model", "other"]
        );
    }
}
