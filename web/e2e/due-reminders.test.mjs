/**
 * 目標日期的提醒與標題列的通知鈴鐺（app/notifications.ts）：指派給我的工作項目目標日期到了，過了設定的時刻發一則
 * Windows 通知（好幾個合成一則、同一天不重發），可以提前幾個工作天開始每天提醒；有時刻的在到期前多久（預設 1 小時）
 * 再發一次，工作列的圖示跟著閃；鈴鐺上有數字（也送給原生端畫在工作列與系統匣），清單分組列出，可以打開、不再提醒、
 * 全部已讀；查詢失敗時清單上寫出原因與「重試」；工作項目清單上也標出今天到期與過期的。
 * 用假的原生端（見 helpers.mjs），時間固定在台灣時間 2026-12-03（週四）。先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { calls, open, setNow } from "./helpers.mjs";

const TZ = "Asia/Taipei";
/** 台灣時間 2026-12-03 的幾點幾分。 */
const at = (time) => new Date(`2026-12-03T${time}:00+08:00`);

const item = (id, title, targetDate, more = {}) => ({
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
  ...more,
});
const detail = (w) => ({ ...w, createdBy: "李大同", area: "產品", iteration: "產品", tags: [], description: "<p>說明</p>", details: null, rev: 3, relations: [], attachments: [], comments: [] });

const TODAY = item(101, "更新憑證", "2026-12-02T16:00:00Z"); // 台灣 12/03 00:00
const TONIGHT = item(102, "部署到正式環境", "2026-12-03T14:00:00Z"); // 台灣 12/03 22:00
const OVERDUE = item(103, "補測試報告", "2026-11-30T16:00:00Z"); // 台灣 12/01
const TOMORROW = item(104, "寫發行說明", "2026-12-03T16:00:00Z"); // 台灣 12/04
const LATER = item(105, "下週才到期", "2026-12-08T16:00:00Z");
const DUE = [OVERDUE, TODAY, TONIGHT, TOMORROW, LATER];

const desktop = (more = {}) => ({
  ado_account: { url: "https://ado.test/c", name: "王小明" },
  ado_work_items: [[]],
  ado_work_items_due: [DUE],
  ado_work_item: { $by: "id", values: Object.fromEntries(DUE.map((w) => [w.id, detail(w)])) },
  ...more,
});
const dueNotices = async (page) => (await calls(page)).filter((c) => c.cmd === "notify_due_items");
const dueQueries = async (page) => (await calls(page)).filter((c) => c.cmd === "ado_work_items_due");
const bell = (page) => page.locator("#top-notifications");
const badge = (page) => page.locator("#top-notifications .top-bell-badge");
const popover = (page) => page.locator("#notifications-popover");
const check = (page) => page.evaluate(() => window.__fake.emit("tray-check", null));
const groupRows = (page, group) => popover(page).locator(`[data-group="${group}"] .notif-title`).allTextContents();

test("過了設定的時刻才發通知，好幾張合成一則；同一天不重發（重開也不重發）", async () => {
  const { page, context, errors } = await open({ desktop: desktop(), timezoneId: TZ, now: at("08:30") });
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "ado_work_items_due"));
  // 一次查詢：到下一個工作天再多留兩天（伺服器比日期用它的時區，回來再用當地日期分）。
  assert.deepEqual((await dueQueries(page))[0].args, { before: "2026-12-06" });
  await page.waitForTimeout(300);
  assert.equal((await dueNotices(page)).length, 0, "還沒到 9:00，不發");
  await badge(page).getByText("4").waitFor();

  await setNow(page, at("09:05"));
  await check(page);
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "notify_due_items"));
  const [notice] = await dueNotices(page);
  assert.equal(notice.args.soon, false);
  assert.equal(notice.args.flash, false, "每天那一次不閃工作列");
  assert.deepEqual(
    notice.args.items.map((w) => [w.id, w.days, w.time]),
    [
      [101, 0, null],
      [102, 0, "22:00"],
      [103, -2, null],
      [104, 1, null],
    ],
  );
  assert.equal(notice.args.items[0].title, "更新憑證");
  await check(page);
  await page.waitForFunction(() => window.__fake.calls.filter((c) => c.cmd === "ado_work_items_due").length >= 3);
  await page.waitForTimeout(200);
  assert.equal((await dueNotices(page)).length, 1, "同一天只發一次");

  await page.reload();
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "ado_work_items_due"));
  await badge(page).getByText("4").waitFor();
  await page.waitForTimeout(300);
  assert.equal((await dueNotices(page)).length, 0, "重開之後也不重發");
  assert.deepEqual(errors, []);
  await context.close();
});

test("比較晚才開（10:30）：開啟後的第一次檢查就發", async () => {
  const { page, context, errors } = await open({ desktop: desktop({ ado_work_items_due: [[TODAY]] }), timezoneId: TZ, now: at("10:30") });
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "notify_due_items"));
  assert.deepEqual((await dueNotices(page))[0].args.items, [{ id: 101, title: "更新憑證", kind: "Task", days: 0, time: null }]);
  assert.deepEqual(errors, []);
  await context.close();
});

test("有時刻的：到期前 1 小時再提醒一次，只發一次", async () => {
  const { page, context, errors } = await open({ desktop: desktop(), timezoneId: TZ, now: at("09:05") });
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "notify_due_items"));
  await setNow(page, at("20:30"));
  await check(page);
  await page.waitForFunction(() => window.__fake.calls.filter((c) => c.cmd === "ado_work_items_due").length >= 2);
  await page.waitForTimeout(200);
  assert.equal((await dueNotices(page)).length, 1, "還有 1 個半小時，不發");
  await setNow(page, at("21:05"));
  await check(page);
  await page.waitForFunction(() => window.__fake.calls.filter((c) => c.cmd === "notify_due_items").length === 2);
  const soon = (await dueNotices(page))[1];
  assert.equal(soon.args.soon, true);
  assert.equal(soon.args.flash, true, "到期前那一則讓工作列的圖示閃");
  assert.deepEqual(soon.args.items, [{ id: 102, title: "部署到正式環境", kind: "Task", days: 0, time: "22:00", minutes: 55 }]);
  await setNow(page, at("21:20"));
  await check(page);
  await page.waitForFunction(() => window.__fake.calls.filter((c) => c.cmd === "ado_work_items_due").length >= 4);
  await page.waitForTimeout(200);
  assert.equal((await dueNotices(page)).length, 2, "到期前 1 小時那一次只發一次");
  // 時刻過了、當天還沒結束：仍列在「今天到期」。
  await setNow(page, at("23:00"));
  await bell(page).click();
  assert.deepEqual(await groupRows(page, "today"), ["更新憑證", "部署到正式環境"]);
  assert.deepEqual(errors, []);
  await context.close();
});

