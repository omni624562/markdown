/**
 * 工作項目、Wiki 頁面的動作（複製成 Markdown、保留離線、刪除…）在標頭有看得到的「更多」按鈕，
 * 不是只藏在分頁的右鍵選單；指令面板也找得到。用假的原生端（見 helpers.mjs）。
 * 先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { open } from "./helpers.mjs";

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

test("工作項目的標頭有「更多」：列出和分頁右鍵一樣的動作，指令面板也找得到", async () => {
  const { page, context, errors } = await open({ desktop });
  await openItem(page, 42, "部署到正式環境");
  const more = page.locator("button#issue-more");
  await more.waitFor({ state: "visible" });
  // 滑鼠移上去的說明只列這一頁有的動作：工作項目沒有「新增子頁面」。
  await more.hover();
  const tip = await more.evaluate((b) => b.dataset.tip ?? b.title);
  assert.match(tip, /^更多動作：插入連結到目前的文件、/);
  assert.doesNotMatch(tip, /新增子頁面/);
  await more.click();
  const menu = page.locator("#issue-more-popover:popover-open");
  await menu.waitFor({ timeout: 5000 });
  const items = await menu.locator("[role=menuitem], [role=menuitemcheckbox]").allInnerTexts();
  for (const want of ["插入連結到目前的文件", "複製成 Markdown 文件", "刪除工作項目…"]) {
    assert.ok(items.some((x) => x.includes(want)), `${want}：${JSON.stringify(items)}`);
  }
  // 工作項目沒有子頁面：Wiki 才有的動作不列出。
  assert.ok(!items.some((x) => x.includes("新增子頁面")), JSON.stringify(items));
  await page.keyboard.press("Escape");
  // 分頁的右鍵選單也有同樣的動作（右鍵只是捷徑）。
  await page.locator(".tab", { hasText: "部署到正式環境" }).click({ button: "right" });
  await page.locator(".menu:popover-open", { hasText: "複製成 Markdown 文件" }).waitFor({ timeout: 5000 });
  await page.keyboard.press("Escape");
  // 指令面板。
  await page.keyboard.press("Control+Shift+P");
  await page.locator("dialog.palette[open] input").fill("複製成 Markdown");
  await page.locator("dialog.palette[open] [role=option]", { hasText: "顯示中的工作項目或 Wiki 頁面：複製成 Markdown 文件" }).waitFor({ timeout: 5000 });
  assert.deepEqual(errors, []);
  await context.close();
});
