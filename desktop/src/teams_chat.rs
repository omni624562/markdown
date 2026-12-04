//! 在 Teams 開對話（工作項目的「在 Teams 通知」，前端見 `web/src/app/teams-notify.ts`）。
//! 裝了 Teams 時直接用 `msteams:` 開 App：不經過瀏覽器那一頁再轉回 App，訊息比較穩定地放進輸入框；
//! 沒裝時開網頁版（`https://teams.microsoft.com/l/chat/…`）。網址由前端組好，這裡只接受這兩種開對話的網址。

const APP_PREFIX: &str = "msteams:/l/chat/";
const WEB_PREFIX: &str = "https://teams.microsoft.com/l/chat/";

/// 兩個網址都是開對話的網址。
fn valid(app_url: &str, web_url: &str) -> bool {
    app_url.starts_with(APP_PREFIX) && web_url.starts_with(WEB_PREFIX)
}

/// 打開跟對方的對話：裝了 Teams 開 App（回傳 "app"），否則開網頁版（回傳 "web"）。
#[tauri::command]
pub async fn ado_open_teams_chat(
    app: tauri::AppHandle,
    app_url: String,
    web_url: String,
) -> Result<&'static str, String> {
    use tauri_plugin_opener::OpenerExt;
    if !valid(&app_url, &web_url) {
        return Err(tr!("只能開啟 Teams 的對話連結"));
    }
    let installed =
        tauri::async_runtime::spawn_blocking(|| crate::ai_apps::scheme_handled("msteams"))
            .await
            .unwrap_or(false);
    let (url, how) = if installed {
        (app_url, "app")
    } else {
        (web_url, "web")
    };
    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|e| e.to_string())?;
    Ok(how)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_teams_chat_links() {
        let web = "https://teams.microsoft.com/l/chat/0/0?users=a%40contoso.test";
        let app = "msteams:/l/chat/0/0?users=a%40contoso.test";
        assert!(valid(app, web));
        assert!(!valid("msteams:/l/meetup-join/x", web));
        assert!(!valid(app, "https://evil.test/l/chat/0/0"));
        assert!(!valid("file:///C:/Windows/notepad.exe", web));
    }
}
