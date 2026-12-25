/**
 * 工作項目的附件很多時：可以排序、切成清單、篩選；先收合（卡片 2 列、清單 8 個），按「顯示其他 N 個附件」展開。
 * 排序、卡片或清單、有沒有展開都記在設定裡，下次打開工作項目還是一樣。用假的原生端（見 helpers.mjs）。
 * 先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { open } from "./helpers.mjs";

const NAMES = [
  "需求規格.docx", "測試報告.xlsx", "登入畫面.png", "部署說明.md", "系統架構.pdf", "資料庫結構.xlsx", "錯誤記錄.txt", "會議紀錄.docx",
  "畫面設計.png", "測試案例.xlsx", "上線檢查表.xlsx", "效能測試.pdf", "原始碼.zip", "設定範例.json", "使用手冊.pdf", "版本說明.md", "流程圖.png",
];
// 第 i 個附件：大小、上傳時間都不同（越後面越新、大小打散）。
const ATTACHMENTS = NAMES.map((name, i) => ({
  name,
  url: `https://ado.test/c/_apis/wit/attachments/a${i}`,
  size: ((i * 7) % 17) * 10_000 + 1_000,
  created: new Date(Date.UTC(2026, 9, 1 + i, 3)).toISOString(),
  comment: null,
}));
const DETAIL = {
  id: 42,
  title: "修正登入",
  state: "Active",
  kind: "Task",
  project: "產品",
  assignedTo: "王小明",
  changed: "2026-10-30T00:00:00Z",
  priority: 2,
  webUrl: "https://ado.test/c/產品/_workitems/edit/42",
  createdBy: "王小明",
  area: "產品",
  iteration: "產品",
  tags: [],
  description: "<p>說明</p>",
  details: null,
  rev: 3,
  relations: [],
  attachments: ATTACHMENTS,
  comments: [],
};
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
const desktop = { ado_account: { url: "https://ado.test/c", name: "王小明" }, ado_work_item: DETAIL, ado_image: PNG };

/** 開啟工作項目，等 `ready` 出現（沒給時等附件段落畫好）。 */
async function openItem(page, id = 42, ready = page.locator(".issue-pane .ado-att-view")) {
  await page.keyboard.press("Control+P");
  await page.locator("dialog[open] input").first().fill(`#${id}`);
  await page.locator("dialog[open] [role=option]").first().waitFor();
  await page.keyboard.press("Enter");
  await ready.waitFor();
}
const sec = (page) => page.locator('.ado-sec[data-kind="attachments"]');
/** 看得到、可以點的附件（收合時被蓋住的是 inert）。 */
const visibleNames = (page, selector) =>
  page.locator(selector).evaluateAll((els) => els.filter((el) => !el.hidden && !el.closest("[inert]") && !el.inert).map((el) => el.querySelector(".ado-att-name").textContent));
const byDate = [...ATTACHMENTS].sort((a, b) => b.created.localeCompare(a.created)).map((a) => a.name);
/** 收合到哪裡要等下一個畫面才量（requestAnimationFrame、寬度變了的通知）：等到 `read()` 讀到預期的結果才比對，不要賭它已經套用。 */
async function eventually(page, read, expected) {
  const deadline = Date.now() + 5000;
  let got = await read();
  while (JSON.stringify(got) !== JSON.stringify(expected) && Date.now() < deadline) {
    await page.waitForTimeout(50);
    got = await read();
  }
  assert.deepEqual(got, expected);
}
/** 等到看得到的附件是預期的那幾個。 */
const expectNames = (page, selector, expected) => eventually(page, () => visibleNames(page, selector), expected);
/** 一列放得下幾張卡片（看寬度）。 */
const columns = (page) => sec(page).locator(".ado-atts").evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(" ").length);
/** 卡片收合成 2 列（一列 `cols` 張）：前面幾個看得到，其他的蓋住，按鈕寫出還有幾個。 */
const expectCollapsed = (page, cols) =>
  eventually(
    page,
    () =>
      sec(page).evaluate((el) => {
        const tiles = [...el.querySelectorAll(".ado-atts .ado-att")];
        return { shown: tiles.filter((x) => !x.inert).map((x) => x.querySelector(".ado-att-name").textContent), covered: tiles.filter((x) => x.inert).length, more: el.querySelector(".ado-att-more").textContent.trim() };
      }),
    { shown: byDate.slice(0, cols * 2), covered: NAMES.length - cols * 2, more: `顯示其他 ${NAMES.length - cols * 2} 個附件` },
  );

