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
    if from_internet(&target) {
        return Err(tr!("這個檔案是從網路下載的，Windows 不允許預覽"));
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

/// 檔案有沒有「從網路下載」的標記（例如工作項目的附件）：有的話 Windows 和 Office 都不讓預覽
/// （和檔案總管的預覽窗格一樣），要先 [`office_preview_unblock`]。
#[tauri::command]
pub async fn office_preview_blocked(app: AppHandle, path: String) -> bool {
    let Ok(target) = crate::workspace::office_target(&app, std::path::Path::new(&path)) else {
        return false;
    };
    crate::io::blocking(move || Ok::<_, String>(from_internet(&target)))
        .await
        .unwrap_or(false)
}

/// [`office_preview_unblock`] 的結果。
#[derive(serde::Serialize, Debug, PartialEq, Eq, Clone, Copy)]
#[serde(rename_all = "camelCase")]
pub enum Unblocked {
    /// 使用者沒有答應，檔案維持原樣。
    Cancelled,
    Once,
    /// 解除了，而且以後一律自動解除（設定已經存好）。
    Always,
}

/// 拿掉檔案「從網路下載」的標記（和檔案總管「內容」裡的「解除封鎖」一樣）。
/// 先用系統的對話框確認：這個標記是 Office 受保護的檢視的依據，不能只靠網頁自己的對話框。
/// 使用者設定了「自動解除封鎖」時不問。只限 [`crate::workspace::office_target`] 允許的檔案。
#[tauri::command]
pub async fn office_preview_unblock(
    app: AppHandle,
    window: tauri::Window,
    path: String,
) -> Result<Unblocked, String> {
    let target = crate::workspace::office_target(&app, std::path::Path::new(&path))?;
    let mut result = Unblocked::Once;
    if !crate::settings::auto_unblock(&app) {
        let name = target
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default();
        let question = crate::confirm::Question::new(
            tr!("解除封鎖「{name}」？", name = name),
            tr!("解除封鎖後，這個檔案會被當成你自己電腦上的檔案，Office 會直接開啟它的內容（和檔案總管「內容」裡的「解除封鎖」一樣）。只解除你信任的檔案。"),
        );
        let always = Some((tr!("以後一律自動解除"), false));
        match crate::confirm::choose(&window, question, tr!("解除封鎖並預覽"), always).await
        {
            None => return Ok(Unblocked::Cancelled),
            Some(false) => {}
            Some(true) => {
                crate::settings::set_auto_unblock(&app).await?;
                result = Unblocked::Always;
            }
        }
    }
    crate::io::blocking(move || unblock(&target)).await?;
    Ok(result)
}

/// 檔案有沒有 Windows 的「從網路下載」標記（`Zone.Identifier` 資料流的 ZoneId 是 3 網際網路或 4 限制的網站）。
#[cfg(windows)]
fn from_internet(path: &std::path::Path) -> bool {
    std::fs::read_to_string(zone_stream(path))
        .map(|t| internet_zone(&t))
        .unwrap_or(false)
}

#[cfg(not(windows))]
fn from_internet(_path: &std::path::Path) -> bool {
    false
}

#[cfg(windows)]
fn zone_stream(path: &std::path::Path) -> std::path::PathBuf {
    let mut zone = path.as_os_str().to_os_string();
    zone.push(":Zone.Identifier");
    zone.into()
}

#[cfg(windows)]
fn unblock(path: &std::path::Path) -> Result<(), String> {
    match std::fs::remove_file(zone_stream(path)) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.to_string()),
        _ => Ok(()),
    }
}

#[cfg(not(windows))]
fn unblock(_path: &std::path::Path) -> Result<(), String> {
    Ok(())
}

