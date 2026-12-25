/**
 * 工作項目的「一組篩選」捷徑：把目前的專案、Sprint、人、類型、狀態與排列方式放到標題列（釘選的指令後面、搜尋框左邊；
 * 左側圖示列沒有），點一下就回到那一組；右鍵可以改名、更新成目前的篩選、移除。預設是名稱第一個字的方塊，
 * 設定可以改成正在看的那一組顯示完整名稱；放不下的收進「⋯」；窄視窗時從工作項目面板標題列的圖釘選。
 * 用假的原生端（見 helpers.mjs）。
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
const shortcuts = (page) => page.locator("#title-pins .title-view");
const lastFilter = async (page) => (await calls(page)).filter((c) => c.cmd === "ado_work_items").at(-1)?.args.filter;
const stored = (page) => page.evaluate(() => JSON.parse(localStorage.getItem("md-editor:wiki-shortcuts") ?? "[]"));
/** 窄視窗的側邊欄是抽屜：先在寬的時候換到工作項目面板，縮窄之後再打開抽屜。 */
const narrowWorkItems = async (page, viewport) => {
  await page.click("#side-tab-workitems");
  await page.locator("#workitems-host .workitem", { hasText: "登入頁面跑版" }).first().waitFor();
  await page.setViewportSize(viewport);
  await page.waitForFunction(() => document.querySelector(".workspace").classList.contains("narrow"));
  if (!(await page.locator("#sidebar").isVisible())) await page.locator("[data-command='toggle-outline']").first().click();
  await page.locator("#workitems-pin-view").waitFor();
};
/** `settings`：原生端存的設定（例如釘選的指令）；`more`：其他指令的回應。 */
const openWith = async (views, { settings = {}, viewport, more = {} } = {}) => {
  const opened = await open({ desktop: { ...desktop, custom_title_bar: true, window_control: false, load_settings: JSON.stringify(settings), ...more }, ...(viewport ? { viewport } : {}) });
  await opened.page.evaluate((list) => localStorage.setItem("md-editor:wiki-shortcuts", JSON.stringify(list)), views);
  await opened.page.reload();
  await opened.page.waitForSelector('.activity-tabs [role="tab"][aria-selected="true"]');
  return opened;
};
const current = (page) => page.evaluate(() => [...document.querySelectorAll("#title-pins .title-view")].map((b) => b.getAttribute("aria-current") === "page"));
const waitCurrent = (page, index) =>
  page.waitForFunction((i) => [...document.querySelectorAll("#title-pins .title-view")].findIndex((b) => b.getAttribute("aria-current") === "page") === i, index);
/** 標題列這一排的位置：☰、每個看得到的按鈕（指令、分隔線、篩選捷徑、「⋯」）、搜尋框。 */
const geometry = (page) =>
  page.evaluate(() => {
    const box = (el) => {
      if (!el || !el.getClientRects().length) return null;
      const r = el.getBoundingClientRect();
      return { left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), bottom: Math.round(r.bottom), width: Math.round(r.width) };
    };
    const row = [...document.querySelectorAll("#title-pins > *")].filter((el) => el.getClientRects().length);
    return {
      menu: box(document.querySelector("#main-menu")),
      search: box(document.querySelector("#title-search")),
      topbar: box(document.querySelector(".topbar")),
      bar: box(document.querySelector("#title-pins")),
      row: row.map((el) => ({ kind: el.classList.contains("title-pin") ? "pin" : el.classList.contains("title-view") ? "view" : el.classList.contains("title-pins-sep") ? "sep" : el.id === "title-pins-more" ? "more" : el.className, box: box(el) })),
      views: [...document.querySelectorAll("#title-pins .title-view")].filter((b) => b.getClientRects().length).map((b) => b.querySelector(".title-view-name").textContent),
      inActivityBar: document.querySelectorAll(".activity-bar .title-view, .activity-bar .activity-view, .activity-wiki .activity-wiki-page").length,
    };
  });
