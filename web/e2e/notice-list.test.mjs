/**
 * 通知鈴鐺裡「新指派或有更新」的整理（app/notifications.ts、notice-list.ts）：同一張只列一列並寫出之後有幾次、
 * 最新的在上面、每一組先列 5 項（「再顯示 n 項」展開、「收起」）、已讀而且超過 7 天的清掉；
 * 第一次記下指派給你的清單時，上面的不算新指派。
 * 用假的原生端（見 helpers.mjs），時間固定在台灣時間 2026-12-03 09:05。先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { calls, open } from "./helpers.mjs";

const TZ = "Asia/Taipei";
const NOW = new Date("2026-12-03T09:05:00+08:00");
/** 幾小時前（ISO）。 */
const ago = (hours) => new Date(NOW.getTime() - hours * 3_600_000).toISOString();

const item = (id, title, more = {}) => ({
  id,
  title,
  state: "Active",
  kind: "Task",
  project: "產品",
  assignedTo: "王小明",
  changed: ago(13 * 24),
  priority: 2,
  webUrl: `https://ado.test/c/產品/_workitems/edit/${id}`,
  targetDate: null,
  ...more,
});
const detail = (w) => ({ ...w, createdBy: "李大同", area: "產品", iteration: "產品", tags: [], description: "<p>說明</p>", details: null, rev: 3, relations: [], attachments: [], comments: [] });

/** 舊版存的格式：每一次各一筆，照收到的順序（不是照時間）。 */
const assigned = (id, hours, title = `工作 ${id}`) => ({ key: `wi:${id}`, type: "assigned", title, at: ago(hours), id, kind: "Task" });
const updated = (id, hours, title = `工作 ${id}`) => ({ key: `wi:${id}@${ago(hours)}`, type: "updated", title, at: ago(hours), id, kind: "Task" });

const bell = (page) => page.locator("#top-notifications");
const badge = (page) => page.locator("#top-notifications .top-bell-badge");
const popover = (page) => page.locator("#notifications-popover");
const check = (page) => page.evaluate(() => window.__fake.emit("tray-check", null));
const rows = (page) => popover(page).locator('[data-group="assigned"] .notif-item');
const titles = (page) => popover(page).locator('[data-group="assigned"] .notif-title').allTextContents();
const desktop = (more = {}) => ({
  ado_account: { url: "https://ado.test/c", name: "王小明" },
  ado_work_items: [[]],
  ado_work_items_due: [[]],
  ...more,
});

