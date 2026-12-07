/**
 * 工作項目的「指派給」（app/work-item-assign.ts）：已經指派給自己也能點；選單列出專案預設團隊的成員
 * （目前指派的人打勾），選了就改指派；「找其他人…」用伺服器的身分搜尋；可以取消指派。
 * 用假的原生端（見 helpers.mjs）。先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { calls, open } from "./helpers.mjs";

const ITEM = {
  id: 4218,
  title: "產品首頁效能調整",
  state: "Active",
  kind: "User Story",
  project: "產品",
  assignedTo: "王小明",
  changed: "2026-12-03T02:00:00Z",
  priority: 2,
  webUrl: "https://ado.test/c/產品/_workitems/edit/4218",
};
const detail = (more = {}) => ({
  ...ITEM,
  createdBy: "李大同",
  area: "產品",
  iteration: "產品",
  tags: [],
  description: null,
  details: null,
  rev: 3,
  relations: [],
  attachments: [],
  comments: [],
  ...more,
});
const MEMBERS = [
  { name: "王小明", unique: "contoso\\ming", id: "1" },
  { name: "李大同", unique: "contoso\\datong", id: "2" },
  { name: "陳美玲", unique: "contoso\\meiling", id: "3" },
];

async function openItem(more = {}) {
  const opened = await open({
    desktop: {
      ado_account: { url: "https://ado.test/c", name: "王小明" },
      ado_work_items: [[ITEM]],
      ado_work_item: detail(),
      ado_work_item_states: [["New", "Active", "Closed"]],
      ado_work_item_update: null,
      ado_project_members: [MEMBERS],
      ado_search_people: [[{ name: "張志明", unique: "contoso\\zhiming", id: "9" }]],
      ...more,
    },
  });
  const { page } = opened;
  await page.keyboard.press("Control+P");
  await page.locator("dialog[open] input").first().fill("#4218");
  await page.locator("dialog[open] [role=option]").first().waitFor();
  await page.keyboard.press("Enter");
  await page.waitForSelector(".ado-hero");
  return opened;
}

const menu = (page) => page.locator("#wi-edit-assignee-popover:popover-open");
async function openMenu(page) {
  await page.locator("button#wi-edit-assignee").click();
  await menu(page).waitFor();
  // 成員讀到之後選單會換成完整的項目。
  await menu(page).locator("button", { hasText: "李大同" }).waitFor();
}
const updates = async (page) => (await calls(page)).filter((c) => c.cmd === "ado_work_item_update");

test("已經指派給自己也能點：列出團隊成員（自己打勾），選別人就改指派", async () => {
  const { page, context, errors } = await openItem();
  await openMenu(page);
  const labels = await menu(page).locator("button").allTextContents();
  assert.deepEqual(labels, ["王小明", "李大同", "陳美玲", "找其他人…", "取消指派"]);
  assert.equal(await menu(page).locator('button[aria-checked="true"]').textContent(), "王小明");
  await menu(page).locator("button", { hasText: "陳美玲" }).click();
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "ado_work_item_update"));
  const [u] = await updates(page);
  assert.equal(u.args.change.assignedTo, "contoso\\meiling");
  assert.deepEqual(errors, []);
  await context.close();
});

test("指派給別人時：可以「指派給我」、取消指派；不在團隊裡的人也列出來打勾", async () => {
  const { page, context, errors } = await openItem({ ado_work_item: detail({ assignedTo: "外部顧問" }) });
  await openMenu(page);
  const labels = await menu(page).locator("button").allTextContents();
  assert.deepEqual(labels, ["指派給我", "外部顧問", "王小明", "李大同", "陳美玲", "找其他人…", "取消指派"]);
  await menu(page).locator("button", { hasText: "取消指派" }).click();
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "ado_work_item_update"));
  const [u] = await updates(page);
  assert.equal(u.args.change.assignedTo, "");
  assert.deepEqual(errors, []);
  await context.close();
});

test("找其他人：輸入名字搜尋，找到一個人就指派給他", async () => {
  const { page, context, errors } = await openItem();
  await openMenu(page);
  await menu(page).locator("button", { hasText: "找其他人…" }).click();
  await page.locator("dialog[open] input").fill("志明");
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "ado_work_item_update"));
  const search = (await calls(page)).find((c) => c.cmd === "ado_search_people");
  assert.equal(search.args.query, "志明");
  const [u] = await updates(page);
  assert.equal(u.args.change.assignedTo, "contoso\\zhiming");
  assert.deepEqual(errors, []);
  await context.close();
});
