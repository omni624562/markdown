//! 常駐在系統匣：關閉視窗時（設定「關閉視窗時縮到系統匣」，預設開啟）不結束程式，只把視窗藏起來，
//! 前端照設定的間隔在背景檢查工作項目與新版本，有消息就跳出系統通知。
//!
//! 系統匣的圖示：按一下打開視窗；右鍵選單有「開啟 oMarker」「通知」「立即檢查」「結束」。
//! 要真的結束程式：選單的「結束」，或在設定裡關掉這個選項後再關閉視窗。
//!
//! 有沒看過的通知時（前端送來的數字，見 badge.rs）：圖示加上紅點，提示文字寫出有幾則、各是什麼
//! （「oMarker — 3 個通知：今天到期 2、已過期 1」），按一下圖示就打開視窗並展開通知清單。
//! 選單的「通知（3）」是子選單：照鈴鐺的分組列出沒看過的前幾則，點一則就打開它（`notice-open`），
//! 下面是「全部標示為已讀」「在 oMarker 裡看全部…」。沒有通知時「通知」變灰。

use parking_lot::Mutex;
use std::sync::atomic::{AtomicU32, Ordering};

use serde::Deserialize;
use tauri::image::Image;
use tauri::menu::{IsMenuItem, Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, Window, WindowEvent};

/// 系統匣圖示的識別。
const TRAY_ID: &str = "main";

/// 系統匣上的通知：沒看過的有幾則，與選單上列出來的那幾則的識別（選單項目的編號對到這裡）。
pub struct TrayNotices {
    count: AtomicU32,
    keys: Mutex<Vec<String>>,
}

/// 前端送來的一則沒看過的通知（順序和鈴鐺的清單一樣）。
#[derive(Deserialize, Debug, Clone, PartialEq)]
pub struct NoticeMenuItem {
    /// 點了之後送回前端的識別。
    pub key: String,
    /// 選單上那一行（「明天 22:00 到期：部署單…」）。
    pub label: String,
    /// 分組（「即將到期」）。
    pub group: String,
}

/// 選單上一行最多幾個字（Windows 的選單不會自己截斷，太長會撐得很寬）。
const LABEL_MAX: usize = 60;

/// 太長的截掉、加上「…」。
pub fn short_label(text: &str) -> String {
    let text = text.trim();
    if text.chars().count() <= LABEL_MAX {
        return text.to_string();
    }
    let cut: String = text.chars().take(LABEL_MAX - 1).collect();
    format!("{}…", cut.trim_end())
}

/// 「通知」子選單裡的一行。
#[derive(Debug, PartialEq)]
pub enum NoticeLine {
    /// 分組的標題（「即將到期（2）」，灰色、點不了）。
    Group(String),
    /// 一則通知：`TrayNotices.keys` 的第幾個。
    Item(usize, String),
    /// 列不下的還有幾則（點了打開通知清單）。
    More(u32),
    Separator,
    ReadAll,
    ShowAll,
}

/// 「通知」子選單的內容：照分組列出前幾則（分組的數字是這一組沒看過的總數），列不下的寫「還有 n 則…」，
/// 最下面是「全部標示為已讀」「在 oMarker 裡看全部…」。沒有通知時是空的。
pub fn notice_lines(
    count: u32,
    items: &[NoticeMenuItem],
    groups: &[(String, u32)],
) -> Vec<NoticeLine> {
    if count == 0 {
        return Vec::new();
    }
    let mut lines = Vec::new();
    let mut last: Option<&str> = None;
    for (i, item) in items.iter().enumerate() {
        if last != Some(item.group.as_str()) {
            if last.is_some() {
                lines.push(NoticeLine::Separator);
            }
            let n = groups
                .iter()
                .find(|(g, _)| g == &item.group)
                .map(|(_, n)| *n)
                .unwrap_or(0);
            lines.push(NoticeLine::Group(if n > 0 {
                tr!("{group}（{n}）", group = item.group, n = n)
            } else {
                item.group.clone()
            }));
            last = Some(item.group.as_str());
        }
        lines.push(NoticeLine::Item(i, short_label(&item.label)));
    }
    let more = count.saturating_sub(items.len() as u32);
    if more > 0 {
        lines.push(NoticeLine::More(more));
    }
    if !lines.is_empty() {
        lines.push(NoticeLine::Separator);
    }
    lines.push(NoticeLine::ReadAll);
    lines.push(NoticeLine::ShowAll);
    lines
}

