//! 常駐在系統匣：關閉視窗時（設定「關閉視窗時縮到系統匣」，預設開啟）不結束程式，只把視窗藏起來，
//! 前端照設定的間隔在背景檢查工作項目與新版本，有消息就跳出系統通知。
//!
//! 系統匣的圖示：按一下打開視窗；右鍵選單有「開啟 oMarker」「通知」「立即檢查」「結束」。
//! 要真的結束程式：選單的「結束」，或在設定裡關掉這個選項後再關閉視窗。
//!
//! 有沒看過的通知時（前端送來的數字，見 badge.rs）：圖示加上紅點，提示文字寫出有幾則、各是什麼
//! （「oMarker — 3 個通知：今天到期 2、已過期 1」），選單的「通知」寫成「通知（3）」；按一下圖示或選「通知」
//! 就打開視窗並展開通知清單。沒有時圖示、提示文字與按一下的行為都和原本一樣。

use std::sync::atomic::{AtomicU32, Ordering};

use tauri::image::Image;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, Window, WindowEvent};

/// 系統匣圖示的識別。
const TRAY_ID: &str = "main";

/// 系統匣上的通知：選單的那一項（文字跟著數字變）與沒看過的有幾則。
pub struct TrayNotices {
    item: MenuItem<tauri::Wry>,
    count: AtomicU32,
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

/// 沒看過的通知有幾則：更新系統匣的圖示（紅點）、提示文字與選單。
pub fn set_notices(app: &AppHandle, count: u32, summary: &str) {
    if let Some(state) = app.try_state::<TrayNotices>() {
        state.count.store(count, Ordering::Relaxed);
        let _ = state.item.set_text(notices_label(count));
    }
    let Some(tray) = app.tray_by_id(TRAY_ID) else {
        return;
    };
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
        crate::webview_settings::set_background(&w, false);
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

/// 建立系統匣的圖示與選單。
pub fn create(app: &AppHandle) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, "tray-open", tr!("開啟 oMarker"), true, None::<&str>)?;
    let notices = MenuItem::with_id(app, "tray-notices", notices_label(0), true, None::<&str>)?;
    let check = MenuItem::with_id(app, "tray-check", tr!("立即檢查"), true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "tray-quit", tr!("結束"), true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &notices, &check, &quit])?;
    app.manage(TrayNotices {
        item: notices,
        count: AtomicU32::new(0),
    });
    let mut tray = TrayIconBuilder::with_id(TRAY_ID)
        .tooltip("oMarker")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "tray-open" => show_main(app),
            "tray-notices" => open_notices(app),
            "tray-check" => {
                let _ = app.emit("tray-check", ());
            }
            // 有還沒存的修改時先問（見 quit_guard.rs）。
            "tray-quit" if !crate::quit_guard::ask_first(app) => app.exit(0),
            _ => {}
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

/// 主視窗按關閉時：設定要常駐就只藏起視窗（第一次藏起來時說明程式還在背景執行）；
/// 不常駐、有還沒存的修改時先問（見 quit_guard.rs）。
pub fn on_window_event(window: &Window, event: &WindowEvent) {
    let WindowEvent::CloseRequested { api, .. } = event else {
        return;
    };
    let app = window.app_handle();
    if !close_to_tray(crate::settings::read_value(app).as_ref()) {
        // 真的要結束：有還沒存的修改時先問。
        if crate::quit_guard::ask_first(app) {
            api.prevent_close();
        }
        return;
    }
    api.prevent_close();
    let _ = window.hide();
    crate::webview_settings::set_background(window, true);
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
