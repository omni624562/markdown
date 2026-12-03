/**
 * 目標日期的提醒與標題列的通知鈴鐺（app/notifications.ts）：指派給我的工作項目目標日期到了，過了設定的時刻發一則
 * Windows 通知（好幾個合成一則、同一天不重發），有時刻的在到期前 1 小時再發一次；鈴鐺上有數字，清單分組列出，
 * 可以打開、不再提醒、全部已讀；工作項目清單上也標出今天到期與過期的。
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
  assert.deepEqual(soon.args.items, [{ id: 102, title: "部署到正式環境", kind: "Task", days: 0, time: "22:00" }]);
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

test("設定關掉「有時刻的在 1 小時前再提醒一次」就不發那一次", async () => {
  const { page, context, errors } = await open({
    desktop: desktop({ load_settings: JSON.stringify({ dueNotifyHourBefore: false }) }),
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
  assert.deepEqual(await popover(page).locator(".notif-group .menu-head").allTextContents(), ["今天到期（2）", "已過期（1）", "明天到期（1）"]);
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
  // 關掉時底下三項用不到，不顯示。
  assert.equal(await dialog.locator("#setting-dueNotifyAt").isVisible(), false);
  await dialog.locator("#setting-dueNotify").click();
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "notify_due_items"));
  assert.equal(await dialog.locator("#setting-dueNotifyAt").inputValue(), "09:00");
  assert.equal(await dialog.locator("#setting-dueNotifyBefore").isChecked(), true);
  assert.equal(await dialog.locator("#setting-dueNotifyHourBefore").isChecked(), true);
  assert.equal(await dialog.locator("#setting-dueNotifyAt option").count(), 48);
  await badge(page).getByText("4").waitFor();
  // 「前一個工作天也提醒」關掉：明天到期的不列。
  await dialog.locator("#setting-dueNotifyBefore").click();
  await badge(page).getByText("3").waitFor();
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
  const mine = [item(301, "新的工作", null), item(302, "另一個新的", null)];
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