/// 提示文字的摘要（「今天到期 2、即將到期 1」）拆回各組有幾則。
pub fn summary_groups(summary: &str) -> Vec<(String, u32)> {
    summary
        .split(['、', ','])
        .filter_map(|part| {
            let (name, n) = part.trim().rsplit_once(' ')?;
            Some((name.trim().to_string(), n.trim().parse().ok()?))
        })
        .collect()
}

/// 選單「通知」那一項的文字：有沒看過的寫出幾則。
pub fn notices_label(count: u32) -> String {
    if count > 0 {
        tr!("通知（{n}）", n = count)
    } else {
        tr!("通知")
    }
}

/// 系統匣的提示文字：沒有通知時是「oMarker」。
pub fn tooltip(count: u32, summary: &str) -> String {
    if count == 0 {
        "oMarker".to_string()
    } else if summary.is_empty() {
        tr!("oMarker — {n} 個通知", n = count)
    } else {
        tr!(
            "oMarker — {n} 個通知：{summary}",
            n = count,
            summary = summary
        )
    }
}

/// 系統匣的選單：「開啟 oMarker」「通知（n）」（子選單）「立即檢查」「結束」。
fn build_menu(
    app: &AppHandle,
    count: u32,
    lines: &[NoticeLine],
) -> tauri::Result<Menu<tauri::Wry>> {
    let open = MenuItem::with_id(app, "tray-open", tr!("開啟 oMarker"), true, None::<&str>)?;
    let check = MenuItem::with_id(app, "tray-check", tr!("立即檢查"), true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "tray-quit", tr!("結束"), true, None::<&str>)?;
    let mut entries: Vec<Box<dyn IsMenuItem<tauri::Wry>>> = Vec::new();
    for line in lines {
        let entry: Box<dyn IsMenuItem<tauri::Wry>> = match line {
            NoticeLine::Group(text) => Box::new(MenuItem::new(app, text, false, None::<&str>)?),
            NoticeLine::Item(i, text) => Box::new(MenuItem::with_id(
                app,
                format!("tray-notice:{i}"),
                text,
                true,
                None::<&str>,
            )?),
            NoticeLine::More(n) => Box::new(MenuItem::with_id(
                app,
                "tray-notices-more",
                tr!("還有 {n} 則…", n = n),
                true,
                None::<&str>,
            )?),
            NoticeLine::Separator => Box::new(PredefinedMenuItem::separator(app)?),
            NoticeLine::ReadAll => Box::new(MenuItem::with_id(
                app,
                "tray-notice-read-all",
                tr!("全部標示為已讀"),
                true,
                None::<&str>,
            )?),
            NoticeLine::ShowAll => Box::new(MenuItem::with_id(
                app,
                "tray-notices",
                tr!("在 oMarker 裡看全部…"),
                true,
                None::<&str>,
            )?),
        };
        entries.push(entry);
    }
    let refs: Vec<&dyn IsMenuItem<tauri::Wry>> = entries.iter().map(|e| e.as_ref()).collect();
    let notices = Submenu::with_id_and_items(
        app,
        "tray-notices-menu",
        notices_label(count),
        !refs.is_empty(),
        &refs,
    )?;
    let separator = PredefinedMenuItem::separator(app)?;
    Menu::with_items(app, &[&open, &notices, &check, &separator, &quit])
}

