//! 在 Teams 開對話（工作項目的「在 Teams 通知」，前端見 `web/src/app/teams-notify.ts`）。
//! 裝了 Teams 時直接用 `msteams:` 開 App，沒裝時開網頁版（`https://teams.microsoft.com/l/chat/…`）。
//! 網址由前端組好，這裡只接受這兩種開對話的網址。
//!
//! Teams 常常不理連結帶的訊息（輸入框是空的），所以在 Windows 上可以「自動貼上」：前端先把訊息複製到剪貼簿、
//! 開 App 的連結不帶訊息（免得 Teams 有帶進去時又貼一次），這裡等 Teams 的視窗到最前面、對話載入後按 Ctrl+V。
//! 只送 Ctrl+V，不送 Enter：訊息留在輸入框，使用者看過再自己按送出。
//! Teams 沒有在時間內到最前面（例如被別的視窗擋住）就不貼，前端提示自己按 Ctrl+V。

#[cfg(windows)]
use std::time::Duration;

const APP_PREFIX: &str = "msteams:/l/chat/";
const WEB_PREFIX: &str = "https://teams.microsoft.com/l/chat/";

/// 等 Teams 到最前面最多等多久（Teams 沒開著時要先啟動）。
#[cfg(windows)]
const WAIT_FRONT: Duration = Duration::from_secs(15);
/// Teams 到最前面之後，等對話換過去、輸入框拿到焦點。
#[cfg(windows)]
const SETTLE: Duration = Duration::from_millis(2000);

/// 兩個網址都是開對話的網址。
fn valid(app_url: &str, web_url: &str) -> bool {
    app_url.starts_with(APP_PREFIX) && web_url.starts_with(WEB_PREFIX)
}

/// 打開跟對方的對話。回傳：
/// - "pasted"：開了 App 而且已經在輸入框貼上訊息（`paste` 為 true 時）；
/// - "app"：開了 App（沒有要求貼上，或 Teams 沒有到最前面所以沒貼）；
/// - "web"：沒裝 Teams，開了網頁版（網頁版不自動貼上：網址本身帶著訊息）。
#[tauri::command]
pub async fn ado_open_teams_chat(
    app: tauri::AppHandle,
    app_url: String,
    web_url: String,
    paste: Option<bool>,
) -> Result<&'static str, String> {
    use tauri_plugin_opener::OpenerExt;
    if !valid(&app_url, &web_url) {
        return Err(tr!("只能開啟 Teams 的對話連結"));
    }
    let installed =
        tauri::async_runtime::spawn_blocking(|| crate::ai_apps::scheme_handled("msteams"))
            .await
            .unwrap_or(false);
    if !installed {
        app.opener()
            .open_url(web_url, None::<&str>)
            .map_err(|e| e.to_string())?;
        return Ok("web");
    }
    app.opener()
        .open_url(app_url, None::<&str>)
        .map_err(|e| e.to_string())?;
    if !paste.unwrap_or(false) {
        return Ok("app");
    }
    let pasted = tauri::async_runtime::spawn_blocking(imp::paste_when_teams_front)
        .await
        .unwrap_or(false);
    Ok(if pasted { "pasted" } else { "app" })
}

/// 前景視窗的程式是不是 Teams（新版 ms-teams.exe、舊版 Teams.exe）。
#[cfg_attr(not(windows), allow(dead_code))]
fn is_teams_exe(path: &str) -> bool {
    let name = path
        .rsplit(['\\', '/'])
        .next()
        .unwrap_or("")
        .to_ascii_lowercase();
    name == "ms-teams.exe" || name == "teams.exe"
}

#[cfg(windows)]
mod imp {
    use super::{is_teams_exe, SETTLE, WAIT_FRONT};
    use std::time::Instant;
    use windows_sys::Win32::Foundation::CloseHandle;
    use windows_sys::Win32::System::Threading::{
        OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32,
        PROCESS_QUERY_LIMITED_INFORMATION,
    };
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
        SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYEVENTF_KEYUP, VIRTUAL_KEY,
        VK_CONTROL, VK_V,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetForegroundWindow, GetWindowThreadProcessId,
    };

    /// 前景視窗所屬程式的完整路徑。
    fn foreground_exe() -> Option<String> {
        // SAFETY: 只查詢前景視窗的程序編號與執行檔路徑；handle 用完關閉，buf 有 len 個字元。
        unsafe {
            let hwnd = GetForegroundWindow();
            if hwnd.is_null() {
                return None;
            }
            let mut pid = 0u32;
            GetWindowThreadProcessId(hwnd, &mut pid);
            if pid == 0 {
                return None;
            }
            let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
            if process.is_null() {
                return None;
            }
            let mut buf = vec![0u16; 1024];
            let mut len = buf.len() as u32;
            let ok =
                QueryFullProcessImageNameW(process, PROCESS_NAME_WIN32, buf.as_mut_ptr(), &mut len);
            CloseHandle(process);
            (ok != 0).then(|| String::from_utf16_lossy(&buf[..len as usize]))
        }
    }

    fn teams_front() -> bool {
        foreground_exe().is_some_and(|p| is_teams_exe(&p))
    }

    fn key(vk: VIRTUAL_KEY, up: bool) -> INPUT {
        INPUT {
            r#type: INPUT_KEYBOARD,
            Anonymous: INPUT_0 {
                ki: KEYBDINPUT {
                    wVk: vk,
                    wScan: 0,
                    dwFlags: if up { KEYEVENTF_KEYUP } else { 0 },
                    time: 0,
                    dwExtraInfo: 0,
                },
            },
        }
    }

    /// 等 Teams 到最前面、對話載入後按 Ctrl+V。貼了回傳 true。
    pub fn paste_when_teams_front() -> bool {
        let start = Instant::now();
        while !teams_front() {
            if start.elapsed() > WAIT_FRONT {
                return false;
            }
            std::thread::sleep(std::time::Duration::from_millis(200));
        }
        std::thread::sleep(SETTLE);
        // 這段時間使用者切到別的視窗了：不貼，免得貼到別的地方。
        if !teams_front() {
            return false;
        }
        let inputs = [
            key(VK_CONTROL, false),
            key(VK_V, false),
            key(VK_V, true),
            key(VK_CONTROL, true),
        ];
        // SAFETY: inputs 是有效的 INPUT 陣列，大小傳 INPUT 的大小。
        let sent = unsafe {
            SendInput(
                inputs.len() as u32,
                inputs.as_ptr(),
                std::mem::size_of::<INPUT>() as i32,
            )
        };
        sent as usize == inputs.len()
    }
}

#[cfg(not(windows))]
mod imp {
    /// 其他系統不自動貼上（前端提示自己按貼上）。
    pub fn paste_when_teams_front() -> bool {
        false
    }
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

    #[test]
    fn recognizes_teams_executables() {
        assert!(is_teams_exe(
            r"C:\Program Files\WindowsApps\MSTeams_1.0\ms-teams.exe"
        ));
        assert!(is_teams_exe(
            r"C:\Users\me\AppData\Local\Microsoft\Teams\current\Teams.exe"
        ));
        assert!(!is_teams_exe(r"C:\Program Files\oMarker\omarker.exe"));
        assert!(!is_teams_exe(r"C:\Tools\not-teams.exe"));
    }
}
