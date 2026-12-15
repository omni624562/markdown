/**
 * 專注在一個工作項目（app/focus.ts）：工作項目標頭的「專注」開始，狀態列顯示編號與經過的時間；
 * 從狀態列結束時，把今天專注過的整理成每日筆記的「專注紀錄」段落（樣式可以在狀態列的選單換），標頭的按鈕換回「專注」。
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
  // 預設是「表格加總計」：放在「## 專注紀錄」段落裡，最後一列是合計。
  assert.ok(
    saved.text.endsWith(
      [
        "## 專注紀錄",
        "",
        "| 時間 | 工作項目 | 時長 |",
        "|---|---|---|",
        "| 09:05–10:20 | [User Story 4218 產品首頁效能調整](https://ado.test/c/產品/_workitems/edit/4218) | 1 小時 15 分 |",
        "| **合計** | | **1 小時 15 分** |",
        "",
      ].join("\n"),
    ),
    saved.text,
  );
  assert.equal(await status.isHidden(), true);
  await page.locator(".toast", { hasText: "已結束專注（1 小時 15 分），寫進今天的筆記了。" }).waitFor();

  // 再專注一次，從狀態列的選單換成「精簡加總」：整段依新的樣式重排，兩次都在。
  await page.locator(".tab", { hasText: "4218" }).click();
  await focusBtn.click();
  await status.waitFor();
  await setNow(page, "2026-12-15T10:50:00+08:00");
  await status.click();
  await page.locator("[role^=menuitem]", { hasText: "專注紀錄的樣式" }).hover();
  await page.locator("[role^=menuitem]", { hasText: "精簡加總" }).click();
  await status.click();
  await page.locator("[role^=menuitem]", { hasText: "結束專注" }).click();
  await page.waitForFunction(() => window.__fake.calls.filter((c) => c.cmd === "save_file").length === 3);
  const again = (await calls(page)).filter((c) => c.cmd === "save_file").at(-1).args.text;
  assert.ok(
    again.endsWith(
      [
        "## 專注紀錄 · 1 小時 45 分",
        "",
        "- `09:05` **1h15m** [#4218 產品首頁效能調整](https://ado.test/c/產品/_workitems/edit/4218)",
        "- `10:20` **30m** [#4218 產品首頁效能調整](https://ado.test/c/產品/_workitems/edit/4218)",
        "",
      ].join("\n"),
    ),
    again,
  );
  assert.equal((again.match(/## 專注紀錄/g) ?? []).length, 1);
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
