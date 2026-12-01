/**
 * 工作項目清單查不到東西時（app/work-item-empty-hint.ts）：「沒有符合篩選條件的工作項目」下面列出目前套用的條件，
 * 並給放寬的按鈕（「改成所有 Sprint」「改成全部狀態」「清掉搜尋文字」…與「清除全部篩選條件」）；
 * 按了之後篩選列上的選單跟著換並重新查。預設條件、沒有搜尋時是空的就只有原本那一行字。
 * 用假的原生端（見 helpers.mjs）。先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { calls, open } from "./helpers.mjs";

const item = (id, title, who = "王小明") => ({ id, title, state: "Active", kind: "Task", project: "產品", assignedTo: who, changed: "2026-11-20T00:00:00Z", priority: 2, webUrl: `https://ado.test/c/產品/_workitems/edit/${id}` });
const ITEMS = [item(1, "登入頁面跑版", "李大同"), item(2, "匯出加上頁碼", "李大同")];
const base = {
  ado_account: { url: "https://ado.test/c", name: "王小明" },
  ado_work_item_filters: { projects: ["產品", "平台"], kinds: ["Task", "Bug"], stateSets: [] },
  ado_work_item_scope: { areas: [], people: ["王小明", "李大同"] },
  ado_teams: [[{ id: "t1", name: "產品團隊", default: true, mine: true }]],
  ado_team_iterations: [
    [
      { id: "i11", name: "Sprint 11", path: "產品\\Sprint 11", start: "2026-11-02T00:00:00Z", finish: "2026-11-13T00:00:00Z", current: false },
      { id: "i12", name: "Sprint 12", path: "產品\\Sprint 12", start: "2026-11-16T00:00:00Z", finish: "2026-11-27T00:00:00Z", current: true },
    ],
  ],
};
/** 依 Sprint 的條件回應：本週的 Sprint 與沒有排進 Sprint 都是空的，所有 Sprint 才有（同事建立的項目排在別的 Sprint）。 */
const bySprint = { ...base, ado_work_items: { $by: "filter.iterations", values: { "": ITEMS, "產品\\Sprint 12": [], 產品: [] } } };
/** 依搜尋文字回應：「登入」找不到。 */
const bySearch = { ...base, ado_work_items: { $by: "search", values: { "": ITEMS, 登入: [] } } };

const hint = (page) => page.locator("#workitems-host .workitems-relax");
const conditions = (page) => hint(page).locator(".workitems-relax-list li").allTextContents();
const actions = (page) => hint(page).locator(".workitems-relax-actions button").allTextContents();
const status = (page) => page.locator("#workitems-host .workitems-status").textContent();
const button = (page, label) => page.locator(`#workitems-host .multi-select[aria-label^="${label}："]`);
const search = (page) => page.locator("#workitems-host .workitems-search");
const lists = async (page) => (await calls(page)).filter((c) => c.cmd === "ado_work_items").map((c) => c.args);
const rows = (page) => page.locator("#workitems-host .workitem-title").allTextContents();

async function pick(page, label, value) {
  await button(page, label).click();
  const pop = page.locator(".multi-select-pop:popover-open");
  await pop.waitFor();
  const row = pop.locator(".multi-select-item", { hasText: value }).first();
  if (await row.locator(".multi-select-only").count()) {
    await row.hover();
    await row.locator(".multi-select-only").click();
    await page.keyboard.press("Escape");
  } else await row.click();
}

/** 使用者遇到的情況：專案「產品」、沒有排進 Sprint、建立者是李大同。 */
async function backlogCreatedBy(page) {
  await page.click("#side-tab-workitems");
  await page.locator("#workitems-host .workitem-title").first().waitFor();
  await pick(page, "專案", /^產品/);
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "ado_work_items" && c.args.filter.iterations.join() === "產品\\Sprint 12"));
  await pick(page, "Sprint", "沒有排進 Sprint");
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "ado_work_items" && c.args.filter.iterations.join() === "產品"));
  await pick(page, "人", "建立者是…");
  await page.locator("#workitems-host .workitems-person").fill("李大同");
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "ado_work_items" && c.args.filter.person === "李大同"));
  await page.waitForFunction(() => document.querySelector("#workitems-host .workitems-relax-list")?.textContent.includes("李大同"));
}

