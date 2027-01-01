bump: patch
section: 修正

- 助理判斷內容是不是來自 Azure DevOps 更完整：儲存庫的每一個遠端都看（不只 origin），專案底下的另一份儲存庫、用「下載 Wiki」存下來的資料夾也認得出來，這些內容不會送給 Claude API。問整個專案時自動略過它們，其他的照樣可以問。
