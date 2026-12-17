/**
 * Azure DevOps 權杖到期前的提醒（pat-expiry.ts、app/pat-reminder.ts）：在設定裡填權杖的到期日，
 * 到期前 7 天起鈴鐺最上面列出「權杖快到期」、每天發一則 Windows 通知；點一下打開設定、開始輸入新的權杖，
 * 用新的權杖連線時記下新的到期日。
 * 用假的原生端（見 helpers.mjs），時間固定在台灣時間 2026-12-03。先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { calls, open } from "./helpers.mjs";

const TZ = "Asia/Taipei";
const NOW = new Date("2026-12-03T10:00:00+08:00");
const ACCOUNT = { url: "https://ado.test/c", name: "王小明" };
const desktop = () => ({ ado_account: ACCOUNT, ado_connect: ACCOUNT, ado_work_items: [[]], ado_work_items_due: [[]] });
const patNotices = async (page) => (await calls(page)).filter((c) => c.cmd === "notify_pat_expiry");

async function adoSettings(page) {
  await page.keyboard.press("Control+Shift+P");
  await page.locator("dialog[open] input").first().fill("設定");
  await page.keyboard.press("Enter");
  await page.locator("dialog[open].settings").waitFor();
  await page.click("dialog[open] [role=tab]:has-text('Azure DevOps')");
  await page.locator("#setting-ado-pat-expiry").waitFor();
}

async function setExpiry(page, date) {
  await page.locator("#setting-ado-pat-expiry").fill(date);
  await page.locator("#setting-ado-pat-expiry").dispatchEvent("change");
}

test("填了到期日：7 天以前不提醒；7 天內鈴鐺列出、發一則 Windows 通知（同一天不重發）", async () => {
  const { page, context, errors } = await open({ desktop: desktop(), timezoneId: TZ, now: NOW });
  await page.locator("#top-notifications").waitFor();
  await adoSettings(page);
  const hint = page.locator("#setting-ado-pat-expiry").locator("xpath=..").locator("small");
  await setExpiry(page, "2026-12-20");
  await hint.getByText("17 天後到期・到期日 2026/12/20").waitFor();
  await page.waitForTimeout(300);
  assert.equal((await patNotices(page)).length, 0, "還有 17 天，不提醒");

  await setExpiry(page, "2026-12-06");
  await hint.getByText("3 天後到期・到期日 2026/12/06").waitFor();
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "notify_pat_expiry"));
  assert.deepEqual((await patNotices(page))[0].args, { days: 3 });
  // 改成同一週的別天：今天已經發過，不再發。
  await setExpiry(page, "2026-12-05");
  await page.waitForTimeout(300);
  assert.equal((await patNotices(page)).length, 1);
  await page.keyboard.press("Escape");

  await page.locator("#top-notifications .top-bell-badge").getByText("1").waitFor();
  await page.click("#top-notifications");
  const row = page.locator("#notif-pat");
  await row.waitFor();
  assert.equal(await row.locator(".notif-title").textContent(), "Azure DevOps 的權杖：2 天後到期");
  assert.equal(await row.locator(".notif-meta").textContent(), "到期日 2026/12/05・按一下更新權杖");
  // 點一下：算已讀，打開設定、開始輸入新的權杖（日期先清空）。
  await row.locator(".notif-open").click();
  await page.locator("#setting-ado-pat:focus").waitFor();
  assert.equal(await page.locator("#setting-ado-renew").textContent(), "取消");
  assert.equal(await page.locator("#setting-ado-pat-expiry").inputValue(), "");
  assert.equal(await page.locator("#top-notifications .top-bell-badge").isHidden(), true);

  // 用新的權杖連線：記下新的到期日，不再提醒。
  await page.fill("#setting-ado-pat", "新的權杖");
  await page.locator("#setting-ado-pat-expiry").fill("2027-03-01");
  await page.click("#setting-ado-connect");
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "ado_connect"));
  await page.locator("#setting-ado-renew").getByText("更新權杖").waitFor();
  assert.equal(await page.locator("#setting-ado-pat-expiry").inputValue(), "2027-03-01");
  await page.keyboard.press("Escape");
  await page.click("#top-notifications");
  await page.locator("#notifications-popover .notif-foot").waitFor();
  assert.equal(await page.locator("#notif-pat").count(), 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test("點 Windows 通知：打開設定，開始輸入新的權杖", async () => {
  const { page, context, errors } = await open({ desktop: desktop(), timezoneId: TZ, now: NOW });
  await page.locator("#top-notifications").waitFor();
  await page.evaluate(() => window.__fake.emit("notification-pat", 0));
  await page.locator("#setting-ado-pat:focus").waitFor();
  assert.equal(await page.locator("#setting-ado-renew").textContent(), "取消");
  assert.deepEqual(errors, []);
  await context.close();
});
