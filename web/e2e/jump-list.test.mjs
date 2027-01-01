/**
 * Windows 工作列的跳躍清單：「工作」分類的動作（新增文件、開啟檔案…、開啟資料夾…、立即檢查）。
 * oMarker 開著時原生端送 `jump-task` 事件；從清單打開 oMarker 時，啟動後問一次 `startup_task`。
 * 先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { calls, open, settingsService } from "./helpers.mjs";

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

// ── 「通知」分類 ──
const TZ = "Asia/Taipei";
const item = (id, title, targetDate) => ({
  id,
  title,
  state: "Active",
  kind: "Task",
  project: "產品",
  assignedTo: "王小明",
  changed: "2026-11-20T00:00:00Z",
  priority: 2,
  webUrl: `https://ado.test/c/產品/_workitems/edit/${id}`,
  targetDate,
});
const detail = (w) => ({ ...w, createdBy: "李大同", area: "產品", iteration: "產品", tags: [], description: "<p>說明</p>", details: null, rev: 3, relations: [], attachments: [], comments: [] });
const DUE = [
  item(101, "更新憑證", "2026-12-02T16:00:00Z"),
  item(102, "部署到正式環境", "2026-12-03T14:00:00Z"),
  item(103, "補測試報告", "2026-11-30T16:00:00Z"),
];
const lastJump = (page) => page.evaluate(() => window.__fake.calls.filter((c) => c.cmd === "set_jump_notices").at(-1)?.args ?? null);
const adoDesktop = (settings = {}) => ({
  ado_account: { url: "https://ado.test/c", name: "王小明" },
  ado_work_items: [[]],
  ado_work_items_due: [DUE],
  ado_work_item: { $by: "id", values: Object.fromEntries(DUE.map((w) => [w.id, detail(w)])) },
  load_settings: JSON.stringify(settings),
});

test("跳躍清單的「通知」：送出鈴鐺裡沒看過的標題與總數；點一則就打開那個工作項目、算已讀", async () => {
  const { page, context, errors } = await open({ desktop: adoDesktop(), timezoneId: TZ, now: new Date("2026-12-03T09:05:00+08:00") });
  await page.locator("#top-notifications .top-bell-badge").getByText("3").waitFor();
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "set_jump_notices" && c.args.total === 3));
  const sent = await lastJump(page);
  assert.equal(sent.total, 3);
  assert.deepEqual(
    sent.items.map((x) => x.title),
    ["更新憑證", "部署到正式環境", "補測試報告"],
    "和鈴鐺一樣：今天到期的在前，再來是已過期的",
  );

  await page.evaluate(() => window.__fake.emit("jump-task", "notice:103"));
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "ado_work_item" && c.args.id === 103));
  await page.locator("#top-notifications .top-bell-badge").getByText("2").waitFor();
  await page.waitForFunction(() => window.__fake.calls.filter((c) => c.cmd === "set_jump_notices").at(-1).args.total === 2);
  assert.deepEqual(
    (await lastJump(page)).items.map((x) => x.id),
    [101, 102],
  );

  // 「看全部通知（n）…」打開鈴鐺的清單。
  await page.evaluate(() => window.__fake.emit("jump-task", "notices"));
  await page.locator("#notifications-popover").waitFor();
  assert.deepEqual(errors, []);
  await context.close();
});

test("跳躍清單的「通知」：設定成只顯示數字時不送標題", async () => {
  const { page, context, errors } = await open({
    desktop: adoDesktop({ jumpListTitles: false }),
    timezoneId: TZ,
    now: new Date("2026-12-03T09:05:00+08:00"),
  });
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "set_jump_notices" && c.args.total === 3));
  assert.deepEqual(await lastJump(page), { items: [], total: 3 });
  // Windows 通知也不帶標題（只有類型、編號與有幾則）。
  const shown = (await calls(page)).filter((c) => c.cmd === "notify_due_items" || c.cmd === "notify_work_items").flatMap((c) => c.args.items);
  assert.ok(shown.length > 0);
  assert.ok(shown.every((x) => x.title === "" && x.id && x.kind));
  // 設定在 Azure DevOps 的「通知」裡；打開之後馬上送出標題。
  await page.keyboard.press("Control+,");
  await page.locator("dialog[open].settings").waitFor();
  await settingsService(page, "Azure DevOps");
  const box = page.locator("#setting-jumpListTitles");
  assert.equal(await box.isChecked(), false);
  await box.check();
  await page.waitForFunction(() => window.__fake.calls.filter((c) => c.cmd === "set_jump_notices").at(-1).args.items.length === 3);
  assert.deepEqual(errors, []);
  await context.close();
});
