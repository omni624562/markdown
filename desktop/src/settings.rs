//! 設定檔讀寫（內容由前端驗證，這裡只負責存放）。

use std::fs;
use std::path::PathBuf;

use tauri::{AppHandle, Manager};

use crate::confirm::Question;
use crate::features::Features;

fn settings_path(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_config_dir()
        .map(|d| d.join("settings.json"))
        .map_err(|e| e.to_string())
}

/// 讀取設定檔；還沒有設定檔時回傳 `None`。
#[tauri::command]
pub fn load_settings(app: AppHandle) -> Result<Option<String>, String> {
    match fs::read_to_string(settings_path(&app)?) {
        Ok(s) => Ok(Some(s)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(tr!("無法讀取設定：{e}", e = e)),
    }
}

/// 設定檔的內容（沒有設定檔或讀不了時是 `None`）。
pub fn read_value(app: &AppHandle) -> Option<serde_json::Value> {
    settings_path(app)
        .ok()
        .and_then(|p| fs::read_to_string(p).ok())
        .and_then(|s| serde_json::from_str(&s).ok())
}

/// 設定檔裡的「啟用 AI 協作」。執行 AI 工具、啟動 MCP 伺服器前，原生端自己再檢查一次，
/// 不只靠網頁那一端（網頁萬一被注入程式碼，也不能自己偷偷開啟）。
pub fn ai_enabled(app: &AppHandle) -> bool {
    read_value(app).is_some_and(|v| v["aiEnabled"] == true)
}

/// 設定檔裡的「在終端機執行指令」（沒有這一項時是預設的開啟）。AI 要求執行指令時，
/// 原生端自己再檢查一次，不只靠網頁那一端。
pub fn ai_terminal_enabled(app: &AppHandle) -> bool {
    read_value(app).is_some_and(|v| v["aiEnabled"] == true && v["aiTerminal"] != false)
}

/// 需要 AI 協作的功能先呼叫：沒有開啟時回傳錯誤。
pub fn require_ai(app: &AppHandle) -> Result<(), String> {
    if ai_enabled(app) {
        Ok(())
    } else {
        Err(tr!("請先在設定開啟「啟用 AI 協作」"))
    }
}

/// 從關閉改成「啟用 AI 協作」前要問的話。
fn ai_question() -> Question {
    Question::new(
        tr!("啟用 AI 協作"),
        tr!("oMarker 會執行 Claude Code、Codex 這類 AI 工具，並讓它們讀取目前的文件。\n\n要啟用嗎？"),
    )
}

/// 從關閉改成「Claude API 助理」前要問的話。
fn claude_question() -> Question {
    Question::new(
        tr!("啟用 Claude API 助理"),
        tr!("你在允許 AI 的專案裡送出的內容（文件、選取的文字、問題）會傳到 Anthropic 的 Claude API，費用算在你的 API 金鑰上。\n\n公司的電腦請保持關閉。要啟用嗎？"),
    )
}

fn write(path: &std::path::Path, json: &str) -> Result<(), String> {
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(|e| tr!("無法建立設定資料夾：{e}", e = e))?;
    }
    crate::files::write_atomic(path, json.as_bytes()).map_err(|e| tr!("無法儲存設定：{e}", e = e))
}

/// 設定「從網路下載的檔案自動解除封鎖」。
pub fn auto_unblock(app: &AppHandle) -> bool {
    read_value(app).is_some_and(|v| v["officePreviewUnblock"] == true)
}

/// 使用者在系統的對話框勾了「以後一律自動解除」：直接存進設定檔。
pub async fn set_auto_unblock(app: &AppHandle) -> Result<(), String> {
    let _guard = SAVING.lock().await;
    let mut value = read_value(app).unwrap_or_else(|| serde_json::json!({}));
    value["officePreviewUnblock"] = true.into();
    let json = serde_json::to_string_pretty(&value).map_err(|e| e.to_string())?;
    write(&settings_path(app)?, &json)
}

/// 從關閉改成「從網路下載的檔案自動解除封鎖」前要問的話。
fn unblock_question() -> Question {
    Question::new(
        tr!("自動解除封鎖"),
        tr!("從網路下載的檔案（例如工作項目的附件）不再詢問，直接解除封鎖；Office 不會再用受保護的檢視開啟它們。\n\n要開啟嗎？"),
    )
}

/// 目前已經開啟的「AI 協作」與「Claude API 助理」（從關閉改成開啟時才要確認）。
#[derive(Clone, Copy, Default)]
struct AiOn {
    ai: bool,
    claude: bool,
    unblock: bool,
}

