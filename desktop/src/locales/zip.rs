//! ZIP 壓縮檔的內容清單與解壓縮。

pub static EN: &[(&str, &str)] = &[
    (
        "壓縮檔裡的檔案只能在 oMarker 裡檢視；要用其他程式開啟，請先另存到電腦",
        "Files inside an archive can only be viewed in oMarker. To open one with another app, save it to your computer first.",
    ),
    (
        "只能列出 ZIP 壓縮檔的內容",
        "Only ZIP archives can be listed",
    ),
    (
        "這個檔案不是 ZIP 壓縮檔，或已經損壞",
        "This file isn't a ZIP archive, or it is damaged",
    ),
    (
        "壓縮檔的內容損壞，讀不出來",
        "The archive is damaged and can't be read",
    ),
    (
        "這個壓縮檔有密碼，oMarker 不能直接看",
        "This archive is password-protected, so oMarker can't show what's inside",
    ),
    (
        "壓縮檔裡的項目太多（超過 {n} 個），oMarker 不直接列出",
        "The archive has too many entries (more than {n}), so oMarker won't list it",
    ),
    (
        "解開後超過 {mb} MB，oMarker 不直接解開",
        "it is larger than {mb} MB once extracted, so oMarker won't extract it",
    ),
    (
        "解開後比壓縮的資料大太多倍（可能是壓縮炸彈），已經停下來",
        "it expands to far more than its compressed size (possibly a zip bomb), so extraction was stopped",
    ),
    (
        "解開後總共超過 {mb} MB，已經停下來",
        "the extracted files exceed {mb} MB in total, so extraction was stopped",
    ),
    (
        "用了 oMarker 不支援的壓縮方式",
        "it uses a compression method oMarker doesn't support",
    ),
    ("無法讀取壓縮檔", "Couldn't read the archive"),
    (
        "無法讀取解壓縮的資料夾",
        "Couldn't read the destination folder",
    ),
    ("無法建立資料夾", "Couldn't create the folder"),
    (
        "壓縮檔裡找不到這個檔案",
        "Couldn't find this file in the archive",
    ),
    ("「{name}」：{reason}", "\"{name}\": {reason}"),
    (
        "壓縮檔裡找不到這個資料夾",
        "Couldn't find this folder in the archive",
    ),
    (
        "壓縮檔裡的壓縮檔最多看到第 {n} 層；更裡面的請另存到電腦再開啟",
        "Archives inside archives can be opened up to {n} levels deep. Save deeper ones to your computer to open them.",
    ),
    (
        "「{name}」不是文字檔，不能直接顯示；可以另存到電腦",
        "\"{name}\" isn't a text file and can't be shown here. You can save it to your computer.",
    ),
    ("另存到電腦", "Save to Computer"),
    ("壓縮檔", "Archive"),
    ("全部解壓縮到資料夾", "Extract All to Folder"),
];
