//! 預設用 oMarker 開啟的檔案類型（Windows）。
//!
//! Windows 不讓程式自己改預設程式（`UserChoice` 有雜湊保護），一定要使用者在 Windows 的「開啟方式」
//! 視窗按一次「一律」。這裡做得到的是：
//! 1. 登記 oMarker（`HKEY_CURRENT_USER\Software\Classes`，不用系統管理員權限）：每個副檔名一個
//!    ProgId（`oMarker.md`），並加進副檔名的 `OpenWithProgids`，讓 oMarker 出現在「開啟方式」清單；
//! 2. 打開 Windows 的選擇視窗（`SHOpenWithDialog`）；
//! 3. 查出現在是哪個程式開啟、登記的 oMarker 是不是還在原本的位置。
//!
//! 只接受 [`TYPES`] 裡的副檔名，不會寫其他登錄機碼。

use serde::Serialize;
use tauri::{AppHandle, Window};

/// 設定裡列出的副檔名（不含 `.`）。oMarker 能直接開的文字檔。
pub const TYPES: &[&str] = &["md", "markdown", "txt", "log", "json"];

/// 一個副檔名現在的狀態。
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FileType {
    /// 副檔名，不含 `.`。
    pub ext: String,
    /// oMarker 已經登記開啟這種檔案（出現在「開啟方式」清單）。
    pub registered: bool,
    /// 檔案總管按兩下時用 oMarker 開啟。
    pub is_default: bool,
    /// 現在開啟的程式名稱（不是 oMarker 時）；沒有程式時是 None。
    pub app: Option<String>,
}

/// 設定頁要顯示的全部狀態。
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    /// 這個系統可以設定（Windows）。
    pub supported: bool,
    /// 現在執行的 oMarker 位置。
    pub exe: String,
    /// 登記的 oMarker 在別的位置（exe 搬過）：登記時的位置。
    pub moved_from: Option<String>,
    pub types: Vec<FileType>,
}

/// 這個副檔名可以設定（只接受 [`TYPES`]，大小寫不拘、可以有 `.`）。
pub fn allowed(ext: &str) -> Option<&'static str> {
    let ext = ext.trim().trim_start_matches('.').to_ascii_lowercase();
    TYPES.iter().copied().find(|t| *t == ext)
}

/// 登記用的 ProgId，例如 `oMarker.md`。
#[cfg_attr(not(windows), allow(dead_code))]
pub fn prog_id(ext: &str) -> String {
    format!("oMarker.{ext}")
}

/// 開啟檔案的命令列：`"C:\…\omarker.exe" "%1"`。
#[cfg_attr(not(windows), allow(dead_code))]
pub fn command_line(exe: &str) -> String {
    format!("\"{exe}\" \"%1\"")
}

/// 命令列裡的程式路徑（[`command_line`] 的相反；沒有引號時取第一段）。
#[cfg_attr(not(windows), allow(dead_code))]
pub fn exe_of_command(cmd: &str) -> Option<String> {
    let cmd = cmd.trim();
    let path = if let Some(rest) = cmd.strip_prefix('"') {
        rest.split('"').next()?
    } else {
        cmd.split_whitespace().next()?
    };
    (!path.is_empty()).then(|| path.to_string())
}

/// 兩個 Windows 路徑是不是同一個檔案（不分大小寫、`/` 和 `\` 一樣）。
pub fn same_path(a: &str, b: &str) -> bool {
    let norm = |p: &str| p.trim().replace('/', "\\").to_lowercase();
    norm(a) == norm(b)
}

/// 檔案總管「類型」欄顯示的名稱（oMarker 成為預設程式時）。
fn type_name(ext: &str) -> String {
    match ext {
        "md" | "markdown" => tr!("Markdown 文件"),
        "txt" => tr!("文字文件"),
        "log" => tr!("記錄檔"),
        _ => tr!("JSON 檔案"),
    }
}

fn current_exe() -> String {
    std::env::current_exe()
        .ok()
        .map(|p| dunce::simplified(&p).display().to_string())
        .unwrap_or_default()
}

