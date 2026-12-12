//! Office 預覽：Windows 有安裝 Office 時，用 Office 自己的預覽元件（和檔案總管的「預覽窗格」同一個，
//! Preview Handler）在 oMarker 的分頁裡顯示 Word、Excel、PowerPoint，版面、格式、圖表都和在 Office 裡看到的一樣
//! （只能看，不能改）。
//!
//! 預覽是蓋在網頁上面的一個原生子視窗：前端（`web/src/app/office-preview.ts`）量好放表格的位置
//! 告訴這裡（實體像素，相對於視窗的內容區），也告訴這裡哪些地方被選單、對話框、提示蓋住，
//! 預覽在那些地方挖洞（`SetWindowRgn`），選單不會被它擋住。
//!
//! 預覽元件在獨立的執行緒（STA、有自己的訊息迴圈）裡建立與操作：Office 的預覽元件要一兩秒才載入完，
//! 不能卡住主畫面。一次只開一個預覽。
//!
//! 只開 [`crate::workspace::office_target`] 允許的檔案；壓縮檔裡解出來的檔案只在 oMarker 自己的檢視裡看
//! （不交給其他程式），這裡也不開。其他平台沒有這個功能。

use serde::Deserialize;
use tauri::{AppHandle, WebviewWindow};

/// 視窗內容區裡的一塊範圍（實體像素）。
#[derive(Deserialize, Clone, Copy, Debug, PartialEq)]
pub struct Area {
    pub x: i32,
    pub y: i32,
    pub w: i32,
    pub h: i32,
}

/// 這種檔案有沒有可以用的 Office 預覽（Windows、有登記預覽元件）。
#[tauri::command]
pub async fn office_preview_available(path: String) -> bool {
    #[cfg(windows)]
    {
        let ext = extension(&path);
        crate::io::blocking(move || Ok::<_, String>(imp::handler_for(&ext).is_some()))
            .await
            .unwrap_or(false)
    }
    #[cfg(not(windows))]
    {
        let _ = path;
        false
    }
}

/// 開啟預覽，放在 `area`（已經開著別的就先關掉）。
#[tauri::command]
pub async fn office_preview_open(
    app: AppHandle,
    window: WebviewWindow,
    path: String,
    area: Area,
) -> Result<(), String> {
    let target = crate::workspace::office_target(&app, std::path::Path::new(&path))?;
    if crate::zip_view::is_extracted(&target) {
        return Err(tr!("壓縮檔裡的檔案只能用 oMarker 內建的檢視"));
    }
    #[cfg(windows)]
    {
        let parent = window.hwnd().map_err(|e| e.to_string())?.0 as isize;
        crate::io::blocking(move || imp::open(parent, &target, area)).await
    }
    #[cfg(not(windows))]
    {
        let _ = (window, area, target);
        Err(tr!("這台電腦不能用 Office 預覽"))
    }
}

/// 移動預覽（`area` 是 None 時藏起來）；`holes` 是被選單、對話框蓋住的地方（相對於 `area`）。
#[tauri::command]
pub fn office_preview_place(area: Option<Area>, holes: Vec<Area>) {
    #[cfg(windows)]
    imp::send(imp::Cmd::Place(area, holes));
    #[cfg(not(windows))]
    let _ = (area, holes);
}

/// 關掉預覽。
#[tauri::command]
pub fn office_preview_close() {
    #[cfg(windows)]
    imp::send(imp::Cmd::Close);
}

#[cfg(any(windows, test))]
fn extension(path: &str) -> String {
    std::path::Path::new(path)
        .extension()
        .map(|e| format!(".{}", e.to_string_lossy().to_ascii_lowercase()))
        .unwrap_or_default()
}

