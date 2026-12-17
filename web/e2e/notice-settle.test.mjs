/**
 * 鈴鐺跟著工作項目最新的內容（app/notifications.ts 的 workItemSettled、dueChanged）：打開時讀到已經改派給別人、
 * 取消指派、已經結束的，馬上從到期的幾組拿掉，「新指派或有更新」那一筆算已讀並寫出原因；在 oMarker 裡存檔成功後
 * 也重新查一次到期的清單，不等下一次背景檢查。
 * 用假的原生端（見 helpers.mjs），時間固定在台灣時間 2026-12-03（週四）。先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { calls, open } from "./helpers.mjs";

const TZ = "Asia/Taipei";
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

const TODAY = item(101, "更新憑證", "2026-12-02T16:00:00Z");
const TONIGHT = item(102, "部署到正式環境", "2026-12-03T14:00:00Z");
const OVERDUE = item(103, "補測試報告", "2026-11-30T16:00:00Z");
// 明天到期的不列在鈴鐺裡（只提醒今天到期與已過期的）。
const TOMORROW = item(104, "寫發行說明", "2026-12-03T16:00:00Z");
const DUE = [OVERDUE, TODAY, TONIGHT, TOMORROW];

const bell = (page) => page.locator("#top-notifications");
const badge = (page) => page.locator("#top-notifications .top-bell-badge");
const popover = (page) => page.locator("#panel-notifications");
const groupRows = (page, group) => popover(page).locator(`[data-group="${group}"] .notif-title`).allTextContents();
const dueQueries = async (page) => (await calls(page)).filter((c) => c.cmd === "ado_work_items_due").length;

test("打開時讀到改派給別人、已經完成：馬上從到期的幾組拿掉，數字跟著少；還是你的就換上最新的標題", async () => {
  const { page, context, errors } = await open({
    desktop: {
      ado_account: { url: "https://ado.test/c", name: "王小明" },
      ado_work_items: [[]],
      ado_work_items_due: [DUE],
      ado_work_item: {
        $by: "id",
        values: {
          101: detail({ ...TODAY, state: "Closed" }),
          102: detail({ ...TONIGHT, assignedTo: "李大同" }),
          103: detail({ ...OVERDUE, title: "補測試報告（新標題）" }),
          104: detail(TOMORROW),
        },
      },
    },
    timezoneId: TZ,
    now: at("09:05"),
  });
  await badge(page).getByText("3").waitFor();
  await bell(page).click();
  await popover(page).locator('.notif-item[data-id="102"] .notif-open').click();
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "ado_work_item" && c.args.id === 102));
  await badge(page).getByText("2").waitFor();
  await bell(page).click();
  assert.deepEqual(await groupRows(page, "today"), ["更新憑證"], "改派給別人的拿掉");

  await popover(page).locator('.notif-item[data-id="103"] .notif-open').click();
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "ado_work_item" && c.args.id === 103));
  await bell(page).click();
  await popover(page).getByText("補測試報告（新標題）").waitFor();
  assert.deepEqual(await groupRows(page, "overdue"), ["補測試報告（新標題）"], "還是你的：留著、換上新標題");

  await popover(page).locator('.notif-item[data-id="101"] .notif-open').click();
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "ado_work_item" && c.args.id === 101));
  // 打開過的那一筆（103）算看過了，剩下的都拿掉：數字收起來。
  await page.waitForFunction(() => document.querySelector("#top-notifications .top-bell-badge").hidden);
  await bell(page).click();
  assert.equal(await popover(page).locator('[data-group="today"]').count(), 0, "已完成的拿掉，整組沒了");
  assert.equal(await popover(page).locator('[data-group="next"]').count(), 0, "明天到期的不列");
  assert.deepEqual(errors, []);
  await context.close();
});

test("「新指派或有更新」那一筆：打開時已經改派給別人、已經結束（Closed）就從清單拿掉；別人的工作項目不動", async () => {
  const mine = [
    item(301, "新的工作", null, { changed: "2026-12-02T09:00:00Z" }),
    item(302, "另一個新的", null, { changed: "2026-12-02T08:00:00Z" }),
    item(303, "已經做完的", null, { changed: "2026-12-02T07:00:00Z" }),
  ];
  const { page, context, errors } = await open({
    desktop: {
      ado_account: { url: "https://ado.test/c", name: "王小明" },
      ado_work_items: [mine],
      ado_work_items_due: [[]],
      ado_work_item: { $by: "id", values: { 301: detail({ ...mine[0], assignedTo: "李大同" }), 302: detail({ ...mine[1], assignedTo: null }), 303: detail({ ...mine[2], state: "Closed" }) } },
    },
    timezoneId: TZ,
    now: at("09:05"),
  });
  await page.evaluate(() => {
    localStorage.setItem("md-editor:workitem-seen", "{}");
    localStorage.removeItem("md-editor:wi-notified");
    localStorage.removeItem("md-editor:notices");
  });
  await page.reload();
  await page.evaluate(() => window.__fake.emit("tray-check", null));
  await badge(page).getByText("3").waitFor();
  // 從別的地方（指令面板）打開，不是從通知：一樣拿掉。
  await page.keyboard.press("Control+P");
  await page.locator("dialog[open] input").first().fill("#301");
  await page.locator("dialog[open] [role=option]").first().waitFor();
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "ado_work_item" && c.args.id === 301));
  await badge(page).getByText("2").waitFor();
  // 從通知打開已經結束的：清單上自動拿掉，不用按「處理完」。
  await bell(page).click();
  await popover(page).locator('.notif-item[data-id="303"] .notif-open').click();
  await popover(page).locator('.notif-item[data-id="303"]').waitFor({ state: "detached" });
  await badge(page).getByText("1").waitFor();
  assert.equal(await page.locator("#notifications-badge").textContent(), "1");
  await popover(page).locator('.notif-item[data-id="302"]').waitFor();
  assert.equal(await popover(page).locator('.notif-item[data-id="301"]').count(), 0);
  assert.match(await popover(page).locator('.notif-item[data-id="302"] .notif-meta').textContent(), /^Task 302・新指派給你・/);
  // 重開之後也沒有回來。
  await page.reload();
  await bell(page).click();
  await popover(page).locator('.notif-item[data-id="302"]').waitFor();
  assert.equal(await popover(page).locator('.notif-item[data-id="301"], .notif-item[data-id="303"]').count(), 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test("在 oMarker 裡存檔成功：馬上重新查一次到期的清單；讀回來已經完成的從鈴鐺拿掉", async () => {
  const { page, context, errors } = await open({
    desktop: {
      ado_account: { url: "https://ado.test/c", name: "王小明" },
      ado_work_items: [[TODAY]],
      ado_work_items_due: [[TODAY], []],
      ado_work_item: [detail(TODAY), detail({ ...TODAY, state: "Closed" })],
      ado_work_item_update: null,
      ado_work_item_type_dates: [["targetDate"]],
    },
    timezoneId: TZ,
    now: at("09:05"),
  });
  await badge(page).getByText("1").waitFor();
  const before = await dueQueries(page);
  await page.keyboard.press("Control+P");
  await page.locator("dialog[open] input").first().fill("#101");
  await page.locator("dialog[open] [role=option]").first().waitFor();
  await page.keyboard.press("Enter");
  await page.waitForSelector(".ado-hero");
  await page.locator("button#wi-edit-targetDate").click();
  const box = page.locator("#wi-date-popover");
  await box.locator("input[type=date]").fill("2026-12-11");
  await box.getByRole("button", { name: "儲存" }).click();
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "ado_work_item_update"));
  await page.waitForFunction((n) => window.__fake.calls.filter((c) => c.cmd === "ado_work_items_due").length > n, before);
  await page.waitForFunction(() => document.querySelector("#top-notifications .top-bell-badge").hidden);
  await bell(page).click();
  assert.equal(await popover(page).locator(".notif-item").count(), 0);
  assert.deepEqual(errors, []);
  await context.close();
});
