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

test("即時預覽也畫出 ::: mermaid：游標在裡面時顯示原始碼（下面是圖），裡面的字不檢查拼字", async () => {
  const { page, context, errors } = await open();
  await setText(page, `${DOC}\nA speling mistake.\n`.replace('waf["防火牆"]', 'wafx["防火牆"]').replace("apps --> waf -->", "apps --> wafx -->"));
  await page.click('.statusbar [data-view="live"]');
  const drawn = page.locator(".cm-content .cm-lp-mermaid .cm-lp-diagram > svg");
  await page.waitForFunction(() => document.querySelectorAll(".cm-content .cm-lp-mermaid .cm-lp-diagram > svg").length === 2, null, { timeout: 30000 });
  assert.ok((await drawn.first().textContent()).includes("負載平衡器"));
  // 圖取代了整個區塊：看不到原始碼，中間的文字還在。
  const shown = await page.locator(".cm-content").innerText();
  assert.doesNotMatch(shown, /:::|graph TB|subgraph/);
  assert.match(shown, /中間的文字/);
  // 拼字檢查：外面拼錯的字有底線，流程圖裡的名稱沒有。
  await page.locator(".cm-content .cm-lintRange").first().waitFor({ timeout: 20000 });
  const marked = await page.locator(".cm-content .cm-lintRange").allInnerTexts();
  assert.deepEqual(marked, ["speling"]);
  // 按圖上的「編輯原始碼」：顯示原始碼，圖在下面。
  await page.locator(".cm-content .cm-lp-mermaid").first().hover();
  await page.locator(".cm-content .cm-lp-mermaid .cm-lp-diagram-edit").first().click();
  await page.locator(".cm-content .cm-lp-mermaid-editing .cm-lp-diagram > svg").waitFor({ timeout: 30000 });
  assert.match(await page.locator(".cm-content").innerText(), /::: mermaid\n\s*graph TB/);
  assert.deepEqual(errors, []);
  await context.close();
});