#[cfg(windows)]
mod imp {
    use super::Area;
    use parking_lot::Mutex;
    use std::path::Path;
    use std::sync::mpsc::{channel, Receiver, Sender};
    use std::sync::OnceLock;
    use std::time::Duration;
    use windows::core::{Interface, GUID, HSTRING, PCWSTR, PWSTR};
    use windows::Win32::Foundation::{HWND, LPARAM, RECT, WPARAM};
    use windows::Win32::Graphics::Gdi::{
        CombineRgn, CreateRectRgn, DeleteObject, SetWindowRgn, RGN_DIFF,
    };
    use windows::Win32::System::Com::{
        CLSIDFromString, CoCreateInstance, CoInitializeEx, CLSCTX_INPROC_SERVER,
        CLSCTX_LOCAL_SERVER, COINIT_APARTMENTTHREADED, STGM_READ, STGM_SHARE_DENY_NONE,
    };
    use windows::Win32::System::Threading::GetCurrentThreadId;
    use windows::Win32::UI::Shell::PropertiesSystem::{IInitializeWithFile, IInitializeWithStream};
    use windows::Win32::UI::Shell::{
        AssocQueryStringW, IPreviewHandler, SHCreateStreamOnFileEx, ASSOCF_INIT_DEFAULTTOSTAR,
        ASSOCSTR_SHELLEXTENSION,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        CreateWindowExW, DestroyWindow, DispatchMessageW, GetMessageW, PeekMessageW,
        PostThreadMessageW, SetParent, SetTimer, SetWindowLongPtrW, SetWindowPos, ShowWindow,
        TranslateMessage, GWL_STYLE, HWND_TOP, MSG, PM_NOREMOVE, SWP_NOACTIVATE, SWP_SHOWWINDOW,
        SW_HIDE, WM_NULL, WS_CHILD, WS_CLIPCHILDREN, WS_CLIPSIBLINGS, WS_EX_NOACTIVATE,
        WS_EX_TOOLWINDOW, WS_POPUP, WS_VISIBLE,
    };

    /// 檔案總管的預覽元件在登錄檔裡的類別（`shellex\{…}`）。
    const PREVIEW_HANDLER: &str = "{8895b1c6-b41f-4c1c-a562-0d564250836f}";

    /// 這個副檔名（`.xlsx`）登記的預覽元件。
    pub fn handler_for(ext: &str) -> Option<GUID> {
        if ext.is_empty() {
            return None;
        }
        let mut buf = [0u16; 64];
        let mut len = buf.len() as u32;
        // SAFETY: 緩衝區和長度一起傳入；AssocQueryStringW 只讀登錄檔。COM 在這個執行緒初始化過也沒關係。
        unsafe {
            let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
            AssocQueryStringW(
                ASSOCF_INIT_DEFAULTTOSTAR,
                ASSOCSTR_SHELLEXTENSION,
                &HSTRING::from(ext),
                &HSTRING::from(PREVIEW_HANDLER),
                Some(PWSTR(buf.as_mut_ptr())),
                &mut len,
            )
            .ok()
            .ok()?;
            CLSIDFromString(PCWSTR(buf.as_ptr())).ok()
        }
    }

    pub enum Cmd {
        Open {
            parent: isize,
            path: std::path::PathBuf,
            area: Area,
            done: Sender<Result<(), String>>,
        },
        Place(Option<Area>, Vec<Area>),
        Close,
    }

    struct Worker {
        tx: Mutex<Sender<Cmd>>,
        thread: u32,
    }

    static WORKER: OnceLock<Option<Worker>> = OnceLock::new();

