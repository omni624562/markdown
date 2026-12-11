/**
 * 工作項目的狀態變化（app/state-graph-panel.ts）：右側欄「歷史」在工作項目的分頁上列出狀態變化（照時間順序，目前的在最下面），
 * 每一步寫原因、誰、日期、停了幾天；狀態標籤的選單裡「狀態變化…」打開這一頁；「完整的修改紀錄」打開修改紀錄；
 * 回到文件時「歷史」換回檔案的版本。用假的原生端（見 helpers.mjs）。先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { calls, open } from "./helpers.mjs";

const ITEM = { id: 4218, title: "產品首頁效能調整", state: "Active", kind: "User Story", project: "產品", assignedTo: "王小明", changed: "2026-11-26T02:00:00Z", priority: 2, webUrl: "https://ado.test/c/產品/_workitems/edit/4218" };
const detail = { ...ITEM, createdBy: "李大同", area: "產品", iteration: "產品", tags: [], description: null, details: null, rev: 6, relations: [], attachments: [], comments: [] };
const rev = (n, date, author, fields) => ({ rev: n, author, date, fields: fields.map(([field, old, nw]) => ({ field, old, new: nw, long: false })), comment: null, added: [], removed: [] });
const HISTORY = [
  rev(6, "2026-11-26T02:00:00Z", "李大同", [["System.State", "Resolved", "Active"], ["System.Reason", "Code complete", "Rejected by QA"]]),
  rev(5, "2026-11-25T09:00:00Z", "王小明", [["System.Title", "舊標題", "產品首頁效能調整"]]),
  rev(4, "2026-11-25T02:00:00Z", "王小明", [["System.State", "Active", "Resolved"], ["System.Reason", null, "Code complete"]]),
  rev(2, "2026-11-19T02:00:00Z", "王小明", [["System.State", "New", "Active"], ["System.Reason", "New", "Implementation started"]]),
  rev(1, "2026-11-16T02:00:00Z", "李大同", [["System.State", null, "New"], ["System.Reason", null, "New"]]),
];

test("狀態選單的「狀態變化…」打開右側欄的「歷史」：照時間順序、目前的在最下面，寫原因、誰、停幾天；完整的修改紀錄；回到文件換回檔案的版本", async () => {
  const { page, context, errors } = await open({
    viewport: { width: 1400, height: 900 },
    timezoneId: "Asia/Taipei",
    now: new Date("2026-12-04T10:00:00+08:00"),
    desktop: {
      ado_account: { url: "https://ado.test/c", name: "王小明" },
      ado_work_items: [[ITEM]],
      ado_work_item: detail,
      ado_work_item_rev: 6,
      ado_work_item_states: [["New", "Active", "Resolved", "Closed"]],
      ado_work_item_history: [HISTORY],
    },
  });
  await page.keyboard.press("Control+P");
  await page.locator("dialog[open] input").first().fill("#4218");
  await page.locator("dialog[open] [role=option]").first().waitFor();
  await page.keyboard.press("Enter");
  await page.waitForSelector(".ado-hero");
  assert.equal((await calls(page)).filter((c) => c.cmd === "ado_work_item_history").length, 0, "右側欄沒開時不讀");
  await page.locator("button#wi-edit-state").click();
  await page.locator("#wi-edit-state-popover:popover-open button", { hasText: "狀態變化…" }).click();
  const graph = page.locator(".right-history .state-graph");
  await graph.waitFor();
  assert.equal(await graph.locator("h3").textContent(), "狀態變化");
  assert.equal(await graph.locator(".state-graph-sub").textContent(), "建立至今 18 天，改了 3 次狀態");
  assert.deepEqual(await graph.locator(".state-graph-steps li > div").allTextContents(), [
    "New · 停 3 天New李大同 · 11/16",
    "Active · 停 6 天Implementation started王小明 · 11/19",
    "Resolved · 停 1 天Code complete王小明 · 11/25",
    "Active · 已經 8 天Rejected by QA李大同 · 11/26",
  ]);
  assert.equal(await graph.locator(".state-graph-created").count(), 0, "建立時的狀態停了好幾天：照樣列成一步");
  assert.equal(await graph.locator(".state-graph-steps li").last().getAttribute("class"), "current");
  assert.equal(await graph.locator(".state-graph-bar > span").count(), 4);
  assert.equal(await graph.locator("li.current").count(), 1);

  // 完整的修改紀錄：開在同一個分頁。
  await graph.locator(".state-graph-more").click();
  await page.waitForFunction(() => document.querySelector(".issue-title")?.textContent === "修改紀錄：User Story 4218");

  // 回到文件：「歷史」換回檔案的版本。
  await page.keyboard.press("Escape");
  await page.locator(".right-history .state-graph").waitFor({ state: "detached" });
  assert.deepEqual(errors, []);
  await context.close();
});

test("建立時的狀態不到一天就改掉：寫成一行「建立」，不列成一步", async () => {
  const quick = [
    rev(3, "2026-11-25T02:00:00Z", "王小明", [["System.State", "Active", "Resolved"], ["System.Reason", "Work started", "Code complete"]]),
    rev(2, "2026-11-16T05:00:00Z", "王小明", [["System.State", "New", "Active"], ["System.Reason", "New", "Work started"]]),
    rev(1, "2026-11-16T02:00:00Z", "李大同", [["System.State", null, "New"], ["System.Reason", null, "New"]]),
  ];
  const { page, context, errors } = await open({
    viewport: { width: 1400, height: 900 },
    timezoneId: "Asia/Taipei",
    now: new Date("2026-12-04T10:00:00+08:00"),
    desktop: {
      ado_account: { url: "https://ado.test/c", name: "王小明" },
      ado_work_items: [[ITEM]],
      ado_work_item: { ...detail, state: "Resolved", rev: 3 },
      ado_work_item_rev: 3,
      ado_work_item_states: [["New", "Active", "Resolved", "Closed"]],
      ado_work_item_history: [quick],
    },
  });
  await page.keyboard.press("Control+P");
  await page.locator("dialog[open] input").first().fill("#4218");
  await page.locator("dialog[open] [role=option]").first().waitFor();
  await page.keyboard.press("Enter");
  await page.waitForSelector(".ado-hero");
  await page.locator("button#wi-edit-state").click();
  await page.locator("#wi-edit-state-popover:popover-open button", { hasText: "狀態變化…" }).click();
  const graph = page.locator(".right-history .state-graph");
  await graph.waitFor();
  assert.equal(await graph.locator(".state-graph-sub").textContent(), "建立至今 18 天，改了 2 次狀態");
  assert.equal(await graph.locator(".state-graph-created").textContent(), "李大同 在 11/16 建立（New）");
  assert.deepEqual(await graph.locator(".state-graph-steps li > div").allTextContents(), [
    "Active · 停 8 天Work started王小明 · 11/16",
    "Resolved · 已經 9 天Code complete王小明 · 11/25",
  ]);
  assert.equal(await graph.locator(".state-graph-bar > span").count(), 3, "色帶照樣從建立開始畫");
  assert.deepEqual(errors, []);
  await context.close();
});

test("目前的狀態照日期算：昨天下午改成 Closed，今天早上看是「昨天」，不是「今天」", async () => {
  const closed = [
    rev(3, "2026-12-10T07:00:00Z", "王小明", [["System.State", "Active", "Closed"], ["System.Reason", "Implementation started", "Acceptance tests pass"]]),
    rev(2, "2026-12-08T03:00:00Z", "王小明", [["System.State", "New", "Active"], ["System.Reason", "New", "Implementation started"]]),
    rev(1, "2026-12-08T02:00:00Z", "王小明", [["System.State", null, "New"], ["System.Reason", null, "New"]]),
  ];
  const { page, context, errors } = await open({
    viewport: { width: 1400, height: 900 },
    timezoneId: "Asia/Taipei",
    now: new Date("2026-12-11T11:51:00+08:00"),
    desktop: {
      ado_account: { url: "https://ado.test/c", name: "王小明" },
      ado_work_items: [[ITEM]],
      ado_work_item: { ...detail, state: "Closed", rev: 3 },
      ado_work_item_rev: 3,
      ado_work_item_states: [["New", "Active", "Resolved", "Closed"]],
      ado_work_item_history: [closed],
    },
  });
  await page.keyboard.press("Control+P");
  await page.locator("dialog[open] input").first().fill("#4218");
  await page.locator("dialog[open] [role=option]").first().waitFor();
  await page.keyboard.press("Enter");
  await page.waitForSelector(".ado-hero");
  await page.locator("button#wi-edit-state").click();
  await page.locator("#wi-edit-state-popover:popover-open button", { hasText: "狀態變化…" }).click();
  const graph = page.locator(".right-history .state-graph");
  await graph.waitFor();
  assert.equal(await graph.locator(".state-graph-sub").textContent(), "建立至今 3 天，改了 2 次狀態");
  assert.deepEqual(await graph.locator(".state-graph-steps li > div").allTextContents(), [
    "Active · 停 2 天Implementation started王小明 · 12/8",
    "Closed · 昨天Acceptance tests pass王小明 · 12/10",
  ]);
  assert.deepEqual(errors, []);
  await context.close();
});
