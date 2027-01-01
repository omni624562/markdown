//! 系統通知：工作項目有新指派或有更新、oMarker 有新版本時，在 Windows 右下角跳出通知，
//! 點一下就回到 oMarker（打開那個工作項目，或更新的說明）。
//!
//! 免安裝的 exe 沒有在系統註冊過應用程式識別碼（AUMID），通知會不顯示：第一次通知前在
//! `HKCU\Software\Classes\AppUserModelId\<識別碼>` 寫入顯示名稱（不需要系統管理員權限）。

use serde::Deserialize;
use tauri::AppHandle;

#[derive(Deserialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct NoticeItem {
    pub id: u64,
    pub title: String,
    pub kind: String,
    /// 看過之後有更新（不是新指派的）。
    #[serde(default)]
    pub updated: bool,
}

/// 通知的標題與內文：一個工作項目時寫出類型、編號與標題，好幾個時列出前兩個的標題。
pub fn notice_text(items: &[NoticeItem]) -> Option<(String, String)> {
    let first = items.first()?;
    if items.len() == 1 {
        let title = if first.updated {
            tr!(
                "你的工作項目有更新：{kind} {id}",
                kind = first.kind,
                id = first.id
            )
        } else {
            tr!("新指派給你：{kind} {id}", kind = first.kind, id = first.id)
        };
        return Some((title, or_open(&first.title)));
    }
    if items.iter().all(|w| w.title.is_empty()) {
        return Some((heading(items), or_open("")));
    }
    let titles: Vec<&str> = items.iter().take(2).map(|w| w.title.as_str()).collect();
    let more = if items.len() > 2 { "…" } else { "" };
    Some((
        heading(items),
        // 標題之間的分隔：中文用頓號，英文用逗號。
        format!("{}{more}", titles.join(&tr!("、"))),
    ))
}

fn heading(items: &[NoticeItem]) -> String {
    let updated = items.iter().filter(|w| w.updated).count();
    if updated == 0 {
        tr!("有 {n} 個工作項目新指派給你", n = items.len())
    } else if updated == items.len() {
        tr!("你有 {n} 個工作項目有更新", n = items.len())
    } else {
        tr!("有 {n} 個工作項目是新指派或有更新", n = items.len())
    }
}

/// 通知的內文：設定成不顯示標題時前端送來空白，改寫「點一下打開」。
fn or_open(title: &str) -> String {
    if title.is_empty() {
        tr!("點一下打開")
    } else {
        title.to_string()
    }
}

#[cfg(windows)]
mod imp {
    use std::sync::OnceLock;

    use tauri::{AppHandle, Emitter};
    use tauri_winrt_notification::Toast;

    /// 在登錄檔註冊通知的顯示名稱；失敗時改用 PowerShell 的識別碼（通知仍會出現，只是來源顯示成 PowerShell）。
    fn app_id(app: &AppHandle) -> &'static str {
        static ID: OnceLock<String> = OnceLock::new();
        ID.get_or_init(|| {
            let id = app.config().identifier.clone();
            if register(&id, "oMarker") {
                id
            } else {
                Toast::POWERSHELL_APP_ID.to_string()
            }
        })
    }

    fn register(id: &str, name: &str) -> bool {
        use windows_sys::Win32::System::Registry::{
            RegCloseKey, RegCreateKeyExW, RegSetValueExW, HKEY, HKEY_CURRENT_USER, KEY_WRITE,
            REG_OPTION_NON_VOLATILE, REG_SZ,
        };
        let wide = |s: &str| s.encode_utf16().chain(Some(0)).collect::<Vec<u16>>();
        let path = wide(&format!("Software\\Classes\\AppUserModelId\\{id}"));
        let mut key: HKEY = std::ptr::null_mut();
        // SAFETY: 參數都是以 0 結尾的 UTF-16 字串，key 由系統填入，用完關閉。
        unsafe {
            if RegCreateKeyExW(
                HKEY_CURRENT_USER,
                path.as_ptr(),
                0,
                std::ptr::null(),
                REG_OPTION_NON_VOLATILE,
                KEY_WRITE,
                std::ptr::null(),
                &mut key,
                std::ptr::null_mut(),
            ) != 0
            {
                return false;
            }
            let value = wide(name);
            let field = wide("DisplayName");
            let ok = RegSetValueExW(
                key,
                field.as_ptr(),
                0,
                REG_SZ,
                value.as_ptr().cast(),
                (value.len() * 2) as u32,
            ) == 0;
            RegCloseKey(key);
            ok
        }
    }

    pub fn show(
        app: &AppHandle,
        title: &str,
        body: &str,
        event: &'static str,
        payload: u64,
    ) -> Result<(), String> {
        let handle = app.clone();
        Toast::new(app_id(app))
            .title(title)
            .text1(body)
            .on_activated(move |_| {
                crate::tray::show_main(&handle);
                let _ = handle.emit(event, payload);
                Ok(())
            })
            .show()
            .map_err(|e| e.to_string())
    }
}

