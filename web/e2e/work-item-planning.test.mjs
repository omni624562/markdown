/**
 * 工作項目分頁上方的「規劃」一區（app/work-item-plan.ts）：活動、原始估計、已完成工時、剩餘工時、整合的組建。
 * 有值的才顯示，都沒有值整區不出現；工時最多兩位小數，滑鼠提示是完整的數字；很長的值、窄的並排不會撐破版面。
 * 用假的原生端（見 helpers.mjs）。先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { calls, open, setText } from "./helpers.mjs";

const DETAIL = {
  id: 42,
  title: "串接登入 API",
  state: "Closed",
  kind: "Task",
  project: "產品",
  assignedTo: "王小明",
  changed: "2026-11-19T00:00:00Z",
  priority: 2,
  webUrl: "https://ado.test/c/產品/_workitems/edit/42",
  createdBy: "李大同",
  area: "產品",
  iteration: "產品\\Sprint 104",
  tags: ["登入"],
  description: "<p>說明</p>",
  details: null,
  rev: 3,
  relations: [],
  attachments: [],
  comments: [],
};

const FULL = { activity: "Development", originalEstimate: 4, completed: 1.560278, remaining: 0, integrationBuild: "20261203.4" };

async function openItem(extra = {}, options = {}) {
  const opened = await open({
    viewport: options.viewport,
    desktop: {
      ado_account: { url: "https://ado.test/c", name: "王小明" },
      ado_work_items: [[DETAIL]],
      ado_work_item: Array.isArray(extra) ? extra.map((x) => ({ ...DETAIL, ...x })) : { ...DETAIL, ...extra },
      ado_work_item_update: null,
      ado_work_item_type_dates: [[]],
    },
  });
  const { page } = opened;
  if (options.lang) {
    await page.evaluate((lang) => localStorage.setItem("md-editor:ui-lang", lang), options.lang);
    await page.reload();
    await page.waitForSelector(".cm-editor .cm-content");
  }
  await page.keyboard.press("Control+P");
  await page.locator("dialog[open] input").first().fill("#42");
  await page.locator("dialog[open] [role=option]").first().waitFor();
  await page.keyboard.press("Enter");
  await page.waitForSelector(".ado-hero .ado-facts");
  return opened;
}

/** 規劃一區每個小標籤：[欄位, 文字, 滑鼠提示]。 */
const plan = (page) =>
  page.locator(".ado-hero .ado-plan .ado-plan-item").evaluateAll((list) => list.map((el) => [el.dataset.plan, el.textContent, el.title]));

/** 內容有沒有比容器寬（水平捲軸、撐破版面）。 */
const overflow = (page) =>
  page.evaluate(() => {
    const pane = document.querySelector(".issue-pane").getBoundingClientRect();
    const scroller = document.querySelector(".issue-body").closest(".issue-scroll") ?? document.querySelector(".issue-body").parentElement;
    const wide = [...document.querySelectorAll(".ado-hero .ado-plan, .ado-hero .ado-plan *")].filter((el) => el.getBoundingClientRect().right > pane.right + 0.5);
    return { scroll: scroller.scrollWidth - scroller.clientWidth, doc: document.documentElement.scrollWidth - document.documentElement.clientWidth, wide: wide.length };
  });

test("全部欄位都有：標題下多一排「規劃」，工時最多兩位小數，滑鼠提示是完整的數字", async () => {
  const { page, context, errors } = await openItem(FULL);
  await page.locator(".ado-hero .ado-plan").waitFor();
  assert.equal(await page.locator(".ado-hero .ado-plan .ado-plan-title").textContent(), "規劃");
  assert.deepEqual(await plan(page), [
    ["activity", "活動Development", "活動\nDevelopment"],
    ["originalEstimate", "原始估計4 小時", "原始估計\n4 小時"],
    ["completed", "已完成工時1.56 小時39%", "已完成工時\n1.560278 小時\n原始估計的 39%"],
    ["remaining", "剩餘工時0 小時", "剩餘工時\n0 小時"],
    ["integrationBuild", "整合的組建20261203.4", "整合的組建\n20261203.4"],
  ]);
  // 在狀態那一排小標籤的下面、專案與標籤那一行的上面；原本的小標籤不變（優先順序還是 P2）。
  const order = await page.locator(".ado-hero > *").evaluateAll((list) => list.map((el) => el.className.split(" ")[0] || el.tagName));
  // 已經完成、建立者是別人：最後是「要在 Teams 告訴對方嗎？」的提示列。
  assert.deepEqual(order.slice(-4), ["ado-facts", "ado-plan", "ado-hero-meta", "wi-teams-banner"]);
  assert.equal(await page.locator('.ado-facts [data-field="priority"]').first().textContent(), "P2");
  assert.equal(await page.locator(".ado-facts .ado-plan-item").count(), 0, "上面那一排沒有多東西");
  // 欄位表整理掉了，不會另外露出一張表。
  assert.equal(await page.locator(".issue-body > table").count(), 0);
  // 只顯示：不是按鈕，點了不會送出修改。
  assert.equal(await page.locator(".ado-plan button").count(), 0);
  await page.locator('.ado-plan [data-plan="completed"]').click();
  assert.equal((await calls(page)).filter((c) => c.cmd === "ado_work_item_update").length, 0);
  assert.deepEqual(await overflow(page), { scroll: 0, doc: 0, wide: 0 });
  assert.deepEqual(errors, []);
  await context.close();
});