test("「有時刻的，提前多久再提醒一次」選「不提醒」就不發那一次", async () => {
  const { page, context, errors } = await open({
    desktop: desktop({ load_settings: JSON.stringify({ dueNotifySoon: "0" }) }),
    timezoneId: TZ,
    now: at("09:05"),
  });
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "notify_due_items"));
  await setNow(page, at("21:05"));
  await check(page);
  await page.waitForFunction(() => window.__fake.calls.filter((c) => c.cmd === "ado_work_items_due").length >= 2);
  await page.waitForTimeout(300);
  assert.equal((await dueNotices(page)).length, 1);
  assert.deepEqual(errors, []);
  await context.close();
});

test("鈴鐺：數字與清單分組、時刻；點一列打開工作項目並算已讀；不再提醒；全部已讀", async () => {
  const { page, context, errors } = await open({ desktop: desktop(), timezoneId: TZ, now: at("09:05") });
  await badge(page).getByText("4").waitFor();
  assert.equal(await bell(page).getAttribute("aria-label"), "通知：4 則沒看過");
  await bell(page).click();
  await popover(page).locator(".notif-group").first().waitFor();
  assert.deepEqual(await popover(page).locator(".notif-group .menu-head").allTextContents(), ["今天到期（2）", "已過期（1）", "即將到期（1）"]);
  assert.deepEqual(await groupRows(page, "today"), ["更新憑證", "部署到正式環境"]);
  assert.deepEqual(await groupRows(page, "overdue"), ["補測試報告"]);
  assert.deepEqual(await groupRows(page, "next"), ["寫發行說明"]);
  assert.deepEqual(await popover(page).locator(".notif-meta").allTextContents(), [
    "Task 101・今天到期",
    "Task 102・今天 22:00 到期",
    "Task 103・過期 2 天・目標日期 12/1",
    "Task 104・明天到期・目標日期 12/4",
  ]);
  assert.equal(await popover(page).getByText("下週才到期").count(), 0);

  // 點一列：打開那張工作項目，算已讀（清單還在）。
  await popover(page).locator('.notif-item[data-id="102"] .notif-open').click();
  await page.locator(".issue-view, .issue-body").first().waitFor();
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "ado_work_item" && c.args.id === 102));
  assert.equal(await popover(page).evaluate((el) => el.matches(":popover-open")), false);
  await badge(page).getByText("3").waitFor();
  await bell(page).click();
  assert.equal(await popover(page).locator('.notif-item[data-id="102"]').evaluate((el) => el.classList.contains("unread")), false);
  assert.equal(await popover(page).locator('.notif-item[data-id="101"]').evaluate((el) => el.classList.contains("unread")), true);

  // 不再提醒：這一張從清單拿掉，數字跟著少；重開也不回來。
  await popover(page).locator('.notif-item[data-id="103"] .notif-mute').click();
  await popover(page).locator('.notif-item[data-id="103"]').waitFor({ state: "detached" });
  assert.equal(await popover(page).locator('[data-group="overdue"]').count(), 0);
  await badge(page).getByText("2").waitFor();

  // 全部標示為已讀：數字歸零，清單保留。
  await popover(page).locator("#notif-read-all").click();
  await page.waitForFunction(() => document.querySelector("#top-notifications .top-bell-badge").hidden);
  assert.equal(await popover(page).locator(".notif-item").count(), 3);
  assert.equal(await popover(page).locator(".notif-item.unread").count(), 0);
  assert.equal(await popover(page).locator("#notif-read-all").isDisabled(), true);
  assert.equal(await bell(page).getAttribute("aria-label"), "通知");

  await page.reload();
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "ado_work_items_due"));
  await bell(page).click();
  await popover(page).locator(".notif-group").first().waitFor();
  assert.equal(await popover(page).locator('.notif-item[data-id="103"]').count(), 0, "不再提醒的重開也不列");
  assert.equal(await popover(page).locator(".notif-item").count(), 3, "清單在重開之後還在");
  assert.equal(await badge(page).isHidden(), true, "已讀的重開也還是已讀");
  await page.waitForTimeout(200);
  assert.ok((await dueNotices(page)).every((c) => !c.args.items.some((w) => w.id === 103)), "不再提醒的不發通知");
  assert.deepEqual(errors, []);
  await context.close();
});

test("不再提醒之後目標日期被改了：重新提醒", async () => {
  const moved = { ...OVERDUE, targetDate: "2026-12-02T16:00:00Z" };
  const { page, context, errors } = await open({ desktop: desktop({ ado_work_items_due: [[OVERDUE], [moved]] }), timezoneId: TZ, now: at("08:00") });
  await badge(page).getByText("1").waitFor();
  await bell(page).click();
  await popover(page).locator('.notif-item[data-id="103"] .notif-mute').click();
  await popover(page).getByText("目前沒有通知").waitFor();
  await page.keyboard.press("Escape");
  await check(page);
  await badge(page).getByText("1").waitFor();
  await bell(page).click();
  assert.deepEqual(await groupRows(page, "today"), ["補測試報告"]);
  assert.deepEqual(errors, []);
  await context.close();
});

