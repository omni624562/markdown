//! Windows 工作列的跳躍清單（在工作列的 oMarker 圖示上按右鍵）：
//! - 「通知」：鈴鐺裡沒看過的工作項目（最多 5 則），加上「看全部通知（n）…」。點了打開那個工作項目。
//!   前端每次鈴鐺的數字變了就送過來（`set_jump_notices`）；設定成只顯示數字時不送標題。
//! - 「工作」：常用的動作，例如新增文件、開啟資料夾、立即檢查。
//!
//! 每一項都是指向 oMarker 本身的捷徑，帶著 `--task <名稱>`。oMarker 已經開著時，單一執行個體
//! 外掛把參數交給已經開著的視窗（`on_second_instance`）；還沒開時由前端啟動後問 `startup_task`。
//! 名稱只接受 [`TASKS`] 裡的、`notices`，以及 `notice:<編號>`，其他的一律忽略。
//!
//! 清單的文字跟著介面語言：前端設定語言（`set_language`）時重建。其他系統不做任何事。

use parking_lot::Mutex;
use std::ffi::OsString;

use serde::Deserialize;

/// 跳躍清單的動作（`--task` 後面的名稱）。前端把名稱對應到自己的指令。
pub const TASKS: &[&str] = &["new", "open", "open-folder", "check"];

/// 「看全部通知」：打開鈴鐺的清單。
const ALL_NOTICES: &str = "notices";
/// 打開一則通知：`notice:<工作項目編號>`。
const NOTICE: &str = "notice:";
/// 「通知」分類最多列幾則。
const MAX_NOTICES: usize = 5;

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

/// 鈴鐺裡沒看過的一則（跳躍清單只需要編號與標題）。
#[derive(Deserialize, Debug, Clone, PartialEq)]
pub struct JumpNotice {
    pub id: u64,
    pub title: String,
}

struct Notices {
    items: Vec<JumpNotice>,
    total: u32,
}

static NOTICES: Mutex<Notices> = Mutex::new(Notices {
    items: Vec::new(),
    total: 0,
});

