/**
 * 工作項目、Wiki 內容裡的「#編號」換成工作項目連結：伺服器上有這個工作項目才換（兩位數以下、程式碼裡、
 * 查不到的都不換）；滑鼠停一下顯示摘要卡片，點一下在 oMarker 開啟。用假的原生端（見 helpers.mjs）。
 * 先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { calls, open } from "./helpers.mjs";

const base = { project: "產品", assignedTo: "王小明", changed: "2026-10-30T00:00:00Z", priority: 2 };
const item = (id, title, kind = "Task", state = "New") => ({ ...base, id, title, kind, state, webUrl: `https://ado.test/c/產品/_workitems/edit/${id}` });
const detail = (w, description) => ({
  ...w,
  createdBy: "王小明",
  area: "產品",
  iteration: "產品",
  tags: [],
  description,
  details: null,
  rev: 1,
  relations: [],
  attachments: [],
  comments: [],
});
const STORY = item(1895964, "會員點數查詢與調整", "User Story", "Active");
const TASK = item(1895969, "更新需求說明書範圍");
const MAIN = detail(
  item(42, "需求差異整理"),
  [
    "<p>Story #1895964 / Task #1895969（New）：update</p>",
    "<p>第 #12 點、#9999999 已刪除</p>",
    "<p><code>#1895970</code></p>",
    "<table><tr><th>類型</th><th>Work Item ID</th></tr><tr><td>Story</td><td>#1895964</td></tr></table>",
  ].join(""),
);
const refs = (page) => page.locator(".issue-body a.wi-ref").allTextContents();
/** 為了「#編號」問伺服器的編號（狀態標籤等其他功能也會用同一個指令，只看有內文編號的）。 */
const lookups = async (page) =>
  (await calls(page)).filter((c) => c.cmd === "ado_work_items_by_ids" && c.args.ids.includes(1895964)).map((c) => c.args.ids);

async function openItem(page, id) {
  await page.keyboard.press("Control+P");
  await page.locator("dialog[open] input").first().fill(`#${id}`);
  await page.locator("dialog[open] [role=option]").first().waitFor();
  await page.keyboard.press("Enter");
  await page.waitForSelector(".ado-hero");
}

test("工作項目內容：有的「#編號」換成連結，滑鼠停一下顯示摘要，點一下在 oMarker 開啟", async () => {
  const { page, context, errors } = await open({
    desktop: {
      ado_account: { url: "https://ado.test/c", name: "王小明" },
      ado_work_item: { $by: "id", values: { 42: MAIN, 1895964: detail(STORY, "<p>Story</p>"), 1895969: detail(TASK, "<p>範圍</p>") } },
      // 9999999 查不到（刪除了、沒有權限）：伺服器不回傳。
      ado_work_items_by_ids: [[STORY, TASK]],
    },
  });
  await openItem(page, 42);
  await page.waitForFunction(() => document.querySelectorAll(".issue-body a.wi-ref").length === 3);
  assert.deepEqual(await refs(page), ["User Story 1895964：會員點數查詢與調整", "Task 1895969：更新需求說明書範圍", "User Story 1895964：會員點數查詢與調整"], "內文與表格裡的編號都換了，前面的類型不重複");
  assert.deepEqual(await lookups(page), [[1895964, 1895969, 9999999]], "一次問完；兩位數以下、程式碼裡、段落標題列摘要裡的不問");
  assert.equal(await page.locator(".issue-body p", { hasText: "第 #12 點" }).locator("a").count(), 0, "#12、查不到的 #9999999 維持文字");
  assert.equal(await page.locator(".issue-body code").textContent(), "#1895970", "程式碼裡的不換");

  // 滑鼠停一下：摘要卡片。
  await page.locator(".issue-body a.wi-ref", { hasText: "Task 1895969" }).hover();
  const card = page.locator(".remote-card-floating");
  await card.locator(".remote-card-title", { hasText: "更新需求說明書範圍" }).waitFor();
  assert.match(await card.locator(".remote-card-source").textContent(), /Task 1895969/);

  // 點一下：在 oMarker 開那個工作項目（不開瀏覽器）。
  await page.locator(".issue-body a.wi-ref", { hasText: "Task 1895969" }).click();
  await page.locator(".ado-hero", { hasText: "更新需求說明書範圍" }).waitFor();
  assert.deepEqual((await calls(page)).filter((c) => c.cmd === "open_external"), []);
  // 回到原本的工作項目：查過的編號不再問伺服器。
  await page.keyboard.press("Alt+ArrowLeft");
  await page.waitForFunction(() => document.querySelectorAll(".issue-body a.wi-ref").length === 3);
  assert.equal((await lookups(page)).length, 1);
  assert.deepEqual(errors, []);
  await context.close();
});

test("Wiki 頁面裡的「#編號」也換成工作項目連結（表格、內文）", async () => {
  const WIKI = {
    id: "w1",
    name: "Contoso.wiki",
    project: "Contoso",
    projectId: "p1",
    code: false,
    repositoryId: "r1",
    mappedPath: "/",
    version: "wikiMaster",
    webUrl: "https://ado.test/c/Contoso/_wiki/wikis/Contoso.wiki",
  };
  const content = ["# 對焦紀錄", "", "| 類型 | Work Item ID |", "| --- | --- |", "| Feature | #1940122 |", "", "相關：Story #1895964"].join("\n");
  const { page, context, errors } = await open({
    desktop: {
      ado_account: { url: "https://ado.test/c", name: "王小明" },
      ado_wikis: [[WIKI]],
      ado_wiki_pages: [[{ path: "/對焦紀錄", id: 1, children: [] }]],
      ado_wiki_page: { content, webUrl: null, etag: null },
      ado_work_items_by_ids: [[item(1940122, "專案", "Feature"), STORY]],
    },
  });
  await page.click("#side-tab-wiki");
  await page.click('#wiki-host .wiki-page[data-path="/對焦紀錄"]');
  await page.waitForFunction(() => document.querySelectorAll(".issue-body a.wi-ref").length === 2);
  assert.deepEqual(await refs(page), ["Feature 1940122：專案", "User Story 1895964：會員點數查詢與調整"]);
  assert.deepEqual(errors, []);
  await context.close();
});

