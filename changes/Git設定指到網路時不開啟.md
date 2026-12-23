bump: patch

- **開啟別人給的資料夾時，不會照著裡面的 Git 設定連到網路上的位置**：以前設計過的 `.git` 可以讓 oMarker 在列出檔案、讀 Git 狀態時連到別人的伺服器，送出 Windows 登入的雜湊值。現在遇到時不使用那個儲存庫，並說明原因。
- 檔案樹只照 `.gitignore` 隱藏檔案，不再看 `.git/info/exclude`。