test("預設條件、清單是空的：只有原本那一行字，沒有條件與放寬的按鈕", async () => {
  const { page, context, errors } = await open({ desktop: { ...base, ado_work_items: [[]] } });
  await page.click("#side-tab-workitems");
  await page.waitForFunction(() => document.querySelector("#workitems-host .workitems-status")?.textContent.includes("目前沒有"));
  assert.equal(await status(page), "目前沒有指派給你、還沒結束的工作項目");
  assert.equal(await hint(page).count(), 0);
  assert.equal(await page.locator("#workitems-host .workitems-empty").isVisible(), false);
  assert.deepEqual(errors, []);
  await context.close();
});

test("讀取失敗：只有錯誤與重試，沒有這一區", async () => {
  const { page, context } = await open({ desktop: { ...base, ado_work_items: [ITEMS, { $error: "連不上伺服器" }] } });
  await page.click("#side-tab-workitems");
  await page.locator("#workitems-host .workitem-title").first().waitFor();
  await search(page).fill("登入");
  await search(page).press("Enter");
  await page.locator("#workitems-host .load-retry").waitFor();
  assert.equal(await hint(page).count(), 0);
  await context.close();
});

test("專案＋沒有排進 Sprint＋建立者是某人查不到：列出條件；按「改成所有 Sprint」後 Sprint 選單跟著換、清單出現、這一區消失", async () => {
  const { page, context, errors } = await open({ desktop: bySprint });
  await backlogCreatedBy(page);
  assert.equal(await status(page), "沒有符合篩選條件的工作項目");
  assert.deepEqual(await conditions(page), ["專案：產品", "Sprint：沒有排進 Sprint（Backlog）", "人：建立者是 李大同", "狀態：進行中"]);
  assert.deepEqual(await actions(page), ["改成所有 Sprint", "改成全部狀態", "改成所有人", "清除全部篩選條件"]);
  // 語意：條件是 role="status" 的訊息，按鈕是一組真正的 <button>，鍵盤可以操作。
  assert.equal(await hint(page).locator('[role="status"] .workitems-relax-list').count(), 1);
  assert.equal(await hint(page).locator('[role="group"][aria-label="放寬條件"] button[type="button"]').count(), 4);

  const before = (await lists(page)).length;
  const relax = hint(page).getByRole("button", { name: "改成所有 Sprint" });
  await relax.focus();
  await page.keyboard.press("Enter");
  await page.locator("#workitems-host .workitem-title").first().waitFor();
  const after = await lists(page);
  assert.ok(after.length > before, "重新查了");
  const f = after.at(-1).filter;
  assert.deepEqual(f.iterations, [], "所有 Sprint");
  assert.deepEqual([f.projects, f.role, f.person, f.state], [["產品"], "created", "李大同", "open"], "其他條件不動");
  assert.equal(await button(page, "Sprint").textContent(), "所有 Sprint");
  assert.equal(await button(page, "Sprint").evaluate((el) => el.classList.contains("chosen")), true, "不是本週：強調色");
  assert.deepEqual(await rows(page), ["登入頁面跑版", "匯出加上頁碼"]);
  assert.equal(await hint(page).count(), 0);
  assert.equal(await page.locator("#workitems-host .workitems-empty").isVisible(), false);
  // 鍵盤焦點移到清單的第一項，不會掉到頁面最上面。
  assert.equal(await page.evaluate(() => document.activeElement?.classList.contains("workitem")), true);
  // 算手動選的：不會自己換回本週；條件照常存起來（Sprint 不存）。
  await page.waitForTimeout(300);
  assert.deepEqual((await lists(page)).at(-1).filter.iterations, []);
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("md-editor:workitem-filter")));
  assert.deepEqual([stored.projects, stored.role, stored.person], [["產品"], "created", "李大同"]);
  assert.deepEqual(errors, []);
  await context.close();
});