test("附件很多：預設新到舊的卡片、收合成 2 列；排序、切成清單、展開都記在設定裡", async () => {
  const { page, context, errors } = await open({ desktop });
  await openItem(page);
  const s = sec(page);
  // 工具在段落的標題列，「加入附件…」在最右邊。
  const head = s.locator(".ado-sec-head");
  await head.locator(".ado-att-tools .ado-att-sort").waitFor();
  assert.equal(await head.locator(".ado-att-tools + .ado-attach-add").count(), 1);
  assert.match(await head.locator(".ado-att-sort").textContent(), /排序：日期（新到舊）/);
  assert.equal(await head.locator(".ado-att-filter").count(), 1, "超過 8 個有篩選框");

  // 收合：一列放得下幾個就顯示 2 列，其他的不能點；按鈕寫出還有幾個。
  const cols = await s.locator(".ado-atts").evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(" ").length);
  await page.waitForFunction(() => document.querySelector(".ado-atts.ado-att-clipped"));
  const shown = await visibleNames(page, ".ado-atts .ado-att");
  assert.deepEqual(shown, byDate.slice(0, cols * 2));
  const more = s.locator(".ado-att-more");
  assert.equal((await more.textContent()).trim(), `顯示其他 ${NAMES.length - cols * 2} 個附件`);
  // 點標題列的工具不會收合段落。
  await head.locator(".ado-att-sort").click();
  assert.equal(await s.evaluate((el) => el.open), true);
  await page.getByRole("menuitemradio", { name: "名稱（A → Z）" }).click();
  assert.match(await head.locator(".ado-att-sort").textContent(), /排序：名稱（A → Z）/);
  // 名稱的順序照瀏覽器的語系（和 Node 不一定一樣）。
  const byName = await page.evaluate((names) => [...names].sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" })), NAMES);
  await expectNames(page, ".ado-atts .ado-att", byName.slice(0, cols * 2));

  // 展開：全部看得到，按鈕變成「收合」。
  await more.click();
  await page.waitForFunction(() => !document.querySelector(".ado-atts.ado-att-clipped"));
  assert.deepEqual(await visibleNames(page, ".ado-atts .ado-att"), byName);
  assert.equal((await more.textContent()).trim(), "收合");

  // 切成清單：欄名可以排序，再按一次反過來。
  await head.getByRole("button", { name: "清單" }).click();
  const table = s.locator("table.ado-att-table");
  await table.waitFor();
  assert.equal(await head.getByRole("button", { name: "清單" }).getAttribute("aria-pressed"), "true");
  assert.equal(await table.locator("tbody tr").count(), NAMES.length, "已經展開：全部列出");
  await table.getByRole("button", { name: "大小" }).click();
  const sizes = [...ATTACHMENTS].sort((a, b) => b.size - a.size).map((a) => a.name);
  assert.deepEqual(await visibleNames(page, ".ado-att-table tbody tr"), sizes);
  assert.equal(await table.locator("th.sorted").getAttribute("aria-sort"), "descending");
  assert.match(await table.locator("th.sorted").textContent(), /大小 ▼/);
  await table.getByRole("button", { name: "大小" }).click();
  assert.equal(await table.locator("th.sorted").getAttribute("aria-sort"), "ascending");
  assert.match(await head.locator(".ado-att-sort").textContent(), /大小（小到大）/);
  // 清單的一列：名稱、類型、大小、日期。
  const first = await table.locator("tbody tr").first().evaluate((tr) => [...tr.cells].slice(0, 3).map((td) => td.textContent.trim()));
  assert.equal(first[1], first[0].split(".").pop().toUpperCase());
  assert.match(first[2], /^[\d.]+ (B|KB)$/);

  // 記在設定裡：重開工作項目還是清單、大小（小到大）、展開。
  await page.waitForFunction(() => window.__fake.calls.filter((c) => c.cmd === "save_settings").at(-1)?.args.json.includes("size-asc"));
  const saved = await page.evaluate(() => JSON.parse(window.__fake.calls.filter((c) => c.cmd === "save_settings").at(-1).args.json));
  assert.equal(saved.attachmentView, "list");
  assert.equal(saved.attachmentSort, "size-asc");
  assert.equal(saved.attachmentsExpanded, true);
  // 收合清單：8 個。
  await more.click();
  await page.waitForFunction(() => document.querySelector(".ado-att-list.ado-att-clipped"));
  assert.equal((await visibleNames(page, ".ado-att-table tbody tr")).length, 8);
  assert.equal((await more.textContent()).trim(), `顯示其他 ${NAMES.length - 8} 個附件`);
  assert.deepEqual(errors, []);
  await context.close();
});

