//! 在 Teams 開對話（工作項目的「在 Teams 通知」，前端見 `web/src/app/teams-notify.ts`）。
//! 裝了 Teams 時直接用 `msteams:` 開 App，沒裝時開網頁版（`https://teams.microsoft.com/l/chat/…`）。
//! 網址由前端組好，這裡只接受這兩種開對話的網址。
//!
//! Teams 常常不理連結帶的訊息（輸入框是空的），所以在 Windows 上可以「自動貼上」：前端先把訊息複製到剪貼簿、
//! 開 App 的連結不帶訊息（免得 Teams 有帶進去時又貼一次），這裡等 Teams 的視窗到最前面、對話載入後按 Ctrl+V。
//! 只送 Ctrl+V，不送 Enter：訊息留在輸入框，使用者看過再自己按送出。
//! Teams 沒有在時間內到最前面（例如被別的視窗擋住）就不貼，前端提示自己按 Ctrl+V。
//!
//! 什麼時候貼（`should_paste`）：看 Teams 視窗的標題。打開前先記下 Teams 視窗的標題，
//! 到最前面之後標題換了（換到那個對話）、而且停了一下沒再變，就馬上貼，不用固定等好幾秒；
//! 也不會在還停在上一個對話時就貼。Teams 原本沒開著（要啟動）時至少等一段時間讓它載入完。
//! 更快的是看游標（UI Automation 的焦點）：Teams 到最前面之後，游標移到另一個可以輸入的欄位
//! （換到那個對話時，Teams 會把游標放進輸入框）、停 `FOCUS_STABLE` 沒再動就貼，不用等標題；
//! 游標進了新的輸入框、標題也已經是跟對方的對話時，兩邊都對上了，馬上貼。

use std::time::Duration;

const APP_PREFIX: &str = "msteams:/l/chat/";
const WEB_PREFIX: &str = "https://teams.microsoft.com/l/chat/";

/// 等 Teams 到最前面最多等多久（Teams 沒開著時要先啟動）。
#[cfg(windows)]
const WAIT_FRONT: Duration = Duration::from_secs(15);
/// 游標移到新的輸入欄位後，停多久沒再動就貼（游標可能還會跳一下）。
#[cfg(windows)]
const FOCUS_STABLE: Duration = Duration::from_millis(60);
/// 標題停住多久沒再變才算換好對話。
const STABLE: Duration = Duration::from_millis(300);
/// Teams 原本開著：最多等多久（標題沒換，例如本來就在那個對話，或這個版本的標題不帶對話名稱）。
const WARM_MAX: Duration = Duration::from_millis(1500);
/// Teams 原本沒開著：至少等多久（啟動畫面、載入中），最多等多久。
const COLD_MIN: Duration = Duration::from_millis(2500);
const COLD_MAX: Duration = Duration::from_millis(6000);

/// 現在可以貼了嗎。`before`：打開前 Teams 視窗的標題（沒開著是 None）；`title`：現在前景的 Teams 視窗標題；
/// `since_front`：Teams 到最前面多久了；`stable`：標題多久沒變了。
#[cfg_attr(not(windows), allow(dead_code))]
fn should_paste(
    before: Option<&str>,
    title: &str,
    since_front: Duration,
    stable: Duration,
) -> bool {
    let (min, max) = match before {
        Some(_) => (Duration::ZERO, WARM_MAX),
        None => (COLD_MIN, COLD_MAX),
    };
    if since_front < min {
        return false;
    }
    if since_front >= max {
        return true;
    }
    let changed = before.is_none_or(|b| b != title);
    changed && !title.trim().is_empty() && stable >= STABLE
}

/// 視窗標題已經是跟 `name` 的對話：標題用「 | 」分段，其中一段就是對方的名字
/// （可以多帶「（外部）」之類的括號）。群組對話那一段是好幾個名字，不算。
#[cfg_attr(not(windows), allow(dead_code))]
fn chat_with(title: &str, name: &str) -> bool {
    let core = |s: &str| {
        s.split(['(', '（', '<'])
            .next()
            .unwrap_or("")
            .trim()
            .to_lowercase()
    };
    let want = core(name);
    !want.is_empty() && title.split(" | ").any(|part| core(part) == want)
}

