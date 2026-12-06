//! Windows 工作列的跳躍清單（在工作列的 oMarker 圖示上按右鍵）：「工作」分類放常用的動作，
//! 例如新增文件、開啟資料夾、立即檢查。
//!
//! 每一項都是指向 oMarker 本身的捷徑，帶著 `--task <名稱>`。oMarker 已經開著時，單一執行個體
//! 外掛把參數交給已經開著的視窗（`on_second_instance`）；還沒開時由前端啟動後問 `startup_task`。
//! 名稱只接受 [`TASKS`] 裡的，其他的一律忽略。
//!
//! 清單的文字跟著介面語言：前端設定語言（`set_language`）時重建。其他系統不做任何事。

use std::ffi::OsString;

/// 跳躍清單的動作（`--task` 後面的名稱）。前端把名稱對應到自己的指令。
pub const TASKS: &[&str] = &["new", "open", "open-folder", "check"];

/// 動作在清單上的文字（跟著介面語言）。
#[cfg_attr(not(windows), allow(dead_code))]
fn title(name: &str) -> String {
    match name {
        "new" => tr!("新增文件"),
        "open" => tr!("開啟檔案…"),
        "open-folder" => tr!("開啟資料夾…"),
        _ => tr!("立即檢查"),
    }
}

const FLAG: &str = "--task";

/// 命令列裡的 `--task <名稱>`；名稱不在 [`TASKS`] 裡時是 `None`。
pub fn task_arg<S: AsRef<std::ffi::OsStr>>(args: &[S]) -> Option<&'static str> {
    let at = args.iter().position(|a| a.as_ref() == FLAG)?;
    let name = args.get(at + 1)?.as_ref().to_str()?;
    TASKS.iter().copied().find(|n| *n == name)
}

/// 拿掉 `--task <名稱>` 之後的參數（避免把動作名稱當成要開的檔案）。
pub fn without_task(args: impl IntoIterator<Item = OsString>) -> Vec<OsString> {
    let mut out = Vec::new();
    let mut skip = false;
    for a in args {
        if skip {
            skip = false;
        } else if a == FLAG {
            skip = true;
        } else {
            out.push(a);
        }
    }
    out
}

/// 啟動時命令列帶的動作（從跳躍清單打開 oMarker 時）。只回答一次，重新整理頁面不會再做一次。
#[tauri::command]
pub fn startup_task() -> Option<&'static str> {
    use std::sync::atomic::{AtomicBool, Ordering};
    static ASKED: AtomicBool = AtomicBool::new(false);
    if ASKED.swap(true, Ordering::Relaxed) {
        return None;
    }
    let args: Vec<OsString> = std::env::args_os().skip(1).collect();
    task_arg(&args)
}

/// 依目前的語言重建跳躍清單（在背景執行緒，不擋住呼叫的地方）。
pub fn refresh() {
    #[cfg(windows)]
    std::thread::spawn(|| {
        if let Err(e) = imp::build() {
            eprintln!("jump list: {e}");
        }
    });
}

#[cfg(windows)]
mod imp {
    use windows::core::{Interface, HSTRING};
    use windows::Win32::Storage::EnhancedStorage::PKEY_Title;
    use windows::Win32::System::Com::StructuredStorage::PROPVARIANT;
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_INPROC_SERVER,
        COINIT_APARTMENTTHREADED,
    };
    use windows::Win32::UI::Shell::Common::{IObjectArray, IObjectCollection};
    use windows::Win32::UI::Shell::PropertiesSystem::IPropertyStore;
    use windows::Win32::UI::Shell::{
        DestinationList, EnumerableObjectCollection, ICustomDestinationList, IShellLinkW, ShellLink,
    };

    pub fn build() -> windows::core::Result<()> {
        // SAFETY: 這條執行緒是自己開的，成功初始化才配對呼叫 CoUninitialize。
        let init = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED) };
        let out = build_list();
        if init.is_ok() {
            // SAFETY: 和上面成功的 CoInitializeEx 配對。
            unsafe { CoUninitialize() };
        }
        out
    }

    fn build_list() -> windows::core::Result<()> {
        let exe = std::env::current_exe()
            .map_err(|e| windows::core::Error::new(windows::core::HRESULT(-1), e.to_string()))?;
        let exe = HSTRING::from(exe.as_os_str());
        // SAFETY: 一般的 COM 呼叫；介面都由 CoCreateInstance 建立，用完自動釋放。
        unsafe {
            let list: ICustomDestinationList =
                CoCreateInstance(&DestinationList, None, CLSCTX_INPROC_SERVER)?;
            let mut slots = 0u32;
            let _removed: IObjectArray = list.BeginList(&mut slots)?;
            let tasks: IObjectCollection =
                CoCreateInstance(&EnumerableObjectCollection, None, CLSCTX_INPROC_SERVER)?;
            for name in super::TASKS {
                tasks.AddObject(&link(&exe, name, &super::title(name))?)?;
            }
            list.AddUserTasks(&tasks.cast::<IObjectArray>()?)?;
            list.CommitList()
        }
    }

    /// 指向 oMarker 本身、帶 `--task <名稱>` 的捷徑。
    unsafe fn link(exe: &HSTRING, name: &str, title: &str) -> windows::core::Result<IShellLinkW> {
        // SAFETY: 由呼叫的地方保證已初始化 COM。
        unsafe {
            let link: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER)?;
            link.SetPath(exe)?;
            link.SetArguments(&HSTRING::from(format!("{} {name}", super::FLAG)))?;
            link.SetIconLocation(exe, 0)?;
            let store: IPropertyStore = link.cast()?;
            store.SetValue(&PKEY_Title, &PROPVARIANT::from(title))?;
            store.Commit()?;
            Ok(link)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn os(v: &[&str]) -> Vec<OsString> {
        v.iter().map(OsString::from).collect()
    }

    #[test]
    fn reads_known_tasks_only() {
        assert_eq!(task_arg(&os(&["--task", "new"])), Some("new"));
        assert_eq!(
            task_arg(&os(&["--task", "open-folder"])),
            Some("open-folder")
        );
        assert_eq!(task_arg(&os(&["--task", "rm"])), None);
        assert_eq!(task_arg(&os(&["--task"])), None);
        assert_eq!(task_arg(&os(&["C:\\Users\\me\\a.md"])), None);
    }

    #[test]
    fn task_name_is_not_a_path() {
        assert_eq!(without_task(os(&["--task", "new", "a.md"])), os(&["a.md"]));
        assert!(without_task(os(&["--task", "check"])).is_empty());
    }
}