test("清單是空的：顯示「目前沒有通知」；還沒讀到時顯示「讀取中…」", async () => {
  const { page, context, errors } = await open({
    desktop: desktop({ ado_work_items_due: [{ $delay: 600, value: [] }] }),
    timezoneId: TZ,
    now: at("09:05"),
  });
  await bell(page).waitFor();
  await bell(page).click();
  await popover(page).getByText("讀取中…").waitFor();
  await popover(page).getByText("目前沒有通知").waitFor();
  assert.equal(await popover(page).getByText("讀取中…").count(), 0);
  assert.equal(await badge(page).isHidden(), true);
  assert.equal(await popover(page).locator("#notif-settings").isVisible(), true);
  assert.deepEqual(errors, []);
  await context.close();
});

test("很矮的視窗、很多項目、很長的標題：清單留在視窗內，可以捲到最後一項與「通知設定…」", async () => {
  const many = Array.from({ length: 40 }, (_, i) => item(200 + i, `第 ${i + 1} 個：${"很長的標題".repeat(12)}`, "2026-12-02T16:00:00Z"));
  const viewport = { width: 700, height: 320 };
  const { page, context, errors } = await open({ desktop: desktop({ ado_work_items_due: [many] }), timezoneId: TZ, now: at("09:05"), viewport });
  await badge(page).getByText("40").waitFor();
  await bell(page).click();
  await popover(page).locator(".notif-item").first().waitFor();
  const inside = async () => {
    const r = await popover(page).evaluate((el) => {
      const b = el.getBoundingClientRect();
      return { left: b.left, top: b.top, right: b.right, bottom: b.bottom, scrollable: el.scrollHeight > el.clientHeight, wide: el.scrollWidth > el.clientWidth };
    });
    assert.ok(r.left >= 0 && r.top >= 0 && r.right <= viewport.width && r.bottom <= viewport.height, `清單在視窗內：${JSON.stringify(r)}`);
    return r;
  };
  const r = await inside();
  assert.equal(r.scrollable, true, "太高時可以捲動");
  assert.equal(r.wide, false, "很長的標題截掉，不會撐出橫向捲軸");
  // 先列 5 項，其餘收在「再顯示 35 項」：捲到它、點得到（沒被下面的「通知設定…」蓋住）。
  assert.equal(await popover(page).locator(".notif-item").count(), 5);
  assert.equal(await popover(page).locator('[data-group="today"] .menu-head').textContent(), "今天到期（40）");
  const more = popover(page).locator("#notif-more-today");
  assert.equal((await more.textContent()).trim(), "再顯示 35 項");
  await more.scrollIntoViewIfNeeded();
  await more.click();
  await page.waitForFunction(() => document.querySelectorAll("#notifications-popover .notif-item").length === 40);
  await inside();
  const last = popover(page).locator(".notif-item").last();
  await last.scrollIntoViewIfNeeded();
  // 最後一項沒有被固定在下面的「通知設定…」蓋住，點得到。
  await last.locator(".notif-mute").click();
  await page.waitForFunction(() => document.querySelectorAll("#notifications-popover .notif-item").length === 39);
  await inside();
  await popover(page).locator("#notif-settings").click();
  await page.locator("dialog[open].settings #setting-dueNotify").waitFor();
  assert.equal(await page.locator("dialog[open].settings #setting-dueNotify").isVisible(), true, "打開設定的通知那一區");
  assert.deepEqual(errors, []);
  await context.close();
});

test("設定：目標日期的提醒預設開、9:00；關掉就不查也不提醒，再打開馬上生效", async () => {
  const { page, context, errors } = await open({
    desktop: desktop({ load_settings: JSON.stringify({ dueNotify: false }) }),
    timezoneId: TZ,
    now: at("09:05"),
  });
  await bell(page).waitFor();
  await page.waitForTimeout(400);
  assert.equal((await dueQueries(page)).length, 0, "關掉時不查");
  assert.equal((await dueNotices(page)).length, 0);
  assert.equal(await badge(page).isHidden(), true);
  await check(page);
  await page.waitForTimeout(300);
  assert.equal((await dueQueries(page)).length, 0);

  await bell(page).click();
  await popover(page).getByText("目前沒有通知").waitFor();
  await popover(page).locator("#notif-settings").click();
  const dialog = page.locator("dialog[open].settings");
  await dialog.locator("#setting-dueNotify").waitFor();
  assert.equal(await dialog.locator("#setting-dueNotify").isChecked(), false);
  // 關掉時底下幾項用不到，不顯示。
  for (const key of ["dueNotifyAt", "dueNotifyLead", "dueNotifySoon", "dueNotifyFlash"]) assert.equal(await dialog.locator(`#setting-${key}`).isVisible(), false, key);
  await dialog.locator("#setting-dueNotify").click();
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "notify_due_items"));
  assert.equal(await dialog.locator("#setting-dueNotifyAt").inputValue(), "09:00");
  assert.equal(await dialog.locator("#setting-dueNotifyLead").inputValue(), "1");
  assert.equal(await dialog.locator("#setting-dueNotifySoon").inputValue(), "60");
  assert.equal(await dialog.locator("#setting-dueNotifyFlash").isChecked(), true);
  assert.deepEqual(await dialog.locator("#setting-dueNotifyLead option").allTextContents(), ["不提前", "1 個工作天（預設）", "2 個工作天", "3 個工作天", "5 個工作天", "10 個工作天"]);
  assert.deepEqual(await dialog.locator("#setting-dueNotifySoon option").allTextContents(), [
    "不提醒",
    "15 分鐘",
    "30 分鐘",
    "1 小時（預設）",
    "2 小時",
    "3 小時",
    "4 小時",
    "5 小時",
    "6 小時",
    "8 小時",
    "12 小時",
  ]);
  assert.equal(await dialog.locator("#setting-dueNotifyAt option").count(), 48);
  await badge(page).getByText("4").waitFor();
  // 「提前幾個工作天開始提醒」選「不提前」：明天到期的不列。
  await dialog.locator("#setting-dueNotifyLead").selectOption("0");
  await badge(page).getByText("3").waitFor();
  // 「提前多久再提醒一次」選「不提醒」：閃工作列的開關用不到，藏起來；選回來又出現。
  await dialog.locator("#setting-dueNotifySoon").selectOption("0");
  await dialog.locator("#setting-dueNotifyFlash").waitFor({ state: "hidden" });
  await dialog.locator("#setting-dueNotifySoon").selectOption("300");
  await dialog.locator("#setting-dueNotifyFlash").waitFor({ state: "visible" });
  assert.deepEqual(errors, []);
  await context.close();
});

