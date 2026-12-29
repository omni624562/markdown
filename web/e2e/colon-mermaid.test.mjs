/**
 * Azure DevOps Wiki 的 `::: mermaid` … `:::`（本機的 Markdown 檔、從 Wiki 的儲存庫複製下來的頁面）在預覽裡也畫成圖，
 * 裡面有空行、縮排的內容也在同一張圖裡；沒有結尾的照原樣顯示成文字。先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { open, setText } from "./helpers.mjs";

const DOC = [
  "# 架構",
  "",
  "::: mermaid",
  "graph TB",
  '  apps["外網 App"]',
  '  waf["防火牆"]',
  "",
  '    subgraph lb["負載平衡器"]',
  '        vip1["入口 1"]',
  "    end",
  "",
  "    apps --> waf --> vip1",
  ":::",
  "",
  "中間的文字",
  "",
  ":::Mermaid",
  "pie",
  '  "甲" : 3',
  '  "乙" : 5',
  ":::",
  "",
].join("\n");

test("::: mermaid 畫成圖：有空行、縮排的內容在同一張圖裡，不會變成文字和程式碼", async () => {
  const { page, context, errors } = await open();
  await setText(page, DOC);
  await page.click('button[data-view="split"]');
  await page.waitForFunction(() => document.querySelectorAll("#preview figure.mermaid-diagram > svg").length === 2, null, { timeout: 30000 });
  const first = await page.locator("#preview figure.mermaid-diagram > svg").first().textContent();
  for (const label of ["外網 App", "防火牆", "負載平衡器", "入口 1"]) assert.ok(first.includes(label), label);
  const text = await page.locator("#preview").innerText();
  assert.doesNotMatch(text, /:::|graph TB|subgraph/);
  assert.match(text, /中間的文字/);
  assert.equal(await page.locator("#preview pre").count(), 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test("沒有結尾的 ::: mermaid、其他的 ::: 區塊：照原樣是文字", async () => {
  const { page, context, errors } = await open();
  await setText(page, "::: note\n提醒\n:::\n\n::: mermaid\ngraph TB\n");
  await page.click('button[data-view="split"]');
  await page.locator("#preview").getByText("提醒").waitFor();
  await page.waitForTimeout(500);
  assert.equal(await page.locator("#preview figure.mermaid-diagram").count(), 0);
  assert.match(await page.locator("#preview").innerText(), /::: mermaid/);
  assert.deepEqual(errors, []);
  await context.close();
});
