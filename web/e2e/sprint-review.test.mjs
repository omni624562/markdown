/**
 * Sprint 進度（app/sprint-review.ts）：Sprint 結束前 2 個工作天鈴鐺提醒一次，點了打開 Sprint 進度的分頁；
 * 上面是完成幾件、各狀態、要注意的，下面依上層（預設）或依人分組；可以關閉底下都完成的上層、把還沒完成的移到下一個 Sprint。
 * 用假的原生端（見 helpers.mjs），時間固定在台灣時間 2026-12-03（週四），Sprint 48 到 12/4（週五）為止。
 * 先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { calls, open } from "./helpers.mjs";

const TZ = "Asia/Taipei";
const NOW = new Date("2026-12-03T09:30:00+08:00");

const item = (id, title, more = {}) => ({
  id,
  title,
  state: "Active",
  kind: "Task",
  project: "產品",
  assignedTo: "王小明",
  changed: "2026-12-02T08:00:00Z",
  priority: 2,
  area: "產品\\前端",
  webUrl: `https://ado.test/c/產品/_workitems/edit/${id}`,
  ...more,
});
const sprint = (n, start, finish, current = false) => ({ id: `it-${n}`, name: `Sprint ${n}`, path: `產品\\Sprint ${n}`, start, finish, current });

const STORY = item(500, "結帳流程改版", { kind: "User Story", assignedTo: "李大同" });
const DONE_STORY = item(510, "會員中心的大頭貼", { kind: "User Story", assignedTo: "陳美玲" });
const ITEMS = [
  STORY,
  item(501, "畫結帳頁的設計稿", { state: "Closed" }),
  item(502, "串接付款服務", { changed: "2026-11-25T08:00:00Z" }),
  item(503, "補結帳流程的測試", { state: "New", assignedTo: null }),
  item(511, "上傳大頭貼", { state: "Closed", assignedTo: "陳美玲" }),
  item(512, "裁切大頭貼", { state: "Closed", assignedTo: "陳美玲" }),
  item(520, "登入頁在窄螢幕跑版", { kind: "Bug", assignedTo: "李大同", area: "產品\\後端" }),
];
const DATA = {
  items: ITEMS,
  links: [
    [501, 500],
    [502, 500],
    [503, 500],
    [511, 510],
    [512, 510],
  ],
  parents: [DONE_STORY],
  truncated: false,
};

const desktop = (more = {}) => ({
  ado_account: { url: "https://ado.test/c", name: "王小明" },
  ado_work_items: [[]],
  ado_work_item_filters: { projects: ["產品"], kinds: ["Task", "Bug", "User Story"] },
  ado_work_item_scope: { areas: ["產品", "產品\\前端", "產品\\後端"], people: ["王小明", "李大同"] },
  ado_teams: [[{ id: "team-1", name: "產品團隊", default: true, mine: true }]],
  ado_team_iterations: [[sprint(47, "2026-11-09T00:00:00Z", "2026-11-20T00:00:00Z"), sprint(48, "2026-11-23T00:00:00Z", "2026-12-04T00:00:00Z", true), sprint(49, "2026-12-07T00:00:00Z", "2026-12-18T00:00:00Z")]],
  ado_sprint_items: [DATA],
  ado_work_item_states: { $by: "kind", values: { "User Story": ["New", "Active", "Resolved", "Closed", "Removed"], Task: ["New", "Active", "Closed", "Removed"], Bug: ["New", "Active", "Resolved", "Closed"] } },
  ...more,
});

/** 從鈴鐺的 Sprint 提醒打開。 */
async function openReview(more) {
  const opened = await open({ desktop: desktop(more), timezoneId: TZ, now: NOW });
  const { page } = opened;
  await page.locator("#top-notifications").click();
  const notice = page.locator("#notif-sprint");
  await notice.waitFor();
  const view = page.locator(".sr-page");
  return { ...opened, notice, view };
}

const updates = async (page) => (await calls(page)).filter((c) => c.cmd === "ado_work_item_update").map((c) => [c.args.id, c.args.change]);

test("Sprint 進度：鈴鐺提醒、完成幾件與要注意的、依上層分組，關閉底下都完成的上層", async () => {
  const { page, context, errors, notice, view } = await openReview();
  assert.match(await notice.textContent(), /Sprint 48 還剩 2 個工作天/);
  assert.match(await notice.textContent(), /你還有 1 件沒完成・團隊共 3 件/);
  await notice.locator(".notif-open").click();
  await page.waitForFunction(() => document.querySelectorAll(".sr-card").length > 0);
  assert.equal(await view.locator("h1").textContent(), "Sprint 48 進度");
  assert.equal(await view.locator(".sr-head .sr-left").textContent(), "還剩 2 個工作天");
  // 時間條：11/23（一）到 12/4（週五）共 10 個工作天，今天（12/3）算還剩 2 天：時間過了 80%，完成 50% 落後。
  assert.equal(await view.locator(".sr-time-pct").textContent(), "時間過了 80%");
  assert.equal(await view.locator(".sr-time-done").textContent(), "完成 50%");
  assert.equal(await view.locator(".sr-time-done").evaluate((e) => e.classList.contains("behind")), true);
  // 算 Task 與 Bug（底下沒有子項目的），上層不算：6 件完成 3 件。
  assert.equal(await view.locator(".sr-big b").textContent(), "3");
  assert.equal(await view.locator(".sr-big em").textContent(), "50%");
  const chips = await view.locator(".sr-summary .sr-chip").evaluateAll((list) => list.map((b) => `${b.dataset.warning}=${b.querySelector("b").textContent}`));
  assert.deepEqual(chips, ["open=3", "unassigned=1", "closable=1", "stale=1"]);
  // 依上層：還有沒完成的在前；底下都完成、自己還沒關的上層有「關閉」；沒有上層的放最後。
  const cards = await view.locator(":scope > .sr-card").evaluateAll((list) => list.map((c) => c.dataset.id ?? "-"));
  assert.deepEqual(cards, ["500", "510", "-"]);
  const first = view.locator('.sr-card[data-id="500"]');
  assert.match(await first.locator(".sr-progress").textContent(), /完成 1／3/);
  assert.match(await first.locator('.sr-row[data-id="502"]').textContent(), /8 天沒更新/);
  assert.match(await first.locator('.sr-row[data-id="503"]').textContent(), /沒有指派/);
  await view.locator('.sr-card[data-id="510"] .sr-close').click();
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "ado_work_item_update"));
  assert.deepEqual(await updates(page), [[510, { state: "Closed", rev: null }]]);
  assert.deepEqual(errors, []);
  await context.close();
});

test("Sprint 進度：只看還沒完成的，全選移到下一個 Sprint（先列出來確認）", async () => {
  const { page, context, errors, notice, view } = await openReview();
  await notice.locator(".notif-open").click();
  await view.locator('.sr-summary .sr-chip[data-warning="open"]').click();
  await page.waitForFunction(() => document.querySelectorAll(".sr-page .sr-row").length === 3);
  assert.equal(await view.locator(".sr-bulk-count").textContent(), "勾選要一起改的項目");
  await view.locator(".sr-bulk .sr-check").check();
  assert.equal(await view.locator(".sr-bulk-count").textContent(), "已選 3 件");
  await view.locator(".sr-bulk .sr-move").click();
  const dialog = page.locator("dialog.sr-move-dialog[open]");
  await dialog.waitFor();
  assert.equal(await dialog.locator("h2").textContent(), "移到 Sprint 49");
  assert.equal(await dialog.locator(".sr-move-item").count(), 3);
  // 取消勾選一項：只移兩項。
  await dialog.locator(".sr-move-item", { hasText: "登入頁在窄螢幕跑版" }).locator("input").uncheck();
  assert.equal(await dialog.locator("button[type=submit]").textContent(), "移過去（2 件）");
  await dialog.locator("button[type=submit]").click();
  await dialog.waitFor({ state: "detached" });
  assert.deepEqual(await updates(page), [
    [502, { iteration: "產品\\Sprint 49", rev: null }],
    [503, { iteration: "產品\\Sprint 49", rev: null }],
  ]);
  assert.deepEqual(errors, []);
  await context.close();
});

test("Sprint 進度：依人分組，沒有指派的放最後，可以全部指派給我；從指令面板打開", async () => {
  const { page, context, errors, view } = await openReview();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+Shift+P");
  await page.locator("dialog.palette[open] input").fill("Sprint 進度");
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => document.querySelectorAll(".sr-card").length > 0);
  await view.locator(".sr-head .sr-seg button", { hasText: "依人" }).click();
  const people = await view.locator(".sr-person").allTextContents();
  assert.deepEqual(people, ["王小明", "李大同", "陳美玲", "沒有指派"]);
  await view.locator(".sr-take").click();
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "ado_work_item_update"));
  assert.deepEqual(await updates(page), [[503, { assignToMe: true, rev: null }]]);
  assert.deepEqual(errors, []);
  await context.close();
});