test("同一張只列一列並寫出次數、最新的在上面、超過 5 項收起來（展開、收起、鍵盤）、7 天前已讀的清掉", async () => {
  const many = [301, 302, 303, 304, 305, 306, 307, 309, 310].map((id) => item(id, `工作 ${id}`));
  const { page, context, errors } = await open({
    desktop: desktop({ ado_work_item: { $by: "id", values: Object.fromEntries(many.map((w) => [w.id, detail(w)])) } }),
    timezoneId: TZ,
    now: NOW,
  });
  await bell(page).waitFor();
  // 舊版存下的紀錄：同一張分成兩列、順序沒照時間。
  const log = [
    updated(301, 3, "很長的標題".repeat(20)),
    assigned(304, 8),
    assigned(305, 13 * 24),
    assigned(306, 13 * 24 + 1),
    assigned(307, 13 * 24 + 2),
    updated(302, 2),
    assigned(301, 4),
    updated(302, 5),
    updated(302, 30),
    assigned(303, 1),
    assigned(309, 8 * 24), // 已讀、8 天前：清掉
    assigned(310, 9 * 24), // 沒讀、9 天前：留著
  ];
  await page.evaluate((log) => {
    localStorage.setItem("md-editor:notices", JSON.stringify(log));
    localStorage.setItem("md-editor:notices-read", JSON.stringify(["wi:309"]));
  }, log);
  await page.reload();
  // 一張只算 1：301、302、303、304、305、306、307、310。
  await badge(page).getByText("8").waitFor();
  await bell(page).click();
  await rows(page).first().waitFor();
  assert.equal(await popover(page).locator('[data-group="assigned"] .menu-head').textContent(), "新指派或有更新（8）");
  assert.deepEqual(await titles(page), ["工作 303", "工作 302", "很長的標題".repeat(20), "工作 304", "工作 310"], "最新的在上面，先列 5 項");
  const metas = await popover(page).locator('[data-group="assigned"] .notif-meta').allTextContents();
  assert.match(metas[1], /^Task 302・有更新（3 次）・/);
  assert.match(metas[2], /^Task 301・新指派給你，之後有更新（1 次）・/);
  assert.match(metas[0], /^Task 303・新指派給你・/);
  const wide = await popover(page).evaluate((el) => el.scrollWidth > el.clientWidth);
  assert.equal(wide, false, "很長的標題截掉");

  // 再顯示：展開全部，焦點移到第一個新出現的項目；最後一列是「收起」。
  const more = popover(page).locator("#notif-more-assigned");
  assert.equal((await more.textContent()).trim(), "再顯示 3 項");
  await more.click();
  assert.deepEqual(await titles(page), ["工作 303", "工作 302", "很長的標題".repeat(20), "工作 304", "工作 310", "工作 305", "工作 306", "工作 307"]);
  assert.equal(await page.evaluate(() => document.activeElement?.closest(".notif-item")?.querySelector(".notif-title")?.textContent), "工作 305");
  const section = popover(page).locator('[data-group="assigned"]');
  assert.equal(await section.evaluate((el) => el.lastElementChild.id), "notif-more-assigned");
  assert.equal((await more.textContent()).trim(), "收起");
  assert.equal(await more.getAttribute("aria-expanded"), "true");
  // 用鍵盤收起：焦點留在「再顯示」上，再按一次又展開。
  await more.focus();
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => document.querySelectorAll('#notifications-popover [data-group="assigned"] .notif-item').length === 5);
  assert.equal(await page.evaluate(() => document.activeElement?.id), "notif-more-assigned");
  assert.equal((await more.textContent()).trim(), "再顯示 3 項");
  await page.keyboard.press(" ");
  await page.waitForFunction(() => document.querySelectorAll('#notifications-popover [data-group="assigned"] .notif-item').length === 8);
  // 關掉再打開：恢復成收合。
  await page.keyboard.press("Escape");
  await bell(page).click();
  await rows(page).first().waitFor();
  assert.equal(await rows(page).count(), 5);

  // 點合併的那一列：打開那一張，兩次都算已讀（數字少 1）。
  await rows(page).nth(2).locator(".notif-open").click();
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "ado_work_item" && c.args.id === 301));
  await badge(page).getByText("7").waitFor();
  await page.reload();
  await badge(page).getByText("7").waitFor();
  await bell(page).click();
  await rows(page).first().waitFor();
  assert.equal(await rows(page).nth(2).evaluate((el) => el.classList.contains("unread")), false, "重開之後仍是已讀");
  // 存回去的已經合併、清掉了 7 天前已讀的那一張。
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("md-editor:notices")));
  assert.equal(saved.length, 8);
  assert.ok(!saved.some((n) => n.id === 309));
  assert.deepEqual(errors, []);
  await context.close();
});

test("背景檢查：新指派的那一張打開看過之後又有更新：只一列，寫出次數、又算沒讀，移到最上面", async () => {
  const a = item(401, "整理需求", { changed: ago(4) });
  const b = item(402, "另一張", { changed: ago(2) });
  const { page, context, errors } = await open({
    desktop: desktop({ ado_work_items: [[]], ado_work_item: { $by: "id", values: { 401: detail(a) } } }),
    timezoneId: TZ,
    now: NOW,
  });
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "ado_work_items"));
  await page.waitForTimeout(200);
  // 指派給你的清單已經記過（空的）：之後出現的是新指派。
  await page.evaluate((list) => window.__fake.respond("ado_work_items", list), [a, b]);
  await check(page);
  await badge(page).getByText("2").waitFor();
  await bell(page).click();
  assert.deepEqual(await titles(page), ["另一張", "整理需求"]);
  await rows(page).nth(1).locator(".notif-open").click();
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "ado_work_item" && c.args.id === 401));
  await badge(page).getByText("1").waitFor();
  // 看過之後被別人改了（比 402 新）。
  await page.evaluate((list) => window.__fake.respond("ado_work_items", list), [{ ...a, changed: ago(1) }, b]);
  await check(page);
  await page.waitForFunction(() => JSON.parse(localStorage.getItem("md-editor:notices") ?? "[]").some((n) => n.keys?.length === 2));
  await badge(page).getByText("2").waitFor();
  await bell(page).click();
  await rows(page).first().waitFor();
  assert.deepEqual(await titles(page), ["整理需求", "另一張"]);
  assert.match(await rows(page).first().locator(".notif-meta").textContent(), /^Task 401・新指派給你，之後有更新（1 次）・/);
  assert.equal(await rows(page).first().evaluate((el) => el.classList.contains("unread")), true, "新的那一次還沒讀");
  assert.equal(await popover(page).locator("#notif-more-assigned").count(), 0, "5 項以內不收");
  assert.deepEqual(errors, []);
  await context.close();
});