/** 這一排在 ☰ 右邊、搜尋框左邊、標題列裡面，彼此不重疊。 */
function assertInRow(g) {
  const s = JSON.stringify(g);
  assert.ok(g.row.length > 0, s);
  for (const { box } of g.row) {
    assert.ok(box.left >= g.menu.right - 1, `在 ☰ 右邊 ${s}`);
    assert.ok(box.right <= g.search.left, `在搜尋框左邊 ${s}`);
    assert.ok(box.top >= g.topbar.top && box.bottom <= g.topbar.bottom, `不超出標題列 ${s}`);
  }
  for (let i = 1; i < g.row.length; i++) assert.ok(g.row[i].box.left >= g.row[i - 1].box.right, `不重疊 ${s}`);
}
const inWindow = async (page, menu) => {
  const r = await menu.evaluate((el) => {
    const b = el.getBoundingClientRect();
    return { left: b.left, top: b.top, right: b.right, bottom: b.bottom, w: innerWidth, h: innerHeight };
  });
  assert.ok(r.left >= 0 && r.top >= 0 && r.right <= r.w && r.bottom <= r.h, `選單在視窗內 ${JSON.stringify(r)}`);
  return r;
};
/** 每一個的設定都不一樣（人、類型、排列方式輪著換）。 */
const view = (i, name = `篩選 ${i}`) => ({ view: `m${i}`, name, filter: { ...FILTER, person: ["", "@me", "李大同"][Math.floor(i / 4) % 3], projects: ["產品"], kinds: i % 2 ? ["Bug"] : ["Task"] }, sprint: [], arrange: ["kind", "state", "priority", "recent"][i % 4], ...(i >= 4 ? { desc: true } : {}) });
const PAGE = { wiki: "w1", wikiName: "產品", path: "/安裝" };
const ITEM = { workItem: 7, kind: "Bug", title: "登入頁面跑版" };