#[cfg(not(windows))]
mod imp {
    use tauri::AppHandle;

    /// 其他平台目前不顯示通知（oMarker 主要在 Windows 上使用）。
    pub fn show(
        _app: &AppHandle,
        _title: &str,
        _body: &str,
        _event: &'static str,
        _payload: u64,
    ) -> Result<(), String> {
        Ok(())
    }
}

/// 顯示「新指派給你」的通知；點一下打開第一個工作項目（只有一個時）或工作項目清單（`0`）。
#[tauri::command]
pub async fn notify_work_items(app: AppHandle, items: Vec<NoticeItem>) -> Result<(), String> {
    let Some((title, body)) = notice_text(&items) else {
        return Ok(());
    };
    let open = if items.len() == 1 { items[0].id } else { 0 };
    crate::io::blocking(move || imp::show(&app, &title, &body, "notification-open", open)).await
}

/// 到期提醒裡的一個工作項目。
#[derive(Deserialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct DueNotice {
    pub id: u64,
    pub title: String,
    pub kind: String,
    /// 離目標日期幾天（當地日期）：0 是今天，負的是過期幾天，正的是幾天後。
    pub days: i64,
    /// 目標日期有時刻時是當地的時刻（`22:00`）。
    #[serde(default)]
    pub time: Option<String>,
    /// 「到期前多久」那一次：離到期還有幾分鐘。
    #[serde(default)]
    pub minutes: Option<i64>,
}

/// 「30 分鐘後」「5 小時後」「1 小時 30 分鐘後」。
fn left_text(minutes: i64) -> String {
    let m = minutes.max(1);
    if m < 60 {
        tr!("{n} 分鐘後", n = m)
    } else if m % 60 == 0 {
        tr!("{n} 小時後", n = m / 60)
    } else {
        tr!("{h} 小時 {m} 分鐘後", h = m / 60, m = m % 60)
    }
}

/// 「今天到期」「今天 22:00 到期」「已過期 2 天」「明天到期」「3 天後到期」。
fn due_when(w: &DueNotice) -> String {
    match (w.days, w.time.as_deref()) {
        (0, Some(time)) => tr!("今天 {time} 到期", time = time),
        (0, None) => tr!("今天到期"),
        (d, _) if d < 0 => tr!("已過期 {n} 天", n = -d),
        (1, Some(time)) => tr!("明天 {time} 到期", time = time),
        (1, None) => tr!("明天到期"),
        (d, _) => tr!("{n} 天後到期", n = d),
    }
}

