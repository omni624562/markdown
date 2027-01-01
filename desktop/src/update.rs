//! 自動更新（免安裝版）。
//!
//! 每次 CI 建置都會把流水號編進執行檔（`MD_EDITOR_BUILD`），並在公開的 `latest` Release
//! 附上 `version.json`（流水號、SHA-256、下載網址）。這裡比對流水號，有新版時下載、
//! 核對 SHA-256，再用新檔取代正在執行的 exe（Windows 允許改名執行中的檔案），重新啟動後生效。
//!
//! `version.json` 另外有 Ed25519 簽章（`scripts/sign-update.mjs`，私鑰只在 GitHub Secrets），
//! 用內建的公鑰驗證。只有 SHA-256 時，能改 Release 檔案的人可以連檢查碼一起換掉；有簽章就做不到。
//! 驗證的是 v2 簽章（連說明文字、發佈時間也簽了），並記住看過最新的流水號，
//! 不接受比它舊的更新資訊（拿舊的、簽過的 version.json 讓程式以為沒有新版）。
//!
//! 1.131.1 之後換了簽章金鑰：只驗證新金鑰的簽章（`signatureKey2`），舊金鑰外洩也做不出這一版會接受的更新。
//! 換金鑰的過渡期間，發佈時新舊金鑰各簽一次，還沒更新的舊版本照常用舊金鑰的簽章更新上來。
//!
//! 自己編譯的版本沒有流水號，不會檢查更新，避免把開發中的版本換掉。

use std::io::{Read, Write};
use std::path::PathBuf;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter};

/// 搶先版：main 每次合併後的最新建置。
const MANIFEST_URL: &str =
    "https://github.com/omni624562/markdown/releases/download/latest/version.json";
/// 穩定版：維護者在 GitHub Actions 選定的版本（`.github/workflows/stable.yml`）。
const STABLE_MANIFEST_URL: &str =
    "https://github.com/omni624562/markdown/releases/download/stable/version.json";
/// 只接受從這個網址開頭下載執行檔。
const DOWNLOAD_PREFIX: &str = "https://github.com/omni624562/markdown/releases/download/";
const MAX_SIZE: u64 = 200 * 1024 * 1024;
/// 驗證更新簽章的公鑰（Ed25519，base64）。對應的私鑰是 GitHub `release` 環境的 secret `UPDATE_SIGNING_KEY_2`；
/// `scripts/sign-update.mjs` 簽章前會確認私鑰和這裡的公鑰是一對。
const UPDATE_PUBLIC_KEY: &str = "Mmp8Z/emJG/DNnrO83uvuzBb3TnCPex+bjtKg9WYotk=";

/// 這個執行檔的建置流水號（CI 建置時才有）。
fn build_number() -> Option<u64> {
    option_env!("MD_EDITOR_BUILD").and_then(|s| s.parse().ok())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppVersion {
    version: &'static str,
    build: Option<u64>,
    commit: Option<&'static str>,
    /// 建置日期（CI 建置時才有，例如 2026-10-22）。
    date: Option<&'static str>,
    /// 這個版本能不能自動更新（只有 CI 建置的 Windows 版可以）。
    updatable: bool,
}

pub fn current() -> AppVersion {
    let build = build_number();
    AppVersion {
        version: env!("CARGO_PKG_VERSION"),
        build,
        commit: option_env!("MD_EDITOR_COMMIT").map(|c| &c[..c.len().min(7)]),
        date: option_env!("MD_EDITOR_DATE"),
        updatable: cfg!(windows) && build.is_some(),
    }
}

#[tauri::command]
pub fn app_version() -> AppVersion {
    current()
}

/// `version.json` 的內容。
#[derive(Deserialize, Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Manifest {
    build: u64,
    version: String,
    #[serde(default)]
    commit: String,
    #[serde(default)]
    date: String,
    #[serde(default)]
    notes: String,
    /// CHANGELOG.md 中這一版的完整說明（Markdown），更新視窗列出改了什麼。只用來顯示，不在簽章範圍內。
    #[serde(default)]
    changes: String,
    url: String,
    sha256: String,
    size: u64,
    /// 簽章的時間（ISO 8601），在 v2 簽章範圍內。
    #[serde(default)]
    issued: String,
    /// 舊金鑰的 v1 簽章（base64，`scripts/sign-update.mjs` 的 `signedMessage`），1.62.0 以前的版本驗證這個。
    #[serde(default)]
    signature: String,
    /// 舊金鑰的 v2 簽章（`signed_message_v2`），1.62.0 到 1.131.1 的版本驗證這個。
    #[serde(default, rename = "signatureV2")]
    signature_v2: String,
    /// 新金鑰（`UPDATE_PUBLIC_KEY`）的 v2 簽章，這一版起只驗證這個。
    #[serde(default, rename = "signatureKey2")]
    signature_key2: String,
    /// 壓縮過的執行檔（Brotli），下載量比較小；沒有、或用不了時下載 `url` 的原檔。
    /// 不在簽章範圍內：解開之後的內容一樣要符合簽過的 `size` 與 `sha256`，換掉它拿不到任何好處。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    packed: Option<Packed>,
    /// 最近幾版的說明（新的在前）：一次跳過好幾版時（例如穩定版），更新視窗把目前版本之後的改動合起來列。
    /// 只用來顯示（一律當純文字），不在簽章範圍內：舊版程式的簽章內容不能改。
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    history: Vec<VersionNotes>,
}

/// 一版的說明（CHANGELOG.md 裡那一版的內容）。
#[derive(Deserialize, Serialize, Clone, Debug, PartialEq)]
pub struct VersionNotes {
    version: String,
    notes: String,
}

/// 壓縮過的執行檔在哪裡、多大。
#[derive(Deserialize, Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Packed {
    url: String,
    /// 壓縮檔的大小（位元組）：下載進度與更新視窗上的「下載多大」用。
    size: u64,
}

