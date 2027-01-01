//! oMarker（Markdown 編輯器）桌面版。
//!
//! 介面直接沿用 `web/` 的網頁版（編譯時打包進執行檔），這裡只補上網頁做不到的事：
//! 原生的開檔／存檔對話框、資料夾工作區、檔案監看、全文搜尋、圖片存檔、設定檔讀寫，
//! 以及（預設關閉的）AI 協作：內嵌終端機、編輯器 MCP 伺服器、選取段落快捷動作。
//!
//! 安全考量：前端只能讀寫「使用者在對話框選過」「從命令列帶入」或
//! 「位於使用者開啟的資料夾內」的檔案，不提供任意路徑的檔案存取。

// 正式版不要跳出命令提示字元視窗。
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

#[macro_use]
mod i18n;
mod ado;
mod ai;
mod ai_apps;
mod assistant;
mod badge;
mod chatgpt;
mod comet;
mod confirm;
mod dav;
// SSH 遠端資料夾放在 dav/ 底下（和 WebDAV 共用連線、輪詢與指令），保留 crate::ssh 的路徑。
use dav::ssh;
mod doc_index;
mod dropped;
mod features;
mod file_types;
mod files;
mod fonts;
mod git;
mod git_clone;
mod git_files;
mod git_flow;
mod git_ignore;
mod git_log;
mod git_paths;
mod github;
mod history;
mod image_protocol;
mod images;
mod io;
mod jump_list;
mod lexical;
mod local_data;
mod local_model;
mod locales;
mod login;
mod navigation;
mod new_project;
mod notify;
mod office_preview;
mod office_text;
mod offline;
mod pdf;
mod pointer;
mod projects;
mod quit_guard;
mod secrets;
mod settings;
mod teams_chat;
mod text_encoding;
mod tray;
mod trust;
mod update;
mod view_copy;
mod watch;
mod webview_settings;
mod window_state;
mod winhttp;
mod workspace;
mod zip_read;
mod zip_view;

use std::ffi::OsString;
use std::path::{Path, PathBuf};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, RunEvent, State, Webview, Window};

use files::{KnownFiles, OpenedFile};
use trust::Trust;
use watch::Watcher;
use workspace::{FolderInfo, Workspace};

/// 檔案被開啟或存檔後：允許預覽顯示同資料夾（含子資料夾）的圖片（`mdimg:` 協定），並監看外部修改。
pub fn track_file(app: &AppHandle, path: &Path) {
    if let Some(dir) = path.parent() {
        app.state::<image_protocol::ImageRoots>().allow(dir);
    }
    app.state::<Watcher>().watch_file(app, path);
}