test("存了 2 個：在標題列釘選的指令後面、搜尋框左邊，左側圖示列沒有；點了套用那一組的專案、Sprint、類型與排列方式，並標出正在看的那一組", async () => {
  const { page, context, errors } = await openWith(VIEWS, { settings: { activityCommands: ["find", "settings"] } });
  await shortcuts(page).first().waitFor();
  assert.equal(await shortcuts(page).count(), 2);
  const g = await geometry(page);
  assert.deepEqual(g.row.map((x) => x.kind), ["pin", "pin", "sep", "view", "view"], "指令、分隔線、篩選捷徑");
  assert.equal(g.inActivityBar, 0, "左側圖示列沒有篩選捷徑");
  assertInRow(g);
  assert.equal(await page.locator(".activity-wiki").isHidden(), true, "左側的捷徑區沒有東西：不佔位置");
  // 方塊：名稱的第一個字；名稱藏著。
  assert.deepEqual(await shortcuts(page).evaluateAll((list) => list.map((b) => [b.querySelector(".wiki-badge").textContent, b.querySelector(".title-view-name").getClientRects().length])), [["平", 0], ["產", 0]]);
  assert.ok(g.row[3].box.width <= 34 && g.row[4].box.width <= 34, JSON.stringify(g.row));
  // 滑鼠提示：名稱與這組設定的摘要。
  assert.equal(await shortcuts(page).nth(1).getAttribute("title"), ["產品本週", "專案：產品", "Sprint：目前的 Sprint（自動換到新的）", "人：所有人", "類型：Bug", "狀態：全部狀態"].join("\n"));
  assert.equal(await shortcuts(page).nth(0).getAttribute("aria-label"), "工作項目的篩選：平台申請單");
  // 指著時是卡片：標題列是捷徑的顏色與圖示，下面欄位與值兩欄。
  await shortcuts(page).nth(1).hover();
  const tip = page.locator(".app-tip.app-tip-card:popover-open");
  await tip.waitFor();
  assert.deepEqual(await tip.evaluate((el) => [el.querySelector(".app-tip-head .wiki-badge").textContent, el.querySelector(".app-tip-head > span:last-child").textContent, el.style.getPropertyValue("--hue") !== ""]), ["產", "產品本週", true]);
  assert.deepEqual(await tip.locator(".app-tip-fields > span").allTextContents(), ["專案", "產品", "Sprint", "目前的 Sprint（自動換到新的）", "人", "所有人", "類型", "Bug", "狀態", "全部狀態"]);
  // 卡片比方塊寬很多：左邊和方塊對齊（不是置中蓋到左邊的面板）。
  const [chipLeft, tipLeft] = [(await shortcuts(page).nth(1).boundingBox()).x, (await tip.boundingBox()).x];
  assert.ok(Math.abs(chipLeft - tipLeft) < 1, `${chipLeft} ${tipLeft}`);
  await page.mouse.move(600, 500);

  // 側邊欄在別的面板：點了換到工作項目，篩選是「產品、本週的 Sprint、Bug」。
  await page.click("#side-tab-files");
  await shortcuts(page).nth(1).click();
  await page.waitForFunction(() => document.querySelector('.activity-tabs [role="tab"][aria-selected="true"]')?.id === "side-tab-workitems");
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "ado_work_items" && c.args.filter?.iterations?.[0] === "產品\\Sprint 12"));
  let f = await lastFilter(page);
  assert.deepEqual([f.projects, f.kinds, f.iterations, f.person, f.state], [["產品"], ["Bug"], ["產品\\Sprint 12"], "", "all"]);
  assert.equal(await page.locator("#workitems-host .workitems-arrange").inputValue(), "state");
  assert.match(await page.locator("#workitems-host .workitems-project").textContent(), /產品/);
  await waitCurrent(page, 1);
  // 正在看的那一組：方塊外面一圈強調色的外框（不是只有顏色不同）。
  const ring = await shortcuts(page).evaluateAll((list) => list.map((b) => getComputedStyle(b.querySelector(".wiki-badge")).boxShadow));
  assert.equal(ring[0], "none");
  assert.notEqual(ring[1], "none");
  assert.equal(await page.locator("#workitems-pin-view").evaluate((b) => b.classList.contains("has-current")), true);

  // 換另一組：平台、所有 Sprint（不會自己換回本週）、依類型分組。
  await shortcuts(page).nth(0).click();
  await page.waitForFunction(() => window.__fake.calls.filter((c) => c.cmd === "ado_work_items").at(-1)?.args.filter?.projects?.[0] === "平台");
  await page.waitForTimeout(300);
  f = await lastFilter(page);
  assert.deepEqual([f.projects, f.kinds, f.iterations], [["平台"], [], []]);
  assert.equal(await page.locator("#workitems-host .workitems-arrange").inputValue(), "kind");
  await waitCurrent(page, 0);

  // ← → 在指令與篩選捷徑之間移動。
  await page.locator("#title-pins [data-command='settings']").focus();
  await page.keyboard.press("ArrowRight");
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("aria-label")), "工作項目的篩選：平台申請單");
  await page.keyboard.press("End");
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("aria-label")), "工作項目的篩選：產品本週");
  await page.keyboard.press("Home");
  assert.equal(await page.evaluate(() => document.activeElement?.dataset.command), "find");

  // 按鈕上按下不會拖曳視窗。
  const drags = () => page.evaluate(() => window.__fake.calls.filter((c) => c.cmd === "window_control" && c.args?.action === "drag").length);
  const before = await drags();
  const b = g.row[3].box;
  await page.mouse.move((b.left + b.right) / 2, (b.top + b.bottom) / 2);
  await page.mouse.down();
  await page.mouse.up();
  await page.waitForTimeout(100);
  assert.equal(await drags(), before, "按鈕不觸發拖曳");

  // 手動改了篩選：捷徑不跟著變，外框消失。
  await page.locator("#workitems-host .workitems-arrange").selectOption("recent");
  await waitCurrent(page, -1);
  assert.equal(await page.locator("#workitems-pin-view").evaluate((b) => b.classList.contains("has-current")), false);
  assert.deepEqual((await stored(page)).map((s) => s.arrange), ["kind", "state"]);
  assert.deepEqual(errors, []);
  await context.close();
});