impl Manifest {
    /// v2 的簽章內容；要和 `scripts/sign-update.mjs` 的 `signedMessageV2` 完全一致。
    /// 說明文字可能很長、有換行，簽的是它們的 SHA-256。
    fn signed_message_v2(&self) -> String {
        format!(
            "md-editor-update/v2\n{}\n{}\n{}\n{}\n{}\n{}\n{}\n{}\n{}\n{}",
            self.build,
            self.version,
            self.url,
            self.sha256.to_ascii_lowercase(),
            self.size,
            self.issued,
            self.commit,
            self.date,
            hex(&Sha256::digest(self.notes.as_bytes())),
            hex(&Sha256::digest(self.changes.as_bytes())),
        )
    }

    fn verify_signature(&self, public_key: &str) -> Result<(), String> {
        use base64::Engine;
        let b64 = base64::engine::general_purpose::STANDARD;
        let key = b64.decode(public_key).map_err(|e| e.to_string())?;
        let sig = b64
            .decode(self.signature_key2.trim())
            .ok()
            .filter(|s| !s.is_empty())
            .ok_or_else(|| tr!("更新資訊沒有正確的簽章，已取消更新"))?;
        ring::signature::UnparsedPublicKey::new(&ring::signature::ED25519, key)
            .verify(self.signed_message_v2().as_bytes(), &sig)
            .map_err(|_| tr!("更新資訊的簽章不符，可能被竄改，已取消更新"))
    }

    fn validate(&self) -> Result<(), String> {
        self.check_fields()?;
        self.verify_signature(UPDATE_PUBLIC_KEY)
    }

    /// 可以用的壓縮檔：網址在同一個下載位置、是 `.br`，而且真的比原檔小。不符合的當成沒有（下載原檔）。
    fn usable_packed(&self) -> Option<&Packed> {
        self.packed.as_ref().filter(|p| {
            p.url.starts_with(DOWNLOAD_PREFIX)
                && p.url.ends_with(".br")
                && p.size > 0
                && p.size < self.size
        })
    }

    fn check_fields(&self) -> Result<(), String> {
        if !self.url.starts_with(DOWNLOAD_PREFIX) {
            return Err(tr!("更新資訊中的下載網址不正確"));
        }
        if self.sha256.len() != 64 || !self.sha256.chars().all(|c| c.is_ascii_hexdigit()) {
            return Err(tr!("更新資訊中的檢查碼格式不正確"));
        }
        if self.size == 0 || self.size > MAX_SIZE {
            return Err(tr!("更新資訊中的檔案大小不正確"));
        }
        Ok(())
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CheckResult {
    current: AppVersion,
    /// 有比較新的版本時才有值。
    latest: Option<Manifest>,
    /// 實際跟的更新管道（"stable"／"early"）：選了穩定版但還沒有穩定版時是 "early"。
    /// 自行編譯的版本不檢查，沒有值。
    channel: Option<&'static str>,
    /// 那個管道目前的版本號（設定頁說明「目前的穩定版是 …」）。
    channel_version: Option<String>,
}

/// 共用的 HTTP 連線（GitHub、Azure DevOps、更新）：連線可以重複使用，
/// 不必每次重新 TLS 交握、重新載入系統憑證。
static AGENT: std::sync::LazyLock<ureq::Agent> = std::sync::LazyLock::new(|| {
    ureq::Agent::config_builder()
        // 使用系統的憑證（公司網路常有自己的憑證）與系統的 Proxy 設定。
        .tls_config(
            ureq::tls::TlsConfig::builder()
                .root_certs(ureq::tls::RootCerts::PlatformVerifier)
                .build(),
        )
        .timeout_connect(Some(Duration::from_secs(15)))
        // 伺服器一直不回應時不要永遠等：等回應最多 60 秒，下載內容（例如新版程式）最多 30 分鐘。
        .timeout_recv_response(Some(Duration::from_secs(60)))
        .timeout_recv_body(Some(Duration::from_secs(30 * 60)))
        .user_agent(concat!("md-editor/", env!("CARGO_PKG_VERSION")))
        .build()
        .new_agent()
});

pub(crate) fn agent() -> ureq::Agent {
    AGENT.clone()
}

/// GET，自己處理轉址（GitHub 的下載會轉到另一個網域）。
/// ureq 自動轉址在部分 Proxy 環境下會讀錯回應，所以逐一處理，並只允許轉到 HTTPS。
fn get(
    url: &str,
    timeout: Option<Duration>,
) -> Result<ureq::http::Response<ureq::Body>, ureq::Error> {
    let agent = agent();
    let mut url = url.to_string();
    for _ in 0..5 {
        let mut res = agent
            .get(&url)
            .config()
            .max_redirects(0)
            .timeout_global(timeout)
            .build()
            .call()?;
        if !res.status().is_redirection() {
            return Ok(res);
        }
        let next = res
            .headers()
            .get("location")
            .and_then(|v| v.to_str().ok())
            .filter(|l| l.starts_with("https://"))
            .map(str::to_string)
            .ok_or_else(|| ureq::Error::BadUri(tr!("轉址的網址不正確")))?;
        // 讀完轉址回應的內容，連線才能重複使用。
        let _ = res.body_mut().read_to_string();
        url = next;
    }
    Err(ureq::Error::TooManyRedirects)
}

/// 開始下載 `url`，回傳內容的讀取器。Windows 上 ureq 連不上（例如公司的 Proxy 用自動設定指令碼，
/// 或要用 Windows 帳號驗證）時，改用 WinHTTP 再試一次。
/// Windows：先用 WinHTTP——和瀏覽器同一套 Proxy 設定（自動設定指令碼 PAC、WPAD）與 Windows 帳號驗證。
/// 公司網路上 ureq 看不懂 PAC，會直接連 GitHub，常常很慢或要等到逾時；WinHTTP 不行時才改用 ureq。
#[cfg(windows)]
fn open(url: &str, timeout: Option<Duration>) -> Result<Box<dyn Read>, Failed> {
    // 下載執行檔時沒有整體的時間限制，WinHTTP 的逾時是每一次連線、讀取的等待時間。
    let wait = timeout.unwrap_or(Duration::from_secs(60));
    let agent = concat!("md-editor/", env!("CARGO_PKG_VERSION"));
    let first = match crate::winhttp::get(url, wait, agent) {
        Ok(r) => return Ok(Box::new(r)),
        Err(e) => e,
    };
    get(url, timeout)
        .map(|res| Box::new(res.into_body().into_reader()) as Box<dyn Read>)
        .map_err(|e| Failed {
            // 兩種連線方式有一種真的收到 404 就算。
            not_found: is_404(&e) || first == crate::winhttp::status_error(404),
            message: tr!("{e}（另一種連線方式的錯誤：{first}）", e = e, first = first),
        })
}

#[cfg(not(windows))]
fn open(url: &str, timeout: Option<Duration>) -> Result<Box<dyn Read>, Failed> {
    get(url, timeout)
        .map(|res| Box::new(res.into_body().into_reader()) as Box<dyn Read>)
        .map_err(|e| Failed {
            not_found: is_404(&e),
            message: e.to_string(),
        })
}

/// 下載不到：`not_found` 是伺服器明確回應 404（沒有這個 Release），不從錯誤文字猜——
/// 別的錯誤剛好寫著「404」時，不能因此從穩定版換到搶先版。
#[derive(Debug)]
struct Failed {
    message: String,
    not_found: bool,
}

impl std::fmt::Display for Failed {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.message)
    }
}