/// 建立主視窗。視窗的設定寫在 tauri.conf.json（`create: false`，不自動建立），
/// 在這裡建立是為了加上導覽限制：只能停留在 app 自己的頁面，也不能開新視窗（見 `navigation`）。
///
/// 主畫面用子 webview 的方式放進視窗（隨視窗調整大小），終端機的 webview 之後才能疊在上面
/// （見 `ai::view`）；Linux 上用一般的 webview 視窗時，加入第二個 webview 會被上下平分。
///
/// 有上次關閉時的大小與位置（見 `window_state`）就照樣還原：先不顯示、不最大化地建立，套用大小與位置，
/// 要最大化的話在顯示之前最大化，才不會先閃一下一般大小。沒有紀錄時照設定檔（最大化）。
fn create_main_window(app: &tauri::App) -> tauri::Result<Window> {
    let mut config = app
        .config()
        .app
        .windows
        .iter()
        .find(|w| w.label == "main")
        .cloned()
        .unwrap_or_default();
    let saved = window_state::load(app.handle());
    if saved.is_some() {
        config.maximized = false;
        config.visible = false;
    }
    let window = tauri::window::WindowBuilder::from_config(app.handle(), &config)?.build()?;
    if let Some(state) = saved {
        if window_state::restore(&window, state) {
            window.maximize()?;
        }
    }
    let tracked = window.clone();
    window.on_window_event(move |event| {
        let was_maximized = MAXIMIZED_BEFORE_FULLSCREEN.load(std::sync::atomic::Ordering::Relaxed);
        window_state::track(&tracked, event, was_maximized);
        tray::on_window_event(&tracked, event);
        badge::on_window_event(&tracked, event);
        webview_settings::on_window_event(&tracked, event);
    });
    let webview = tauri::webview::WebviewBuilder::from_config(&config)
        .auto_resize()
        .on_navigation(navigation::is_app_url)
        .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny);
    // 只有 CI 的啟動檢查用的那一份（`--features smoke-test`）才打開 WebView2 的遠端偵錯連接埠；
    // 發佈的執行檔沒有這段程式。Tauri 自己設定了瀏覽器的參數，所以 WebView2 的環境變數
    // （WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS）不會生效，只能從這裡加。前面那一段是 Tauri 預設的參數。
    #[cfg(feature = "smoke-test")]
    let webview = match std::env::var("OMARKER_SMOKE_PORT").ok().and_then(|p| p.parse::<u16>().ok()) {
        Some(port) => webview.additional_browser_args(&format!(
            "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --remote-debugging-port={port}"
        )),
        None => webview,
    };
    let size = window
        .inner_size()?
        .to_logical::<f64>(window.scale_factor()?);
    let main = window.add_child(webview, tauri::LogicalPosition::new(0.0, 0.0), size)?;
    webview_settings::harden(&main);
    dropped::listen(&main);
    Ok(window)
}

/// 啟動時從命令列帶入的檔案或資料夾。
#[derive(Serialize, Clone)]
#[serde(tag = "kind", rename_all = "camelCase")]
enum StartupTarget {
    File(OpenedFile),
    Folder(FolderInfo),
}

/// 例如把 .md 檔或資料夾拖到 exe 上、或設定成預設開啟程式時，命令列會帶入路徑。
#[tauri::command]
async fn startup_target(app: AppHandle) -> Result<Option<StartupTarget>, String> {
    let cwd = std::env::current_dir().unwrap_or_default();
    let args = jump_list::without_task(std::env::args_os().skip(1));
    let Some(path) = path_arg(args, &cwd) else {
        return Ok(None);
    };
    resolve_target(&app, path).await.map(Some)
}

/// 命令列參數中的第一個路徑（略過 `-` 開頭的選項）。相對路徑以 `cwd` 為準。
fn path_arg(args: impl IntoIterator<Item = OsString>, cwd: &Path) -> Option<PathBuf> {
    let arg = args
        .into_iter()
        .find(|a| !a.is_empty() && !a.to_string_lossy().starts_with('-'))?;
    Some(cwd.join(arg))
}

/// 開啟命令列帶入的路徑：資料夾成為工作區，檔案則讀進來並加入允許清單。
async fn resolve_target(app: &AppHandle, path: PathBuf) -> Result<StartupTarget, String> {
    let p = path.clone();
    let (path, is_dir) = io::blocking(move || {
        let p = dunce::canonicalize(&p).unwrap_or(p);
        let is_dir = p.is_dir();
        Ok((p, is_dir))
    })
    .await?;
    if is_dir {
        return Ok(StartupTarget::Folder(workspace::open_folder_from_cli(
            app, path,
        )));
    }
    let opened = files::read_in_background(app, path.clone()).await?;
    app.state::<Trust>().add_file(app, &path);
    Ok(StartupTarget::File(opened))
}

/// 已經開著編輯器時再開一次 exe（例如在檔案總管雙擊另一個 .md）：
/// 不開新視窗，把路徑交給原本的視窗開成新分頁。
fn on_second_instance(app: &AppHandle, args: Vec<String>, cwd: String) {
    tray::show_main(app);
    let args: Vec<OsString> = args.into_iter().skip(1).map(OsString::from).collect();
    // 從工作列的跳躍清單點的動作（新增文件、開啟資料夾…）：交給前端執行對應的指令。
    if let Some(task) = jump_list::task_arg(&args) {
        let _ = app.emit("jump-task", task);
        return;
    }
    let Some(path) = path_arg(jump_list::without_task(args), Path::new(&cwd)) else {
        return;
    };
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let _ = match resolve_target(&app, path).await {
            Ok(target) => app.emit("open-target", target),
            Err(message) => app.emit("open-target-failed", message),
        };
    });
}