test("和左側圖示列的捷徑存在同一份清單：各畫各的、各排各的，位置不會錯", async () => {
  // 清單裡交錯著：Wiki 頁、篩選、工作項目、篩選。
  const { page, context, errors } = await openWith([PAGE, VIEWS[0], ITEM, VIEWS[1]], { more: { ado_work_item: { ...item(7, "登入頁面跑版"), kind: "Bug" } } });
  await shortcuts(page).first().waitFor();
  const left = page.locator(".activity-wiki .activity-wiki-page");
  assert.deepEqual(await left.evaluateAll((list) => list.map((b) => b.getAttribute("aria-label"))), ["安裝", "Bug 7：登入頁面跑版"]);
  assert.deepEqual(await left.evaluateAll((list) => list.map((b) => b.dataset.index)), ["0", "2"], "索引是在整份清單裡的位置");
  assert.deepEqual((await geometry(page)).views, ["平台申請單", "產品本週"]);
  assert.equal((await geometry(page)).row.some((x) => x.kind === "sep"), false, "沒有釘選的指令：不畫分隔線");

  // 左邊的右鍵選單對到的是自己（不是清單裡同一個順位的篩選）。
  await left.nth(1).click({ button: "right" });
  await page.getByRole("menuitem", { name: "從左側圖示列移除" }).click();
  await page.waitForFunction(() => document.querySelectorAll(".activity-wiki .activity-wiki-page").length === 1);
  assert.deepEqual((await stored(page)).map((s) => s.view ?? s.path ?? s.workItem), ["/安裝", "v1", "v2"]);

  // 標題列上拖曳調整順序：只改篩選之間的順序，Wiki 頁還在原本的位置。
  await shortcuts(page).nth(0).dragTo(shortcuts(page).nth(1), { targetPosition: { x: 26, y: 16 } });
  await page.waitForFunction(() => JSON.parse(localStorage.getItem("md-editor:wiki-shortcuts")).map((s) => s.view ?? s.path).join() === "/安裝,v2,v1");
  assert.deepEqual((await geometry(page)).views, ["產品本週", "平台申請單"]);
  // 拖到標題列外面（編輯區）放開：不會移除。
  await shortcuts(page).nth(0).dragTo(page.locator(".statusbar"));
  await page.waitForTimeout(200);
  assert.deepEqual((await stored(page)).map((s) => s.view ?? s.path), ["/安裝", "v2", "v1"]);
  assert.equal(await shortcuts(page).count(), 2);
  assert.deepEqual(errors, []);
  await context.close();
});

test("設定「正在看的那一組顯示完整名稱」：正在看的變成有名稱的標籤，其他是方塊；關掉馬上變回來；名稱太長會截斷", async () => {
  const long = { ...VIEWS[1], view: "v3", name: "產品團隊本週要處理完的所有問題與申請單", arrange: "priority" };
  const { page, context, errors } = await openWith([...VIEWS, long], { settings: { activityCommands: ["find"] } });
  await shortcuts(page).nth(1).click();
  await waitCurrent(page, 1);
  const widths = () => shortcuts(page).evaluateAll((list) => list.map((b) => Math.round(b.getBoundingClientRect().width)));
  const names = () => shortcuts(page).evaluateAll((list) => list.map((b) => b.querySelector(".title-view-name").getClientRects().length > 0));
  assert.deepEqual(await names(), [false, false, false], "預設：都是方塊");
  const square = await widths();

  // 在設定的 Azure DevOps 頁打開。
  await page.keyboard.press("Control+Shift+P");
  await page.locator("dialog[open] input").first().fill("設定");
  await page.keyboard.press("Enter");
  await page.click("dialog[open] [role=tab]:has-text('Azure DevOps')");
  const toggle = page.locator("dialog[open] input[data-key=viewShortcutNames]");
  assert.equal(await toggle.isChecked(), false, "預設關閉");
  assert.match(await page.locator("dialog[open] .settings-row:has(input[data-key=viewShortcutNames])").textContent(), /標題列上的篩選捷徑：正在看的那一組顯示完整名稱.*方塊/s);
  await toggle.click();
  // 馬上生效（設定還開著）。
  await page.waitForFunction(() => document.querySelectorAll("#title-pins .title-view")[1].querySelector(".title-view-name").getClientRects().length > 0);
  assert.deepEqual(await names(), [false, true, false], "只有正在看的那一組顯示名稱");
  let w = await widths();
  assert.ok(w[1] > square[1] + 30 && w[1] <= 140, `標籤比方塊寬、不超過 140px ${w}`);
  assert.deepEqual([w[0], w[2]], [square[0], square[2]], "其他的還是方塊");
  assert.equal(await shortcuts(page).nth(1).locator(".title-view-name").textContent(), "產品本週");
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "save_settings" && JSON.parse(c.args.json).viewShortcutNames === true));
  await page.keyboard.press("Escape");
  assertInRow(await geometry(page));

  // 換成名稱很長的那一組：標籤最寬 140px，名稱用「…」截斷，仍然在搜尋框左邊。
  await shortcuts(page).nth(2).click();
  await waitCurrent(page, 2);
  assert.deepEqual(await names(), [false, false, true]);
  w = await widths();
  assert.equal(w[2], 140, `最寬 140px ${w}`);
  assert.equal(w[1], square[1], "不再是正在看的：變回方塊");
  const cut = await shortcuts(page).nth(2).locator(".title-view-name").evaluate((el) => [el.scrollWidth > el.clientWidth, getComputedStyle(el).textOverflow]);
  assert.deepEqual(cut, [true, "ellipsis"]);
  assertInRow(await geometry(page));

  // 關掉：馬上變回方塊（外框還在）。
  await page.keyboard.press("Control+Shift+P");
  await page.locator("dialog[open] input").first().fill("設定");
  await page.keyboard.press("Enter");
  await page.click("dialog[open] [role=tab]:has-text('Azure DevOps')");
  await toggle.click();
  await page.waitForFunction(() => !document.querySelector("#title-pins .title-view-name")?.getClientRects().length && [...document.querySelectorAll("#title-pins .title-view-name")].every((n) => !n.getClientRects().length));
  assert.deepEqual(await widths(), square);
  assert.deepEqual(await current(page), [false, false, true]);
  assert.deepEqual(errors, []);
  await context.close();
});