test("放寬狀態、人：篩選列上的選單跟著換，名字的輸入框收起來；還是空的就留在這一區（焦點在新的第一個按鈕）", async () => {
  const { page, context, errors } = await open({ desktop: bySprint });
  await backlogCreatedBy(page);
  await hint(page).getByRole("button", { name: "改成全部狀態" }).click();
  await page.waitForFunction(() => window.__fake.calls.filter((c) => c.cmd === "ado_work_items").at(-1)?.args.filter.state === "all");
  await page.waitForFunction(() => !document.querySelector("#workitems-host .workitems-relax-list")?.textContent.includes("狀態"));
  assert.equal(await button(page, "狀態").textContent(), "全部狀態");
  assert.deepEqual(await conditions(page), ["專案：產品", "Sprint：沒有排進 Sprint（Backlog）", "人：建立者是 李大同"]);
  assert.deepEqual(await actions(page), ["改成所有 Sprint", "改成所有人", "清除全部篩選條件"]);
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), "改成所有 Sprint");
  assert.deepEqual((await lists(page)).at(-1).filter.iterations, ["產品"], "Sprint 不動");

  await hint(page).getByRole("button", { name: "改成所有人" }).click();
  await page.waitForFunction(() => window.__fake.calls.filter((c) => c.cmd === "ado_work_items").at(-1)?.args.filter.person === "");
  await page.waitForFunction(() => !document.querySelector("#workitems-host .workitems-relax-list")?.textContent.includes("李大同"));
  const f = (await lists(page)).at(-1).filter;
  assert.deepEqual([f.role, f.person, f.people, f.iterations], ["assigned", "", [], ["產品"]]);
  assert.equal(await button(page, "人").textContent(), "所有人");
  assert.equal(await page.locator("#workitems-host .workitems-person").isVisible(), false);
  assert.deepEqual(await actions(page), ["改成所有 Sprint", "清除全部篩選條件"]);
  assert.deepEqual(errors, []);
  await context.close();
});

test("「清除全部篩選條件」：回到預設（指派給我、進行中、沒選專案），搜尋文字也清掉", async () => {
  const { page, context, errors } = await open({ desktop: bySprint });
  await backlogCreatedBy(page);
  const all = hint(page).getByRole("button", { name: "清除全部篩選條件" });
  assert.equal(await all.getAttribute("title"), "清除全部篩選條件（回到「指派給我、進行中」）");
  await all.click();
  await page.locator("#workitems-host .workitem-title").first().waitFor();
  const last = (await lists(page)).at(-1);
  assert.deepEqual(last.filter, { role: "assigned", person: "@me", people: [], state: "open", states: [], kinds: [], projects: [], areas: [], iterations: [] });
  assert.equal(last.search, "");
  assert.equal(await button(page, "專案").textContent(), "所有專案");
  assert.equal(await button(page, "人").textContent(), "指派給我");
  assert.equal(await button(page, "狀態").textContent(), "進行中");
  assert.equal(await button(page, "Sprint").isVisible(), false);
  assert.equal(await page.locator("#workitems-host .workitems-filter-clear").isVisible(), false, "沒有條件了：× 收起來");
  assert.equal(await hint(page).count(), 0);
  assert.equal(await status(page), "2 個指派給你、還沒結束的工作項目");
  assert.deepEqual(errors, []);
  await context.close();
});

