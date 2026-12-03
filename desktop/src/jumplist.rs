//! 工作列圖示的右鍵選單（跳躍清單，Jump List）：最上面一組「通知」，列出沒看過的前幾則（和系統匣的「通知」子選單同一份），
//! 點一則就打開它。
//!
//! - 每一則是指向 oMarker 執行檔的捷徑，帶著 `--notice=<識別的十六進位>`：程式開著時由 single-instance 把參數交給
//!   開著的那一個（`notice_arg`，見 main.rs 的 `on_second_instance`），不會多開一個；程式沒開時就是打開 oMarker。
//! - 清單由 Windows 保存（程式結束後還在），所以啟動時先清一次（`clear_on_start`），設定關掉時也清掉。
//! - 同時保留 Windows 原本的「最近」一組（`KDC_RECENT`）。
//! - 只有 Windows 有；其他平台什麼都不做。

/// 捷徑帶的參數：`--notice=` 後面是識別（UTF-8）的十六進位，識別裡有空白、引號也不會被拆開。
pub const NOTICE_ARG: &str = "--notice=";

#[cfg_attr(
    not(any(windows, test)),
    expect(dead_code, reason = "捷徑只有 Windows 會建立") // i18n-ignore
)]
pub fn notice_arg_for(key: &str) -> String {
    let hex: String = key.bytes().map(|b| format!("{b:02x}")).collect();
    format!("{NOTICE_ARG}{hex}")
}

/// 命令列裡的 `--notice=…`：還原成識別；沒有或格式不對時是 None。
pub fn notice_arg<S: AsRef<str>>(args: &[S]) -> Option<String> {
    let hex = args
        .iter()
        .find_map(|a| a.as_ref().strip_prefix(NOTICE_ARG))?;
    if hex.is_empty() || !hex.len().is_multiple_of(2) {
        return None;
    }
    let bytes = (0..hex.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(hex.get(i..i + 2)?, 16).ok())
        .collect::<Option<Vec<u8>>>()?;
    String::from_utf8(bytes).ok()
}

/// 換成這幾則（識別、那一行的文字）；空的就拿掉「通知」這一組。在另一個執行緒做，不卡住呼叫的地方。
pub fn set_notices(items: Vec<(String, String)>) {
    #[cfg(windows)]
    imp::update(items);
    #[cfg(not(windows))]
    let _ = items;
}

/// 啟動時清掉上次留下的「通知」（前端算好之後再列）。
pub fn clear_on_start() {
    set_notices(Vec::new());
}

#[cfg(windows)]
mod imp {
    use parking_lot::Mutex;

    use windows::core::{Interface, HSTRING, PCWSTR, PWSTR};
    use windows::Win32::Storage::EnhancedStorage::PKEY_Title;
    use windows::Win32::System::Com::StructuredStorage::{
        PROPVARIANT, PROPVARIANT_0, PROPVARIANT_0_0, PROPVARIANT_0_0_0,
    };
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_INPROC_SERVER,
        COINIT_APARTMENTTHREADED,
    };
    use windows::Win32::System::Variant::VT_LPWSTR;
    use windows::Win32::UI::Shell::Common::{IObjectArray, IObjectCollection};
    use windows::Win32::UI::Shell::PropertiesSystem::IPropertyStore;
    use windows::Win32::UI::Shell::{
        DestinationList, EnumerableObjectCollection, ICustomDestinationList, IShellLinkW,
        ShellLink, KDC_RECENT,
    };

    /// 一次只更新一份（前後兩次很接近時，後面那一次等前面做完）。
    static BUSY: Mutex<()> = Mutex::new(());

    pub fn update(items: Vec<(String, String)>) {
        std::thread::spawn(move || {
            let _guard = BUSY.lock();
            // SAFETY: 這個執行緒自己初始化 COM、用完收掉；介面都由 windows crate 管理參考計數。
            unsafe {
                if CoInitializeEx(None, COINIT_APARTMENTTHREADED).is_err() {
                    return;
                }
                let _ = commit(&items);
                CoUninitialize();
            }
        });
    }

    unsafe fn link(exe: &HSTRING, key: &str, label: &str) -> windows::core::Result<IShellLinkW> {
        let link: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER)?;
        link.SetPath(exe)?;
        link.SetArguments(&HSTRING::from(super::notice_arg_for(key)))?;
        link.SetIconLocation(exe, 0)?;
        link.SetDescription(&HSTRING::from(label))?;
        // 跳躍清單上顯示的是捷徑的標題（PKEY_Title）。SetValue 會複製字串，這裡的緩衝區活到呼叫結束就好。
        let store: IPropertyStore = link.cast()?;
        let mut text: Vec<u16> = label.encode_utf16().chain(Some(0)).collect();
        let value = PROPVARIANT {
            Anonymous: PROPVARIANT_0 {
                Anonymous: std::mem::ManuallyDrop::new(PROPVARIANT_0_0 {
                    vt: VT_LPWSTR,
                    wReserved1: 0,
                    wReserved2: 0,
                    wReserved3: 0,
                    Anonymous: PROPVARIANT_0_0_0 {
                        pwszVal: PWSTR(text.as_mut_ptr()),
                    },
                }),
            },
        };
        store.SetValue(&PKEY_Title, &value)?;
        store.Commit()?;
        Ok(link)
    }

    unsafe fn commit(items: &[(String, String)]) -> windows::core::Result<()> {
        let list: ICustomDestinationList =
            CoCreateInstance(&DestinationList, None, CLSCTX_INPROC_SERVER)?;
        let mut slots = 0u32;
        // 使用者從清單上拿掉的項目（這裡的項目每次都換，不必理會）。
        let _removed: IObjectArray = list.BeginList(&mut slots)?;
        if !items.is_empty() {
            let exe = std::env::current_exe().map_err(|_| windows::core::Error::empty())?;
            let exe = HSTRING::from(exe.as_os_str());
            let collection: IObjectCollection =
                CoCreateInstance(&EnumerableObjectCollection, None, CLSCTX_INPROC_SERVER)?;
            // Windows 依螢幕高度決定最多幾項（slots）；多的不放，免得整組被拒。
            let max = if slots == 0 {
                items.len()
            } else {
                slots as usize
            };
            for (key, label) in items.iter().take(max) {
                collection.AddObject(&link(&exe, key, label)?)?;
            }
            let array: IObjectArray = collection.cast()?;
            let name = HSTRING::from(tr!("通知"));
            list.AppendCategory(PCWSTR(name.as_ptr()), &array)?;
        }
        list.AppendKnownCategory(KDC_RECENT)?;
        list.CommitList()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn passes_the_notice_key_on_the_command_line() {
        for key in [
            "due:120",
            "wi:3301@2026-12-03T10:00:00Z",
            "wiki:產品/首頁 說明@\"7\"",
        ] {
            let arg = notice_arg_for(key);
            assert!(arg.starts_with(NOTICE_ARG));
            assert!(!arg.contains(' '));
            assert_eq!(
                notice_arg(&["omarker.exe".to_string(), arg]).as_deref(),
                Some(key)
            );
        }
        assert_eq!(notice_arg(&["omarker.exe", "C:\\Users\\me\\a.md"]), None);
        assert_eq!(notice_arg(&["--notice="]), None);
        assert_eq!(notice_arg(&["--notice=abc"]), None);
        assert_eq!(notice_arg(&["--notice=zz"]), None);
    }
}