test("存了很多個＋釘了幾個指令：放不下的照順序收進「⋯」，選單裡有完整名稱、選得到最後一個、留在視窗內（很矮的視窗）；正在看的那一組在「⋯」裡時「⋯」用強調色", async () => {
  const many = Array.from({ length: 12 }, (_, i) => view(i, `第 ${i + 1} 組篩選：產品的問題與申請單`));
  const { page, context, errors } = await openWith(many, { settings: { activityCommands: ["find", "settings", "pin-manage"] }, viewport: { width: 1200, height: 260 } });
  await page.locator("#title-pins-more").waitFor();
  const g = await geometry(page);
  assertInRow(g);
  const kinds = g.row.map((x) => x.kind);
  const shown = kinds.filter((k) => k === "view").length;
  assert.deepEqual(kinds, ["pin", "pin", "pin", "sep", ...Array(shown).fill("view"), "more"], "由左到右：指令、篩選，放不下的進「⋯」");
  assert.ok(shown >= 1 && shown < 12, `只放得下一部分 ${shown}`);
  assert.equal(await page.locator("#title-pins-more").evaluate((b) => b.classList.contains("has-current")), false);

  await page.locator("#title-pins-more").click();
  const menu = page.locator("#title-pins-more-popover");
  await menu.waitFor();
  const items = menu.getByRole("menuitemradio");
  assert.equal(await items.count(), 12 - shown, "其餘的都列在選單裡");
  assert.equal(await menu.locator(".menu-head").textContent(), "工作項目的篩選");
  assert.equal((await items.first().textContent()).trim(), many[shown].name, "完整的名稱");
  const rect = await inWindow(page, menu);
  // 最後一個：捲得到、點得到、會套用。
  const lastItem = items.last();
  assert.equal((await lastItem.textContent()).trim(), many[11].name);
  await lastItem.scrollIntoViewIfNeeded();
  const lr = await lastItem.boundingBox();
  assert.ok(lr.y >= rect.top - 1 && lr.y + lr.height <= rect.h + 1, `最後一項在視窗內 ${JSON.stringify(lr)}`);
  await lastItem.click();
  await page.waitForFunction(() => window.__fake.calls.filter((c) => c.cmd === "ado_work_items").at(-1)?.args.filter?.kinds?.[0] === "Bug");
  assert.equal(await page.locator("#workitems-host .workitems-arrange").inputValue(), "recent");
  // 正在看的那一組在「⋯」裡：「⋯」用強調色，選單裡那一項打勾。
  await page.waitForFunction(() => document.querySelector("#title-pins-more").classList.contains("has-current"));
  await page.locator("#title-pins-more").click();
  await items.last().waitFor();
  assert.deepEqual(await items.evaluateAll((list) => list.map((el) => el.getAttribute("aria-checked")).filter((x) => x === "true").length), 1);
  assert.equal(await items.last().getAttribute("aria-checked"), "true");
  await page.keyboard.press("Escape");

  // 指令也放不下時：選單裡先是指令，再是篩選（小標題隔開）。
  await page.setViewportSize({ width: 800, height: 400 });
  await page.waitForFunction(() => [...document.querySelectorAll("#title-pins .title-view")].every((b) => !b.getClientRects().length));
  const narrow = await geometry(page);
  assertInRow(narrow);
  assert.equal(narrow.row.some((x) => x.kind === "sep"), false, "看得到的只剩指令：不畫分隔線");
  const pinsShown = narrow.row.filter((x) => x.kind === "pin").length;
  await page.locator("#title-pins-more").click();
  await items.last().waitFor();
  assert.equal(await menu.getByRole("menuitem").count(), 3 - pinsShown);
  assert.equal(await items.count(), 12);
  await inWindow(page, menu);
  await page.keyboard.press("Escape");

  // 視窗變寬：多放幾個。
  await page.setViewportSize({ width: 1700, height: 700 });
  await page.waitForFunction((n) => [...document.querySelectorAll("#title-pins .title-view")].filter((b) => b.getClientRects().length).length > n, shown);
  assertInRow(await geometry(page));
  assert.deepEqual(errors, []);
  await context.close();
});