/// 兩個網址都是開對話的網址。
fn valid(app_url: &str, web_url: &str) -> bool {
    app_url.starts_with(APP_PREFIX) && web_url.starts_with(WEB_PREFIX)
}

/// 自動貼上的經過：Teams 出現（到最前面）之後多久貼上、看到什麼才貼。
/// 另外記下各段花的時間，看慢在哪裡（Teams 換對話本身，還是這裡等太久）。
#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize)]
pub struct Pasted {
    /// Teams 到最前面之後過了幾毫秒才貼上。
    pub ms: u64,
    /// 打開連結之後過了幾毫秒 Teams 才到最前面。
    pub front_ms: u64,
    /// Teams 到最前面之後，標題第幾毫秒換到那個對話（沒看到是 None）。
    pub title_ms: Option<u64>,
    /// Teams 到最前面之後，游標第幾毫秒進了新的輸入框（沒看到是 None）。
    pub focus_ms: Option<u64>,
    /// "focus"：游標進了輸入框；"name"：標題已經是跟對方的對話（例如本來就停在那個對話）；
    /// "title"：視窗標題換到那個對話；"wait"：都沒看到，等到上限才貼。
    pub by: &'static str,
    /// 貼上時游標的狀況（等到上限時看是哪裡沒對上）："none"：讀不到游標；"other"：不在輸入框；
    /// "same"：還在 Teams 剛出現時的那個輸入框；"new"：在新的輸入框。
    pub focus: &'static str,
}

/// 打開對話的結果。`how`：
/// - "pasted"：開了 App 而且已經在輸入框貼上訊息（`paste` 為 true 時），`pasted` 是經過；
/// - "app"：開了 App（沒有要求貼上，或 Teams 沒有到最前面所以沒貼）；
/// - "web"：沒裝 Teams，開了網頁版（網頁版不自動貼上：網址本身帶著訊息）。
#[derive(serde::Serialize)]
pub struct Opened {
    how: &'static str,
    pasted: Option<Pasted>,
}

impl Opened {
    fn just(how: &'static str) -> Opened {
        Opened { how, pasted: None }
    }
}

/// 打開跟對方的對話，見 [`Opened`]。
#[tauri::command]
pub async fn ado_open_teams_chat(
    app: tauri::AppHandle,
    app_url: String,
    web_url: String,
    paste: Option<bool>,
    name: Option<String>,
) -> Result<Opened, String> {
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
        return Ok(Opened::just("web"));
    }
    let paste = paste.unwrap_or(false);
    // 打開前先記下 Teams 視窗的標題：之後標題換了，就知道換到那個對話了。
    let before = if paste {
        tauri::async_runtime::spawn_blocking(imp::teams_title)
            .await
            .unwrap_or(None)
    } else {
        None
    };
    app.opener()
        .open_url(app_url, None::<&str>)
        .map_err(|e| e.to_string())?;
    if !paste {
        return Ok(Opened::just("app"));
    }
    let pasted = tauri::async_runtime::spawn_blocking(move || {
        imp::paste_when_teams_front(before, name.unwrap_or_default())
    })
    .await
    .unwrap_or(None);
    Ok(match pasted {
        Some(p) => Opened {
            how: "pasted",
            pasted: Some(p),
        },
        None => Opened::just("app"),
    })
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

/// 這個視窗是不是 Teams 的主視窗：看得到、有標題；藏起來的（在系統匣裡）要標題帶「Teams」，
/// 免得把輸入法之類的隱藏小視窗當成主視窗。
#[cfg_attr(not(windows), allow(dead_code))]
fn main_window(title: &str, visible: bool) -> bool {
    !title.trim().is_empty() && (visible || title.to_ascii_lowercase().contains("teams"))
}