/// 檢查檔案所在的資料夾現在連得到嗎（網路磁碟斷線後，前端定時呼叫來偵測恢復）。
#[tauri::command]
async fn probe_path(path: String, known: State<'_, KnownFiles>) -> Result<bool, String> {
    let path = PathBuf::from(path);
    // 只回答已開啟過的檔案，避免變成任意路徑的探測工具。
    if !known.contains(&path) {
        return Ok(false);
    }
    let dir = path.parent().map(Path::to_path_buf).unwrap_or(path);
    Ok(
        io::blocking_for(std::time::Duration::from_secs(5), move || Ok(dir.is_dir()))
            .await
            .unwrap_or(false),
    )
}

/// 在預設瀏覽器（或郵件程式）開啟預覽中的外部連結。只接受 http、https、mailto。
#[tauri::command]
fn open_external(app: AppHandle, url: String) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    let lower = url.trim().to_ascii_lowercase();
    if !["http://", "https://", "mailto:"]
        .iter()
        .any(|p| lower.starts_with(p))
    {
        return Err(tr!("只能開啟網頁或電子郵件連結"));
    }
    app.opener()
        .open_url(url.trim(), None::<&str>)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn set_title(window: Window, title: String) -> Result<(), String> {
    window.set_title(&title).map_err(|e| e.to_string())
}

/// 介面大小：整個視窗一起縮放（和瀏覽器的縮放一樣，版面會依縮放後的寬度重新排）。
#[tauri::command]
fn set_ui_zoom(app: AppHandle, webview: Webview, scale: f64) -> Result<(), String> {
    if !scale.is_finite() {
        return Err("invalid scale".into());
    }
    let scale = scale.clamp(0.5, 3.0);
    // 終端機的 webview 一起縮放，字才會一樣大。
    ai::view::set_zoom(&app, scale);
    webview.set_zoom(scale).map_err(|e| e.to_string())
}

/// 接著的螢幕裡最高的縮放比例（1.75 是 175%）：截圖照它換算大小（見網頁的 `ui/capture-size.ts`）。
#[tauri::command]
fn max_screen_scale(window: Window) -> Result<f64, String> {
    let monitors = window.available_monitors().map_err(|e| e.to_string())?;
    Ok(monitors
        .iter()
        .map(|m| m.scale_factor())
        .filter(|s| s.is_finite())
        .fold(1.0, f64::max))
}

/// Windows 不用系統的標題列，改由網頁的頂端列兼當標題列（拖曳、最小化、最大化、關閉）。
const CUSTOM_TITLE_BAR: bool = cfg!(windows);

#[tauri::command]
fn custom_title_bar() -> bool {
    CUSTOM_TITLE_BAR
}

#[tauri::command]
fn window_control(window: Window, action: String) -> Result<bool, String> {
    let r = match action.as_str() {
        "minimize" => window.minimize(),
        "toggle-maximize" => {
            if window.is_maximized().map_err(|e| e.to_string())? {
                window.unmaximize()
            } else {
                window.maximize()
            }
        }
        "close" => window.close(),
        // 在頂端列按住滑鼠拖曳視窗（和拖曳系統標題列一樣，可以拖到螢幕邊緣貼齊）。
        "drag" => window.start_dragging(),
        "state" => Ok(()),
        _ => return Err(tr!("未知的視窗動作：{action}", action = action)),
    };
    r.map_err(|e| e.to_string())?;
    // 回傳是否最大化，按鈕圖示跟著切換。
    window.is_maximized().map_err(|e| e.to_string())
}

/// 進入全螢幕前視窗是不是最大化（離開全螢幕時恢復）。
static MAXIMIZED_BEFORE_FULLSCREEN: std::sync::atomic::AtomicBool =
    std::sync::atomic::AtomicBool::new(false);