test("窄視窗（600px）：標題列那一排藏起來，從工作項目面板標題列的圖釘選得到並套用；選單留在視窗內", async () => {
  const { page, context, errors } = await openWith(VIEWS);
  await page.waitForFunction(() => document.querySelectorAll("#title-pins .title-view").length === 2);
  await narrowWorkItems(page, { width: 600, height: 420 });
  assert.equal((await geometry(page)).bar, null, "整排藏起來");
  const pin = page.locator("#workitems-pin-view");
  assert.equal(await pin.getAttribute("aria-label"), "工作項目的篩選捷徑");
  assert.equal(await pin.getAttribute("aria-haspopup"), "menu");
  await pin.click();
  const menu = page.locator("#workitems-pin-view-popover");
  await menu.waitFor();
  await inWindow(page, menu);
  assert.equal(await menu.locator(".menu-head").first().textContent(), "存好的篩選");
  const items = menu.locator(":scope > [role=menuitemradio]");
  assert.deepEqual(await items.evaluateAll((list) => list.map((el) => [el.textContent.trim(), el.getAttribute("aria-checked")])), [["平台申請單", "false"], ["產品本週", "false"]]);
  assert.equal(await menu.locator(":scope > [role=menuitem]", { hasText: "把目前的篩選存成捷徑" }).count(), 1);
  await items.nth(1).click();
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "ado_work_items" && c.args.filter?.iterations?.[0] === "產品\\Sprint 12"));
  const f = await lastFilter(page);
  assert.deepEqual([f.projects, f.kinds], [["產品"], ["Bug"]]);
  // 正在看的打勾；已經存過的不再列「把目前的篩選存成捷徑」；圖釘用強調色。
  await page.waitForFunction(() => document.querySelector("#workitems-pin-view").classList.contains("has-current"));
  await pin.click();
  assert.deepEqual(await items.evaluateAll((list) => list.map((el) => el.getAttribute("aria-checked"))), ["false", "true"]);
  assert.equal(await menu.locator(":scope > [role=menuitem]", { hasText: "把目前的篩選存成捷徑" }).count(), 0);
  // 「整理捷徑」裡每一組都可以改名、移除（不用右鍵）。
  await menu.locator(":scope > [role=menuitem]", { hasText: "整理捷徑" }).click();
  await page.locator("[role=menu].submenu:popover-open > [role=menuitem]", { hasText: "平台申請單" }).click();
  await page.locator("[role=menu].submenu:popover-open [role=menu].submenu:popover-open").getByRole("menuitem", { name: "從標題列移除" }).click();
  await page.waitForFunction(() => document.querySelectorAll("#title-pins .title-view").length === 1);
  assert.deepEqual((await stored(page)).map((s) => s.name), ["產品本週"]);
  assert.deepEqual(errors, []);
  await context.close();
});

