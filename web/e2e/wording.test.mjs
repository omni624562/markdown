/**
 * 同一個東西只有一種說法：工作項目的 Sprint 不叫「反覆項目」；工作項目的分頁狀態列不標「唯讀」（欄位、說明、留言都能改），
 * 右側欄那一頁叫「修改紀錄」；Wiki 的編輯分頁關閉時問的是「存回 Wiki」。
 * 用假的原生端（見 helpers.mjs）。先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { open } from "./helpers.mjs";

const ITEM = {
  id: 4218, title: "登入頁在窄螢幕跑版", state: "Active", kind: "Bug", project: "產品", assignedTo: "王小明", createdBy: "李大同",
  created: "2026-12-01T02:00:00Z", changed: "2026-12-02T08:00:00Z", priority: 2, area: "產品\\前端", iteration: "產品\\Sprint 48",
  tags: [], description: "<p>說明</p>", details: null, rev: 3, relations: [], attachments: [], comments: [], webUrl: "https://ado.test/c/產品/_workitems/edit/4218",
};
const WIKI = { id: "w1", name: "Contoso.wiki", project: "Contoso", projectId: "p1", code: false, repositoryId: "r1", mappedPath: "/", version: "wikiMaster", webUrl: "https://ado.test/c/Contoso/_wiki/wikis/Contoso.wiki" };
const desktop = {
  ado_account: { url: "https://ado.test/c", name: "王小明" },
  load_settings: JSON.stringify({ autoSave: false }),
  ado_work_items: [[ITEM]],
  ado_work_item: ITEM,
  ado_work_item_rev: 3,
  ado_wikis: [[WIKI]],
  ado_wiki_pages: [[{ path: "/規格", id: 2, children: [] }]],
  ado_wiki_page: { content: "# 規格\n\n內容。\n", webUrl: null, etag: '"1"' },
  ado_wiki_page_info: null,
};

test("工作項目：小標籤的提示寫 Sprint；狀態列不標「唯讀」；右側欄的分頁叫「修改紀錄」，回到文件叫「歷史」", async () => {
  const { page, context, errors } = await open({ desktop });
  await page.keyboard.press("Control+P");
  await page.locator("dialog[open] input").first().fill("#4218");
  await page.locator("dialog[open] [role=option]").first().waitFor();
  await page.keyboard.press("Enter");
  await page.locator(".issue-body").first().waitFor();
  await page.locator(".ado-hero h1").waitFor();
  const shown = await page.locator(".issue-body").first().evaluate((el) => el.innerText + "\n" + [...el.querySelectorAll("[title], [aria-label]")].map((x) => `${x.title} ${x.getAttribute("aria-label") ?? ""}`).join("\n"));
  assert.match(shown, /Sprint 48/);
  assert.doesNotMatch(shown, /反覆項目/);
  assert.equal(await page.locator("#status-view .status-view-label").textContent(), "Azure DevOps 工作項目");
  const tab = page.locator('.right-tab[data-tab="history"] .right-tab-label');
  assert.equal(await tab.textContent(), "修改紀錄");
  await page.keyboard.press("Control+N");
  await page.waitForFunction(() => document.querySelector('.right-tab[data-tab="history"] .right-tab-label')?.textContent === "歷史");
  assert.deepEqual(errors, []);
  await context.close();
});

test("Wiki 的編輯分頁有修改時關閉：問「要存回 Wiki 嗎？」，按鈕是「存回 Wiki」", async () => {
  const { page, context, errors } = await open({ desktop });
  await page.click("#side-tab-wiki");
  await page.locator('#wiki-host .wiki-page[data-path="/規格"]').click();
  await page.locator(".issue-body h1").first().waitFor();
  await page.locator(".issue-actions .btn-primary", { hasText: "編輯" }).click();
  await page.locator("#tab-bar .tab-name", { hasText: "規格.md" }).waitFor();
  await page.locator(".cm-content").first().click();
  await page.keyboard.type("新的一行");
  await page.keyboard.press("Control+W");
  const ask = page.locator("dialog[open].choice");
  await ask.waitFor();
  assert.equal(await ask.locator("h2").textContent(), "要存回 Wiki 嗎？");
  assert.match(await ask.innerText(), /有尚未存回 Wiki 的變更。/);
  assert.deepEqual(await ask.locator("button").allTextContents(), ["存回 Wiki", "不存檔", "取消"]);
  await page.keyboard.press("Escape");
  assert.deepEqual(errors, []);
  await context.close();
});
