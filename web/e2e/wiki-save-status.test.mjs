/**
 * 編輯中的 Wiki 頁面存回伺服器之後：狀態列不再寫「尚未存回 Wiki」（以前一直留著，按它又會再存一次），
 * 畫面上看得到「已存回」的訊息。用假的原生端（見 helpers.mjs）。先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { calls, open } from "./helpers.mjs";

const WIKI = {
  id: "w1", name: "Contoso.wiki", project: "Contoso", projectId: "p1", code: false, repositoryId: "r1", mappedPath: "/", version: "wikiMaster",
  webUrl: "https://ado.test/c/Contoso/_wiki/wikis/Contoso.wiki",
};
const desktop = {
  ado_account: { url: "https://ado.test/c", name: "王小明" },
  ado_wikis: [[WIKI]],
  ado_wiki_pages: [[{ path: "/規格", id: 2, children: [] }]],
  ado_wiki_page: { content: "# 規格\n\n第一段。\n", webUrl: null, etag: '"1"' },
  ado_wiki_page_info: null,
  ado_wiki_save: { status: "saved", etag: '"2"' },
};
const saves = async (page) => (await calls(page)).filter((c) => c.cmd === "ado_wiki_save").length;

test("Wiki 頁面存好之後：狀態列的「尚未存回 Wiki」收起來，顯示「已存回」；再改才又出現", async () => {
  const { page, context, errors } = await open({ desktop });
  await page.click("#side-tab-wiki");
  await page.locator('#wiki-host .wiki-page[data-path="/規格"]').click();
  await page.locator(".issue-actions .btn-primary", { hasText: "編輯" }).click();
  await page.locator("#tab-bar .tab-name", { hasText: "規格.md" }).waitFor();
  await page.locator(".cm-content").first().click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("\n我新增的一段。");
  const label = page.locator(".save-state-label");
  await page.waitForFunction(() => document.querySelector(".save-state-label")?.textContent.startsWith("尚未存回 Wiki"));
  assert.equal(await label.isVisible(), true);

  await page.keyboard.press("Control+S");
  await page.locator(".toast", { hasText: "已存回 Wiki 頁面「規格」" }).waitFor();
  assert.equal(await saves(page), 1);
  assert.equal(await label.isVisible(), false, "存好之後不再顯示「尚未存回 Wiki」");
  assert.equal(await page.locator("#tab-bar .tab[aria-selected='true'] .tab-dirty:visible, #tab-bar .tab-item[aria-selected='true'].dirty").count(), 0);
  // 自動保存草稿的時間過了也一樣。
  await page.waitForTimeout(2500);
  assert.equal(await label.isVisible(), false);

  // 再改：又是還沒存回。
  await page.keyboard.type("再一句。");
  await page.waitForFunction(() => document.querySelector(".save-state-label")?.textContent.startsWith("尚未存回 Wiki"));
  assert.equal(await label.isVisible(), true);
  assert.deepEqual(errors, []);
  await context.close();
});
