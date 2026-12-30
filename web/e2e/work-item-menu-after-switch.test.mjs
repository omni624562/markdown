/**
 * 開了兩個工作項目的分頁，切回前一個之後，上面的選單（狀態、優先順序、新增日期…）還是打得開、改得到。
 * 兩個分頁上的按鈕同名，後開的那個會把前一個的選單換掉。用假的原生端（見 helpers.mjs）。
 * 先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { calls, open } from "./helpers.mjs";

const item = (id, title, state) => ({
  id,
  title,
  state,
  kind: "Task",
  project: "產品",
  assignedTo: "王小明",
  changed: "2026-10-30T00:00:00Z",
  priority: 2,
  webUrl: `https://ado.test/c/產品/_workitems/edit/${id}`,
  createdBy: "李大同",
  area: "產品",
  iteration: "產品",
  tags: [],
  description: "<p>說明</p>",
  details: null,
  rev: 1,
  relations: [],
  attachments: [],
  comments: [],
});
const desktop = {
  ado_account: { url: "https://ado.test/c", name: "王小明" },
  ado_work_item: { $by: "id", values: { 42: item(42, "部署到正式環境", "Active"), 43: item(43, "補測試報告", "New") } },
  ado_work_item_states: [["New", "Active", "Resolved", "Closed"]],
  ado_work_item_update: null,
};

async function openItem(page, id, title) {
  await page.keyboard.press("Control+P");
  await page.locator("dialog[open] input").first().fill(`#${id}`);
  await page.locator("dialog[open] [role=option]").first().waitFor();
  await page.keyboard.press("Enter");
  await page.locator(".ado-hero h1", { hasText: title }).waitFor();
}

test("切回前一個工作項目的分頁，狀態選單還是打得開、改得到那一張", async () => {
  const { page, context, errors } = await open({ desktop });
  await openItem(page, 42, "部署到正式環境");
  await openItem(page, 43, "補測試報告");
  // 切回第一張的分頁。
  await page.locator(".tab", { hasText: "部署到正式環境" }).click();
  await page.locator(".ado-hero h1", { hasText: "部署到正式環境" }).waitFor();
  await page.locator("button#wi-edit-state").click();
  const menu = page.locator("#wi-edit-state-popover:popover-open");
  await menu.waitFor({ timeout: 5000 });
  assert.equal(await page.locator("#wi-edit-state-popover").count(), 1, "同名的選單只有一個");
  // 打勾的是這一張的狀態，改的也是這一張。
  assert.equal(await menu.locator("[aria-checked=true]").textContent(), "Active");
  await menu.locator("button", { hasText: "Resolved" }).click();
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "ado_work_item_update"));
  const update = (await calls(page)).find((c) => c.cmd === "ado_work_item_update");
  assert.equal(update.args.id, 42);
  // 再切到第二張：它的選單也還在。
  await page.locator(".tab", { hasText: "補測試報告" }).click();
  await page.locator(".ado-hero h1", { hasText: "補測試報告" }).waitFor();
  await page.locator("button#wi-edit-state").click();
  await menu.waitFor({ timeout: 5000 });
  assert.equal(await menu.locator("[aria-checked=true]").textContent(), "New");
  assert.deepEqual(errors, []);
  await context.close();
});

test("切回前一個工作項目的分頁（沒有改過、換回留著的畫面），右上角的「Teams」還在", async () => {
  const { page, context, errors } = await open({ desktop: { ...desktop, ado_work_item_rev: 1 } });
  await openItem(page, 42, "部署到正式環境");
  const teams = page.locator("button#issue-teams");
  await teams.waitFor({ state: "visible" });
  await openItem(page, 43, "補測試報告");
  await page.locator(".tab", { hasText: "部署到正式環境" }).click();
  await page.locator(".ado-hero h1", { hasText: "部署到正式環境" }).waitFor();
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "ado_work_item_rev"));
  await teams.waitFor({ state: "visible", timeout: 5000 });
  await teams.click();
  assert.deepEqual(await page.locator("#issue-teams-popover:popover-open button").allTextContents(), ["李大同（建立者）", "其他人…"]);
  assert.deepEqual(errors, []);
  await context.close();
});