test("設定的時刻改晚：還沒到就不發，改了馬上生效", async () => {
  const { page, context, errors } = await open({
    desktop: desktop({ load_settings: JSON.stringify({ dueNotifyAt: "14:00" }) }),
    timezoneId: TZ,
    now: at("10:00"),
  });
  await badge(page).getByText("4").waitFor();
  await page.waitForTimeout(300);
  assert.equal((await dueNotices(page)).length, 0);
  await page.keyboard.press("Control+,");
  const dialog = page.locator("dialog[open].settings");
  await dialog.waitFor();
  await dialog.getByRole("tab", { name: /Azure DevOps/ }).click();
  await dialog.locator("#setting-dueNotifyAt").selectOption("09:30");
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "notify_due_items"));
  assert.equal((await dueQueries(page)).length, 1, "改時刻不必再問伺服器");
  assert.deepEqual(errors, []);
  await context.close();
});

test("舊版的兩個開關（關掉的）：換成「不提前」「不提醒」，行為和原本一樣", async () => {
  const { page, context, errors } = await open({
    desktop: desktop({ load_settings: JSON.stringify({ dueNotifyBefore: false, dueNotifyHourBefore: false }) }),
    timezoneId: TZ,
    now: at("09:05"),
  });
  await badge(page).getByText("3").waitFor();
  assert.deepEqual((await dueQueries(page))[0].args, { before: "2026-12-05" }, "不提前：查到今天再多留兩天");
  assert.deepEqual(
    (await dueNotices(page))[0].args.items.map((w) => w.id),
    [101, 102, 103],
  );
  await setNow(page, at("21:05"));
  await check(page);
  await page.waitForFunction(() => window.__fake.calls.filter((c) => c.cmd === "ado_work_items_due").length >= 2);
  await page.waitForTimeout(300);
  assert.equal((await dueNotices(page)).length, 1, "不提醒：到期前不再發");
  await page.keyboard.press("Control+,");
  const dialog = page.locator("dialog[open].settings");
  await dialog.getByRole("tab", { name: /Azure DevOps/ }).click();
  assert.equal(await dialog.locator("#setting-dueNotifyLead").inputValue(), "0");
  assert.equal(await dialog.locator("#setting-dueNotifySoon").inputValue(), "0");
  assert.equal(await dialog.locator("#setting-dueNotifyFlash").isVisible(), false);
  assert.deepEqual(errors, []);
  await context.close();
});

test("提前 2 個工作天：選單改了馬上重新查；週一到期的在週四、週五、週一各提醒一次，同一天不重發", async () => {
  const MONDAY = item(110, "季度盤點", "2026-12-06T16:00:00Z"); // 台灣 12/07（週一）
  const day = (d, time = "09:05") => new Date(`2026-12-${d}T${time}:00+08:00`);
  const { page, context, errors } = await open({ desktop: desktop({ ado_work_items_due: [[MONDAY, LATER]] }), timezoneId: TZ, now: day("03") });
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "ado_work_items_due"));
  await page.waitForTimeout(300);
  // 預設提前 1 個工作天：週四還不提醒週一到期的。
  assert.equal((await dueNotices(page)).length, 0);
  assert.equal(await badge(page).isHidden(), true);
  await page.keyboard.press("Control+,");
  const dialog = page.locator("dialog[open].settings");
  await dialog.getByRole("tab", { name: /Azure DevOps/ }).click();
  await dialog.locator("#setting-dueNotifyLead").selectOption("2");
  // 馬上生效：重新查（查到第 2 個工作天再多留兩天），列進鈴鐺並提醒。
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "notify_due_items"));
  assert.deepEqual((await dueQueries(page)).at(-1).args, { before: "2026-12-09" });
  assert.equal((await dueQueries(page)).length, 2);
  await badge(page).getByText("1").waitFor();
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  const sent = async () => (await dueNotices(page)).map((c) => c.args.items.map((w) => [w.id, w.days]));
  assert.deepEqual(await sent(), [[[110, 4]]]);
  await bell(page).click();
  assert.deepEqual(await popover(page).locator(".notif-group .menu-head").allTextContents(), ["即將到期（1）"]);
  assert.deepEqual(await popover(page).locator(".notif-meta").allTextContents(), ["Task 110・4 天後到期・目標日期 12/7"]);
  await page.keyboard.press("Escape");
  const recheck = async () => {
    const n = (await dueQueries(page)).length;
    await check(page);
    await page.waitForFunction((n) => window.__fake.calls.filter((c) => c.cmd === "ado_work_items_due").length > n, n);
    await page.waitForTimeout(200);
  };
  await recheck();
  assert.equal((await sent()).length, 1, "同一天只發一次");
  // 週五早上還沒到 9:00 不發；過了再發一次。
  await setNow(page, day("04", "08:00"));
  await recheck();
  assert.equal((await sent()).length, 1);
  await setNow(page, day("04"));
  await recheck();
  await recheck();
  assert.deepEqual(await sent(), [[[110, 4]], [[110, 3]]]);
  // 週一當天：今天到期，再提醒一次；「下週才到期」的那一張（週三）也進到 2 個工作天以內。
  await setNow(page, day("07"));
  await recheck();
  await recheck();
  assert.deepEqual(await sent(), [[[110, 4]], [[110, 3]], [[110, 0], [105, 2]]]);
  assert.ok((await dueNotices(page)).every((c) => c.args.soon === false && c.args.flash === false));
  assert.deepEqual(errors, []);
  await context.close();
});

