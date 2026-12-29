bump: patch
section: 修正

- AI 協作（終端機裡的 Claude Code／Codex）讀不到編輯中的 Wiki 頁面與工作項目的文字檔附件：不同步內容、分頁清單裡也不列出，「傳送選取範圍」與快速動作會說明這是 Azure DevOps 的內容、不會送給 AI（和助理對 Claude API 的規則一樣）。
- 助理送出前再確認一次目前這一頁能不能送（等專案筆記的時候切到 Wiki 頁面，不會把它送出去）。