/// 命令列裡的 `--task <名稱>`；不認得的名稱是 `None`。
pub fn task_arg<S: AsRef<std::ffi::OsStr>>(args: &[S]) -> Option<String> {
    let at = args.iter().position(|a| a.as_ref() == FLAG)?;
    let name = args.get(at + 1)?.as_ref().to_str()?;
    let known = TASKS.contains(&name)
        || name == ALL_NOTICES
        || name.strip_prefix(NOTICE).is_some_and(|id| {
            !id.is_empty() && id.len() <= 12 && id.bytes().all(|b| b.is_ascii_digit())
        });
    known.then(|| name.to_string())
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
pub fn startup_task() -> Option<String> {
    use std::sync::atomic::{AtomicBool, Ordering};
    static ASKED: AtomicBool = AtomicBool::new(false);
    if ASKED.swap(true, Ordering::Relaxed) {
        return None;
    }
    let args: Vec<OsString> = std::env::args_os().skip(1).collect();
    task_arg(&args)
}

/// 鈴鐺裡沒看過的通知（`items` 只列前幾則；只顯示數字時是空的）與總數。沒變就不重建。
#[tauri::command]
pub fn set_jump_notices(items: Vec<JumpNotice>, total: u32) {
    if store_notices(items, total) {
        refresh();
    }
}

/// 記下來；和上次一樣時回傳 false。
fn store_notices(items: Vec<JumpNotice>, total: u32) -> bool {
    let items: Vec<JumpNotice> = items
        .into_iter()
        .take(MAX_NOTICES)
        .map(|n| JumpNotice {
            id: n.id,
            title: one_line(&n.title),
        })
        .collect();
    let mut now = NOTICES.lock();
    if now.items == items && now.total == total {
        return false;
    }
    *now = Notices { items, total };
    true
}

/// 標題只留一行、不要太長（跳躍清單放不下的會被截掉，太長的先截好）。
fn one_line(title: &str) -> String {
    let flat = title.split_whitespace().collect::<Vec<_>>().join(" ");
    if flat.chars().count() <= 60 {
        flat
    } else {
        flat.chars().take(59).chain(['…']).collect()
    }
}

/// 「通知」分類的項目：（`--task` 的名稱, 顯示文字）。沒有沒看過的通知時是空的（整個分類不顯示）。
#[cfg_attr(not(windows), allow(dead_code))]
fn notice_entries() -> Vec<(String, String)> {
    let now = NOTICES.lock();
    if now.total == 0 {
        return vec![];
    }
    let mut out: Vec<(String, String)> = now
        .items
        .iter()
        .map(|n| (format!("{NOTICE}{}", n.id), n.title.clone()))
        .collect();
    out.push((
        ALL_NOTICES.to_string(),
        tr!("看全部通知（{n}）…", n = now.total),
    ));
    out
}

/// 依目前的語言與通知重建跳躍清單（在背景執行緒，不擋住呼叫的地方）。
pub fn refresh() {
    #[cfg(windows)]
    std::thread::spawn(|| {
        // 一次只建一份，免得兩條執行緒的清單交錯。
        static BUILDING: Mutex<()> = Mutex::new(());
        let _one = BUILDING.lock();
        if let Err(e) = imp::build() {
            eprintln!("jump list: {e}");
        }
    });
}

#[cfg(windows)]
mod imp {
    use std::collections::HashSet;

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
        let notices = super::notice_entries();
        let category = tr!("通知");
        // SAFETY: 一般的 COM 呼叫；介面都由 CoCreateInstance 建立，用完自動釋放。
        unsafe {
            let list: ICustomDestinationList =
                CoCreateInstance(&DestinationList, None, CLSCTX_INPROC_SERVER)?;
            let mut slots = 0u32;
            let removed: IObjectArray = list.BeginList(&mut slots)?;
            // 使用者從清單上移除的項目不能再放回去（放了整個分類都會失敗）。
            let removed = removed_args(&removed);
            let shown: Vec<_> = notices
                .iter()
                .filter(|(name, _)| !removed.contains(&args(name)))
                .collect();
            if !shown.is_empty() {
                let items = collection()?;
                for (name, title) in shown {
                    items.AddObject(&link(&exe, name, title)?)?;
                }
                // 失敗時只少這一個分類，「工作」照樣更新。
                if let Err(e) =
                    list.AppendCategory(&HSTRING::from(category), &items.cast::<IObjectArray>()?)
                {
                    eprintln!("jump list notices: {e}");
                }
            }

            let tasks = collection()?;
            for name in super::TASKS {
                tasks.AddObject(&link(&exe, name, &super::title(name))?)?;
            }
            list.AddUserTasks(&tasks.cast::<IObjectArray>()?)?;
            list.CommitList()
        }
    }

    fn args(name: &str) -> String {
        format!("{} {name}", super::FLAG)
    }

    unsafe fn collection() -> windows::core::Result<IObjectCollection> {
        // SAFETY: 由呼叫的地方保證已初始化 COM。
        unsafe { CoCreateInstance(&EnumerableObjectCollection, None, CLSCTX_INPROC_SERVER) }
    }

    /// 被移除的捷徑帶的參數。
    unsafe fn removed_args(removed: &IObjectArray) -> HashSet<String> {
        let mut out = HashSet::new();
        // SAFETY: 由呼叫的地方保證已初始化 COM；陣列由 BeginList 傳回。
        unsafe {
            let count = removed.GetCount().unwrap_or(0);
            for i in 0..count {
                let Ok(link) = removed.GetAt::<IShellLinkW>(i) else {
                    continue;
                };
                let mut buf = [0u16; 1024];
                if link.GetArguments(&mut buf).is_ok() {
                    let end = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
                    out.insert(String::from_utf16_lossy(&buf[..end]));
                }
            }
        }
        out
    }

    /// 指向 oMarker 本身、帶 `--task <名稱>` 的捷徑。
    unsafe fn link(exe: &HSTRING, name: &str, title: &str) -> windows::core::Result<IShellLinkW> {
        // SAFETY: 由呼叫的地方保證已初始化 COM。
        unsafe {
            let link: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER)?;
            link.SetPath(exe)?;
            link.SetArguments(&HSTRING::from(args(name)))?;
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
        let task = |v: &[&str]| task_arg(&os(v));
        assert_eq!(task(&["--task", "new"]).as_deref(), Some("new"));
        assert_eq!(
            task(&["--task", "open-folder"]).as_deref(),
            Some("open-folder")
        );
        assert_eq!(task(&["--task", "notices"]).as_deref(), Some("notices"));
        assert_eq!(task(&["--task", "notice:42"]).as_deref(), Some("notice:42"));
        assert_eq!(task(&["--task", "notice:"]), None);
        assert_eq!(task(&["--task", "notice:4x"]), None);
        assert_eq!(task(&["--task", "rm"]), None);
        assert_eq!(task(&["--task"]), None);
        assert_eq!(task(&["C:\\Users\\me\\a.md"]), None);
    }

    #[test]
    fn task_name_is_not_a_path() {
        assert_eq!(without_task(os(&["--task", "new", "a.md"])), os(&["a.md"]));
        assert!(without_task(os(&["--task", "check"])).is_empty());
    }

    #[test]
    fn titles_are_one_short_line() {
        assert_eq!(one_line("  更新\n憑證  "), "更新 憑證");
        let long = "長".repeat(80);
        assert_eq!(one_line(&long).chars().count(), 60);
        assert!(one_line(&long).ends_with('…'));
    }

    #[test]
    fn notices_category() {
        let items: Vec<JumpNotice> = (1..=7)
            .map(|id| JumpNotice {
                id,
                title: format!("工作 {id}"),
            })
            .collect();
        assert!(store_notices(items.clone(), 9));
        assert!(!store_notices(items, 9), "沒變就不重建");
        let list = notice_entries();
        assert_eq!(list.len(), MAX_NOTICES + 1, "最多 5 則，加上「看全部」");
        assert_eq!(list[0], ("notice:1".to_string(), "工作 1".to_string()));
        assert_eq!(list.last().unwrap().0, "notices");
        assert!(list.last().unwrap().1.contains('9'));
        // 只顯示數字：沒有標題，只有「看全部通知（n）…」。
        store_notices(vec![], 2);
        assert_eq!(notice_entries().len(), 1);
        store_notices(vec![], 0);
        assert!(notice_entries().is_empty());
    }
}
