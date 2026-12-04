import type { Translation } from "../en.ts";

/** main.ts：編輯器外框、指令、狀態列、分頁、檔案、存檔、範本、匯入匯出等。 */
export const main: Record<string, Translation> = {
  // 狀態列、預覽錯誤、空白文件
  "不再提示「{word}」。之後可以在指令面板執行「{command}」恢復。":
    '"{word}" won\'t be flagged again. To undo, run "{command}" from the Command Palette.',
  "第 {line} 行，第 {column} 欄": "Ln {line}, Col {column}",
  "（已選取 {n} 字）": " ({n} selected)",
  "{kind} 格式錯誤（第 {line} 行，第 {column} 欄）":
    "{kind} syntax error (line {line}, column {column})",
  跳到錯誤位置: "Go to Error",
  開始寫作: "Start Writing",
  "文件中還沒有標題。用 # 開頭的行會出現在這裡。":
    "No headings yet. Lines starting with # appear here.",
  "只有 Markdown 文件的標題會顯示在大綱中。":
    "Only Markdown headings appear in the Outline.",
  "（空白標題）": "(empty heading)",
  "拖曳可以搬移整個章節；也可以按 Alt+↑／↓":
    "Drag to move the whole section, or press Alt+↑/↓",
  "{lines} 行 · {chars} 字元": "{lines} lines · {chars} characters",
  "{n} 字": ["{n} word", "{n} words"],
  "{words} 字 · {chars} 字元": "{words} words · {chars} characters",
  " · 約 {n} 分鐘讀完": " · About {n} min read",
  已存檔: "Saved",
  尚未存檔: "Unsaved",
  "{name}（尚未存檔）": "{name} (not saved yet)",
  尚未存成檔案: "Not saved to a file",
  " · 草稿已自動保存": " · Draft saved automatically",
  按一下存檔: "Click to save",

  // 連結、文件互連
  "存檔之後才能開啟相對路徑的連結。":
    "Save the document first to open relative links.",
  "網頁版無法開啟相對路徑的檔案，請改用桌面版。":
    "The web version can't open files by relative path. Use the desktop app instead.",
  "只能在編輯器中開啟 Markdown、純文字與 JSON 檔。":
    "Only Markdown, plain text, and JSON files can be opened in the editor.",
  "開啟資料夾後，才能用 [[文件]] 連到資料夾中的其他文件。":
    "Open a folder to link to other documents in it with [[document]].",
  "網頁版無法開啟其他檔案，請改用桌面版。":
    "The web version can't open other files. Use the desktop app instead.",
  "建立「{name}.md」？": 'Create "{name}.md"?',
  "資料夾中還沒有「{target}」這份文件。要在「{folder}」資料夾建立嗎？":
    'There\'s no document named "{target}" in the folder yet. Create it in the "{folder}" folder?',
  建立: "Create",
  "更新連結？": "Update Links?",
  "有 {n} 份文件連到「{from}」，要一起把連結改成「{to}」嗎？更新前的內容會記在版本紀錄中。":
    [
      '{n} document links to "{from}". Update its link to "{to}"? The previous content is kept in Version History.',
      '{n} documents link to "{from}". Update their links to "{to}"? The previous content is kept in Version History.',
    ],
  更新連結: "Update Links",
  不用: "Not Now",
  "{name}（{error}）": "{name} ({error})",
  "已更新 {n} 份文件的連結；無法更新：{failed}": [
    "Updated links in {n} document. Couldn't update: {failed}",
    "Updated links in {n} documents. Couldn't update: {failed}",
  ],
  "已更新 {n} 份文件的連結。": [
    "Updated links in {n} document.",
    "Updated links in {n} documents.",
  ],

  // 匯出、列印
  "文件有格式錯誤，修正後才能列印。":
    "The document has syntax errors. Fix them before printing.",
  "已匯出「{name}」": 'Exported "{name}".',
  "無法直接匯出 PDF（{error}），改用列印對話框，請選「另存為 PDF」。":
    'Couldn\'t export the PDF directly ({error}). Opening the print dialog instead; choose "Save as PDF".',
  "{alt}（無法載入）": "{alt} (couldn't load)",

  // 自動存檔、草稿
  "「{name}」被{who}改過，已暫停自動存檔。按 Ctrl+S 比較差異後再存。":
    '"{name}" was changed by {who}. Auto Save is paused; press Ctrl+S to compare the changes before saving.',
  "自動存檔失敗，已暫停：{error}": "Auto Save failed and is paused: {error}",
  "「{name}」的內容還沒從檔案讀進來，先不存檔，免得把檔案蓋成空白。":
    "“{name}” hasn't been loaded from its file yet, so it wasn't saved (saving now would overwrite the file with an empty document).",
  "瀏覽器封鎖了儲存空間，草稿無法自動保存，請記得手動存檔。":
    "The browser blocked storage, so drafts can't be saved automatically. Remember to save manually.",
  "網頁版無法重新命名已經存成檔案的文件；可以用「另存新檔」存成新的名稱。":
    "The web version can't rename a document that's saved as a file. Use Save As to save it under a new name.",
  "「{name}」不在目前開啟的遠端資料夾裡，無法重新命名；可以用「另存新檔」存成新的名稱。":
    "\"{name}\" isn't in the open remote folder, so it can't be renamed. Use Save As to save it under a new name.",
  "切換專案（{keys}）": "Switch Project ({keys})",
  開啟資料夾或切換專案: "Open a Folder or Switch Projects",

  // 工作項目
  "已插入「#{id}」的連結": 'Inserted a link to "#{id}".',
  "找到 {n} 個工作項目": ["{n} work item found", "{n} work items found"],
  "{n} 個指派給你、還沒結束的工作項目": "{n} open work items assigned to you",
  找不到符合的工作項目: "No matching work items",
  "目前沒有指派給你、還沒結束的工作項目":
    "No open work items are assigned to you",
  "原始碼控制（Git），{n} 個變更": [
    "Source Control (Git), {n} change",
    "Source Control (Git), {n} changes",
  ],
  還沒有開啟資料夾: "No folder is open",

  // 待辦、標籤、反向連結
  "這一行已經不是待辦了，請重新整理":
    "This line is no longer a task. Please refresh.",
  "資料夾中沒有待辦事項。在文件中寫「- [ ] 要做的事」就會列在這裡，可以加上 @負責人 與截止日（例如 10/25）。":
    'No tasks in this folder. Write "- [ ] something to do" in a document and it shows up here. You can add an @owner and a due date (such as 10/25).',
  "開啟資料夾後，這裡會列出資料夾中所有文件的待辦；目前只看已開啟的分頁。":
    "Open a folder to list tasks from all its documents. For now, only open tabs are included.",
  "這裡會列出已開啟分頁中的待辦。在文件中寫「- [ ] 要做的事」就會列在這裡，可以加上 @負責人 與截止日（例如 10/25）。":
    'Tasks in open tabs are listed here. Write "- [ ] something to do" in a document and it shows up here. You can add an @owner and a due date (such as 10/25).',
  "資料夾中還沒有標籤。在文件中寫 #專案A、#KR2 這樣的標籤，就能在這裡依標籤找文件。":
    "No tags in this folder yet. Write tags such as #ProjectA or #KR2 in your documents to find documents by tag here.",
  "這裡會列出已開啟分頁中的標籤；開啟資料夾後會列出資料夾中所有文件的標籤。":
    "Tags in open tabs are listed here. Open a folder to list tags from all its documents.",
  "反向連結（{n}）": "Backlinks ({n})",
  "還沒有其他文件連到這裡。在別的文件中輸入 [[ 就能連過來。":
    "No other documents link here yet. Type [[ in another document to link to this one.",

  // 檔案面板
  "開啟資料夾、管理檔案與搜尋整個資料夾需要桌面版（Windows，免安裝）。":
    "Opening folders, managing files, and searching a whole folder require the desktop app (Windows, no installation needed).",
  下載桌面版: "Download Desktop App",
  "開啟一個資料夾，就能在這裡瀏覽、新增、重新命名檔案，也能搜尋整個資料夾的內容。":
    "Open a folder to browse, create, and rename files here, and to search the whole folder.",
  "從清單移除（也會刪除記住的密碼）":
    "Remove from list (also deletes the saved password)",
  "移除「{name}」": 'Remove "{name}"',
  "{url}（{user}）": "{url} ({user})",
  "全部專案…": "All Projects…",
  全部專案: "All Projects",
  最近的專案: "Recent Projects",
  其他方式: "More Ways to Open",
  重新連線: "Reconnect",
  新資料夾: "New Folder",
  "檔案名稱，例如 會議紀錄.md": "File name, e.g. meeting-notes.md",
  "資料夾「{name}」和裡面所有的檔案":
    'the folder "{name}" and everything in it',
  "「{name}」": '"{name}"',
  "已開啟的分頁會保留內容，但有尚未存檔的變更。":
    "Open tabs keep their content, but some have unsaved changes.",
  "永久刪除？": "Delete Permanently?",
  "要刪除{what}嗎？遠端資料夾沒有資源回收筒，刪除後無法復原。{note}":
    "Delete {what}? Remote folders have no Recycle Bin, so this can't be undone. {note}",
  永久刪除: "Delete Permanently",
  "移到資源回收筒？": "Move to Recycle Bin?",
  "要把{what}移到資源回收筒嗎？之後可以從資源回收筒還原。{note}":
    "Move {what} to the Recycle Bin? You can restore it from the Recycle Bin later. {note}",
  "已刪除「{name}」": 'Deleted "{name}".',
  "已把「{name}」移到資源回收筒": 'Moved "{name}" to the Recycle Bin.',
  已複製路徑: "Path copied.",
  "搜尋整個資料夾的內容需要桌面版。要在目前的文件中尋找，請按 {keys}。":
    "Searching a whole folder requires the desktop app. To find text in the current document, press {keys}.",

  // 快速開啟、分頁
  快速開啟: "Quick Open",
  "輸入檔名，例如「週報」": 'Type a file name, such as "weekly report"',
  輸入檔名切換分頁: "Type a file name to switch tabs",
  找不到符合的檔案: "No matching files",
  "也可以：": "Also:",
  拖曳調整順序: "Drag to reorder",
  已調整順序: "Moved",
  調整順序: "Move",
  "已復原：{what}": "Undone: {what}",
  "已重做：{what}": "Redone: {what}",
  預覽不能編輯: "The preview is read-only",
  切換到即時預覽: "Switch to Live Preview",
  切換到原始碼: "Switch to Source",
  輸入工作項目的編號或標題: "Type a work item number or title",
  "問助理：「{q}」": 'Ask the assistant: "{q}"',
  送到右側欄的助理: "Sends it to the assistant in the right column",
  拖這裡可以調整順序: "Drag here to reorder",
  輸入要問助理的問題: "Type a question for the assistant",
  搜尋分頁或指令: "Search tabs or commands",
  "搜尋檔案、工作項目，或問助理":
    "Search files, work items, or ask the assistant",
  "搜尋檔案、工作項目與 Wiki": "Search files, work items and Wiki",
  "搜尋檔案，或問助理": "Search files, or ask the assistant",
  搜尋檔案或指令: "Search files or commands",
  目前分頁: "Current tab",
  已開啟: "Open",
  "最近開啟 · {dir}": "Recent · {dir}",
  "要存檔嗎？": "Save Changes?",
  "「{name}」有尚未存檔的變更。": '"{name}" has unsaved changes.',
  "未命名{ext}": "Untitled{ext}",
  "沒有剛關閉的分頁。": "No recently closed tabs.",
  "已重新開啟，並還原關閉時沒有存的內容（可以按 Ctrl+Z 回到檔案原本的內容）。":
    "Reopened with the unsaved content it had when closed (press Ctrl+Z to go back to the file's content).",
  "找不到「{name}」，已用關閉時的內容開成新分頁。":
    'Couldn\'t find "{name}". Opened the content it had when closed in a new tab.',
  "這個檔案是 {encoding} 編碼，已轉換後顯示；遠端的檔案存檔時會改存成 UTF-8。":
    "This file is {encoding} encoded and was converted for display. Remote files are saved as UTF-8.",

  // 存檔、斷線、衝突
  "還沒有連線到「{name}」，重新連線後再存檔。":
    'Not connected to "{name}". Reconnect, then save again.',
  "已存檔為「{name}」": 'Saved as "{name}".',
  "已下載「{name}」": 'Downloaded "{name}".',
  // 後端（desktop/src/io.rs 的 OFFLINE）錯誤訊息的開頭，前端用它判斷網路斷線；後端的英文必須一模一樣。
  "遠端伺服器已恢復連線，記得回到那份文件存檔。":
    "The remote server is back online. Remember to go back to that document and save it.",
  "網路磁碟已恢復連線，記得回到那份文件存檔。":
    "The network drive is back online. Remember to go back to that document and save it.",
  "遠端伺服器已恢復連線。": "The remote server is back online.",
  "網路磁碟已恢復連線。": "The network drive is back online.",
  立即存檔: "Save Now",
  遠端伺服器無法連線: "Remote server unreachable",
  "這次沒有存到檔案。內容會保留在編輯器裡（草稿也已自動保存），連線恢復後會提醒你。":
    "The file wasn't saved this time. Your content stays in the editor (the draft was also saved automatically), and you'll be reminded when the connection is back.",
  重試存檔: "Retry Save",
  伺服器: "server",
  磁碟: "disk",
  其他電腦或程式: "another computer or app",
  其他程式: "another app",
  "檔案已被{who}修改": "File changed by {who}",
  "「{name}」在你開啟之後被其他電腦或程式改過。要怎麼處理？":
    '"{name}" was changed by another computer or app after you opened it. What do you want to do?',
  "「{name}」在你開啟之後被其他程式（例如同步軟體或另一個編輯器）改過。要怎麼處理？":
    '"{name}" was changed by another app (such as sync software or another editor) after you opened it. What do you want to do?',
  比較差異: "Compare",
  用我的版本覆蓋: "Overwrite with My Version",
  另存新檔: "Save As",
  "與{store}上的版本比較": "Compare with the version on the {store}",
  "逐段選擇要採用哪個版本，全部處理完會自動存檔。":
    "Choose which version to use for each chunk. The file is saved automatically when you're done.",
  採用伺服器版本: "Use Server Version",
  採用磁碟版本: "Use Disk Version",
  保留我的版本: "Keep My Version",
  "標題列與分隔列不能刪除，或游標不在表格中。":
    "The header and separator rows can't be deleted, or the cursor isn't in a table.",
  "請先把游標移到表格裡。": "Move the cursor into a table first.",

  // 指令：檔案、分頁、專案
  重新開啟關閉的分頁: "Reopen Closed Tab",
  "從範本新增…": "New from Template…",
  "把目前文件存成範本…": "Save Current Document as Template…",
  "刪除自訂範本…": "Delete Custom Template…",
  下一個分頁: "Next Tab",
  上一個分頁: "Previous Tab",
  關閉分頁: "Close Tab",
  摺疊所有章節: "Fold All Sections",
  展開所有章節: "Unfold All Sections",
  關閉其他分頁: "Close Other Tabs",
  關閉右側的分頁: "Close Tabs to the Right",
  關閉已存檔的分頁: "Close Saved Tabs",
  "釘選／取消釘選分頁": "Pin/Unpin Tab",
  複製檔案路徑: "Copy File Path",
  "開啟檔案…": "Open File…",
  "切換專案…": "Switch Project…",
  "目前專案的設定（名稱、顏色、群組）…":
    "Current Project Settings (Name, Color, Group)…",
  "連線到 WebDAV 遠端資料夾…": "Connect to WebDAV Remote Folder…",
  "快速開啟檔案…": "Quick Open File…",
  "在資料夾中取代…": "Replace in Folder…",
  顯示檔案: "Show Files",
  顯示大綱: "Show Outline",
  "另存新檔…": "Save As…",
  "匯出成 HTML 檔": "Export as HTML",
  "匯出 PDF…": "Export PDF…",
  "列印／匯出 PDF…": "Print/Export PDF…",
  "複製 HTML": "Copy HTML",
  "文件有格式錯誤，修正後才能複製。":
    "The document has syntax errors. Fix them before copying.",
  "已複製 HTML 到剪貼簿": "HTML copied to the clipboard.",
  "匯出成 Word 檔（.docx）": "Export as Word (.docx)",
  "匯入 Word 文件（.docx）…": "Import Word Document (.docx)…",
  "複製為格式文字（貼到 Word、Outlook、Teams）":
    "Copy as Formatted Text (for Word, Outlook, Teams)",
  "修正兩國用語、錯字與標點（整份文件）":
    "Fix Mainland China Terms, Typos and Punctuation (Whole Document)",
  檢查連結: "Check Links",
  加入字典: "Add to Dictionary",
  拼字: "Spelling",
  "「{word}」可能拼錯了": '"{word}" may be misspelled',
  "「{word}」可能拼錯了（找不到建議的拼法）":
    '"{word}" may be misspelled (no suggestions)',
  "已把「{word}」加入字典。之後可以在指令面板執行「{command}」恢復。":
    'Added "{word}" to the dictionary. Run "{command}" from the command palette to undo.',
  英文拼字檢查: "English Spellcheck",
  "拼錯的英文字畫上紅色波浪底線，滑鼠移上去可以換成建議的拼法或加入字典；程式碼、網址與縮寫不檢查":
    "Misspelled English words get a red wavy underline; hover to pick a suggestion or add the word to the dictionary. Code, URLs, and acronyms aren't checked",
  "拼字檢查：清除個人字典": "Spelling: Clear Personal Dictionary",
  "已清除個人字典裡的 {n} 個字。": [
    "Cleared {n} word from the personal dictionary.",
    "Cleared {n} words from the personal dictionary.",
  ],
  "找不到圖片：{target}": "Image not found: {target}",
  "找不到文件：{target}": "Document not found: {target}",
  "找不到檔案：{target}": "File not found: {target}",
  "沒有斷掉的連結（檢查了 {n} 個連結）": [
    "No broken links ({n} link checked)",
    "No broken links ({n} links checked)",
  ],
  資料夾裡的文件沒有連到其他文件或圖片:
    "The documents in this folder don't link to other documents or images",
  已開啟的文件沒有連到其他文件或圖片:
    "The open documents don't link to other documents or images",
  "斷掉的連結（{n}）": "Broken Links ({n})",
  "{label}：輸入文字篩選，Enter 跳到那一行":
    "{label}: type to filter, Enter goes to the line",
  沒有符合的連結: "No matching links",
  "還沒讀到 Wiki 的頁面清單，開啟左側的 Wiki 面板後再試一次。":
    "The wiki page list isn't loaded yet. Open the Wiki panel on the left and try again.",
  "沒有斷掉的頁面連結（檢查了 {n} 個連結）": [
    "No broken page links ({n} link checked)",
    "No broken page links ({n} links checked)",
  ],
  "這一頁沒有連到其他 Wiki 頁面": "This page doesn't link to other wiki pages",
  "找不到 Wiki 頁面：{target}": "Wiki page not found: {target}",
  "簡體轉繁體（台灣用語）": "Simplified → Traditional Chinese (Taiwan)",
  "兩國用語檢查：清除「不再提示」的詞":
    "Mainland China Terms: Clear Ignored Words",
  "已清除 {n} 個不再提示的詞。": [
    "Cleared {n} ignored word.",
    "Cleared {n} ignored words.",
  ],
  開啟指令面板: "Show Command Palette",
  "重新命名文件…": "Rename Document…",
  "重新命名…": "Rename…",
  "固定顯示／隱藏格式工具列": "Pin/Hide Formatting Toolbar",
  尋找與取代: "Find and Replace",
  "格式化 JSON": "Format JSON",
  "已重新排版（可用 Ctrl+Z 復原）": "Reformatted (press Ctrl+Z to undo).",
  "無法格式化：{error}": "Couldn't format: {error}",
  跳到錯誤: "Go to Error",

  // 指令：格式
  粗體: "Bold",
  斜體: "Italic",
  刪除線: "Strikethrough",
  行內程式碼: "Inline Code",
  底線: "Underline",
  螢光標記: "Highlight",
  "上標（例如 m²）": "Superscript (e.g. m²)",
  "下標（例如 H₂O）": "Subscript (e.g. H₂O)",
  清除格式: "Clear Formatting",
  "請先選取要清除格式的文字。":
    "Select the text to clear formatting from first.",
  "標題 1": "Heading 1",
  "標題 2": "Heading 2",
  "標題 3": "Heading 3",
  引言: "Quote",
  項目清單: "Bulleted List",
  編號清單: "Numbered List",
  待辦清單: "Task List",
  程式碼區塊: "Code Block",
  // 插入時的範例文字（會被選取，直接打字就取代）。
  "```\n程式碼\n```": "```\ncode\n```",
  插入表格: "Insert Table",
  分隔線: "Horizontal Rule",
  插入或更新目錄: "Insert or Update Table of Contents",
  數學公式區塊: "Math Block",
  "$$\n公式\n$$": "$$\nformula\n$$",
  流程圖: "Diagram",
  "```mermaid\nflowchart LR\n  A[開始] --> B[結束]\n```":
    "```mermaid\nflowchart LR\n  A[Start] --> B[End]\n```",
  "圖片…": "Image…",
  "插入…": "Insert…",
  "表格：對齊目前的表格": "Table: Align Current Table",
  "表格：複製整個表格": "Table: Copy Whole Table",
  "複製整個表格（貼到 Word、Outlook、Teams 是表格）":
    "Copy the whole table (pastes as a table into Word, Outlook and Teams)",
  "已複製表格，可以貼到 Word、Outlook、Teams":
    "Table copied. You can paste it into Word, Outlook or Teams",
  "表格：在下方插入一列": "Table: Insert Row Below",
  "表格：在上方插入一列": "Table: Insert Row Above",
  "表格：在左側插入一欄": "Table: Insert Column to the Left",
  "表格：這一欄靠左": "Table: Align Column Left",
  "表格：這一欄置中": "Table: Center Column",
  "表格：這一欄靠右": "Table: Align Column Right",
  "表格：依這一欄排序（小到大）": "Table: Sort by This Column (Ascending)",
  "表格：依這一欄排序（大到小）": "Table: Sort by This Column (Descending)",
  轉成表格: "Convert to Table",
  "已轉成表格。": "Converted to a table.",
  "已把 JSON 轉成表格。": "Converted the JSON to a table.",
  "已拿掉外面的程式碼框，照 Markdown 貼上。":
    "Removed the surrounding code fence and pasted it as Markdown.",
  改回原樣: "Undo conversion",
  "文件已經改過了，請用 Ctrl+Z 復原。":
    "The document has changed since; use Ctrl+Z to undo.",
  "選取的每一行都要用 Tab 或逗號分成同樣的欄數，才能轉成表格。":
    "To convert to a table, every selected line must be split by tabs or commas into the same number of columns.",
  "表格：在右側插入一欄": "Table: Insert Column to the Right",
  "表格：刪除目前這一列": "Table: Delete Row",
  "表格：刪除目前這一欄": "Table: Delete Column",
  對齊文件中所有表格: "Align All Tables",
  "所有表格都已經對齊。": "All tables are already aligned.",
  "已對齊所有表格（可用 Ctrl+Z 復原）":
    "Aligned all tables (press Ctrl+Z to undo).",
  "整理文件：在中文與英文、數字之間加空格":
    "Tidy Spacing: Add Spaces Between Chinese and English or Numbers",
  "沒有需要加空格的地方。": "No spaces need to be added.",
  "已補上 {n} 個空格（可用 Ctrl+Z 復原）": [
    "Added {n} space (press Ctrl+Z to undo).",
    "Added {n} spaces (press Ctrl+Z to undo).",
  ],

  // 指令：檢視
  只顯示原始碼: "Source Only",
  "即時預覽（在編輯區直接顯示排版）": "Live Preview (Formatted While Editing)",
  "分割（原始碼與預覽）": "Split (Source and Preview)",
  只顯示預覽: "Preview Only",
  放大編輯區文字: "Increase Editor Font Size",
  縮小編輯區文字: "Decrease Editor Font Size",
  編輯區文字恢復預設大小: "Reset Editor Font Size",
  "顯示／隱藏側邊欄": "Show/Hide Sidebar",
  "顯示／隱藏右側欄（大綱、反向連結、歷史、Wiki、助理）":
    "Show/Hide Right Sidebar (Outline, Backlinks, History, Wiki, Assistant)",
  "Wiki 放在右側": "Wiki on the Right",
  "視窗寬一點時 Wiki 才會放在右側（現在先留在左邊）。":
    "The wiki moves to the right when the window is wider (it stays on the left for now).",
  移回左邊的側邊欄: "Move Back to the Left Sidebar",
  "移到右側（和左邊的面板同時開著）":
    "Move to the Right (open alongside the left sidebar)",
  "明暗：跟隨系統": "Color Mode: Follow System",
  "明暗：淺色": "Color Mode: Light",
  "明暗：深色": "Color Mode: Dark",
  "文件類型改為 {kind}": "Change Document Type to {kind}",

  // AI 協作、Claude Code 工作流程
  "偵測到 {tool}。開啟 AI 協作後，可以在下方的終端機使用它讀取、修改目前的文件。":
    "{tool} detected. Turn on AI Collaboration to use it in the terminal below to read and edit the current document.",
  "開啟 AI 協作": "Turn On AI Collaboration",
  "請先存檔，或選取要傳送的文字。": "Save first, or select the text to send.",
  "加入 Claude Code 自動校對": "Add Claude Code Auto Proofreading",
  "會在這個資料夾建立 .github/workflows/claude.yml。推送到 GitHub 之後：開 PR 修改文件時，Claude 會用台灣繁體中文校對並留言；在 issue 或 PR 留言寫「@claude 請幫我……」，Claude 會照著做。需要在 GitHub 設定一次權杖（建立後會說明）。":
    'This creates .github/workflows/claude.yml in this folder. After you push to GitHub: when a PR changes documents, Claude proofreads them in Traditional Chinese (Taiwan) and leaves comments; comment "@claude please …" on an issue or PR and Claude will do it. You\'ll need to set up a token on GitHub once (instructions follow).',
  "已建立 .github/workflows/claude.yml": "Created .github/workflows/claude.yml",
  "接著：① 提交並推送；② 在 GitHub 儲存庫的 Settings → Secrets and variables → Actions 新增 CLAUDE_CODE_OAUTH_TOKEN（在終端機執行 claude setup-token 取得）。也可以在 Claude Code 裡執行 /install-github-app，它會自動設定。":
    "Next: ① Commit and push. ② In the GitHub repository, go to Settings → Secrets and variables → Actions and add CLAUDE_CODE_OAUTH_TOKEN (get it by running claude setup-token in the terminal). Or run /install-github-app in Claude Code to set it up automatically.",
  "在終端機執行 claude setup-token": "Run claude setup-token in Terminal",
  "AI 快速動作": "AI Quick Actions",
  "選擇動作，或直接輸入要 AI 怎麼處理選取的文字":
    "Choose an action, or type what the AI should do with the selected text",
  "沒有符合的動作；按 Enter 會把輸入的文字當成指示":
    "No matching actions. Press Enter to use what you typed as the instruction.",
  "自訂：{text}": "Custom: {text}",
  自訂指示: "Custom instruction",

  // 最近開啟、版本紀錄、提交歷史
  輸入檔名: "Type a file name",
  "還沒有最近開啟的檔案。": "No recent files yet.",
  "這個檔案還沒有版本紀錄。存檔時會自動保存。":
    "This file has no version history yet. Versions are kept automatically when you save.",
  "存檔前{store}上的內容 · {size}":
    "Content on the {store} before saving · {size}",
  保留目前: "Keep Current",
  "這個版本和目前的內容相同。":
    "This version is the same as the current content.",
  提交歷史: "Commit History",
  "選一次提交，和目前的內容比較":
    "Choose a commit to compare with the current content",
  這個檔案還沒有提交過: "This file hasn't been committed yet",
  "（沒有說明）": "(no message)",
  採用這一版: "Use This Version",
  "這次提交時的內容和目前相同。":
    "The content in this commit is the same as the current content.",
  "這個檔案還有提交沒有推送，網頁上看到的可能是舊的內容。":
    "This file has commits that haven't been pushed, so the web page may show older content.",
  "已複製連結（含選取的行號）": "Link copied (with the selected line numbers).",
  已複製連結: "Link copied.",

  // 合併衝突、分支、Pull Request
  "合併衝突：「{name}」": 'Merge Conflict: "{name}"',
  "「{name}」改了哪些地方": 'What Changed in "{name}"',
  改回去: "Change back",
  "和上次提交時一樣，沒有改動。": "Same as the last commit; nothing changed.",
  "{label}（點一下看改了哪些地方）": "{label} (click to see what changed)",
  看改了哪些地方: "See what changed",
  上次提交時: "at the last commit",
  現在: "Now",
  看完了: "Done",
  "歷史（存檔版本、提交）…": "History (Saved Versions, Commits)…",
  歷史: "History",
  "存檔過的檔案才有歷史。": "Only saved files have history.",
  "這個檔案還沒有存檔的版本或提交。存檔時會自動保存版本。":
    "This file has no saved versions or commits yet. Versions are kept automatically when you save.",
  點一下和現在的內容比較: "Click to compare with the current content",
  "存檔前{store}上的內容": "Content on the {store} before saving",
  "和 {version} 的版本比較": "Compare with the {version} version",
  "提交：{summary} · {author}": "Commit: {summary} · {author}",
  "和提交 {commit}（{summary}）比較":
    "Compare with commit {commit} ({summary})",
  "遠端（{name}）上": "on the remote ({name})",
  "「{name}」和遠端比起來改了哪些地方":
    'What Changed in "{name}" Compared with the Remote',
  "和遠端一樣，沒有改動。": "Same as the remote; nothing changed.",
  "已把「{name}」改回上次提交時的內容":
    'Changed "{name}" back to the last commit',
  "捨棄修改（改回上次提交時的內容，可以復原）":
    "Discard changes (change back to the last commit; can be undone)",
  "{name}：捨棄修改": "{name}: discard changes",
  "左邊是{when}的樣子，右邊是現在；改過的地方標了顏色。哪一段不要了，按那一段的「改回去」":
    'The left side is how it was {when}; the right side is now. Changes are highlighted. To undo a part, click "Change back" on it.',
  "綠色是之後新增或改過的，紅色是{when}的樣子。哪一段不要了，按那一段的「改回去」":
    'Green is what was added or changed since; red is how it was {when}. To undo a part, click "Change back" on it.',
  "和 {version} 的版本比較：改了哪些地方":
    "Compared with the {version} version: what changed",
  "{version} 的版本": "in the {version} version",
  "和提交 {commit}（{summary}）比較：改了哪些地方":
    "Compared with commit {commit} ({summary}): what changed",
  "提交 {commit} 時": "at commit {commit}",
  新的: "New",
  "{name}：看改了哪些地方": "{name}: see what changed",
  "每一段選「採用遠端」或「保留本機」，處理完存檔，再到原始碼控制按「完成合併」":
    'Choose "Accept Remote" or "Keep Local" for each chunk, save, then click "Finish Merge" in Source Control',
  採用遠端: "Accept Remote",
  保留本機: "Keep Local",
  "這個檔案已經處理好了，存檔後按「完成合併」。":
    'This file is already resolved. Save it, then click "Finish Merge".',
  切換分支: "Switch Branch",
  "目前在「{branch}」，選要切換的分支":
    'On "{branch}". Choose a branch to switch to',
  "（未知）": "(unknown)",
  找不到符合的分支: "No matching branches",
  "建立新分支…": "Create New Branch…",
  "從目前的提交建立，並切換過去":
    "Create from the current commit and switch to it",
  目前的分支: "Current branch",
  "遠端的分支（會在本機建立）": "Remote branch (will be created locally)",
  "有分頁還沒存檔，請先存檔再切換分支。":
    "Some tabs have unsaved changes. Save them before switching branches.",
  建立新分支: "Create New Branch",
  "分支名稱（例如 draft、fix-typo，不能有空白）：":
    "Branch name (e.g. draft, fix-typo; no spaces):",
  "還有未提交的變更，請先提交再建立 Pull Request。":
    "You have uncommitted changes. Commit them before creating a pull request.",
  "目前在「{branch}」。Pull Request 需要另一個分支，會用這個名稱建立新分支並推送：":
    'You\'re on "{branch}". A pull request needs another branch; a new branch with this name will be created and pushed:',
  "標題：": "Title:",
  "正在推送並建立 Pull Request…": "Pushing and creating the pull request…",
  "由 oMarker 建立": "Created with oMarker",
  "已建立 Pull Request": "Pull request created.",
  開啟網站: "Open Website",
  "「{name}」被外部程式修改了": '"{name}" was changed by another app',
  "逐段檢查改了哪裡；選「還原」後記得存檔":
    'Review what changed chunk by chunk. If you choose "Restore", remember to save.',
  保留: "Keep",

  // 指令：終端機、Git、GitHub、Azure DevOps、AI
  "顯示／隱藏終端機": "Show/Hide Terminal",
  "AI 快速動作…": "AI Quick Actions…",
  "Git：提交變更…": "Git: Commit Changes…",
  "Git：拉取": "Git: Pull",
  "Git：推送": "Git: Push",
  "GitHub：下載儲存庫…": "GitHub: Download Repository…",
  "GitHub：把這個資料夾上傳到 GitHub…": "GitHub: Upload This Folder to GitHub…",
  "GitHub：登入": "GitHub: Sign In",
  "GitHub：登出": "GitHub: Sign Out",
  "Git：切換或建立分支…": "Git: Switch or Create Branch…",
  "Git：建立 Pull Request…": "Git: Create Pull Request…",
  "Git：完成合併": "Git: Finish Merge",
  "Azure DevOps：下載儲存庫…": "Azure DevOps: Download Repository…",
  "Azure DevOps：把這個資料夾上傳到 Azure DevOps…":
    "Azure DevOps: Upload This Folder to Azure DevOps…",
  "Azure DevOps：工作項目": "Azure DevOps: Work Items",
  "Azure DevOps：連線設定…": "Azure DevOps: Connection Settings…",
  // 下載儲存庫名稱右邊的狀態（app/repo-sources.ts）
  還沒登入: "Not signed in",
  還沒連線: "Not connected",
  "重新登入 GitHub": "Sign In to GitHub Again",
  重新登入: "Sign In Again",
  關閉專案: "Close Project",
  "已關閉「{name}」。分頁都記住了，下次開啟這個專案會還原":
    'Closed "{name}". Its tabs are remembered and will come back next time you open this project.',
  開啟連線設定: "Open Connection Settings",
  "最近開啟的檔案…": "Open Recent File…",
  "Git：這個檔案的提交歷史…": "Git: Commit History for This File…",
  "Git：在網頁上開啟這個檔案（GitHub／Azure DevOps）":
    "Git: Open This File on the Web (GitHub/Azure DevOps)",
  "Git：複製這個檔案的網頁連結": "Git: Copy Web Link to This File",
  "AI：取消處理中的快速動作": "AI: Cancel Running Quick Action",
  "AI：在終端機啟動 {tool}": "AI: Start {tool} in Terminal",
  "插入符號…": "Insert Symbol…",
  貼上純文字: "Paste as Plain Text",
  增加縮排: "Indent",
  減少縮排: "Outdent",
  "AI：把選取範圍傳給終端機中的 Claude Code／Codex":
    "AI: Send Selection to Claude Code/Codex in Terminal",
  "AI 協作設定…": "AI Collaboration Settings…",
  "傳給 ChatGPT": "Send to ChatGPT",
  "關閉（預設）": "Off (default)",
  "ChatGPT 桌面版": "ChatGPT desktop app",
  "ChatGPT 桌面版（未偵測到）": "ChatGPT desktop app (not detected)",
  "網頁版（chatgpt.com）": "Web (chatgpt.com)",
  "在「複製」旁邊多一項「傳給 ChatGPT」，把選取的文字、Wiki 頁面、工作項目等帶進 ChatGPT 的輸入框，由你按送出。內容會送到 OpenAI（公司以外的服務），公司資料請先確認規定允許。桌面版的方式還沒有官方保證，不能用時請改用網頁版。":
    'Adds "Send to ChatGPT" next to "Copy". It puts the selected text, Wiki page, work item, and so on into the ChatGPT message box, and you press Send. The content goes to OpenAI, a service outside your company, so check that your company\'s rules allow it. The desktop app method isn\'t officially supported; if it doesn\'t work, use the web version.',
  "內容會送到 OpenAI 的 ChatGPT（公司以外的服務）。公司文件、Wiki、工作項目等資料，請先確認公司規定允許再傳送。之後不會再問，可以在設定關掉這個功能。":
    "The content will be sent to OpenAI's ChatGPT, a service outside your company. For company documents, Wiki pages, work items, and other data, make sure your company's rules allow it first. You won't be asked again; you can turn this off in Settings.",
  "以下是內容：": "Here is the content:",
  "內容較長，已複製。請在 ChatGPT 按 Ctrl+V 貼上。":
    "The content is long, so it was copied. Press Ctrl+V in ChatGPT to paste it.",
  "Git：加入 Claude Code 自動校對（GitHub Actions）…":
    "Git: Add Claude Code Auto Proofreading (GitHub Actions)…",
  "操作失敗：{error}": "Something went wrong: {error}",
  "{title}（{keys}）": "{title} ({keys})",

  // 選單、工具列、斜線指令
  匯出: "Export",
  "AI 與終端機": "AI and Terminal",
  標題: "Heading",
  "更多格式（上標、下標、清除格式、符號）":
    "More Formatting (Superscript, Subscript, Clear Formatting, Symbols)",
  更多格式: "More Formatting",
  今天的日期: "Today's Date",
  釘選分頁: "Pin Tab",

  // Word 匯入匯出、目錄
  "Word 文件": "Word Document",
  "正在轉換「{name}」…": 'Converting "{name}"…',
  "{n} 張圖片的格式不支援（例如 EMF 向量圖），沒有匯入": [
    "{n} image wasn't imported because its format isn't supported (such as EMF vector images)",
    "{n} images weren't imported because their format isn't supported (such as EMF vector images)",
  ],
  "有 {n} 處格式沒辦法完整轉換": [
    "{n} piece of formatting couldn't be fully converted",
    "{n} pieces of formatting couldn't be fully converted",
  ],
  "已匯入「{name}」，存成「{file}」。{notes}":
    'Imported "{name}" as "{file}". {notes}',
  "已匯入「{name}」，存檔時再選擇位置。{notes}":
    'Imported "{name}". You\'ll choose where to save it when you save. {notes}',
  "目錄已經是最新的。": "The table of contents is already up to date.",
  "已更新目錄。": "Table of contents updated.",
  "已插入目錄，存檔時會自動更新。":
    "Table of contents inserted. It updates automatically when you save.",

  // 範本
  從範本新增文件: "New Document from Template",
  選擇範本: "Choose a template",
  "沒有符合的範本。": "No matching templates.",
  自訂範本: "Custom template",
  內建範本: "Built-in template",
  刪除自訂範本: "Delete Custom Template",
  選擇要刪除的範本: "Choose a template to delete",
  "還沒有自訂範本。": "No custom templates yet.",
  "刪除範本？": "Delete Template?",
  "要刪除自訂範本「{name}」嗎？": 'Delete the custom template "{name}"?',
  "已刪除範本「{name}」": 'Deleted the template "{name}".',
  存成範本: "Save as Template",
  "範本名稱（可以在內容中使用 {date}、{week} 等變數）：":
    "Template name (the content can use variables such as {date} and {week}):",
  "文件太長，無法存成範本。": "The document is too long to save as a template.",
  "自訂範本最多 {n} 個，請先刪除一些。":
    "You can have up to {n} custom templates. Delete some first.",
  "已存成範本「{name}」，可以從「☰」→「{command}」使用":
    'Saved as the template "{name}". Use it from "☰" → "{command}".',

  // 剪貼簿、流程圖
  "無法寫入剪貼簿。": "Couldn't write to the clipboard.",
  "已複製選取範圍的格式文字，可以貼到 Word、Outlook、Teams":
    "Copied the selection as formatted text. You can paste it into Word, Outlook, or Teams.",
  "已複製整份文件的格式文字，可以貼到 Word、Outlook、Teams":
    "Copied the whole document as formatted text. You can paste it into Word, Outlook, or Teams.",
  "無法把流程圖複製成圖片。": "Couldn't copy the diagram as an image.",
  已把流程圖複製成圖片: "Diagram copied as an image.",
  "無法寫入剪貼簿，請按 Ctrl+{key}。":
    "Couldn't write to the clipboard. Press Ctrl+{key} instead.",
  "無法從選單讀取剪貼簿，請按 {keys} 貼上。":
    "Couldn't read the clipboard from the menu. Press {keys} to paste.",

  // 設定切換、字級、簡繁轉換、兩國用語
  "{label}已開啟": "{label} turned on.",
  "{label}已關閉": "{label} turned off.",
  "已經是最大的字級（{size}px）":
    "Already at the largest font size ({size}px).",
  "已經是最小的字級（{size}px）":
    "Already at the smallest font size ({size}px).",
  "正在載入簡繁轉換詞庫…": "Loading the Simplified → Traditional dictionary…",
  "沒有需要轉換的簡體字。": "No Simplified Chinese to convert.",
  "已轉成繁體（選取範圍，{n} 處；可以按 Ctrl+Z 復原）。": [
    "Converted to Traditional Chinese (selection, {n} change; press Ctrl+Z to undo).",
    "Converted to Traditional Chinese (selection, {n} changes; press Ctrl+Z to undo).",
  ],
  "已轉成繁體（整份文件，{n} 處；可以按 Ctrl+Z 復原）。": [
    "Converted to Traditional Chinese (whole document, {n} change; press Ctrl+Z to undo).",
    "Converted to Traditional Chinese (whole document, {n} changes; press Ctrl+Z to undo).",
  ],
  "貼上的內容看起來是簡體中文。":
    "The pasted content looks like Simplified Chinese.",
  轉成繁體: "Convert to Traditional",
  "沒有找到中國用語、常見錯字或半形標點。":
    "No Mainland China terms, common typos, or half-width punctuation found.",
  "已修正 {n} 處（可以按 Ctrl+Z 復原）。": [
    "Fixed {n} issue (press Ctrl+Z to undo).",
    "Fixed {n} issues (press Ctrl+Z to undo).",
  ],
  "另有 {n} 處要依文意判斷，已畫上波浪底線，滑鼠移上去可以選擇。": [
    "{n} more depends on context and is marked with a wavy underline; hover over it to choose.",
    "{n} more depend on context and are marked with wavy underlines; hover over them to choose.",
  ],
  "另有 {n} 處要依文意判斷；在設定中開啟「{setting}」就會標示出來。": [
    '{n} more depends on context. Turn on "{setting}" in Settings to mark it.',
    '{n} more depend on context. Turn on "{setting}" in Settings to mark them.',
  ],

  // 圖片
  "只有 Markdown 文件可以插入圖片。":
    "Images can only be inserted into Markdown documents.",
  "已自動縮小圖片（{before} → {after}）。不想壓縮可以在設定的「編輯」關閉。":
    "Images were shrunk automatically ({before} → {after}). To turn this off, go to Settings → Editing.",
  "圖片超過 2 MB，網頁版無法內嵌。桌面版會把圖片另存成檔案，沒有這個限制。":
    "Images over 2 MB can't be embedded in the web version. The desktop app saves images as separate files and has no such limit.",
  "網頁版無法把圖片另存成檔案。要直接內嵌在文件裡嗎？（文件會變大）":
    "The web version can't save images as separate files. Embed them in the document instead? (The document will get larger.)",
  內嵌圖片: "Embed Images",
  "請先存檔：圖片會存到文件所在資料夾的 assets 資料夾裡。":
    "Save the document first. Images are saved in an assets folder next to the document.",
  "已把 {n} 張圖片存到 assets 資料夾": [
    "Saved {n} image to the assets folder.",
    "Saved {n} images to the assets folder.",
  ],
  "已把圖片存到 assets 資料夾": "Saved the image to the assets folder.",

  // 拖曳開檔、啟動、外部修改
  "檔案超過 20 MB，可能不是文字檔。":
    "The file is larger than 20 MB and may not be a text file.",
  "已開啟「{name}」": 'Opened "{name}".',
  "{what}，但拿不到原本的位置（{why}）：存檔時要選位置":
    "{what} But the original location couldn't be obtained ({why}). Saving will ask where to save.",
  "已開啟 {n} 個檔案": "Opened {n} files.",
  "一次最多開啟 {max} 個檔案，其餘的沒有開啟。":
    "At most {max} files can be opened at once; the rest weren't opened.",
  "這個版本的 WebView2 不能交出檔案":
    "This version of WebView2 can't hand over files",
  "沒有 WebView2 的管道": "The WebView2 channel isn't available",
  "設定檔有無法讀取的內容，相關選項已恢復成預設值。":
    "Some settings couldn't be read and were reset to their defaults.",
  "「{name}」已從磁碟刪除或移走。內容仍保留在分頁中，存檔會重新建立檔案。":
    '"{name}" was deleted or moved on disk. Its content is still in the tab; saving will recreate the file.',
  "要重新連線到「{name}」，需要輸入密碼。":
    'Enter the password to reconnect to "{name}".',
  輸入密碼: "Enter Password",
  "「{name}」在上次關閉後被{who}修改過，你也有未存檔的變更。":
    '"{name}" was changed by {who} after it was last closed, and you also have unsaved changes.',
  "「{name}」被{who}修改了，你也有未存檔的變更。":
    '"{name}" was changed by {who}, and you also have unsaved changes.',
  "「{name}」已被{who}更新，已重新載入。":
    '"{name}" was updated by {who} and has been reloaded.',
  "「{name}」已被{who}更新，切換過去可以看到改了哪裡。":
    '"{name}" was updated by {who}. Switch to it to see what changed.',
  "逐段選擇要採用哪個版本，處理完記得存檔。":
    "Choose which version to use for each chunk. Remember to save when you're done.",
  "目前內容和{store}上的版本相同。":
    "The current content is the same as the version on the {store}.",

  // 和 ui/、index.html、editing 共用的詞（放在這裡，其他檔案不再重複）。
  "已複製成新的 Markdown 分頁，修改不會回寫到伺服器":
    "Copied to a new Markdown tab. Changes won't be saved back to the server.",
  指派給我: "Assigned to Me",
  全部狀態: "All States",
  已結束: "Closed",
  進行中: "Active",
  所有類型: "All Types",
  所有專案: "All Projects",
  "搜尋標題、內容或 #編號": "Search titles, content, or #ID",
  "{n} 個符合篩選條件的工作項目": "{n} work items match the filters",
  "{n} 個符合篩選條件的工作項目（只列最近更新的）":
    "{n} work items match the filters (most recently updated only)",
  沒有符合篩選條件的工作項目: "No work items match the filters.",
  人: "Person",
  我建立的: "Created by Me",
  "指派給…": "Assigned to…",
  "建立者是…": "Created by…",
  名字: "Name",
  "輸入名字（部分即可）": "Type a name (partial is fine)",
  所有區域: "All Areas",
  "{a}、{b}": "{a}, {b}",
  "{name} 等 {n} 項": "{name} and others ({n})",
  只選這個: "Only",
  "已選 {n}／{total} 項": "{n} of {total} selected",
  "至少要勾一項；要看全部請勾「全部」":
    'Keep at least one checked. To see everything, check "All".',
  "已經是全部；要只看某一項，按那一項右邊的「只選這個」":
    'Already showing all. To see just one, click "Only" next to it.',
  "全部符合的（{n}）": "All matches ({n})",
  "搜尋…": "Search…",
  "搜尋{label}": "Search {label}",
  收合: "Collapse",
  全部收合: "Collapse All",
  編號由大到小: "Highest ID first",
  "編號由大到小（按一下改成由小到大）":
    "Highest ID first (click for lowest first)",
  "編號由小到大（按一下改成由大到小）":
    "Lowest ID first (click for highest first)",
  全部展開: "Expand All",
  "用 SSH 連線到 Linux 主機…": "Connect to a Linux Host with SSH…",
  "「{name}」的編碼無法辨識（不是 UTF-8 也不是 Big5），畫面上可能有亂碼。為了保護原檔，這個檔案不會自動存檔。":
    "The encoding of \"{name}\" can't be recognized (it isn't UTF-8 or Big5), so the text may look garbled. To protect the original, this file won't be saved automatically.",
  "要覆蓋原檔嗎？": "Overwrite the Original?",
  "「{name}」的編碼無法辨識，畫面上的內容可能有亂碼。存檔會改成 UTF-8 覆蓋原檔，原本的內容就無法還原。建議另存成新檔，保留原檔。":
    "The encoding of \"{name}\" can't be recognized, so the text may look garbled. Saving converts it to UTF-8 and overwrites the original, which can't be restored. Save as a new file to keep the original.",
  仍要覆蓋原檔: "Overwrite Anyway",
  載入這份文件的遠端圖片: "Load Remote Images in This Document",
  // 1.19.0 操作友善
  "連線到遠端資料夾（WebDAV）…": "Connect to Remote Folder (WebDAV)…",
  "連線到遠端資料夾（SSH）…": "Connect to Remote Folder (SSH)…",
  連線到遠端資料夾: "Connect to Remote Folder",
  "說明：快速鍵一覽": "Help: Keyboard Shortcuts",
  "說明：3 分鐘認識 oMarker": "Help: oMarker in 3 Minutes",
  顯示待辦總覽: "Show Tasks",
  顯示標籤: "Show Tags",
  "顯示原始碼控制（Git）": "Show Source Control (Git)",
  存檔: "Save",
  "匯出成 HTML…": "Export as HTML…",
  "匯出成 PDF…": "Export as PDF…",
  "列印／匯出成 PDF…": "Print / Export as PDF…",
  "匯出成 Word（.docx）…": "Export as Word (.docx)…",
  "Git：同步（拉取再推送）": "Git: Sync (Pull, then Push)",
  "要先在設定開啟「啟用 AI 協作」，才能在終端機使用 {name}。":
    "Turn on “Enable AI collaboration” in Settings before using {name} in the terminal.",
  開啟設定: "Open Settings",
  "這台電腦還沒有安裝 {name}。安裝好之後重新開啟 oMarker 就能使用。":
    "{name} isn't installed on this computer. Install it, then reopen oMarker to use it.",
  安裝說明: "Installation Guide",
  "3 分鐘認識 oMarker.md": "oMarker in 3 Minutes.md",
  快速鍵一覽: "Keyboard Shortcuts",
  "編輯區裡按 Tab 是縮排；要用鍵盤離開編輯區，先按 Esc 再按 Tab。所有功能都可以用 {keys} 搜尋。":
    "In the editor, Tab indents; to leave the editor with the keyboard, press Esc and then Tab. Every feature can be found with {keys}.",
  "說明：更新紀錄": "Help: Release Notes",
  "說明：回報問題或建議…": "Help: Report a Problem or Suggestion…",
  "關於 oMarker": "About oMarker",
  "oMarker 更新紀錄.md": "oMarker Release Notes.md",
  "oMarker 更新紀錄": "oMarker Release Notes",
  關閉所有分頁: "Close All Tabs",
  "上傳中…（{n} 個檔案）": "Uploading… ({n} file(s))",
  "已上傳「{name}」": 'Uploaded "{name}"',
  "已上傳 {n} 個檔案": "Uploaded {n} files",
  "已下載到「{path}」": 'Downloaded to "{path}"',
  "標題列：新增按鈕…": "Title Bar: Add Button…",
  "圖示列：自訂…": "Icon Bar: Customize…",
  新增按鈕到標題列: "Add a button to the title bar",
  按右鍵可以調整要顯示的圖示: "Right-click to choose which icons to show",
  "選一個指令，釘到標題列（「☰」的右邊）":
    "Choose a command to pin to the title bar (right of ☰)",
  "標題列最多釘 {n} 個按鈕。": "The title bar holds up to {n} pinned buttons.",
  "已把「{name}」釘到標題列，拖曳可以調整位置。":
    'Pinned "{name}" to the title bar. Drag it to change its position.',
  "Azure DevOps：Wiki": "Azure DevOps: Wiki",
  "已插入「{name}」的連結": 'Inserted a link to "{name}".',
  "Azure DevOps 工作項目": "Azure DevOps work item",
  "{name}・唯讀": "{name} · Read-only",
  回到文件: "Back to Document",
  "回到編輯中的文件（Esc）；工作項目等的分頁留著，點分頁就切換回來":
    "Return to the document you're editing (Esc); the work item tab stays open, click it to switch back",
  最近開啟的檔案: "Recent Files",
  文件工具: "Document Tools",
  開始: "Start",
  "按「開始寫作」就能直接在畫面上打字，或從下面選一個開始":
    'Press "Start Writing" to type right on the page, or pick one below',
  "直接打字就開始寫新文件，或從下面選一個開始":
    "Just start typing to write a new document, or pick one below",
  "在左邊打字就開始寫，這裡會即時顯示排版；或從下面選一個開始":
    "Type on the left to start writing and see the result here, or pick one below",
  "連線 Azure DevOps／TFS…": "Connect to Azure DevOps/TFS…",
  "登入 GitHub…": "Sign In to GitHub…",
  找檔案: "Find a file",
  所有指令: "All commands",
  把檔案拖進視窗就能開啟: "Drop a file on the window to open it",
  "3 分鐘認識 oMarker": "oMarker in 3 Minutes",
  "這一頁沒有標題。": "This page has no headings.",
  這一頁剛有人改過: "Someone Just Edited This Page",
  "{who} {ago}改過「{name}」，可能還在編輯。兩個人同時編輯時，後存檔的人要比較差異、合併修改；可以先聯絡對方。":
    "{who} edited “{name}” {ago} and may still be editing. When two people edit at once, whoever saves second has to compare and merge the changes, so you may want to check with them first.",
  仍要編輯: "Edit Anyway",
  "最後修改：{who}，{ago}。": "Last edited by {who} {ago}.",
  "按 Ctrl+S 存回 Wiki，編完按狀態列的「完成編輯」換回閱讀。編輯中有人存檔時，上方會出現提示。":
    'Press Ctrl+S to save back to the wiki, and "Done Editing" in the status bar to go back to reading. If someone else saves this page while you\'re editing, a notice appears at the top.',
  完成編輯: "Done Editing",
  "結束編輯，在同一個位置換回閱讀（還沒存回的修改會先問要不要存）":
    "Stop editing and go back to reading in the same tab (you'll be asked about changes not yet saved back)",
  我的修改: "My Changes",
  這一頁有新版本: "This page has a newer version",
  "{who} {ago}存了新的內容（在你開始編輯之後）。":
    "{who} saved changes {ago} (after you started editing).",
  "有人在你開始編輯之後存了新的內容。":
    "Someone saved changes after you started editing.",
  "載入最新版，保留我的修改": "Load Latest, Keep My Changes",
  載入最新版: "Load Latest",
  "你的內容和 Wiki 上的最新版相同。":
    "Your content matches the latest version on the wiki.",
  "已載入 Wiki 上的最新版。你的修改保留在上方的「我的修改」，可以複製或插入回去；按 Ctrl+Z 可以回到你原本的內容。":
    "Loaded the latest version from the wiki. Your changes are kept under “My Changes” at the top so you can copy or insert them back; press Ctrl+Z to return to your own content.",
  "已載入 Wiki 上的最新版。": "Loaded the latest version from the wiki.",
  "我的修改（{n} 段）": [
    "My Changes ({n} section)",
    "My Changes ({n} sections)",
  ],
  "{time}載入最新版前保留的。把需要的段落複製或插入回去，再按 Ctrl+S 存回。":
    "Kept before loading the latest version ({time}). Copy or insert the sections you need, then press Ctrl+S to save.",
  複製我的完整版本: "Copy My Full Version",
  在新分頁開啟: "Open in New Tab",
  "{name}（我的版本）.md": "{name} (my version).md",
  "關閉「我的修改」？": "Close “My Changes”?",
  "關閉後就不再保留這份修改（還沒貼回去的內容會不見）。":
    "These changes won't be kept after you close this (anything you haven't put back will be lost).",
  原本: "Original",
  你刪除了: "You deleted",
  改成: "Changed to",
  你新增了: "You added",
  插入到游標處: "Insert at Cursor",
  取代原本這段: "Replace Original",
  "請先處理完目前的比較差異。": "Finish the comparison in progress first.",
  "最新版裡找不到原本這段（可能已經被別人改掉了），請改用「複製」或「插入到游標處」。":
    "Couldn't find the original text in the latest version (someone may have changed it). Use Copy or Insert at Cursor instead.",
  找到原本的位置: "Find Original",
  "最新版裡找不到原本這段（可能已經被別人改掉了）。":
    "Couldn't find the original text in the latest version (someone may have changed it).",
  建立工作項目: "Create Work Item",
  "Azure DevOps：建立工作項目…": "Azure DevOps: Create Work Item…",
  "Azure DevOps：用選取的文字建立工作項目…":
    "Azure DevOps: Create Work Item from Selection…",
  "可以用 Markdown，送出時會轉成格式化的內容":
    "You can use Markdown; it's converted to formatted text when you create the item",
  "例如 1933599（可以不填）": "For example, 1933599 (optional)",
  上層工作項目編號: "Parent Work Item ID",
  "請輸入標題。": "Enter a title.",
  "上層工作項目要填編號（數字）。":
    "Enter the parent work item's ID (a number).",
  "建立中…": "Creating…",
  "已建立 {kind} {id}「{title}」": "Created {kind} {id} “{title}”",
  建立後指派給我: "Assign to me",
  "標題（必填）": "Title (required)",
  插入工作項目連結: "Insert Work Item Link",
  輸入標題關鍵字或編號: "Type title keywords or an ID",
  "插入 Wiki 頁面連結": "Insert Wiki Page Link",
  輸入頁面名稱: "Type a page name",
  "找不到符合的 Wiki 頁面": "No matching wiki pages",
  "插入工作項目連結…": "Insert Work Item Link…",
  "插入 Wiki 頁面連結…": "Insert Wiki Page Link…",
  "選擇一次修改，看那次改了什麼": "Choose a change to see what it changed",
  "這一頁還沒有修改紀錄。": "This page has no history yet.",
  "{who}的修改": "Change by {who}",
  "{who}建立了這一頁": "{who} created this page",
  刪除了: "Deleted",
  新增了: "Added",
  "這次修改沒有改到內容（例如只是改名或搬移）。":
    "This change didn't touch the content (for example, a rename or move).",
  複製這一版的內容: "Copy This Version",
  和目前的內容比較: "Compare with Current",
  "與 {who} {time} 的版本比較": "Compare with the version by {who} ({time})",
  "「採用這一版」會把那一段換回那時的內容，可以用 Ctrl+Z 復原；處理完按 Ctrl+S 存回 Wiki":
    "“Use This Version” puts that section back the way it was then (Ctrl+Z undoes it). Press Ctrl+S to save to the wiki when you're done.",
  "這一版和目前的內容相同。":
    "This version is the same as the current content.",
  "Wiki 頁面的修改紀錄…": "Wiki Page History…",
  "從程式碼儲存庫發佈的 Wiki 要在儲存庫裡新增 Markdown 檔（用 Git 提交）。":
    "For a wiki published from a code repository, add a Markdown file to the repository (commit it with Git).",
  "新頁面會放在「{name}」底下。": "The new page will go under “{name}”.",
  "新頁面會放在 Wiki 的最上層。":
    "The new page will go at the top level of the wiki.",
  "請輸入頁面標題。": "Enter a page title.",
  "頁面標題不能有 /、\\、#。": "Page titles can't contain /, \\, or #.",
  "頁面標題不能以「.」開頭或結尾。": "Page titles can't start or end with “.”.",
  "頁面標題太長了。": "The page title is too long.",
  "已經有同名的頁面了，請換一個名稱":
    "A page with this name already exists. Please choose another name.",
  "已建立 Wiki 頁面「{name}」": "Created wiki page “{name}”",
  "Wiki 只接受 PNG、JPG、GIF、WebP、BMP 圖片，已略過 {n} 張。": [
    "The wiki only accepts PNG, JPG, GIF, WebP, and BMP images. Skipped {n} image.",
    "The wiki only accepts PNG, JPG, GIF, WebP, and BMP images. Skipped {n} images.",
  ],
  "正在上傳圖片到 Wiki…": "Uploading images to the wiki…",
  "已把 {n} 張圖片上傳到 Wiki，存回頁面後別人就看得到": [
    "Uploaded {n} image to the wiki. Others will see it once you save the page.",
    "Uploaded {n} images to the wiki. Others will see them once you save the page.",
  ],
  "已把圖片上傳到 Wiki，存回頁面後別人就看得到":
    "Uploaded the image to the wiki. Others will see it once you save the page.",
  捷徑: "Shortcuts",
  "放到這裡，變成圖示列上的捷徑":
    "Drop here to add a shortcut to the activity bar",
  "左側圖示列最多放 {n} 個捷徑，先移除一些再加。": [
    "The activity bar holds up to {n} shortcut. Remove one first.",
    "The activity bar holds up to {n} shortcuts. Remove some first.",
  ],
  "讀不到工作項目 {id}：{error}。在捷徑上按右鍵可以移除。":
    "Can't load work item {id}: {error}. Right-click the shortcut to remove it.",
  "已把「{name}」放到左側圖示列：點一下開啟，右鍵可以移除。":
    'Added "{name}" to the activity bar. Click to open it; right-click to remove it.',
  "找不到這個 Wiki（可能已經刪除或沒有權限），在捷徑上按右鍵可以移除。":
    "Can't find this wiki (it may have been deleted, or you may not have access). Right-click the shortcut to remove it.",
  放到左側圖示列: "Add to the activity bar",
  從左側圖示列移除: "Remove from the activity bar",
  釘到標題列: "Pin to the title bar",
  從標題列移除: "Remove from the title bar",
  放不下的指令與篩選捷徑: "More pinned commands and filter shortcuts",
  工作項目的篩選: "Work item filters",
  "放到這裡，存成篩選捷徑": "Drop here to save as a filter shortcut",
  存成篩選捷徑: "Save as filter shortcut",
  "釘選常用指令…": "Pin Frequent Commands…",
  釘選常用指令: "Pin Frequent Commands",
  "勾選要放到標題列（「☰」的右邊）的指令。也可以在「☰」選單的項目上按右邊的圖釘。":
    "Check the commands to put on the title bar (right of ☰). You can also click the pin on the right of an item in the ☰ menu.",
  搜尋指令: "Search commands",
  "把「{name}」釘到標題列": 'Pin "{name}" to the title bar',
  "標題列最多放 {n} 個，先取消其他的才能勾":
    "The title bar holds up to {n}; uncheck another one first",
  指令: "Command",
  "標題列（{n}）": "Title bar ({n})",
  已經釘的: "Pinned",
  "已把「{name}」從標題列移除。": 'Removed "{name}" from the title bar.',
  "在 Codex 開啟「{name}」": 'Open "{name}" in Codex',
  "在 Claude Code 開啟「{name}」": 'Open "{name}" in Claude Code',
  "找不到這個檔案：「{name}」可能已經搬走或刪除。":
    'File not found: "{name}" may have been moved or deleted.',
  "「{name}」和底下的 {n} 個子頁面都會從伺服器刪除，大家都看不到了。": [
    '"{name}" and its {n} subpage will be deleted from the server for everyone.',
    '"{name}" and its {n} subpages will be deleted from the server for everyone.',
  ],
  "「{name}」會從伺服器刪除，大家都看不到了。":
    '"{name}" will be deleted from the server for everyone.',
  "正在編輯這些頁面的分頁會保留內容，但不能再存回伺服器。":
    "Tabs editing these pages keep their content but can no longer be saved back to the server.",
  "刪除後只能從 Wiki 儲存庫的修改紀錄找回。":
    "After deletion, it can only be recovered from the wiki repository's history.",
  "刪除 Wiki 頁面？": "Delete wiki page?",
  "刪除工作項目…": "Delete Work Item…",
  "工作項目：刪除目前的工作項目…": "Work Items: Delete Current Work Item…",
  "{kind} {id}「{title}」": '{kind} {id} "{title}"',
  "刪除 {name}？": "Delete {name}?",
  "底下有 1 個子項目（{child}），不會一起刪除，刪除後它會變成沒有上層。":
    "It has 1 child item ({child}). The child won't be deleted and will no longer have a parent.",
  "底下有 {n} 個子項目，不會一起刪除，刪除後它們會變成沒有上層。":
    "It has {n} child items. They won't be deleted and will no longer have a parent.",
  "刪除後會移到 Azure DevOps 的回收筒，可以在網頁版的回收筒還原。":
    "It will be moved to the Azure DevOps Recycle Bin, where you can restore it on the web.",
  "已刪除 {name}，可以在網頁版的回收筒還原":
    "Deleted {name}. You can restore it from the Recycle Bin on the web",
  打開回收筒: "Open Recycle Bin",
  刪除這一頁和子頁面: "Delete page and subpages",
  刪除這一頁: "Delete page",
  "已刪除 Wiki 頁面「{name}」": 'Deleted wiki page "{name}"',
  依上層項目分組: "Group by parent",
  "{kind} {id}：{title}": "{kind} {id}: {title}",
  "已從左側圖示列移除「{name}」": 'Removed "{name}" from the activity bar',
  "移動：{from} → {to}": "Moved: {from} → {to}",
  新增這一頁: "Added this page",
  "新增「{name}」": 'Added "{name}"',
  修改這一頁: "Edited this page",
  "修改「{name}」": 'Edited "{name}"',
  刪除了這一頁: "Deleted this page",
  "刪除了「{name}」": 'Deleted "{name}"',
  快速鍵: "Keyboard shortcuts",
  搜尋指令或快速鍵: "Search commands or keys",
  "按一下快速鍵，就能換成你習慣的按法；搜尋可以找到還沒有快速鍵的指令。":
    "Click a shortcut to change it. Search to find commands that don't have one yet.",
  全部還原成預設: "Reset all to defaults",
  "按下新的組合鍵。Esc 取消，Backspace 拿掉這個快速鍵。":
    "Press the new key combination. Esc cancels, Backspace removes the shortcut.",
  "{keys} 已經是「{title}」的快速鍵。": '{keys} is already used by "{title}".',
  改用在這裡: "Use it here instead",
  "變更「{title}」的快速鍵": 'Change the shortcut for "{title}"',
  "請按下快速鍵…": "Press keys…",
  按一下換成別的按法: "Click to change",
  設定快速鍵: "Set shortcut",
  "還原成預設（{keys}）": "Reset to default ({keys})",
  "還原成預設（沒有快速鍵）": "Reset to default (no shortcut)",
  "找不到符合的指令。": "No matching commands.",
  "{keys} 是複製、貼上、復原等基本按鍵，不能改用。":
    "{keys} is reserved for copy, paste, undo and other basic editing.",
  "{keys} 會跟打字衝突：要搭配 {mods}，或使用 F1～F12 功能鍵。":
    "{keys} would get in the way of typing. Add {mods}, or use a function key (F1–F12).",
  "⌘、⌃ 或 ⌥": "⌘, ⌃ or ⌥",
  "Ctrl 或 Alt": "Ctrl or Alt",
  "全部還原成預設？": "Reset all shortcuts?",
  "自訂過的 {n} 個快速鍵都會改回預設的按法。":
    "{n} customized shortcuts will go back to their defaults.",
  全部還原: "Reset all",
  "查看所有快速鍵，也可以換成你習慣的按法":
    "See every shortcut and change any of them",
  在右邊並排開啟: "Open to the Side",
  關閉並排: "Close Side by Side",
  選一份開著的文件放在右邊: "Pick an open document to show on the right",
  "沒有其他開著的文件；先開一份文件再並排。":
    "No other open documents. Open another document first.",
  "並排編輯：在右邊開啟另一份文件…":
    "Side by Side: Open Another Document on the Right…",
  "並排編輯：把目前的文件移到右邊":
    "Side by Side: Move Current Document to the Right",
  "並排編輯：換到另一邊": "Side by Side: Switch to the Other Side",
  "並排編輯：關閉右邊的文件": "Side by Side: Close the Right Document",
  "視窗太窄，放不下並排的兩份文件。":
    "The window is too narrow to show two documents side by side.",
  "「{name}」已經在左邊了。": '"{name}" is already on the left.',
  "要並排編輯，請先再開一份文件。":
    "Open another document first to edit side by side.",
  "關閉並排（文件留在分頁裡）":
    "Close side by side (the document stays open in its tab)",
  // app/file-format.ts
  繁體中文: "Traditional Chinese",
  日文: "Japanese",
  簡體中文: "Simplified Chinese",
  韓文: "Korean",
  西歐語言: "Western European",
  "{name}（{note}）": "{name} ({note})",
  編碼無法辨識: "Unknown Encoding",
  "要用 {encoding} 重新讀取嗎？": "Reopen with {encoding}?",
  "「{name}」有還沒存檔的修改，重新讀取會丟掉這些修改。":
    '"{name}" has unsaved changes. Reopening discards them.',
  重新讀取: "Reopen",
  "用 {encoding} 讀取時有解讀不了的字（畫面上的 �），這個檔案可能不是這個編碼。":
    "Some bytes couldn't be decoded as {encoding} (shown as �). The file may use a different encoding.",
  "要改存成 UTF-8 嗎？": "Save as UTF-8?",
  "「{name}」是 {encoding} 編碼，存不了這幾個字：{chars}。改存成 UTF-8 就能保留這些字，但只認得 {encoding} 的舊程式開啟時可能會看到亂碼。":
    '"{name}" is {encoding} encoded, which can\'t store these characters: {chars}. Saving as UTF-8 keeps them, but older programs that only read {encoding} may show garbled text.',
  "改存成 UTF-8": "Save as UTF-8",
  用其他編碼重新讀取: "Reopen with Encoding",
  存檔時用的編碼: "Save with Encoding",
  "UTF-8（含 BOM）": "UTF-8 with BOM",
  "CRLF（Windows）": "CRLF (Windows)",
  "LF（macOS、Linux）": "LF (macOS, Linux)",
  "「{name}」是 {encoding} 編碼，存不了「{chars}」，已暫停自動存檔。按 Ctrl+S 存檔時可以改存成 UTF-8。":
    '"{name}" is {encoding} encoded, which can\'t store "{chars}". Auto save is paused. Press Ctrl+S to save it as UTF-8.',
  "專案：{value}": "Project: {value}",
  "本週的 Sprint（每週自動換）":
    "This week's sprint (follows the current sprint)",
  "Sprint：{value}": "Sprint: {value}",
  "建立者是 {name}": "Created by {name}",
  "指派給 {name}": "Assigned to {name}",
  "人：{value}": "People: {value}",
  "區域：{value}": "Area: {value}",
  "類型：{value}": "Type: {value}",
  "狀態：{value}": "State: {value}",
  // 清單是空的時候：目前套用的條件與放寬的按鈕（work-item-conditions.ts、app/work-item-empty-hint.ts）
  "搜尋：{value}": "Search: {value}",
  "目前套用的條件：": "Filters in effect:",
  放寬條件: "Relax the filters",
  "改成所有 Sprint": "Show All Sprints",
  改成全部狀態: "Show All States",
  不限類型: "Any Type",
  不限區域: "Any Area",
  改成所有人: "Show Everyone",
  清掉搜尋文字: "Clear Search Text",
  清除全部篩選條件: "Clear All Filters",
  "標題列上已經有這組篩選（「{name}」）。":
    "This set of filters is already on the title bar (“{name}”).",
  "整理「{name}」": "Manage “{name}”",
  整理捷徑: "Manage shortcuts",
  存好的篩選: "Saved filters",
  把目前的篩選存成捷徑: "Save the current filters as a shortcut",
  工作項目的篩選捷徑: "Work item filter shortcuts",
  "工作項目的篩選捷徑：選一組套用，或把目前的篩選存成捷徑":
    "Work item filter shortcuts: pick a set to apply, or save the current filters as a shortcut",
  "標題列最多放 {n} 組篩選捷徑，先移除一些再加。":
    "The title bar holds at most {n} filter shortcuts. Remove some before adding more.",
  "已把「{name}」的篩選放到標題列：點一下套用，右鍵可以改名、移除。":
    "Put the “{name}” filters on the title bar: click to apply, right-click to rename or remove.",
  "還沒連線到 Azure DevOps，沒辦法開啟這組工作項目的篩選。":
    "Not connected to Azure DevOps, so this set of work item filters can't be opened.",
  "已套用「{name}」的篩選": "Applied the filters of “{name}”",
  "工作項目的篩選：{name}": "Work item filters: {name}",
  捷徑的名稱: "Shortcut Name",
  "圖示上顯示名稱的第一個字，滑鼠移上去看得到完整的名稱。":
    "The icon shows the first letters of the name; hover to see the full name.",
  改名: "Rename",
  "已把「{name}」更新成目前的篩選": "Updated “{name}” to the current filters",
  套用這組篩選: "Apply These Filters",
  更新成目前的篩選: "Update to Current Filters",
  "改名…": "Rename…",
  "拖到標題列，把目前的篩選變成捷徑":
    "Drag to the title bar to turn the current filters into a shortcut",
  "上一層（{name}）": "Up ({name})",
  "只列出前 {n} 個項目（資料夾裡還有更多）":
    "Showing the first {n} items (the folder has more)",
  "{n} 個項目": "{n} items",
  "這個資料夾是空的。": "This folder is empty.",
  修改日期: "Modified",
  大小: "Size",
  資料夾的內容: "Folder Contents",
  // ZIP 壓縮檔的內容清單（app/zip-view.ts、zip-list.ts）。
  壓縮檔: "Archive",
  壓縮檔的內容: "Archive Contents",
  壓縮檔裡的檔案: "File in Archive",
  "共 {n} 個檔案": ["{n} file in total", "{n} files in total"],
  "全部解壓縮到資料夾…": "Extract All to Folder…",
  "把壓縮檔另存到電腦…": "Save the Archive to Computer…",
  "另存到電腦…": "Save to Computer…",
  另存: "Save",
  按一下看裡面的檔案: "Click to see the files inside",
  "不能在 oMarker 裡直接看，只能另存到電腦":
    "Can't be viewed in oMarker; it can only be saved to your computer",
  "「{name}」不能在 oMarker 裡直接看，只能另存到電腦。":
    '"{name}" can\'t be viewed in oMarker; it can only be saved to your computer.',
  "「{name}」超過 2 MB，不直接顯示；可以另存到電腦再開啟。":
    '"{name}" is larger than 2 MB, so it isn\'t shown here. Save it to your computer to open it.',
  "壓縮檔裡的壓縮檔最多看到第 {n} 層；「{name}」請另存到電腦再開啟。":
    'Archives inside archives can be opened up to {n} levels deep. Save "{name}" to your computer to open it.',
  "「{name}」裡的檔案": 'Files in "{name}"',
  "壓縮檔裡的檔案不能插入成連結。":
    "Files inside an archive can't be inserted as links.",
  "正在解開「{name}」…": 'Extracting "{name}"…',
  "選好資料夾之後開始解壓縮「{name}」，完成時會在這裡通知。":
    "Extraction of \"{name}\" starts once you choose a folder. You'll be notified here when it's done.",
  "這個壓縮檔已經關閉了，請重新開啟。":
    "This archive is no longer open. Open it again.",
  "這個壓縮檔是空的。": "This archive is empty.",
  "另外有 {n} 個項目沒有列出（路徑不安全，或是符號連結）。": [
    "{n} more item isn't listed (unsafe path or symbolic link).",
    "{n} more items aren't listed (unsafe paths or symbolic links).",
  ],
  "已解壓縮 {n} 個檔案到 {folder}": [
    "Extracted {n} file to {folder}",
    "Extracted {n} files to {folder}",
  ],
  "中途停下來了：{reason}": "Stopped partway: {reason}",
  "有 {n} 個檔案沒有解出來（例如「{path}」：{reason}）": [
    '{n} file wasn\'t extracted ("{path}": {reason})',
    '{n} files weren\'t extracted (for example "{path}": {reason})',
  ],
  "有 {n} 個檔案沒有解出來": [
    "{n} file wasn't extracted",
    "{n} files weren't extracted",
  ],
  "{n} 個項目的路徑不安全或是符號連結，沒有解": [
    "{n} item was skipped (unsafe path or symbolic link)",
    "{n} items were skipped (unsafe paths or symbolic links)",
  ],
  沒辦法顯示這個壓縮檔的內容: "Can't show what's inside this archive",
  "只顯示前 {rows} 列、{cols} 欄；完整內容請另存到電腦再開啟。":
    "Showing only the first {rows} rows and {cols} columns. Save the file to your computer to see everything.",
  "沒辦法在 oMarker 裡顯示「{name}」：{error}。可以另存到電腦再開啟。":
    'Couldn\'t show "{name}" in oMarker: {error}. You can save it to your computer and open it there.',
  "資料夾不能插入成連結。": "A folder can't be inserted as a link.",
  我的成員: "My Members",
  "常看的幾個人放在這裡，之後在「人」的選單直接選，不用每次打名字。名字只要打一部分（例如姓名或帳號的一段），全部專案共用這一份。要改名字直接在名單裡改，按 Enter 或點別的地方就存好。":
    "Keep the people you follow here, then pick them from the People menu instead of typing a name each time. Part of a name is enough (a piece of the name or account); the list is shared by all projects. To rename someone, edit the name in the list; Enter or clicking elsewhere saves it.",
  "輸入名字後按 Enter 加入": "Type a name and press Enter to add",
  成員的名字: "Member Name",
  加入: "Add",
  "{n} 位成員": "{n} members",
  "還沒有成員。": "No members yet.",
  "「{name}」已經在名單裡。": "“{name}” is already on the list.",
  "最多 {n} 位成員，先移除一些再加。":
    "At most {n} members; remove some before adding more.",
  "我的成員（{names}）": "My members ({names})",
  "我的成員（{n} 人）": "My Members ({n})",
  全部成員: "All Members",
  "{n} 人": "{n} people",
  其他人: "Other People",
  "新增、修改、移除成員…": "Add, Edit, or Remove Members…",
  "修改「{name}」的名字": "Rename “{name}”",
  "已經把「{from}」改成「{to}」。": "Renamed “{from}” to “{to}”.",
  "建立我的成員…": "Set Up My Members…",
  在檔案總管開啟: "Open in File Explorer",
  "讀不到這個資料夾：{error}": "Couldn't read this folder: {error}",

  // 通知鈴鐺與目標日期的提醒（app/notifications.ts、due-reminders.ts）
  通知: "Notifications",
  "{label}：{n} 則沒看過": "{label}: {n} unread",
  "{title}（沒看過）": "{title} (unread)",
  "目標日期 {date}": "Target date {date}",
  不再提醒: "Don't remind",
  "不再提醒這一張（目標日期改了才會再提醒）":
    "Stop reminding me about this item (until its target date changes)",
  新指派給你: "Newly assigned to you",
  有更新: "Updated",
  被別人改了: "Changed by someone else",
  "新指派給你，之後有更新（{n} 次）": [
    "Newly assigned to you, updated {n} time since",
    "Newly assigned to you, updated {n} times since",
  ],
  "有更新（{n} 次）": ["Updated {n} time", "Updated {n} times"],
  "被別人改了（{n} 次）": [
    "Changed by someone else {n} time",
    "Changed by someone else {n} times",
  ],
  "再顯示 {n} 項": ["Show {n} more", "Show {n} more"],
  收起: "Show less",
  全部標示為已讀: "Mark All as Read",
  今天到期: "Due today",
  已過期: "Overdue",
  明天到期: "Due tomorrow",
  新指派或有更新: "Newly assigned or updated",
  "開著的 Wiki 頁面被改了": "Open Wiki pages that changed",
  "通知都關掉了；可以在下面的「通知設定…」打開":
    'Notifications are turned off. Turn them on in "Notification Settings…" below.',
  目前沒有通知: "No notifications",
  "通知設定…": "Notification Settings…",
  "通知：打開通知清單": "Notifications: Open the Notification List",
  "過期 {n} 天": ["{n} day overdue", "{n} days overdue"],
  "今天 {time} 到期": "Due today at {time}",
  "明天 {time} 到期": "Due tomorrow at {time}",
  "{n} 天後到期": ["Due in {n} day", "Due in {n} days"],
  "{time}（預設）": "{time} (default)",
  目標日期到了提醒我: "Remind me when a target date arrives",
  "指派給你、還沒結束的工作項目，目標日期（Target Date）當天提醒；已過期的每天提醒一次。列在標題列的鈴鐺裡，也跳出 Windows 通知（好幾個合成一則）":
    "For open work items assigned to you: a reminder on the Target Date, and once a day while overdue. They're listed under the bell in the title bar and shown as a Windows notification (several items are combined into one).",
  每天幾點之後提醒: "Remind me each day after",
  "過了這個時間才發當天的提醒；oMarker 比較晚才開的話，開了之後第一次檢查時發":
    "The day's reminder is sent after this time. If oMarker is opened later, it's sent at the first check after opening.",
  提前幾個工作天開始提醒: "Start reminding this many working days ahead",
  "從到期前這麼多個工作天起列在鈴鐺裡，每天提醒一次，直到到期。例如選「1 個工作天」，週一到期的從週五開始提醒（工作天只看週一到週五，不含假日）":
    "From this many working days before the target date, the item is listed under the bell and you're reminded once a day until it's due. For example, with \"1 working day\", items due Monday are announced from Friday (working days are Monday to Friday; holidays aren't considered).",
  不提前: "On the day only",
  "1 個工作天（預設）": "1 working day (default)",
  "{n} 個工作天": "{n} working days",
  "有時刻的，提前多久再提醒一次":
    "For items with a time, remind me again this long before",
  "目標日期有填時刻的，到期前這麼久再跳一次通知（可能晚幾分鐘）。例如 22:00 的部署要在下班前核完：選「5 小時」就在 17:00 提醒":
    'Items whose target date includes a time get another notification this long before they\'re due (it may arrive a few minutes late). For example, to approve a 22:00 deployment before you leave work, choose "5 h" to be reminded at 17:00.',
  不提醒: "Don't remind",
  "{n} 分鐘": "{n} min",
  "1 小時（預設）": "1 h (default)",
  到期前的提醒讓工作列圖示閃一下:
    "Flash the taskbar icon for the reminder before the due time",
  "上面那一次提醒發出時，oMarker 不在最前面就讓工作列上的圖示閃幾下、亮著，點開視窗就停；每天早上那一次不閃":
    "When the reminder above is sent and oMarker isn't in front, its taskbar icon flashes a few times and stays highlighted until you open the window. The daily morning reminder doesn't flash.",
  即將到期: "Due soon",
  "Wiki 頁面被改了": "Wiki pages changed",
  連不上伺服器: "Couldn't reach the server",
  "查不到到期的工作項目：{error}": "Couldn't check for due work items: {error}",
  // app/teams-notify.ts
  "{kind} {id}「{title}」已完成。": '{kind} {id} "{title}" is done.',
  "{kind} {id}「{title}」目前的狀態是 {state}。":
    '{kind} {id} "{title}" is now {state}.',
  "正在找{name}的 Teams 帳號…": "Looking up {name} in Teams…",
  "找不到{name}的信箱：訊息已經複製，在 Teams 找到對方後貼上。":
    "Couldn't find an email address for {name}. The message is copied; find them in Teams and paste it.",
  "找不到{name}的信箱。": "Couldn't find an email address for {name}.",
  "打開 Teams": "Open Teams",
  "{name}（{roles}）": "{name} ({roles})",
  "在 Teams 通知{name}": "Tell {name} in Teams",
  "在 Teams 通知": "Tell in Teams",
  "在 Teams 跟對方開對話，訊息已經寫好":
    "Open a Teams chat with a message ready to send",
};
