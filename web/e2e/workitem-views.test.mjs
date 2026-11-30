/**
 * 工作項目的「一組篩選」捷徑：把目前的專案、Sprint、人、類型、狀態與排列方式放到左側圖示列，
 * 點一下就回到那一組；右鍵可以改名、更新成目前的篩選、移除。用假的原生端（見 helpers.mjs）。
 * 先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { calls, open } from "./helpers.mjs";

const item = (id, title) => ({
  id,
  title,
  state: "Active",
  kind: "Task",
  project: "產品",
  assignedTo: "王小明",
  changed: "2026-11-20T00:00:00Z",
  priority: 2,
  webUrl: `https://ado.test/c/產品/_workitems/edit/${id}`,
});
const desktop = {
  ado_account: { url: "https://ado.test/c", name: "王小明" },
  ado_work_items: [[item(1, "登入頁面跑版"), item(2, "匯出加上頁碼")]],
  ado_work_item_filters: { projects: ["產品", "平台"], kinds: ["Task", "Bug"], stateSets: [] },
  ado_work_item_scope: { areas: [], people: ["王小明", "李大同"] },
  ado_teams: [[{ id: "t1", name: "產品團隊", default: true }]],
  ado_team_iterations: [
    [
      { id: "i11", name: "Sprint 11", path: "產品\\Sprint 11", start: "2026-11-02T00:00:00Z", finish: "2026-11-13T00:00:00Z", current: false },
      { id: "i12", name: "Sprint 12", path: "產品\\Sprint 12", start: "2026-11-16T00:00:00Z", finish: "2026-11-27T00:00:00Z", current: true },
    ],
  ],
};
const FILTER = { role: "assigned", person: "", state: "all", states: [], kinds: [], areas: [] };
/** 兩個存好的捷徑：平台的所有 Sprint（依類型分組）、產品本週的 Sprint。 */
const VIEWS = [
  { view: "v1", name: "平台申請單", filter: { ...FILTER, projects: ["平台"] }, sprint: [], arrange: "kind" },
  { view: "v2", name: "產品本週", filter: { ...FILTER, projects: ["產品"], kinds: ["Bug"] }, sprint: "current", arrange: "state" },
];
const shortcuts = (page) => page.locator(".activity-wiki-page.activity-view");
const lastFilter = async (page) => (await calls(page)).filter((c) => c.cmd === "ado_work_items").at(-1)?.args.filter;
const stored = (page) => page.evaluate(() => JSON.parse(localStorage.getItem("md-editor:wiki-shortcuts") ?? "[]"));
const openWith = async (views) => {
  const opened = await open({ desktop });
  await opened.page.evaluate((list) => localStorage.setItem("md-editor:wiki-shortcuts", JSON.stringify(list)), views);
  await opened.page.reload();
  await opened.page.waitForSelector('.activity-tabs [role="tab"][aria-selected="true"]');
  return opened;
};

test("點捷徑：打開工作項目面板並套用那一組的專案、Sprint、類型與排列方式；現在是哪一組有小圓點", async () => {
  const { page, context, errors } = await openWith(VIEWS);
  assert.equal(await shortcuts(page).count(), 2);
  // 滑鼠提示：名稱與這組設定的摘要。
  assert.equal(await shortcuts(page).nth(1).getAttribute("title"), ["產品本週", "專案：產品", "Sprint：本週的 Sprint（每週自動換）", "人：所有人", "類型：Bug", "狀態：全部狀態"].join("\n"));
  assert.equal(await shortcuts(page).nth(0).getAttribute("aria-label"), "工作項目的篩選：平台申請單");

  // 側邊欄在別的面板：點了換到工作項目，篩選是「產品、本週的 Sprint、Bug」。
  await page.click("#side-tab-files");
  await shortcuts(page).nth(1).click();
  await page.waitForFunction(() => document.querySelector('.activity-tabs [role="tab"][aria-selected="true"]')?.id === "side-tab-workitems");
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "ado_work_items" && c.args.filter?.iterations?.[0] === "產品\\Sprint 12"));
  let f = await lastFilter(page);
  assert.deepEqual([f.projects, f.kinds, f.iterations, f.person, f.state], [["產品"], ["Bug"], ["產品\\Sprint 12"], "", "all"]);
  assert.equal(await page.locator("#workitems-host .workitems-arrange").inputValue(), "state");
  assert.match(await page.locator("#workitems-host .workitems-project").textContent(), /產品/);
  await page.waitForFunction(() => document.querySelectorAll(".activity-view")[1]?.getAttribute("aria-current") === "page");
  assert.equal(await shortcuts(page).nth(0).getAttribute("aria-current"), null);

  // 換另一組：平台、所有 Sprint（不會自己換回本週）、依類型分組。
  await shortcuts(page).nth(0).click();
  await page.waitForFunction(() => window.__fake.calls.filter((c) => c.cmd === "ado_work_items").at(-1)?.args.filter?.projects?.[0] === "平台");
  await page.waitForTimeout(300);
  f = await lastFilter(page);
  assert.deepEqual([f.projects, f.kinds, f.iterations], [["平台"], [], []]);
  assert.equal(await page.locator("#workitems-host .workitems-arrange").inputValue(), "kind");
  await page.waitForFunction(() => document.querySelectorAll(".activity-view")[0]?.getAttribute("aria-current") === "page");
  assert.equal(await shortcuts(page).nth(1).getAttribute("aria-current"), null);

  // 手動改了篩選：捷徑不跟著變，小圓點消失。
  await page.locator("#workitems-host .workitems-arrange").selectOption("recent");
  await page.waitForFunction(() => !document.querySelector(".activity-view[aria-current]"));
  assert.deepEqual((await stored(page)).map((s) => s.arrange), ["kind", "state"]);
  assert.deepEqual(errors, []);
  await context.close();
});