/// 沒看過的通知有幾則與前幾則：更新系統匣的圖示（紅點）、提示文字與選單。
pub fn set_notices(app: &AppHandle, count: u32, summary: &str, items: &[NoticeMenuItem]) {
    if let Some(state) = app.try_state::<TrayNotices>() {
        state.count.store(count, Ordering::Relaxed);
        *state.keys.lock() = items.iter().map(|i| i.key.clone()).collect();
    }
    let Some(tray) = app.tray_by_id(TRAY_ID) else {
        return;
    };
    let lines = notice_lines(count, items, &summary_groups(summary));
    if let Ok(menu) = build_menu(app, count, &lines) {
        let _ = tray.set_menu(Some(menu));
    }
    let _ = tray.set_tooltip(Some(tooltip(count, summary)));
    if let Some(icon) = app.default_window_icon() {
        let icon = if count > 0 {
            let (width, height) = (icon.width(), icon.height());
            Image::new_owned(
                crate::badge::with_dot(icon.rgba(), width, height),
                width,
                height,
            )
        } else {
            icon.clone()
        };
        let _ = tray.set_icon(Some(icon));
    }
}

/// 打開視窗並展開通知清單（前端收到 `notification-due`、編號 0 時打開清單）。
fn open_notices(app: &AppHandle) {
    show_main(app);
    let _ = app.emit("notification-due", 0u64);
}

/// 打開選單上點的那一則（`notice-open`，前端算已讀並打開它）。
pub fn open_notice(app: &AppHandle, key: String) {
    show_main(app);
    let _ = app.emit("notice-open", key);
}

/// 選單上第幾則的識別。
fn notice_key(app: &AppHandle, index: usize) -> Option<String> {
    let state = app.try_state::<TrayNotices>()?;
    let key = state.keys.lock().get(index).cloned();
    key
}

/// 讓工作列的圖示閃幾下、亮著，直到使用者點開視窗（「到期前多久」的提醒發出時）。
/// 視窗已經在最前面時不閃（系統自己會略過）；縮在系統匣（視窗藏著）時沒有工作列的圖示，也不閃。
pub fn flash_taskbar(app: &AppHandle) {
    let Some(window) = app.get_window("main") else {
        return;
    };
    if window.is_visible().unwrap_or(false) {
        let _ = window.request_user_attention(Some(tauri::UserAttentionType::Informational));
    }
}

/// 設定裡的「關閉視窗時縮到系統匣」（沒設定過時是開啟）。
pub fn close_to_tray(settings: Option<&serde_json::Value>) -> bool {
    settings
        .and_then(|v| v.get("closeToTray"))
        .and_then(|v| v.as_bool())
        .unwrap_or(true)
}

/// 打開主視窗（從系統匣、通知回來時）。
pub fn show_main(app: &AppHandle) {
    if let Some(w) = app.get_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

/// 建立系統匣的圖示與選單。
pub fn create(app: &AppHandle) -> tauri::Result<()> {
    let menu = build_menu(app, 0, &[])?;
    app.manage(TrayNotices {
        count: AtomicU32::new(0),
        keys: Mutex::new(Vec::new()),
    });
    let mut tray = TrayIconBuilder::with_id(TRAY_ID)
        .tooltip("oMarker")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "tray-open" => show_main(app),
            "tray-notices" | "tray-notices-more" => open_notices(app),
            "tray-check" => {
                let _ = app.emit("tray-check", ());
            }
            "tray-quit" => app.exit(0),
            "tray-notice-read-all" => {
                let _ = app.emit("notice-read-all", ());
            }
            id => {
                let index = id.strip_prefix("tray-notice:").and_then(|i| i.parse().ok());
                if let Some(key) = index.and_then(|i| notice_key(app, i)) {
                    open_notice(app, key);
                }
            }
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                // 有沒看過的通知：打開視窗並展開通知清單；沒有時只打開視窗。
                let app = tray.app_handle();
                let unread = app
                    .try_state::<TrayNotices>()
                    .is_some_and(|s| s.count.load(Ordering::Relaxed) > 0);
                if unread {
                    open_notices(app);
                } else {
                    show_main(app);
                }
            }
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    Ok(())
}