/// 簡報的全螢幕（網頁的 `requestFullscreen` 在 Windows 上不可靠，改由這裡切換）。
/// 最大化的無邊框視窗直接全螢幕時，視窗層（tao）仍把內容區算成「螢幕扣掉工作列」，下面會留一條工作列高的黑邊，
/// 所以先還原成一般大小再全螢幕；陰影也先關掉，不然四周還有一圈邊框。離開時恢復原本的最大化與陰影。
#[tauri::command]
fn window_fullscreen(window: Window, on: bool) -> Result<(), String> {
    use std::sync::atomic::Ordering;
    let run = || -> tauri::Result<()> {
        if on == window.is_fullscreen()? {
            return Ok(());
        }
        if on {
            let maximized = window.is_maximized()?;
            MAXIMIZED_BEFORE_FULLSCREEN.store(maximized, Ordering::Relaxed);
            if maximized {
                window.unmaximize()?;
            }
            if CUSTOM_TITLE_BAR {
                let _ = window.set_shadow(false);
            }
            window.set_fullscreen(true)
        } else {
            window.set_fullscreen(false)?;
            if CUSTOM_TITLE_BAR {
                let _ = window.set_shadow(true);
            }
            if MAXIMIZED_BEFORE_FULLSCREEN.swap(false, Ordering::Relaxed) {
                window.maximize()?;
            }
            Ok(())
        }
    };
    run().map_err(|e| e.to_string())
}

/// 原生指令先經過整合功能的開關（見 `features`）：在設定關掉的功能，它的指令一律拒絕。
fn with_features<R: tauri::Runtime>(
    handler: impl Fn(tauri::ipc::Invoke<R>) -> bool + Send + Sync + 'static,
) -> impl Fn(tauri::ipc::Invoke<R>) -> bool + Send + Sync + 'static {
    move |invoke| {
        let app = invoke.message.webview_ref().app_handle().clone();
        if let Err(e) = features::check(&app, invoke.message.command()) {
            invoke.resolver.reject(e);
            return true;
        }
        handler(invoke)
    }
}

