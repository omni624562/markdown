bump: patch
section: 修正

- 提交到 Azure DevOps 以外的儲存庫時，不再自動用 Azure DevOps 的姓名與帳號。沒有登入 GitHub、也沒有設定過 Git 的名字時，提交前會請你輸入名字與 Email（只記在這個儲存庫）。
- 自動同步：每個儲存庫第一次會先說明要推送到哪個網址，按「開始同步」才會開始；遠端換了網址會重新問。