#[cfg(windows)]
mod imp {
    use super::{chat_with, is_teams_exe, main_window, should_paste, Pasted, WAIT_FRONT};
    use std::time::{Duration, Instant};
    use windows_sys::core::BOOL;
    use windows_sys::Win32::Foundation::{CloseHandle, HWND, LPARAM};
    use windows_sys::Win32::System::Threading::{
        OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32,
        PROCESS_QUERY_LIMITED_INFORMATION,
    };
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
        SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYEVENTF_KEYUP, VIRTUAL_KEY,
        VK_CONTROL, VK_V,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GetForegroundWindow, GetWindowTextW, GetWindowThreadProcessId, IsWindowVisible,
    };

    /// 每隔多久看一次。
    const POLL: Duration = Duration::from_millis(15);

    /// 看游標在哪裡（UI Automation）。建不起來（例如系統沒有 UI Automation）時是 None，只看標題。
    mod focus {
        use windows::Win32::System::Com::{
            CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_INPROC_SERVER,
            COINIT_MULTITHREADED,
        };
        use windows::Win32::UI::Accessibility::{
            CUIAutomation, IUIAutomation, IUIAutomationElement, UIA_DocumentControlTypeId,
            UIA_EditControlTypeId,
        };

        pub struct Focus {
            /// Drop 時先放掉（在 CoUninitialize 之前），所以用 Option。
            uia: Option<IUIAutomation>,
            com: bool,
        }

        impl Focus {
            pub fn new() -> Option<Focus> {
                // SAFETY: 這個執行緒上初始化 COM；成功才在 Drop 配對呼叫 CoUninitialize。
                let com = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) }.is_ok();
                // SAFETY: 建立系統的 UI Automation 物件。
                match unsafe {
                    CoCreateInstance::<_, IUIAutomation>(&CUIAutomation, None, CLSCTX_INPROC_SERVER)
                } {
                    Ok(uia) => Some(Focus {
                        uia: Some(uia),
                        com,
                    }),
                    Err(_) => {
                        if com {
                            // SAFETY: 和上面成功的 CoInitializeEx 配對。
                            unsafe { CoUninitialize() };
                        }
                        None
                    }
                }
            }

            /// 目前有游標的元素。
            pub fn current(&self) -> Option<IUIAutomationElement> {
                // SAFETY: uia 是有效的 UI Automation 物件。
                unsafe { self.uia.as_ref()?.GetFocusedElement() }.ok()
            }

            /// 這個元素可以輸入文字（輸入框、可編輯的文件區）。
            pub fn editable(&self, el: &IUIAutomationElement) -> bool {
                // SAFETY: el 是 GetFocusedElement 給的元素。
                let kind = unsafe { el.CurrentControlType() }.unwrap_or_default();
                kind == UIA_EditControlTypeId || kind == UIA_DocumentControlTypeId
            }

            /// 兩個是同一個元素。
            pub fn same(&self, a: &IUIAutomationElement, b: &IUIAutomationElement) -> bool {
                let Some(uia) = &self.uia else { return false };
                // SAFETY: a、b 都是有效的元素。
                unsafe { uia.CompareElements(a, b) }.is_ok_and(|r| r.as_bool())
            }
        }

        impl Drop for Focus {
            fn drop(&mut self) {
                // 先放掉 UI Automation 物件，再結束 COM。
                self.uia = None;
                if self.com {
                    // SAFETY: 和 new 裡成功的 CoInitializeEx 配對。
                    unsafe { CoUninitialize() };
                }
            }
        }
    }

    /// 前景視窗所屬程式的完整路徑。
    fn foreground_exe() -> Option<String> {
        // SAFETY: GetForegroundWindow 沒有參數。
        exe_of(unsafe { GetForegroundWindow() })
    }

    /// 視窗的標題。
    fn title_of(hwnd: HWND) -> String {
        if hwnd.is_null() {
            return String::new();
        }
        let mut buf = vec![0u16; 512];
        // SAFETY: buf 有 buf.len() 個字元，回傳寫入的字元數。
        let n = unsafe { GetWindowTextW(hwnd, buf.as_mut_ptr(), buf.len() as i32) };
        String::from_utf16_lossy(&buf[..n.max(0) as usize])
    }

    fn foreground_title() -> String {
        // SAFETY: GetForegroundWindow 沒有參數。
        title_of(unsafe { GetForegroundWindow() })
    }

    /// 打開前 Teams 主視窗（看得到、有標題）的標題；Teams 沒開著時是 None。
    /// Teams 按 X 關掉後通常還在系統匣裡跑，主視窗只是藏起來：這時也算開著（換對話很快，不用等啟動），
    /// 用藏起來的主視窗的標題。
    pub fn teams_title() -> Option<String> {
        #[derive(Default)]
        struct Found {
            shown: Option<String>,
            hidden: Option<String>,
        }
        unsafe extern "system" fn each(hwnd: HWND, found: LPARAM) -> BOOL {
            // SAFETY: found 是下面傳進來的 &mut Found，EnumWindows 回傳前都有效。
            let found = unsafe { &mut *(found as *mut Found) };
            // SAFETY: hwnd 是 EnumWindows 給的視窗。
            let visible = unsafe { IsWindowVisible(hwnd) } != 0;
            let title = title_of(hwnd);
            if !main_window(&title, visible) || !exe_of(hwnd).is_some_and(|p| is_teams_exe(&p)) {
                return 1;
            }
            if visible {
                found.shown = Some(title);
                return 0;
            }
            found.hidden.get_or_insert(title);
            1
        }
        let mut found = Found::default();
        // SAFETY: 回呼只在 EnumWindows 執行期間使用 found 的指標。
        unsafe { EnumWindows(Some(each), &mut found as *mut Found as LPARAM) };
        found.shown.or(found.hidden)
    }

    /// 視窗所屬程式的完整路徑。
    fn exe_of(hwnd: HWND) -> Option<String> {
        // SAFETY: 只查詢視窗的程序編號與執行檔路徑；handle 用完關閉，buf 有 len 個字元。
        unsafe {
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

    /// 記住上一次確認是 Teams 的前景視窗，前景沒換就不用每次再查執行檔。
    #[derive(Default)]
    struct Front(usize);

    impl Front {
        fn teams(&mut self) -> bool {
            // SAFETY: GetForegroundWindow 沒有參數。
            let hwnd = unsafe { GetForegroundWindow() } as usize;
            if hwnd != 0 && hwnd == self.0 {
                return true;
            }
            let yes = teams_front();
            self.0 = if yes { hwnd } else { 0 };
            yes
        }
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

    /// 等 Teams 到最前面、換到那個對話後按 Ctrl+V（時機見 `should_paste`）。貼了回傳 true。
    pub fn paste_when_teams_front(before: Option<String>, name: String) -> Option<Pasted> {
        let start = Instant::now();
        // 先建好 UI Automation（要花一點時間），Teams 一出來就能看游標，不用那時候才建。
        let focus = focus::Focus::new();
        let mut fg = Front::default();
        while !fg.teams() {
            if start.elapsed() > WAIT_FRONT {
                return None;
            }
            std::thread::sleep(POLL);
        }
        let front = Instant::now();
        let front_ms = start.elapsed().as_millis() as u64;
        let rel = |t: Instant| Some(t.duration_since(front).as_millis() as u64);
        let mut title_at: Option<Instant> = None;
        let mut focus_at: Option<Instant> = None;
        let mut title = foreground_title();
        let mut since = Instant::now();
        // Teams 剛到最前面時游標所在的地方（可能是上一個對話的輸入框）：游標離開這裡、移到新的輸入欄位，才算換好對話。
        let first = focus.as_ref().and_then(|f| f.current());
        let mut moved: Option<Instant> = None;
        let mut seen = "none";
        let by = loop {
            // 這段時間使用者切到別的視窗了：不貼，免得貼到別的地方。
            if !fg.teams() {
                return None;
            }
            let now = foreground_title();
            if now != title {
                title = now;
                since = Instant::now();
            }
            // 標題已經換成別的對話（Teams 換對話時可能沿用同一個輸入框，游標沒有「移動」）。
            let switched =
                before.as_deref().is_some_and(|b| b != title) && !title.trim().is_empty();
            // 標題已經是跟對方的對話（本來就停在那個對話時標題不會換、游標也不會動）。
            let target = chat_with(&title, &name);
            if title_at.is_none() && (switched || target) {
                title_at = Some(Instant::now());
            }
            if let Some(f) = &focus {
                seen = match f.current() {
                    None => "none",
                    Some(el) if !f.editable(&el) => "other",
                    Some(el) if first.as_ref().is_some_and(|first| f.same(first, &el)) => "same",
                    Some(_) => "new",
                };
                if seen == "new" && focus_at.is_none() {
                    focus_at = Some(Instant::now());
                }
                // 游標進了新的輸入框、標題也是跟對方的對話：兩邊都對上了，不用再等。
                if seen == "new" && target {
                    break "focus";
                }
                let ready = seen == "new" || ((switched || target) && seen == "same");
                match (ready, moved) {
                    (true, None) => moved = Some(Instant::now()),
                    (true, Some(at)) if at.elapsed() >= super::FOCUS_STABLE => {
                        break if target && seen == "same" {
                            "name"
                        } else {
                            "focus"
                        };
                    }
                    (false, _) => moved = None,
                    _ => {}
                }
            } else if target && since.elapsed() >= super::FOCUS_STABLE {
                break "name";
            }
            if should_paste(before.as_deref(), &title, front.elapsed(), since.elapsed()) {
                break if before.as_deref().is_none_or(|b| b != title) && !title.trim().is_empty() {
                    "title"
                } else {
                    "wait"
                };
            }
            std::thread::sleep(POLL);
        };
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
        (sent as usize == inputs.len()).then(|| Pasted {
            ms: front.elapsed().as_millis() as u64,
            front_ms,
            title_ms: title_at.and_then(rel),
            focus_ms: focus_at.and_then(rel),
            by,
            focus: seen,
        })
    }
}

#[cfg(not(windows))]
mod imp {
    pub fn teams_title() -> Option<String> {
        None
    }

    /// 其他系統不自動貼上（前端提示自己按貼上）。
    pub fn paste_when_teams_front(_before: Option<String>, _name: String) -> Option<super::Pasted> {
        None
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
    fn knows_the_chat_by_name() {
        let title = "聊天 | 李大同 | Microsoft Teams";
        assert!(chat_with(title, "李大同"));
        assert!(chat_with(title, "李大同 (Contoso)"));
        assert!(chat_with(
            "Chat | Li Datong (External) | Microsoft Teams",
            "li datong"
        ));
        // 群組對話、名字只是一部分、沒有名字：都不算。
        assert!(!chat_with(
            "聊天 | 李大同, 王小明 | Microsoft Teams",
            "李大同"
        ));
        assert!(!chat_with("聊天 | 李大同二 | Microsoft Teams", "李大同"));
        assert!(!chat_with(title, ""));
        assert!(!chat_with(title, " (Contoso)"));
    }

    #[test]
    fn pastes_once_the_chat_switched() {
        let ms = Duration::from_millis;
        let before = Some("聊天 | 陳美玲 | Microsoft Teams");
        // Teams 開著：標題還是上一個對話時不貼；換了、停了 300 ms 就貼，不用等好幾秒。
        assert!(!should_paste(
            before,
            "聊天 | 陳美玲 | Microsoft Teams",
            ms(400),
            ms(400)
        ));
        assert!(!should_paste(
            before,
            "聊天 | 李大同 | Microsoft Teams",
            ms(400),
            ms(100)
        ));
        assert!(should_paste(
            before,
            "聊天 | 李大同 | Microsoft Teams",
            ms(500),
            ms(300)
        ));
        // 標題一直沒換（本來就在那個對話）：最多等 1.5 秒。
        assert!(should_paste(
            before,
            "聊天 | 陳美玲 | Microsoft Teams",
            ms(1500),
            ms(1500)
        ));
        // Teams 要啟動：至少等 2.5 秒；之後標題停住就貼，最多 6 秒。
        assert!(!should_paste(None, "Microsoft Teams", ms(2000), ms(2000)));
        assert!(should_paste(
            None,
            "聊天 | 李大同 | Microsoft Teams",
            ms(2600),
            ms(400)
        ));
        assert!(!should_paste(
            None,
            "聊天 | 李大同 | Microsoft Teams",
            ms(2600),
            ms(100)
        ));
        assert!(should_paste(None, "", ms(6000), ms(0)));
    }

    #[test]
    fn hidden_main_window_counts_as_running() {
        assert!(main_window("聊天 | 李大同 | Microsoft Teams", true));
        assert!(main_window("聊天 | 李大同 | Microsoft Teams", false));
        assert!(main_window("產品", true));
        assert!(!main_window("Default IME", false));
        assert!(!main_window("", true));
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