fn main() {
    tauri::Builder::default()
        // 必須最先註冊，第二個執行個體才會在建立視窗前就結束。
        .plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
            on_second_instance(app, args, cwd)
        }))
        // 只給 open_external 使用；沒有在 capabilities 開放給網頁直接呼叫。
        .plugin(tauri_plugin_opener::init())
        .manage(KnownFiles::default())
        .manage(ado::Browsed::default())
        .manage(Workspace::default())
        .manage(quit_guard::Unsaved::default())
        .manage(new_project::ProjectParents::default())
        .manage(comet::CometRun::default())
        .manage(Watcher::default())
        .manage(ai::term::Terminals::default())
        .manage(ai::view::TermView::default())
        .manage(ai::mcp::Mcp::default())
        .manage(ai::run::Runs::default())
        .manage(assistant::AssistantRuns::default())
        .manage(dav::Dav::default())
        .manage(pdf::PdfTarget::default())
        .manage(image_protocol::ImageRoots::default())
        .manage(view_copy::ViewCopies::default())
        .manage(zip_view::ZipViews::default())
        .manage(window_state::Remembered::default())
        .manage(dropped::Dropped::default())
        .register_asynchronous_uri_scheme_protocol(
            image_protocol::SCHEME,
            |ctx, request, responder| {
                image_protocol::handle(ctx.app_handle().clone(), request, responder)
            },
        )
        .setup(|app| {
            // 工作列跳躍清單的文字跟著介面語言（前端設定語言時重建）。
            i18n::on_change(jump_list::refresh);
            app.manage(Trust::load(app.handle()));
            app.manage(features::Features::load(
                settings::read_value(app.handle()).as_ref(),
            ));
            history::maintain(app.handle());
            offline::maintain(app.handle());
            std::thread::spawn(update::remove_leftovers);
            std::thread::spawn(view_copy::remove_leftovers);
            std::thread::spawn(zip_view::remove_leftovers);
            std::thread::spawn(ado::remove_attachment_leftovers);
            create_main_window(app)?;
            tray::create(app.handle())?;
            if CUSTOM_TITLE_BAR {
                if let Some(window) = app.get_window("main") {
                    // 拿掉標題列後仍保留視窗陰影與可拖曳調整大小的邊框。
                    window.set_decorations(false)?;
                    let _ = window.set_shadow(true);
                }
            }
            let settings = settings::read_value(app.handle());
            login::refresh(settings.as_ref());
            // 開機自動啟動（`--tray`）而且設定要常駐：直接縮在系統匣，不跳出視窗。
            let quiet = login::started_in_tray(std::env::args_os())
                && tray::close_to_tray(settings.as_ref());
            // 還原上次的大小時視窗是先藏著建立的（見 `create_main_window`），都設定好了才顯示。
            if let Some(window) = app.get_window("main") {
                if quiet {
                    window.hide()?;
                    webview_settings::set_background(&window, true);
                } else {
                    window.show()?;
                }
            }
            Ok(())
        })
        .invoke_handler(with_features(tauri::generate_handler![
            startup_target,
            probe_path,
            open_external,
            set_title,
            set_ui_zoom,
            max_screen_scale,
            custom_title_bar,
            window_control,
            window_fullscreen,
            files::open_file,
            files::reopen_file,
            dropped::dropped_file,
            dropped::dropped_view_path,
            dropped::dropped_copy,
            new_project::project_default_parent,
            new_project::pick_project_parent,
            new_project::create_project,
            new_project::comet_installed,
            new_project::comet_path_ready,
            new_project::comet_setup_line,
            comet::comet_setup_run,
            files::reopen_with_encoding,
            files::file_format,
            files::set_file_format,
            files::set_file_shortcuts,
            files::save_file,
            files::export_binary,
            files::import_docx,
            files::import_docx_data,
            files::export_docx,
            fonts::list_fonts,
            git_files::git_file_history,
            git_files::git_file_at,
            git_files::git_web_url,
            git_flow::git_branches,
            git_flow::git_checkout,
            git_flow::git_create_branch,
            git_flow::git_merge_start,
            git_flow::git_merge_conflicts,
            git_flow::git_merge_finish,
            git_flow::git_merge_abort,
            git_flow::git_create_pr,
            git_log::git_log,
            git_log::git_commit_detail,
            git_log::git_compare,
            git_log::git_worktree_changes,
            git_log::git_file_pair,
            git_log::git_abs_path,
            git_log::git_stats,
            git_log::git_branch_at,
            git_log::git_delete_branch,
            git_log::git_tag,
            git_log::git_delete_tag,
            git_log::git_merge_branch,
            git_log::git_revert,
            git_log::git_cherry_pick,
            git_log::git_reset,
            git_log::git_amend_message,
            git_log::git_undo,
            ado::ado_account,
            ado::ado_connect,
            ado::ado_disconnect,
            ado::ado_repos,
            ado::ado_clone,
            ado::ado_publish,
            ado::ado_work_items,
            ado::ado_work_item,
            ado::ado_work_item_rev,
            ado::ado_image,
            ado::ado_work_item_filters,
            ado::ado_work_item_scope,
            ado::ado_wikis,
            ado::ado_wiki_pages,
            ado::ado_attachment_folder,
            ado::ado_browse_folder,
            ado::ado_browse_opened,
            ado::ado_browse_reveal,
            ado::ado_wiki_page,
            ado::ado_wiki_page_path,
            offline::offline_put,
            offline::offline_get,
            offline::offline_release,
            local_data::local_data_sizes,
            local_data::local_data_clear,
            ado::ado_wiki_search,
            ado::ado_work_items_by_ids,
            ado::ado_work_item_parents,
            ado::ado_sprint_items,
            file_types::file_types,
            file_types::file_types_set,
            file_types::file_types_choose,
            file_types::file_types_fix,
            file_types::file_types_settings,
            ado::ado_work_item_children,
            ado::ado_attachment_upload,
            ado::ado_work_item_history,
            ado::ado_ping,
            ado::ado_check,
            ado::ado_project_members,
            ado::ado_search_people,
            ado::ado_person_mail,
            teams_chat::ado_open_teams_chat,
            ado::ado_diagnostics_save,
            ado::ado_repo_text,
            ado::ado_attachment_text,
            ado::ado_attachment_open,
            ado::ado_attachment_view,
            ado::ado_repo_file_view,
            ado::view_temp_file,
            ado::ado_zip_attachment,
            ado::ado_zip_repo_file,
            zip_view::zip_open_file,
            zip_view::zip_open_data,
            zip_view::zip_open_nested,
            zip_view::zip_list,
            zip_view::zip_text,
            zip_view::zip_image,
            zip_view::zip_view_file,
            zip_view::zip_save_entry,
            zip_view::zip_extract_all,
            workspace::read_office,
            office_preview::office_preview_available,
            office_preview::office_preview_open,
            office_preview::office_preview_place,
            office_preview::office_preview_close,
            office_preview::office_preview_blocked,
            office_preview::office_preview_unblock,
            workspace::save_sheet,
            quit_guard::set_unsaved_edits,
            quit_guard::quit_app,
            view_copy::view_prepare,
            view_copy::view_copy,
            view_copy::view_cancel,
            ado::ado_attachment_save,
            ado::ado_work_item_states,
            ado::ado_work_item_type_dates,
            ado::ado_work_item_type_fields,
            ado::ado_project_tags,
            ado::ado_work_item_update,
            ado::ado_comment_update,
            ado::ado_comment_delete,
            ado::ado_teams,
            ado::ado_team_iterations,
            ado::ado_iterations,
            notify::notify_work_items,
            notify::notify_due_items,
            notify::notify_pat_expiry,
            badge::set_notice_badge,
            ado::ado_work_items_due,
            ado::ado_work_items_mentioned,
            ado::ado_work_item_create,
            ado::ado_work_item_delete,
            ado::ado_work_item_restore,
            ado::ado_reorder,
            ado::ado_reorder_undo,
            ado::ado_wiki_save,
            ado::ado_wiki_page_info,
            ado::ado_wiki_page_etag,
            ado::ado_wiki_history,
            ado::ado_wiki_recent,
            ado::ado_wiki_sources,
            ado::ado_wiki_download,
            ado::ado_wiki_download_cancel,
            ado::ado_wiki_download_reveal,
            ado::ado_wiki_create,
            ado::ado_wiki_delete,
            ado::ado_wiki_move,
            ado::ado_wiki_attach,
            ado::ado_wiki_image,
            pdf::pick_pdf_path,
            pdf::print_to_pdf,
            settings::load_settings,
            settings::save_settings,
            workspace::open_folder,
            workspace::reopen_folder,
            workspace::close_folder,
            workspace::current_folder,
            workspace::recent,
            i18n::set_language,
            jump_list::startup_task,
            jump_list::set_jump_notices,
            projects::projects_list,
            projects::project_update,
            projects::project_forget,
            projects::project_delete,
            projects::project_open_codex,
            projects::project_open_claude,
            chatgpt::chatgpt_send,
            ai_apps::ai_apps_installed,
            projects::project_relocate,
            projects::project_rename_folder,
            projects::project_reveal,
            workspace::list_dir,
            workspace::list_files,
            workspace::paths_exist,
            workspace::create_entry,
            workspace::create_workflow,
            workspace::rename_entry,
            workspace::move_entry,
            workspace::trash_entry,
            workspace::reveal_entry,
            workspace::open_with_default,
            workspace::search,
            workspace::replace_in_folder,
            doc_index::scan_docs,
            doc_index::read_docs,
            doc_index::link_updates,
            doc_index::update_doc,
            workspace::peek_text,
            images::save_image,
            history::history_list,
            dav::dav_connections,
            dav::dav_connect,
            dav::dav_reconnect,
            dav::dav_disconnect,
            dav::dav_forget,
            dav::dav_list,
            dav::dav_list_files,
            dav::dav_read,
            dav::dav_write,
            dav::dav_create,
            dav::dav_upload,
            dav::dav_download,
            dav::dav_rename,
            dav::dav_delete,
            dav::dav_save_image,
            dav::dav_image,
            dav::dav_view_file,
            dav::dav_close,
            dav::dav_peek,
            dav::dav_probe,
            ssh::ssh_connect,
            git::git_status,
            git::git_status_file,
            git::git_unpushed,
            git::git_restore,
            git_ignore::git_exclude,
            git_ignore::git_excluded,
            git_ignore::git_exclude_remove,
            git::git_commit,
            git::git_has_identity,
            git::git_set_identity,
            git::git_pull,
            git::git_fetch,
            git::git_push,
            github::github_account,
            github::github_login_start,
            github::github_login_wait,
            github::github_login_cancel,
            github::github_logout,
            github::github_repos,
            github::github_clone,
            github::github_publish,
            history::history_read,
            ai::tools::ai_tools,
            ai::term::term_open,
            ai::view::term_layout,
            ai::view::term_forward,
            ai::view::term_ready,
            ai::view::term_notify,
            ai::term::term_write,
            ai::term::term_resize,
            ai::term::term_close,
            ai::mcp::mcp_start,
            ai::mcp::mcp_copy_registration,
            ai::mcp::mcp_stop,
            ai::mcp::mcp_sync,
            ai::mcp::mcp_respond,
            ai::run::ai_run,
            ai::run::ai_cancel,
            assistant::assistant_key_status,
            assistant::assistant_key_set,
            assistant::assistant_key_forget,
            assistant::assistant_usage,
            assistant::assistant_usage_history,
            assistant::assistant_send,
            assistant::assistant_count,
            assistant::assistant_ado_files,
            assistant::assistant_cancel,
            local_model::local_model_send,
            local_model::local_model_test,
            local_model::local_model_key_status,
            local_model::local_model_key_set,
            local_model::local_model_key_forget,
            assistant::batch::assistant_batch_create,
            assistant::batch::assistant_batch_list,
            assistant::batch::assistant_batch_check,
            assistant::batch::assistant_batch_cancel,
            assistant::batch::assistant_batch_remove,
            notify::notify_app_update,
            login::set_launch_at_login,
            update::app_version,
            update::update_check,
            update::update_install,
            update::update_restart,
        ]))
        .build(tauri::generate_context!())
        .expect("無法啟動應用程式") // i18n-ignore：程式錯誤，不是介面文字
        .run(|app, event| {
            if let RunEvent::Exit = event {
                before_exit(app);
            }
        });
}