test("Wiki 頁面：寫在一句話中間的「#編號」只顯示類型、編號和狀態，不展開標題；自己一行的照舊顯示標題", async () => {
  const WIKI = { id: "w1", name: "Contoso.wiki", project: "Contoso", projectId: "p1", code: false, repositoryId: "r1", mappedPath: "/", version: "wikiMaster", webUrl: "https://ado.test/c/Contoso/_wiki/wikis/Contoso.wiki" };
  const content = [
    "# 版本說明",
    "",
    "這一頁對應產品 2.0。文件更新依據：#1895964（1.9）、Task #1895969（2.0）；原本的頁面與歷史都保留，不用另外備份。",
    "",
    "- #1895969",
    "",
    "相關：#1895964",
  ].join("\n");
  const { page, context, errors } = await open({
    desktop: {
      ado_account: { url: "https://ado.test/c", name: "王小明" },
      ado_wikis: [[WIKI]],
      ado_wiki_pages: [[{ path: "/版本說明", id: 1, children: [] }]],
      ado_wiki_page: { content, webUrl: null, etag: null },
      ado_work_items_by_ids: [[STORY, TASK]],
    },
  });
  await page.click("#side-tab-wiki");
  await page.click('#wiki-host .wiki-page[data-path="/版本說明"]');
  await page.waitForFunction(() => document.querySelectorAll(".issue-body a.wi-ref").length === 4);
  assert.deepEqual(await refs(page), ["User Story 1895964", "Task 1895969", "Task 1895969：更新需求說明書範圍", "User Story 1895964：會員點數查詢與調整"]);
  // 句子裡的也有狀態標籤，「Task」不會重複。
  const sentence = page.locator(".issue-body p").first();
  assert.equal(await sentence.locator(".wi-chip").count(), 2);
  assert.match(await sentence.innerText(), /文件更新依據：User Story 1895964\s*Active\s*（1\.9）、Task 1895969\s*New\s*（2\.0）；/);
  assert.deepEqual(errors, []);
  await context.close();
});

test("留言：網頁上提到的工作項目和 #編號 都顯示編號、標題和狀態，點了在 oMarker 開；編輯後存回去還是連結", async () => {
  const url = STORY.webUrl;
  const mention = `<a href="${url}" data-vss-mention="version:1.0">User Story 1895964: 舊的標題</a>`;
  const gone = '<a href="https://ado.test/c/產品/_workitems/edit/9999999" data-vss-mention="version:1.0">Task 9999999: 看不到的</a>';
  const comment = (id, text) => ({ id, author: "王小明", created: `2026-10-2${id}T01:00:00Z`, text });
  const main = { ...MAIN, description: "<p>說明</p>", comments: [comment(1, `<div>${mention}</div>`), comment(2, `<p><a href="${url}" data-vss-mention="version:1.0">#1895964</a></p>`), comment(3, `<p>${gone}</p>`), comment(4, `<p><a href="${url}">自己取的名字</a></p>`)] };
  const { page, context, errors } = await open({
    desktop: {
      ado_account: { url: "https://ado.test/c", name: "王小明" },
      ado_work_item: { $by: "id", values: { 42: main, 1895964: detail(STORY, "<p>Story</p>") } },
      ado_work_items_by_ids: [[STORY]],
    },
  });
  await openItem(page, 42);
  const card = (i) => page.locator(".issue-body .ado-comment .ado-card-body").filter({ hasText: i });
  const both = card("User Story 1895964：會員點數查詢與調整");
  await page.waitForFunction(() => document.querySelectorAll(".issue-body .ado-comment a.wi-ref-title").length === 2);
  assert.equal(await both.count(), 2, "兩種寫法顯示成一樣");
  // 比較舊的留言預設收起來：打開來看。
  await page.locator(".ado-comment details.ado-card").evaluateAll((all) => all.forEach((d) => (d.open = true)));
  for (const i of [0, 1]) assert.equal(await both.nth(i).locator(".wi-chip:visible").textContent(), "Active");
  assert.equal(await card("看不到的").locator("a").textContent(), "Task 9999999: 看不到的", "讀不到：保留原本的文字和連結");
  assert.equal(await card("自己取的名字").locator("a").textContent(), "自己取的名字");

  // 編輯網頁上寫的那則：存回去還是提及的連結。
  const wrap = page.locator('.ado-comment', { has: page.locator('a.wi-ref-title:not(.wi-ref)') });
  await wrap.hover();
  await wrap.getByRole("button", { name: "編輯留言" }).click();
  await page.locator(".ado-comment-edit .cm-content").click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type(" 好了");
  await page.locator(".ado-comment-edit").getByRole("button", { name: "儲存" }).click();
  const sent = JSON.stringify((await calls(page)).filter((c) => /comment/.test(c.cmd)));
  assert.match(sent, /_workitems\/edit\/1895964\\" data-vss-mention=\\"version:1\.0\\">User Story 1895964: 舊的標題<\/a> 好了/);

  await page.keyboard.press("Escape");
  await page.locator("a.wi-ref-title").first().click();
  await page.locator(".ado-hero", { hasText: "會員點數查詢與調整" }).waitFor();
  assert.deepEqual((await calls(page)).filter((c) => c.cmd === "open_external"), []);
  assert.deepEqual(errors, []);
  await context.close();
});