test("提前 5 小時：22:00 到期的在 17:00 提醒一次（寫還有多久、閃工作列），不重發；關掉閃爍就不閃", async () => {
  const { page, context, errors } = await open({
    desktop: desktop({ load_settings: JSON.stringify({ dueNotifySoon: "300" }) }),
    timezoneId: TZ,
    now: at("09:05"),
  });
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "notify_due_items"));
  const recheck = async () => {
    const n = (await dueQueries(page)).length;
    await check(page);
    await page.waitForFunction((n) => window.__fake.calls.filter((c) => c.cmd === "ado_work_items_due").length > n, n);
    await page.waitForTimeout(200);
  };
  await setNow(page, at("16:50"));
  await recheck();
  assert.equal((await dueNotices(page)).length, 1, "還有 5 小時 10 分鐘，不發");
  await setNow(page, at("17:00"));
  await recheck();
  const all = await dueNotices(page);
  assert.equal(all.length, 2);
  assert.deepEqual(all[1].args, { items: [{ id: 102, title: "部署到正式環境", kind: "Task", days: 0, time: "22:00", minutes: 300 }], soon: true, flash: true });
  assert.deepEqual(
    all.map((c) => c.args.flash),
    [false, true],
    "只有到期前那一則閃工作列",
  );
  for (const time of ["17:20", "21:05", "21:59"]) {
    await setNow(page, at(time));
    await recheck();
  }
  assert.equal((await dueNotices(page)).length, 2, "同一張同一個目標日期只發一次（到了原本的 1 小時前也不再發）");
  assert.deepEqual(errors, []);
  await context.close();

  const quiet = await open({
    desktop: desktop({ load_settings: JSON.stringify({ dueNotifySoon: "30", dueNotifyFlash: false }) }),
    timezoneId: TZ,
    now: at("21:30"),
  });
  await quiet.page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "notify_due_items"));
  await quiet.page.waitForTimeout(300);
  // 比較晚才開、剛好也在到期前 30 分鐘內：寫在每天那一則裡，不另外發，也不閃。
  const sent = await dueNotices(quiet.page);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].args.soon, false);
  assert.equal(sent[0].args.flash, false);
  assert.deepEqual(quiet.errors, []);
  await quiet.context.close();

  const off = await open({
    desktop: desktop({ load_settings: JSON.stringify({ dueNotifySoon: "30", dueNotifyFlash: false }) }),
    timezoneId: TZ,
    now: at("09:05"),
  });
  await off.page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "notify_due_items"));
  await setNow(off.page, at("21:30"));
  await check(off.page);
  await off.page.waitForFunction(() => window.__fake.calls.filter((c) => c.cmd === "notify_due_items").length === 2);
  const late = (await dueNotices(off.page))[1];
  assert.deepEqual([late.args.soon, late.args.flash, late.args.items[0].minutes], [true, false, 30], "設定關掉就不閃");
  assert.deepEqual(off.errors, []);
  await off.context.close();
});

test("「提前多久」改長：那個時刻已經過了但還沒到期的馬上補發一次（不必再問伺服器）；再改也不重發", async () => {
  const { page, context, errors } = await open({ desktop: desktop(), timezoneId: TZ, now: at("09:05") });
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "notify_due_items"));
  await setNow(page, at("18:00"));
  await check(page);
  await page.waitForFunction(() => window.__fake.calls.filter((c) => c.cmd === "ado_work_items_due").length >= 2);
  await page.waitForTimeout(200);
  assert.equal((await dueNotices(page)).length, 1, "預設 1 小時前：18:00 還不發");
  const queries = (await dueQueries(page)).length;
  await page.keyboard.press("Control+,");
  const dialog = page.locator("dialog[open].settings");
  await dialog.getByRole("tab", { name: /Azure DevOps/ }).click();
  // 改成 2 小時：20:00 還沒到，不發。
  await dialog.locator("#setting-dueNotifySoon").selectOption("120");
  await page.waitForTimeout(300);
  assert.equal((await dueNotices(page)).length, 1);
  // 改成 5 小時：17:00 已經過了、22:00 還沒到，補發一次，寫實際還有多久（4 小時）。
  await dialog.locator("#setting-dueNotifySoon").selectOption("300");
  await page.waitForFunction(() => window.__fake.calls.filter((c) => c.cmd === "notify_due_items").length === 2);
  const soon = (await dueNotices(page))[1];
  assert.deepEqual(soon.args, { items: [{ id: 102, title: "部署到正式環境", kind: "Task", days: 0, time: "22:00", minutes: 240 }], soon: true, flash: true });
  await dialog.locator("#setting-dueNotifySoon").selectOption("720");
  await dialog.locator("#setting-dueNotifySoon").selectOption("60");
  await page.waitForTimeout(300);
  assert.equal((await dueNotices(page)).length, 2, "發過了，再改也不重發");
  assert.equal((await dueQueries(page)).length, queries, "改「提前多久」不必再問伺服器");
  assert.deepEqual(errors, []);
  await context.close();
});

test("不提前、提前 12 小時：明天一早到期的在前一晚提醒，並列進鈴鐺的「即將到期」", async () => {
  const MORNING = item(120, "交接會議", "2026-12-04T00:00:00Z"); // 台灣 12/04 08:00
  const { page, context, errors } = await open({
    desktop: desktop({ ado_work_items_due: [[MORNING]], load_settings: JSON.stringify({ dueNotifyLead: "0", dueNotifySoon: "720" }) }),
    timezoneId: TZ,
    now: at("19:00"),
  });
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "ado_work_items_due"));
  await page.waitForTimeout(300);
  assert.equal((await dueNotices(page)).length, 0);
  assert.equal(await badge(page).isHidden(), true);
  await setNow(page, at("20:00"));
  await check(page);
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "notify_due_items"));
  assert.deepEqual((await dueNotices(page))[0].args, { items: [{ id: 120, title: "交接會議", kind: "Task", days: 1, time: "08:00", minutes: 720 }], soon: true, flash: true });
  await badge(page).getByText("1").waitFor();
  await bell(page).click();
  assert.deepEqual(await popover(page).locator(".notif-group .menu-head").allTextContents(), ["即將到期（1）"]);
  assert.deepEqual(await popover(page).locator(".notif-meta").allTextContents(), ["Task 120・明天 08:00 到期・目標日期 12/4 08:00"]);
  await check(page);
  await page.waitForFunction(() => window.__fake.calls.filter((c) => c.cmd === "ado_work_items_due").length >= 3);
  await page.waitForTimeout(200);
  assert.equal((await dueNotices(page)).length, 1, "只發到期前那一次，不另外當成每天的提醒");
  assert.deepEqual(errors, []);
  await context.close();
});

