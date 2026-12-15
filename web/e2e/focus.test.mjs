/**
 * 專注在一個工作項目（app/focus.ts）：工作項目標頭的「專注」開始，狀態列顯示編號與經過的時間；
 * 從狀態列結束時，在今天的每日筆記最後面寫一行（時間、工作項目連結、多久），標頭的按鈕換回「專注」。
 * 先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { calls, open, setNow } from "./helpers.mjs";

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
const DETAIL = { ...ITEM, createdBy: "李大同", area: "產品", iteration: "產品", tags: [], description: null, details: null, rev: 3, relations: [], attachments: [], comments: [] };
const DIR = "/notes/每日筆記";
const NOTE = `${DIR}/2026-12-15.md`;

test("專注：標頭開始、狀態列計時；結束時寫進今天的每日筆記", async () => {
  const { page, context, errors } = await open({
    timezoneId: "Asia/Taipei",
    now: "2026-12-15T09:05:00+08:00",
    desktop: {
      startup_target: { kind: "folder", path: "/notes", name: "notes" },
      ado_account: { url: "https://ado.test/c", name: "王小明" },
      ado_work_items: [[ITEM]],
      ado_work_item: DETAIL,
      list_dir: { $by: "path", values: { "/notes": [], [DIR]: [] } },
      list_files: [[]],
      create_entry: { $by: "name", values: { 每日筆記: DIR, "2026-12-15.md": NOTE } },
      reopen_file: { path: NOTE, name: "2026-12-15.md", text: "", encoding: "utf-8" },
      save_file: { status: "saved", path: NOTE, name: "2026-12-15.md" },
    },
  });
  await page.keyboard.press("Control+P");
  await page.locator("dialog[open] input").first().fill("#4218");
  await page.locator("dialog[open] [role=option]").first().waitFor();
  await page.keyboard.press("Enter");
  await page.waitForSelector(".ado-hero");

  const focusBtn = page.locator("#issue-focus");
  assert.equal((await focusBtn.textContent()).trim(), "專注");
  const status = page.locator("#status-focus");
  assert.equal(await status.isHidden(), true);
  await focusBtn.click();
  assert.equal((await focusBtn.textContent()).trim(), "專注中");
  assert.equal(await focusBtn.getAttribute("aria-pressed"), "true");
  await status.waitFor();
  assert.equal((await status.textContent()).trim(), "4218 · 不到 1 分");

  // 一小時十五分之後從狀態列結束。
  await setNow(page, "2026-12-15T10:20:00+08:00");
  await status.click();
  await page.locator("[role^=menuitem]", { hasText: "結束專注" }).click();
  await page.waitForFunction(() => window.__fake.calls.filter((c) => c.cmd === "save_file").length === 2);
  const saved = (await calls(page)).filter((c) => c.cmd === "save_file").at(-1).args;
  assert.equal(saved.path, NOTE);
  assert.ok(
    saved.text.endsWith("- 09:05–10:20 專注 [User Story 4218 產品首頁效能調整](https://ado.test/c/產品/_workitems/edit/4218)（1 小時 15 分）\n"),
    saved.text,
  );
  assert.equal(await status.isHidden(), true);
  await page.locator(".toast", { hasText: "已結束專注（1 小時 15 分），寫進今天的筆記了。" }).waitFor();
  assert.deepEqual(errors, []);
  await context.close();
});

test("專注：指令面板也能開始和結束；重新開啟後還在專注；沒有開資料夾時不寫筆記", async () => {
  const { page, context, errors } = await open({
    desktop: {
      ado_account: { url: "https://ado.test/c", name: "王小明" },
      ado_work_items: [[ITEM]],
      ado_work_item: DETAIL,
    },
  });
  await page.keyboard.press("Control+P");
  await page.locator("dialog[open] input").first().fill("#4218");
  await page.locator("dialog[open] [role=option]").first().waitFor();
  await page.keyboard.press("Enter");
  await page.waitForSelector(".ado-hero");
  await page.keyboard.press("Control+Shift+P");
  await page.locator("dialog[open] input").first().fill("專注在這個工作項目");
  await page.keyboard.press("Enter");
  await page.locator("#status-focus").waitFor();
  assert.equal((await page.locator("#issue-focus").textContent()).trim(), "專注中");
  await page.reload();
  await page.locator("#status-focus").waitFor();
  assert.match(await page.locator("#status-focus").getAttribute("title"), /User Story 4218 產品首頁效能調整/);
  await page.keyboard.press("Control+Shift+P");
  await page.locator("dialog[open] input").first().fill("結束專注");
  await page.keyboard.press("Enter");
  await page.locator(".toast", { hasText: "已結束專注（不到 1 分）。" }).waitFor();
  assert.equal(await page.locator("#status-focus").isHidden(), true);
  assert.deepEqual(errors, []);
  await context.close();
});