fn is_404(e: &ureq::Error) -> bool {
    matches!(e, ureq::Error::StatusCode(404))
}

/// 更新管道：設定的「更新管道」（`updateChannel`）。預設是穩定版。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Channel {
    Stable,
    Early,
}

impl Channel {
    fn of(settings: Option<&serde_json::Value>) -> Channel {
        match settings.and_then(|v| v["updateChannel"].as_str()) {
            Some("early") => Channel::Early,
            _ => Channel::Stable,
        }
    }

    fn id(self) -> &'static str {
        match self {
            Channel::Stable => "stable",
            Channel::Early => "early",
        }
    }

    fn url(self) -> &'static str {
        match self {
            Channel::Stable => STABLE_MANIFEST_URL,
            Channel::Early => MANIFEST_URL,
        }
    }

    /// 每個管道各自記住看過最新的流水號（穩定版的流水號本來就比搶先版舊）。
    fn seen_file(self) -> &'static str {
        match self {
            Channel::Stable => "update-seen-stable",
            Channel::Early => "update-seen",
        }
    }
}

/// 記錄看過最新的更新資訊的流水號（app 資料夾的 `update-seen`，穩定版是 `update-seen-stable`）。
fn seen_path(app: &AppHandle, channel: Channel) -> Option<PathBuf> {
    use tauri::Manager;
    app.path()
        .app_local_data_dir()
        .ok()
        .map(|d| d.join(channel.seen_file()))
}

/// 更新資訊不能比之前看過的舊：有人拿以前簽過的 version.json 回應時，程式會以為沒有新版，
/// 一直停在有問題的舊版。看過更新的就記下來。
fn check_not_older(app: &AppHandle, channel: Channel, manifest: &Manifest) -> Result<(), String> {
    let Some(path) = seen_path(app, channel) else {
        return Ok(());
    };
    let seen = std::fs::read_to_string(&path)
        .ok()
        .and_then(|s| s.trim().parse::<u64>().ok())
        .unwrap_or(0);
    if manifest.build < seen {
        return Err(tr!(
            "收到的更新資訊比之前看過的還舊，可能被竄改，已取消更新"
        ));
    }
    if manifest.build > seen {
        if let Some(dir) = path.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        let _ = crate::files::write_atomic(&path, manifest.build.to_string().as_bytes());
    }
    Ok(())
}

/// 讀取設定的更新管道的更新資訊，連同實際用的管道。
fn fetch_manifest(app: &AppHandle) -> Result<(Manifest, Channel), String> {
    let channel = Channel::of(crate::settings::read_value(app).as_ref());
    let reader = match open(channel.url(), Some(Duration::from_secs(30))) {
        // 還沒有設定過穩定版（Release 不存在）：先跟搶先版，不會因此一直收不到更新（設定頁會說明）。
        Err(e) if channel == Channel::Stable && e.not_found => {
            return Ok((fetch_from(app, Channel::Early)?, Channel::Early));
        }
        r => r,
    };
    Ok((read_manifest(app, channel, reader)?, channel))
}

fn fetch_from(app: &AppHandle, channel: Channel) -> Result<Manifest, String> {
    read_manifest(
        app,
        channel,
        open(channel.url(), Some(Duration::from_secs(30))),
    )
}

fn read_manifest(
    app: &AppHandle,
    channel: Channel,
    reader: Result<Box<dyn Read>, Failed>,
) -> Result<Manifest, String> {
    let mut text = String::new();
    reader
        .map_err(|e| tr!("無法連線到 GitHub：{e}", e = e))?
        .take(64 * 1024)
        .read_to_string(&mut text)
        .map_err(|e| tr!("無法讀取更新資訊：{e}", e = e))?;
    let manifest: Manifest =
        serde_json::from_str(&text).map_err(|e| tr!("更新資訊格式不正確：{e}", e = e))?;
    manifest.validate()?;
    check_not_older(app, channel, &manifest)?;
    Ok(manifest)
}

/// 檢查有沒有新版。
#[tauri::command]
pub async fn update_check(app: AppHandle) -> Result<CheckResult, String> {
    let current = current();
    if !current.updatable {
        return Ok(CheckResult {
            current,
            latest: None,
            channel: None,
            channel_version: None,
        });
    }
    let (manifest, channel) = tauri::async_runtime::spawn_blocking(move || fetch_manifest(&app))
        .await
        .map_err(|e| e.to_string())??;
    let newer = current.build.is_some_and(|b| manifest.build > b);
    Ok(CheckResult {
        current,
        channel: Some(channel.id()),
        channel_version: Some(manifest.version.clone()),
        latest: newer.then_some(manifest),
    })
}

