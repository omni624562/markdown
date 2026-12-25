/**
 * 要等伺服器的地方：等的時候寫「讀取中…」，沒讀到寫出原因並可以重試，不會留著空白或一直停在「讀取中…」。
 * 用假的原生端（見 helpers.mjs）。先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { calls, open } from "./helpers.mjs";

const ME = "王小明";
const ITEM = {
  project: "產品", assignedTo: ME, changed: "2026-10-30T00:00:00Z", priority: 2, kind: "Task",
  id: 42, title: "修正登入", state: "Active", webUrl: "https://ado.test/c/產品/_workitems/edit/42", createdBy: ME,
  area: "產品", iteration: "產品", tags: [], description: "<p>原本的說明</p>", details: null, rev: 3, relations: [], attachments: [], comments: [],
};
const WIKI = { id: "w1", name: "Contoso.wiki", project: "Contoso", projectId: "p1", code: false, repositoryId: "r1", mappedPath: "/", version: "wikiMaster", webUrl: "https://ado.test/c/Contoso/_wiki/wikis/Contoso.wiki" };
const account = { ado_account: { url: "https://ado.test/c", name: ME } };

async function openItem(more = {}) {
  const s = await open({ desktop: { ...account, ado_work_item_rev: 3, ado_work_item: ITEM, ...more } });
  const { page } = s;
  await page.keyboard.press("Control+P");
  await page.locator("dialog[open] input").first().fill("#42");
  await page.locator("dialog[open] [role=option]").first().waitFor();
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => document.querySelector(".ado-hero h1")?.textContent.includes("修正登入"));
  return s;
}

test("工作項目的「重新整理」：內容留著、上方寫「更新中…」，讀到之後收起來（不會整頁變成「讀取中…」）", async () => {
  const { page, context, errors } = await openItem();
  await page.evaluate((item) => window.__fake.respond("ado_work_item", { $delay: 1200, value: { ...item, title: "修正登入（改過）" } }), ITEM);
  await page.locator('.issue-actions button[aria-label^="重新整理"]').click();
  const stale = page.locator(".issue-stale");
  await stale.waitFor();
  assert.equal(await stale.textContent(), "更新中…");
  assert.equal(await page.locator(".ado-hero h1").count(), 1, "等的時候內容還在");
  assert.match(await page.locator(".issue-body").first().innerText(), /原本的說明/);
  await page.waitForFunction(() => document.querySelector(".ado-hero h1")?.textContent.includes("改過"));
  await stale.waitFor({ state: "hidden" });
  assert.deepEqual(errors, []);
  await context.close();
});

test("狀態選單的清單沒讀到：寫「讀不到清單，按一下重試」，不會一直停在「讀取中…」；再打開就讀到了", async () => {
  const { page, context, errors } = await openItem({ ado_work_item_states: { $error: "連線逾時" } });
  await page.locator("button#wi-edit-state").click();
  const menu = page.locator("#wi-edit-state-popover:popover-open");
  await menu.getByRole("menuitem", { name: "讀不到清單，按一下重試" }).waitFor();
  assert.equal(await menu.getByText("讀取中…").count(), 0);
  await page.evaluate(() => window.__fake.respond("ado_work_item_states", ["New", "Active", "Closed"]));
  await menu.getByRole("menuitem", { name: "讀不到清單，按一下重試" }).click();
  await page.locator("button#wi-edit-state").click();
  await menu.getByText("Closed").waitFor();
  assert.deepEqual(errors, []);
  await context.close();
});

test("用編號開啟工作項目沒讀到：通知寫出是哪一個、為什麼，附「重試」，按了就打開", async () => {
  const { page, context, errors } = await open({ desktop: { ...account, ado_work_item_rev: 3, ado_work_item: { $error: "連線逾時" } } });
  await page.keyboard.press("Control+P");
  await page.locator("dialog[open] input").first().fill("#42");
  await page.locator("dialog[open] [role=option]").first().waitFor();
  await page.keyboard.press("Enter");
  const note = page.locator(".toast", { hasText: "打不開工作項目 #42：連線逾時" });
  await note.waitFor();
  await page.evaluate((item) => window.__fake.respond("ado_work_item", item), ITEM);
  await note.getByRole("button", { name: "重試" }).click();
  await page.waitForFunction(() => document.querySelector(".ado-hero h1")?.textContent.includes("修正登入"));
  assert.deepEqual(errors, []);
  await context.close();
});

test("Wiki 的修改紀錄：伺服器慢的時候先寫「讀取中…」；沒讀到在清單裡寫出原因，不是空的對話框", async () => {
  const wiki = {
    ...account,
    ado_wikis: [[WIKI]],
    ado_wiki_pages: [[{ path: "/規格", id: 2, children: [] }]],
    ado_wiki_page: { content: "# 規格\n\n內容。\n", webUrl: null, etag: '"1"' },
    ado_wiki_page_info: null,
  };
  const revisions = { gitPath: "/規格.md", revisions: [{ id: "c5", author: "李大同", date: "2026-12-24T09:30:00Z", comment: "Updated 規格.md" }] };
  const { page, context } = await open({ desktop: { ...wiki, ado_wiki_history: { $delay: 1200, value: revisions } } });
  await page.click("#side-tab-wiki");
  await page.locator('#wiki-host .wiki-page[data-path="/規格"]').click();
  await page.locator(".issue-body h1").first().waitFor();
  const history = page.locator('.issue-actions button[aria-label^="修改紀錄"]');
  await history.click();
  const dialog = page.locator("dialog.palette[open]");
  await dialog.locator(".palette-empty", { hasText: "讀取中…" }).waitFor();
  await dialog.locator("[role=option]", { hasText: "李大同" }).waitFor();
  await page.keyboard.press("Escape");
  // 沒讀到：清單裡寫出原因。
  await page.evaluate(() => window.__fake.respond("ado_wiki_history", { $error: "連線逾時" }));
  await history.click();
  await dialog.locator(".palette-empty", { hasText: "讀不到：連線逾時" }).waitFor();
  assert.equal(await dialog.locator("[role=option]").count(), 0, "不會留著上一次的清單");
  await context.close();
});

test("原始碼控制：拉取的時候按鈕寫「拉取中…」", async () => {
  const status = { repo: true, branch: { name: "main", upstream: "origin/main", ahead: 0, behind: 2 }, files: [], merging: false, github: true, signedIn: true };
  const { page, context, errors } = await open({
    desktop: { load_session: null, git_status: status, git_fetch: status, git_pull: { $delay: 1200, value: "已拉取 2 個提交" } },
  });
  const tab = page.locator("#side-tab-git");
  if (await tab.isVisible()) {
    await tab.click();
    const pull = page.locator("#git-host .git-sync .btn").first();
    if ((await pull.count()) && (await pull.isEnabled())) {
      await pull.click();
      await page.waitForFunction(() => document.querySelector("#git-host .git-sync .btn")?.textContent.includes("拉取中…"));
      assert.equal(await page.locator("#git-host .git-sync .btn").first().getAttribute("aria-busy"), "true");
      await page.waitForFunction(() => !document.querySelector("#git-host .git-sync .btn")?.textContent.includes("拉取中…"));
      assert.equal((await calls(page)).filter((c) => c.cmd === "git_pull").length, 1);
    }
  }
  assert.deepEqual(errors, []);
  await context.close();
});

test("工作項目的「類型」篩選：選項還在讀時選單裡寫「讀取中…」，讀到了直接換上；沒讀到寫出來並可以重試", async () => {
  const list = {
    ...account,
    ado_work_items: [[{ ...ITEM, id: 1, title: "登入頁面跑版" }]],
    ado_work_item_scope: { areas: ["產品"], people: [ME] },
  };
  const filters = { projects: ["產品", "Contoso"], kinds: ["Task", "Bug"] };
  const { page, context, errors } = await open({ desktop: { ...list, ado_work_item_filters: { $delay: 1500, value: filters } } });
  await page.click("#side-tab-workitems");
  const kind = page.locator('#workitems-host .workitems-filters button[aria-label^="類型"]');
  await kind.click();
  const pop = page.locator(".multi-select-pop:popover-open");
  await pop.locator(".multi-select-status", { hasText: "讀取中…" }).waitFor();
  // 選單開著，讀到就換上。
  await pop.locator(".multi-select-item", { hasText: "Bug" }).waitFor();
  assert.equal(await pop.locator(".multi-select-status").count(), 0);
  assert.deepEqual(errors, []);
  await context.close();

  // 沒讀到：寫出來，按「重試」讀到。
  const failed = await open({ desktop: { ...list, ado_work_item_filters: { $error: "連線逾時" } } });
  await failed.page.click("#side-tab-workitems");
  await failed.page.locator('#workitems-host .workitems-filters button[aria-label^="類型"]').click();
  const status = failed.page.locator(".multi-select-pop:popover-open .multi-select-status");
  await status.filter({ hasText: "讀不到選項" }).waitFor();
  await failed.page.evaluate((f) => window.__fake.respond("ado_work_item_filters", f), filters);
  await status.getByRole("button", { name: "重試" }).click();
  await failed.page.locator(".multi-select-pop:popover-open .multi-select-item", { hasText: "Bug" }).waitFor();
  await failed.context.close();
});
