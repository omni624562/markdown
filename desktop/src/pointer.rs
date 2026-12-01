//! 滑鼠指標：開系統對話框（另存新檔、開啟檔案、確認…）之前把它叫出來。
//!
//! Windows 預設「打字時隱藏指標」：在編輯區打字時指標會藏起來，要動一下滑鼠才回來。剛打完字就按 Ctrl+S，
//! 對話框開了指標卻還藏著，看起來像不見了。對話框出現前先讓指標動一下再回到原位（位置實際上沒有變），
//! 編輯區收到滑鼠移動就會把指標顯示回來。

/// 把藏起來的指標叫出來。不等它做完（另一條執行緒上做，前後大約 40 毫秒），不會拖慢對話框。
pub fn reveal() {
    #[cfg(windows)]
    std::thread::spawn(|| {
        use windows_sys::Win32::Foundation::POINT;
        use windows_sys::Win32::UI::WindowsAndMessaging::{GetCursorPos, SetCursorPos};
        let mut at = POINT { x: 0, y: 0 };
        // SAFETY：`at` 是有效的 POINT；兩個函式都只讀寫指標的位置。
        unsafe {
            if GetCursorPos(&mut at) == 0 {
                return;
            }
            // 移一個像素再移回來：中間要隔一下，否則兩次移動會被合併成「沒有動」。
            // 靠螢幕右緣時往左移，免得被擋在邊上等於沒移。
            let nudged = if SetCursorPos(at.x + 1, at.y) != 0 && moved_from(at) {
                true
            } else {
                SetCursorPos(at.x - 1, at.y) != 0
            };
            if nudged {
                std::thread::sleep(std::time::Duration::from_millis(40));
                // 這段時間使用者自己動了滑鼠（位置不是我們移過去的那一格）：不要把指標拉回去。
                let mut now = POINT { x: 0, y: 0 };
                if GetCursorPos(&mut now) != 0 && now.y == at.y && (now.x - at.x).abs() == 1 {
                    SetCursorPos(at.x, at.y);
                }
            }
        }
    });
}

/// 指標現在不在 `at`（剛剛的移動真的生效了）。
#[cfg(windows)]
unsafe fn moved_from(at: windows_sys::Win32::Foundation::POINT) -> bool {
    let mut now = windows_sys::Win32::Foundation::POINT { x: 0, y: 0 };
    windows_sys::Win32::UI::WindowsAndMessaging::GetCursorPos(&mut now) != 0 && now.x != at.x
}