test("附件篩選：只列出符合的、不收合；Esc 清掉；只有一個附件時沒有工具", async () => {
  const { page, context, errors } = await open({ desktop: { ...desktop, load_settings: JSON.stringify({ attachmentView: "list", attachmentSort: "name-asc" }) } });
  await openItem(page);
  const s = sec(page);
  await s.locator("table.ado-att-table").waitFor();
  // 還沒篩選：收合成 8 個，下面有「顯示其他 N 個附件」。
  await page.waitForFunction(() => document.querySelector(".ado-att-list.ado-att-clipped"));
  assert.equal(await s.locator(".ado-att-more").isVisible(), true);
  // 開始篩選的同一刻就不收合、按鈕也藏起來、蓋住的馬上可以點：不會多留一個畫面（在同一段程式裡打字、馬上看）。
  // 篩選「.」每個附件都符合，比收合的上限多：照樣全部列出、不收合，原本蓋住的那幾個也恢復
  // （符合的不到 8 個時本來就不會收合、也沒有蓋住的，看不出來）。
  const atOnce = await s.evaluate((el) => {
    const input = el.querySelector(".ado-att-filter");
    input.value = ".";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    const rows = [...el.querySelectorAll(".ado-att-table tbody tr")].filter((tr) => !tr.hidden);
    return { more: el.querySelector(".ado-att-more").hidden, clipped: !!el.querySelector(".ado-att-clipped"), maxHeight: el.querySelector(".ado-att-list").style.maxHeight, inert: rows.filter((tr) => tr.inert).length, rows: rows.length };
  });
  assert.deepEqual(atOnce, { more: true, clipped: false, maxHeight: "", inert: 0, rows: NAMES.length });
  const filter = s.locator(".ado-att-filter");
  await filter.fill("xlsx");
  await s.locator(".ado-att-found:not([hidden])").waitFor();
  const hits = await page.evaluate((names) => names.filter((n) => n.endsWith(".xlsx")).sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" })), NAMES);
  assert.deepEqual(await visibleNames(page, ".ado-att-table tbody tr"), hits);
  assert.equal((await s.locator(".ado-att-found").textContent()).trim(), `${NAMES.length} 個附件中有 ${hits.length} 個符合`);
  assert.equal(await s.locator(".ado-att-more").isHidden(), true);
  assert.equal(await s.evaluate((el) => el.open), true, "在篩選框打字不會收合段落");
  await filter.fill("不存在的檔案");
  assert.match(await s.locator(".ado-att-found").textContent(), /沒有符合「不存在的檔案」的附件/);
  await filter.press("Escape");
  assert.equal(await filter.inputValue(), "");
  await page.waitForFunction(() => document.querySelector(".ado-att-list.ado-att-clipped"));
  assert.equal((await visibleNames(page, ".ado-att-table tbody tr")).length, 8);
  // 清掉篩選後「顯示其他 N 個附件」要回來：看得到，不只是文字還在（藏起來的元素一樣讀得到文字）。
  const more = s.locator(".ado-att-more");
  assert.equal(await more.isVisible(), true);
  assert.equal((await more.textContent()).trim(), `顯示其他 ${NAMES.length - 8} 個附件`);
  // 點清單的一列：開啟那個附件（圖片放大）。
  await context.close();

  const one = await open({ desktop: { ...desktop, ado_work_item: { ...DETAIL, attachments: ATTACHMENTS.slice(0, 1) } } });
  await openItem(one.page);
  assert.equal(await one.page.locator(".ado-att-tools").count(), 0);
  assert.equal(await one.page.locator(".ado-att").count(), 1);
  assert.deepEqual(one.errors, []);
  await one.context.close();
  assert.deepEqual(errors, []);
});

// 兩個工作項目各自一個分頁：切到另一個時，原本那一個畫好的畫面先留著，切回來直接換上（不重畫）。
const OTHER = { ...DETAIL, id: 43, title: "匯出報表", webUrl: "https://ado.test/c/產品/_workitems/edit/43", attachments: ATTACHMENTS.slice(0, 3) };
const two = { ...desktop, ado_work_item: { $by: "id", values: { 42: DETAIL, 43: OTHER } }, ado_work_item_rev: 3 };
/** 點分頁切過去，等那一個工作項目顯示出來。 */
async function switchTo(page, title) {
  await page.locator("#tab-bar [data-id]", { hasText: title }).click();
  await page.locator(".issue-body", { hasText: title }).waitFor();
}
/** 在附件段落上做記號：重畫的話記號就不見了。 */
const mark = (page) => page.evaluate(() => (document.querySelector(".issue-body .ado-att-view").__kept = true));
const marked = (page) => page.evaluate(() => document.querySelector(".issue-body .ado-att-view")?.__kept === true);

test("切到別的工作項目再切回來：視窗寬度變了照樣重新收合（換上的是留著的畫面，不會重畫）", async () => {
  const { page, context, errors } = await open({ desktop: two });
  const resize = (width) => page.setViewportSize({ width, height: 800 });
  await openItem(page);
  const wide = await columns(page);
  await expectCollapsed(page, wide);
  // 視窗變窄：一列放得下的卡片少了，收合到哪裡、還有幾個跟著變；變回來也是。
  await resize(1100);
  const narrow = await columns(page);
  assert.ok(narrow < wide, "變窄之後一列放得下的卡片要比較少，否則看不出有沒有重新收合");
  await expectCollapsed(page, narrow);
  await resize(1280);
  await expectCollapsed(page, wide);

  // 切到另一個工作項目再切回來，之後寬度變了一樣重新收合。
  await mark(page);
  await openItem(page, 43, page.locator(".issue-body", { hasText: "匯出報表" }));
  await switchTo(page, "修正登入");
  await expectCollapsed(page, wide);
  await resize(1100);
  await expectCollapsed(page, narrow);
  await resize(1280);
  await expectCollapsed(page, wide);

  // 在別的分頁時寬度變了：切回來就照現在的寬度收合。
  await switchTo(page, "匯出報表");
  await resize(1100);
  await switchTo(page, "修正登入");
  await expectCollapsed(page, narrow);
  assert.equal(await marked(page), true, "來回切換換上的都是留著的畫面，沒有重畫");
  assert.deepEqual(errors, []);
  await context.close();
});

test("在別的工作項目換了卡片或清單、排序：切回來的工作項目跟著換，照樣收合（設定是共用的）", async () => {
  const { page, context, errors } = await open({ desktop: two });
  await openItem(page);
  await expectCollapsed(page, await columns(page));
  await mark(page);
  // 另一個工作項目：切成清單、依名稱排序。
  await openItem(page, 43, page.locator(".issue-body", { hasText: "匯出報表" }));
  const head = sec(page).locator(".ado-sec-head");
  await head.getByRole("button", { name: "清單" }).click();
  await sec(page).locator("table.ado-att-table").waitFor();
  await head.locator(".ado-att-sort").click();
  await page.getByRole("menuitemradio", { name: "名稱（A → Z）" }).click();
  await page.waitForFunction(() => window.__fake.calls.filter((c) => c.cmd === "save_settings").at(-1)?.args.json.includes("name-asc"));

  // 切回來：留著的畫面也變成清單、依名稱排序，收合成 8 個，「顯示其他 N 個附件」看得到。
  await switchTo(page, "修正登入");
  const byName = await page.evaluate((names) => [...names].sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" })), NAMES);
  await expectNames(page, ".issue-body .ado-att-table tbody tr", byName.slice(0, 8));
  assert.equal(await sec(page).locator(".ado-atts").count(), 0, "卡片換成清單了");
  assert.equal(await head.getByRole("button", { name: "清單" }).getAttribute("aria-pressed"), "true");
  assert.match(await head.locator(".ado-att-sort").textContent(), /排序：名稱（A → Z）/);
  const more = sec(page).locator(".ado-att-more");
  assert.equal(await more.isVisible(), true);
  assert.equal((await more.textContent()).trim(), `顯示其他 ${NAMES.length - 8} 個附件`);
  assert.equal(await marked(page), true, "換上的是留著的畫面，沒有重畫");
  assert.deepEqual(errors, []);
  await context.close();
});