/// 程式結束前：終端機裡的程式（含 Claude Code、Codex）一併結束，存下視窗的大小與位置。
/// 更新後重新啟動不經過一般的結束流程，也會呼叫這裡（見 `update::update_restart`）。
pub fn before_exit(app: &AppHandle) {
    app.state::<ai::term::Terminals>().kill_all();
    ai::mcp::mcp_stop(app.state());
    window_state::save(app);
    remove_temp_copies();
}

/// 暫存資料夾裡下載的附件、從壓縮檔解出來的檔案、複製出來檢視的檔案：結束時就刪掉，不留到下次啟動
/// （之後不再開 oMarker 的話，公司的檔案會一直留在暫存資料夾裡）。還被別的程式開著的刪不掉，下次啟動時再刪。
fn remove_temp_copies() {
    ado::remove_attachment_leftovers();
    view_copy::remove_leftovers();
    zip_view::remove_leftovers();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_the_path_argument() {
        let cwd = Path::new("/home/me");
        let args = |a: &[&str]| a.iter().map(OsString::from).collect::<Vec<_>>();
        assert_eq!(path_arg(args(&[]), cwd), None);
        assert_eq!(path_arg(args(&["--flag", ""]), cwd), None);
        assert_eq!(
            path_arg(args(&["-x", "筆記.md"]), cwd),
            Some(PathBuf::from("/home/me/筆記.md"))
        );
        assert_eq!(
            path_arg(args(&["/abs/a.md"]), cwd),
            Some(PathBuf::from("/abs/a.md"))
        );
    }
}
