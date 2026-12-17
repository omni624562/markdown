/**
 * 釘在左側圖示列的工作項目結束了就自動拿掉（app/pin-cleanup.ts）：背景檢查一次查完釘著的；
 * 釘著的時候還沒結束、後來才結束的拿掉並提示；本來就是結束的（留著當參考）不動。
 * 先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { calls, open } from "./helpers.mjs";

const item = (id, title, state, kind = "Task") => ({ id, title, state, kind, project: "產品", assignedTo: "王小明", changed: "2026-12-01T00:00:00Z", priority: 2, webUrl: `https://ado.test/c/產品/_workitems/edit/${id}` });
const OPEN = item(301, "結帳頁的優惠券欄位驗證", "Active");
const OLD = item(302, "上一季的發行說明", "Closed", "User Story");

test("釘著的工作項目在網頁上結束了：下一次背景檢查從圖示列拿掉並提示；本來就結束的不動", async () => {
  const { page, context, errors } = await open({
    desktop: {
      ado_account: { url: "https://ado.test/c", name: "王小明" },
      ado_work_items: [[OPEN]],
      ado_work_items_due: [[]],
      ado_work_items_by_ids: [[OPEN, OLD], [{ ...OPEN, state: "Closed" }, OLD]],
    },
  });
  await context.addInitScript(() => {
    localStorage.setItem(
      "md-editor:wiki-shortcuts",
      JSON.stringify([
        { workItem: 301, kind: "Task", title: "結帳頁的優惠券欄位驗證" },
        { workItem: 302, kind: "User Story", title: "上一季的發行說明" },
      ]),
    );
  });
  await page.reload();
  const shortcuts = page.locator(".activity-wiki-page");
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "ado_work_items_by_ids"));
  await page.waitForTimeout(300);
  // 第一次：301 還沒結束（記下來），302 本來就結束了：兩個都留著。
  assert.equal(await shortcuts.count(), 2);
  assert.deepEqual((await calls(page)).find((c) => c.cmd === "ado_work_items_by_ids").args.ids, [301, 302]);

  // 背景檢查：301 結束了，拿掉並提示；302 還在。
  await page.evaluate(() => window.__fake.emit("tray-check", null));
  await page.getByText("Task 301 已經結束，已從左側圖示列移除").waitFor();
  assert.equal(await shortcuts.count(), 1);
  assert.match(await shortcuts.getAttribute("aria-label"), /上一季的發行說明/);
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("md-editor:wiki-shortcuts")));
  assert.deepEqual(saved.map((s) => s.workItem), [302]);
  assert.deepEqual(errors, []);
  await context.close();
});

test("查不到（連不上伺服器）：圖示列不動", async () => {
  const { page, context, errors } = await open({
    desktop: {
      ado_account: { url: "https://ado.test/c", name: "王小明" },
      ado_work_items: [[OPEN]],
      ado_work_items_due: [[]],
      ado_work_items_by_ids: [[OPEN], { $error: "連線逾時" }],
    },
  });
  await context.addInitScript(() => localStorage.setItem("md-editor:wiki-shortcuts", JSON.stringify([{ workItem: 301, kind: "Task", title: "結帳頁的優惠券欄位驗證" }])));
  await page.reload();
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "ado_work_items_by_ids"));
  await page.evaluate(() => window.__fake.emit("tray-check", null));
  await page.waitForFunction(() => window.__fake.calls.filter((c) => c.cmd === "ado_work_items_by_ids").length >= 2);
  await page.waitForTimeout(300);
  assert.equal(await page.locator(".activity-wiki-page").count(), 1);
  assert.deepEqual(errors, []);
  await context.close();
});
