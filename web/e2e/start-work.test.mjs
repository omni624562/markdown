/**
 * oMarker 同時是編輯器和工作台：連上 Azure DevOps 時，起始頁多一區「指派給我的工作項目」，點了打開那一張；
 * 左側圖示列的工作項目、Wiki 緊接在檔案後面。用假的原生端（見 helpers.mjs）。
 * 先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { open } from "./helpers.mjs";

const row = (id, title, state = "Active") => ({
  id,
  title,
  state,
  kind: "Task",
  project: "產品",
  assignedTo: "王小明",
  changed: "2026-10-30T00:00:00Z",
  priority: 2,
  webUrl: `https://ado.test/c/產品/_workitems/edit/${id}`,
});
const ROWS = Array.from({ length: 8 }, (_, i) => row(40 + i, i === 0 ? "部署到正式環境，順便確認備份排程與監控告警的設定都正確無誤" : `工作 ${i}`));
const account = { url: "https://ado.test/c", name: "王小明" };

test("連上 Azure DevOps：起始頁先顯示「讀取中…」，讀到後列出前 6 個，點了打開那一張", async () => {
  const { page, context, errors } = await open({
    desktop: { ado_account: account, ado_work_items: { $delay: 600, value: ROWS }, ado_work_item: null },
  });
  const box = page.locator(".start-work");
  await box.locator(".start-work-note", { hasText: "讀取中…" }).waitFor();
  await box.locator(".start-work-item").first().waitFor();
  assert.equal(await box.locator(".start-work-item").count(), 6);
  assert.match(await box.locator(".start-work-item").first().textContent(), /^40部署到正式環境/);
  // 很長的標題不撐破版面：按鈕寬度不超過右欄。
  const [b, col] = await Promise.all([box.locator(".start-work-item").first().boundingBox(), page.locator(".start-side").boundingBox()]);
  assert.ok(b.x + b.width <= col.x + col.width + 1, JSON.stringify({ b, col }));
  await box.locator(".start-work-item").nth(1).click();
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "ado_work_item" && c.args.id === 41));
  assert.deepEqual(errors, []);
  await context.close();
});

test("沒有指派給我的：說明沒有；沒連上 Azure DevOps 時不顯示這一區", async () => {
  {
    const { page, context, errors } = await open({ desktop: { ado_account: account, ado_work_items: [[]] } });
    await page.locator(".start-work .start-work-note", { hasText: "目前沒有指派給你" }).waitFor();
    assert.equal(await page.locator(".start-work-all").count(), 1);
    assert.deepEqual(errors, []);
    await context.close();
  }
  const { page, context, errors } = await open({ desktop: {} });
  await page.locator(".start-main").waitFor();
  await page.waitForTimeout(300);
  assert.equal(await page.locator(".start-work").count(), 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test("左側圖示列：工作項目、Wiki 緊接在檔案後面", async () => {
  const { page, context, errors } = await open({ desktop: { ado_account: account, ado_work_items: [[]] } });
  await page.locator("#side-tab-workitems:not([hidden])").waitFor();
  const order = await page.locator(".activity-tabs > [role=tab]:not([hidden])").evaluateAll((els) => els.map((b) => b.dataset.panel));
  assert.deepEqual(order.slice(0, 3), ["files", "workitems", "wiki"], JSON.stringify(order));
  assert.deepEqual(errors, []);
  await context.close();
});
