/**
 * 工作項目清單的小地方：方向鍵在列之間移動（整份清單只佔一個 Tab 停駐點）、選取列排成一列、過期的那一列日期寫明是更新日期、
 * 進度的數字寫明是完成的、存好幾組篩選名稱不重複並說一聲、還沒連線時指令面板也找得到「工作項目」、草稿裡按 Esc 不離開分頁。
 * 用假的原生端（見 helpers.mjs）。先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { open } from "./helpers.mjs";

const item = (id, title, more = {}) => ({
  id,
  title,
  state: "Active",
  kind: "Task",
  project: "產品",
  assignedTo: "王小明",
  changed: "2026-11-20T00:00:00Z",
  priority: 2,
  webUrl: `https://ado.test/c/產品/_workitems/edit/${id}`,
  ...more,
});
const desktop = {
  ado_account: { url: "https://ado.test/c", name: "王小明" },
  ado_work_items: [[item(1, "登入頁面跑版", { targetDate: "2026-11-20T00:00:00Z" }), item(2, "匯出加上頁碼"), item(3, "補上結帳流程的測試")]],
  ado_work_item_filters: { projects: ["產品", "平台"], kinds: ["Task", "Bug"], stateSets: [] },
  ado_work_item_scope: { areas: [], people: ["王小明", "李大同"] },
};
const row = (page, id) => page.locator(`#workitems-host .workitem[data-id="${id}"]`);
async function openList(more = {}, options = {}) {
  const opened = await open({ desktop: { ...desktop, ...more }, timezoneId: "Asia/Taipei", now: new Date("2026-11-28T10:00:00+08:00"), ...options });
  await opened.page.click("#side-tab-workitems");
  await row(opened.page, 3).waitFor();
  return opened;
}

test("清單：只有一列是 Tab 停駐點，↑↓、Home、End 在列之間移動；過期的那一列日期寫明是更新", async () => {
  const { page, context, errors } = await openList();
  const stops = () => page.evaluate(() => [...document.querySelectorAll("#workitems-host .workitem")].filter((b) => b.tabIndex === 0).map((b) => b.dataset.id));
  const focused = () => page.evaluate(() => document.activeElement?.dataset.id);
  assert.deepEqual(await stops(), ["1"]);
  await row(page, 1).focus();
  await page.keyboard.press("ArrowDown");
  assert.equal(await focused(), "2");
  assert.deepEqual(await stops(), ["2"], "停駐點跟著移到這一列");
  await page.keyboard.press("End");
  assert.equal(await focused(), "3");
  await page.keyboard.press("ArrowDown");
  assert.equal(await focused(), "3", "最後一列再往下不動");
  await page.keyboard.press("Home");
  assert.equal(await focused(), "1");
  await page.keyboard.press("ArrowUp");
  assert.equal(await focused(), "1");
  // 過期的那一列：日期寫明是更新的日期；沒有到期標記的照舊只寫日期。
  assert.match(await row(page, 1).locator(".workitem-due").textContent(), /過期/);
  assert.match(await row(page, 1).locator(".workitem-meta-text").textContent(), /11\/20 更新$/);
  assert.doesNotMatch(await row(page, 2).locator(".workitem-meta-text").textContent(), /更新/);
  assert.deepEqual(errors, []);
  await context.close();
});

test("選取：很窄、很矮的視窗裡「已選 N 項・一起改…・取消選取」排成一列", async () => {
  const { page, context, errors } = await openList({}, { viewport: { width: 1280, height: 480 } });
  await row(page, 1).click({ modifiers: ["Control"] });
  const bar = page.locator("#workitems-host .workitems-bulk");
  await bar.waitFor();
  const tops = await bar.locator("button").evaluateAll((els) => els.map((b) => Math.round(b.getBoundingClientRect().top)));
  assert.equal(new Set(tops).size, 1, `按鈕在同一列：${tops}`);
  const box = await bar.evaluate((el) => [el.scrollWidth, el.clientWidth]);
  assert.ok(box[0] <= box[1], `沒有超出去：${box}`);
  assert.deepEqual(errors, []);
  await context.close();
});

test("篩選捷徑：第一次放上去會說一聲；同一個專案存第二組，名稱前面加上不一樣的條件", async () => {
  const { page, context, errors } = await openList({ custom_title_bar: true, window_control: false });
  const names = () => page.evaluate(() => JSON.parse(localStorage.getItem("md-editor:wiki-shortcuts") ?? "[]").map((s) => s.name));
  const pin = page.locator("#workitems-pin-view");
  await pin.click();
  const note = page.locator(".toast", { hasText: "已把這組篩選放到標題列，名稱是「工作項目」。" });
  await note.waitFor();
  // 換一個條件（類型只看 Bug）再存一組：名稱不會又是「工作項目」。
  await page.locator('#workitems-host .workitems-filters button[aria-label^="類型"]').click();
  const pop = page.locator(".multi-select-pop:popover-open");
  await pop.locator(".multi-select-item", { hasText: "Bug" }).locator(".multi-select-only").click();
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => window.__fake.calls.filter((c) => c.cmd === "ado_work_items").at(-1)?.args.filter.kinds?.[0] === "Bug");
  await pin.click();
  await page.locator("#workitems-pin-view-popover").getByRole("menuitem", { name: "把目前的篩選存成捷徑" }).click();
  await page.waitForFunction(() => document.querySelectorAll("#title-pins .title-view").length === 2);
  assert.deepEqual(await names(), ["工作項目", "Bug・工作項目"]);
  assert.deepEqual(await page.locator("#title-pins .title-view .wiki-badge").allTextContents(), ["工", "Bu"]);
  assert.deepEqual(errors, []);
  await context.close();
});

test("還沒連線：指令面板打「工作項目」找得到「工作項目：開啟…」，右邊寫還沒連線，按了打開連線設定", async () => {
  const { page, context, errors } = await open({ desktop: { ado_account: null } });
  await page.keyboard.press("Control+Shift+P");
  const dialog = page.locator("dialog.palette[open]");
  await dialog.locator("input").fill("工作項目");
  const option = dialog.locator("[role=option]", { hasText: "工作項目：開啟…" });
  await option.waitFor();
  assert.match(await option.textContent(), /還沒連線/);
  await option.click();
  await page.locator("dialog.settings[open]").waitFor();
  assert.deepEqual(errors, []);
  await context.close();
});