#[tauri::command]
pub async fn file_types() -> Result<Status, String> {
    crate::io::blocking(|| Ok(status())).await
}

/// 勾選（登記 oMarker）或取消勾選（拿掉登記）。
#[tauri::command]
pub async fn file_types_set(ext: String, on: bool) -> Result<Status, String> {
    let ext = allowed(&ext).ok_or_else(|| tr!("不支援這種檔案類型"))?;
    crate::io::blocking(move || {
        if on {
            imp::register(ext, &current_exe(), &type_name(ext))?;
        } else {
            imp::unregister(ext)?;
        }
        Ok(status())
    })
    .await
}

/// 登記勾選的類型，再一個一個打開 Windows 的選擇視窗（使用者在那裡按「一律」）。
#[tauri::command]
pub async fn file_types_choose(window: Window, exts: Vec<String>) -> Result<Status, String> {
    let exts: Vec<&'static str> = exts.iter().filter_map(|e| allowed(e)).collect();
    #[cfg(windows)]
    let parent = window.hwnd().map(|h| h.0 as isize).unwrap_or(0);
    #[cfg(not(windows))]
    let parent = {
        let _ = &window;
        0isize
    };
    crate::pointer::reveal();
    crate::io::blocking(move || {
        let exe = current_exe();
        for ext in exts {
            imp::register(ext, &exe, &type_name(ext))?;
            imp::choose(parent, ext)?;
        }
        Ok(status())
    })
    .await
}

/// oMarker 換了位置：登記過的類型都改到現在的位置。
#[tauri::command]
pub async fn file_types_fix() -> Result<Status, String> {
    crate::io::blocking(|| {
        let exe = current_exe();
        for ext in TYPES {
            if imp::registered_exe(ext).is_some() {
                imp::register(ext, &exe, &type_name(ext))?;
            }
        }
        Ok(status())
    })
    .await
}

/// 打開 Windows 設定的「預設應用程式」。
#[tauri::command]
pub fn file_types_settings(app: AppHandle) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    app.opener()
        .open_url("ms-settings:defaultapps", None::<&str>)
        .map_err(|e| e.to_string())
}

fn status() -> Status {
    let exe = current_exe();
    let mut moved_from = None;
    let types = TYPES
        .iter()
        .map(|ext| {
            let reg = imp::registered_exe(ext);
            if let Some(r) = &reg {
                if !same_path(r, &exe) && moved_from.is_none() {
                    moved_from = Some(r.clone());
                }
            }
            let opener = imp::default_exe(ext);
            let is_default = opener.as_deref().is_some_and(|o| {
                same_path(o, &exe) || reg.as_deref().is_some_and(|r| same_path(o, r))
            });
            FileType {
                ext: ext.to_string(),
                registered: reg.is_some(),
                is_default,
                app: if is_default {
                    None
                } else {
                    imp::default_app(ext)
                },
            }
        })
        .collect();
    Status {
        supported: cfg!(windows),
        exe,
        moved_from,
        types,
    }
}

#[cfg(not(windows))]
mod imp {
    pub fn register(_: &str, _: &str, _: &str) -> Result<(), String> {
        Err(tr!("只有 Windows 可以設定預設開啟的程式"))
    }
    pub fn unregister(_: &str) -> Result<(), String> {
        Ok(())
    }
    pub fn choose(_: isize, _: &str) -> Result<(), String> {
        Ok(())
    }
    pub fn registered_exe(_: &str) -> Option<String> {
        None
    }
    pub fn default_exe(_: &str) -> Option<String> {
        None
    }
    pub fn default_app(_: &str) -> Option<String> {
        None
    }
}

#[cfg(windows)]
mod imp {
    use std::ptr::{null, null_mut};