test("Sprint 進度：選區域（含子區域）只看那些，下次打開還記得", async () => {
  const { page, context, errors, notice, view } = await openReview();
  await notice.locator(".notif-open").click();
  await page.waitForFunction(() => document.querySelectorAll(".sr-card").length > 0);
  const area = view.locator(".sr-area");
  assert.equal(await area.textContent(), "所有區域");
  await area.click();
  const pop = page.locator(".multi-select-pop:popover-open");
  // 區域路徑省略專案那一層。
  assert.deepEqual((await pop.locator(".multi-select-list .multi-select-item").allTextContents()).map((s) => s.replace("只選這個", "")), ["產品", "前端", "後端"]);
  // 沒選時全部勾著：用「只選這個」。
  const row = pop.locator(".multi-select-item", { hasText: "後端" });
  await row.hover();
  await row.locator(".multi-select-only").click();
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => document.querySelector(".sr-big b")?.textContent === "0");
  assert.equal(await view.locator(".sr-big span").textContent(), "／ 1 件完成（算件數，不看工時）");
  // 選了區域：向伺服器只查那些區域（大專案的 Sprint 才不會超過上限）。
  const sprintCalls = (await calls(page)).filter((c) => c.cmd === "ado_sprint_items");
  assert.deepEqual(sprintCalls.at(-1).args.areas, ["產品\\後端"]);
  assert.deepEqual(sprintCalls[0].args.areas, []);
  // 上層的子項目都在前端：不會出現；後端的 Bug 在「沒有上層的項目」。
  assert.deepEqual(await view.locator(".sr-row").evaluateAll((rows) => rows.map((r) => r.dataset.id)), ["520"]);
  // 再打開一次（重新讀取）：還是只看後端。
  await page.keyboard.press("Control+Shift+P");
  await page.locator("dialog.palette[open] input").fill("收尾");  // 舊名稱也找得到
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => document.querySelector(".sr-big b")?.textContent === "0");
  assert.equal(await page.locator(".sr-area").textContent(), "後端");
  assert.deepEqual(errors, []);
  await context.close();
});

test("Sprint 進度的入口：起始頁、今天總覽的 Sprint 卡片（進度）", async () => {
  const { page, context, errors, view } = await openReview({ ado_work_items_due: [[]], ado_work_items_mentioned: [[]], ado_wikis: [[]] });
  await page.keyboard.press("Escape");
  // 起始頁：「今天」的下一行。
  const start = page.locator(".start-work-sprint");
  await start.waitFor();
  assert.deepEqual(await page.locator(".start-work .start-action").evaluateAll((list) => list.slice(0, 2).map((b) => b.className.split(" ").pop())), ["start-work-today", "start-work-sprint"]);
  await start.click();
  await page.waitForFunction(() => document.querySelectorAll(".sr-card").length > 0);
  // 按鈕只留左側圖示列的：鈴鐺下面、工作項目面板上方都沒有。
  assert.equal(await page.locator("#workitems-sprint-review").count(), 0);
  await page.locator("#top-notifications").click();
  assert.deepEqual(await page.locator(".notif-foot > button").evaluateAll((list) => list.map((b) => b.id)), ["notif-today", "notif-settings"]);
  await page.locator("#notif-today").click();
  // 今天總覽：Sprint 卡片寫出還剩幾個工作天與完成幾件，點了打開 Sprint 進度。
  const card = page.locator(".today-sprint");
  await page.waitForFunction(() => document.querySelector(".today-sprint-name")?.textContent === "Sprint 48");
  assert.equal(await card.locator(".today-sprint-left").textContent(), "還剩 2 個工作天");
  assert.equal(await card.locator(".today-sprint-meta").textContent(), "完成 3／6（50%）・你還有 1 件沒完成・團隊共 3 件沒完成");
  await card.click();
  await view.waitFor();
  assert.equal(await view.locator("h1").textContent(), "Sprint 48 進度");
  assert.deepEqual(errors, []);
  await context.close();
});