#[derive(Serialize, Clone)]
struct Progress {
    downloaded: u64,
    total: u64,
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// 把 `reader` 的內容寫進暫存檔 `file`，邊寫邊算 SHA-256；大小或檢查碼和簽過的更新資訊不符就回報錯誤。
/// 最多只寫 `m.size` 個位元組：內容比說好的長（例如解壓縮出來異常地大）就停下來。
/// `tick` 每寫一段呼叫一次（回報進度用）。
fn write_verified(
    m: &Manifest,
    mut reader: impl Read,
    file: &mut std::fs::File,
    mut tick: impl FnMut(u64),
) -> Result<(), String> {
    let mut hasher = Sha256::new();
    let mut buf = vec![0u8; 64 * 1024];
    let mut written = 0u64;
    loop {
        let n = reader
            .read(&mut buf)
            .map_err(|e| tr!("下載中斷：{e}", e = e))?;
        if n == 0 {
            break;
        }
        written += n as u64;
        if written > m.size {
            break;
        }
        hasher.update(&buf[..n]);
        file.write_all(&buf[..n])
            .map_err(|e| tr!("無法寫入暫存檔：{e}", e = e))?;
        tick(written);
    }
    file.sync_all().map_err(|e| e.to_string())?;
    if written != m.size {
        return Err(tr!(
            "下載的檔案大小不符（{downloaded} / {expected} 位元組）",
            downloaded = written,
            expected = m.size
        ));
    }
    if !hex(&hasher.finalize()).eq_ignore_ascii_case(&m.sha256) {
        return Err(tr!(
            "下載的檔案檢查碼不符，可能下載不完整或被竄改，已取消更新"
        ));
    }
    Ok(())
}

/// 每隔多少位元組回報一次進度。
const PROGRESS_STEP: u64 = 512 * 1024;

/// 下載原檔到暫存檔；`progress` 是已經下載的位元組數。
fn download(
    m: &Manifest,
    file: &mut std::fs::File,
    mut progress: impl FnMut(u64),
) -> Result<(), String> {
    let reader = open(&m.url, None)
        .map_err(|e| tr!("無法下載新版：{e}", e = e))?
        .take(MAX_SIZE);
    let mut last = 0u64;
    write_verified(m, reader, file, |written| {
        if written - last >= PROGRESS_STEP {
            last = written;
            progress(written);
        }
    })
}

/// 讀了多少位元組（壓縮檔下載了多少）。
struct Counting<R> {
    inner: R,
    count: std::rc::Rc<std::cell::Cell<u64>>,
}

impl<R: Read> Read for Counting<R> {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        let n = self.inner.read(buf)?;
        self.count.set(self.count.get() + n as u64);
        Ok(n)
    }
}

/// 把 Brotli 壓縮的內容解開寫進暫存檔，解開後一樣要符合簽過的大小與檢查碼。
/// `progress` 是已經讀了多少壓縮過的位元組。
fn unpack(
    m: &Manifest,
    packed: impl Read,
    file: &mut std::fs::File,
    mut progress: impl FnMut(u64),
) -> Result<(), String> {
    let count = std::rc::Rc::new(std::cell::Cell::new(0u64));
    let counting = Counting {
        inner: packed,
        count: count.clone(),
    };
    let decoder = brotli_decompressor::Decompressor::new(counting, 64 * 1024);
    let mut last = 0u64;
    write_verified(m, decoder, file, |_| {
        let read = count.get();
        if read - last >= PROGRESS_STEP {
            last = read;
            progress(read);
        }
    })
}

/// 下載壓縮過的執行檔並解開到暫存檔。
fn download_packed(
    m: &Manifest,
    packed: &Packed,
    file: &mut std::fs::File,
    progress: impl FnMut(u64),
) -> Result<(), String> {
    let reader = open(&packed.url, None)
        .map_err(|e| tr!("無法下載新版：{e}", e = e))?
        // 壓縮檔比說好的大就不再讀下去。
        .take(packed.size);
    unpack(m, reader, file, progress)
}

/// 暫存檔清空、回到開頭（壓縮檔用不了，改下載原檔之前）。
fn rewind(file: &mut std::fs::File) -> Result<(), String> {
    use std::io::Seek;
    file.set_len(0)
        .and_then(|_| file.rewind())
        .map_err(|e| tr!("無法寫入暫存檔：{e}", e = e))
}

/// 下載新版並取代目前的執行檔。完成後需要重新啟動才會生效。
#[tauri::command]
pub async fn update_install(app: AppHandle) -> Result<(), String> {
    let current = current();
    if !current.updatable {
        return Err(tr!("這個版本不支援自動更新"));
    }
    tauri::async_runtime::spawn_blocking(move || {
        let (manifest, _) = fetch_manifest(&app)?;
        if !current.build.is_some_and(|b| manifest.build > b) {
            return Err(tr!("已經是最新版本"));
        }
        let exe = std::env::current_exe().map_err(|e| e.to_string())?;
        let dir = exe.parent().ok_or_else(|| tr!("找不到執行檔所在的資料夾"))?;
        // 隨機的檔名、只建立新檔：執行檔所在的資料夾別人也能寫入時，
        // 不會被事先放好的同名檔案或符號連結導到別的地方。
        let tmp = dir.join(format!(".md-editor.update.{}.tmp", random_suffix()?));
        let no_permission = || {
            tr!("沒有權限更新「{dir}」裡的執行檔。請把 oMarker 的執行檔放到自己的資料夾（例如桌面或文件），或改為手動下載新版。", dir = dir.display())
        };
        // 先確認能在執行檔旁邊寫入，避免下載完才發現沒有權限。
        let mut file = match std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&tmp)
        {
            Ok(f) => f,
            Err(e) if e.kind() == std::io::ErrorKind::PermissionDenied => {
                return Err(no_permission())
            }
            Err(e) => return Err(tr!("無法建立暫存檔：{e}", e = e)),
        };
        let report = |total: u64| {
            let app = app.clone();
            move |downloaded| {
                let _ = app.emit("update-progress", Progress { downloaded, total });
            }
        };
        // 有壓縮過的就下載那一份（下載量小很多）；下載或解開失敗、內容對不上時，改下載原檔。
        let fetched = match manifest.usable_packed() {
            Some(packed) => {
                download_packed(&manifest, packed, &mut file, report(packed.size)).or_else(|_| {
                    rewind(&mut file)?;
                    download(&manifest, &mut file, report(manifest.size))
                })
            }
            None => download(&manifest, &mut file, report(manifest.size)),
        };
        drop(file);
        let result = fetched.and_then(|_| {
            replace_exe(&exe, &tmp).map_err(|e| {
                if e.kind() == std::io::ErrorKind::PermissionDenied {
                    no_permission()
                } else {
                    tr!("無法取代執行檔：{e}", e = e)
                }
            })
        });
        let _ = std::fs::remove_file(&tmp);
        result
    })
    .await
    .map_err(|e| e.to_string())?
}

