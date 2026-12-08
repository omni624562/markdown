//! 其他：圖片、PDF、版本記錄、設定等。

pub static EN: &[(&str, &str)] = &[
    ("oMarker {version} 可以更新了", "oMarker {version} is available"),
    ("點一下看這一版改了什麼", "Click to see what's new"),
    ("Azure DevOps 的權杖已過期 {n} 天", "Your Azure DevOps token expired {n} day(s) ago"),
    ("Azure DevOps 的權杖今天到期", "Your Azure DevOps token expires today"),
    ("Azure DevOps 的權杖明天到期", "Your Azure DevOps token expires tomorrow"),
    ("Azure DevOps 的權杖 {n} 天後到期", "Your Azure DevOps token expires in {n} days"),
    (
        "已經連不上工作項目與 Wiki，點一下更新權杖",
        "Work items and wikis can't be reached. Click to renew the token"
    ),
    ("到期後就連不上，點一下更新權杖", "It stops working after that. Click to renew it"),
    ("oMarker 還在背景執行", "oMarker is still running"),
    (
        "會照設定的間隔檢查工作項目與新版本。要結束請在右下角的 oMarker 圖示按右鍵，選「結束」。",
        "It checks work items and new versions at the interval you set. To quit, right-click the oMarker icon in the notification area and choose Quit.",
    ),
    ("開啟 oMarker", "Open oMarker"),
    (
        "無法設定開機時自動啟動",
        "Couldn't set oMarker to start when you sign in.",
    ),
    ("立即檢查", "Check now"),
    // 跳躍清單（jump_list.rs）
    ("新增文件", "New document"),
    ("開啟檔案…", "Open file…"),
    ("開啟資料夾…", "Open folder…"),
    ("看全部通知（{n}）…", "All notifications ({n})…"),
    ("最近開啟", "Recent"),
    ("通知", "Notifications"),
    ("通知（{n}）", "Notifications ({n})"),
    ("oMarker — {n} 個通知", "oMarker — {n} notifications"),
    ("oMarker — {n} 個通知：{summary}", "oMarker — {n} notifications: {summary}"),
    ("結束", "Quit"),
    ("找不到這個版本", "Couldn't find this version."),
    (
        "無法查看這個檔案的版本紀錄",
        "Can't view the version history of this file.",
    ),
    (
        "找不到版本紀錄資料夾",
        "Couldn't find the version history folder.",
    ),
    ("無法讀取版本：{e}", "Couldn't read the version: {e}"),
    ("不支援的圖片格式：{ext}", "Unsupported image format: {ext}"),
    ("圖片資料無效", "Invalid image data."),
    ("圖片超過 30 MB", "The image is larger than 30 MB."),
    (
        "請先存檔，圖片會存在文件旁的 assets 資料夾",
        "Save the document first. Images are stored in the assets folder next to it.",
    ),
    (
        "assets 資料夾指向文件資料夾以外的位置，無法存放圖片",
        "The assets folder points outside the document's folder, so images can't be stored there.",
    ),
    (
        "只能開啟 Teams 的對話連結",
        "Only Teams chat links can be opened.",
    ),
    (
        "只能開啟網頁或電子郵件連結",
        "Only web or email links can be opened.",
    ),
    (
        "未知的視窗動作：{action}",
        "Unknown window action: {action}",
    ),
    (
        "無法寫入 PDF（檔案可能正被其他程式開著）",
        "Couldn't write the PDF (the file may be open in another program).",
    ),
    (
        "這個平台不支援直接匯出 PDF",
        "Exporting directly to PDF isn't supported on this platform.",
    ),
    ("匯出 PDF", "Export PDF"),
    ("PDF 文件", "PDF Documents"),
    (
        "請重新選擇 PDF 的存檔位置",
        "Choose where to save the PDF again.",
    ),
    ("匯出 PDF 逾時", "PDF export timed out."),
    ("無法讀取設定：{e}", "Couldn't read the settings: {e}"),
    ("無法儲存設定：{e}", "Couldn't save the settings: {e}"),
    // 1.17.2 安全修正
    ("這個資料夾的 Git 設定會把檔案寫到資料夾以外的地方（core.worktree 或 gitdir），為了安全不使用。", "This folder's Git settings would write files outside the folder (core.worktree or gitdir), so it isn't used, for safety."),
    ("遠端網址用的是沒有加密的 HTTP，密碼和內容可能被看到，只能用在區域網路。請改用 HTTPS 的網址：{url}", "The remote uses unencrypted HTTP, so passwords and content could be seen. HTTP is only allowed on a local network. Use an HTTPS URL instead: {url}"),
    ("帳號不正確", "Invalid user name."),
    ("HTTP 不會加密，個人存取權杖可能被看到，只能用在公司內部網路的伺服器。請改用 https:// 開頭的網址", "HTTP isn't encrypted, so your personal access token could be seen. It's only allowed for servers on your company network. Use a URL starting with https:// instead."),
    ("請先在設定開啟「啟用 AI 協作」", "Turn on \"Enable AI Collaboration\" in Settings first."),
    ("Git 與 GitHub", "Git and GitHub"),
    ("遠端資料夾（WebDAV、SSH）", "Remote folders (WebDAV, SSH)"),
    ("「{name}」已在設定關閉，要使用請先到設定開啟。", "\"{name}\" is turned off in Settings. Turn it on there to use it."),
    ("啟用 AI 協作", "Enable AI Collaboration"),
    ("啟用後，oMarker 可以執行 Claude Code、Codex 等 AI 工具，並讓它們讀取目前的文件。要啟用嗎？", "Once enabled, oMarker can run AI tools such as Claude Code and Codex and let them read the current document. Enable it?"),
    ("保留離線的副本已經達到 {mb} MB 的上限，請先取消保留一些頁面", "Pages kept offline have reached the {mb} MB limit. Stop keeping some pages offline first."),
    ("開啟整合功能", "Turn On Integrations"),
    ("要開啟下面這些在設定裡關掉的功能嗎？\n\n{names}\n\n只有在你自己剛剛打開這些開關時才選「是」。", "Turn on these features that were turned off in Settings?\n\n{names}\n\nChoose Yes only if you just turned these switches on yourself."),
    ("無法儲存設定：格式不正確", "Couldn't save the settings: The format is invalid."),
];
