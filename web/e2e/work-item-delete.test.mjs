/**
 * 刪除工作項目：分頁的右鍵選單最後一項「刪除工作項目…」（紅字），或指令面板。
 * 確認對話框寫出類型、編號、標題，有子項目時提醒不會一起刪除，焦點在「取消」；刪除後顯示它的分頁回到上一頁，
 * 沒有上一頁的分頁關掉；提示裡的「復原」在 oMarker 裡從回收筒還原。沒有權限時顯示原因，分頁留著。
 * 先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { calls, open } from "./helpers.mjs";

const base = (id, title, kind = "Task") => ({
  id,
  title,
  state: "Active",
  kind,
  project: "產品",
  assignedTo: "王小明",
  changed: "2026-11-01T00:00:00Z",
  priority: 2,
  webUrl: `https://ado.test/tfs/DefaultCollection/產品/_workitems/edit/${id}`,
});
const ITEM = {
  ...base(1001, "畫面切版"),
  createdBy: "王小明",
  area: "產品",
  iteration: "產品",
  tags: [],
  description: "<p>說明</p>",
  details: null,
  rev: 3,
  relations: [
    { ...base(10, "查詢條件", "User Story"), link: "parent" },
    { ...base(1002, "畫面切版（手機）"), state: "New", link: "child" },
  ],
  attachments: [],
  comments: [],
};
const DESKTOP = { ado_account: { url: "https://ado.test/tfs/DefaultCollection", name: "王小明" }, ado_work_item: ITEM, ado_work_item_delete: null, ado_work_item_restore: null };

async function openItem(desktop = DESKTOP) {
  const opened = await open({ desktop });
  const { page } = opened;
  await page.keyboard.press("Control+P");
  await page.locator("dialog[open] input").first().fill("#1001");
  await page.locator("dialog[open] [role=option]").first().waitFor();
  await page.keyboard.press("Enter");
  await page.locator(".issue-pane .issue-body", { hasText: "說明" }).waitFor();
  return opened;
}
const tab = (page) => page.locator("#tab-bar .tab", { hasText: "畫面切版" });
const restores = (list) => list.filter((c) => c.cmd === "ado_work_item_restore").map((c) => c.args);
const deletes = async (page) => (await calls(page)).filter((c) => c.cmd === "ado_work_item_delete").map((c) => c.args);

async function menuDelete(page) {
  await tab(page).click({ button: "right" });
  const item = page.locator("#tab-menu-anchor-popover").getByRole("menuitem", { name: "刪除工作項目…" });
  await item.waitFor();
  return item;
}

test("右鍵選單「刪除工作項目…」：確認後刪除（進回收筒），關掉分頁；「復原」在 oMarker 裡還原，分頁回來", async () => {
  const { page, context, errors } = await openItem();
  let item = await menuDelete(page);
  // 紅字，排在選單最後一項（工作項目的動作之後）。
  assert.equal(await item.evaluate((el) => el.classList.contains("menu-danger")), true);
  await item.click();
  const dialog = page.locator("dialog[open]", { hasText: "刪除 Task 1001「畫面切版」？" });
  await dialog.waitFor();
  const text = await dialog.textContent();
  assert.match(text, /底下有 1 個子項目（Task 1002），不會一起刪除，刪除後它會變成沒有上層。/);
  assert.match(text, /可以按「復原」還原/);
  // 焦點在「取消」：直接按 Enter 不會刪除。
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), "取消");
  await page.keyboard.press("Enter");
  await dialog.waitFor({ state: "detached" });
  assert.deepEqual(await deletes(page), []);
  assert.equal(await tab(page).count(), 1);

  item = await menuDelete(page);
  await item.click();
  await dialog.waitFor();
  await dialog.getByRole("button", { name: "刪除" }).click();
  const toast = page.locator(".toast", { hasText: "已刪除 Task 1001「畫面切版」" });
  await toast.waitFor();
  assert.deepEqual(await deletes(page), [{ id: 1001 }]);
  // 從清單打開的（沒有上一頁）：分頁關掉。
  await tab(page).waitFor({ state: "detached" });
  await toast.getByRole("button", { name: "復原" }).click();
  await tab(page).waitFor();
  await page.locator(".issue-pane .issue-body", { hasText: "說明" }).waitFor();
  assert.deepEqual(restores(await calls(page)), [{ project: "產品", id: 1001 }]);
  // 不交給瀏覽器。
  assert.equal((await calls(page)).some((c) => c.cmd === "open_external"), false);
  assert.deepEqual(errors, []);
  await context.close();
});

test("沒有刪除權限：顯示原因，分頁留著", async () => {
  const reason = "你沒有刪除這個工作項目的權限（需要「刪除和還原工作項目」權限，請找專案管理員）";
  const { page, context, errors } = await openItem({ ...DESKTOP, ado_work_item_delete: { $error: reason } });
  await (await menuDelete(page)).click();
  const dialog = page.locator("dialog[open]", { hasText: "刪除 Task 1001「畫面切版」？" });
  await dialog.getByRole("button", { name: "刪除" }).click();
  await page.locator(".toast", { hasText: reason }).waitFor();
  assert.equal(await tab(page).count(), 1);
  assert.deepEqual(errors, []);
  await context.close();
});

test("指令面板「工作項目：刪除目前的工作項目…」：顯示工作項目時才有", async () => {
  const { page, context, errors } = await openItem();
  // 工作項目開著時編輯區是隱藏的：直接用快速鍵開指令面板。
  await page.keyboard.press("Control+Shift+P");
  const input = page.locator("dialog[open] input").first();
  await input.fill("刪除目前的工作項目");
  await page.locator("dialog[open] [role=option]", { hasText: "工作項目：刪除目前的工作項目…" }).first().click();
  const dialog = page.locator("dialog[open]", { hasText: "刪除 Task 1001「畫面切版」？" });
  await dialog.waitFor();
  await dialog.getByRole("button", { name: "取消" }).click();
  assert.deepEqual(await deletes(page), []);
  // 換到一般文件：指令面板裡沒有這個指令。
  await page.keyboard.press("Control+N");
  await page.locator(".cm-content").waitFor();
  await page.keyboard.press("Control+Shift+P");
  await page.locator("dialog[open] input").first().fill("刪除目前的工作項目");
  await page.waitForTimeout(200);
  assert.equal(await page.locator("dialog[open] [role=option]", { hasText: "工作項目：刪除目前的工作項目…" }).count(), 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test("子項目那一列的垃圾桶：同一個確認對話框，刪除後只拿掉那一列、不重新讀取整頁；上層那一列沒有刪除鈕", async () => {
  const CHILD = { ...ITEM, ...base(1002, "畫面切版（手機）"), relations: [{ ...base(1001, "畫面切版"), link: "parent" }] };
  const { page, context, errors } = await openItem({ ...DESKTOP, ado_work_item: { $by: "id", values: { 1001: ITEM, 1002: CHILD } } });
  const rel = page.locator(".issue-body li", { hasText: "Task 1002" });
  await rel.hover();
  const del = rel.locator(".ado-link-delete");
  assert.equal(await del.getAttribute("title"), "刪除這個工作項目…（會移到回收筒）");
  // 上層（User Story 10）只能移除關聯，不能從這裡刪除。
  assert.equal(await page.locator(".issue-body li", { hasText: "User Story 10" }).locator(".ado-link-delete").count(), 0);
  await del.click();
  const dialog = page.locator("dialog[open]", { hasText: "刪除 Task 1002「畫面切版（手機）」？" });
  await dialog.waitFor();
  // 子項目底下沒有子項目：不顯示那段提醒；焦點在「取消」。
  assert.doesNotMatch(await dialog.textContent(), /子項目/);
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), "取消");
  const reads = async () => (await calls(page)).filter((c) => c.cmd === "ado_work_item" && c.args.id === 1001).length;
  const before = await reads();
  await dialog.getByRole("button", { name: "刪除" }).click();
  await page.locator(".toast", { hasText: "已刪除 Task 1002「畫面切版（手機）」" }).waitFor();
  assert.deepEqual(await deletes(page), [{ id: 1002 }]);
  // 只拿掉那一列：子項目那一組沒有了，標題的數字從 2 變成 1；不重新讀取顯示中的 1001，分頁留著。
  await rel.waitFor({ state: "detached" });
  const sec = page.locator('.ado-sec[data-kind="relations"]');
  assert.equal(await sec.locator(".ado-sec-head h2").textContent(), "相關工作項目（1）");
  assert.equal(await sec.locator("h3", { hasText: "子項目" }).count(), 0);
  assert.equal(await sec.locator("li", { hasText: "User Story 10" }).count(), 1);
  await page.waitForTimeout(300);
  assert.equal(await reads(), before);
  assert.equal(await tab(page).count(), 1);
  assert.deepEqual(errors, []);
  await context.close();
});

test("在同一個分頁點進子項目再刪除：回到上一頁（上層），「復原」換回子項目，上一頁還是上層", async () => {
  const CHILD = { ...ITEM, ...base(1002, "畫面切版（手機）"), description: "<p>手機版</p>", relations: [{ ...base(1001, "畫面切版"), link: "parent" }] };
  const { page, context, errors } = await openItem({ ...DESKTOP, ado_work_item: { $by: "id", values: { 1001: ITEM, 1002: CHILD } } });
  // 內容裡的連結：在同一個分頁往下走。
  await page.locator(".issue-body li", { hasText: "Task 1002" }).locator("a").first().click();
  await page.locator(".issue-pane .issue-body", { hasText: "手機版" }).waitFor();
  assert.equal(await page.locator("#tab-bar .tab", { hasText: "畫面切版（手機）" }).count(), 1);
  await page.keyboard.press("Control+Shift+P");
  await page.locator("dialog[open] input").first().fill("刪除目前的工作項目");
  await page.locator("dialog[open] [role=option]", { hasText: "工作項目：刪除目前的工作項目…" }).first().click();
  await page.locator("dialog[open]", { hasText: "刪除 Task 1002「畫面切版（手機）」？" }).getByRole("button", { name: "刪除" }).click();
  const toast = page.locator(".toast", { hasText: "已刪除 Task 1002「畫面切版（手機）」" });
  await toast.waitFor();
  // 同一個分頁回到上層，沒有關掉。
  await page.locator("#tab-bar .tab", { hasText: "畫面切版（手機）" }).waitFor({ state: "detached" });
  await page.locator(".issue-pane .issue-body", { hasText: "說明" }).waitFor();
  assert.equal(await tab(page).count(), 1);
  await toast.getByRole("button", { name: "復原" }).click();
  await page.locator(".issue-pane .issue-body", { hasText: "手機版" }).waitFor();
  assert.deepEqual(restores(await calls(page)), [{ project: "產品", id: 1002 }]);
  await page.locator('.issue-pane button[title^="返回上一頁：畫面切版"]').click();
  await page.locator(".issue-pane .issue-body", { hasText: "說明" }).waitFor();
  assert.deepEqual(errors, []);
  await context.close();
});