/// 到期提醒的標題與內文：一個時寫出什麼時候到期、類型與編號，好幾個合成一則、列出前三個標題。
/// `soon` 是「到期前多久」的那一次：標題寫還有多久（「5 小時後到期：部署到正式環境」）。
pub fn due_notice_text(items: &[DueNotice], soon: bool) -> Option<(String, String)> {
    let first = items.first()?;
    if items.len() == 1 {
        if let (true, Some(minutes)) = (soon, first.minutes) {
            if first.title.is_empty() {
                return Some((
                    tr!(
                        "{left}到期：{title}",
                        left = left_text(minutes),
                        title = format!("{} {}", first.kind, first.id)
                    ),
                    or_open(""),
                ));
            }
            return Some((
                tr!(
                    "{left}到期：{title}",
                    left = left_text(minutes),
                    title = first.title
                ),
                tr!(
                    "{kind} {id}・{when}",
                    kind = first.kind,
                    id = first.id,
                    when = due_when(first)
                ),
            ));
        }
        return Some((
            tr!(
                "{when}：{kind} {id}",
                when = due_when(first),
                kind = first.kind,
                id = first.id
            ),
            or_open(&first.title),
        ));
    }
    let n = items.len();
    let today = items.iter().filter(|w| w.days == 0).count();
    let overdue = items.iter().filter(|w| w.days < 0).count();
    // 「到期前多久」那一次：都是同一個時間就寫出來，不一樣時寫最快的那一個。
    let lefts: Vec<i64> = items.iter().filter_map(|w| w.minutes).collect();
    let heading = if soon {
        match (lefts.iter().min(), lefts.iter().max()) {
            (Some(&min), Some(&max)) if min == max && lefts.len() == n => {
                tr!(
                    "有 {n} 個工作項目在 {left}到期",
                    n = n,
                    left = left_text(min)
                )
            }
            (Some(&min), _) => tr!(
                "有 {n} 個工作項目快到期了（最快 {left}）",
                n = n,
                left = left_text(min)
            ),
            _ => tr!("有 {n} 個工作項目即將到期", n = n),
        }
    } else if today == n {
        tr!("今天有 {n} 個工作項目到期", n = n)
    } else if overdue == n {
        tr!("有 {n} 個工作項目已過期", n = n)
    } else if today + overdue == 0 {
        if items.iter().all(|w| w.days == 1) {
            tr!("明天有 {n} 個工作項目到期", n = n)
        } else {
            tr!("有 {n} 個工作項目即將到期", n = n)
        }
    } else if today + overdue == n {
        tr!("有 {n} 個工作項目今天到期或已過期", n = n)
    } else {
        tr!("有 {n} 個工作項目到期或即將到期", n = n)
    };
    if items.iter().all(|w| w.title.is_empty()) {
        return Some((heading, or_open("")));
    }
    let titles: Vec<String> = items
        .iter()
        .take(3)
        .map(|w| match w.time.as_deref() {
            // 有時刻的寫在標題前面（「22:00 部署到正式環境」）。
            Some(time) if w.days >= 0 => format!("{time} {}", w.title),
            _ => w.title.clone(),
        })
        .collect();
    let more = if n > 3 { "…" } else { "" };
    Some((heading, format!("{}{more}", titles.join(&tr!("、")))))
}

/// 目標日期到了（或快到）的提醒：好幾個合成一則。點一下回到 oMarker（`notification-due`）：
/// 只有一個時打開那個工作項目，好幾個時打開通知清單（`0`）。
/// `flash`（只有「到期前多久」那一次）：視窗不在最前面時讓工作列的圖示閃，點開視窗就停。
#[tauri::command]
pub async fn notify_due_items(
    app: AppHandle,
    items: Vec<DueNotice>,
    soon: Option<bool>,
    flash: Option<bool>,
) -> Result<(), String> {
    let soon = soon.unwrap_or(false);
    let Some((title, body)) = due_notice_text(&items, soon) else {
        return Ok(());
    };
    if soon && flash.unwrap_or(false) {
        crate::tray::flash_taskbar(&app);
    }
    let open = if items.len() == 1 { items[0].id } else { 0 };
    crate::io::blocking(move || imp::show(&app, &title, &body, "notification-due", open)).await
}

/// 權杖快到期（或已過期）的通知標題與內文：`days` 是還有幾天，負的是已過期幾天。
pub fn pat_notice_text(days: i64) -> (String, String) {
    let title = match days {
        d if d < 0 => tr!("Azure DevOps 的權杖已過期 {n} 天", n = -d),
        0 => tr!("Azure DevOps 的權杖今天到期"),
        1 => tr!("Azure DevOps 的權杖明天到期"),
        d => tr!("Azure DevOps 的權杖 {n} 天後到期", n = d),
    };
    let body = if days < 0 {
        tr!("已經連不上工作項目與 Wiki，點一下更新權杖")
    } else {
        tr!("到期後就連不上，點一下更新權杖")
    };
    (title, body)
}

/// 權杖快到期的提醒（每天一次，由前端決定什麼時候發）；點一下回到 oMarker 的設定更新權杖（`notification-pat`）。
#[tauri::command]
pub async fn notify_pat_expiry(app: AppHandle, days: i64) -> Result<(), String> {
    let (title, body) = pat_notice_text(days);
    crate::io::blocking(move || imp::show(&app, &title, &body, "notification-pat", 0)).await
}

/// 有新版本時的通知；點一下回到 oMarker，看這一版改了什麼、更新。
#[tauri::command]
pub async fn notify_app_update(app: AppHandle, version: String) -> Result<(), String> {
    let title = tr!("oMarker {version} 可以更新了", version = version);
    let body = tr!("點一下看這一版改了什麼");
    crate::io::blocking(move || imp::show(&app, &title, &body, "notification-update", 0)).await
}

