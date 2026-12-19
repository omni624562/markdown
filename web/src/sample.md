[✎ 編輯這份](#do:edit)

# 3 分鐘認識 oMarker

邊看邊試：每一段最後的按鈕按了就做。看完可以直接關掉，之後在「☰ → 說明 → 開始使用」再打開。

## 寫作與檢視

- 底部可以切換四種檢視：**即時預覽**（邊寫邊看排版，游標所在的那一行顯示原始碼）、**分割**（左邊原始碼、右邊預覽，一起捲動）、**原始碼**、**預覽**
- 在空白行輸入 `/` 插入表格、圖片、待辦清單、公式、流程圖、日期……
- 選取文字會出現格式按鈕；粗體 <kbd>Ctrl</kbd>+<kbd>B</kbd>、斜體 <kbd>Ctrl</kbd>+<kbd>I</kbd>、連結 <kbd>Ctrl</kbd>+<kbd>K</kbd>
- 直接貼上截圖，圖片存到文件旁邊的 `assets` 資料夾

[▶ 切到分割檢視](#do:view-split) [▶ 開一份新文件](#do:new)

## 找到所有功能

- **指令面板** <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>P</kbd>：用名稱找到所有功能，例如輸入「匯出」「Git」「SSH」；標題列的搜尋框也能用
- 常用的指令可以釘在標題列（📌），一鍵就到
- 左上角的「☰」分成七類：專案、Git、匯入與匯出、編輯與工具、AI 與終端機、外觀、說明
- **快速鍵一覽** <kbd>F1</kbd>

[▶ 打開指令面板](#do:palette) [▶ 看快速鍵一覽](#do:show-shortcuts)

<!-- if:desktop -->
## 專案與檔案

- 「開啟資料夾」後左邊出現檔案樹；每個資料夾是一個專案，各自記住開過的分頁
- <kbd>Ctrl</kbd>+<kbd>P</kbd> 快速開啟檔案，<kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>F</kbd> 搜尋整個資料夾
- Word、Excel、PowerPoint、PDF、Outlook 郵件、ZIP 都在分頁裡直接看
- 也能編輯 NAS（WebDAV）或 Linux 主機（SSH）上的資料夾

[▶ 開啟資料夾…](#do:open-folder)

<!-- end -->
## 存檔與匯出

- 存過的檔案會自動存檔，每次存檔都留下歷史，可以比較與還原
- 資料夾是 Git 儲存庫時，<kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>G</kbd> 提交與同步
- 匯出成 PDF、Word（.docx）、HTML，預設存在原稿旁邊；也可以用簡報模式播放

[▶ 匯出 PDF…](#do:export-pdf)

<!-- if:desktop -->
## 每天的小工具

- <kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>D</kbd> 打開今天的筆記：照範本建立，指派給你的工作項目會列成待辦
- 專注模式：只留下正在寫的段落
- 檢查兩國用語、錯字與標點，簡體一鍵轉成繁體
- 常寫的格式存成範本，新增文件時直接套用

[▶ 打開今天的筆記](#do:daily-note)

<!-- end -->
<!-- if:ado -->
## 團隊協作（Azure DevOps）

- 左邊的圖示列看**工作項目**：說明與討論都用 Markdown 寫，輸入 `@` 提到同事、`#` 連到其他工作項目
- 🔔 有新的指派或更新會通知（也會跳出 Windows 通知）；要提醒同事時可以「在 Teams 通知」
- **Wiki** 直接編輯、比較版本，也能存一份離線看

[▶ 打開指派給我的工作項目](#do:workitems) [▶ 打開 Wiki](#do:wiki)

<!-- end -->
<!-- if:no-ado -->
## 團隊協作（Azure DevOps）

連上公司的 Azure DevOps 之後，工作項目、Wiki 都能在 oMarker 裡看與編輯，不用切到瀏覽器。 [▶ 連上 Azure DevOps…](#do:ado)

<!-- end -->
<!-- if:desktop -->
## AI

- **AI 協作**：在下方的終端機用 Claude Code 或 Codex；AI 改文件時逐段標示差異，由你決定要不要套用
- **助理** <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>L</kbd>：右側的對話，問問題、摘要、改寫、翻譯
- 公司電腦請先確認公司的規定再開啟

[▶ AI 協作設定…](#do:ai-settings)

<!-- end -->
<details>
<summary>支援的語法（點一下展開）</summary>

- [x] 表格、刪除線（~~像這樣~~）、自動連結：https://example.com
- [x] 待辦清單、註腳、`[[其他文件]]` 連結、`#標籤`
- [x] 數學公式：$E = mc^2$
- [x] 流程圖（Mermaid）

| 功能 | Windows／Linux | macOS |
| --- | --- | --- |
| 指令面板 | `Ctrl+Shift+P` | `⌘⇧P` |
| 快速開啟檔案 | `Ctrl+P` | `⌘P` |
| 存檔 | `Ctrl+S` | `⌘S` |
| 尋找與取代 | `Ctrl+F` | `⌘F` |

> [!TIP]
> 中文緊接著**粗體**也能正確辨識，不需要在星號前後補空白。

```mermaid
graph LR
  寫作 --> 預覽 --> 匯出
```

</details>
