/**
 * 「今天」總覽（app/today.ts）：一個分頁列出到期的、新指派或有更新的、提到我的、我進行中的工作項目，以及 Wiki 最近的修改；
 * 從通知鈴鐺下面、起始頁、指令面板打開，點一列就在 oMarker 裡打開那一張。
 * 用假的原生端（見 helpers.mjs），時間固定在台灣時間 2026-12-03（週四）。先執行 `npm run build`，再 `npm run test:e2e`。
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
  webUrl: `https://ado.test/c/產品/_workitems/edit/${id}`,
  ...more,
});
const detail = (w) => ({ ...w, createdBy: "李大同", area: "產品", iteration: "產品", tags: [], description: "<p>說明</p>", details: null, rev: 3, relations: [], attachments: [], comments: [] });

const OVERDUE = item(103, "補測試報告", { targetDate: "2026-11-30T16:00:00Z" });
const TODAY = item(101, "更新憑證", { targetDate: "2026-12-02T16:00:00Z" });
const SOON = item(104, "寫發行說明", { targetDate: "2026-12-03T16:00:00Z" });
const LATER = item(105, "下個月才到期", { targetDate: "2027-01-08T16:00:00Z" });
const MENTION = item(201, "登入頁的錯誤訊息要改", { kind: "Bug", assignedTo: "李大同" });
const MINE = [item(301, "整理安裝說明"), item(302, "修正匯出 PDF 的頁首", { state: "New" })];
const WIKI = { id: "w1", name: "Contoso.wiki", project: "Contoso", projectId: "p1", code: false, repositoryId: "r1", mappedPath: "/", version: "wikiMaster", webUrl: "https://ado.test/c/Contoso/_wiki/wikis/Contoso.wiki" };
const RECENT = [
  { path: "/產品/安裝說明", change: "edit", author: "李大同", date: "2026-12-02T03:00:00Z", comment: "", commitId: "a1" },
  { path: "/產品/安裝說明", change: "edit", author: "王小明", date: "2026-12-01T03:00:00Z", comment: "", commitId: "a0" },
  { path: "/舊的頁面", change: "edit", author: "李大同", date: "2026-11-01T03:00:00Z", comment: "", commitId: "a2" },
];

const desktop = (more = {}) => ({
  ado_account: { url: "https://ado.test/c", name: "王小明" },
  ado_work_items: [MINE],
  ado_work_items_due: [[OVERDUE, TODAY, SOON, LATER]],
  ado_work_items_mentioned: [[MENTION]],
  ado_wikis: [[WIKI]],
  ado_wiki_recent: [RECENT],
  ado_work_item: { $by: "id", values: Object.fromEntries([OVERDUE, TODAY, SOON, MENTION, ...MINE].map((w) => [w.id, detail(w)])) },
  ...more,
});

/** 打開時已經在 Wiki 面板看過 Contoso.wiki（沒有設定常用的 Wiki 時看這一個）。 */
async function openToday(more) {
  const opened = await open({ desktop: desktop(more), timezoneId: TZ, now: NOW });
  await opened.page.evaluate(() => localStorage.setItem("md-editor:ado-wiki", "w1"));
  await opened.page.locator("#top-notifications").click();
  await opened.page.locator("#notif-today").click();
  const view = opened.page.locator(".today-page");
  await view.waitFor();
  return { ...opened, view };
}
const titles = (view, id) => view.locator(`[data-section="${id}"] .today-title`).allTextContents();
const notes = (view, id) => view.locator(`[data-section="${id}"] .today-note`).allTextContents();

