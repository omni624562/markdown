/**
 * Wiki 的幾個小地方：樹狀目錄每一列不多佔 Tab 的位置、搜尋只找了一部分時講清楚、移到右側後直接看得到、
 * 搬移對話框的「放在」是往內縮的樹、插入連結寫出插到哪一份文件且不弄壞標題、新增頁面寫出是哪一個 Wiki、
 * 沒有內容的頁面列出子頁面、「反向連結」那一頁可以直接查。
 * 用假的原生端（見 helpers.mjs）。先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { open, setText } from "./helpers.mjs";

const WIKI = { id: "w1", name: "Contoso.wiki", project: "Contoso", projectId: "p1", code: false, repositoryId: "r1", mappedPath: "/", version: "wikiMaster", webUrl: "https://ado.test/c/Contoso/_wiki/wikis/Contoso.wiki" };
const PAGES = [
  { path: "/產品", id: 1, children: [{ path: "/產品/規格", id: 2, children: [{ path: "/產品/規格/登入 API", id: 3, children: [] }] }, { path: "/產品/會議紀錄", id: 4, children: [] }] },
  { path: "/文件", id: 5, children: [{ path: "/文件/安裝說明", id: 6, children: [] }] },
  { path: "/首頁", id: 7, children: [] },
];
const desktop = {
  ado_account: { url: "https://ado.test/c", name: "王小明" },
  ado_wikis: [[WIKI]],
  ado_wiki_pages: [PAGES],
  ado_wiki_page: { $by: "path", values: { "/產品": { content: "", webUrl: null, etag: '"1"' }, "/首頁": { content: "# 首頁\n\n歡迎。\n", webUrl: "https://ado.test/c/Contoso/_wiki/wikis/Contoso.wiki/7/首頁", etag: '"2"' } } },
  ado_wiki_page_info: null,
  ado_wiki_page_etag: '"1"',
};
const row = (path) => `#wiki-host .wiki-page[data-path="${path}"]`;

test("樹狀目錄：每一列的小按鈕不多佔 Tab 的位置（只有目前那一列的可以用 Tab 移到）", async () => {
  const { page, context, errors } = await open({ desktop });
  await page.click("#side-tab-wiki");
  await page.locator(row("/首頁")).waitFor();
  const stops = () =>
    page.evaluate(() => [...document.querySelectorAll("#wiki-host .wiki-list button, #wiki-host [role=tree] button")].filter((b) => b.tabIndex >= 0 && !b.disabled).map((b) => b.closest(".wiki-row")?.querySelector(".wiki-page")?.dataset.path));
  assert.deepEqual([...new Set(await stops())], ["/產品"], "只有第一列在 Tab 順序裡");
  await page.locator(row("/首頁")).focus();
  assert.deepEqual([...new Set(await stops())], ["/首頁"], "焦點移到哪一列，就換成那一列");
  assert.ok((await stops()).length <= 4, "一列最多四站（頁面、新增子頁面、下載、釘選）");
  assert.deepEqual(errors, []);
  await context.close();
});

test("搜尋只找了目前的範圍而別處還有：講清楚，可以直接找整個 Wiki", async () => {
  const { page, context, errors } = await open({ desktop });
  await page.click("#side-tab-wiki");
  await page.locator(row("/產品")).click({ button: "right" });
  await page.locator('[id^="wiki-menu-"][id$="-popover"]').getByRole("menuitem", { name: "只看這裡" }).click();
  await page.locator(row("/產品/規格")).waitFor();
  await page.fill("#wiki-host .workitems-search", "安裝");
  const status = page.locator("#wiki-host .wiki-group-status");
  await status.filter({ hasText: "目前的範圍裡找不到符合的頁面" }).waitFor();
  await status.getByRole("button", { name: "找整個 Wiki（1 頁）" }).click();
  await page.locator(row("/文件/安裝說明")).waitFor();
  assert.match(await status.textContent(), /^找到 1 頁/);
  // 沒有限制範圍時照舊。
  await page.fill("#wiki-host .workitems-search", "沒有這一頁");
  await status.filter({ hasText: "找不到符合的頁面" }).waitFor();
  assert.equal(await status.locator("button").count(), 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test("移到右側：右側欄直接顯示 Wiki 那一頁（樹狀目錄看得到）", async () => {
  const { page, context, errors } = await open({ desktop });
  await page.click("#side-tab-wiki");
  await page.locator(row("/首頁")).waitFor();
  await page.locator("#wiki-dock").click();
  await page.locator('#outline-right .wiki-page[data-path="/首頁"]').waitFor({ state: "visible" });
  assert.equal(await page.locator("#outline-right .right-tab[aria-selected=true]").getAttribute("data-tab"), "wiki");
  assert.deepEqual(errors, []);
  await context.close();
});

test("改名或搬移的「放在」：選單照樹狀往內縮、只寫名稱，不會和視窗一樣寬；打字跳到名稱相符的頁面", async () => {
  const { page, context, errors } = await open({ desktop: { ...desktop, ado_wiki_links: [[]] } });
  await page.click("#side-tab-wiki");
  await page.locator(row("/首頁")).click({ button: "right" });
  await page.locator('[id^="wiki-menu-"][id$="-popover"]').getByRole("menuitem", { name: "改名或搬移…" }).click();
  const dialog = page.locator("dialog.wiki-move[open]");
  const select = dialog.locator("select");
  await select.click();
  const menu = dialog.locator(".select-menu:popover-open");
  await menu.waitFor();
  const labels = await menu.locator("button").evaluateAll((els) => els.map((b) => b.textContent.replace(/\u00a0/g, "·")));
  assert.deepEqual(labels, ["（最上層）", "產品", "···規格", "······登入 API", "···會議紀錄", "文件", "···安裝說明"]);
  assert.ok((await menu.boundingBox()).width < 420, "選單不會跟視窗一樣寬");
  // 名稱裡有這幾個字就找得到（不用從第一個字打起）。
  await page.keyboard.type("api");
  assert.equal((await page.evaluate(() => document.activeElement?.textContent)).trim(), "登入 API");
  await page.keyboard.press("Enter");
  assert.equal(await select.inputValue(), "/產品/規格/登入 API");
  // 收起來時寫完整的位置。
  assert.equal(await select.evaluate((s) => s.selectedOptions[0].text), "產品 › 規格 › 登入 API");
  assert.deepEqual(errors, []);
  await context.close();
});

test("插入連結到目前的文件：通知寫出插進哪一份文件、可以過去看；游標在標題最前面時不把標題弄壞", async () => {
  const { page, context, errors } = await open({ desktop });
  await setText(page, "# 會議紀錄\n\n內容。\n");
  await page.locator(".cm-content").click();
  await page.keyboard.press("Control+Home");
  await page.click("#side-tab-wiki");
  await page.locator(row("/首頁")).click();
  await page.locator(".issue-body h1").first().waitFor();
  assert.equal(await page.locator(".issue-pane:not(.history-pane)").getAttribute("aria-label"), "Wiki 頁面內容");
  await page.locator("button#issue-more").click();
  await page.locator("#issue-more-popover:popover-open").getByRole("menuitem", { name: "插入連結到目前的文件" }).click();
  const note = page.locator(".toast", { hasText: "已把「首頁」的連結插入「會議紀錄」" });
  await note.waitFor();
  await note.getByRole("button", { name: "去看看" }).click();
  await page.locator(".issue-pane:not(.history-pane)").waitFor({ state: "hidden" });
  const text = await page.evaluate(() => document.querySelector(".cm-content").innerText);
  assert.match(text, /^(# )?會議紀錄\n+[^\n]*首頁[^\n]*\n+內容。/, `標題還是完整的一行，連結在它下面：${JSON.stringify(text)}`);
  assert.deepEqual(errors, []);
  await context.close();
});

test("沒有內容的頁面列出子頁面；新增頁面的對話框寫出是哪一個 Wiki", async () => {
  const { page, context, errors } = await open({ desktop });
  await page.click("#side-tab-wiki");
  await page.locator(row("/產品")).click();
  const children = page.locator(".issue-body .wiki-children");
  await children.waitFor();
  assert.match(await children.locator("p").textContent(), /這一頁沒有內容。底下有 2 個子頁面：/);
  assert.deepEqual(await children.locator("li").allTextContents(), ["規格", "會議紀錄"]);
  // 有內容的頁面沒有這一段。
  await page.locator(row("/首頁")).click();
  await page.waitForFunction(() => document.querySelector(".issue-body h1")?.textContent.includes("首頁"));
  assert.equal(await page.locator(".issue-body .wiki-children").count(), 0);
  await page.locator(row("/產品")).click({ button: "right" });
  await page.locator('[id^="wiki-menu-"][id$="-popover"]').getByRole("menuitem", { name: "新增子頁面…" }).click();
  assert.match(await page.locator("dialog.wiki-new-page[open] p").first().textContent(), /新頁面會放在「Contoso\.wiki」的「產品」底下。/);
  assert.deepEqual(errors, []);
  await context.close();
});
