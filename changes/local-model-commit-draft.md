bump: patch
section: 修正

- 原始碼控制的「AI 草擬」：用地端模型、而且設定允許它讀 Azure DevOps 的內容時，Azure DevOps 的儲存庫也可以草擬提交說明（以前一律被擋）；還沒允許時說明原因，可以直接打開設定。內容仍然不會送給 Claude API。
- 「AI 草擬」用地端模型時不再要求輸入 Claude API 金鑰。