test("沒看過的數字告訴原生端（工作列的數字、系統匣的紅點與提示文字）：變了才呼叫，不重複", async () => {
  const { page, context, errors } = await open({ desktop: desktop(), timezoneId: TZ, now: at("09:05") });
  const badges = async () =>
    (await calls(page)).filter((c) => c.cmd === "set_notice_badge").map(({ args }) => ({ count: args.count, summary: args.summary }));
  await badge(page).getByText("4").waitFor();
  assert.deepEqual(await badges(), [{ count: 4, summary: "今天到期 2、已過期 1、即將到期 1" }]);
  // 再檢查幾次、打開清單：數字沒變就不再呼叫。
  for (let i = 0; i < 2; i++) {
    const n = (await dueQueries(page)).length;
    await check(page);
    await page.waitForFunction((n) => window.__fake.calls.filter((c) => c.cmd === "ado_work_items_due").length > n, n);
  }
  await bell(page).click();
  await popover(page).locator(".notif-item").first().waitFor();
  await page.waitForTimeout(200);
  assert.equal((await badges()).length, 1);
  // 看了一張、不再提醒一張、全部已讀：每次變動各呼叫一次，最後歸零。
  await popover(page).locator('.notif-item[data-id="102"] .notif-open').click();
  await badge(page).getByText("3").waitFor();
  await bell(page).click();
  await popover(page).locator('.notif-item[data-id="103"] .notif-mute').click();
  await badge(page).getByText("2").waitFor();
  await popover(page).locator("#notif-read-all").click();
  await page.waitForFunction(() => document.querySelector("#top-notifications .top-bell-badge").hidden);
  await page.waitForTimeout(200);
  const all = await badges();
  assert.deepEqual(all, [
    { count: 4, summary: "今天到期 2、已過期 1、即將到期 1" },
    { count: 3, summary: "今天到期 1、已過期 1、即將到期 1" },
    { count: 2, summary: "今天到期 1、即將到期 1" },
    { count: 0, summary: "" },
  ]);
  // 數字和鈴鐺上的一樣；重開之後沒有沒看過的，就不呼叫。
  await page.reload();
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "ado_work_items_due"));
  await page.waitForTimeout(300);
  assert.deepEqual(await badges(), []);
  // 系統匣的「通知」、有通知時按系統匣圖示：原生端送來 notification-due（0），打開通知清單。
  await page.evaluate(() => window.__fake.emit("notification-due", 0));
  await popover(page).locator(".notif-item").first().waitFor();
  assert.deepEqual(errors, []);
  await context.close();
});

test("沒有連線、提醒關掉：不呼叫原生端；提醒打開、關掉時數字跟著出現、歸零", async () => {
  const none = await open({ desktop: { ado_account: null }, timezoneId: TZ, now: at("09:05") });
  await none.page.waitForTimeout(400);
  assert.equal((await calls(none.page)).filter((c) => c.cmd === "set_notice_badge").length, 0);
  assert.deepEqual(none.errors, []);
  await none.context.close();

  const { page, context, errors } = await open({
    desktop: desktop({ load_settings: JSON.stringify({ dueNotify: false }) }),
    timezoneId: TZ,
    now: at("09:05"),
  });
  const badges = async () => (await calls(page)).filter((c) => c.cmd === "set_notice_badge").map((c) => c.args.count);
  await bell(page).waitFor();
  await page.waitForTimeout(300);
  assert.deepEqual(await badges(), []);
  await page.keyboard.press("Control+,");
  const dialog = page.locator("dialog[open].settings");
  await dialog.getByRole("tab", { name: /Azure DevOps/ }).click();
  await dialog.locator("#setting-dueNotify").click();
  await badge(page).getByText("4").waitFor();
  await dialog.locator("#setting-dueNotify").click();
  await page.waitForFunction(() => document.querySelector("#top-notifications .top-bell-badge").hidden);
  assert.deepEqual(await badges(), [4, 0]);
  assert.deepEqual(errors, []);
  await context.close();
});

test("查詢失敗：清單最上面寫出原因與「重試」，仍顯示上次查到的，不跳 Windows 通知；查成功就消失", async () => {
  const failed = { $error: "連線逾時：ado.test 沒有回應" };
  const { page, context, errors } = await open({ desktop: desktop({ ado_work_items_due: [DUE, failed, failed, [TODAY]] }), timezoneId: TZ, now: at("08:30") });
  await badge(page).getByText("4").waitFor();
  const error = popover(page).locator("#notif-error");
  await bell(page).click();
  await popover(page).locator(".notif-item").first().waitFor();
  assert.equal(await error.count(), 0, "查得到時沒有那一列");
  await page.keyboard.press("Escape");
  // 背景檢查失敗（過了 9:00）：上次查到的照樣提醒，但不會因為失敗多跳通知。
  await setNow(page, at("09:05"));
  await check(page);
  await page.waitForFunction(() => window.__fake.calls.filter((c) => c.cmd === "ado_work_items_due").length >= 2);
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "notify_due_items"));
  await page.waitForTimeout(200);
  const notified = (await calls(page)).filter((c) => c.cmd.startsWith("notify_"));
  assert.deepEqual(
    notified.map((c) => [c.cmd, c.args.items.length]),
    [["notify_due_items", 4]],
  );
  // 打開清單（剛查過，一分鐘內不會自動再查）。
  await bell(page).click();
  await error.waitFor();
  assert.equal(await error.locator(".notif-error-text").textContent(), "查不到到期的工作項目：連線逾時：ado.test 沒有回應");
  assert.equal(await popover(page).locator("#notif-retry").textContent(), "重試");
  assert.equal(await popover(page).locator(".notif-item").count(), 4, "仍然顯示上次查到的內容");
  // 那一列在清單最上面（標題下面、項目上面），沒有撐出橫向捲軸。
  const order = await popover(page).evaluate((el) => [...el.children].map((c) => c.className.split(" ")[0]));
  assert.deepEqual(order, ["notif-head", "notif-error", "notif-body", "notif-foot"]);
  assert.equal(await popover(page).evaluate((el) => el.scrollWidth <= el.clientWidth), true);
  // 重試又失敗：那一列還在；再重試成功：消失，清單換成新查到的。
  const before = (await dueQueries(page)).length;
  await popover(page).locator("#notif-retry").click();
  await page.waitForFunction((n) => window.__fake.calls.filter((c) => c.cmd === "ado_work_items_due").length > n, before);
  await page.waitForTimeout(200);
  assert.equal(await error.count(), 1);
  assert.equal(await popover(page).locator(".notif-item").count(), 4);
  await popover(page).locator("#notif-retry").click();
  await error.waitFor({ state: "detached" });
  assert.deepEqual(await groupRows(page, "today"), ["更新憑證"]);
  assert.equal(await popover(page).locator(".notif-item").count(), 1);
  assert.equal((await calls(page)).filter((c) => c.cmd.startsWith("notify_")).length, 1, "失敗與重試都不跳 Windows 通知");
  assert.deepEqual(errors, []);
  await context.close();
});