test("第一次記下指派給你的清單（之前先開過一張工作項目、已經有記錄）：不會整批變成新指派；之後才指派的才算", async () => {
  const mine = [item(501, "舊的一張"), item(502, "舊的兩張"), item(503, "舊的三張")];
  const { page, context, errors } = await open({ desktop: desktop({ ado_work_items: [mine] }), timezoneId: TZ, now: NOW });
  await bell(page).waitFor();
  // 模擬第一次檢查之前就有了記錄（例如先開了一張別的工作項目），指派給你的清單還沒記過。
  await page.evaluate(() => {
    localStorage.setItem("md-editor:workitem-seen", JSON.stringify({ 999: 0 }));
    localStorage.setItem("md-editor:workitem-seen-mine", "0");
    localStorage.removeItem("md-editor:wi-notified");
    localStorage.removeItem("md-editor:notices");
  });
  await page.reload();
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
    document.hasFocus = () => false;
  });
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "ado_work_items"));
  await check(page);
  await page.waitForFunction(() => window.__fake.calls.filter((c) => c.cmd === "ado_work_items").length >= 2);
  await page.waitForTimeout(300);
  assert.equal((await calls(page)).filter((c) => c.cmd === "notify_work_items").length, 0, "不跳通知");
  assert.equal(await badge(page).isHidden(), true, "鈴鐺沒有數字");
  assert.equal(await page.evaluate(() => localStorage.getItem("md-editor:workitem-seen-mine")), "1");

  // 之後才指派的：照常算新指派。
  const fresh = item(504, "剛指派的", { changed: ago(0.5) });
  await page.evaluate((list) => window.__fake.respond("ado_work_items", list), [...mine, fresh]);
  await check(page);
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "notify_work_items"));
  const [notice] = (await calls(page)).filter((c) => c.cmd === "notify_work_items");
  assert.deepEqual(notice.args.items.map((w) => w.id), [504]);
  await badge(page).getByText("1").waitFor();
  assert.deepEqual(errors, []);
  await context.close();
});

test("很矮的視窗：「再顯示 n 項」捲得到、點得到，展開後最後一項也點得到", async () => {
  const viewport = { width: 700, height: 320 };
  const list = Array.from({ length: 12 }, (_, i) => assigned(600 + i, i + 1, `第 ${i + 1} 張：${"很長的標題".repeat(10)}`));
  const { page, context, errors } = await open({
    desktop: desktop({ ado_work_item: { $by: "id", values: { 611: detail(item(611, "最後一張")) } } }),
    timezoneId: TZ,
    now: NOW,
    viewport,
  });
  await bell(page).waitFor();
  await page.evaluate((log) => localStorage.setItem("md-editor:notices", JSON.stringify(log)), list);
  await page.reload();
  await badge(page).getByText("12").waitFor();
  await bell(page).click();
  await rows(page).first().waitFor();
  const inside = async () => {
    const r = await popover(page).evaluate((el) => el.getBoundingClientRect().toJSON());
    assert.ok(r.left >= 0 && r.top >= 0 && r.right <= viewport.width && r.bottom <= viewport.height, `清單在視窗內：${JSON.stringify(r)}`);
  };
  await inside();
  const more = popover(page).locator("#notif-more-assigned");
  await more.scrollIntoViewIfNeeded();
  // 沒被固定在下面的「通知設定…」蓋住：點的位置上就是這個按鈕。
  const hit = await more.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
  });
  assert.ok(hit, "「再顯示」沒有被蓋住");
  await more.click();
  await page.waitForFunction(() => document.querySelectorAll('#notifications-popover [data-group="assigned"] .notif-item').length === 12);
  await inside();
  const last = rows(page).last();
  await last.scrollIntoViewIfNeeded();
  await last.locator(".notif-open").click();
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "ado_work_item" && c.args.id === 611));
  await badge(page).getByText("11").waitFor();
  assert.deepEqual(errors, []);
  await context.close();
});