/// 用下載好的新版（`new`，和執行檔在同一個資料夾）取代執行檔 `exe`。
///
/// Windows 不能覆寫執行中的檔案，但可以改名：先把目前的執行檔改名成 `.<名稱>.old.<隨機>.exe`，
/// 再把新版改名成原本的名稱。兩步都只是同一個資料夾裡的改名，不必複製；第二步失敗時把舊檔改回原名，
/// 資料夾裡一定有一個能執行的版本。舊檔在下次啟動時刪掉（見 `remove_leftovers`）。
///
/// 執行檔原本的位置已經沒有檔案時（之前的更新做到一半），直接把新版放回去。
fn replace_exe(exe: &std::path::Path, new: &std::path::Path) -> std::io::Result<()> {
    if !new.is_file() {
        return Err(std::io::Error::new(
            std::io::ErrorKind::NotFound,
            tr!(
                "下載的新版不見了（可能被防毒軟體移走）：{path}",
                path = new.display()
            ),
        ));
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = std::fs::metadata(exe).map_or(0o755, |m| m.permissions().mode());
        std::fs::set_permissions(new, std::fs::Permissions::from_mode(mode))?;
    }
    if !exe.exists() {
        return std::fs::rename(new, exe);
    }
    let name = exe
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("omarker");
    let suffix = random_suffix().map_err(std::io::Error::other)?;
    let old = exe.with_file_name(format!(".{name}.old.{suffix}.exe"));
    std::fs::rename(exe, &old)?;
    if let Err(e) = std::fs::rename(new, exe) {
        let _ = std::fs::rename(&old, exe);
        return Err(e);
    }
    // Linux、macOS 可以直接刪掉（執行中的程式不受影響）；Windows 要等程式結束，留到下次啟動。
    let _ = std::fs::remove_file(&old);
    Ok(())
}

/// 啟動時刪掉之前更新留下的檔案：被取代的舊版、沒下載完的暫存檔，
/// 以及舊版更新方式（self-replace）留下的 `.__relocated__.exe`、`.__temp__.exe`。
pub fn remove_leftovers() {
    if !current().updatable {
        return;
    }
    let Ok(exe) = std::env::current_exe() else {
        return;
    };
    let (Some(dir), Some(name)) = (exe.parent(), exe.file_stem().and_then(|s| s.to_str())) else {
        return;
    };
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let file = entry.file_name();
        let Some(file) = file.to_str() else {
            continue;
        };
        if is_leftover(file, name) {
            let _ = std::fs::remove_file(entry.path());
        }
    }
}

fn is_leftover(file: &str, name: &str) -> bool {
    let old = file.starts_with(&format!(".{name}.old.")) && file.ends_with(".exe");
    let partial = file.starts_with(".md-editor.update.") && file.ends_with(".tmp");
    let relocated = file.starts_with(&format!(".{name}."))
        && (file.ends_with(".__relocated__.exe") || file.ends_with(".__temp__.exe"));
    old || partial || relocated
}

fn random_suffix() -> Result<String, String> {
    use ring::rand::SecureRandom;
    let mut bytes = [0u8; 8];
    ring::rand::SystemRandom::new()
        .fill(&mut bytes)
        .map_err(|_| tr!("無法建立暫存檔：{e}", e = "random"))?;
    Ok(hex(&bytes))
}

/// 重新啟動時帶給新程式的參數：照原本的，但拿掉開機自動啟動用的 `--tray`。
/// 帶著它的話，開機自動啟動的那一次更新完重新啟動，新的程式又會直接縮在系統匣，看起來像沒有打開。
fn restart_args(args: Vec<std::ffi::OsString>) -> Vec<std::ffi::OsString> {
    args.into_iter()
        .filter(|a| a != crate::login::TRAY_ARG)
        .collect()
}