test("標題列的圖釘：把目前的篩選放到圖示列；一樣的不重複放；右鍵可以改名、更新、移除", async () => {
  const { page, context, errors } = await openWith([VIEWS[0]]);
  await page.click("#side-tab-workitems");
  await page.locator("#workitems-host .workitem", { hasText: "登入頁面跑版" }).first().waitFor();
  // 預設的篩選（指派給我、進行中、沒選專案）：名稱是「工作項目」。
  await page.click("#workitems-pin-view");
  await page.waitForFunction(() => document.querySelectorAll(".activity-view").length === 2);
  let list = await stored(page);
  assert.equal(list[1].name, "工作項目");
  assert.deepEqual([list[1].filter.person, list[1].filter.state, list[1].filter.projects, list[1].sprint], ["@me", "open", [], []]);
  assert.equal(await shortcuts(page).nth(1).getAttribute("aria-current"), "page", "剛放上去的就是現在這一組");
  // 再按一次：已經有一樣的，不多放。
  await page.click("#workitems-pin-view");
  await page.locator(".toast", { hasText: "已經有這組篩選" }).waitFor();
  assert.equal(await shortcuts(page).count(), 2);

  // 右鍵改名。
  await shortcuts(page).nth(1).click({ button: "right" });
  assert.equal(await page.getByRole("menuitem", { name: "更新成目前的篩選" }).count(), 0, "現在就是這一組：不用更新");
  await page.getByRole("menuitem", { name: "改名…" }).click();
  const dialog = page.locator("dialog[open]");
  await dialog.locator("input").fill("我的待辦");
  await dialog.getByRole("button", { name: "改名" }).click();
  await page.waitForFunction(() => document.querySelectorAll(".activity-view")[1]?.getAttribute("aria-label") === "工作項目的篩選：我的待辦");

  // 換了排列方式之後，右鍵「更新成目前的篩選」：捷徑記住新的設定，名稱不變。
  await page.locator("#workitems-host .workitems-arrange").selectOption("priority");
  await page.waitForFunction(() => !document.querySelector(".activity-view[aria-current]"));
  await shortcuts(page).nth(1).click({ button: "right" });
  await page.getByRole("menuitem", { name: "更新成目前的篩選" }).click();
  await page.waitForFunction(() => document.querySelectorAll(".activity-view")[1]?.getAttribute("aria-current") === "page");
  list = await stored(page);
  assert.deepEqual([list[1].name, list[1].arrange], ["我的待辦", "priority"]);

  // 右鍵移除。
  await shortcuts(page).nth(1).click({ button: "right" });
  await page.getByRole("menuitem", { name: "從左側圖示列移除" }).click();
  await page.waitForFunction(() => document.querySelectorAll(".activity-view").length === 1);
  assert.deepEqual((await stored(page)).map((s) => s.name), ["平台申請單"]);
  assert.deepEqual(errors, []);
  await context.close();
});

test("把面板標題「工作項目」拖到圖示列：變成捷徑；視窗很矮時右鍵選單也留在視窗內", async () => {
  const { page, context, errors } = await open({ desktop, viewport: { width: 1100, height: 420 } });
  await page.click("#side-tab-workitems");
  await page.locator("#workitems-host .workitem", { hasText: "登入頁面跑版" }).first().waitFor();
  const title = page.locator("#panel-workitems .side-head h2");
  assert.equal(await title.getAttribute("draggable"), "true");
  await title.dragTo(page.locator(".activity-bar"));
  await page.waitForFunction(() => document.querySelectorAll(".activity-view").length === 1);
  assert.equal((await stored(page))[0].name, "工作項目");
  await shortcuts(page).first().click({ button: "right" });
  const menu = page.locator("[role=menu]").last();
  await menu.waitFor();
  const box = await menu.boundingBox();
  assert.ok(box.y >= 0 && box.y + box.height <= 420 && box.x >= 0 && box.x + box.width <= 1100, "選單在視窗內");
  assert.deepEqual(errors, []);
  await context.close();
});
