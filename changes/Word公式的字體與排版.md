bump: patch
section: 修正

- 匯出成 Word 的公式：`\mathbb{R}`、`\mathbf{v}`、`\mathcal{L}` 這類指定字體的字不再變回普通的字；分段函數（`cases`）左邊的大括號會包住每一列；對齊的多行算式（`aligned`）在等號對齊；有編號的公式（`\tag`）不再變成一格一格的表格；顏色（`\color`）、刪除線（`\cancel`）、外框（`\boxed`）、上下的橫線與大括號都會保留。同一行有好幾對 `\bigl( … \bigr)` 時也各自成對。
