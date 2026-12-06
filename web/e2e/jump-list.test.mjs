/**
 * Windows 工作列的跳躍清單：「工作」分類的動作（新增文件、開啟檔案…、開啟資料夾…、立即檢查）。
 * oMarker 開著時原生端送 `jump-task` 事件；從清單打開 oMarker 時，啟動後問一次 `startup_task`。
 * 先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { calls, open } from "./helpers.mjs";

const tabCount = (page) => page.locator("#tab-bar .tab").count();

test("跳躍清單：開著時點「新增文件」開新分頁、「開啟檔案…」「開啟資料夾…」跳出選擇對話框、「立即檢查」馬上檢查", async () => {
  const { page, context, errors } = await open({
    desktop: { ado_account: { url: "https://ado.test/c", name: "王小明" }, ado_work_items: [[]], open_file: null, open_folder: null },
  });
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "startup_task"));
  // 第一次收掉一開始的空白文件，第二次再多一個分頁（和按 Ctrl+N 一樣）。
  await page.evaluate(() => window.__fake.emit("jump-task", "new"));
  await page.waitForFunction(() => document.activeElement?.closest(".cm-editor"));
  const before = await tabCount(page);
  await page.evaluate(() => window.__fake.emit("jump-task", "new"));
  await page.waitForFunction((n) => document.querySelectorAll("#tab-bar .tab").length === n + 1, before);

  for (const [task, cmd] of [["open", "open_file"], ["open-folder", "open_folder"]]) {
    await page.evaluate((name) => window.__fake.emit("jump-task", name), task);
    await page.waitForFunction((c) => window.__fake.calls.some((x) => x.cmd === c), cmd);
  }

  const n = (await calls(page)).length;
  await page.evaluate(() => window.__fake.emit("jump-task", "check"));
  await page.waitForFunction((n) => window.__fake.calls.slice(n).some((c) => c.cmd === "ado_work_items"), n);

  // 不認得的名稱什麼都不做。
  const tabs = await tabCount(page);
  await page.evaluate(() => window.__fake.emit("jump-task", "rm"));
  await page.waitForTimeout(200);
  assert.equal(await tabCount(page), tabs);
  assert.deepEqual(errors, []);
  await context.close();
});

test("跳躍清單：從清單打開 oMarker（啟動時帶「新增文件」），分頁讀回來之後開新分頁", async () => {
  const { page, context, errors } = await open({ desktop: { startup_task: "new" } });
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "startup_task"));
  // 開始頁收起來，游標在新文件的編輯區。
  await page.waitForFunction(() => document.activeElement?.closest(".cm-editor"));
  assert.deepEqual(errors, []);
  await context.close();
});

test("跳躍清單：一般啟動（沒帶動作）不開新文件", async () => {
  const { page, context, errors } = await open({ desktop: {} });
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "startup_task"));
  await page.waitForTimeout(300);
  assert.equal(await page.evaluate(() => !!document.activeElement?.closest(".cm-editor")), false);
  assert.deepEqual(errors, []);
  await context.close();
});