test("只有部分欄位：沒有值的不顯示，也沒有空的「—」；沒有原始估計就沒有百分比", async () => {
  const { page, context, errors } = await openItem({ completed: 1.560278, activity: "  ", integrationBuild: null, originalEstimate: null });
  await page.locator(".ado-hero .ado-plan").waitFor();
  assert.deepEqual(await plan(page), [["completed", "已完成工時1.56 小時", "已完成工時\n1.560278 小時"]]);
  assert.doesNotMatch(await page.locator(".ado-hero").textContent(), /—|null|undefined|NaN/);
  assert.deepEqual(errors, []);
  await context.close();
});

test("重新整理之後跟著伺服器上的值更新；值被清掉就不再顯示", async () => {
  // 用編號開啟時會讀兩次（找到項目、開分頁）。
  const { page, context, errors } = await openItem([FULL, FULL, { ...FULL, completed: 4.5, remaining: null, rev: 4 }, { rev: 5 }]);
  await page.locator(".ado-hero .ado-plan").waitFor();
  const refresh = page.locator(".issue-pane").getByRole("button", { name: "重新整理" });
  await refresh.click();
  await page.waitForFunction(() => document.querySelector('.ado-plan [data-plan="completed"]')?.textContent.includes("4.5"));
  assert.deepEqual((await plan(page)).map(([key, text]) => [key, text]), [
    ["activity", "活動Development"],
    ["originalEstimate", "原始估計4 小時"],
    ["completed", "已完成工時4.5 小時113%"],
    ["integrationBuild", "整合的組建20261203.4"],
  ]);
  assert.equal(await page.locator(".ado-plan").count(), 1, "不會重複畫兩排");
  await refresh.click();
  await page.locator(".ado-plan").waitFor({ state: "detached" });
  assert.deepEqual(errors, []);
  await context.close();
});

test("都沒有值（例如 Epic）：整區不出現", async () => {
  const { page, context, errors } = await openItem({ kind: "Epic" });
  await page.waitForSelector(".ado-hero .ado-hero-meta");
  assert.equal(await page.locator(".ado-plan").count(), 0);
  assert.doesNotMatch(await page.locator(".ado-hero").textContent(), /規劃|活動|原始估計|工時|組建/);
  assert.deepEqual(errors, []);
  await context.close();
});

test("很長的活動名稱、很大的小數、窄的並排：不撐破版面、沒有水平捲軸，完整的值在滑鼠提示", async () => {
  const activity = "Requirements Analysis and Cross-Team Integration Verification（需求分析與跨團隊整合驗證，含第三方登入與單一登入的相容性確認）";
  const build = "Contoso.Product.Web_main_Release_20261203.4_with-a-very-long-build-definition-name-and-suffix";
  const { page, context, errors } = await openItem(
    { activity, originalEstimate: 123456.5, completed: 98765.4321987, remaining: 24691.0678013, integrationBuild: build },
    { viewport: { width: 900, height: 700 } },
  );
  await page.locator(".ado-hero .ado-plan").waitFor();
  const full = await plan(page);
  assert.deepEqual(full.map(([key, , title]) => [key, title.split("\n")[1]]), [
    ["activity", activity],
    ["originalEstimate", "123456.5 小時"],
    ["completed", "98765.4321987 小時"],
    ["remaining", "24691.0678013 小時"],
    ["integrationBuild", build],
  ]);
  assert.equal(full[2][1], "已完成工時98765.43 小時80%");
  assert.equal(full[3][1], "剩餘工時24691.07 小時");
  assert.deepEqual(await overflow(page), { scroll: 0, doc: 0, wide: 0 });

  // 並排在文件右邊（更窄）。
  await page.keyboard.press("Control+N");
  await setText(page, "# 週報\n\n本週完成登入頁。");
  await page.locator("#tab-bar .tab", { hasText: "串接登入 API" }).click({ button: "right" });
  await page.locator("#tab-menu-anchor-popover button", { hasText: "在文件右邊並排顯示" }).click();
  await page.waitForSelector(".workspace.issue-side");
  await page.locator(".ado-hero .ado-plan").waitFor();
  const pane = await page.locator(".issue-pane").boundingBox();
  assert.ok(pane.width < 520, `並排時工作項目比較窄（${pane.width}）`);
  assert.equal((await plan(page)).length, 5);
  assert.deepEqual(await overflow(page), { scroll: 0, doc: 0, wide: 0 });
  // 每個小標籤都在工作項目那一半裡面，欄位名稱沒有被截掉。
  const labels = await page.locator(".ado-plan .ado-plan-label").evaluateAll((list) => list.map((el) => el.scrollWidth <= el.clientWidth + 1));
  assert.deepEqual(labels, [true, true, true, true, true]);
  assert.deepEqual(errors, []);
  await context.close();
});

test("英文介面：名稱與單位都有翻譯，數字照樣讀得到", async () => {
  const { page, context, errors } = await openItem(FULL, { lang: "en" });
  await page.locator(".ado-hero .ado-plan").waitFor();
  assert.deepEqual((await plan(page)).map(([key, text]) => [key, text]), [
    ["activity", "ActivityDevelopment"],
    ["originalEstimate", "Original Estimate4 h"],
    ["completed", "Completed hours1.56 h39%"],
    ["remaining", "Remaining hours0 h"],
    ["integrationBuild", "Integrated in Build20261203.4"],
  ]);
  assert.equal(await page.locator(".ado-plan .ado-plan-title").textContent(), "Planning");
  assert.deepEqual(errors, []);
  await context.close();
});