/// `Zone.Identifier` 的內容是不是網際網路（3）或限制的網站（4）。
#[cfg_attr(not(windows), allow(dead_code))]
fn internet_zone(text: &str) -> bool {
    text.lines()
        .any(|l| matches!(l.trim(), "ZoneId=3" | "ZoneId=4"))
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
    use windows::Win32::Foundation::S_FALSE;
    use windows::Win32::Foundation::{HWND, LPARAM, RECT, WPARAM};
    use windows::Win32::Graphics::Gdi::{
        CombineRgn, CreateRectRgn, DeleteObject, SetWindowRgn, RGN_DIFF,
    };
    use windows::Win32::System::Com::CLSCTX;
    use windows::Win32::System::Com::{
        CLSIDFromString, CoCreateInstance, CoInitializeEx, CLSCTX_INPROC_SERVER,
        CLSCTX_LOCAL_SERVER, COINIT_APARTMENTTHREADED, STGM_READ, STGM_SHARE_DENY_NONE,
    };
    use windows::Win32::System::Ole::{IObjectWithSite, OleInitialize};
    use windows::Win32::System::Threading::GetCurrentThreadId;
    use windows::Win32::UI::Shell::PropertiesSystem::{IInitializeWithFile, IInitializeWithStream};
    use windows::Win32::UI::Shell::{
        AssocQueryStringW, IPreviewHandler, IPreviewHandlerFrame, IPreviewHandlerFrame_Impl,
        SHCreateStreamOnFileEx, ASSOCF_INIT_DEFAULTTOSTAR, ASSOCSTR_SHELLEXTENSION,
        PREVIEWHANDLERFRAMEINFO,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        CreateWindowExW, DestroyWindow, DispatchMessageW, GetMessageW, PeekMessageW,
        PostThreadMessageW, SetTimer, SetWindowPos, ShowWindow, TranslateMessage, HWND_BOTTOM,
        HWND_TOP, MSG, PM_NOREMOVE, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_SHOWWINDOW,
        SW_HIDE, WINDOW_EX_STYLE, WM_NULL, WS_CHILD, WS_CLIPCHILDREN, WS_CLIPSIBLINGS, WS_VISIBLE,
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
            // OLE（不只 COM）：預覽元件在同一個程序執行時會用到拖放、剪貼簿。
            let _ = OleInitialize(None);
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
                let _ = done.send(result.map_err(failure));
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

    /// 失敗的說明：哪一步、錯誤代碼。
    fn failure((step, codes): (Step, String)) -> String {
        let what = match step {
            Step::Window => tr!("建立預覽視窗時失敗"),
            Step::Create => tr!("啟動 Office 的預覽元件時失敗"),
            Step::Load => tr!("預覽元件讀取檔案時失敗"),
            Step::Show => tr!("預覽元件顯示內容時失敗"),
        };
        tr!("{what}（{code}）", what = what, code = codes)
    }

    fn create(parent: isize, path: &Path, area: Area) -> Result<Shown, (Step, String)> {
        let ext = super::extension(&path.to_string_lossy());
        let clsid = handler_for(&ext).ok_or_else(|| (Step::Create, "no previewer".to_string()))?;
        // SAFETY: 在這個執行緒建立視窗與預覽元件；失敗時把建立到一半的收掉。
        // 和檔案總管一樣：一開始就是 oMarker 視窗裡、看得到、放在實際位置的子視窗。Office 的預覽元件要知道
        // 視窗在哪個螢幕上（縮放比例）才畫得出來，放在螢幕外面或藏起來的視窗會在 DoPreview 失敗（0x80004005）。
        // 載入期間壓在網頁下面（HWND_BOTTOM），看到的還是「讀取中」；載入好才拉到最上面。
        unsafe {
            let hwnd = CreateWindowExW(
                WINDOW_EX_STYLE(0),
                windows::core::w!("STATIC"),
                PCWSTR::null(),
                WS_CHILD | WS_VISIBLE | WS_CLIPCHILDREN | WS_CLIPSIBLINGS,
                area.x,
                area.y,
                area.w.max(1),
                area.h.max(1),
                Some(HWND(parent as *mut _)),
                None,
                None,
                None,
            )
            .map_err(|e| (Step::Window, format!("0x{:08X}", e.code().0 as u32)))?;
            let _ = SetWindowPos(
                hwnd,
                Some(HWND_BOTTOM),
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
            );
            // 依序試不同的載入方式，第一個成功的就用（每一種的結果都記下來，全部失敗時寫進說明）：
            // 1. 和檔案總管一樣，在另一個程序（prevhost.exe）裡執行、給資料流；2. 同上、給路徑；
            // 3、4. 在 oMarker 自己的程序裡執行（Outlook 和一些看圖程式這樣用）。
            let tries = [
                (CLSCTX_LOCAL_SERVER, true, "out/stream"),
                (CLSCTX_LOCAL_SERVER, false, "out/file"),
                (CLSCTX_INPROC_SERVER, true, "in/stream"),
                (CLSCTX_INPROC_SERVER, false, "in/file"),
            ];
            let mut failed: Vec<String> = Vec::new();
            let mut last = None;
            let mut ready = None;
            for (ctx, by_stream, label) in tries {
                match attempt(&clsid, ctx, by_stream, path, hwnd, area) {
                    Ok(handler) => {
                        ready = Some(handler);
                        break;
                    }
                    Err((step, e)) => {
                        failed.push(format!("{label} 0x{:08X}", e.code().0 as u32));
                        last = Some(step);
                    }
                }
            }
            let ready = ready.ok_or_else(|| (last.unwrap_or(Step::Create), failed.join(", ")));
            match ready {
                Ok(handler) => {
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

    /// 給預覽元件的「外框」（檔案總管也會給）：有些預覽元件要問得到外框才肯顯示。沒有快速鍵要交給它，
    /// 按鍵一律回答「沒處理」（S_FALSE），由預覽元件自己處理。
    #[windows::core::implement(IPreviewHandlerFrame)]
    struct Frame;

    impl IPreviewHandlerFrame_Impl for Frame_Impl {
        fn GetWindowContext(&self) -> windows::core::Result<PREVIEWHANDLERFRAMEINFO> {
            Ok(PREVIEWHANDLERFRAMEINFO::default())
        }
        fn TranslateAccelerator(&self, _msg: *const MSG) -> windows::core::Result<()> {
            Err(windows::core::Error::from_hresult(S_FALSE))
        }
    }

    /// 用一種方式建立預覽元件、載入檔案、顯示在 `hwnd`；失敗時把元件收掉。
    unsafe fn attempt(
        clsid: &GUID,
        ctx: CLSCTX,
        by_stream: bool,
        path: &Path,
        hwnd: HWND,
        area: Area,
    ) -> Result<IPreviewHandler, (Step, windows::core::Error)> {
        let handler: IPreviewHandler =
            CoCreateInstance(clsid, None, ctx).map_err(|e| (Step::Create, e))?;
        let run = || -> Result<(), (Step, windows::core::Error)> {
            if let Ok(site) = handler.cast::<IObjectWithSite>() {
                let frame: IPreviewHandlerFrame = Frame.into();
                let _ = site.SetSite(&frame);
            }
            let wide = HSTRING::from(path.as_os_str());
            if by_stream {
                let init = handler
                    .cast::<IInitializeWithStream>()
                    .map_err(|e| (Step::Load, e))?;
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
            } else {
                handler
                    .cast::<IInitializeWithFile>()
                    .and_then(|init| init.Initialize(&wide, STGM_READ.0))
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
            let _ = handler.SetRect(&rect);
            handler.DoPreview().map_err(|e| (Step::Show, e))
        };
        match run() {
            Ok(()) => Ok(handler),
            Err(e) => {
                let _ = handler.Unload();
                if let Ok(site) = handler.cast::<IObjectWithSite>() {
                    let _ = site.SetSite(None);
                }
                Err(e)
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
    use super::{extension, internet_zone, Unblocked};

    #[test]
    fn extension_is_lowercase_with_dot() {
        assert_eq!(extension(r"C:\Users\me\報表.XLSX"), ".xlsx");
        assert_eq!(extension("/tmp/無副檔名"), "");
    }

    #[test]
    fn unblock_results_match_the_front_end() {
        let json = |u: Unblocked| serde_json::to_string(&u).unwrap();
        assert_eq!(json(Unblocked::Cancelled), "\"cancelled\"");
        assert_eq!(json(Unblocked::Once), "\"once\"");
        assert_eq!(json(Unblocked::Always), "\"always\"");
    }

    #[test]
    fn internet_and_restricted_zones_are_blocked() {
        assert!(internet_zone(
            "[ZoneTransfer]\r\nZoneId=3\r\nHostUrl=https://ado.test/a.xlsx\r\n"
        ));
        assert!(internet_zone("[ZoneTransfer]\nZoneId=4\n"));
        assert!(!internet_zone("[ZoneTransfer]\nZoneId=1\n"));
        assert!(!internet_zone(""));
    }
}