test("Sprint 進度的入口：左側圖示列（面板圖示的最後），點了打開；開著時加小圓點；右鍵可以藏起來", async () => {
  const { page, context, errors, view } = await openReview();
  await page.keyboard.press("Escape");
  const tab = page.locator("#side-page-sprint");
  await tab.waitFor();
  assert.equal(await page.locator(".activity-tabs > :last-child").getAttribute("id"), "side-page-sprint");
  assert.equal(await tab.getAttribute("aria-current"), null);
  await tab.click();
  await view.waitFor();
  assert.equal(await tab.getAttribute("aria-current"), "page");
  await tab.click({ button: "right" });
  const item = page.getByRole("menuitemradio", { name: "Sprint 進度" });
  await item.click();
  await page.waitForFunction(() => document.querySelector("#side-page-sprint")?.getClientRects().length === 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test("Sprint 進度：往下捲時表頭固定在最上面（區域、分組、要注意的都點得到）；太多時說明可以選區域", async () => {
  const { page, context, errors, notice, view } = await openReview({ ado_sprint_items: [{ ...DATA, truncated: true }] });
  await page.setViewportSize({ width: 1100, height: 520 });
  await notice.locator(".notif-open").click();
  await page.waitForFunction(() => document.querySelectorAll(".sr-card").length > 0);
  assert.equal(await view.locator(".sr-note-line").first().textContent(), "這個 Sprint 超過 600 個工作項目，只算了前 600 個：選區域可以縮小範圍");
  const sticky = view.locator(".sr-sticky");
  assert.equal(await sticky.evaluate((b) => b.classList.contains("on")), false);
  assert.equal(await view.locator(".sr-head .sr-area").count(), 1);
  // 捲到底，等固定表頭出現。資料讀完重畫時捲動位置會回到最上面，所以每次檢查都再捲一次
  // （電腦忙的時候重畫可能發生在捲動之後）。
  await page.waitForFunction(() => {
    const scroller = document.querySelector(".issue-pane:not([hidden]) .issue-scroll");
    if (scroller) scroller.scrollTop = scroller.scrollHeight;
    return document.querySelector(".sr-sticky")?.classList.contains("on");
  });
  // 區域的按鈕移到固定表頭裡（同一個按鈕）。
  assert.equal(await view.locator(".sr-sticky .sr-area").count(), 1);
  assert.equal(await view.locator(".sr-head .sr-area").count(), 0);
  assert.match(await sticky.locator(".sr-sticky-done").textContent(), /^3／6完成・50%$/);
  // 上方的標頭和工作項目、Wiki 一樣，在「Azure DevOps」後面帶出大標題。
  await page.waitForFunction(() => document.querySelector(".issue-pane:not([hidden])")?.classList.contains("issue-title-away"));
  assert.equal(await page.locator(".issue-pane:not([hidden]) .issue-head .issue-title").textContent(), "Sprint 48 進度");
  assert.equal(await sticky.locator(".sr-sticky-title").count(), 0);
  // 點固定表頭裡的「還沒完成」：和上面的一樣，只看那些。
  await sticky.locator('.sr-chip[data-warning="open"]').click();
  await page.waitForFunction(() => document.querySelectorAll(".sr-page .sr-rows .sr-row").length === 3);
  assert.deepEqual(errors, []);
  await context.close();
});

test("Sprint 進度：系統換深淺色時畫面留著，不會變空白", async () => {
  const { page, context, errors, notice, view } = await openReview();
  await notice.locator(".notif-open").click();
  await page.waitForFunction(() => document.querySelectorAll(".sr-card").length > 0);
  await page.emulateMedia({ colorScheme: "dark" });
  await page.waitForTimeout(300);
  assert.equal(await view.locator("h1").textContent(), "Sprint 48 進度");
  assert.equal(await view.locator(":scope > .sr-card").count(), 3);
  assert.deepEqual(errors, []);
  await context.close();
});

test("Sprint 進度：‹ › 一個一個往前、往後看，看別的 Sprint 時可以一鍵回到目前的", async () => {
  const { page, context, errors, notice, view } = await openReview();
  await notice.locator(".notif-open").click();
  await page.waitForFunction(() => document.querySelectorAll(".sr-card").length > 0);
  assert.equal(await view.locator("#sr-to-current").count(), 0);
  assert.equal(await view.locator("#sr-prev").getAttribute("title"), "前一個 Sprint：Sprint 47");
  await view.locator("#sr-prev").click();
  await page.waitForFunction(() => document.querySelector(".sr-page h1")?.textContent === "Sprint 47 進度");
  const asked = (await calls(page)).filter((c) => c.cmd === "ado_sprint_items").map((c) => c.args.iteration);
  assert.equal(asked.at(-1), "產品\\Sprint 47");
  // 已經是最前面的：‹ 變灰；選單也跟著換。
  assert.equal(await view.locator("#sr-prev").isDisabled(), true);
  assert.equal(await view.locator("select.sr-sprint").inputValue(), "產品\\Sprint 47");
  assert.equal(await view.locator("#sr-to-current").textContent(), "回到目前（Sprint 48）");
  await view.locator("#sr-next").click();
  await page.waitForFunction(() => document.querySelector(".sr-page h1")?.textContent === "Sprint 48 進度");
  await view.locator("#sr-next").click();
  await page.waitForFunction(() => document.querySelector(".sr-page h1")?.textContent === "Sprint 49 進度");
  assert.equal(await view.locator("#sr-next").isDisabled(), true);
  await view.locator("#sr-to-current").click();
  await page.waitForFunction(() => document.querySelector(".sr-page h1")?.textContent === "Sprint 48 進度");
  assert.equal(await view.locator("#sr-to-current").count(), 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test("Sprint 進度：沒有說明的（上層、Feature、已經完成的也算）標出來，點了只看那些，「寫說明」直接打開編輯", async () => {
  const FEATURE = item(400, "結帳體驗", { kind: "Feature", assignedTo: "陳美玲" });
  const data = { ...DATA, links: [...DATA.links, [500, 400]], parents: [...DATA.parents, FEATURE], emptyDescription: [400, 500, 501, 503, 520] };
  const detail = { ...ITEMS[3], createdBy: "王小明", iteration: "產品\\Sprint 48", tags: [], description: "", details: null, rev: 2, relations: [], attachments: [], comments: [] };
  const { page, context, errors, notice, view } = await openReview({ ado_sprint_items: [data], ado_work_item: detail, ado_project_members: [[]] });
  await notice.locator(".notif-open").click();
  await page.waitForFunction(() => document.querySelectorAll(".sr-card").length > 0);
  assert.equal(await view.locator('.sr-summary .sr-chip[data-warning="nodesc"] b').textContent(), "5");
  // Story 的那張卡：它所屬的 Feature 是卡片上面的小標題（不在卡片裡）；Feature、Story、各列都標出「沒有說明」。
  const card = view.locator('.sr-card[data-id="500"]');
  assert.equal(await card.locator(".sr-grand").count(), 0, "Feature 不在卡片裡");
  const feature = view.locator('.sr-grand[data-id="400"]');
  assert.equal(await feature.textContent(), "Feature#400結帳體驗1 個 User Story沒有說明");
  assert.equal(await feature.evaluate((el) => el.nextElementSibling.dataset.id), "500", "小標題就在卡片上面");
  // 小標題從卡片的左邊開始，左邊不留空白。
  const lefts = await page.evaluate(() => ["400", "500"].map((id, i) => Math.round(document.querySelector(i ? `.sr-card[data-id="${id}"]` : `.sr-grand[data-id="${id}"] .sr-kind`).getBoundingClientRect().left)));
  assert.ok(lefts[0] - lefts[1] <= 12, `Feature 的標籤靠左：${lefts}`);
  assert.equal(await card.locator(".sr-card-head .sr-note.desc").count(), 1);
  assert.equal(await card.locator('.sr-row[data-id="501"] .sr-note.desc').count(), 1, "已經完成的也算");
  assert.equal(await card.locator('.sr-row[data-id="502"] .sr-note.desc').count(), 0);
  // 上層、Feature、各列的「沒有說明」在同一欄，上下對齊。
  const rights = await view.locator('.sr-grand[data-id="400"] .sr-slot.desc, .sr-card[data-id="500"] .sr-slot.desc').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().right)));
  assert.ok(rights.length >= 4);
  assert.equal(new Set(rights).size, 1, `沒有對齊：${rights}`);
  await view.locator('.sr-summary .sr-chip[data-warning="nodesc"]').click();
  await page.waitForFunction(() => document.querySelector(".sr-nodesc"));
  assert.deepEqual(await view.locator(".sr-kind-head").allTextContents(), ["Feature 1", "User Story 1", "Task 2", "Bug 1"]);
  assert.equal(await view.locator('.sr-row[data-id="520"] .sr-write').textContent(), "寫重現步驟");
  await view.locator('.sr-row[data-id="503"] .sr-write').click();
  await page.locator('.ado-sec[data-kind="desc"] .ado-edit').waitFor();
  assert.deepEqual(errors, []);
  await context.close();
});

test("Sprint 進度：照 Backlog 的順序排，完成的上層留在原位、預設收起來，重新整理後展開的還開著", async () => {
  const closed = { ...DONE_STORY, state: "Closed" };
  const data = { ...DATA, parents: [closed], ranks: [[510, 1], [500, 2], [503, 10], [501, 20], [502, 30]] };
  const { page, context, errors, notice, view } = await openReview({ ado_sprint_items: [data] });
  await notice.locator(".notif-open").click();
  await page.waitForFunction(() => document.querySelectorAll(".sr-card").length > 0);
  const cards = () => view.locator(":scope > .sr-card").evaluateAll((list) => list.map((c) => c.dataset.id ?? "-"));
  assert.deepEqual(await cards(), ["510", "500", "-"]);
  assert.deepEqual(await view.locator('.sr-card[data-id="500"] .sr-row').evaluateAll((l) => l.map((r) => r.dataset.id)), ["503", "501", "502"]);
  const done = view.locator('.sr-card[data-id="510"]');
  assert.equal(await done.locator(".sr-row").count(), 0);
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}.png`, fullPage: true });
  await done.locator(".sr-fold").click();
  await done.locator(".sr-row").first().waitFor();
  // 有人在網頁上調整了順序：重新整理就換過來，展開的不收回去。
  await page.evaluate((d) => window.__fake.respond("ado_sprint_items", d), { ...data, ranks: [[500, 1], [510, 2]] });
  await page.locator('.issue-pane [data-act="refresh"], .issue-pane button[title*="重新整理"]').first().click();
  await page.waitForFunction(() => document.querySelector(".sr-page > .sr-card")?.dataset.id === "500");
  assert.equal(await done.locator(".sr-row").first().isVisible(), true);
  assert.deepEqual(errors, []);
  await context.close();
});

test("收合：箭頭收起一張卡片並標出要注意的件數；全部收合、全部展開；重新打開後還記得；各列只往內縮一層、標題沒有提示", async () => {
  const { page, context, errors, notice, view } = await openReview({ ado_sprint_items: [RANKED] });
  await notice.locator(".notif-open").click();
  const card = view.locator('.sr-card[data-id="500"]');
  await card.locator(".sr-row").first().waitFor();
  const left = (sel) => view.locator(sel).first().evaluate((e) => Math.round(e.getBoundingClientRect().left));
  // 左邊不留大片空白：底下各列的編號從上層「順序」那一欄開始，比上層的標籤靠左；上層的把手離卡片邊緣 8px。
  assert.equal(await left('.sr-row[data-id="503"] .sr-id'), await left('.sr-card[data-id="500"] .sr-order'));
  assert.ok((await left('.sr-row[data-id="503"] .sr-id')) < (await left('.sr-card[data-id="500"] .sr-kind')));
  assert.equal((await left('.sr-card[data-id="500"] .sr-card-head > :first-child')) - (await left('.sr-card[data-id="500"]')), 9);
  // 標題點了就打開，不用再跳一個「在 oMarker 裡打開」的提示。
  assert.equal(await view.locator(".sr-open[title], .sr-open[aria-label]").count(), 0);
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-open.png` });
  assert.equal(await card.locator(".sr-card-head .sr-note").count(), 0);
  await card.locator(".sr-fold").focus();
  await page.keyboard.press("Enter");
  assert.equal(await card.locator(".sr-row").count(), 0);
  assert.deepEqual(await card.locator(".sr-card-head .sr-note").allTextContents(), ["沒有指派 1", "沒更新 1"]);
  // 重畫之後焦點還在箭頭上。
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("aria-expanded")), "false");
  const all = view.locator(".sr-toolbar .sr-fold-all");
  assert.equal(await all.textContent(), "全部收合");
  await all.click();
  assert.equal(await view.locator(".sr-row").count(), 0);
  assert.equal(await all.textContent(), "全部展開");
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-shut.png` });
  // 依人分組各自記得。
  await view.locator(".sr-toolbar .sr-seg button", { hasText: "依人" }).click();
  assert.ok((await view.locator(".sr-row").count()) > 0);
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-person.png` });
  await view.locator(".sr-fold").first().click();
  await view.locator(".sr-toolbar .sr-seg button", { hasText: "依上層" }).click();
  assert.equal(await view.locator(".sr-row").count(), 0);
  // 只看要注意的：平鋪的清單，沒有全部收合。
  await view.locator('.sr-summary .sr-chip[data-warning="open"]').click();
  assert.equal(await view.locator(".sr-fold-all").count(), 0);
  await view.locator('.sr-summary .sr-chip[data-warning="open"]').click();
  // 重新打開 oMarker。
  await page.reload();
  await page.locator("#side-page-sprint").click();
  await view.locator(".sr-card").first().waitFor();
  assert.equal(await view.locator(".sr-row").count(), 0);
  await view.locator(".sr-toolbar .sr-fold-all").click();
  assert.equal(await view.locator('.sr-card[data-id="500"] .sr-row').count(), 3);
  assert.deepEqual(errors, []);
  await context.close();
});

