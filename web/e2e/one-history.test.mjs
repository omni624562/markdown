/**
 * 歷史只有一個入口：「☰ → 編輯與工具 → 歷史…」（指令面板也一樣）依顯示中的內容打開——
 * 文件是存檔版本與提交（右側欄的「歷史」），工作項目、Wiki 頁面是伺服器上的修改紀錄（和標頭的「修改紀錄」一樣）。
 * 用假的原生端（見 helpers.mjs）。先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { calls, open } from "./helpers.mjs";

const base = { project: "產品", assignedTo: "王小明", changed: "2026-10-30T00:00:00Z", priority: 2 };
const DETAIL = {
  ...base,
  id: 42,
  title: "修正登入",
  state: "Active",
  kind: "Bug",
  webUrl: "https://ado.test/c/產品/_workitems/edit/42",
  createdBy: "王小明",
  area: "產品",
  iteration: "產品",
  tags: [],
  description: "<p>說明</p>",
  details: null,
  rev: 3,
  relations: [],
  attachments: [],
  comments: [],
};
const HISTORY = [
  {
    rev: 4,
    author: "李大同",
    date: "2026-10-30T02:00:00Z",
    fields: [
      { field: "System.State", old: "New", new: "Active", long: false },
      { field: "System.Reason", old: "New", new: "Implementation started", long: false },
      { field: "Microsoft.VSTS.Common.ActivatedBy", old: null, new: "李大同", long: false },
      { field: "WEF_1_Kanban.Column", old: "New", new: "Active", long: false },
    ],
    comment: "<p>開始處理</p>",
    added: [{ kind: "parent", id: 7, name: "Parent" }],
    removed: [],
  },
  {
    rev: 3,
    author: "李大同",
    date: "2026-10-30T01:58:00Z",
    fields: [{ field: "Microsoft.VSTS.Common.StackRank", old: "1000000002.0", new: "799907902.0", long: false }],
    comment: null,
    added: [],
    removed: [],
  },
  {
    rev: 2,
    author: "陳小華",
    date: "2026-10-15T02:00:00Z",
    fields: [{ field: "Microsoft.VSTS.Common.StackRank", old: "1.0", new: "2.0", long: false }],
    comment: null,
    added: [],
    removed: [],
  },
  { rev: 1, author: "王小明", date: "2026-10-01T02:00:00Z", fields: [{ field: "System.Title", old: null, new: "修正登入", long: false }], comment: null, added: [], removed: [] },
];

async function historyItem(page) {
  await page.click("#main-menu");
  await page.locator("#main-menu-popover > button", { hasText: "編輯與工具" }).hover();
  const item = page.locator(".submenu:popover-open [role=menuitem]", { hasText: "歷史…" });
  await item.waitFor();
  return item;
}

test("工作項目顯示中：「歷史…」註明是修改紀錄，按了和標頭的「修改紀錄」一樣開在同一個分頁", async () => {
  const { page, context, errors } = await open({
    desktop: {
      ado_account: { url: "https://ado.test/c", name: "王小明" },
      ado_work_item: DETAIL,
      ado_work_item_history: [HISTORY],
    },
  });
  await page.keyboard.press("Control+P");
  await page.locator("dialog[open] input").first().fill("#42");
  await page.locator("dialog[open] [role=option]").first().waitFor();
  await page.keyboard.press("Enter");
  await page.locator(".issue-pane .issue-body", { hasText: "說明" }).waitFor();
  const item = await historyItem(page);
  assert.match(await item.textContent(), /修改紀錄/);
  await item.click();
  await page.locator(".issue-pane .issue-body .wih-entry", { hasText: "李大同" }).first().waitFor();
  assert.equal((await calls(page)).find((c) => c.cmd === "ado_work_item_history").args.id, 42);
  assert.deepEqual(errors, []);
  await context.close();
});

test("存檔過的文件：「歷史…」註明是存檔版本、提交，打開右側欄的「歷史」", async () => {
  const path = "/notes/會議紀錄.md";
  const { page, context, errors } = await open({
    desktop: {
      startup_target: { kind: "file", path, name: "會議紀錄.md", text: "# 會議紀錄\n", encoding: "utf-8" },
      history_list: [[{ id: Date.parse("2026-10-30T02:00:00Z"), kind: "save" }]],
    },
  });
  await page.locator(".tab", { hasText: "會議紀錄.md" }).waitFor();
  const item = await historyItem(page);
  assert.match(await item.textContent(), /存檔版本、提交/);
  await item.click();
  await page.locator("aside#outline-right .right-history").waitFor();
  // 右側欄先出現，讀歷史是之後才送出的：等呼叫出現，不要馬上檢查。
  await page.waitForFunction((p) => window.__fake.calls.some((c) => c.cmd === "history_list" && c.args.path === p), path);
  assert.deepEqual(errors, []);
  await context.close();
});