test("今天總覽：從鈴鐺打開；到期、提到我、進行中、Wiki 最近的修改各一區，點一列在 oMarker 裡打開", async () => {
  const { page, context, errors, view } = await openToday();
  // 到期：今天到期的在前，已過期、接下來 3 個工作天到期的接著；下個月的不列。
  await page.waitForFunction(() => document.querySelectorAll('[data-section="due"] .today-row').length === 3);
  assert.deepEqual(await titles(view, "due"), ["更新憑證", "補測試報告", "寫發行說明"]);
  assert.match(await view.locator('[data-section="due"] .today-row').first().locator(".today-meta").textContent(), /Task 101/);
  await page.waitForFunction(() => document.querySelectorAll('[data-section="mentioned"] .today-row').length === 1);
  assert.deepEqual(await titles(view, "mentioned"), ["登入頁的錯誤訊息要改"]);
  await page.waitForFunction(() => document.querySelectorAll('[data-section="mine"] .today-row').length === 2);
  assert.deepEqual(await titles(view, "mine"), ["整理安裝說明", "修正匯出 PDF 的頁首"]);
  // Wiki：最近 7 天，同一頁只列最新的一次。
  await page.waitForFunction(() => document.querySelectorAll('[data-section="wiki"] .today-row').length === 1);
  assert.deepEqual(await titles(view, "wiki"), ["安裝說明"]);
  assert.match(await view.locator('[data-section="wiki"] .today-meta').textContent(), /李大同/);
  // 上面一排是各區的數量（日期照介面的語言寫）；沒有內容的區塊縮成一行，說明寫在標題旁邊，排到最後面。
  assert.match(await view.locator(".today-date").textContent(), /^2026年12月\d+日 ?星期/);
  const chips = await view.locator(".today-chip").evaluateAll((list) => list.map((b) => `${b.dataset.section}=${b.querySelector(".today-chip-count").textContent}`));
  assert.deepEqual(chips, ["due=3", "notices=0", "mentioned=1", "mine=2", "wiki=1"]);
  const empty = view.locator('.today-section[data-section="notices"]');
  assert.equal(await empty.getAttribute("class"), "today-section is-empty");
  assert.equal(await empty.locator(".today-empty-note").textContent(), "最近沒有新指派或有更新的工作項目");
  const tops = await view.locator(".today-section").evaluateAll((list) => list.map((b) => [b.dataset.section, b.getBoundingClientRect().top]));
  assert.equal(tops.sort((a, b) => a[1] - b[1]).at(-1)[0], "notices");
  // 狀態列寫「今天總覽」，不標「唯讀」（沒有可以改的內容）。
  assert.equal((await page.locator("#status-view .status-view-label").textContent()).trim(), "今天總覽");
  // 各區一起讀（不是一個等一個）：四個查詢都送出了。
  const cmds = (await calls(page)).map((c) => c.cmd);
  for (const cmd of ["ado_work_items_due", "ado_work_items_mentioned", "ado_work_items", "ado_wiki_recent"]) assert.ok(cmds.includes(cmd), cmd);
  // 點一列：在 oMarker 裡打開那一張工作項目。
  await view.locator('[data-section="mentioned"] .today-row').click();
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "ado_work_item" && c.args?.id === 201));
  assert.deepEqual(errors, []);
  await context.close();
});

test("今天總覽：舊版伺服器不支援「提到我」時寫出原因；其他區照常", async () => {
  const { page, context, errors, view } = await openToday({ ado_work_items_mentioned: [{ $error: "TF51005: The query references a field that does not exist. @RecentMentions" }], ado_wiki_recent: [[]] });
  await page.waitForFunction(() => document.querySelector('[data-section="mentioned"] .today-error'));
  assert.deepEqual(await notes(view, "mentioned"), ["這個伺服器版本不支援「提到我」的查詢（Azure DevOps Server 2019 起才有）"]);
  await page.waitForFunction(() => document.querySelectorAll('[data-section="mine"] .today-row').length === 2);
  await page.waitForFunction(() => /最近 7 天沒有修改/.test(document.querySelector('.today-section[data-section="wiki"]')?.textContent ?? ""));
  assert.deepEqual(errors, []);
  await context.close();
});