/// 檢查這次要存的設定：從關閉改成開啟的「啟用 AI 協作」「Claude API 助理」與「自動解除封鎖」，
/// 用 `ask` 問使用者。拒絕的項目在 `value` 裡改回關閉；有任何一項被拒絕時回傳 `false`。
/// `ask` 在指令裡是系統的對話框，測試時換成固定的回答。
async fn review<F, Fut>(value: &mut serde_json::Value, on: AiOn, mut ask: F) -> bool
where
    F: FnMut(Question) -> Fut,
    Fut: std::future::Future<Output = bool>,
{
    let mut accepted = true;
    if value["aiEnabled"] == true && !on.ai && !ask(ai_question()).await {
        value["aiEnabled"] = serde_json::Value::Bool(false);
        accepted = false;
    }
    if value["claudeApiEnabled"] == true && !on.claude && !ask(claude_question()).await {
        value["claudeApiEnabled"] = serde_json::Value::Bool(false);
        accepted = false;
    }
    if value["officePreviewUnblock"] == true && !on.unblock && !ask(unblock_question()).await {
        value["officePreviewUnblock"] = serde_json::Value::Bool(false);
        accepted = false;
    }
    accepted
}

/// 允許 AI 的清單（`assistantProjects`）裡新加進去的專案。
fn added_projects(old: &serde_json::Value, new: &serde_json::Value) -> Vec<String> {
    let list = |v: &serde_json::Value| -> Vec<String> {
        v["assistantProjects"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|p| p.as_str().map(str::to_string))
            .collect()
    };
    let had = list(old);
    list(new)
        .into_iter()
        .filter(|p| !had.iter().any(|h| crate::assistant::same_path(h, p)))
        .collect()
}

/// Claude API 助理開著時，讓專案使用 AI 要在系統的對話框確認：網頁可能顯示不可信的內容，
/// 不能讓它自己改設定就把專案的內容送出去。拒絕時 `value` 裡拿掉新加的專案，回傳 `false`。
async fn review_projects<F, Fut>(
    value: &mut serde_json::Value,
    old: &serde_json::Value,
    ask: F,
) -> bool
where
    F: FnOnce(Question) -> Fut,
    Fut: std::future::Future<Output = bool>,
{
    let added = added_projects(old, value);
    if value["claudeApiEnabled"] != true || added.is_empty() {
        return true;
    }
    let question = Question::new(
        tr!("讓專案使用 Claude"),
        tr!(
            "在這個專案裡問助理時，送出的內容（文件、選取的文字、問題）會傳到 Anthropic 的 Claude API：\n\n{projects}\n\n要允許嗎？",
            projects = added.join("\n")
        ),
    );
    if ask(question).await {
        return true;
    }
    if let Some(list) = value["assistantProjects"].as_array_mut() {
        list.retain(|p| !p.as_str().is_some_and(|p| added.iter().any(|a| a == p)));
    }
    false
}

/// 一次只存一份，確認對話框不會重複跳出。
static SAVING: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