    fn worker() -> Option<&'static Worker> {
        WORKER
            .get_or_init(|| {
                let (tx, rx) = channel();
                let (id_tx, id_rx) = channel();
                std::thread::Builder::new()
                    .name("office-preview".into())
                    .spawn(move || run(rx, id_tx))
                    .ok()?;
                let thread = id_rx.recv_timeout(Duration::from_secs(5)).ok()?;
                Some(Worker {
                    tx: Mutex::new(tx),
                    thread,
                })
            })
            .as_ref()
    }

    pub fn send(cmd: Cmd) {
        // 還沒開過預覽時不必為了「藏起來、關掉」啟動執行緒。
        if !matches!(cmd, Cmd::Open { .. }) && WORKER.get().is_none() {
            return;
        }
        let Some(w) = worker() else { return };
        if w.tx.lock().send(cmd).is_ok() {
            // 叫醒執行緒的訊息迴圈（漏掉也沒關係：計時器每 100 毫秒會再看一次）。
            // SAFETY: 只是送一個空訊息到這個執行緒的佇列。
            unsafe {
                let _ = PostThreadMessageW(w.thread, WM_NULL, WPARAM(0), LPARAM(0));
            }
        }
    }

    pub fn open(parent: isize, path: &Path, area: Area) -> Result<(), String> {
        let (done, wait) = channel();
        send(Cmd::Open {
            parent,
            path: path.to_path_buf(),
            area,
            done,
        });
        wait.recv_timeout(Duration::from_secs(30))
            .unwrap_or_else(|_| Err(tr!("Office 預覽沒有回應")))
    }

    /// 開著的預覽。
    struct Shown {
        hwnd: HWND,
        handler: IPreviewHandler,
    }

    impl Shown {
        fn close(self) {
            // SAFETY: 都在建立它們的這個執行緒上呼叫。
            unsafe {
                let _ = self.handler.Unload();
                let _ = DestroyWindow(self.hwnd);
            }
        }
    }

    fn run(rx: Receiver<Cmd>, id: Sender<u32>) {
        // SAFETY: 這個執行緒自己的 COM 初始化與訊息迴圈；視窗、預覽元件都只在這裡操作。
        unsafe {
            let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
            let mut msg = MSG::default();
            // 先建立訊息佇列，PostThreadMessageW 才送得到。
            let _ = PeekMessageW(&mut msg, None, 0, 0, PM_NOREMOVE);
            SetTimer(None, 0, 100, None);
            if id.send(GetCurrentThreadId()).is_err() {
                return;
            }
            let mut shown: Option<Shown> = None;
            while GetMessageW(&mut msg, None, 0, 0).0 > 0 {
                if !msg.hwnd.is_invalid() {
                    let _ = TranslateMessage(&msg);
                    DispatchMessageW(&msg);
                }
                while let Ok(cmd) = rx.try_recv() {
                    handle(cmd, &mut shown);
                }
            }
        }
    }

    fn handle(cmd: Cmd, shown: &mut Option<Shown>) {
        match cmd {
            Cmd::Open {
                parent,
                path,
                area,
                done,
            } => {
                if let Some(old) = shown.take() {
                    old.close();
                }
                let result = create(parent, &path, area).map(|s| *shown = Some(s));
                let _ = done.send(result.map_err(|e| failure(&path, e)));
            }
            Cmd::Place(area, holes) => {
                if let Some(s) = shown {
                    place(s, area, &holes);
                }
            }
            Cmd::Close => {
                if let Some(old) = shown.take() {
                    old.close();
                }
            }
        }
    }

    /// 哪一步失敗（說明裡寫出來，回報問題時看得出卡在哪裡）。
    #[derive(Clone, Copy)]
    enum Step {
        Window,
        Create,
        Load,
        Show,
    }

    /// 失敗的說明：哪一步、錯誤代碼；檔案有「從網路下載」的標記時補一句（Office 可能因此不讓預覽）。
    fn failure(path: &Path, (step, e): (Step, windows::core::Error)) -> String {
        let what = match step {
            Step::Window => tr!("建立預覽視窗時失敗"),
            Step::Create => tr!("啟動 Office 的預覽元件時失敗"),
            Step::Load => tr!("預覽元件讀取檔案時失敗"),
            Step::Show => tr!("預覽元件顯示內容時失敗"),
        };
        let mut text = tr!(
            "{what}（{code}）",
            what = what,
            code = format!("0x{:08X}", e.code().0 as u32)
        );
        if from_internet(path) {
            text.push_str(&tr!(
                "。這個檔案是從網路下載的（例如工作項目的附件），Office 可能因此不讓預覽"
            ));
        }
        text
    }

    /// 檔案有沒有 Windows 的「從網路下載」標記（`Zone.Identifier` 資料流的 ZoneId 是 3 網際網路或 4 限制的網站）。
    fn from_internet(path: &Path) -> bool {
        let mut zone = path.as_os_str().to_os_string();
        zone.push(":Zone.Identifier");
        std::fs::read_to_string(zone)
            .map(|t| {
                t.lines()
                    .any(|l| matches!(l.trim(), "ZoneId=3" | "ZoneId=4"))
            })
            .unwrap_or(false)
    }

    fn create(
        parent: isize,
        path: &Path,
        area: Area,
    ) -> Result<Shown, (Step, windows::core::Error)> {
        let ext = super::extension(&path.to_string_lossy());
        let clsid = handler_for(&ext).ok_or_else(|| {
            (
                Step::Create,
                windows::core::Error::from_hresult(windows::Win32::Foundation::E_NOINTERFACE),
            )
        })?;
        // SAFETY: 在這個執行緒建立視窗與預覽元件；失敗時把建立到一半的收掉。
        // 載入要一兩秒（等 prevhost.exe 開檔）：這段期間視窗先不掛在 oMarker 的視窗底下（還沒顯示的獨立視窗），
        // 否則兩個執行緒的輸入佇列會連在一起，主畫面也跟著卡住。載入好才改成子視窗、放到位置上。
        unsafe {
            // 載入期間放在螢幕外面、看得到（有些預覽元件在隱藏的視窗裡不肯畫），不搶焦點、不出現在工作列。
            let hwnd = CreateWindowExW(
                WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE,
                windows::core::w!("STATIC"),
                PCWSTR::null(),
                WS_POPUP | WS_CLIPCHILDREN | WS_VISIBLE,
                -32000,
                -32000,
                area.w.max(1),
                area.h.max(1),
                None,
                None,
                None,
                None,
            )
            .map_err(|e| (Step::Window, e))?;
            let ready = (|| -> Result<IPreviewHandler, (Step, windows::core::Error)> {
                // Office 的預覽元件登記成在另一個程序（prevhost.exe）裡執行，和檔案總管一樣；不行再試同一個程序。
                let handler: IPreviewHandler = CoCreateInstance(&clsid, None, CLSCTX_LOCAL_SERVER)
                    .or_else(|_| CoCreateInstance(&clsid, None, CLSCTX_INPROC_SERVER))
                    .map_err(|e| (Step::Create, e))?;
                let wide = HSTRING::from(path.as_os_str());
                // 能直接給路徑就給路徑（Office 自己開檔），不行再給資料流。
                let by_file = handler
                    .cast::<IInitializeWithFile>()
                    .and_then(|init| init.Initialize(&wide, STGM_READ.0));
                if let Err(file_error) = by_file {
                    let init = handler
                        .cast::<IInitializeWithStream>()
                        .map_err(|_| (Step::Load, file_error))?;
                    let stream = SHCreateStreamOnFileEx(
                        &wide,
                        (STGM_READ | STGM_SHARE_DENY_NONE).0,
                        0,
                        false,
                        None,
                    )
                    .map_err(|e| (Step::Load, e))?;
                    init.Initialize(&stream, STGM_READ.0)
                        .map_err(|e| (Step::Load, e))?;
                }
                let rect = RECT {
                    left: 0,
                    top: 0,
                    right: area.w,
                    bottom: area.h,
                };
                handler
                    .SetWindow(hwnd, &rect)
                    .map_err(|e| (Step::Show, e))?;
                handler.DoPreview().map_err(|e| (Step::Show, e))?;
                Ok(handler)
            })();
            match ready {
                Ok(handler) => {
                    SetWindowLongPtrW(
                        hwnd,
                        GWL_STYLE,
                        (WS_CHILD | WS_CLIPCHILDREN | WS_CLIPSIBLINGS).0 as isize,
                    );
                    if let Err(e) = SetParent(hwnd, Some(HWND(parent as *mut _))) {
                        let _ = handler.Unload();
                        let _ = DestroyWindow(hwnd);
                        return Err((Step::Window, e));
                    }
                    let s = Shown { hwnd, handler };
                    place(&s, Some(area), &[]);
                    Ok(s)
                }
                Err(e) => {
                    let _ = DestroyWindow(hwnd);
                    Err(e)
                }
            }
        }
    }

    fn place(s: &Shown, area: Option<Area>, holes: &[Area]) {
        // SAFETY: 視窗與預覽元件都是這個執行緒建立的。區域交給 SetWindowRgn 後由系統負責釋放。
        unsafe {
            let Some(a) = area.filter(|a| a.w > 0 && a.h > 0) else {
                let _ = ShowWindow(s.hwnd, SW_HIDE);
                return;
            };
            let _ = SetWindowPos(
                s.hwnd,
                Some(HWND_TOP),
                a.x,
                a.y,
                a.w,
                a.h,
                SWP_NOACTIVATE | SWP_SHOWWINDOW,
            );
            let _ = s.handler.SetRect(&RECT {
                left: 0,
                top: 0,
                right: a.w,
                bottom: a.h,
            });
            if holes.is_empty() {
                SetWindowRgn(s.hwnd, None, true);
                return;
            }
            let region = CreateRectRgn(0, 0, a.w, a.h);
            for h in holes {
                let hole = CreateRectRgn(h.x, h.y, h.x + h.w, h.y + h.h);
                CombineRgn(Some(region), Some(region), Some(hole), RGN_DIFF);
                let _ = DeleteObject(hole.into());
            }
            SetWindowRgn(s.hwnd, Some(region), true);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::extension;

    #[test]
    fn extension_is_lowercase_with_dot() {
        assert_eq!(extension(r"C:\Users\me\報表.XLSX"), ".xlsx");
        assert_eq!(extension("/tmp/無副檔名"), "");
    }
}