    use windows_sys::Win32::Foundation::ERROR_SUCCESS;
    use windows_sys::Win32::System::Com::{
        CoInitializeEx, CoUninitialize, COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE,
    };
    use windows_sys::Win32::System::Registry::{
        RegDeleteKeyValueW, RegDeleteTreeW, RegGetValueW, RegSetKeyValueW, HKEY_CURRENT_USER,
        REG_SZ, RRF_RT_REG_SZ,
    };
    use windows_sys::Win32::UI::Shell::{
        AssocQueryStringW, SHChangeNotify, SHOpenWithDialog, ASSOCF_INIT_IGNOREUNKNOWN,
        ASSOCF_NOTRUNCATE, ASSOCSTR, ASSOCSTR_EXECUTABLE, ASSOCSTR_FRIENDLYAPPNAME,
        OAIF_ALLOW_REGISTRATION, OAIF_FORCE_REGISTRATION, OAIF_REGISTER_EXT, OPENASINFO,
        SHCNE_ASSOCCHANGED, SHCNF_IDLIST,
    };

    use super::{command_line, exe_of_command, prog_id};

    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(Some(0)).collect()
    }

    fn classes(path: &str) -> String {
        format!(r"Software\Classes\{path}")
    }

    fn set(path: &str, name: Option<&str>, value: &str) -> Result<(), String> {
        let path = wide(&classes(path));
        let name = name.map(wide);
        let data = wide(value);
        // SAFETY: 字串都以 0 結尾；資料長度是位元組數（含結尾的 0）。
        let err = unsafe {
            RegSetKeyValueW(
                HKEY_CURRENT_USER,
                path.as_ptr(),
                name.as_ref().map_or(null(), |n| n.as_ptr()),
                REG_SZ,
                data.as_ptr().cast(),
                (data.len() * 2) as u32,
            )
        };
        if err == ERROR_SUCCESS {
            Ok(())
        } else {
            Err(tr!("無法寫入檔案類型的設定（錯誤 {code}）", code = err))
        }
    }

    fn get(path: &str, name: Option<&str>) -> Option<String> {
        let path = wide(&classes(path));
        let name = name.map(wide);
        let mut buf = vec![0u16; 1024];
        let mut len = (buf.len() * 2) as u32;
        // SAFETY: buf 有 len 個位元組；RRF_RT_REG_SZ 只接受字串值。
        let err = unsafe {
            RegGetValueW(
                HKEY_CURRENT_USER,
                path.as_ptr(),
                name.as_ref().map_or(null(), |n| n.as_ptr()),
                RRF_RT_REG_SZ,
                null_mut(),
                buf.as_mut_ptr().cast(),
                &mut len,
            )
        };
        if err != ERROR_SUCCESS {
            return None;
        }
        let end = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
        Some(String::from_utf16_lossy(&buf[..end]))
    }

    fn changed() {
        // SAFETY: 通知檔案總管檔案關聯改了（重新整理圖示與「開啟方式」清單），不帶參數。
        unsafe { SHChangeNotify(SHCNE_ASSOCCHANGED as i32, SHCNF_IDLIST, null(), null()) };
    }

    pub fn register(ext: &str, exe: &str, name: &str) -> Result<(), String> {
        let id = prog_id(ext);
        set(&id, None, name)?;
        set(&format!(r"{id}\DefaultIcon"), None, &format!("\"{exe}\",0"))?;
        set(
            &format!(r"{id}\shell\open\command"),
            None,
            &command_line(exe),
        )?;
        set(&format!(r".{ext}\OpenWithProgids"), Some(&id), "")?;
        changed();
        Ok(())
    }

    pub fn unregister(ext: &str) -> Result<(), String> {
        let id = prog_id(ext);
        let key = wide(&classes(&format!(r".{ext}\OpenWithProgids")));
        let value = wide(&id);
        let tree = wide(&classes(&id));
        // SAFETY: 只刪 oMarker 自己登記的值與 ProgId 機碼；本來就沒有時回傳錯誤，忽略。
        unsafe {
            RegDeleteKeyValueW(HKEY_CURRENT_USER, key.as_ptr(), value.as_ptr());
            RegDeleteTreeW(HKEY_CURRENT_USER, tree.as_ptr());
        }
        changed();
        Ok(())
    }

    /// 登記的 oMarker 位置；沒有登記時是 None。
    pub fn registered_exe(ext: &str) -> Option<String> {
        let id = prog_id(ext);
        get(&format!(r".{ext}\OpenWithProgids"), Some(&id))?;
        exe_of_command(&get(&format!(r"{id}\shell\open\command"), None)?)
    }

    fn assoc(ext: &str, what: ASSOCSTR) -> Option<String> {
        let ext = wide(&format!(".{ext}"));
        let verb = wide("open");
        let mut buf = vec![0u16; 1024];
        let mut len = buf.len() as u32;
        // SAFETY: ext、verb 以 0 結尾，buf 有 len 個字元；ASSOCF_NOTRUNCATE 讓太長時回傳錯誤而不截斷。
        let hr = unsafe {
            AssocQueryStringW(
                ASSOCF_INIT_IGNOREUNKNOWN | ASSOCF_NOTRUNCATE,
                what,
                ext.as_ptr(),
                verb.as_ptr(),
                buf.as_mut_ptr(),
                &mut len,
            )
        };
        if hr < 0 {
            return None;
        }
        let end = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
        let text = String::from_utf16_lossy(&buf[..end]);
        // 沒有程式時會回傳「開啟方式」對話框（OpenWith.exe），不算有程式。
        (!text.trim().is_empty() && !text.to_ascii_lowercase().contains("openwith")).then_some(text)
    }

    pub fn default_exe(ext: &str) -> Option<String> {
        assoc(ext, ASSOCSTR_EXECUTABLE)
    }

    pub fn default_app(ext: &str) -> Option<String> {
        assoc(ext, ASSOCSTR_FRIENDLYAPPNAME).or_else(|| default_exe(ext))
    }

    /// Windows 的「你要如何開啟 .md 檔案？」視窗；等使用者選完才回來。
    pub fn choose(parent: isize, ext: &str) -> Result<(), String> {
        let file = wide(&format!(".{ext}"));
        let info = OPENASINFO {
            pcszFile: file.as_ptr(),
            pcszClass: null(),
            oaifInFlags: OAIF_ALLOW_REGISTRATION | OAIF_REGISTER_EXT | OAIF_FORCE_REGISTRATION,
        };
        // SAFETY: 這個執行緒自己初始化 COM（對話框要 STA），用完釋放；info 的字串在呼叫期間都有效。
        let hr = unsafe {
            let init = CoInitializeEx(
                null(),
                (COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE) as u32,
            );
            let hr = SHOpenWithDialog(parent as _, &info);
            if init >= 0 {
                CoUninitialize();
            }
            hr
        };
        // 使用者按「取消」也會回傳錯誤（ERROR_CANCELLED）：不當成失敗，狀態照實顯示。
        let cancelled = hr == 0x800704C7_u32 as i32;
        if hr < 0 && !cancelled {
            return Err(tr!(
                "無法打開 Windows 的「開啟方式」視窗（錯誤 {code}）",
                code = format!("{hr:#x}")
            ));
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_listed_types() {
        assert_eq!(allowed(".MD"), Some("md"));
        assert_eq!(allowed("json"), Some("json"));
        assert_eq!(allowed("exe"), None);
        assert_eq!(allowed(r"md\..\x"), None);
    }

    #[test]
    fn command_round_trip() {
        let exe = r"C:\Users\me\Tools\omarker.exe";
        assert_eq!(command_line(exe), r#""C:\Users\me\Tools\omarker.exe" "%1""#);
        assert_eq!(exe_of_command(&command_line(exe)).as_deref(), Some(exe));
        assert_eq!(
            exe_of_command(r"C:\Tools\omarker.exe %1").as_deref(),
            Some(r"C:\Tools\omarker.exe")
        );
        assert_eq!(exe_of_command("  "), None);
        assert_eq!(prog_id("md"), "oMarker.md");
    }

    #[test]
    fn compares_paths_like_windows() {
        assert!(same_path(
            r"C:\Users\Me\omarker.exe",
            "c:/users/me/OMARKER.EXE"
        ));
        assert!(!same_path(
            r"C:\Users\me\Downloads\omarker.exe",
            r"C:\Users\me\Tools\omarker.exe"
        ));
    }
}