test("面板標題列的圖釘：還沒有存好的篩選時按了直接存到標題列；之後是選單，一樣的不重複放；右鍵可以改名、更新、移除", async () => {
  const { page, context, errors } = await openWith([]);
  await page.click("#side-tab-workitems");
  await page.locator("#workitems-host .workitem", { hasText: "登入頁面跑版" }).first().waitFor();
  assert.equal((await geometry(page)).bar, null, "沒有釘選的指令也沒有篩選捷徑：這一排不佔位置");
  const pin = page.locator("#workitems-pin-view");
  assert.equal(await pin.getAttribute("aria-label"), "把目前的篩選放到標題列");
  assert.equal(await pin.getAttribute("aria-haspopup"), null);
  // 預設的篩選（指派給我、進行中、沒選專案）：名稱是「工作項目」。
  await pin.click();
  await page.waitForFunction(() => document.querySelectorAll("#title-pins .title-view").length === 1);
  assert.equal(await page.locator("#workitems-pin-view-popover").isVisible(), false, "直接存，不開選單");
  let list = await stored(page);
  assert.equal(list[0].name, "工作項目");
  assert.deepEqual([list[0].filter.person, list[0].filter.state, list[0].filter.projects, list[0].sprint], ["@me", "open", [], []]);
  assert.deepEqual(await current(page), [true], "剛放上去的就是現在這一組");
  assertInRow(await geometry(page));
  // 換一種排列方式，從選單再存一組。
  await page.locator("#workitems-host .workitems-arrange").selectOption("priority");
  await waitCurrent(page, -1);
  await pin.click();
  await page.locator("#workitems-pin-view-popover").getByRole("menuitem", { name: "把目前的篩選存成捷徑" }).click();
  await page.waitForFunction(() => document.querySelectorAll("#title-pins .title-view").length === 2);
  assert.deepEqual(await current(page), [false, true]);

  // 右鍵改名。
  await shortcuts(page).nth(1).click({ button: "right" });
  assert.equal(await page.getByRole("menuitem", { name: "更新成目前的篩選" }).count(), 0, "現在就是這一組：不用更新");
  await page.getByRole("menuitem", { name: "改名…" }).click();
  const dialog = page.locator("dialog[open]");
  await dialog.locator("input").fill("我的待辦");
  await dialog.getByRole("button", { name: "改名" }).click();
  await page.waitForFunction(() => document.querySelectorAll("#title-pins .title-view")[1]?.getAttribute("aria-label") === "工作項目的篩選：我的待辦");
  assert.equal(await shortcuts(page).nth(1).locator(".wiki-badge").textContent(), "我");

  // 換了排列方式之後，右鍵「更新成目前的篩選」：捷徑記住新的設定，名稱不變。
  await page.locator("#workitems-host .workitems-arrange").selectOption("state");
  await waitCurrent(page, -1);
  await shortcuts(page).nth(1).click({ button: "right" });
  await page.getByRole("menuitem", { name: "更新成目前的篩選" }).click();
  await waitCurrent(page, 1);
  list = await stored(page);
  assert.deepEqual([list[1].name, list[1].arrange], ["我的待辦", "state"]);

  // 右鍵移除。
  await shortcuts(page).nth(1).click({ button: "right" });
  await page.getByRole("menuitem", { name: "從標題列移除" }).click();
  await page.waitForFunction(() => document.querySelectorAll("#title-pins .title-view").length === 1);
  assert.deepEqual((await stored(page)).map((s) => s.name), ["工作項目"]);
  assert.deepEqual(errors, []);
  await context.close();
});