test("今天總覽：標頭的「內容寬度」三種都有作用", async () => {
  const { page, context, errors, view } = await openToday();
  await page.setViewportSize({ width: 2200, height: 900 });
  const btn = page.locator(".issue-pane:not([hidden]) #issue-width");
  const pick = async (label) => {
    await btn.click();
    await page.locator("[role=menu] [role=menuitemradio]").filter({ hasText: label }).first().click();
    await page.waitForTimeout(50);
    return view.evaluate((el) => ({ page: Math.round(el.getBoundingClientRect().width), room: el.closest(".issue-scroll").clientWidth }));
  };
  const text = await pick("跟文字欄寬一樣");
  const wide = await pick("寬（預設）");
  const full = await pick("填滿視窗");
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/today-full.png` });
  assert.ok(text.page < wide.page && wide.page < full.page, JSON.stringify({ text, wide, full }));
  assert.equal(wide.page, 1440 - 64);
  assert.equal(full.page, full.room - 64, "填滿時左右只留 32px");
  assert.deepEqual(errors, []);
  await context.close();
});

test("今天總覽：先顯示上次讀到的（標「更新中…」），伺服器回應後換上新的；讀不到時上次的留著", async () => {
  const slow = (value) => ({ $delay: 2500, value });
  const opened = await open({
    desktop: desktop({
      ado_work_items: slow(MINE),
      ado_work_items_due: slow([TODAY]),
      ado_work_items_mentioned: { $delay: 2500, $error: "連不上伺服器" },
      ado_wikis: slow([WIKI]),
      ado_wiki_recent: [RECENT],
    }),
    timezoneId: TZ,
    now: NOW,
  });
  const { page, context, errors } = opened;
  // 上一次打開「今天」時讀到的。
  await page.evaluate(
    ([last]) => {
      localStorage.setItem("md-editor:ado-wiki", "w1");
      localStorage.setItem("md-editor:today-last", JSON.stringify(last));
    },
    [{ server: "https://ado.test/c", due: [OVERDUE], mentioned: [MENTION], mine: [MINE[0]], wiki: [{ w: WIKI, c: { ...RECENT[0], path: "/產品/上次看到的頁面" } }] }],
  );
  await page.reload();
  await page.waitForSelector(".cm-editor .cm-content");
  await page.locator("#top-notifications").click();
  await page.locator("#notif-today").click();
  const view = page.locator(".today-page");
  // 伺服器還沒回應：每一區都已經有內容，沒有「讀取中…」。
  await view.locator('[data-section="due"] .today-row').waitFor({ timeout: 1500 });
  assert.deepEqual(await titles(view, "due"), ["補測試報告"]);
  assert.deepEqual(await titles(view, "mentioned"), ["登入頁的錯誤訊息要改"]);
  assert.deepEqual(await titles(view, "mine"), ["整理安裝說明"]);
  assert.deepEqual(await titles(view, "wiki"), ["上次看到的頁面"]);
  assert.equal(await view.getByText("讀取中…").count(), 0);
  for (const id of ["due", "mentioned", "mine", "wiki"]) assert.equal(await view.locator(`[data-section="${id}"] .today-updating`).isVisible(), true, id);
  // 回應了：換上新的，「更新中…」收起來。
  await page.waitForFunction(() => document.querySelector('[data-section="due"] .today-title')?.textContent === "更新憑證");
  await page.waitForFunction(() => document.querySelectorAll('[data-section="mine"] .today-row').length === 2);
  await page.waitForFunction(() => document.querySelector('[data-section="wiki"] .today-title')?.textContent === "安裝說明");
  // 讀不到的那一區：上次的留著，上面寫出原因。
  await view.locator('[data-section="mentioned"] .today-error').waitFor();
  assert.deepEqual(await titles(view, "mentioned"), ["登入頁的錯誤訊息要改"]);
  for (const id of ["due", "mentioned", "mine", "wiki"]) assert.equal(await view.locator(`[data-section="${id}"] .today-updating`).isVisible(), false, id);
  // 這次讀到的記下來，下次先顯示。
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("md-editor:today-last")));
  assert.deepEqual(saved.due.map((w) => w.id), [101]);
  assert.deepEqual(saved.mine.map((w) => w.id), [301, 302]);
  assert.deepEqual(errors, []);
  await context.close();
});

test("今天總覽：存下來的上次結果壞了（不是 JSON、格式不對、缺欄位）也照常打開，照伺服器的顯示", async () => {
  const server = "https://ado.test/c";
  const broken = [
    "{不是 JSON",
    JSON.stringify("字串"),
    JSON.stringify({ server, due: "x", mentioned: {}, mine: 5, wiki: "y", sprint: "z" }),
    JSON.stringify({ server, due: [null, 3], mentioned: [{ id: "不是數字" }], mine: [{}], wiki: [{}, null], sprint: {} }),
    JSON.stringify({ server, due: [{ id: 1, title: "少了欄位" }], wiki: [{ w: { id: "w1" }, c: null }], sprint: { sprint: null, total: "x" } }),
  ];
  const opened = await open({
    desktop: desktop({ ado_work_items: [MINE], ado_work_items_due: [[TODAY]], ado_work_items_mentioned: [[MENTION]], ado_wikis: [[WIKI]], ado_wiki_recent: [RECENT] }),
    timezoneId: TZ,
    now: NOW,
  });
  const { page, context, errors } = opened;
  for (const value of broken) {
    await page.evaluate((value) => {
      localStorage.setItem("md-editor:ado-wiki", "w1");
      localStorage.setItem("md-editor:today-last", value);
    }, value);
    await page.reload();
    await page.waitForSelector(".cm-editor .cm-content");
    await page.locator("#top-notifications").click();
    await page.locator("#notif-today").click();
    const view = page.locator(".today-page");
    await page.waitForFunction(() => document.querySelector('[data-section="due"] .today-title')?.textContent === "更新憑證", null, { timeout: 8000 }).catch(() => assert.fail(`打不開：${value}`));
    await page.waitForFunction(() => document.querySelector('[data-section="wiki"] .today-title')?.textContent === "安裝說明");
    assert.deepEqual(await titles(view, "mentioned"), ["登入頁的錯誤訊息要改"], value);
    assert.deepEqual(errors, [], value);
  }
  await context.close();
});