/// 儲存設定。從關閉改成「啟用 AI 協作」「Claude API 助理」時，
/// 用系統的對話框再確認一次；使用者拒絕的項目存成關閉，並回傳 `false`（前端會把開關改回去）。
/// 存了地端模型的 API 金鑰時，把網址換到另一台伺服器也要確認。
/// 內容不是 JSON 物件時不存（壞掉的設定檔會讓關掉的功能全部變回開啟）。
#[tauri::command]
pub async fn save_settings(
    app: AppHandle,
    window: tauri::Window,
    json: String,
) -> Result<bool, String> {
    let _guard = SAVING.lock().await;
    let path = settings_path(&app)?;
    let mut value = serde_json::from_str::<serde_json::Value>(&json)
        .ok()
        .filter(serde_json::Value::is_object)
        .ok_or_else(|| tr!("無法儲存設定：格式不正確"))?;
    let current = read_value(&app);
    let on = AiOn {
        ai: current.as_ref().is_some_and(|v| v["aiEnabled"] == true),
        claude: current
            .as_ref()
            .is_some_and(|v| v["claudeApiEnabled"] == true),
        unblock: current
            .as_ref()
            .is_some_and(|v| v["officePreviewUnblock"] == true),
    };
    let mut accepted = review(&mut value, on, |q| {
        crate::confirm::confirm(&window, Some(q))
    })
    .await;
    // 換地端模型的伺服器（存了金鑰，或新的伺服器看不出來在區域網路裡）、在這樣的伺服器上允許讀 Azure DevOps 的內容
    // 要確認；拒絕時網址和這個開關維持原本的。
    let old = current.unwrap_or_default();
    if !review_projects(&mut value, &old, |q| {
        crate::confirm::confirm(&window, Some(q))
    })
    .await
    {
        accepted = false;
    }
    let question = crate::local_model::server_question(&old, &value, crate::local_model::has_key());
    if !crate::confirm::confirm(&window, question).await {
        value["localModelUrl"] = old["localModelUrl"].as_str().unwrap_or_default().into();
        value["localModelAdo"] = (old["localModelAdo"] == true).into();
        accepted = false;
    }
    let json = if accepted {
        json
    } else {
        serde_json::to_string_pretty(&value).map_err(|e| e.to_string())?
    };
    write(&path, &json)?;
    // 整合功能的開關立刻生效（關掉的功能，原生指令從現在起一律拒絕）。
    if let Some(features) = app.try_state::<Features>() {
        features.update(Some(&value));
    }
    Ok(accepted)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;

    /// 依序回答 `answers`，記下問了哪些標題。
    async fn run(
        value: &mut serde_json::Value,
        ai_on: bool,
        answers: &[bool],
    ) -> (bool, Vec<String>) {
        let asked = RefCell::new(Vec::new());
        let on = AiOn {
            ai: ai_on,
            claude: true,
            unblock: false,
        };
        let accepted = review(value, on, |q| {
            let mut asked = asked.borrow_mut();
            let answer = answers[asked.len()];
            asked.push(q.title);
            async move { answer }
        })
        .await;
        (accepted, asked.into_inner())
    }

    #[tokio::test]
    async fn nothing_to_confirm_when_nothing_turns_on() {
        let mut v =
            serde_json::json!({ "aiEnabled": true, "githubEnabled": false, "theme": "dark" });
        let before = v.clone();
        let (ok, asked) = run(&mut v, true, &[]).await;
        assert!(ok);
        assert!(asked.is_empty());
        assert_eq!(v, before);
    }

    #[tokio::test]
    async fn refusing_turns_switches_back_off() {
        let mut v =
            serde_json::json!({ "aiEnabled": true, "githubEnabled": true, "adoEnabled": true });
        let (ok, asked) = run(&mut v, false, &[false]).await;
        assert!(!ok);
        // 重新開啟關掉的整合功能（GitHub、Azure DevOps、遠端資料夾）不問：它們本來就預設開著。
        assert_eq!(asked, ["啟用 AI 協作"]);
        assert_eq!(
            v,
            serde_json::json!({ "aiEnabled": false, "githubEnabled": true, "adoEnabled": true })
        );
    }

    #[tokio::test]
    async fn claude_api_needs_its_own_confirmation() {
        let mut v = serde_json::json!({ "aiEnabled": false, "claudeApiEnabled": true });
        let asked = RefCell::new(Vec::new());
        let ok = review(&mut v, AiOn::default(), |q| {
            asked.borrow_mut().push(q.title);
            async { false }
        })
        .await;
        assert!(!ok);
        assert_eq!(asked.into_inner(), ["啟用 Claude API 助理"]);
        assert_eq!(v["claudeApiEnabled"], false);
        // 已經開著的不再問。
        let mut v = serde_json::json!({ "claudeApiEnabled": true });
        let on = AiOn {
            ai: false,
            claude: true,
            unblock: true,
        };
        v["officePreviewUnblock"] = true.into();
        assert!(review(&mut v, on, |_| async { false }).await);
        assert_eq!(v["claudeApiEnabled"], true);
    }

    #[tokio::test]
    async fn allowing_a_project_is_confirmed_while_claude_is_on() {
        let old = serde_json::json!({ "claudeApiEnabled": true, "assistantProjects": ["/a"] });
        let new = |claude: bool, list: &[&str]| serde_json::json!({ "claudeApiEnabled": claude, "assistantProjects": list });
        let no = |_| async { false };
        // 拒絕：只拿掉新加的；答應：留著。
        let mut v = new(true, &["/a", "/b"]);
        assert!(!review_projects(&mut v, &old, no).await);
        assert_eq!(v["assistantProjects"], serde_json::json!(["/a"]));
        let mut v = new(true, &["/a", "/b"]);
        assert!(review_projects(&mut v, &old, |_| async { true }).await);
        assert_eq!(v["assistantProjects"], serde_json::json!(["/a", "/b"]));
        // 沒有新加的（寫法不同也算同一個）、拿掉專案、沒開 Claude：都不問。
        for mut v in [
            new(true, &["/a/"]),
            new(true, &[]),
            new(false, &["/a", "/b"]),
        ] {
            assert!(review_projects(&mut v, &old, no).await);
        }
    }

    #[tokio::test]
    async fn turning_on_auto_unblock_is_confirmed() {
        let mut v = serde_json::json!({ "officePreviewUnblock": true });
        let (ok, asked) = run(&mut v, true, &[false]).await;
        assert!(!ok);
        assert_eq!(asked, ["自動解除封鎖"]);
        assert_eq!(v["officePreviewUnblock"], false);
    }

    #[tokio::test]
    async fn agreeing_keeps_switches_on() {
        let mut v = serde_json::json!({ "aiEnabled": true, "remoteEnabled": true });
        let before = v.clone();
        let (ok, asked) = run(&mut v, false, &[true]).await;
        assert!(ok);
        assert_eq!(asked.len(), 1);
        assert_eq!(v, before);
    }
}