test("立刻檢查：不等排定的時間，馬上向伺服器查；標題旁寫出上次檢查的時間；底部兩個連結左右各一個", async () => {
  const fresh = item(401, "剛指派的工作", { changed: ago(0) });
  const { page, context, errors } = await open({
    desktop: desktop({ ado_work_items: [[], [fresh]], ado_work_items_due: [[]] }),
    timezoneId: TZ,
    now: NOW,
  });
  await bell(page).waitFor();
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "ado_work_items"));
  await bell(page).click();
  await popover(page).waitFor();
  assert.equal(await popover(page).locator(".notif-checked").textContent(), "剛剛檢查過");
  const before = (await calls(page)).filter((c) => c.cmd === "ado_work_items").length;
  await popover(page).getByRole("button", { name: "立刻檢查" }).click();
  await page.waitForFunction((n) => window.__fake.calls.filter((c) => c.cmd === "ado_work_items").length > n, before);
  await rows(page).first().waitFor();
  assert.deepEqual(await titles(page), ["剛指派的工作"]);
  await page.waitForFunction(() => !document.querySelector("#notif-check")?.disabled);
  assert.equal(await popover(page).locator(".notif-checked").textContent(), "剛剛檢查過");
  // 沒有順便檢查 oMarker 的新版本。
  assert.equal((await calls(page)).some((c) => /update/i.test(c.cmd) && /check/i.test(c.cmd)), false);
  // 底部：左邊「今天總覽」、右邊「通知設定…」，各自只有內容那麼寬。
  const foot = await popover(page).locator(".notif-foot").boundingBox();
  const today = await popover(page).locator("#notif-today").boundingBox();
  const settings = await popover(page).locator("#notif-settings").boundingBox();
  assert.ok(today.x - foot.x < 12 && foot.x + foot.width - (settings.x + settings.width) < 12, JSON.stringify({ foot, today, settings }));
  assert.ok(today.width < foot.width / 2 && settings.width < foot.width / 2);
  assert.deepEqual(errors, []);
  await context.close();
});

test("通知設定…：捲到「通知」那一組，設定的標題、搜尋欄和關閉鈕都還在", async () => {
  const { page, context, errors } = await open({
    desktop: desktop({ ado_work_items: [[]], ado_work_items_due: [[]] }),
    viewport: { width: 1100, height: 620 },
    timezoneId: TZ,
    now: NOW,
  });
  await bell(page).click();
  await popover(page).locator("#notif-settings").click();
  const dialog = page.locator("dialog.settings[open]");
  await dialog.locator("#setting-adoNotify").waitFor();
  // 「通知」那一組的標題捲到內容區的最上面。
  await page.waitForFunction(() => {
    const body = document.querySelector("dialog.settings[open] .settings-body");
    const head = document.querySelector("dialog.settings[open] #setting-adoNotify")?.closest(".settings-group")?.previousElementSibling;
    return body && head && body.scrollTop > 0 && Math.abs(head.getBoundingClientRect().top - body.getBoundingClientRect().top) < 40;
  });
  // 對話框自己沒有被捲動：搜尋欄和標題還看得到。
  assert.equal(await dialog.evaluate((d) => d.scrollTop), 0);
  const box = await dialog.boundingBox();
  const search = await dialog.locator("input[type=search]").boundingBox();
  assert.ok(search && search.y >= box.y && search.y < box.y + 80, JSON.stringify({ box, search }));
  assert.deepEqual(errors, []);
  await context.close();
});