/// 重新啟動以套用更新。使用者按了「重新啟動」，新的程式一定把視窗打開。
#[tauri::command]
pub fn update_restart(app: AppHandle) {
    use tauri::Manager;
    let mut env = app.env();
    env.args_os = restart_args(env.args_os);
    // 不經過一般的結束流程（直接換成新的程式），所以結束前該做的事在這裡做：
    // 終端機裡的程式一併結束、存下視窗的大小與位置；再放掉「只開一個」的鎖，新的程式才不會以為舊的還在。
    crate::before_exit(&app);
    app.cleanup_before_exit();
    tauri::process::restart(&env);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn restarts_with_the_window_shown_even_when_started_at_login() {
        let args = |a: &[&str]| a.iter().map(std::ffi::OsString::from).collect::<Vec<_>>();
        // 開機自動啟動的（帶 `--tray`）：重新啟動時不帶，視窗才會打開；程式路徑與其他參數照舊。
        assert_eq!(
            restart_args(args(&["C:\\Users\\me\\omarker.exe", "--tray"])),
            args(&["C:\\Users\\me\\omarker.exe"])
        );
        assert_eq!(
            restart_args(args(&["omarker.exe", "--tray", "C:\\Users\\me\\筆記.md"])),
            args(&["omarker.exe", "C:\\Users\\me\\筆記.md"])
        );
        assert_eq!(
            restart_args(args(&["omarker.exe", "C:\\Users\\me\\筆記.md"])),
            args(&["omarker.exe", "C:\\Users\\me\\筆記.md"])
        );
        // 重新啟動後的程式看到的參數不再是「開機自動啟動」。
        assert!(!crate::login::started_in_tray(restart_args(args(&[
            "omarker.exe",
            "--tray"
        ]))));
    }

    #[test]
    fn replaces_the_program_and_keeps_it_on_failure() {
        let dir = std::env::temp_dir().join(format!("md-replace-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let exe = dir.join("omarker.exe");
        let new = dir.join(".md-editor.update.1.tmp");
        std::fs::write(&exe, "old").unwrap();
        std::fs::write(&new, "new").unwrap();
        replace_exe(&exe, &new).unwrap();
        assert_eq!(std::fs::read_to_string(&exe).unwrap(), "new");
        assert!(!new.exists());
        // 新版不見了：舊的執行檔原封不動。
        assert!(replace_exe(&exe, &new).is_err());
        assert_eq!(std::fs::read_to_string(&exe).unwrap(), "new");
        // 只留下新版，舊版已經刪掉（Windows 以外）。
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 1);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn puts_the_program_back_when_it_is_missing() {
        let dir = std::env::temp_dir().join(format!("md-replace-missing-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let exe = dir.join("omarker.exe");
        let new = dir.join(".md-editor.update.2.tmp");
        std::fs::write(&new, "new").unwrap();
        replace_exe(&exe, &new).unwrap();
        assert_eq!(std::fs::read_to_string(&exe).unwrap(), "new");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    /// Windows：換掉正在執行的程式（真正更新時的情況）。拿系統的 ping.exe 當成「執行中的 oMarker」。
    #[cfg(windows)]
    #[test]
    fn replaces_a_running_program_on_windows() {
        let dir = std::env::temp_dir().join(format!("md-replace-running-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let exe = dir.join("omarker.exe");
        let system = std::env::var("SystemRoot").unwrap_or_else(|_| r"C:\Windows".into());
        std::fs::copy(
            std::path::Path::new(&system).join(r"System32\PING.EXE"),
            &exe,
        )
        .unwrap();
        let mut running = std::process::Command::new(&exe)
            .args(["-n", "6", "127.0.0.1"])
            .stdout(std::process::Stdio::null())
            .spawn()
            .unwrap();
        // 執行中的檔案不能覆寫，也不能刪除（確認測試的前提成立）。
        std::thread::sleep(std::time::Duration::from_millis(300));
        assert!(std::fs::remove_file(&exe).is_err());
        let new = dir.join(".md-editor.update.3.tmp");
        std::fs::write(&new, "new").unwrap();
        replace_exe(&exe, &new).unwrap();
        assert_eq!(std::fs::read_to_string(&exe).unwrap(), "new");
        // 舊版還在執行，刪不掉，留到下次啟動清掉。
        let left: Vec<String> = std::fs::read_dir(&dir)
            .unwrap()
            .filter_map(|e| e.ok()?.file_name().into_string().ok())
            .filter(|n| is_leftover(n, "omarker"))
            .collect();
        assert_eq!(left.len(), 1, "{left:?}");
        running.kill().unwrap();
        running.wait().unwrap();
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn update_channel_defaults_to_stable() {
        assert_eq!(Channel::of(None), Channel::Stable);
        assert_eq!(Channel::of(Some(&serde_json::json!({}))), Channel::Stable);
        assert_eq!(
            Channel::of(Some(&serde_json::json!({ "updateChannel": "early" }))),
            Channel::Early
        );
        assert_eq!(
            Channel::of(Some(&serde_json::json!({ "updateChannel": "stable" }))),
            Channel::Stable
        );
        assert!(Channel::Stable.url().starts_with(DOWNLOAD_PREFIX));
        assert_ne!(Channel::Stable.seen_file(), Channel::Early.seen_file());
    }

    #[test]
    fn recognizes_leftovers() {
        assert!(is_leftover(".omarker.old.0123abcd.exe", "omarker"));
        assert!(is_leftover(".md-editor.update.0123abcd.tmp", "omarker"));
        assert!(is_leftover(
            ".omarker.abcdefgh.__relocated__.exe",
            "omarker"
        ));
        assert!(is_leftover(".omarker.abcdefgh.__temp__.exe", "omarker"));
        assert!(!is_leftover("omarker.exe", "omarker"));
        assert!(!is_leftover(".other.old.1.exe", "omarker"));
        assert!(!is_leftover("notes.md", "omarker"));
    }

    fn manifest() -> Manifest {
        Manifest {
            build: 45,
            version: "0.1.0".into(),
            commit: "abc1234".into(),
            date: "2026-10-20".into(),
            notes: String::new(),
            changes: String::new(),
            url: "https://github.com/omni624562/markdown/releases/download/latest/md-editor.exe"
                .into(),
            sha256: "a".repeat(64),
            size: 1234,
            issued: "2026-10-30T00:00:00.000Z".into(),
            signature: String::new(),
            signature_v2: String::new(),
            signature_key2: String::new(),
            packed: None,
            history: Vec::new(),
        }
    }

    #[test]
    fn accepts_a_valid_manifest() {
        assert!(manifest().check_fields().is_ok());
        let json = serde_json::to_string(&manifest()).unwrap();
        assert_eq!(serde_json::from_str::<Manifest>(&json).unwrap(), manifest());
    }

    #[test]
    fn rejects_foreign_urls_and_bad_checksums() {
        let mut m = manifest();
        m.url = "https://evil.example.com/omarker.exe".into();
        assert!(m.check_fields().is_err());
        let mut m = manifest();
        m.sha256 = "xyz".into();
        assert!(m.check_fields().is_err());
        let mut m = manifest();
        m.size = 0;
        assert!(m.check_fields().is_err());
    }

    /// 在本機開一個只回應一次的 HTTP 伺服器，回傳網址。
    fn serve_once(body: Vec<u8>) -> String {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/omarker.exe", listener.local_addr().unwrap());
        std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut req = [0u8; 1024];
            let _ = stream.read(&mut req);
            let head = format!(
                "HTTP/1.1 200 OK\r\ncontent-length: {}\r\nconnection: close\r\n\r\n",
                body.len()
            );
            stream.write_all(head.as_bytes()).unwrap();
            stream.write_all(&body).unwrap();
        });
        url
    }

    #[test]
    fn download_verifies_size_and_checksum() {
        let body = vec![7u8; 700 * 1024];
        let good = Manifest {
            sha256: hex(&Sha256::digest(&body)),
            size: body.len() as u64,
            ..manifest()
        };
        let dir = std::env::temp_dir().join(format!("md-update-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let dest = dir.join("new.exe");

        let mut reported = vec![];
        let m = Manifest {
            url: serve_once(body.clone()),
            ..good.clone()
        };
        download(&m, &mut std::fs::File::create(&dest).unwrap(), |n| {
            reported.push(n)
        })
        .unwrap();
        assert_eq!(std::fs::read(&dest).unwrap(), body);
        // 每下載 512 KB 左右回報一次（每次讀到的大小不固定）。
        assert_eq!(reported.len(), 1);
        assert!(reported[0] >= 512 * 1024 && reported[0] < body.len() as u64);

        let m = Manifest {
            url: serve_once(body.clone()),
            sha256: "0".repeat(64),
            ..good.clone()
        };
        assert!(
            download(&m, &mut std::fs::File::create(&dest).unwrap(), |_| {})
                .unwrap_err()
                .contains("檢查碼不符")
        );

        let m = Manifest {
            url: serve_once(body[..1000].to_vec()),
            ..good
        };
        assert!(
            download(&m, &mut std::fs::File::create(&dest).unwrap(), |_| {})
                .unwrap_err()
                .contains("大小不符")
        );
        std::fs::remove_dir_all(&dir).unwrap();
    }

    /// 測試用的內容（700 KB，有規律，壓縮後很小）。
    fn packed_body() -> Vec<u8> {
        (0..700 * 1024usize)
            .map(|i| ((i * 7 + (i >> 8)) % 251) as u8)
            .collect()
    }

    /// `packed_body()` 用 Brotli 壓縮後的內容（Node 的 `zlib.brotliCompressSync` 產生，發佈流程用同一個函式）。
    #[rustfmt::skip]
    const PACKED_BODY: &[u8] = &[91,255,239,10,255,170,192,182,129,89,31,152,148,59,246,216,103,163,134,157,214,103,236,43,247,149,251,198,181,61,148,123,3,39,12,206,75,109,246,201,193,121,33,180,249,34,7,231,149,208,230,139,28,156,151,66,155,125,18,75,57,113,171,168,127,14,230,48,100,200,237,96,18,100,41,247,57,192,173,63,106,242,120,252,142,41,118,84,14,251,87,168,108,133,69,191,189,139,232,52,236,31,4,31,159,217,50,157,2,112,170,19,87,227,241,87,166,216,81,57,236,223,166,38,143,199,143,48,38,224,174,206,151,132,188,230,38,245,116,122,192,169,78,92,141,199,127,152,45,211,121,49,229,130,194,183,229,86,72,208,189,180,153,175,0,121,205,77,234,233,108,128,187,58,95,143,112,217,72,134,110,125,52,22,13,63,107,151,59,34,65,247,210,102,190,58,20,190,45,247,71,165,30,172,98,191,189,134,72,102,144,119,235,147,176,104,248,89,187,220,3,201,208,173,207,207,180,93,162,211,176,127,150,202,86,88,244,219,155,137,100,6,121,183,62,19,171,216,111,111,39,70,20,46,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,197,0,109,187,28,246,132,211,58];

    fn packed_manifest(body: &[u8]) -> Manifest {
        Manifest {
            sha256: hex(&Sha256::digest(body)),
            size: body.len() as u64,
            ..manifest()
        }
    }

    fn temp_file(name: &str) -> (PathBuf, std::fs::File) {
        let dir = std::env::temp_dir().join(format!("md-update-{name}-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = std::fs::OpenOptions::new()
            .read(true)
            .write(true)
            .create(true)
            .truncate(true)
            .open(dir.join("new.exe"))
            .unwrap();
        (dir, file)
    }

    #[test]
    fn unpacks_a_compressed_download_and_verifies_the_result() {
        let body = packed_body();
        let m = packed_manifest(&body);
        let (dir, mut file) = temp_file("unpack");
        unpack(&m, PACKED_BODY, &mut file, |_| {}).unwrap();
        assert_eq!(std::fs::read(dir.join("new.exe")).unwrap(), body);

        // 解開的內容和簽過的檢查碼不符：不接受。
        let wrong = Manifest {
            sha256: "0".repeat(64),
            ..m.clone()
        };
        rewind(&mut file).unwrap();
        assert!(unpack(&wrong, PACKED_BODY, &mut file, |_| {})
            .unwrap_err()
            .contains("檢查碼不符"));

        // 解開後比說好的大（壓縮炸彈）：寫到說好的大小就停，不會把磁碟寫滿。
        let small = Manifest {
            size: 1000,
            ..m.clone()
        };
        rewind(&mut file).unwrap();
        assert!(unpack(&small, PACKED_BODY, &mut file, |_| {})
            .unwrap_err()
            .contains("大小不符"));
        assert!(std::fs::metadata(dir.join("new.exe")).unwrap().len() <= 1000);

        // 不是 Brotli、或只下載到一半：回報錯誤（呼叫端會改下載原檔）。
        rewind(&mut file).unwrap();
        assert!(unpack(&m, &b"not brotli at all"[..], &mut file, |_| {}).is_err());
        rewind(&mut file).unwrap();
        assert!(unpack(&m, &PACKED_BODY[..PACKED_BODY.len() / 2], &mut file, |_| {}).is_err());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn falls_back_to_the_plain_download_after_a_bad_packed_one() {
        let body = packed_body();
        let (dir, mut file) = temp_file("fallback");
        let m = Manifest {
            url: serve_once(body.clone()),
            ..packed_manifest(&body)
        };
        let bad = Packed {
            url: serve_once(b"garbage".to_vec()),
            size: 7,
        };
        assert!(download_packed(&m, &bad, &mut file, |_| {}).is_err());
        // 清空暫存檔再下載原檔：結果和只下載原檔一樣。
        rewind(&mut file).unwrap();
        download(&m, &mut file, |_| {}).unwrap();
        assert_eq!(std::fs::read(dir.join("new.exe")).unwrap(), body);

        // 壓縮檔正常時：下載量是壓縮檔的大小，進度回報的也是壓縮檔讀了多少。
        let good = Packed {
            url: serve_once(PACKED_BODY.to_vec()),
            size: PACKED_BODY.len() as u64,
        };
        rewind(&mut file).unwrap();
        download_packed(&m, &good, &mut file, |_| {}).unwrap();
        assert_eq!(std::fs::read(dir.join("new.exe")).unwrap(), body);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn only_uses_a_packed_download_that_is_smaller_and_in_the_same_place() {
        let base = Manifest {
            size: 1000,
            ..manifest()
        };
        let with = |url: &str, size: u64| Manifest {
            packed: Some(Packed {
                url: url.into(),
                size,
            }),
            ..base.clone()
        };
        let ok = "https://github.com/omni624562/markdown/releases/download/latest/omarker.exe.br";
        assert!(with(ok, 400).usable_packed().is_some());
        assert!(base.usable_packed().is_none());
        // 沒有比較小、大小是 0、不是 .br、不在 GitHub 的下載位置：都不用（下載原檔）。
        assert!(with(ok, 1000).usable_packed().is_none());
        assert!(with(ok, 0).usable_packed().is_none());
        assert!(with(
            "https://github.com/omni624562/markdown/releases/download/latest/omarker.exe",
            400
        )
        .usable_packed()
        .is_none());
        assert!(with("https://example.test/omarker.exe.br", 400)
            .usable_packed()
            .is_none());
        // 壓縮檔的資訊不影響簽章與其他欄位的檢查；舊格式（沒有 packed）照常讀取，寫出來也沒有這個欄位。
        assert_eq!(with(ok, 400).signed_message_v2(), base.signed_message_v2());
        let json = serde_json::to_string(&base).unwrap();
        assert!(!json.contains("packed"));
        let parsed: Manifest =
            serde_json::from_str(&serde_json::to_string(&with(ok, 400)).unwrap()).unwrap();
        assert_eq!(parsed.usable_packed().map(|p| p.size), Some(400));
    }

    /// 實際連到 GitHub（需要網路，預設不執行：`cargo test -- --ignored`）。
    #[test]
    #[ignore]
    fn downloads_from_github_release() {
        let mut res = get(
            "https://github.com/omni624562/markdown/releases/download/latest/md-editor.exe",
            None,
        )
        .unwrap();
        let mut head = [0u8; 2];
        res.body_mut().as_reader().read_exact(&mut head).unwrap();
        assert_eq!(&head, b"MZ", "Windows 執行檔開頭");
    }

    #[test]
    fn hex_encodes_digest() {
        assert_eq!(
            hex(&Sha256::digest(b"abc")),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }

    /// 測試用的金鑰對（不是正式的金鑰）；簽章由 `scripts/sign-update.mjs` 產生。
    const TEST_PUBLIC_KEY: &str = "iKtKRYUwNq8kJFwRaur2UppGh0e7ZBbP7cXz0+2qzbY=";
    const TEST_SIGNATURE: &str =
        "ZXeXyeCdK0/A446jaNSg+C90JGrtKjE12ef2QpNJcEjB98iWXRHGFUgBbOXShR2N8oeY54nBt4W/j2T1ELFtAg==";
    const TEST_SIGNATURE_V2: &str =
        "TKCrpxq7e9DE+lyIWLpJP1F3+2v9pYfvVU2iqG1HWHnpod4Ox9GxPiRsRs9WxKyg6u4fsP/9JiTnFjrlKHnbBA==";

    fn signed() -> Manifest {
        Manifest {
            build: 123,
            version: "1.1.0".into(),
            sha256: "AB".repeat(32),
            size: 4096,
            signature: TEST_SIGNATURE.into(),
            signature_v2: TEST_SIGNATURE_V2.into(),
            signature_key2: TEST_SIGNATURE_V2.into(),
            ..manifest()
        }
    }

    #[test]
    fn verifies_update_signature() {
        assert_eq!(signed().verify_signature(TEST_PUBLIC_KEY), Ok(()));
        // 正式的公鑰不接受測試金鑰的簽章。
        assert!(signed().verify_signature(UPDATE_PUBLIC_KEY).is_err());
        assert!(signed().validate().is_err());
        // 改任何一個簽過的欄位都會失敗；沒有簽章也會失敗。
        for tamper in [
            |m: &mut Manifest| m.build += 1,
            |m: &mut Manifest| m.sha256 = "cd".repeat(32),
            |m: &mut Manifest| m.size += 1,
            |m: &mut Manifest| m.url.push('x'),
            |m: &mut Manifest| m.version = "9.9.9".into(),
            |m: &mut Manifest| m.signature_key2.clear(),
            // v2 也簽了說明文字、發佈時間、提交與日期。
            |m: &mut Manifest| m.notes = "請改下載 evil.exe".into(),
            |m: &mut Manifest| m.changes = "其他說明".into(),
            |m: &mut Manifest| m.issued = "2020-01-01T00:00:00.000Z".into(),
            |m: &mut Manifest| m.commit = "fff0000".into(),
            |m: &mut Manifest| m.date = "2020-01-01".into(),
        ] {
            let mut m = signed();
            tamper(&mut m);
            assert!(m.verify_signature(TEST_PUBLIC_KEY).is_err());
        }
        // 只有舊金鑰的簽章（v1、v2，舊版程式用的）不夠。
        let mut m = signed();
        m.signature_key2.clear();
        assert!(m.verify_signature(TEST_PUBLIC_KEY).is_err());
        // 舊金鑰的簽章不影響驗證。
        let mut m = signed();
        m.signature.clear();
        m.signature_v2.clear();
        assert_eq!(m.verify_signature(TEST_PUBLIC_KEY), Ok(()));
    }
}