test("收合：件數各在固定的欄位，每張卡片上下對齊，也和展開的各列對齊（兩位數的件數也一樣）", async () => {
  const many = Array.from({ length: 11 }, (_, i) => item(700 + i, `整理報表 ${i + 1}`, { state: "New", assignedTo: null, changed: "2026-11-20T08:00:00Z" }));
  const data = {
    ...RANKED,
    items: [...RANKED.items, item(600, "報表中心", { kind: "User Story", assignedTo: "李大同" }), ...many],
    links: [...RANKED.links, ...many.map((w) => [w.id, 600])],
    ranks: [...RANKED.ranks, [600, 40]],
    emptyDescription: [500, 502, 531, ...many.map((w) => w.id)],
  };
  const { page, context, errors, notice, view } = await openReview({ ado_sprint_items: [data] });
  await notice.locator(".notif-open").click();
  await view.locator('.sr-card[data-id="600"] .sr-row').first().waitFor();
  for (const id of [500, 600]) await view.locator(`.sr-card[data-id="${id}"] .sr-fold`).click();
  const notes = (id) => view.locator(`.sr-card[data-id="${id}"] .sr-card-head .sr-slot`).evaluateAll((l) => l.map((s) => s.textContent));
  // 500 自己和底下的 502 沒有說明：同一欄只有一個標記，一起算（滑過去說明算了哪些）。
  assert.deepEqual(await notes(500), ["沒有指派 1", "沒更新 1", "沒有說明 2"]);
  assert.equal(await view.locator('.sr-card[data-id="500"] .sr-card-head .sr-slot.desc .sr-note').getAttribute("title"), "User Story 本身和底下 1 件沒有說明");
  assert.deepEqual(await notes(600), ["沒有指派 11", "沒更新 11", "沒有說明 11"]);
  assert.equal(await view.locator('.sr-card[data-id="600"] .sr-card-head .sr-slot.desc .sr-note').getAttribute("title"), "底下 11 件沒有說明");
  // 每一欄的左右邊界：收起來的兩張、展開的 530 底下那一列都一樣。
  const columns = (sel) => (typeof sel === "string" ? view.locator(sel) : sel).locator(".sr-slot").evaluateAll((l) => l.map((s) => [s.className.split(" ").pop(), Math.round(s.getBoundingClientRect().left), Math.round(s.getBoundingClientRect().right)]));
  const first = await columns('.sr-card[data-id="500"] .sr-card-head');
  assert.deepEqual(first.map((c) => c[0]), ["unassigned", "stale", "desc"]);
  assert.deepEqual(await columns('.sr-card[data-id="600"] .sr-card-head'), first);
  assert.deepEqual(await columns('.sr-row[data-id="531"]'), first);
  // 展開的上層那一行只有自己的「沒有說明」，位置也在同一欄。
  assert.deepEqual(await columns('.sr-card[data-id="530"] .sr-card-head'), [first[2]]);
  // 進度條一樣長：「完成 0／11」比「完成 0／1」寬，也不會把哪一條擠短。
  const bars = await view.locator(".sr-card-head .sr-progress > :first-child").evaluateAll((l) => l.map((b) => Math.round(b.getBoundingClientRect().width)));
  assert.equal(new Set(bars).size, 1, String(bars));
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-cols.png` });
  // 依人：收起來的人和別人底下的各列也對齊。
  await view.locator(".sr-toolbar .sr-seg button", { hasText: "依人" }).click();
  await view.locator(".sr-card .sr-fold").last().click();
  const folded = await columns(".sr-card:has(.sr-fold[aria-expanded=false]) .sr-card-head");
  assert.equal(folded.length, 3);
  assert.deepEqual(await columns(view.locator(".sr-row").first()), folded);
  assert.deepEqual(errors, []);
  await context.close();
});

/** 三個上層都有順序；500 底下的 502 還沒有順序。 */
const RANKED = {
  ...DATA,
  items: [...ITEMS, item(530, "搜尋結果可以依日期篩選", { kind: "User Story", assignedTo: "張志豪" }), item(531, "加上日期的選單", { assignedTo: "張志豪" })],
  links: [...DATA.links, [531, 530]],
  ranks: [[500, 10], [530, 20], [510, 30], [503, 1], [501, 2]],
};
const cardIds = (view) => view.locator(":scope > .sr-card").evaluateAll((list) => list.map((c) => c.dataset.id ?? "-"));
const reorders = async (page) => (await calls(page)).filter((c) => c.cmd.startsWith("ado_reorder")).map((c) => [c.cmd, c.args]);

/** 按住 `id` 的把手，拖到 `target` 的上緣或下緣附近（還沒放開）。 */
async function dragTo(page, view, id, target, edge) {
  const grip = view.locator(`.sr-grip[data-grip="${id}"]`);
  await grip.scrollIntoViewIfNeeded();
  const a = await grip.boundingBox();
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  const b = await view.locator(target).boundingBox();
  await page.mouse.move(a.x + 20, edge === "top" ? b.y + 4 : b.y + b.height - 4, { steps: 6 });
}

test("調整順序：拖曳上層，先照新的先後顯示、存回伺服器，可以復原", async () => {
  const change = [{ id: 530, before: 20, after: 9 }];
  const { page, context, errors, notice, view } = await openReview({ ado_sprint_items: [RANKED], ado_reorder: [change], ado_reorder_undo: [null] });
  await notice.locator(".notif-open").click();
  await view.locator(".sr-card").first().waitFor();
  assert.deepEqual(await cardIds(view), ["500", "530", "510", "-"]);
  assert.deepEqual(await view.locator(".sr-order").allTextContents(), ["1", "2", "3"]);
  await dragTo(page, view, 530, '.sr-card[data-id="500"]', "top");
  await view.locator(".sr-ghost").waitFor();
  // 拖曳中背景讀到新的資料：不要重畫，放下之後再換上。
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-drag.png` });
  await page.evaluate((d) => window.__fake.respond("ado_sprint_items", d), { ...RANKED, ranks: RANKED.ranks.map(([id, r]) => [id, id === 530 ? 9 : r]) });
  await page.mouse.up();
  await page.waitForFunction(() => document.querySelector(".sr-page > .sr-card")?.dataset.id === "530");
  assert.equal(await view.locator(".sr-ghost, .sr-drop").count(), 0);
  const toast = page.locator(".toast", { hasText: "已把 #530 移到第 1 個" });
  await toast.waitFor();
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-done.png` });
  assert.deepEqual(await reorders(page), [["ado_reorder", { order: [530, 500, 510], moved: 530 }]]);
  await page.evaluate((d) => window.__fake.respond("ado_sprint_items", d), RANKED);
  await toast.getByRole("button", { name: "復原" }).click();
  await page.waitForFunction(() => document.querySelector(".sr-page > .sr-card")?.dataset.id === "500");
  assert.deepEqual((await reorders(page))[1], ["ado_reorder_undo", { changes: change }]);
  assert.deepEqual(errors, []);
  await context.close();
});

test("調整順序：底下的項目拖到最後、按 ↑ 移一格焦點留在把手上；按 Esc 取消、沒存成放回原位、只看我時沒有把手", async () => {
  const { page, context, errors, notice, view } = await openReview({ ado_sprint_items: [RANKED], ado_reorder: { $error: "順序剛剛被別人改過了，沒有移動。請看過新的順序再試一次" } });
  await notice.locator(".notif-open").click();
  await view.locator(".sr-card").first().waitFor();
  const rows = () => view.locator('.sr-card[data-id="500"] .sr-row').evaluateAll((l) => l.map((r) => r.dataset.id));
  assert.deepEqual(await rows(), ["503", "501", "502"]);
  // Esc：不動，也不送出。
  await dragTo(page, view, 503, '.sr-row[data-id="502"]', "bottom");
  await view.locator(".sr-ghost").waitFor();
  await page.keyboard.press("Escape");
  await page.mouse.up();
  assert.equal(await view.locator(".sr-ghost, .sr-drop, .sr-dragging").count(), 0);
  assert.deepEqual(await reorders(page), []);
  // 沒存成：說原因，放回原位。
  await dragTo(page, view, 503, '.sr-row[data-id="502"]', "bottom");
  await page.mouse.up();
  await page.locator(".toast", { hasText: "順序剛剛被別人改過了" }).waitFor();
  assert.deepEqual(await rows(), ["503", "501", "502"]);
  assert.deepEqual(await reorders(page), [["ado_reorder", { order: [501, 502, 503], moved: 503 }]]);
  // 鍵盤：往上一格，焦點還在同一個把手上。
  await page.evaluate((d) => {
    window.__fake.respond("ado_reorder", [{ id: 501, before: 2, after: 0.5 }]);
    window.__fake.respond("ado_sprint_items", d);
  }, { ...RANKED, ranks: RANKED.ranks.map(([id, r]) => [id, id === 501 ? 0.5 : r]) });
  await view.locator('.sr-grip[data-grip="501"]').focus();
  await page.keyboard.press("ArrowUp");
  await page.locator(".toast", { hasText: "已把 #501 移到第 1 個" }).waitFor();
  assert.deepEqual(await rows(), ["501", "503", "502"]);
  assert.equal(await page.evaluate(() => document.activeElement?.dataset.grip), "501");
  // 沒有上層的那一組不能拖；只看我時看不到別人的項目，不能調整。
  assert.equal(await view.locator('.sr-grip[data-grip="520"]').count(), 0);
  await view.locator(".sr-toolbar select").last().selectOption("me");
  await page.waitForFunction(() => !document.querySelector(".sr-grip"));
  assert.deepEqual(errors, []);
  await context.close();
});

/** 530、540 是同一個 Feature 底下的兩個 Story，都沒有子項目在這個 Sprint；540 沒有指派、8 天沒更新、沒有說明，530 只有沒有說明。 */
const ALONE = {
  ...DATA,
  items: [
    ...ITEMS,
    item(530, "搜尋結果可以依日期篩選", { kind: "User Story", state: "New", assignedTo: "張志豪" }),
    item(540, "匯出報表改成背景執行", { kind: "User Story", assignedTo: null, changed: "2026-11-25T08:00:00Z" }),
  ],
  links: [...DATA.links, [530, 600], [540, 600], [500, 400]],
  parents: [DONE_STORY, item(600, "搜尋與報表", { kind: "Feature", assignedTo: "李大同" }), item(400, "結帳體驗", { kind: "Feature", assignedTo: "李大同" })],
  ranks: [[500, 10], [530, 20], [510, 30], [540, 40], [503, 1], [501, 2]],
  emptyDescription: [530, 540],
};

test("沒有子項目在這個 Sprint 的 Story 自己一張卡片：排在 Backlog 的位置，只有一行，右邊是它自己的狀態、指派與更新時間", async () => {
  const data = { ...ALONE, ranks: ALONE.ranks.map(([id, r]) => [id, id === 540 ? 25 : r]) };
  const { page, context, errors, notice, view } = await openReview({ ado_sprint_items: [ALONE], ado_reorder: [[{ id: 540, before: 40, after: 25 }]] });
  await notice.locator(".notif-open").click();
  await view.locator(".sr-card").first().waitFor();
  // 兩個 Story 不擠在 Feature 底下：各自一張，編號和 Backlog 一樣（510 排在它們中間）。
  assert.deepEqual(await cardIds(view), ["500", "530", "510", "540", "-"]);
  assert.deepEqual(await view.locator(".sr-order").allTextContents(), ["1", "2", "3", "4"]);
  const solo = (id) => view.locator(`.sr-card[data-id="${id}"]`);
  assert.deepEqual(await view.locator(".sr-solo").evaluateAll((l) => l.map((c) => c.dataset.id)), ["530", "540"]);
  for (const id of [530, 540]) {
    // 沒有東西可以展開：沒有箭頭、沒有進度、底下沒有列；它的 Feature 是卡片上面的小標題。
    assert.equal(await solo(id).locator(".sr-fold, .sr-progress, .sr-rows, .sr-close").count(), 0, String(id));
    assert.equal(await solo(id).evaluate((c) => c.previousElementSibling.textContent), "Feature#600搜尋與報表1 個 User Story");
    assert.equal(await solo(id).locator(".sr-note.quiet").textContent(), "這個 Sprint 沒有子項目");
    assert.equal(await solo(id).locator(".sr-note.quiet").getAttribute("title"), "這個 Sprint 裡沒有它的子項目，照 User Story 自己的狀態算一件");
  }
  // 件數照舊：每個還是照自己的狀態算一件（6 件變 8 件，完成 3 件）；自己一張的不算「可以關閉的上層」。
  assert.equal(await view.locator(".sr-big b").textContent(), "3");
  assert.match(await view.locator(".sr-big").textContent(), /8/);
  const chips = await view.locator(".sr-summary .sr-chip").evaluateAll((list) => list.map((b) => `${b.dataset.warning}=${b.querySelector("b").textContent}`));
  assert.deepEqual(chips, ["open=5", "unassigned=2", "nodesc=2", "closable=1", "stale=2"]);
  // 標記、狀態、指派、更新時間和各列在同樣的欄位。
  const edges = (box, sel) => box.locator(sel).evaluateAll((l) => l.map((s) => [Math.round(s.getBoundingClientRect().left), Math.round(s.getBoundingClientRect().right)]));
  const row = view.locator('.sr-row[data-id="503"]');
  const cells = ".sr-slot, .sr-state, .sr-who, .sr-when";
  assert.deepEqual(await solo(540).locator(".sr-card-head .sr-slot").allTextContents(), ["沒有指派", "8 天沒更新", "沒有說明"]);
  assert.equal((await edges(row, cells)).length, 6);
  assert.deepEqual(await edges(solo(540).locator(".sr-card-head"), cells), await edges(row, cells));
  // 530 只有「沒有說明」：前面空著的兩欄不留，說明的標籤緊接在它前面；留下的欄位位置不變。
  assert.deepEqual(await solo(530).locator(".sr-card-head .sr-slot").allTextContents(), ["沒有說明"]);
  assert.deepEqual(await edges(solo(530).locator(".sr-card-head"), cells), (await edges(row, cells)).slice(2));
  const gap = (id, next) => solo(id).evaluate((c, next) => Math.round(c.querySelector(next).getBoundingClientRect().left - c.querySelector(".sr-note.quiet").getBoundingClientRect().right), next);
  assert.equal(await gap(530, ".sr-slot"), 8);
  // 標題和其他卡片的標題對齊（留著箭頭的位置）。
  const left = (sel) => view.locator(sel).evaluate((e) => Math.round(e.getBoundingClientRect().left));
  assert.equal(await left('.sr-card[data-id="530"] .sr-parent'), await left('.sr-card[data-id="500"] .sr-parent'));
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-solo.png` });
  // 「全部收合」只收有東西可以收的；自己一張的照樣看得到狀態。
  await view.locator(".sr-toolbar .sr-fold-all").click();
  assert.equal(await view.locator(".sr-rows").count(), 0);
  assert.equal(await solo(530).locator(".sr-state").textContent(), "New");
  await view.locator(".sr-toolbar .sr-fold-all").click();
  // 點狀態直接改，和各列一樣。
  await solo(530).locator(".sr-state").click();
  await page.getByRole("menuitemradio", { name: "Active" }).or(page.getByRole("menuitem", { name: "Active" })).first().click();
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "ado_work_item_update"));
  assert.deepEqual(await updates(page), [[530, { state: "Active", rev: null }]]);
  // 可以拖：按 ↑ 往前一格，存回伺服器。
  assert.equal(await view.locator('.sr-grip[data-grip="530"], .sr-grip[data-grip="540"]').count(), 2);
  await page.evaluate((d) => window.__fake.respond("ado_sprint_items", d), data);
  await view.locator('.sr-grip[data-grip="540"]').focus();
  await page.keyboard.press("ArrowUp");
  await page.locator(".toast", { hasText: "已把 #540 移到第 3 個" }).waitFor();
  assert.deepEqual(await reorders(page), [["ado_reorder", { order: [500, 530, 540, 510], moved: 540 }]]);
  assert.deepEqual(await cardIds(view), ["500", "530", "540", "510", "-"]);
  // 依人：照舊是那個人底下的一列。
  await view.locator(".sr-toolbar .sr-seg button", { hasText: "依人" }).click();
  await view.locator('.sr-row[data-id="530"]').waitFor();
  assert.equal(await view.locator(".sr-solo").count(), 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test("自己一張卡片的 Story：完成的畫掉；沒有上層的 Story 也自己一張，沒有上層的 Bug 照舊放最後；讀不到順序時沒有把手", async () => {
  const data = {
    ...DATA,
    items: [...ITEMS, item(530, "搜尋結果可以依日期篩選", { kind: "User Story", state: "Closed", assignedTo: "張志豪" }), item(540, "匯出報表改成背景執行", { kind: "User Story" })],
    links: [...DATA.links, [530, 600]],
    parents: [DONE_STORY, item(600, "搜尋與報表", { kind: "Feature" })],
  };
  const { page, context, errors, notice, view } = await openReview({ ado_sprint_items: [data] });
  await notice.locator(".notif-open").click();
  await view.locator(".sr-card").first().waitFor();
  // 沒有順序：還沒完成的在前，完成的在後；沒有上層的 Bug（520）還是在最後那一組。
  assert.deepEqual(await cardIds(view), ["500", "540", "510", "530", "-"]);
  assert.deepEqual(await view.locator(".sr-solo").evaluateAll((l) => l.map((c) => [c.dataset.id, c.classList.contains("done"), c.querySelectorAll(".sr-grand").length])), [
    ["540", false, 0],
    ["530", true, 0],
  ]);
  assert.match(await view.locator('.sr-card[data-id="530"] .sr-parent .sr-title').evaluate((e) => getComputedStyle(e).textDecorationLine), /line-through/);
  assert.equal(await view.locator('.sr-card:not([data-id]) .sr-row[data-id="520"]').count(), 1);
  // 自己沒有要注意的：不留空的欄位，標籤緊接在狀態前面，狀態還是和各列對齊。
  const edge = (sel, side) => view.locator(sel).evaluate((e, side) => Math.round(e.getBoundingClientRect()[side]), side);
  assert.equal(await view.locator('.sr-card[data-id="540"] .sr-card-head .sr-slot').count(), 0);
  assert.equal((await edge('.sr-card[data-id="540"] .sr-state', "left")) - (await edge('.sr-card[data-id="540"] .sr-note.quiet', "right")), 8);
  assert.equal(await edge('.sr-card[data-id="540"] .sr-state', "left"), await edge('.sr-row[data-id="503"] .sr-state', "left"));
  assert.equal(await edge('.sr-card[data-id="540"] .sr-when', "right"), await edge('.sr-row[data-id="503"] .sr-when', "right"));
  assert.equal(await view.locator(".sr-grip").count(), 0);
  // 標題照樣和其他卡片對齊。
  const left = (sel) => view.locator(sel).evaluate((e) => Math.round(e.getBoundingClientRect().left));
  assert.equal(await left('.sr-card[data-id="540"] .sr-parent'), await left('.sr-card[data-id="500"] .sr-parent'));
  assert.deepEqual(errors, []);
  await context.close();
});

test("Sprint 進度：讀不到說明時不顯示「沒有說明」", async () => {
  const { page, context, errors, notice, view } = await openReview({ ado_sprint_items: [{ ...DATA, emptyDescription: null }] });
  await notice.locator(".notif-open").click();
  await page.waitForFunction(() => document.querySelectorAll(".sr-card").length > 0);
  assert.equal(await view.locator('.sr-chip[data-warning="nodesc"]').count(), 0);
  assert.equal(await view.locator(".sr-note.desc").count(), 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test("從 Sprint 進度打開的工作項目刪除後回到 Sprint 進度，那一列不見；「復原」換回工作項目，上一頁還是 Sprint 進度", async () => {
  const detail = { ...ITEMS[2], createdBy: "王小明", iteration: "產品\\Sprint 48", tags: [], description: "<p>串接說明</p>", details: null, rev: 3, relations: [], attachments: [], comments: [] };
  const { page, context, errors, notice, view } = await openReview({ ado_work_item: detail, ado_work_item_delete: null, ado_work_item_restore: null });
  await notice.locator(".notif-open").click();
  await view.locator('.sr-row[data-id="502"] .sr-open').click();
  await page.locator(".issue-pane .issue-body", { hasText: "串接說明" }).waitFor();
  const without = { ...DATA, items: ITEMS.filter((w) => w.id !== 502), links: DATA.links.filter(([c]) => c !== 502) };
  await page.evaluate((d) => window.__fake.respond("ado_sprint_items", d), without);
  await page.keyboard.press("Control+Shift+P");
  await page.locator("dialog[open] input").first().fill("刪除目前的工作項目");
  await page.locator("dialog[open] [role=option]", { hasText: "工作項目：刪除目前的工作項目…" }).first().click();
  await page.locator("dialog[open]", { hasText: "刪除 Task 502「串接付款服務」？" }).getByRole("button", { name: "刪除" }).click();
  const toast = page.locator(".toast", { hasText: "已刪除 Task 502「串接付款服務」" });
  await toast.waitFor();
  // 同一個分頁回到 Sprint 進度，重新讀取後那一列不見了。
  await page.waitForFunction(() => document.querySelector(".sr-row") && !document.querySelector('.sr-row[data-id="502"]'));
  assert.equal(await page.locator("#tab-bar .tab", { hasText: "Sprint 進度" }).count(), 1);
  await page.evaluate((d) => window.__fake.respond("ado_sprint_items", d), DATA);
  await toast.getByRole("button", { name: "復原" }).click();
  await page.locator(".issue-pane .issue-body", { hasText: "串接說明" }).waitFor();
  const restores = (await calls(page)).filter((c) => c.cmd === "ado_work_item_restore").map((c) => c.args);
  assert.deepEqual(restores, [{ project: "產品", id: 502 }]);
  await page.locator('.issue-pane button[title^="返回上一頁：Sprint 進度"]').click();
  await page.locator('.sr-row[data-id="502"]').waitFor();
  assert.deepEqual(errors, []);
  await context.close();
});

test("暫存：關掉再打開 Sprint 進度先顯示上次讀到的（伺服器還沒回應），讀到再換上，標題下面寫更新時間", async () => {
  const { page, context, errors, notice, view } = await openReview();
  await notice.locator(".notif-open").click();
  await view.locator('.sr-row[data-id="502"]').waitFor();
  await page.locator("#tab-bar .tab", { hasText: "Sprint 進度" }).locator(".tab-close").click();
  await view.waitFor({ state: "detached" });
  // 伺服器很慢：502 改成 Closed，3 秒後才回應。
  const later = { ...DATA, items: ITEMS.map((w) => (w.id === 502 ? { ...w, state: "Closed" } : w)) };
  await page.evaluate((d) => window.__fake.respond("ado_sprint_items", { $delay: 3000, value: d }), later);
  await page.locator("#top-notifications").click();
  await notice.locator(".notif-open").click();
  // 不用等：馬上看到上次的內容，標題下面是「更新中…」。
  await view.locator('.sr-row[data-id="502"]').waitFor({ timeout: 1500 });
  assert.doesNotMatch(await view.locator('.sr-row[data-id="502"]').textContent(), /Closed/);
  assert.equal(await view.locator(".sr-sync").textContent(), "更新中…");
  await page.waitForFunction(() => /Closed/.test(document.querySelector('.sr-row[data-id="502"]')?.textContent ?? ""));
  assert.match(await view.locator(".sr-sync").textContent(), /^更新於 /);
  assert.deepEqual(errors, []);
  await context.close();
});

test("從工作項目回到 Sprint 進度：留著的畫面先顯示，背景重新讀取，狀態改了就換上", async () => {
  const detail = { ...ITEMS[2], createdBy: "王小明", iteration: "產品\\Sprint 48", tags: [], description: "<p>串接說明</p>", details: null, rev: 3, relations: [], attachments: [], comments: [] };
  const { page, context, errors, notice, view } = await openReview({ ado_work_item: detail });
  await notice.locator(".notif-open").click();
  await view.locator('.sr-row[data-id="502"] .sr-open').click();
  await page.locator(".issue-pane .issue-body", { hasText: "串接說明" }).waitFor();
  const before = (await calls(page)).filter((c) => c.cmd === "ado_sprint_items").length;
  const later = { ...DATA, items: ITEMS.map((w) => (w.id === 502 ? { ...w, state: "Closed" } : w)) };
  await page.evaluate((d) => window.__fake.respond("ado_sprint_items", d), later);
  await page.locator('.issue-pane button[title^="返回上一頁：Sprint 進度"]').click();
  await page.waitForFunction(() => /Closed/.test(document.querySelector('.sr-row[data-id="502"]')?.textContent ?? ""));
  assert.equal((await calls(page)).filter((c) => c.cmd === "ado_sprint_items").length, before + 1);
  assert.deepEqual(errors, []);
  await context.close();
});

test("暫存時更新失敗：留著上次的內容，標題下面說更新失敗", async () => {
  const { page, context, errors, notice, view } = await openReview();
  await notice.locator(".notif-open").click();
  await view.locator('.sr-row[data-id="502"]').waitFor();
  await page.locator("#tab-bar .tab", { hasText: "Sprint 進度" }).locator(".tab-close").click();
  await page.evaluate(() => window.__fake.respond("ado_sprint_items", { $error: "連不上伺服器" }));
  await page.locator("#top-notifications").click();
  await notice.locator(".notif-open").click();
  await page.waitForFunction(() => document.querySelector(".sr-sync.error"));
  assert.match(await view.locator(".sr-sync").textContent(), /^更新失敗，顯示的是 .+ 的資料：連不上伺服器$/);
  assert.equal(await view.locator('.sr-row[data-id="502"]').count(), 1);
  assert.deepEqual(errors, []);
  await context.close();
});

test("標題區：不寫團隊名稱，更新時間在標題旁邊、還剩幾天接在時間條最後；快結束時「把沒完成的移到…」才是綠色", async () => {
  const { page, context, errors, notice, view } = await openReview();
  await notice.locator(".notif-open").click();
  await view.locator('.sr-row[data-id="502"]').waitFor();
  await page.waitForFunction(() => /更新於/.test(document.querySelector(".sr-title-line .sr-sync")?.textContent ?? ""));
  assert.doesNotMatch(await view.locator(".sr-head").textContent(), /產品團隊/);
  assert.equal(await view.locator(".sr-head .sr-sub").count(), 0);
  assert.equal(await view.locator(".sr-time .sr-left").textContent(), "還剩 2 個工作天");
  const move = view.locator(".sr-head .sr-move");
  assert.equal(await move.textContent(), "把沒完成的移到 Sprint 49…");
  assert.equal(await move.evaluate((b) => b.classList.contains("btn-primary")), true);
  await context.close();
  assert.deepEqual(errors, []);

  // Sprint 剛開始（還剩 9 個工作天）：一般的按鈕。
  const early = await open({ desktop: desktop(), timezoneId: TZ, now: new Date("2026-11-24T09:30:00+08:00") });
  await early.page.locator("#top-notifications").click();
  await early.page.keyboard.press("Escape");
  await early.page.keyboard.press("Control+Shift+P");
  await early.page.locator("dialog[open] input").first().fill("Sprint 進度");
  await early.page.locator("dialog[open] [role=option]", { hasText: "Sprint 進度" }).first().click();
  const view2 = early.page.locator(".sr-page");
  await view2.locator(".sr-head .sr-move").waitFor();
  assert.match(await view2.locator(".sr-time .sr-left").textContent(), /^還剩 \d+ 個工作天$/);
  assert.equal(await view2.locator(".sr-head .sr-move").evaluate((b) => b.classList.contains("btn-primary")), false);
  assert.deepEqual(early.errors, []);
  await early.context.close();
});

test("把沒完成的移到下一個 Sprint：上層另外一組，寫出類型和負責人；只差關閉的上層不列；「只看我」時別人的上層先不勾", async () => {
  // 510 也在這個 Sprint，底下都做完了（只差關閉）；500 底下還有沒完成的。
  const data = { ...DATA, items: [...ITEMS, DONE_STORY], parents: [] };
  const { page, context, errors, notice, view } = await openReview({ ado_sprint_items: [data] });
  await notice.locator(".notif-open").click();
  await page.waitForFunction(() => document.querySelectorAll(".sr-card").length > 0);
  const dialog = page.locator("dialog.sr-move-dialog[open]");
  const rows = () =>
    dialog.locator(".sr-move-list > *").evaluateAll((els) =>
      els.map((e) => (e.matches(".sr-move-head") ? e.textContent : [...e.querySelectorAll("span")].map((s) => s.textContent).join("｜") + (e.querySelector("input").checked ? "" : "（沒勾）"))),
    );

  await view.locator(".sr-head .sr-move").click();
  await dialog.waitFor();
  assert.deepEqual(await rows(), [
    "還沒完成的 3 件",
    "Task｜#502｜串接付款服務｜屬於 結帳流程改版｜王小明｜Active",
    "Task｜#503｜補結帳流程的測試｜屬於 結帳流程改版｜沒有指派｜New",
    "Bug｜#520｜登入頁在窄螢幕跑版｜李大同｜Active",
    "它們的上層 1 件：自己也還沒完成",
    "User Story｜#500｜結帳流程改版｜李大同｜Active",
  ]);
  assert.equal(await dialog.locator("button[type=submit]").textContent(), "移過去（4 件）");
  await dialog.locator("button", { hasText: "取消" }).click();

  // 只看我：只有我的那一件；它的上層是別人負責的，列出來但先不勾。
  await view.locator(".sr-head .sr-who-pick").selectOption("me");
  await view.locator(".sr-head .sr-move").click();
  await dialog.waitFor();
  assert.deepEqual(await rows(), [
    "還沒完成的 1 件",
    "Task｜#502｜串接付款服務｜屬於 結帳流程改版｜王小明｜Active",
    "它們的上層 1 件：自己也還沒完成（別人負責的先不勾）",
    "User Story｜#500｜結帳流程改版｜李大同｜Active（沒勾）",
  ]);
  assert.equal(await dialog.locator("button[type=submit]").textContent(), "移過去（1 件）");
  await dialog.locator("button[type=submit]").click();
  await dialog.waitFor({ state: "detached" });
  assert.deepEqual(await updates(page), [[502, { iteration: "產品\\Sprint 49", rev: null }]]);
  assert.deepEqual(errors, []);
  await context.close();
});

/** 從指令面板打開（沒有進行中的 Sprint 時鈴鐺沒有提醒）。 */
async function openByPalette(more, options = {}) {
  const opened = await open({ desktop: desktop(more), timezoneId: TZ, now: NOW, ...options });
  const { page } = opened;
  await page.keyboard.press("Control+Shift+P");
  await page.locator("dialog.palette[open] input").fill("Sprint 進度");
  await page.keyboard.press("Enter");
  const view = page.locator(".sr-page");
  await view.waitFor();
  return { ...opened, view };
}
const keep = (page) => page.evaluate(() => document.activeElement?.dataset.keep ?? null);

test("依人、篩選的清單寫出上層；「全部指派給我」可以復原", async () => {
  const { page, context, errors, view } = await openByPalette();
  await page.waitForFunction(() => document.querySelectorAll(".sr-card").length > 0);
  await view.locator(".sr-head .sr-seg button", { hasText: "依人" }).click();
  assert.equal(await view.locator('.sr-row[data-id="502"] .sr-of').textContent(), "屬於 結帳流程改版");
  assert.equal(await view.locator('.sr-row[data-id="520"] .sr-of').count(), 0, "沒有上層的不寫");
  await view.locator(".sr-take").click();
  const note = page.locator(".toast", { hasText: "已把 1 件指派給我" });
  await note.waitFor();
  await note.getByRole("button", { name: "復原" }).click();
  await page.waitForFunction(() => window.__fake.calls.filter((c) => c.cmd === "ado_work_item_update").length === 2);
  assert.deepEqual(await updates(page), [
    [503, { assignToMe: true, rev: null }],
    [503, { assignedTo: "", rev: null }],
  ]);
  assert.deepEqual(errors, []);
  await context.close();
});

test("篩選要注意的：分組的按鈕都不亮、有「顯示全部」；重畫之後焦點留在剛才按的地方", async () => {
  const { page, context, errors, view } = await openByPalette();
  await page.waitForFunction(() => document.querySelectorAll(".sr-card").length > 0);
  const seg = () => view.locator(".sr-head .sr-seg button").evaluateAll((els) => els.map((b) => b.getAttribute("aria-checked")));
  assert.deepEqual(await seg(), ["true", "false"]);
  await view.locator('.sr-summary .sr-chip[data-warning="open"]').click();
  await view.locator(".sr-bulk").waitFor();
  assert.deepEqual(await seg(), ["false", "false"], "平鋪的清單：兩個都不亮");
  assert.equal(await keep(page), "chip:open", "焦點還在剛才按的那一個");
  assert.equal(await view.locator('.sr-row[data-id="503"] .sr-of').textContent(), "屬於 結帳流程改版");
  // 勾選一件：焦點留在那個勾選框上，可以接著用鍵盤往下勾。
  await view.locator('.sr-row[data-id="502"] .sr-check').click();
  await view.locator(".sr-bulk-count", { hasText: "已選 1 件" }).waitFor();
  assert.equal(await keep(page), "check:502");
  await view.locator(".sr-summary .sr-chip-clear", { hasText: "顯示全部" }).click();
  await page.waitForFunction(() => document.querySelectorAll(".sr-card.sr-tree").length > 0);
  assert.deepEqual(await seg(), ["true", "false"]);
  assert.equal(await view.locator(".sr-chip-clear").count(), 0);
  // 用 ‹ 換 Sprint（整頁重讀）：焦點還在 ‹ 上，可以一直按。
  await view.locator("#sr-next").click();
  await view.locator("h1", { hasText: "Sprint 49 進度" }).waitFor();
  await view.locator("#sr-prev").click();
  await view.locator("h1", { hasText: "Sprint 48 進度" }).waitFor();
  await page.waitForFunction(() => document.activeElement?.id === "sr-prev");
  assert.deepEqual(errors, []);
  await context.close();
});

test("還沒開始的 Sprint：寫「還沒開始」和總共幾個工作天，不寫「時間過了 0%」", async () => {
  const { page, context, errors, view } = await openByPalette();
  await page.waitForFunction(() => document.querySelectorAll(".sr-card").length > 0);
  assert.match(await view.locator(".sr-head .sr-time").textContent(), /時間過了 \d+%/);
  await view.locator("#sr-next").click();
  await view.locator("h1", { hasText: "Sprint 49 進度" }).waitFor();
  await page.waitForFunction(() => document.querySelectorAll(".sr-card").length > 0);
  assert.equal(await view.locator(".sr-head .sr-left").textContent(), "還沒開始・共 10 個工作天");
  assert.doesNotMatch(await view.locator(".sr-head .sr-time").textContent(), /時間過了|完成 \d+%/);
  assert.deepEqual(errors, []);
  await context.close();
});

test("沒有進行中的 Sprint：選單停在「選一個 Sprint…」，選了就讀；團隊沒有 Sprint 時說明要先設定", async () => {
  const past = [sprint(46, "2026-10-26T00:00:00Z", "2026-11-06T00:00:00Z"), sprint(47, "2026-11-09T00:00:00Z", "2026-11-20T00:00:00Z")];
  const { page, context, errors, view } = await openByPalette({ ado_team_iterations: [past] });
  await view.locator(".sr-note-line", { hasText: "現在沒有進行中的 Sprint：在上面選一個" }).waitFor();
  const pick = view.locator("select.sr-sprint");
  assert.equal(await pick.evaluate((s) => s.selectedOptions[0].textContent), "選一個 Sprint…");
  await pick.selectOption({ label: "Sprint 46" });
  await view.locator("h1", { hasText: "Sprint 46 進度" }).waitFor();
  await page.waitForFunction(() => document.querySelectorAll(".sr-card").length > 0);
  assert.deepEqual(errors, []);
  await context.close();

  const none = await openByPalette({ ado_team_iterations: [[]] });
  await none.view.locator(".sr-note-line", { hasText: "「產品團隊」還沒有 Sprint：先在 Azure DevOps 幫這個團隊設定 Sprint" }).waitFor();
  assert.equal(await none.view.locator("select.sr-sprint").count(), 0);
  await none.context.close();
});

test("Sprint 進度的「更多」沒有按了沒反應的「複製成 Markdown 文件」；大綱列出每一張卡片", async () => {
  const { page, context, errors } = await openByPalette();
  await page.waitForFunction(() => document.querySelectorAll(".sr-card").length > 0);
  assert.deepEqual(
    await page.locator("#outline-list a").evaluateAll((els) => els.map((a) => a.textContent.trim())),
    ["結帳流程改版", "會員中心的大頭貼", "沒有上層的項目"],
  );
  const more = page.locator("button#issue-more");
  if (await more.isVisible()) {
    await more.click();
    const menu = page.locator("#issue-more-popover:popover-open");
    await menu.waitFor({ timeout: 5000 });
    assert.equal(await menu.getByText("複製成 Markdown 文件").count(), 0);
  }
  assert.deepEqual(errors, []);
  await context.close();
});

test("窄的時候卡片的第一行不折成兩行（可以關閉的上層、收合的卡片）", async () => {
  for (const width of [860, 700]) {
    const { page, context, view } = await openByPalette({}, { viewport: { width, height: 700 } });
    await page.waitForFunction(() => document.querySelectorAll(".sr-card").length > 0);
    // 都收合：每張卡片只剩第一行，上面有「沒有指派 1」「沒更新 1」這些標記。
    const fold = view.locator(".sr-head .sr-fold-all");
    if (await fold.count()) await fold.click();
    const heads = await view.locator(".sr-card-head").evaluateAll((els) =>
      els.map((h) => {
        const tops = [...h.children].filter((c) => c.getClientRects().length).map((c) => Math.round(c.getBoundingClientRect().top + c.getBoundingClientRect().height / 2));
        const title = h.querySelector(".sr-title");
        return { spread: Math.max(...tops) - Math.min(...tops), cut: title ? title.scrollWidth - title.clientWidth : 0 };
      }),
    );
    for (const h of heads) {
      assert.ok(h.spread <= 6, `${width}px：第一行的東西都在同一行（差 ${h.spread}px）`);
      assert.ok(h.cut <= 1, `${width}px：這麼短的標題不會被截掉（少了 ${h.cut}px）`);
    }
    await context.close();
  }
});

test("Sprint 進度：看過的 Sprint 換回去馬上有內容（不等伺服器），讀到再換上新的", async () => {
  const data47 = { ...DATA, items: [item(601, "上一個 Sprint 的工作")], links: [], parents: [] };
  const by = (now48, now47) => ({ $by: "iteration", values: { "產品\\Sprint 48": now48, "產品\\Sprint 47": now47 } });
  const { page, context, errors, notice, view } = await openReview({ ado_sprint_items: by(DATA, data47) });
  await notice.locator(".notif-open").click();
  await view.getByText("串接付款服務").waitFor();
  await view.locator("#sr-prev").click();
  await view.getByText("上一個 Sprint 的工作").waitFor();
  // 之後伺服器變慢，Sprint 48 也多了一項。
  const slow = (value) => ({ $delay: 2500, value });
  await page.evaluate((d) => window.__fake.respond("ado_sprint_items", d), by(slow({ ...DATA, items: [...ITEMS, item(530, "剛加進來的工作")] }), slow(data47)));
  // 換回 Sprint 48：伺服器要 2.5 秒才回，但上次看到的已經在畫面上，標「更新中…」。
  await view.locator("#sr-next").click();
  await view.getByText("串接付款服務").waitFor({ timeout: 1000 });
  assert.equal(await view.getByText("讀取中…").count(), 0);
  assert.match(await view.locator(".sr-sync").textContent(), /更新中/);
  // 讀到了：換上新的。
  await view.getByText("剛加進來的工作").waitFor();
  assert.match(await view.locator(".sr-sync").textContent(), /更新於/);
  // 再換到 Sprint 47：一樣馬上有。
  await view.locator("#sr-prev").click();
  await view.getByText("上一個 Sprint 的工作").waitFor({ timeout: 1000 });
  assert.deepEqual(errors, []);
  await context.close();
});

test("Sprint 進度：存下來的暫存壞了（不是 JSON、缺欄位、格式不對）也照常打開，照伺服器的顯示", async () => {
  const { page, context, errors, notice, view } = await openReview();
  await notice.locator(".notif-open").click();
  await view.getByText("串接付款服務").waitFor();
  const good = await page.evaluate(() => localStorage.getItem("md-editor:sprint-review-cache"));
  assert.ok(good, "有記下來");
  const damage = [
    () => "{不是 JSON",
    () => JSON.stringify("字串"),
    (c) => JSON.stringify([{ ...c, loaded: { ...c.loaded, data: {} } }]),
    (c) => JSON.stringify([{ ...c, loaded: { ...c.loaded, data: { ...c.loaded.data, items: [null, 5, {}] } } }]),
    (c) => JSON.stringify([{ ...c, loaded: { ...c.loaded, data: { ...c.loaded.data, items: "x", links: 3 } } }]),
    (c) => JSON.stringify([{ ...c, loaded: { ...c.loaded, sprints: undefined } }]),
    (c) => JSON.stringify([{ ...c, loaded: { ...c.loaded, sprint: null } }]),
    (c) => JSON.stringify([{ ...c, loaded: { ...c.loaded, sprints: [null], areas: "x" } }]),
    (c) => JSON.stringify([null, 3, { sig: c.sig, areas: [], loaded: { data: 1 } }]),
  ];
  for (const make of damage) {
    const value = make(JSON.parse(good)[0]);
    await page.evaluate((value) => localStorage.setItem("md-editor:sprint-review-cache", value), value);
    await page.reload();
    await page.waitForSelector(".cm-editor .cm-content");
    await page.locator("#top-notifications").click();
    await notice.waitFor();
    await notice.locator(".notif-open").click();
    await view.getByText("串接付款服務").waitFor({ timeout: 8000 }).catch(() => assert.fail(`打不開：${value.slice(0, 300)}`));
    await page.waitForFunction(() => /更新於/.test(document.querySelector(".sr-sync")?.textContent ?? ""), null, { timeout: 8000 }).catch(() => assert.fail(`沒有換上伺服器的：${value.slice(0, 300)}`));
    assert.deepEqual(errors, [], value.slice(0, 300));
  }
  await context.close();
});