test("第一次就查不到（沒有上次的內容）、很長的錯誤訊息、很矮的視窗：寫出原因與「重試」，不寫「目前沒有通知」，留在視窗內", async () => {
  const long = `無法連線到伺服器：${"https://ado.test/c/產品/_apis/wit/wiql ".repeat(12)}`;
  const viewport = { width: 700, height: 320 };
  const { page, context, errors } = await open({
    desktop: desktop({ ado_work_items_due: [{ $error: long }, { $delay: 500, value: [TODAY] }] }),
    timezoneId: TZ,
    now: at("09:05"),
    viewport,
  });
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "ado_work_items_due"));
  await page.waitForTimeout(200);
  // 打開清單時剛查過（一分鐘內）不會自動再查：看得到失敗的那一列。
  await bell(page).click();
  const error = popover(page).locator("#notif-error");
  await error.waitFor();
  assert.equal(await popover(page).getByText("目前沒有通知").count(), 0);
  assert.equal((await dueNotices(page)).length, 0);
  const r = await popover(page).evaluate((el) => {
    const b = el.getBoundingClientRect();
    const retry = el.querySelector("#notif-retry").getBoundingClientRect();
    return { left: b.left, top: b.top, right: b.right, bottom: b.bottom, wide: el.scrollWidth > el.clientWidth, retryRight: retry.right, retryWidth: retry.width };
  });
  assert.ok(r.left >= 0 && r.top >= 0 && r.right <= viewport.width && r.bottom <= viewport.height, `清單在視窗內：${JSON.stringify(r)}`);
  assert.equal(r.wide, false, "很長的訊息不會撐出橫向捲軸");
  assert.ok(r.retryWidth >= 40 && r.retryRight <= r.right, `「重試」沒被擠掉：${JSON.stringify(r)}`);
  // 重試中：按鈕寫「讀取中…」、不能再按；成功後換成查到的內容。
  await popover(page).locator("#notif-retry").click();
  await popover(page).locator("#notif-retry:disabled").waitFor();
  assert.equal(await popover(page).locator("#notif-retry").textContent(), "讀取中…");
  await error.waitFor({ state: "detached" });
  assert.deepEqual(await groupRows(page, "today"), ["更新憑證"]);
  assert.deepEqual(errors, []);
  await context.close();
});

test("點通知：好幾張時打開通知清單，只有一張時直接打開那一張；指令面板也打得開清單", async () => {
  const { page, context, errors } = await open({ desktop: desktop(), timezoneId: TZ, now: at("09:05") });
  await badge(page).getByText("4").waitFor();
  await page.evaluate(() => window.__fake.emit("notification-due", 0));
  await popover(page).locator(".notif-item").first().waitFor();
  assert.equal(await popover(page).evaluate((el) => el.matches(":popover-open")), true);
  await page.keyboard.press("Escape");
  await page.evaluate(() => window.__fake.emit("notification-due", 101));
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "ado_work_item" && c.args.id === 101));
  await badge(page).getByText("3").waitFor();
  await page.keyboard.press("Control+Shift+P");
  const input = page.locator("dialog[open] input").first();
  await input.fill("通知清單");
  await page.keyboard.press("Enter");
  await popover(page).locator(".notif-item").first().waitFor();
  assert.deepEqual(errors, []);
  await context.close();
});

test("工作項目面板：今天到期與已過期的在列上標出來（有時刻的寫時刻），明天的與已結束的不標", async () => {
  const list = [TODAY, TONIGHT, OVERDUE, TOMORROW, item(106, "已經做完", "2026-11-30T16:00:00Z", { state: "Closed" }), item(107, "沒有目標日期", null)];
  const { page, context, errors } = await open({ desktop: desktop({ ado_work_items: [list] }), timezoneId: TZ, now: at("09:05") });
  await page.locator("#side-tab-workitems").click();
  const row = (id) => page.locator(`#workitems-host .workitem[data-id="${id}"]`);
  await row(101).waitFor();
  assert.equal(await row(101).locator(".workitem-due.today").textContent(), "今天到期");
  assert.equal(await row(102).locator(".workitem-due.today").textContent(), "今天 22:00 到期");
  assert.equal(await row(103).locator(".workitem-due.overdue").textContent(), "過期 2 天");
  assert.equal(await row(103).locator(".workitem-due").getAttribute("title"), "目標日期 12/1");
  for (const id of [104, 106, 107]) assert.equal(await row(id).locator(".workitem-due").count(), 0, `${id} 不標`);
  // 標記不會把那一行撐出去。
  const fits = await row(102).evaluate((el) => el.scrollWidth <= el.clientWidth + 1);
  assert.equal(fits, true);
  assert.deepEqual(errors, []);
  await context.close();
});

