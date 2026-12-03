/**
 * 系統匣選單的「通知」子選單、工作列圖示的右鍵選單（app/notifications.ts → set_notice_badge）：沒看過的前幾則連同數字送給原生端，
 * 順序和鈴鐺的清單一樣；在那裡點了一則（原生端送回 `notice-open`）就和在清單上點一樣打開它、算已讀；「全部標示為已讀」
 * （`notice-read-all`）也一樣。工作列右鍵選單可以在設定裡關掉。
 * 用假的原生端（見 helpers.mjs），時間固定在台灣時間 2026-12-03（週四）09:05。先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { calls, open } from "./helpers.mjs";

const TZ = "Asia/Taipei";
const NOW = new Date("2026-12-03T09:05:00+08:00");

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
  item(103, "補測試報告", "2026-11-30T16:00:00Z"), // 台灣 12/01：過期
  item(101, "更新憑證", "2026-12-02T16:00:00Z"), // 台灣 12/03 00:00
  item(102, "部署到正式環境", "2026-12-03T14:00:00Z"), // 台灣 12/03 22:00
  item(104, "寫發行說明", "2026-12-03T16:00:00Z"), // 台灣 12/04
];
const desktop = (more = {}) => ({
  ado_account: { url: "https://ado.test/c", name: "王小明" },
  ado_work_items: [[]],
  ado_work_items_due: [DUE],
  ado_work_item: { $by: "id", values: Object.fromEntries(DUE.map((w) => [w.id, detail(w)])) },
  ...more,
});
const badges = async (page) => (await calls(page)).filter((c) => c.cmd === "set_notice_badge").map((c) => c.args);
const last = async (page) => (await badges(page)).at(-1);
const badge = (page) => page.locator("#top-notifications .top-bell-badge");

test("沒看過的前幾則照清單的順序送給原生端；從選單點一則就打開它、算已讀", async () => {
  const { page, context, errors } = await open({ desktop: desktop(), timezoneId: TZ, now: NOW });
  await badge(page).getByText("4").waitFor();
  const sent = await last(page);
  assert.equal(sent.count, 4);
  assert.equal(sent.jump, true, "預設也列在工作列的右鍵選單");
  assert.deepEqual(sent.items, [
    { key: "due:101", label: "今天到期：更新憑證", group: "今天到期" },
    { key: "due:102", label: "今天 22:00 到期：部署到正式環境", group: "今天到期" },
    { key: "due:103", label: "過期 2 天：補測試報告", group: "已過期" },
    { key: "due:104", label: "明天到期：寫發行說明", group: "即將到期" },
  ]);

  // 原生端選單上點了第二則：打開那個工作項目，數字少一，選單上也拿掉。
  await page.evaluate(() => window.__fake.emit("notice-open", "due:102"));
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "ado_work_item" && c.args.id === 102));
  await badge(page).getByText("3").waitFor();
  assert.deepEqual(
    (await last(page)).items.map((i) => i.key),
    ["due:101", "due:103", "due:104"],
  );

  // 已經不在的（例如另一邊先看過了）：打開通知清單。
  await page.evaluate(() => window.__fake.emit("notice-open", "wi:999"));
  await page.locator("#notifications-popover:popover-open").waitFor();
  await page.keyboard.press("Escape");

  // 系統匣的「全部標示為已讀」。
  await page.evaluate(() => window.__fake.emit("notice-read-all", null));
  await page.waitForFunction(() => document.querySelector("#top-notifications .top-bell-badge").hidden);
  const cleared = await last(page);
  assert.equal(cleared.count, 0);
  assert.deepEqual(cleared.items, []);
  assert.deepEqual(errors, []);
  await context.close();
});

test("超過 10 則只送前 10 則；設定關掉工作列右鍵選單時 jump 是 false（系統匣照樣列）", async () => {
  const many = Array.from({ length: 12 }, (_, i) => item(200 + i, `工作 ${i + 1}`, "2026-12-02T16:00:00Z"));
  const { page, context, errors } = await open({
    desktop: desktop({ ado_work_items_due: [many], load_settings: JSON.stringify({ noticeJumpList: false }) }),
    timezoneId: TZ,
    now: NOW,
  });
  await badge(page).getByText("12").waitFor();
  const sent = await last(page);
  assert.equal(sent.count, 12);
  assert.equal(sent.items.length, 10);
  assert.equal(sent.jump, false);

  // 打開設定：馬上告訴原生端（列回工作列的右鍵選單）。
  await page.keyboard.press("Control+,");
  const dialog = page.locator("dialog[open].settings");
  await dialog.getByRole("tab", { name: /Azure DevOps/ }).click();
  await dialog.locator("#setting-noticeJumpList").click();
  await page.waitForFunction(() => window.__fake.calls.filter((c) => c.cmd === "set_notice_badge").at(-1)?.args.jump === true);
  assert.equal((await last(page)).items.length, 10);
  assert.deepEqual(errors, []);
  await context.close();
});
