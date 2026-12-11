//! 收緊 WebView2（Windows 的瀏覽器核心）的設定：關掉 app 用不到、留著反而有風險或會打擾的瀏覽器功能。
//!
//! - **瀏覽器內建的快速鍵**：重新整理（F5、Ctrl+R）、尋找（Ctrl+F、F3、Ctrl+G）、列印（Ctrl+P）、
//!   開發人員工具等。app 沒有自己處理的按鍵會落到瀏覽器核心手上：重新整理會丟掉還沒存的狀態，
//!   內建的尋找框會蓋在視窗按鈕上。複製、貼上、復原、全選這些編輯用的按鍵不受影響。
//! - **儲存密碼、自動填入**：設定裡有金鑰、權杖、密碼的欄位，不讓瀏覽器核心提議記住或自動填入。
//! - **瀏覽器內建的右鍵選單**（重新整理、另存新檔、列印…）：前端已經把所有右鍵換成自己的選單，
//!   這裡在原生端再關一次，哪天前端漏了也不會出現。
//!
//! - **縮到系統匣、最小化時少用記憶體**：視窗看不到時請瀏覽器核心把用不到的記憶體還給系統，打開或還原時
//!   恢復正常（`set_background`；最小化見 `on_window_event`）。背景檢查與通知照常運作。
//!
//! 其他平台的 webview 沒有這些設定，什麼都不做。

use tauri::{Webview, Window};

/// 套用到一個 webview（主畫面、終端機各呼叫一次）。設定失敗不影響啟動（舊版的 WebView2 沒有其中某些設定）。
pub fn harden(webview: &Webview) {
    #[cfg(windows)]
    {
        use webview2_com::Microsoft::Web::WebView2::Win32::{
            ICoreWebView2Settings3, ICoreWebView2Settings4,
        };
        use windows_core::Interface;

        let _ = webview.with_webview(|webview| {
            let run = || -> windows_core::Result<()> {
                // SAFETY: 這些都是 WebView2 的 COM 介面，在 with_webview 給的執行緒（建立 webview 的那一個）上呼叫。
                unsafe {
                    let settings = webview.controller().CoreWebView2()?.Settings()?;
                    settings.SetAreDefaultContextMenusEnabled(false)?;
                    if let Ok(s3) = settings.cast::<ICoreWebView2Settings3>() {
                        s3.SetAreBrowserAcceleratorKeysEnabled(false)?;
                    }
                    if let Ok(s4) = settings.cast::<ICoreWebView2Settings4>() {
                        s4.SetIsPasswordAutosaveEnabled(false)?;
                        s4.SetIsGeneralAutofillEnabled(false)?;
                    }
                }
                Ok(())
            };
            let _ = run();
        });
    }
    #[cfg(not(windows))]
    let _ = webview;
}

/// 這次是因為最小化才調低記憶體用量的嗎（還原時要調回來；縮到系統匣的由 `tray` 自己處理）。
static MINIMIZED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// 視窗最小化時調低記憶體用量，還原時調回來（最小化與還原都會送出 `Resized`）。
pub fn on_window_event(window: &Window, event: &tauri::WindowEvent) {
    use std::sync::atomic::Ordering;
    if !matches!(event, tauri::WindowEvent::Resized(_)) {
        return;
    }
    let minimized = window.is_minimized().unwrap_or(false);
    if MINIMIZED.swap(minimized, Ordering::Relaxed) != minimized {
        set_background(window, minimized);
    }
}

/// 視窗藏到系統匣、最小化（`true`）或重新打開（`false`）：調整視窗裡每個 webview 的記憶體用量目標。
/// 舊版的 WebView2 沒有這個設定，就什麼都不做。
pub fn set_background(window: &Window, background: bool) {
    #[cfg(windows)]
    for webview in window.webviews() {
        use webview2_com::Microsoft::Web::WebView2::Win32::{
            ICoreWebView2_19, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW,
            COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL,
        };
        use windows_core::Interface;

        let level = if background {
            COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW
        } else {
            COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL
        };
        let _ = webview.with_webview(move |webview| {
            // SAFETY: WebView2 的 COM 介面，在 with_webview 給的執行緒（建立 webview 的那一個）上呼叫。
            unsafe {
                if let Ok(core) = webview
                    .controller()
                    .CoreWebView2()
                    .and_then(|c| c.cast::<ICoreWebView2_19>())
                {
                    let _ = core.SetMemoryUsageTargetLevel(level);
                }
            }
        });
    }
    #[cfg(not(windows))]
    let _ = (window, background);
}