/// 主視窗按關閉時：設定要常駐就只藏起視窗（第一次藏起來時說明程式還在背景執行）。
pub fn on_window_event(window: &Window, event: &WindowEvent) {
    let WindowEvent::CloseRequested { api, .. } = event else {
        return;
    };
    let app = window.app_handle();
    if !close_to_tray(crate::settings::read_value(app).as_ref()) {
        return;
    }
    api.prevent_close();
    let _ = window.hide();
    // 視窗藏起來之前存下大小與位置（之後選「結束」時視窗已經藏著）。
    crate::window_state::save(app);
    if first_hide(app) {
        crate::notify::tray_hint(app);
    }
}

/// 這台電腦第一次縮到系統匣嗎（記在 App 的資料夾裡，之後不再說明）。
fn first_hide(app: &AppHandle) -> bool {
    let Ok(dir) = app.path().app_data_dir() else {
        return false;
    };
    let mark = dir.join("tray-hint-shown");
    if mark.exists() {
        return false;
    }
    let _ = std::fs::create_dir_all(&dir);
    std::fs::write(mark, b"1").is_ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn writes_the_tray_tooltip_and_menu_label() {
        assert_eq!(tooltip(0, ""), "oMarker");
        assert_eq!(tooltip(0, "今天到期 2"), "oMarker");
        assert_eq!(
            tooltip(3, "今天到期 2、已過期 1"),
            "oMarker — 3 個通知：今天到期 2、已過期 1"
        );
        assert_eq!(tooltip(3, ""), "oMarker — 3 個通知");
        assert_eq!(notices_label(0), "通知");
        assert_eq!(notices_label(3), "通知（3）");
        assert_eq!(notices_label(12), "通知（12）");
    }

    fn item(key: &str, label: &str, group: &str) -> NoticeMenuItem {
        NoticeMenuItem {
            key: key.into(),
            label: label.into(),
            group: group.into(),
        }
    }

    #[test]
    fn lists_unread_notices_by_group() {
        let items = [
            item("due:1", "明天 22:00 到期：部署單 A", "即將到期"),
            item("due:2", "明天 22:00 到期：部署單 B", "即將到期"),
            item("wi:3", "新指派：報表匯出", "新指派或有更新"),
        ];
        let groups = summary_groups("即將到期 2、新指派或有更新 3");
        assert_eq!(
            groups,
            vec![("即將到期".into(), 2), ("新指派或有更新".into(), 3)]
        );
        assert_eq!(
            notice_lines(5, &items, &groups),
            vec![
                NoticeLine::Group("即將到期（2）".into()),
                NoticeLine::Item(0, "明天 22:00 到期：部署單 A".into()),
                NoticeLine::Item(1, "明天 22:00 到期：部署單 B".into()),
                NoticeLine::Separator,
                NoticeLine::Group("新指派或有更新（3）".into()),
                NoticeLine::Item(2, "新指派：報表匯出".into()),
                // 送來的只有前幾則：其餘的寫出還有幾則。
                NoticeLine::More(2),
                NoticeLine::Separator,
                NoticeLine::ReadAll,
                NoticeLine::ShowAll,
            ]
        );
        // 沒有通知：子選單是空的（變灰）。
        assert_eq!(notice_lines(0, &[], &[]), vec![]);
    }

    #[test]
    fn shortens_long_menu_labels() {
        assert_eq!(short_label("  新指派：短的  "), "新指派：短的");
        let long = "新".repeat(80);
        let short = short_label(&long);
        assert_eq!(short.chars().count(), LABEL_MAX);
        assert!(short.ends_with('…'));
    }

    #[test]
    fn closes_to_the_tray_unless_turned_off() {
        assert!(close_to_tray(None));
        assert!(close_to_tray(Some(&serde_json::json!({}))));
        assert!(close_to_tray(Some(
            &serde_json::json!({ "closeToTray": true })
        )));
        assert!(!close_to_tray(Some(
            &serde_json::json!({ "closeToTray": false })
        )));
    }
}