test("把面板標題「工作項目」拖到標題列：出現放置區，放下變成捷徑；拖到左側圖示列不會建立；一樣的不重複放；很矮的視窗右鍵選單也留在視窗內", async () => {
  const { page, context, errors } = await openWith([PAGE], { viewport: { width: 1100, height: 420 } });
  await page.click("#side-tab-workitems");
  await page.locator("#workitems-host .workitem", { hasText: "登入頁面跑版" }).first().waitFor();
  const title = page.locator("#panel-workitems .side-head h2");
  assert.equal(await title.getAttribute("draggable"), "true");
  assert.match(await title.getAttribute("title"), /拖到標題列/);

  // 拖到左側圖示列：不會建立（那裡也不出現放置區）。
  await title.dragTo(page.locator(".activity-bar"));
  await page.waitForTimeout(200);
  assert.equal(await shortcuts(page).count(), 0);
  assert.deepEqual(await stored(page), [PAGE]);
  assert.equal(await page.locator(".activity-wiki-drop").isVisible(), false);

  // 拖起來：標題列出現放置區（原本這一排是空的、藏著的）。
  assert.equal(await page.locator("#title-pins").isVisible(), false);
  const from = await title.boundingBox();
  await page.mouse.move(from.x + 10, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + 60, from.y + 40, { steps: 4 });
  const zone = page.locator("#title-pins .title-view-drop");
  await zone.waitFor();
  assert.equal(await zone.textContent(), "存成篩選捷徑");
  assert.equal(await zone.getAttribute("title"), "放到這裡，存成篩選捷徑");
  assert.equal(await page.locator(".activity-wiki-drop").isVisible(), false, "左側圖示列不出現放置區");
  const z = await zone.boundingBox();
  const g = await geometry(page);
  assert.ok(z.x >= g.menu.right - 1 && z.x + z.width <= g.search.left && z.y >= g.topbar.top && z.y + z.height <= g.topbar.bottom, `放置區在標題列 ☰ 與搜尋框之間 ${JSON.stringify(z)}`);
  await page.mouse.move(z.x + z.width / 2, z.y + z.height / 2, { steps: 6 });
  await page.mouse.up();
  await page.waitForFunction(() => document.querySelectorAll("#title-pins .title-view").length === 1);
  assert.equal(await zone.isVisible(), false, "放下之後放置區收起來");
  assert.deepEqual((await stored(page)).map((s) => s.name ?? s.path), ["/安裝", "工作項目"]);
  assert.deepEqual(await current(page), [true]);
  assert.equal(await page.locator(".activity-wiki .activity-wiki-page").count(), 1, "左邊的 Wiki 頁捷徑還在");

  // 一樣的一組再拖一次：不多放，說一聲。
  await title.dragTo(page.locator("#title-pins"));
  await page.locator(".toast", { hasText: "標題列上已經有這組篩選" }).waitFor();
  assert.equal(await shortcuts(page).count(), 1);

  await shortcuts(page).first().click({ button: "right" });
  const menu = page.locator("[role=menu]:popover-open").last();
  await menu.waitFor();
  await inWindow(page, menu);
  assert.deepEqual(errors, []);
  await context.close();
});

test("窄視窗拖面板標題：藏起來的那一排只出現放置區，放下一樣存得起來", async () => {
  const { page, context, errors } = await openWith([], { settings: { activityCommands: ["find"] } });
  await narrowWorkItems(page, { width: 700, height: 600 });
  const title = page.locator("#panel-workitems .side-head h2");
  const from = await title.boundingBox();
  await page.mouse.move(from.x + 10, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + 60, from.y + 40, { steps: 4 });
  const zone = page.locator("#title-pins .title-view-drop");
  await zone.waitFor();
  assert.equal(await page.locator("#title-pins .title-pin").isVisible(), false, "按鈕還是藏著");
  const z = await zone.boundingBox();
  await page.mouse.move(z.x + z.width / 2, z.y + z.height / 2, { steps: 6 });
  await page.mouse.up();
  await page.waitForFunction(() => JSON.parse(localStorage.getItem("md-editor:wiki-shortcuts") ?? "[]").length === 1);
  assert.equal(await page.locator("#title-pins").isVisible(), false, "放下之後這一排又藏起來");
  assert.deepEqual(errors, []);
  await context.close();
});
