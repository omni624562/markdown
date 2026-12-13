//! 結束 oMarker 前先問：前端有還沒存的修改（例如 Excel 內建檢視改過的儲存格）時，關主視窗或選系統匣的「結束」
//! 不直接結束，而是打開視窗請前端問（儲存、不儲存或取消），前端確定之後再呼叫 `quit_app`。
//! 關視窗只是縮到系統匣（設定要常駐）時不用問：程式還在，修改也還在。

use std::sync::atomic::{AtomicBool, Ordering};

use tauri::{AppHandle, Emitter, Manager};

/// 前端有沒有還沒存的修改（前端每次變的時候告訴原生端）。
#[derive(Default)]
pub struct Unsaved(AtomicBool);

/// 前端告訴原生端：現在有沒有還沒存的修改。
#[tauri::command]
pub fn set_unsaved_edits(app: AppHandle, unsaved: bool) {
    if let Some(s) = app.try_state::<Unsaved>() {
        s.0.store(unsaved, Ordering::Relaxed);
    }
}

/// 前端問過使用者（存好了或決定不存）之後結束。
#[tauri::command]
pub fn quit_app(app: AppHandle) {
    set_unsaved_edits(app.clone(), false);
    app.exit(0);
}

/// 要結束了：有還沒存的修改時打開視窗、請前端問，回傳 true（先不要結束）。
pub fn ask_first(app: &AppHandle) -> bool {
    let unsaved = app
        .try_state::<Unsaved>()
        .is_some_and(|s| s.0.load(Ordering::Relaxed));
    if !unsaved {
        return false;
    }
    crate::tray::show_main(app);
    let _ = app.emit("quit-requested", ());
    true
}
