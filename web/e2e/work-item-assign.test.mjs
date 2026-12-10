/**
 * 工作項目的「指派給」（app/work-item-assign.ts）：已經指派給自己也能點；選單列出專案預設團隊的成員
 * （目前指派的人打勾），選了就改指派；「找其他人…」用伺服器的身分搜尋；可以取消指派；指派過的人記在「常用」。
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

test("常用：指派過的人記下來列在最上面；☆ 固定、✕ 拿掉；「找其他人…」裡點常用的人直接指派", async () => {
  const { page, context, errors } = await openItem();
  // 第一次沒有常用。
  await openMenu(page);
  assert.equal(await menu(page).getByText("常用", { exact: true }).count(), 0);
  // 找來的人指派之後：提示上可以加到常用。
  await menu(page).locator("button", { hasText: "找其他人…" }).click();
  assert.equal(await page.locator("dialog[open] .choice-pick").count(), 0, "還沒有常用的人");
  await page.locator("dialog[open] input").fill("志明");
  await page.keyboard.press("Enter");
  const hint = page.locator(".toast", { hasText: "已指派給「張志明」" });
  await hint.waitFor();
  assert.equal(await hint.locator("button", { hasText: "加到常用" }).count(), 1);

  // 再打開選單：常用列出張志明（自己不列，用「指派給我」），還沒固定。
  await page.locator(".ado-hero").waitFor();
  await openMenu(page);
  const labels = await menu(page).locator("button").allTextContents();
  assert.deepEqual(labels, ["張志明", "王小明", "李大同", "陳美玲", "找其他人…", "取消指派"]);
  const fav = menu(page).locator("button", { hasText: "張志明" });
  assert.equal(await fav.locator('.menu-action[aria-label="固定在常用"]').count(), 1);
  // 按 ☆：固定（選單留著、星星變成實心），不會指派。
  const before = (await updates(page)).length;
  await fav.hover();
  await fav.locator('.menu-action[aria-label="固定在常用"]').click();
  await menu(page).locator('button:has-text("張志明") .menu-action.on[aria-label="取消固定"]').waitFor();
  assert.equal((await updates(page)).length, before);

  // 「找其他人…」：常用的人列在輸入框下面，打字跟著篩選，點了直接指派。
  await menu(page).locator("button", { hasText: "找其他人…" }).click();
  const chip = page.locator("dialog[open] .choice-pick", { hasText: "張志明" });
  await chip.waitFor();
  await page.locator("dialog[open] input").fill("李");
  assert.equal(await chip.isHidden(), true);
  await page.locator("dialog[open] input").fill("zhiming");
  assert.equal(await chip.isVisible(), true);
  await chip.click();
  await page.waitForFunction((n) => window.__fake.calls.filter((c) => c.cmd === "ado_work_item_update").length > n, before);
  assert.equal((await updates(page)).at(-1).args.change.assignedTo, "contoso\\zhiming");

  // ✕：從常用拿掉。
  await openMenu(page);
  const again = menu(page).locator("button", { hasText: "張志明" });
  await again.hover();
  await again.locator('.menu-action[aria-label="從常用拿掉"]').click();
  await menu(page).locator("button", { hasText: "張志明" }).waitFor({ state: "detached" });
  assert.deepEqual(errors, []);
  await context.close();
});