/// 縮到系統匣的說明（只在第一次縮下去時顯示）。
pub fn tray_hint(app: &AppHandle) {
    let title = tr!("oMarker 還在背景執行");
    let body = tr!(
        "會照設定的間隔檢查工作項目與新版本。要結束請在右下角的 oMarker 圖示按右鍵，選「結束」。"
    );
    let _ = imp::show(app, &title, &body, "notification-open", 0);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pat_notice() {
        assert_eq!(pat_notice_text(3).0, "Azure DevOps 的權杖 3 天後到期");
        assert_eq!(pat_notice_text(1).0, "Azure DevOps 的權杖明天到期");
        assert_eq!(pat_notice_text(0).0, "Azure DevOps 的權杖今天到期");
        assert_eq!(pat_notice_text(-2).0, "Azure DevOps 的權杖已過期 2 天");
        assert!(pat_notice_text(-2).1.contains("已經連不上"));
    }

    fn item(id: u64, title: &str) -> NoticeItem {
        NoticeItem {
            id,
            title: title.into(),
            kind: "Bug".into(),
            updated: false,
        }
    }

    fn due(id: u64, title: &str, days: i64, time: Option<&str>) -> DueNotice {
        DueNotice {
            id,
            title: title.into(),
            kind: "Task".into(),
            days,
            time: time.map(str::to_string),
            minutes: None,
        }
    }

    fn soon(id: u64, title: &str, time: &str, minutes: i64) -> DueNotice {
        DueNotice {
            minutes: Some(minutes),
            ..due(id, title, 0, Some(time))
        }
    }

    #[test]
    fn titles_can_be_left_out() {
        let item = |id| NoticeItem {
            id,
            title: String::new(),
            kind: "Task".into(),
            updated: false,
        };
        let text = |title: &str| Some((title.to_string(), "點一下打開".to_string()));
        assert_eq!(notice_text(&[item(7)]), text("新指派給你：Task 7"));
        assert_eq!(
            notice_text(&[item(7), item(8)]),
            text("有 2 個工作項目新指派給你")
        );
        assert_eq!(
            due_notice_text(&[due(7, "", 0, None)], false),
            text("今天到期：Task 7")
        );
        assert_eq!(
            due_notice_text(&[soon(7, "", "22:00", 300)], true),
            text("5 小時後到期：Task 7")
        );
        assert_eq!(
            due_notice_text(&[due(7, "", 0, Some("22:00")), due(8, "", 0, None)], false),
            text("今天有 2 個工作項目到期")
        );
    }

    #[test]
    fn writes_due_notice_text() {
        assert_eq!(due_notice_text(&[], false), None);
        assert_eq!(
            due_notice_text(&[due(7, "更新憑證", 0, None)], false),
            Some(("今天到期：Task 7".into(), "更新憑證".into()))
        );
        assert_eq!(
            due_notice_text(&[due(7, "部署到正式環境", 0, Some("22:00"))], false).map(|n| n.0),
            Some("今天 22:00 到期：Task 7".into())
        );
        assert_eq!(
            due_notice_text(&[due(7, "更新憑證", -2, None)], false).map(|n| n.0),
            Some("已過期 2 天：Task 7".into())
        );
        assert_eq!(
            due_notice_text(&[due(7, "更新憑證", 1, None)], false).map(|n| n.0),
            Some("明天到期：Task 7".into())
        );
        // 週五提醒下週一到期的。
        assert_eq!(
            due_notice_text(&[due(7, "更新憑證", 3, None)], false).map(|n| n.0),
            Some("3 天後到期：Task 7".into())
        );
        // 好幾個合成一則，列出前三個標題。
        let four = [
            due(1, "甲", 0, None),
            due(2, "乙", 0, Some("22:00")),
            due(3, "丙", 0, None),
            due(4, "丁", 0, None),
        ];
        assert_eq!(
            due_notice_text(&four, false),
            Some(("今天有 4 個工作項目到期".into(), "甲、22:00 乙、丙…".into()))
        );
        assert_eq!(
            due_notice_text(&[due(1, "甲", -1, None), due(2, "乙", -3, None)], false).map(|n| n.0),
            Some("有 2 個工作項目已過期".into())
        );
        assert_eq!(
            due_notice_text(&[due(1, "甲", 0, None), due(2, "乙", -3, None)], false).map(|n| n.0),
            Some("有 2 個工作項目今天到期或已過期".into())
        );
        assert_eq!(
            due_notice_text(&[due(1, "甲", 1, None), due(2, "乙", 1, None)], false).map(|n| n.0),
            Some("明天有 2 個工作項目到期".into())
        );
        assert_eq!(
            due_notice_text(&[due(1, "甲", 0, None), due(2, "乙", 1, None)], false).map(|n| n.0),
            Some("有 2 個工作項目到期或即將到期".into())
        );
        // 提前好幾個工作天：不是都在明天的寫「即將到期」。
        assert_eq!(
            due_notice_text(
                &[
                    due(1, "甲", 1, None),
                    due(2, "乙", 4, None),
                    due(3, "丙", 5, None)
                ],
                false
            ),
            Some(("有 3 個工作項目即將到期".into(), "甲、乙、丙".into()))
        );
        // 「到期前多久」的那一次：標題寫還有多久。
        assert_eq!(
            due_notice_text(&[soon(7, "部署到正式環境", "22:00", 300)], true),
            Some((
                "5 小時後到期：部署到正式環境".into(),
                "Task 7・今天 22:00 到期".into()
            ))
        );
        assert_eq!(
            due_notice_text(&[soon(7, "部署到正式環境", "22:00", 30)], true).map(|n| n.0),
            Some("30 分鐘後到期：部署到正式環境".into())
        );
        assert_eq!(
            due_notice_text(&[soon(7, "部署到正式環境", "22:00", 60)], true).map(|n| n.0),
            Some("1 小時後到期：部署到正式環境".into())
        );
        // 補發的（設定改長了、晚了一點才檢查）：寫實際還有多久。
        assert_eq!(
            due_notice_text(&[soon(7, "部署到正式環境", "22:00", 265)], true).map(|n| n.0),
            Some("4 小時 25 分鐘後到期：部署到正式環境".into())
        );
        assert_eq!(
            due_notice_text(&[soon(7, "部署到正式環境", "22:00", 0)], true).map(|n| n.0),
            Some("1 分鐘後到期：部署到正式環境".into())
        );
        // 明天一早到期的（提前 12 小時）。
        let tomorrow = DueNotice {
            days: 1,
            ..soon(8, "交接", "08:00", 720)
        };
        assert_eq!(
            due_notice_text(&[tomorrow], true),
            Some((
                "12 小時後到期：交接".into(),
                "Task 8・明天 08:00 到期".into()
            ))
        );
        // 好幾張合成一則：同一個時間就寫出來，不一樣時寫最快的。
        assert_eq!(
            due_notice_text(
                &[soon(1, "甲", "22:00", 300), soon(2, "乙", "22:00", 300)],
                true
            ),
            Some((
                "有 2 個工作項目在 5 小時後到期".into(),
                "22:00 甲、22:00 乙".into()
            ))
        );
        assert_eq!(
            due_notice_text(
                &[soon(1, "甲", "22:00", 300), soon(2, "乙", "18:30", 90)],
                true
            ),
            Some((
                "有 2 個工作項目快到期了（最快 1 小時 30 分鐘後）".into(),
                "22:00 甲、18:30 乙".into()
            ))
        );
        // 沒帶還有多久（舊的前端）：照每天那一次的寫法。
        assert_eq!(
            due_notice_text(&[due(7, "部署到正式環境", 0, Some("22:00"))], true).map(|n| n.0),
            Some("今天 22:00 到期：Task 7".into())
        );
    }

    #[test]
    fn writes_notice_text() {
        assert_eq!(notice_text(&[]), None);
        assert_eq!(
            notice_text(&[item(7, "登入失敗")]),
            Some(("新指派給你：Bug 7".into(), "登入失敗".into()))
        );
        assert_eq!(
            notice_text(&[item(1, "甲"), item(2, "乙"), item(3, "丙")]),
            Some(("有 3 個工作項目新指派給你".into(), "甲、乙…".into()))
        );
        let changed = NoticeItem {
            updated: true,
            ..item(8, "匯出報表")
        };
        assert_eq!(
            notice_text(std::slice::from_ref(&changed)),
            Some(("你的工作項目有更新：Bug 8".into(), "匯出報表".into()))
        );
        assert_eq!(
            notice_text(&[changed.clone(), item(9, "丁")]).map(|n| n.0),
            Some("有 2 個工作項目是新指派或有更新".into())
        );
        assert_eq!(
            notice_text(&[changed.clone(), changed]).map(|n| n.0),
            Some("你有 2 個工作項目有更新".into())
        );
    }
}