test("有搜尋文字查不到：有「清掉搜尋文字」，按了之後搜尋框清空並重新查；預設條件時不重複列「清除全部」", async () => {
  const { page, context, errors } = await open({ desktop: bySearch });
  await page.click("#side-tab-workitems");
  await page.locator("#workitems-host .workitem-title").first().waitFor();
  await search(page).fill("登入");
  await search(page).press("Enter");
  await hint(page).waitFor();
  assert.equal(await status(page), "找不到符合的工作項目");
  assert.deepEqual(await conditions(page), ["人：指派給我", "狀態：進行中", "搜尋：登入"]);
  assert.deepEqual(await actions(page), ["改成全部狀態", "改成所有人", "清掉搜尋文字"]);
  await hint(page).getByRole("button", { name: "清掉搜尋文字" }).click();
  // 重新讀沒有搜尋文字的清單（剛讀過，用的是存下的那一份，不一定再問伺服器一次）。
  await page.locator("#workitems-host .workitem-title").first().waitFor();
  assert.equal(await search(page).inputValue(), "");
  assert.deepEqual(await rows(page), ["登入頁面跑版", "匯出加上頁碼"]);
  assert.equal(await status(page), "2 個指派給你、還沒結束的工作項目");
  assert.ok((await lists(page)).every((c) => c.search === "" || c.search === "登入"));
  assert.equal(await hint(page).count(), 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test("只輸入編號查不到：篩選沒有套用，只列搜尋文字與「清掉搜尋文字」", async () => {
  const { page, context, errors } = await open({ desktop: { ...base, ado_work_items: { $by: "search", values: { "": ITEMS, "#999": [] } } } });
  await page.click("#side-tab-workitems");
  await page.locator("#workitems-host .workitem-title").first().waitFor();
  await search(page).fill("#999");
  await search(page).press("Enter");
  await hint(page).waitFor();
  assert.deepEqual(await conditions(page), ["搜尋：#999"]);
  assert.deepEqual(await actions(page), ["清掉搜尋文字"]);
  assert.deepEqual(errors, []);
  await context.close();
});

test("側邊欄很窄（240px）、名稱很長：標籤與按鈕換行，沒有水平溢出；視窗很矮時這一區自己捲動", async () => {
  const { page, context, errors } = await open({ desktop: bySprint, viewport: { width: 900, height: 700 } });
  await page.evaluate(() => document.documentElement.style.setProperty("--outline-width", "240px"));
  await backlogCreatedBy(page);
  // 很長的搜尋文字（沒有空白可以斷行）。
  await search(page).fill("登入頁面在窄螢幕跑版而且按鈕被切掉看不到最後一個字ABCDEFGHIJKLMNOPQRSTUVWXYZ");
  await search(page).press("Enter");
  await page.waitForFunction(() => document.querySelector("#workitems-host .workitems-relax-list")?.textContent.includes("搜尋："));
  const m = await page.evaluate(() => {
    const host = document.querySelector("#workitems-host");
    const box = host.querySelector(".workitems-empty");
    const r = host.getBoundingClientRect();
    const inside = [...box.querySelectorAll("li, button")].every((el) => {
      const b = el.getBoundingClientRect();
      return b.left >= r.left - 0.5 && b.right <= r.right + 0.5 && b.width > 0;
    });
    return { width: r.width, inside, hostOverflow: host.scrollWidth - host.clientWidth, boxOverflow: box.scrollWidth - box.clientWidth, body: document.documentElement.scrollWidth - document.documentElement.clientWidth };
  });
  assert.ok(m.width <= 240, JSON.stringify(m));
  assert.deepEqual([m.inside, m.hostOverflow, m.boxOverflow, m.body], [true, 0, 0, 0], JSON.stringify(m));
  // 很矮的視窗：最後一個按鈕捲得到、按得到。
  await page.setViewportSize({ width: 900, height: 420 });
  const last = hint(page).locator("button").last();
  await last.scrollIntoViewIfNeeded();
  const seen = await last.evaluate((el) => {
    const b = el.getBoundingClientRect();
    const host = document.querySelector("#workitems-host").getBoundingClientRect();
    return b.top >= host.top && b.bottom <= host.bottom + 0.5 && document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2) === el;
  });
  assert.equal(seen, true);
  assert.deepEqual(errors, []);
  await context.close();
});

test("「只看這些」是空的：照原本的訊息，沒有這一區（即使篩選條件和預設不同）", async () => {
  const mine = item(1, "登入頁面跑版");
  const detail = { ...mine, createdBy: "王小明", area: "產品", iteration: "產品", tags: [], description: "<p>說明</p>", details: null, rev: 3, relations: [], attachments: [], comments: [] };
  const { page, context, errors } = await open({ desktop: { ...base, ado_work_items: [[mine]], ado_work_item: { $by: "id", values: { 1: detail } } } });
  // 第一次使用時清單上的都算看過：把記錄清掉，模擬這一個是新的。
  await page.evaluate(() => localStorage.setItem("md-editor:workitem-seen", "{}"));
  await page.reload();
  await page.locator("#side-tab-workitems").click();
  const line = page.locator(".workitems-unseen");
  await line.getByRole("button", { name: "只看這些" }).click();
  await page.locator("#workitems-host .workitems-status", { hasText: "1 個指派給你、新的或有更新的工作項目" }).waitFor();
  // 篩選條件改成和預設不同（所有人）：這份清單不看篩選。
  await pick(page, "人", "所有人");
  assert.equal(await button(page, "人").textContent(), "所有人");
  // 開過就算看過：重新整理後這份清單是空的。
  await page.locator("#workitems-host .workitem", { hasText: "登入頁面跑版" }).click();
  await line.getByText("只列出新的或有更新的（0）").waitFor();
  await page.locator("#workitems-refresh").click();
  await page.locator("#workitems-host .workitems-status", { hasText: "指派給你的工作項目都看過了" }).waitFor();
  assert.equal(await hint(page).count(), 0);
  assert.equal(await page.locator("#workitems-host .workitems-empty").isVisible(), false);
  assert.deepEqual(errors, []);
  await context.close();
});