test("現有的「新指派給你」與 Wiki 頁面被改了的通知也收進清單，點了打開", async () => {
  const WIKI = { id: "w1", name: "Contoso.wiki", project: "Contoso", projectId: "p1", code: false, repositoryId: "r1", mappedPath: "/", version: "wikiMaster", webUrl: "https://ado.test/c/Contoso/_wiki/wikis/Contoso.wiki" };
  // 最近才指派的（已讀而且超過 7 天的會被清掉，見 notice-list.test.mjs）。
  const mine = [item(301, "新的工作", null, { changed: "2026-12-02T09:00:00Z" }), item(302, "另一個新的", null, { changed: "2026-12-02T08:00:00Z" })];
  const { page, context, errors } = await open({
    desktop: desktop({
      ado_work_items: [mine],
      ado_work_items_due: [[]],
      ado_work_item: { $by: "id", values: { 301: detail(mine[0]) } },
      ado_wikis: [[WIKI]],
      ado_wiki_pages: [[{ path: "/安裝說明", id: 1, children: [] }]],
      ado_wiki_page: { content: "# 安裝說明\n\n步驟", webUrl: null, etag: "v1" },
      ado_wiki_page_etag: "v2",
    }),
    timezoneId: TZ,
    now: at("09:05"),
  });
  // 第一次使用時清單上的都算看過；把記錄清掉，模擬兩個都是新指派的。
  await page.evaluate(() => {
    localStorage.setItem("md-editor:workitem-seen", "{}");
    localStorage.removeItem("md-editor:wi-notified");
    localStorage.removeItem("md-editor:notices");
  });
  await page.reload();
  await page.click("#side-tab-wiki");
  await page.click('#wiki-host .wiki-page[data-path="/安裝說明"]');
  await page.locator(".issue-body", { hasText: "步驟" }).waitFor();
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
    document.hasFocus = () => false;
  });
  await check(page);
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "notify_wiki_pages"));
  // 新指派的在使用中時不跳 Windows 通知（原本就這樣），但鈴鐺裡看得到。
  await badge(page).getByText("3").waitFor();
  await bell(page).click();
  assert.deepEqual(await popover(page).locator(".notif-group .menu-head").allTextContents(), ["新指派或有更新（2）", "開著的 Wiki 頁面被改了（1）"]);
  assert.deepEqual(await groupRows(page, "assigned"), ["新的工作", "另一個新的"]);
  assert.match(await popover(page).locator('[data-group="assigned"] .notif-meta').first().textContent(), /^Task 301・新指派給你・/);
  assert.deepEqual(await groupRows(page, "wiki"), ["安裝說明"]);
  await popover(page).locator('.notif-item[data-id="301"] .notif-open').click();
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "ado_work_item" && c.args.id === 301));
  await badge(page).getByText("2").waitFor();
  // 重開之後還在（保留最近的幾筆）。
  await page.reload();
  await bell(page).click();
  await popover(page).locator('[data-group="wiki"]').waitFor();
  assert.deepEqual(await groupRows(page, "assigned"), ["新的工作", "另一個新的"]);
  assert.deepEqual(errors, []);
  await context.close();
});

test("沒有連線 Azure DevOps：鈴鐺藏起來（和助理按鈕一樣）；700px 寬的視窗裡鈴鐺不會擠壞搜尋框與視窗按鈕", async () => {
  const none = await open({ desktop: { ado_account: null }, timezoneId: TZ, now: at("09:05") });
  await none.page.waitForTimeout(300);
  assert.equal(await bell(none.page).isHidden(), true);
  assert.equal((await dueQueries(none.page)).length, 0);
  assert.deepEqual(none.errors, []);
  await none.context.close();

  const viewport = { width: 700, height: 600 };
  const { page, context, errors } = await open({
    desktop: desktop({ custom_title_bar: true, load_settings: JSON.stringify({ claudeApiEnabled: true }) }),
    timezoneId: TZ,
    now: at("09:05"),
    viewport,
  });
  await badge(page).getByText("4").waitFor();
  const boxes = await page.evaluate(() => {
    const box = (sel) => {
      const el = document.querySelector(sel);
      if (!el || el.hidden) return null;
      const r = el.getBoundingClientRect();
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width };
    };
    return {
      search: box("#title-search"),
      bell: box("#top-notifications"),
      assistant: box("#top-assistant"),
      left: box('[data-command="toggle-outline"]'),
      controls: box(".window-controls"),
      topbar: box(".topbar"),
      scroll: document.documentElement.scrollWidth,
    };
  });
  assert.ok(boxes.search.width >= 100, `搜尋框還有寬度：${JSON.stringify(boxes.search)}`);
  assert.ok(boxes.search.right <= boxes.bell.left, "鈴鐺在搜尋框右邊，不重疊");
  if (boxes.assistant) assert.ok(boxes.bell.right <= boxes.assistant.left, "鈴鐺在助理按鈕左邊");
  assert.ok(boxes.bell.right <= boxes.left.left, "鈴鐺在側邊欄開關左邊");
  assert.ok(boxes.controls && boxes.left.right <= boxes.controls.left && boxes.controls.right <= viewport.width, `視窗按鈕在最右邊、沒被擠出去：${JSON.stringify(boxes.controls)}`);
  assert.ok(boxes.bell.top >= boxes.topbar.top && boxes.bell.bottom <= boxes.topbar.bottom, "鈴鐺在標題列裡");
  assert.equal(boxes.scroll, viewport.width, "沒有橫向捲軸");
  // 中等寬度（搜尋框在正中間）：右邊的按鈕變多了，搜尋框跟著縮，不蓋到鈴鐺。
  for (const width of [760, 1000, 1280]) {
    await page.setViewportSize({ width, height: 600 });
    await page.waitForFunction(() => {
      const s = document.querySelector("#title-search").getBoundingClientRect();
      const b = document.querySelector("#top-notifications").getBoundingClientRect();
      return s.right <= b.left && s.width >= 140;
    });
  }
  await page.setViewportSize(viewport);
  // 鈴鐺是按鈕：按住它不會拖曳視窗。
  await bell(page).click();
  await popover(page).locator(".notif-item").first().waitFor();
  assert.ok(!(await calls(page)).some((c) => c.cmd === "window_control" && c.args?.action === "drag"), "按鈴鐺不會拖曳視窗");
  assert.deepEqual(errors, []);
  await context.close();
});
